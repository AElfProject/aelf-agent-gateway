const maxRawAmount = 9_223_372_036_854_775_807n;
const maxEncodedPayloadBytes = 65_536;

export interface ConfirmedTransactionEffect {
  readonly schemaVersion: 1;
  readonly confirmationId: string;
  readonly operation: "TRANSFER";
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeRaw: string;
  readonly effectCount: number;
  readonly symbol: "ELF";
  readonly decimals: 8;
}

export interface ConfirmedSendObservation {
  readonly sendOrdinal: 1 | 2;
  readonly transactionReference: string;
  readonly transactionEffect: ConfirmedTransactionEffect;
}

export interface DuplicateTransactionOutcome {
  readonly outcome: "ZERO_ADDITIONAL_EFFECT";
  readonly transactionReference: string;
  readonly observedSendCount: 2;
  readonly additionalTransactionCount: 0;
  readonly additionalEffectCount: 0;
}

export function projectAelfConfirmedTransactionEffect(
  transactionReference: string,
  providerPayload: unknown
): ConfirmedTransactionEffect | undefined {
  if (!isCanonicalTransactionReference(transactionReference)) {
    throw new Error("Confirmed transaction reference is invalid");
  }
  const result = unwrapProviderRecord(providerPayload);
  const transaction = optionalVariantRecord(result, "Transaction", "transaction");
  if (transaction === undefined) return undefined;
  const method = variantString(transaction, "MethodName", "methodName");
  if (method !== "Transfer") return undefined;
  const params = variantString(transaction, "Params", "params");
  if (params === undefined || requireSingleProtoString(params, 2) !== "ELF") {
    throw new Error("Confirmed transfer input is unavailable");
  }
  const valueRaw = requireSingleProtoVarint(params, 3);
  const logsValue = result.Logs ?? result.logs;
  if (!Array.isArray(logsValue) || logsValue.length > 64) {
    throw new Error("Confirmed transaction logs are unavailable");
  }
  const logs = logsValue.map((entry) => requireRecord(entry, "confirmed transaction log"));
  const transfers = logs.filter((entry) => variantString(entry, "Name", "name") === "Transferred");
  if (transfers.length < 1 || transfers.length > 16) {
    throw new Error("Confirmed transfer effect is unavailable");
  }
  for (const transfer of transfers) {
    const encoded = variantString(transfer, "NonIndexed", "nonIndexed");
    if (
      encoded === undefined ||
      requireSingleProtoString(encoded, 3) !== "ELF" ||
      requireSingleProtoVarint(encoded, 4) !== valueRaw
    ) {
      throw new Error("Confirmed transfer effect does not match the transaction input");
    }
  }

  const feeLogs = logs.filter((entry) => variantString(entry, "Name", "name") === "TransactionFeeCharged");
  if (feeLogs.length < 1 || feeLogs.length > 16) {
    throw new Error("Confirmed fee effect is unavailable");
  }
  const feeRaw = sumEffectAmounts(feeLogs, 1, 2, "Confirmed fee unit is unavailable");
  const allowanceLogs = logs.filter((entry) => variantString(entry, "Name", "name") === "Approved");
  const allowanceRaw = sumEffectAmounts(
    allowanceLogs,
    3,
    4,
    "Confirmed allowance unit is unavailable"
  );

  return {
    schemaVersion: 1,
    confirmationId: transactionReference,
    operation: "TRANSFER",
    valueRaw: valueRaw.toString(),
    allowanceRaw: allowanceRaw.toString(),
    feeRaw: feeRaw.toString(),
    effectCount: transfers.length,
    symbol: "ELF",
    decimals: 8
  };
}

export function projectDuplicateTransactionOutcome(
  first: ConfirmedSendObservation,
  second: ConfirmedSendObservation
): DuplicateTransactionOutcome {
  if (
    first.sendOrdinal !== 1 ||
    second.sendOrdinal !== 2 ||
    !isCanonicalTransactionReference(first.transactionReference) ||
    first.transactionReference !== second.transactionReference ||
    first.transactionReference !== first.transactionEffect.confirmationId ||
    second.transactionReference !== second.transactionEffect.confirmationId ||
    !sameTransactionEffect(first.transactionEffect, second.transactionEffect)
  ) {
    throw new Error("Duplicate send observations do not prove one durable transaction effect");
  }
  return {
    outcome: "ZERO_ADDITIONAL_EFFECT",
    transactionReference: first.transactionReference,
    observedSendCount: 2,
    additionalTransactionCount: 0,
    additionalEffectCount: 0
  };
}

export function copyConfirmedTransactionEffect(
  value: ConfirmedTransactionEffect
): ConfirmedTransactionEffect {
  assertConfirmedTransactionEffect(value);
  return { ...value };
}

export function assertConfirmedTransactionEffect(
  value: ConfirmedTransactionEffect
): void {
  if (
    value.schemaVersion !== 1 ||
    !isCanonicalTransactionReference(value.confirmationId) ||
    value.operation !== "TRANSFER" ||
    !isRawAmount(value.valueRaw) ||
    !isRawAmount(value.allowanceRaw) ||
    !isRawAmount(value.feeRaw) ||
    !Number.isSafeInteger(value.effectCount) ||
    value.effectCount < 1 ||
    value.effectCount > 16 ||
    value.symbol !== "ELF" ||
    value.decimals !== 8
  ) {
    throw new Error("Confirmed transaction effect projection is invalid");
  }
}

