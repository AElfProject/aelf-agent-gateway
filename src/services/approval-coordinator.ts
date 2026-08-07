import type { NyxApprovalStatus } from "../adapters/nyxid-approval-client.js";

export type ApprovalCoordinatorOutcomeKind =
  | "DELIVERED"
  | "RECOVERED"
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "EXPIRED"
  | "RETRY_SCHEDULED"
  | "AMBIGUOUS"
  | "FAILED_TERMINAL"
  | "CONTENDED"
  | "SKIPPED";

export interface ApprovalCoordinatorOutcome {
  readonly outcome: ApprovalCoordinatorOutcomeKind;
  readonly errorCode?: string;
}

export interface ResolveNyxTerminalDecisionInput {
  readonly status: NyxApprovalStatus;
  readonly now: string;
  readonly localExpiresAt: string;
  readonly externalExpiresAt: string;
  readonly decidedAt?: string | null;
  readonly expiryGraceMs?: number;
}

export type ResolvedNyxDecision = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";

export function resolveNyxTerminalDecision(input: ResolveNyxTerminalDecisionInput): ResolvedNyxDecision {
  const now = requireTimestamp(input.now);
  const localExpiry = requireTimestamp(input.localExpiresAt);
  const externalExpiry = requireTimestamp(input.externalExpiresAt);
  const effectiveExpiry = Math.min(localExpiry, externalExpiry);
  const expiryGraceMs = requireExpiryGrace(input.expiryGraceMs ?? 0);
  const graceDeadline = Math.min(localExpiry, externalExpiry + expiryGraceMs);
  if (now >= graceDeadline) {
    return "EXPIRED";
  }
  if (input.status === "approved") {
    return isDecisionWithinExpiry(input.decidedAt, effectiveExpiry) ? "APPROVED" : "EXPIRED";
  }
  if (input.status === "rejected") {
    return isDecisionWithinExpiry(input.decidedAt, effectiveExpiry) ? "REJECTED" : "EXPIRED";
  }
  if (now >= effectiveExpiry || input.status === "expired") {
    return "PENDING";
  }
  return "PENDING";
}

function isDecisionWithinExpiry(value: string | null | undefined, effectiveExpiry: number): boolean {
  return value !== null &&
    value !== undefined &&
    requireTimestamp(value) < effectiveExpiry;
}

function requireExpiryGrace(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 300_000) {
    throw new Error("Approval coordinator expiry grace is invalid");
  }
  return value;
}

function requireTimestamp(value: string): number {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error("Approval coordinator timestamp is invalid");
  }
  return parsed;
}
