import { createHash } from "node:crypto";
import type {
  PreparedDispatchResult,
  RecoveredDispatchResult,
  SubmittedDispatchResult
} from "../adapters/provider-worker-contract.js";
import type { TxDispatch } from "../db/repositories/tx-dispatch-repository.js";
import type { TxDispatchOperation } from "../db/schema.js";
import { txDispatchOperations } from "../db/schema.js";
import {
  assertCaOperationPublicPayload,
  computeCaOperationPayloadHash,
  type CaOperationPublicPayload
} from "./ca-operation.js";
import {
  assertPersistedDomainIntentMetadata,
  allDomainIntentKinds,
  canonicalizePublicJson,
  type AllDomainIntentKind,
  type DomainWorkflowStage,
  type PublicJsonObject
} from "./domain-intent.js";
import {
  assertFixtureOperationFoundation,
  loadFixtureOperationFoundationConfig,
  type FixtureOperationFoundationConfig
} from "../config/domain-providers.js";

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
  domainKind?: AllDomainIntentKind | null;
  workflowId?: string | null;
  workflowStage?: DomainWorkflowStage | null;
  domainPayloadJson?: string | null;
  providerSnapshotJson?: string | null;
  summaryJson?: string | null;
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

export function assertRecoveredDispatchMatches(
  dispatch: TxDispatch,
  recovered: RecoveredDispatchResult
): void {
  assertPreparedDispatchMatches(dispatch, recovered);
  if (recovered.operation !== dispatch.operation || recovered.chainId !== dispatch.chainId) {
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

  if (allDomainIntentKinds.includes(intent.operation as AllDomainIntentKind)) {
    if (
      intent.domainKind !== intent.operation ||
      intent.workflowStage === null ||
      intent.workflowStage === undefined ||
      intent.domainPayloadJson === null ||
      intent.domainPayloadJson === undefined ||
      intent.providerSnapshotJson === null ||
      intent.providerSnapshotJson === undefined ||
      intent.summaryJson === null ||
      intent.summaryJson === undefined
    ) {
      throw new DispatchIntegrityError("Domain dispatch payload is incomplete");
    }
    try {
      const metadata = assertPersistedDomainIntentMetadata({
        domainKind: intent.domainKind,
        chainId: intent.chainId,
        workflowId: intent.workflowId ?? null,
        workflowStage: intent.workflowStage,
        domainPayloadJson: intent.domainPayloadJson,
        providerSnapshotJson: intent.providerSnapshotJson,
        summaryJson: intent.summaryJson,
        payloadHash: intent.payloadHash
      });
      return {
        domainKind: metadata.domainKind,
        chainId: metadata.chainId,
        workflowId: metadata.workflowId,
        workflowStage: metadata.workflowStage,
        domainPayload: parsePublicObject(metadata.domainPayloadJson, "domain payload"),
        providerSnapshot: parsePublicObject(metadata.providerSnapshotJson, "provider snapshot"),
        summary: parsePublicObject(metadata.summaryJson, "domain summary")
      };
    } catch (error) {
      if (error instanceof DispatchIntegrityError) {
        throw error;
      }
      throw new DispatchIntegrityError("Stored domain dispatch payload is invalid");
    }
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

  if (allDomainIntentKinds.includes(operation as AllDomainIntentKind)) {
    return createHash("sha256")
      .update(canonicalizePublicJson({
        kind: payload.domainKind,
        chainId: payload.chainId,
        workflowId: payload.workflowId,
        workflowStage: payload.workflowStage,
        payload: payload.domainPayload,
        summary: payload.summary,
        providerSnapshot: payload.providerSnapshot
      }))
      .digest("hex");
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

function parsePublicObject(value: string, context: string): PublicJsonObject {
  const record = parseRecord(value, context);
  canonicalizePublicJson(record);
  return record as PublicJsonObject;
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
  return txDispatchOperations.includes(value as TxDispatchOperation);
}

export function assertFixtureDispatchEnabled(
  intent: DispatchIntentSnapshot,
  immutablePayload: Readonly<Record<string, unknown>>,
  config: FixtureOperationFoundationConfig = loadFixtureOperationFoundationConfig({})
): void {
  const nftSeedPurchase = isNftSeedFixtureDispatch(intent, immutablePayload);
  if (
    intent.operation !== "DAO_CREATE" &&
    intent.operation !== "NFT_SEED_PAYMENT_APPROVE" &&
    !nftSeedPurchase
  ) {
    return;
  }
  if (intent.operation === "DAO_CREATE") {
    if (!config.daoCreateWriteEnabled || config.capRawByChain.tDVV === "0") {
      throw new DispatchIntegrityError("DAO create dispatch is disabled");
    }
    assertFixtureFoundation({
      operation: "DAO_CREATE",
      chainId: intent.chainId,
      workflowStage: intent.workflowStage,
      atomicAmount: "0",
      decimals: 8,
      allowanceAmount: "0",
      maxAmount: "0",
      capRaw: config.capRawByChain.tDVV
    });
    return;
  }
  if (
    !config.nftSeedQuoteEnabled ||
    !config.nftSeedWriteEnabled ||
    config.allowanceMode !== "exact"
  ) {
    throw new DispatchIntegrityError(
      nftSeedPurchase
        ? "NFT SEED purchase dispatch is disabled"
        : "NFT SEED payment dispatch is disabled"
    );
  }
  const payload = requireImmutableDomainPayload(immutablePayload);
  if (nftSeedPurchase) {
    assertFixtureFoundation({
      operation: "TOKEN_SEED_PURCHASE",
      assetType: payload.assetType,
      providerTokenType: payload.providerTokenType,
      chainId: intent.chainId,
      workflowStage: intent.workflowStage,
      atomicAmount: payload.priceRaw,
      decimals: 8,
      allowanceAmount: "0",
      maxAmount: payload.maxPriceRaw,
      capRaw: config.capRawByChain.AELF
    });
    return;
  }
  assertFixtureFoundation({
    operation: "NFT_SEED_PAYMENT_APPROVE",
    assetType: payload.assetType,
    providerTokenType: payload.providerTokenType,
    chainId: intent.chainId,
    workflowStage: intent.workflowStage,
    atomicAmount: payload.amountRaw,
    decimals: 8,
    allowanceAmount: payload.amountRaw,
    maxAmount: payload.maxAmountRaw,
    capRaw: config.capRawByChain.AELF
  });
}

export function isNftSeedFixtureDispatch(
  intent: DispatchIntentSnapshot,
  immutablePayload: Readonly<Record<string, unknown>>
): boolean {
  if (
    intent.operation !== "TOKEN_SEED_PURCHASE" ||
    intent.domainKind !== "TOKEN_SEED_PURCHASE" ||
    intent.chainId !== "AELF" ||
    intent.workflowStage !== "TARGET"
  ) {
    return false;
  }
  const payload = immutablePayload.domainPayload;
  return payload !== null &&
    typeof payload === "object" &&
    !Array.isArray(payload) &&
    (payload as Readonly<Record<string, unknown>>).assetType === "NFT_COLLECTION" &&
    (payload as Readonly<Record<string, unknown>>).providerTokenType === "NFT";
}

function assertFixtureFoundation(value: unknown): void {
  try {
    assertFixtureOperationFoundation(value);
  } catch {
    throw new DispatchIntegrityError("Fixture dispatch policy validation failed");
  }
}

function requireImmutableDomainPayload(
  immutablePayload: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const payload = immutablePayload.domainPayload;
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new DispatchIntegrityError("Fixture dispatch payload is incomplete");
  }
  return payload as Readonly<Record<string, unknown>>;
}