function sameTransactionEffect(
  left: ConfirmedTransactionEffect,
  right: ConfirmedTransactionEffect
): boolean {
  assertConfirmedTransactionEffect(left);
  assertConfirmedTransactionEffect(right);
  return left.schemaVersion === right.schemaVersion &&
    left.confirmationId === right.confirmationId &&
    left.operation === right.operation &&
    left.valueRaw === right.valueRaw &&
    left.allowanceRaw === right.allowanceRaw &&
    left.feeRaw === right.feeRaw &&
    left.effectCount === right.effectCount &&
    left.symbol === right.symbol &&
    left.decimals === right.decimals;
}

function sumEffectAmounts(
  logs: readonly Record<string, unknown>[],
  symbolField: number,
  amountField: number,
  errorMessage: string
): bigint {
  let total = 0n;
  for (const log of logs) {
    const encoded = variantString(log, "NonIndexed", "nonIndexed");
    if (encoded === undefined || requireSingleProtoString(encoded, symbolField) !== "ELF") {
      throw new Error(errorMessage);
    }
    total = checkedRawAdd(total, requireSingleProtoVarint(encoded, amountField));
  }
  return total;
}

interface ProtoField {
  readonly field: number;
  readonly wire: number;
  readonly value: bigint | Buffer;
}

function parseProtoFields(encoded: string): readonly ProtoField[] {
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded) || encoded.length % 4 !== 0) {
    throw new Error("Observed protobuf is not canonical base64");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (
    bytes.toString("base64") !== encoded ||
    bytes.length === 0 ||
    bytes.length > maxEncodedPayloadBytes
  ) {
    throw new Error("Observed protobuf is invalid");
  }
  const fields: ProtoField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readProtoVarint(bytes, offset);
    offset = tag.offset;
    const field = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (field < 1) throw new Error("Observed protobuf field is invalid");
    if (wire === 0) {
      const scalar = readProtoVarint(bytes, offset);
      offset = scalar.offset;
      fields.push({ field, wire, value: scalar.value });
      continue;
    }
    if (wire === 2) {
      const length = readProtoVarint(bytes, offset);
      offset = length.offset;
      if (length.value > BigInt(bytes.length - offset)) {
        throw new Error("Observed protobuf field is truncated");
      }
      const end = offset + Number(length.value);
      fields.push({ field, wire, value: bytes.subarray(offset, end) });
      offset = end;
      continue;
    }
    throw new Error("Observed protobuf wire type is unsupported");
  }
  return fields;
}

function requireSingleProtoVarint(encoded: string, field: number): bigint {
  const matches = parseProtoFields(encoded).filter((entry) => entry.field === field && entry.wire === 0);
  if (
    matches.length !== 1 ||
    typeof matches[0]?.value !== "bigint" ||
    matches[0].value > maxRawAmount
  ) {
    throw new Error("Observed protobuf integer is unavailable");
  }
  return matches[0].value;
}

function requireSingleProtoString(encoded: string, field: number): string {
  const matches = parseProtoFields(encoded).filter((entry) => entry.field === field && entry.wire === 2);
  if (matches.length !== 1 || !Buffer.isBuffer(matches[0]?.value)) {
    throw new Error("Observed protobuf text is unavailable");
  }
  const value = matches[0].value.toString("utf8");
  if (!/^[A-Z][A-Z0-9]{1,15}$/u.test(value)) {
    throw new Error("Observed protobuf text is invalid");
  }
  return value;
}

function readProtoVarint(
  bytes: Buffer,
  start: number
): { readonly value: bigint; readonly offset: number } {
  let value = 0n;
  for (let index = 0; index < 10; index += 1) {
    const byte = bytes[start + index];
    if (byte === undefined) throw new Error("Observed protobuf varint is truncated");
    value |= BigInt(byte & 0x7f) << BigInt(index * 7);
    if ((byte & 0x80) === 0) return { value, offset: start + index + 1 };
  }
  throw new Error("Observed protobuf varint is oversized");
}

function unwrapProviderRecord(value: unknown): Record<string, unknown> {
  let current = requireRecord(value, "transaction result");
  for (let depth = 0; depth < 3; depth += 1) {
    const nested = optionalRecord(current.Data ?? current.data ?? current.Result ?? current.result);
    if (nested === undefined) break;
    current = nested;
  }
  return current;
}

function optionalVariantRecord(
  record: Record<string, unknown>,
  first: string,
  second: string
): Record<string, unknown> | undefined {
  return optionalRecord(record[first] ?? record[second]);
}

function variantString(
  record: Record<string, unknown>,
  first: string,
  second: string
): string | undefined {
  const value = record[first] ?? record[second];
  return typeof value === "string" ? value : undefined;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  const record = optionalRecord(value);
  if (record === undefined) throw new Error(`${label} is unavailable`);
  return record;
}

function optionalRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function checkedRawAdd(left: bigint, right: bigint): bigint {
  const result = left + right;
  if (result > maxRawAmount) throw new Error("Observed raw amount overflowed");
  return result;
}

function isRawAmount(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/u.test(value) && BigInt(value) <= maxRawAmount;
}

function isCanonicalTransactionReference(value: string): boolean {
  return /^[A-Fa-f0-9]{64}$/u.test(value);
}
