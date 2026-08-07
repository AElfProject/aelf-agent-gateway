import { describe, expect, it } from "vitest";
import type { ExternalApprovalDelivery } from "../../src/domain/external-approval.js";
import {
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection
} from "../../src/domain/approval-projection.js";
import {
  classifyApprovalDeliveryWork,
  computeApprovalRetryAt
} from "../../src/services/approval-delivery-service.js";
import { resolveNyxTerminalDecision } from "../../src/services/approval-coordinator.js";

describe("external approval orchestration policy", () => {
  it.each([
    ["QUEUED", null, null, "SKIP"],
    ["CLAIMED", "worker-a", "2030-01-01T00:00:10.000Z", "CREATE"],
    ["RETRY_WAIT", null, null, "SKIP"],
    ["DELIVERED", "worker-a", "2030-01-01T00:00:10.000Z", "POLL"],
    ["AMBIGUOUS", null, null, "SKIP"],
    ["FAILED_TERMINAL", null, null, "SKIP"]
  ] as const)("classifies %s leased work without authorizing ineligible rows", (status, leaseOwner, leaseExpiresAt, expected) => {
    const delivery = deliveryFixture({ status, leaseOwner, leaseExpiresAt });
    expect(classifyApprovalDeliveryWork(delivery, {
      leaseOwner: "worker-a",
      now: "2030-01-01T00:00:00.000Z"
    })).toBe(expected);
  });

  it("uses recovery instead of create after an uncertain accepted request", () => {
    expect(classifyApprovalDeliveryWork(deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      lastErrorCode: "NYX_CREATE_UNCERTAIN"
    }), {
      leaseOwner: "worker-a",
      now: "2030-01-01T00:00:00.000Z"
    })).toBe("RECOVER");
  });

  it("uses recovery after reclaiming a stale first attempt with no persisted error", () => {
    expect(classifyApprovalDeliveryWork(deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-b",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 2,
      attemptCount: 2
    }), {
      leaseOwner: "worker-b",
      now: "2030-01-01T00:00:00.000Z"
    })).toBe("RECOVER");
  });

  it("allows a later create only after bounded recovery persisted no match", () => {
    expect(classifyApprovalDeliveryWork(deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-c",
      leaseExpiresAt: "2030-01-01T00:00:20.000Z",
      leaseVersion: 3,
      attemptCount: 3,
      lastErrorCode: "NYX_RECOVERY_NOT_FOUND"
    }), {
      leaseOwner: "worker-c",
      now: "2030-01-01T00:00:13.000Z"
    })).toBe("CREATE");
  });

  it.each([
    ["another-worker", "2030-01-01T00:00:10.000Z"],
    ["worker-a", "2030-01-01T00:00:00.000Z"],
    ["worker-a", "not-a-timestamp"]
  ])("skips a non-current lease owned by %s with expiry %s", (leaseOwner, leaseExpiresAt) => {
    expect(classifyApprovalDeliveryWork(deliveryFixture({
      status: "CLAIMED",
      leaseOwner,
      leaseExpiresAt
    }), {
      leaseOwner: "worker-a",
      now: "2030-01-01T00:00:00.000Z"
    })).toBe("SKIP");
  });

  it("skips a currently leased but ineligible non-claimed state", () => {
    expect(classifyApprovalDeliveryWork(deliveryFixture({
      status: "RETRY_WAIT",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z"
    }), {
      leaseOwner: "worker-a",
      now: "2030-01-01T00:00:00.000Z"
    })).toBe("SKIP");
  });

  it("rejects malformed coordinator and retry policy timestamps", () => {
    expect(() => classifyApprovalDeliveryWork(deliveryFixture(), {
      leaseOwner: "worker-a",
      now: "not-a-timestamp"
    })).toThrow(/timestamp/iu);
    expect(() => resolveNyxTerminalDecision({
      status: "pending",
      now: "2030-01-01T00:00:00.000Z",
      localExpiresAt: "invalid",
      externalExpiresAt: "2030-01-01T00:02:00.000Z"
    })).toThrow(/timestamp/iu);
    expect(() => computeApprovalRetryAt({
      attemptCount: 0,
      nowMs: 0,
      baseDelayMs: 1_000,
      maxDelayMs: 8_000,
      jitterRatio: 0
    })).toThrow(/retry policy/iu);
    expect(() => computeApprovalRetryAt({
      attemptCount: 1,
      nowMs: 0,
      baseDelayMs: 1_000,
      maxDelayMs: 8_000,
      jitterRatio: 1.01
    })).toThrow(/retry policy/iu);
  });

  it.each([
    ["pending", "PENDING"],
    ["approved", "APPROVED"],
    ["rejected", "REJECTED"]
  ] as const)("maps Nyx %s without a local fallback", (status, expected) => {
    expect(resolveNyxTerminalDecision({
      status,
      now: "2030-01-01T00:00:00.000Z",
      localExpiresAt: "2030-01-01T00:01:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: status === "pending" ? null : "2029-12-31T23:59:59.000Z",
      expiryGraceMs: 120_000
    })).toBe(expected);
  });

  it("keeps expired evidence provisional inside the bounded grace window", () => {
    expect(resolveNyxTerminalDecision({
      status: "expired",
      now: "2030-01-01T00:02:30.000Z",
      localExpiresAt: "2030-01-01T00:05:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: null,
      expiryGraceMs: 120_000
    })).toBe("PENDING");
  });

  it("accepts a delayed approved status only when the decision preceded expiry", () => {
    expect(resolveNyxTerminalDecision({
      status: "approved",
      now: "2030-01-01T00:02:30.000Z",
      localExpiresAt: "2030-01-01T00:05:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2030-01-01T00:01:59.000Z",
      expiryGraceMs: 120_000
    })).toBe("APPROVED");
    expect(resolveNyxTerminalDecision({
      status: "approved",
      now: "2030-01-01T00:02:30.000Z",
      localExpiresAt: "2030-01-01T00:05:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2030-01-01T00:02:01.000Z",
      expiryGraceMs: 120_000
    })).toBe("EXPIRED");
  });

  it("keeps the effective expiry boundary exclusive for delayed decisions", () => {
    expect(resolveNyxTerminalDecision({
      status: "approved",
      now: "2030-01-01T00:02:30.000Z",
      localExpiresAt: "2030-01-01T00:05:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2030-01-01T00:02:00.000Z",
      expiryGraceMs: 120_000
    })).toBe("EXPIRED");
  });

  it("expires once the bounded grace window closes", () => {
    expect(resolveNyxTerminalDecision({
      status: "approved",
      now: "2030-01-01T00:04:00.000Z",
      localExpiresAt: "2030-01-01T00:05:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2030-01-01T00:01:59.000Z",
      expiryGraceMs: 120_000
    })).toBe("EXPIRED");
  });

  it("computes deterministic capped exponential retry timestamps", () => {
    expect(computeApprovalRetryAt({
      attemptCount: 1,
      nowMs: Date.parse("2030-01-01T00:00:00.000Z"),
      baseDelayMs: 1_000,
      maxDelayMs: 8_000,
      jitterRatio: 0
    })).toBe("2030-01-01T00:00:01.000Z");
    expect(computeApprovalRetryAt({
      attemptCount: 99,
      nowMs: Date.parse("2030-01-01T00:00:00.000Z"),
      baseDelayMs: 1_000,
      maxDelayMs: 8_000,
      jitterRatio: 1
    })).toBe("2030-01-01T00:00:08.000Z");
  });
});

