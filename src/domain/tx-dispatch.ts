import { createHash } from "node:crypto";
import type { PreparedDispatchResult, SubmittedDispatchResult } from "../adapters/provider-worker-contract.js";
import type { TxDispatch } from "../db/repositories/tx-dispatch-repository.js";
import type { TxDispatchOperation } from "../db/schema.js";
import {
  assertCaOperationPublicPayload,
  computeCaOperationPayloadHash,
  type CaOperationPublicPayload
} from "./ca-operation.js";

export type DispatchFailpoint =
  | "after-claim"
  | "after-worker-prepare"
  | "after-signed-persistence"
  | "after-submit"
  | "before-final-db-update";

export interface DispatchIntentSnapshot {
  id: string;
  ownerNyxUserId: string;
  walletId: string;
  operation: string;
  chainId: "AELF" | "tDVV";
  fromAddress: string;
  toAddress: string | null;
  symbol: string | null;
  humanAmount: string | null;
  rawAmount: string | null;
  memo: string | null;
  payloadHash: string;
}

export class DispatchIntegrityError extends Error {
  constructor(message = "Transaction dispatch integrity validation failed") {
    super(message);
    this.name = "DispatchIntegrityError";
  }
}

export function assertDispatchInvariants(dispatch: TxDispatch): void {
  const hasTxMetadata = isDigest(dispatch.txId) && isDigest(dispatch.signedDigest);
  if (dispatch.state === "CLAIMED" && (dispatch.txId !== null || dispatch.signedDigest !== null)) {
    throw new DispatchIntegrityError("CLAIMED dispatch must not contain signed transaction metadata");
  }
  if ((dispatch.state === "SIGNED" || dispatch.state === "SUBMITTED") && !hasTxMetadata) {
    throw new DispatchIntegrityError(`${dispatch.state} dispatch requires immutable transaction metadata`);
  }
  if (dispatch.state === "SIGNED" && dispatch.signedAt === null) {
    throw new DispatchIntegrityError("SIGNED dispatch requires signedAt");
  }
  if (dispatch.state === "SUBMITTED" && dispatch.submittedAt === null) {
    throw new DispatchIntegrityError("SUBMITTED dispatch requires submittedAt");
  }
}

export function assertPreparedDispatchMatches(
  dispatch: TxDispatch,
  prepared: PreparedDispatchResult
): void {
  if (
    prepared.dispatchRef !== dispatch.workerDispatchRef ||
    prepared.prepareId !== dispatch.prepareId ||
    prepared.payloadHash.toLowerCase() !== dispatch.payloadHash.toLowerCase() ||
    !isDigest(prepared.txId) ||
    !isDigest(prepared.signedDigest)
  ) {
    throw new DispatchIntegrityError();
  }
  if (
    (dispatch.state === "SIGNED" || dispatch.state === "SUBMITTED") &&
    (dispatch.txId !== prepared.txId || dispatch.signedDigest?.toLowerCase() !== prepared.signedDigest.toLowerCase())
  ) {
    throw new DispatchIntegrityError();
  }
}

export function assertSubmittedDispatchMatches(
  dispatch: TxDispatch,
  submitted: SubmittedDispatchResult
): void {
  if (
    submitted.state !== "SUBMITTED" ||
    submitted.dispatchRef !== dispatch.workerDispatchRef ||
    submitted.txId !== dispatch.txId ||
    submitted.signedDigest.toLowerCase() !== dispatch.signedDigest?.toLowerCase()
  ) {
    throw new DispatchIntegrityError();
  }
}

export function createWorkerDispatchRef(ownerNyxUserId: string, prepareId: string): string {
  return `dispatch_${createHash("sha256")
    .update(`tx-dispatch\0${ownerNyxUserId}\0${prepareId}`)
    .digest("hex")}`;
}

