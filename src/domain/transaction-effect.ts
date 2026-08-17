const maxRawAmount = 9_223_372_036_854_775_807n;
const maxEncodedPayloadBytes = 65_536;
const maxEventFragments = 64;
export const AELF_TRANSACTION_RESULT_ALIAS_REGISTRY = Object.freeze({
  resultWrapper: Object.freeze(["Data", "data", "Result", "result"]),
  transactionId: Object.freeze(["txId", "transactionId", "TransactionId"]),
  status: Object.freeze(["status", "Status"]),
  blockHeight: Object.freeze(["blockHeight", "BlockHeight", "blockNumber", "BlockNumber"]),
  transaction: Object.freeze(["Transaction", "transaction"]),
  method: Object.freeze(["MethodName", "methodName"]),
  params: Object.freeze(["Params", "params"]),
  logs: Object.freeze(["Logs", "logs"]),
  eventName: Object.freeze(["Name", "name"]),
  indexed: Object.freeze(["Indexed", "indexed"]),
  nonIndexed: Object.freeze(["NonIndexed", "nonIndexed"])
});
const {
  resultWrapper: resultWrapperAliases,
  transactionId: transactionIdAliases,
  status: statusAliases,
  blockHeight: blockHeightAliases,
  transaction: transactionAliases,
  method: methodAliases,
  params: paramsAliases,
  logs: logsAliases,
  eventName: eventNameAliases,
  indexed: indexedAliases,
  nonIndexed: nonIndexedAliases
} = AELF_TRANSACTION_RESULT_ALIAS_REGISTRY;
const canonicalJsonAmount = '(?:"(?:0|[1-9][0-9]*)"|(?:0|[1-9][0-9]*))';
const canonicalJsonTransferParams = new RegExp(
  `^\\{\\s*(?:"symbol"\\s*:\\s*"ELF"\\s*,\\s*"amount"\\s*:\\s*${canonicalJsonAmount}|` +
    `"amount"\\s*:\\s*${canonicalJsonAmount}\\s*,\\s*"symbol"\\s*:\\s*"ELF")\\s*\\}$`,
  "u"
);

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

export interface AelfProtobufField {
  readonly field: number;
  readonly wire: number;
  readonly value: bigint | Buffer;
}

export function assertAelfTransactionResultEvidence(
  transactionReference: string,
  providerPayload: unknown
): Record<string, unknown> {
  if (!isCanonicalTransactionReference(transactionReference)) {
    throw new Error("AELF transaction result identity is invalid");
  }

  const result = unwrapProviderRecord(providerPayload);
  const providerTransactionId = observeAlias(
    result,
    transactionIdAliases,
    "transaction identity"
  );
  if (
    providerTransactionId.present &&
    (
      typeof providerTransactionId.value !== "string" ||
      !isCanonicalTransactionReference(providerTransactionId.value) ||
      providerTransactionId.value !== transactionReference
    )
  ) {
    throw new Error("AELF transaction result identity is invalid");
  }

  observeAlias(result, statusAliases, "status");
  observeAlias(result, blockHeightAliases, "block height");
  const transaction = observeAlias(result, transactionAliases, "transaction");
  const transactionRecord = optionalRecord(transaction.value);
  if (transactionRecord !== undefined) {
    observeAlias(transactionRecord, methodAliases, "method");
    observeAlias(transactionRecord, paramsAliases, "params");
  }

  const logs = observeAlias(result, logsAliases, "logs");
  if (Array.isArray(logs.value)) {
    if (logs.value.length > maxEventFragments) {
      throw new Error("AELF transaction result logs are unavailable");
    }
    for (const entry of logs.value) {
      const log = optionalRecord(entry);
      if (log !== undefined) {
        observeAlias(log, eventNameAliases, "event name");
        observeAlias(log, indexedAliases, "indexed fragments");
        observeAlias(log, nonIndexedAliases, "non-indexed fragment");
      }
    }
  }

  return result;
}

export function projectAelfConfirmedTransactionEffect(
  transactionReference: string,
  providerPayload: unknown
): ConfirmedTransactionEffect {
  const result = assertAelfTransactionResultEvidence(transactionReference, providerPayload);
  const transaction = optionalVariantRecord(result, "Transaction", "transaction");
  if (transaction === undefined) {
    throw new Error("Confirmed transaction input is unavailable");
  }
  const method = variantString(transaction, "MethodName", "methodName");
  if (method !== "Transfer") {
    throw new Error("Confirmed transaction method is unsupported");
  }
  const params = variantString(transaction, "Params", "params");
  if (params === undefined) {
    throw new Error("Confirmed transfer input is unavailable");
  }
  const { symbol, amountRaw: valueRaw } = decodeTransferParams(params);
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
    const fields = decodeAelfEventFragments(transfer);
    if (
      requireAelfProtobufString(fields, 3) !== "ELF" ||
      requireAelfProtobufVarint(fields, 4) !== valueRaw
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
    symbol,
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
    const fields = decodeAelfEventFragments(log);
    if (requireAelfProtobufString(fields, symbolField) !== "ELF") {
      throw new Error(errorMessage);
    }
    total = checkedRawAdd(total, requireAelfProtobufVarint(fields, amountField));
  }
  return total;
}

