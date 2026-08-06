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
}

export type ResolvedNyxDecision = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";

export function resolveNyxTerminalDecision(input: ResolveNyxTerminalDecisionInput): ResolvedNyxDecision {
  const now = requireTimestamp(input.now);
  const effectiveExpiry = Math.min(
    requireTimestamp(input.localExpiresAt),
    requireTimestamp(input.externalExpiresAt)
  );
  if (now >= effectiveExpiry || input.status === "expired") {
    return "EXPIRED";
  }
  if (input.status === "approved") {
    return "APPROVED";
  }
  if (input.status === "rejected") {
    return "REJECTED";
  }
  return "PENDING";
}

function requireTimestamp(value: string): number {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error("Approval coordinator timestamp is invalid");
  }
  return parsed;
}
