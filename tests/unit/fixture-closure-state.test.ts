import { describe, expect, it } from "vitest";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  createInitialFixtureLedger,
  fixtureExposureSnapshot,
  parseReviewedFixturePlan,
  releaseFixtureExposure,
  reserveFixtureExposure,
  settleFixtureExposure
} from "../../src/domain/fixture-closure.js";

describe("bounded fixture closed plan and exposure state", () => {
  it("accepts only the deterministic fixture step catalog and fixed symbol fallbacks", () => {
    const source = reviewedPlanSource();
    const plan = parseReviewedFixturePlan(source);

    expect(plan.steps.map(({ stepId }) => stepId)).toEqual(
      FIXTURE_STEP_CATALOG.map(({ stepId }) => stepId)
    );
    expect(plan.symbolFallbacks).toEqual({
      ft: ["NYXGOV", "NYXGOVA", "NYXGOVB"],
      nftCollection: ["NYXART-0", "NYXARTA-0"]
    });

    expect(() => parseReviewedFixturePlan({
      ...source,
      steps: [...source.steps].reverse()
    })).toThrow(/closed|order|catalog/iu);
    expect(() => parseReviewedFixturePlan({
      ...source,
      symbolFallbacks: { ...source.symbolFallbacks, ft: [...source.symbolFallbacks.ft, "NYXGOVC"] }
    })).toThrow(/fallback|symbol/iu);
  });

  it("reserves AELF and tDVV independently and stops before prepare at either hard cap", () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const initial = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
    const aelfStep = plan.steps.find(({ chainId }) => chainId === "AELF");
    const tdvvStep = plan.steps.find(({ chainId }) => chainId === "tDVV");
    expect(aelfStep).toBeDefined();
    expect(tdvvStep).toBeDefined();

    const aelfReserved = reserveFixtureExposure(initial, aelfStep!.stepId, {
      valueRaw: "474999998",
      newAllowanceRaw: "1",
      feeReserveRaw: "1"
    });
    expect(fixtureExposureSnapshot(aelfReserved, "AELF")).toEqual({
      capRaw: FIXTURE_AELF_CAP_RAW,
      confirmedRaw: "0",
      reservedRaw: FIXTURE_AELF_CAP_RAW,
      remainingRaw: "0"
    });
    expect(fixtureExposureSnapshot(aelfReserved, "tDVV")).toEqual({
      capRaw: FIXTURE_TDVV_CAP_RAW,
      confirmedRaw: "0",
      reservedRaw: "0",
      remainingRaw: FIXTURE_TDVV_CAP_RAW
    });
    expect(() => reserveFixtureExposure(aelfReserved, tdvvStep!.stepId, {
      valueRaw: "25000000",
      newAllowanceRaw: "0",
      feeReserveRaw: "1"
    })).toThrow(/cap|exceed/iu);
  });

  it("settles only confirmed exposure and releases the unused reservation atomically", () => {
    const plan = parseReviewedFixturePlan(reviewedPlanSource());
    const initial = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
    const [first, second] = plan.steps;
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    const reserved = reserveFixtureExposure(initial, first!.stepId, {
      valueRaw: "100",
      newAllowanceRaw: "20",
      feeReserveRaw: "10"
    });
    const settled = settleFixtureExposure(reserved, first!.stepId, {
      valueRaw: "90",
      newAllowanceRaw: "10",
      feeReserveRaw: "5",
      transactionId: `tx:${"1".repeat(64)}`,
      effectDigest: "2".repeat(64)
    });
    expect(fixtureExposureSnapshot(settled, "AELF")).toEqual({
      capRaw: FIXTURE_AELF_CAP_RAW,
      confirmedRaw: "105",
      reservedRaw: "0",
      remainingRaw: "474999895"
    });

    const releasable = reserveFixtureExposure(settled, second!.stepId, {
      valueRaw: "1",
      newAllowanceRaw: "2",
      feeReserveRaw: "3"
    });
    expect(fixtureExposureSnapshot(releaseFixtureExposure(releasable, second!.stepId), "AELF"))
      .toEqual(fixtureExposureSnapshot(settled, "AELF"));
  });
});

function reviewedPlanSource() {
  return {
    schemaVersion: 1,
    runId: "fixture-run-18",
    revision: "97eb9a0",
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    wallets: {
      seller: {
        walletId: "fixture-seller-wallet",
        ownerNyxUserId: "fixture-owner",
        address: `2${"A".repeat(49)}`
      },
      buyer: {
        walletId: "fixture-buyer-wallet",
        ownerNyxUserId: "fixture-owner",
        address: `o${"B".repeat(49)}`
      }
    },
    symbolFallbacks: {
      ft: ["NYXGOV", "NYXGOVA", "NYXGOVB"],
      nftCollection: ["NYXART-0", "NYXARTA-0"]
    },
    assets: {
      governanceToken: {
        name: "Nyx Governance Test Token",
        decimals: 8,
        displaySupply: "1000000000",
        atomicSupply: "100000000000000000",
        issueDisplayAmount: "1000",
        issueAtomicAmount: "100000000000"
      },
      nft: {
        collectionSupply: "1",
        itemQuantity: "1",
        decimals: 0,
        priceSymbol: "ELF",
        priceRaw: "100000"
      }
    },
    caps: { AELF: FIXTURE_AELF_CAP_RAW, tDVV: FIXTURE_TDVV_CAP_RAW },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    steps: FIXTURE_STEP_CATALOG.map((descriptor, index) => ({
      ...descriptor,
      workflowId: `fixture-workflow-${descriptor.stepId.toLowerCase()}`,
      idempotencyKey: `fixture-idempotency-${descriptor.stepId.toLowerCase()}`,
      requestDigest: (index % 16).toString(16).repeat(64),
      expiresAt: "2030-01-01T00:00:00.000Z"
    }))
  } as const;
}
