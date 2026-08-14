import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildDaoCreatePolicy, type DaoCreatePolicyInput } from "../../src/domain/dao-operation.js";

const now = new Date("2026-08-14T04:00:00.000Z");
const descriptorHash = createHash("sha256").update("descriptor-v1").digest("hex");

const reviewedPolicy = {
  chainId: "tDVV" as const,
  name: "Nyx Governance Test DAO",
  description: "Disposable Gateway governance fixture",
  governanceToken: "NYXGOV",
  governanceMechanism: "REFERENDUM" as const,
  voteMechanism: "TOKEN_BALLOT" as const,
  thresholdPolicy: {
    kind: "ONE_TOKEN_TEST" as const,
    proposalTokenAmount: "100000000",
    voteTokenAmount: "100000000"
  },
  isTreasuryNeeded: false,
  isNetworkDao: false,
  descriptorHash,
  expiresAt: "2026-08-14T04:05:00.000Z"
} as const satisfies DaoCreatePolicyInput;

describe("governed DAO create policy", () => {
  it("accepts only the reviewed one-token referendum policy", () => {
    expect(buildDaoCreatePolicy(reviewedPolicy, { now, ttlMs: 600_000 })).toEqual(reviewedPolicy);
  });

  it.each([
    ["wrong chain", { chainId: "AELF" }],
    ["wrong name", { name: "Production DAO" }],
    ["wrong description", { description: "Production configuration" }],
    ["wrong governance", { governanceMechanism: "HIGH_COUNCIL" }],
    ["wrong ballot", { voteMechanism: "UNIQUE_VOTE" }],
    ["raw threshold policy", { thresholdPolicy: { proposalThreshold: "1" } }],
    ["zero proposal threshold", { thresholdPolicy: { ...reviewedPolicy.thresholdPolicy, proposalTokenAmount: "0" } }],
    ["zero vote threshold", { thresholdPolicy: { ...reviewedPolicy.thresholdPolicy, voteTokenAmount: "0" } }],
    ["treasury", { isTreasuryNeeded: true }],
    ["network DAO", { isNetworkDao: true }],
    ["expired", { expiresAt: "2026-08-14T03:59:59.000Z" }]
  ])("rejects %s before persistence", (_label, change) => {
    expect(() =>
      buildDaoCreatePolicy({ ...reviewedPolicy, ...change } as never, { now, ttlMs: 600_000 })
    ).toThrow();
  });

  it("rejects unknown route-policy fields", () => {
    expect(() =>
      buildDaoCreatePolicy(
        { ...reviewedPolicy, targetContract: "ELF_ATTACKER_tDVV" } as never,
        { now, ttlMs: 600_000 }
      )
    ).toThrow(/Unexpected public payload field/u);
  });
});
