import { createHash } from "node:crypto";
import type { TxIntentStatus, ApprovalStatus } from "../db/schema.js";

export type ApprovalDecision = "APPROVE" | "DENY";

export type ApprovalStateErrorCode =
  | "APPROVAL_ALREADY_DECIDED"
  | "APPROVAL_EXPIRED"
  | "APPROVAL_REQUIRED"
  | "APPROVAL_DENIED"
  | "INTENT_NOT_SENDABLE"
  | "PAYLOAD_MISMATCH";

export class ApprovalStateError extends Error {
  readonly code: ApprovalStateErrorCode;

  constructor(code: ApprovalStateErrorCode, message: string) {
    super(message);
    this.name = "ApprovalStateError";
    this.code = code;
  }
}

export interface TransferPayloadHashInput {
  ownerNyxUserId: string;
  walletId: string;
  operation: "TRANSFER";
  chainId: string;
  fromAddress: string;
  toAddress: string;
  symbol: string;
  rawAmount: string;
  memo: string;
}

export function computeTransferPayloadHash(input: TransferPayloadHashInput): string {
  return createHash("sha256").update(stableJson(input)).digest("hex");
}

export function decideApprovalStatus(
  current: ApprovalStatus,
  decision: ApprovalDecision,
  now: Date,
  expiresAt: Date
): Exclude<ApprovalStatus, "PENDING"> {
  if (current !== "PENDING") {
    throw new ApprovalStateError("APPROVAL_ALREADY_DECIDED", "Approval is immutable after terminal status");
  }
  if (now.getTime() > expiresAt.getTime()) {
    throw new ApprovalStateError("APPROVAL_EXPIRED", "Approval is expired");
  }

  return decision === "APPROVE" ? "APPROVED" : "DENIED";
}

export function txStatusForApprovalDecision(decision: ApprovalDecision): TxIntentStatus {
  return decision === "APPROVE" ? "APPROVED" : "DENIED";
}

export function assertIntentSendable(status: TxIntentStatus): void {
  if (status === "PENDING_APPROVAL") {
    throw new ApprovalStateError("APPROVAL_REQUIRED", "Transfer intent is waiting for approval");
  }
  if (status === "DENIED") {
    throw new ApprovalStateError("APPROVAL_DENIED", "Transfer intent was denied");
  }
  if (status === "EXPIRED") {
    throw new ApprovalStateError("APPROVAL_EXPIRED", "Transfer intent is expired");
  }
  if (status !== "APPROVED") {
    throw new ApprovalStateError("INTENT_NOT_SENDABLE", `Transfer intent status ${status} is not sendable`);
  }
}

export function assertPayloadHashMatches(expectedHash: string, actualHash: string): void {
  if (expectedHash !== actualHash) {
    throw new ApprovalStateError("PAYLOAD_MISMATCH", "Transfer payload does not match approved intent");
  }
}

function stableJson(value: TransferPayloadHashInput): string {
  return JSON.stringify({
    chainId: value.chainId,
    fromAddress: value.fromAddress,
    memo: value.memo,
    operation: value.operation,
    ownerNyxUserId: value.ownerNyxUserId,
    rawAmount: value.rawAmount,
    symbol: value.symbol,
    toAddress: value.toAddress,
    walletId: value.walletId
  });
}