export function buildImmutableDispatchPayload(intent: DispatchIntentSnapshot): Readonly<Record<string, unknown>> {
  if (intent.operation === "TRANSFER") {
    requireIntentFields(intent, ["toAddress", "symbol", "humanAmount", "rawAmount"]);
    return {
      ownerNyxUserId: intent.ownerNyxUserId,
      walletId: intent.walletId,
      operation: "TRANSFER",
      chainId: intent.chainId,
      fromAddress: intent.fromAddress,
      toAddress: intent.toAddress,
      symbol: intent.symbol,
      humanAmount: intent.humanAmount,
      rawAmount: intent.rawAmount,
      memo: intent.memo ?? ""
    };
  }

  if (intent.operation === "CONTRACT_WRITE") {
    requireIntentFields(intent, ["toAddress", "symbol", "memo"]);
    return {
      ownerNyxUserId: intent.ownerNyxUserId,
      walletId: intent.walletId,
      operation: "CONTRACT_WRITE",
      chainId: intent.chainId,
      fromAddress: intent.fromAddress,
      contractAddress: intent.toAddress,
      methodName: intent.symbol,
      params: parseRecord(intent.memo ?? "", "contract write params")
    };
  }

  if (intent.operation === "CA_RECOVER" || intent.operation === "CA_GUARDIAN_MUTATION") {
    if (intent.memo === null) {
      throw new DispatchIntegrityError("CA operation payload is incomplete");
    }
    const payload = parseRecord(intent.memo, "CA operation payload");
    try {
      assertCaOperationPublicPayload(payload);
    } catch {
      throw new DispatchIntegrityError("CA operation payload is invalid");
    }
    if (payload.operation !== intent.operation) {
      throw new DispatchIntegrityError("CA operation payload does not match its intent");
    }
    return payload;
  }

  throw new DispatchIntegrityError("Intent operation is not dispatchable");
}

export function assertIntentPayloadHash(
  intent: DispatchIntentSnapshot,
  immutablePayload: Readonly<Record<string, unknown>>
): void {
  const actualHash = computeImmutablePayloadHash(intent.operation, immutablePayload);
  if (actualHash !== intent.payloadHash.toLowerCase()) {
    throw new DispatchIntegrityError("Approved payload does not match its immutable hash");
  }
}

function computeImmutablePayloadHash(operation: string, payload: Readonly<Record<string, unknown>>): string {
  if (operation === "TRANSFER") {
    return createHash("sha256")
      .update(
        JSON.stringify({
          chainId: payload.chainId,
          fromAddress: payload.fromAddress,
          memo: payload.memo,
          operation: payload.operation,
          ownerNyxUserId: payload.ownerNyxUserId,
          rawAmount: payload.rawAmount,
          symbol: payload.symbol,
          toAddress: payload.toAddress,
          walletId: payload.walletId
        })
      )
      .digest("hex");
  }

  if (operation === "CONTRACT_WRITE") {
    return hashStableValue({
      chainId: payload.chainId,
      contractAddress: payload.contractAddress,
      fromAddress: payload.fromAddress,
      methodName: payload.methodName,
      operation: payload.operation,
      ownerNyxUserId: payload.ownerNyxUserId,
      params: payload.params,
      walletId: payload.walletId
    });
  }

  if (operation === "CA_RECOVER" || operation === "CA_GUARDIAN_MUTATION") {
    return computeCaOperationPayloadHash(payload as unknown as CaOperationPublicPayload);
  }

  throw new DispatchIntegrityError("Intent operation is not dispatchable");
}

function requireIntentFields(
  intent: DispatchIntentSnapshot,
  fields: readonly ("toAddress" | "symbol" | "humanAmount" | "rawAmount" | "memo")[]
): void {
  if (fields.some((field) => intent[field] === null)) {
    throw new DispatchIntegrityError(`${intent.operation} payload is incomplete`);
  }
}

function parseRecord(value: string, context: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not a record");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new DispatchIntegrityError(`Stored ${context} is invalid`);
  }
}

function hashStableValue(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(sortForStableHash(value))).digest("hex");
}

function sortForStableHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortForStableHash(item));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortForStableHash(entry)])
    );
  }
  return value;
}

function isDigest(value: string | null): value is string {
  return value !== null && /^[a-f0-9]{64}$/iu.test(value);
}

export function isDispatchOperation(value: string): value is TxDispatchOperation {
  return value === "TRANSFER" || value === "CONTRACT_WRITE" || value === "CA_RECOVER" || value === "CA_GUARDIAN_MUTATION";
}