interface TransferInput {
  readonly symbol: "ELF";
  readonly amountRaw: bigint;
}

function decodeTransferParams(value: string): TransferInput {
  if (Buffer.byteLength(value, "utf8") > maxEncodedPayloadBytes) {
    throw new Error("Confirmed transfer input is oversized");
  }
  const normalized = value.trim();
  return normalized.startsWith("{")
    ? decodeJsonTransferParams(normalized)
    : decodeProtobufTransferParams(value);
}

function decodeJsonTransferParams(value: string): TransferInput {
  let decoded: unknown;
  try {
    decoded = JSON.parse(value) as unknown;
  } catch {
    throw new Error("Confirmed JSON transfer input is invalid");
  }
  if (
    !canonicalJsonTransferParams.test(value) ||
    !isOrdinaryRecord(decoded) ||
    Object.keys(decoded).length !== 2 ||
    decoded.symbol !== "ELF"
  ) {
    throw new Error("Confirmed JSON transfer input is invalid");
  }
  const amount = decoded.amount;
  if (typeof amount === "string") {
    if (!isRawAmount(amount)) {
      throw new Error("Confirmed JSON transfer amount is invalid");
    }
    return { symbol: "ELF", amountRaw: BigInt(amount) };
  }
  if (
    typeof amount !== "number" ||
    !Number.isSafeInteger(amount) ||
    amount < 0
  ) {
    throw new Error("Confirmed JSON transfer amount is invalid");
  }
  return { symbol: "ELF", amountRaw: BigInt(amount) };
}

function decodeProtobufTransferParams(value: string): TransferInput {
  const fields = decodeAelfProtobuf(value);
  if (requireAelfProtobufString(fields, 2) !== "ELF") {
    throw new Error("Confirmed transfer input unit is unavailable");
  }
  return {
    symbol: "ELF",
    amountRaw: requireAelfProtobufVarint(fields, 3)
  };
}

export function decodeAelfEventFragments(
  log: Readonly<Record<string, unknown>>
): readonly AelfProtobufField[] {
  const indexedValue = optionalVariantValue(log, "Indexed", "indexed");
  const fragments: string[] = [];
  if (indexedValue !== undefined) {
    if (!Array.isArray(indexedValue) || indexedValue.length > maxEventFragments) {
      throw new Error("Observed indexed event fragments are unavailable");
    }
    for (const fragment of indexedValue) {
      if (typeof fragment !== "string") {
        throw new Error("Observed indexed event fragment is invalid");
      }
      fragments.push(fragment);
    }
  }
  const nonIndexedValue = optionalVariantValue(log, "NonIndexed", "nonIndexed");
  if (nonIndexedValue !== undefined) {
    if (typeof nonIndexedValue !== "string") {
      throw new Error("Observed non-indexed event fragment is invalid");
    }
    fragments.push(nonIndexedValue);
  }
  if (fragments.length === 0 || fragments.length > maxEventFragments) {
    throw new Error("Observed event fragments are unavailable");
  }

  const fields = fragments.flatMap((fragment) => decodeAelfProtobuf(fragment));
  const observedFields = new Set<number>();
  for (const field of fields) {
    if (observedFields.has(field.field)) {
      throw new Error("Observed event field is ambiguous");
    }
    observedFields.add(field.field);
  }
  return fields;
}

