import { describe, expect, it } from "vitest";
import {
  ApprovalStateError,
  assertIntentSendable,
  assertPayloadHashMatches,
  computeTransferPayloadHash,
  decideApprovalStatus,
  txStatusForApprovalDecision
} from "../../src/domain/approval-state.js";

const payload = {
  ownerNyxUserId: "nyx_alice",
  walletId: "wlt_alice",
  operation: "TRANSFER" as const,
  chainId: "AELF",
  fromAddress: "ELF_FROM123456_AELF",
  toAddress: "ELF_TO123456_AELF",
  symbol: "ELF",
  rawAmount: "100000000",
  memo: "nyxid:test"
};

describe("approval-state domain", () => {
  it("computes deterministic payload hashes over immutable transfer fields", () => {
    const first = computeTransferPayloadHash(payload);
    const second = computeTransferPayloadHash({ ...payload });
    const changed = computeTransferPayloadHash({ ...payload, rawAmount: "200000000" });

    expect(first).toMatch(/^[a-f0-9]{64}$/u);
    expect(second).toBe(first);
    expect(changed).not.toBe(first);
  });

  it("allows only pending approvals to transition before expiration", () => {
    const now = new Date("2030-01-01T00:00:00.000Z");
    const expiresAt = new Date("2030-01-01T00:05:00.000Z");

    expect(decideApprovalStatus("PENDING", "APPROVE", now, expiresAt)).toBe("APPROVED");
    expect(decideApprovalStatus("PENDING", "DENY", now, expiresAt)).toBe("DENIED");
    expect(txStatusForApprovalDecision("APPROVE")).toBe("APPROVED");
    expect(txStatusForApprovalDecision("DENY")).toBe("DENIED");
  });

  it("rejects terminal and expired approval transitions", () => {
    const now = new Date("2030-01-01T00:10:00.000Z");
    const expiresAt = new Date("2030-01-01T00:05:00.000Z");

    expect(() => decideApprovalStatus("APPROVED", "DENY", now, expiresAt)).toThrow(ApprovalStateError);
    expect(() => decideApprovalStatus("PENDING", "APPROVE", now, expiresAt)).toThrow(/expired/u);
  });

  it("blocks non-approved intent states and payload mismatch before signing", () => {
    expect(() => assertIntentSendable("APPROVED")).not.toThrow();
    expect(() => assertIntentSendable("PENDING_APPROVAL")).toThrow(/waiting/u);
    expect(() => assertIntentSendable("DENIED")).toThrow(/denied/u);
    expect(() => assertPayloadHashMatches("a".repeat(64), "b".repeat(64))).toThrow(/does not match/u);
  });
});
