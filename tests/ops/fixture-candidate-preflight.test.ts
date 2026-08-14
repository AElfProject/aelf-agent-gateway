import { describe, expect, it, vi } from "vitest";
import { createDisabledFixtureCandidateConfig } from "../../src/config/fixture-closure.js";
import { FIXTURE_STEP_CATALOG } from "../../src/domain/fixture-closure.js";
import { parseFixtureClosureArgs } from "../../scripts/fixture-closure.js";
import {
  buildReviewedFixturePlan,
  runFixtureCandidatePreflight
} from "../../scripts/fixture-plan-builder.js";

describe("fixture candidate preflight", () => {
  it("builds the closed plan from explicit public inputs and performs zero write-side calls", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const readPosture = vi.fn(async () => ({
      writeMode: "disabled" as const,
      enabledDomains: [],
      approvalProvider: "LOCAL" as const,
      mobileDeliveryCount: 0
    }));
    const readStepReadiness = vi.fn(async () => ({ status: "READY" as const }));
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: { readPosture, readStepReadiness }
    });

    expect(plan.steps).toHaveLength(FIXTURE_STEP_CATALOG.length);
    expect(report).toMatchObject({
      mode: "PREFLIGHT_ONLY",
      status: "READY_FOR_OPERATOR_REVIEW",
      approvalProvider: "LOCAL",
      mobileDeliveryCount: 0,
      sideEffectCounters: { prepare: 0, sign: 0, send: 0, broadcast: 0 }
    });
    expect(readPosture).toHaveBeenCalledOnce();
    expect(readStepReadiness).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(JSON.stringify({ plan, report })).not.toMatch(/credential|privateKey|mnemonic|keystore|signedBytes/iu);
  });

  it("requires an explicit run-bound acknowledgement for execution and keeps preflight default-safe", () => {
    expect(parseFixtureClosureArgs([
      "--preflight-only", "--plan", "/tmp/plan.json", "--ledger", "/tmp/ledger.json"
    ])).toEqual({ execute: false, planPath: "/tmp/plan.json", ledgerPath: "/tmp/ledger.json" });
    expect(() => parseFixtureClosureArgs([
      "--execute", "--plan", "/tmp/plan.json", "--ledger", "/tmp/ledger.json"
    ])).toThrow(/acknowledge|run/iu);
    expect(parseFixtureClosureArgs([
      "--execute", "--acknowledge-run", "fixture-run-18",
      "--plan", "/tmp/plan.json", "--ledger", "/tmp/ledger.json"
    ])).toMatchObject({ execute: true, runAcknowledgement: "fixture-run-18" });
  });

  it("rejects unknown or secret-bearing plan-builder inputs", () => {
    expect(() => buildReviewedFixturePlan({ ...publicPlanInput(), credential: "forbidden" } as never))
      .toThrow(/unknown|private/iu);
  });
});

function publicPlanInput() {
  return {
    runId: "fixture-run-18",
    revision: "aaaaaaa",
    wallets: {
      seller: { walletId: "fixture-seller", ownerNyxUserId: "fixture-owner", address: `2${"A".repeat(49)}` },
      buyer: { walletId: "fixture-buyer", ownerNyxUserId: "fixture-owner", address: `o${"B".repeat(49)}` }
    },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  } as const;
}