export function decodeAelfProtobuf(encoded: string): readonly AelfProtobufField[] {
  if (
    Buffer.byteLength(encoded, "utf8") > maxEncodedPayloadBytes ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded) ||
    encoded.length % 4 !== 0
  ) {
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
  const fields: AelfProtobufField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readProtoVarint(bytes, offset);
    offset = tag.offset;
    const fieldValue = tag.value >> 3n;
    if (fieldValue > 536_870_911n) {
      throw new Error("Observed protobuf field is invalid");
    }
    const field = Number(fieldValue);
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

export function requireAelfProtobufVarint(
  fields: readonly AelfProtobufField[],
  field: number
): bigint {
  const value = optionalAelfProtobufVarint(fields, field);
  if (value === undefined) {
    throw new Error("Observed protobuf integer is unavailable");
  }
  return value;
}

export function optionalAelfProtobufVarint(
  fields: readonly AelfProtobufField[],
  field: number
): bigint | undefined {
  const matches = fields.filter((entry) => entry.field === field);
  if (matches.length === 0) return undefined;
  if (
    matches.length !== 1 ||
    matches[0]?.wire !== 0 ||
    typeof matches[0]?.value !== "bigint" ||
    matches[0].value > maxRawAmount
  ) {
    throw new Error("Observed protobuf integer is unavailable");
  }
  return matches[0].value;
}

export function requireAelfProtobufString(
  fields: readonly AelfProtobufField[],
  field: number
): string {
  const matches = fields.filter((entry) => entry.field === field);
  if (matches.length !== 1 || matches[0]?.wire !== 2 || !Buffer.isBuffer(matches[0]?.value)) {
    throw new Error("Observed protobuf text is unavailable");
  }
  const value = matches[0].value.toString("utf8");
  if (!/^[A-Z][A-Z0-9]{0,15}(?:-[0-9]{1,16})?$/u.test(value)) {
    throw new Error("Observed protobuf text is invalid");
  }
  return value;
}

export function requireAelfProtobufIdentity(
  fields: readonly AelfProtobufField[],
  field: number
): string {
  const bytes = requireAelfProtobufBytes(fields, field);
  const text = bytes.toString("utf8");
  if (/^[A-Fa-f0-9]{64}$/u.test(text)) return text.toLowerCase();
  if (bytes.length === 32) return bytes.toString("hex");
  throw new Error("Observed protobuf identity is invalid");
}

export function requireAelfProtobufBytes(
  fields: readonly AelfProtobufField[],
  field: number
): Buffer {
  const matches = fields.filter((entry) => entry.field === field);
  if (matches.length !== 1 || matches[0]?.wire !== 2 || !Buffer.isBuffer(matches[0]?.value)) {
    throw new Error("Observed protobuf bytes are unavailable");
  }
  return Buffer.from(matches[0].value);
}

export function requireAelfProtobufNestedIdentity(
  fields: readonly AelfProtobufField[],
  field: number,
  nestedField = 1
): string {
  const bytes = requireAelfProtobufBytes(
    requireAelfProtobufMessage(fields, field),
    nestedField
  );
  if (bytes.length !== 32) throw new Error("Observed nested protobuf identity is invalid");
  return bytes.toString("hex");
}

export function requireAelfProtobufMessage(
  fields: readonly AelfProtobufField[],
  field: number
): readonly AelfProtobufField[] {
  const matches = fields.filter((entry) => entry.field === field);
  if (matches.length !== 1 || matches[0]?.wire !== 2 || !Buffer.isBuffer(matches[0]?.value)) {
    throw new Error("Observed nested protobuf message is unavailable");
  }
  return decodeAelfProtobuf(matches[0].value.toString("base64"));
}

function readProtoVarint(
  bytes: Buffer,
  start: number
): { readonly value: bigint; readonly offset: number } {
  let value = 0n;
  for (let index = 0; index < 10; index += 1) {
    const byte = bytes[start + index];
    if (byte === undefined) throw new Error("Observed protobuf varint is truncated");
    if (index === 9 && byte > 1) {
      throw new Error("Observed protobuf varint is oversized");
    }
    value |= BigInt(byte & 0x7f) << BigInt(index * 7);
    if ((byte & 0x80) === 0) {
      if (index > 0 && byte === 0) {
        throw new Error("Observed protobuf varint is non-canonical");
      }
      return { value, offset: start + index + 1 };
    }
  }
  throw new Error("Observed protobuf varint is oversized");
}

function unwrapProviderRecord(value: unknown): Record<string, unknown> {
  let current = requireRecord(value, "transaction result");
  for (let depth = 0; depth < 3; depth += 1) {
    const wrapper = observeAlias(current, resultWrapperAliases, "wrapper");
    const nested = optionalRecord(wrapper.value);
    if (nested === undefined) break;
    current = nested;
  }
  return current;
}

interface ObservedAlias {
  readonly present: boolean;
  readonly value: unknown;
}

function observeAlias(
  record: Record<string, unknown>,
  aliases: readonly string[],
  semanticField: string
): ObservedAlias {
  let observedValue: unknown;
  let observedCount = 0;
  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(record, alias)) {
      observedCount += 1;
      observedValue = record[alias];
    }
  }
  if (observedCount > 1) {
    throw new Error(`AELF transaction result ${semanticField} is ambiguous`);
  }
  return { present: observedCount === 1, value: observedValue };
}

function optionalVariantRecord(
  record: Record<string, unknown>,
  first: string,
  second: string
): Record<string, unknown> | undefined {
  return optionalRecord(record[first] ?? record[second]);
}

function optionalVariantValue(
  record: Record<string, unknown>,
  first: string,
  second: string
): unknown {
  const hasFirst = Object.prototype.hasOwnProperty.call(record, first);
  const hasSecond = Object.prototype.hasOwnProperty.call(record, second);
  if (hasFirst && hasSecond) {
    throw new Error("Observed provider field aliases are ambiguous");
  }
  return hasFirst ? record[first] : record[second];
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

function isOrdinaryRecord(value: unknown): value is Record<string, unknown> {
  return optionalRecord(value) !== undefined && Object.getPrototypeOf(value) === Object.prototype;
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