function deliveryFixture(overrides: Partial<ExternalApprovalDelivery> = {}): ExternalApprovalDelivery {
  const context = {
    ownerNyxUserId: "owner-state",
    approvalId: "approval-state",
    subject: {
      kind: "TX_INTENT" as const,
      subjectId: "intent-state",
      prepareId: "intent-state",
      authorizationHash: "0".repeat(64)
    },
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    riskLevel: "HIGH" as const,
    expiresAt: "2030-01-01T00:01:00.000Z",
    payloadHash: "b".repeat(64),
    projectionEvidence: {
      from: "FROM",
      to: "TO",
      symbol: "ELF",
      humanAmount: "1",
      estimatedFee: "0.01"
    }
  };
  const authorizationHash = createApprovalAuthorizationHash(context);
  const projection = createApprovalDeliveryProjection({
    ...context,
    subject: { ...context.subject, authorizationHash }
  });
  return {
    id: "delivery-state",
    approvalId: "approval-state",
    txIntentId: "intent-state",
    ownerNyxUserId: "owner-state",
    provider: "NYXID",
    subjectType: "TX_INTENT",
    subjectId: "intent-state",
    authorizationHash,
    operation: "TRANSFER",
    payloadHash: "b".repeat(64),
    projectionVersion: 1,
    projectionJson: projection.arguments,
    projectionHash: projection.projectionHash,
    toolName: projection.toolName,
    toolCallId: projection.toolCallId,
    status: "QUEUED",
    nyxRequestId: null,
    externalExpiresAt: null,
    externalDecision: "PENDING",
    externalDecisionChannel: "unknown",
    externalDecidedAt: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    leaseVersion: 0,
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: null,
    lastHttpStatus: null,
    lastCheckedAt: null,
    localExpiresAt: "2030-01-01T00:01:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
    ...overrides
  };
}
