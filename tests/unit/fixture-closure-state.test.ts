import { describe, expect, it } from "vitest";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  createInitialFixtureLedger,
  createFixturePrepareSpec,
  fixtureExposureSnapshot,
  fixtureReviewedRequestDigest,
  fixtureWorkflowGroup,
  parsePrivateFixtureLedger,
  parseFixturePublicObservation,
  parseReviewedFixturePlan,
  releaseFixtureExposure,
  reserveFixtureExposure,
  settleFixtureExposure
} from "../../src/domain/fixture-closure.js";

describe("bounded fixture closed plan and exposure state", () => {
  it("requires version 2 closed prepare specs and rejects version 1 persisted contracts", () => {
    const source = reviewedPlanSource();
    const plan = parseReviewedFixturePlan(source);
    const ledger = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");

    expect(plan.schemaVersion).toBe(2);
    expect(ledger.schemaVersion).toBe(2);
    expect(plan.steps.map(({ prepareSpec }) => prepareSpec.kind)).toEqual(
      FIXTURE_STEP_CATALOG.map(({ stepId }) => stepId)
    );
    expect(parsePrivateFixtureLedger(structuredClone(ledger))).toEqual(ledger);

    expect(() => parseReviewedFixturePlan({ ...source, schemaVersion: 1 })).toThrow(/version|upgrade/iu);
    expect(() => parsePrivateFixtureLedger({ ...structuredClone(ledger), schemaVersion: 1 }))
      .toThrow(/version|upgrade/iu);
    expect(() => parsePrivateFixtureLedger({
      ...structuredClone(ledger),
      schemaVersion: 1,
      steps: ledger.steps.map((step, index) => index === 0
        ? { ...step, state: "PREPARED", prepareId: "legacy-prepare", previewDigest: "f".repeat(64) }
        : step)
    })).toThrow(/version|upgrade|resolved/iu);
  });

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

  it("requires independent NFT supply and trade quantity fields", () => {
    const source = reviewedPlanSource();
    const nft = {
      collectionSupply: "1",
      itemSupply: "10000",
      tradeQuantity: "1",
      decimals: 0,
      priceSymbol: "ELF",
      priceRaw: "100000"
    };

    expect(() => parseReviewedFixturePlan({
      ...source,
      assets: { ...source.assets, nft }
    })).not.toThrow();

    expect(() => parseReviewedFixturePlan({
      ...source,
      assets: { ...source.assets, nft: { ...nft, itemSupply: "1", tradeQuantity: "10000" } }
    })).toThrow(/NFT constants|supply|quantity/iu);
    expect(() => parseReviewedFixturePlan({
      ...source,
      assets: { ...source.assets, nft: { ...nft, itemQuantity: "1" } }
    })).toThrow(/unknown|NFT constants|asset/iu);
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

  it.each(["transactionId", "effectDigest"] as const)(
    "rejects mixed-prefix duplicate %s identities across chains",
    (duplicateField) => {
      const plan = parseReviewedFixturePlan(reviewedPlanSource());
      const first = plan.steps[0]!;
      const second = plan.steps.find(({ chainId }) => chainId === "tDVV")!;
      let ledger = createInitialFixtureLedger(plan, "2026-08-14T00:00:00.000Z");
      ledger = reserveFixtureExposure(ledger, first.stepId, {
        valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "1"
      });
      ledger = settleFixtureExposure(ledger, first.stepId, {
        valueRaw: "0",
        newAllowanceRaw: "0",
        feeReserveRaw: "1",
        transactionId: `tx:${"A".repeat(64)}`,
        effectDigest: "B".repeat(64)
      });
      ledger = reserveFixtureExposure(ledger, second.stepId, {
        valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "1"
      });

      expect(() => settleFixtureExposure(ledger, second.stepId, {
        valueRaw: "0",
        newAllowanceRaw: "0",
        feeReserveRaw: "1",
        transactionId: duplicateField === "transactionId" ? "a".repeat(64) : "c".repeat(64),
        effectDigest: duplicateField === "effectDigest" ? `sha256:${"b".repeat(64)}` : "d".repeat(64)
      })).toThrow(/globally unique/iu);
    }
  );

  it("canonicalizes accepted public identities and binds the explorer URL", () => {
    const transactionId = "A".repeat(64);
    const effectDigest = "B".repeat(64);

    expect(parseFixturePublicObservation({
      transactionId: `tx:${transactionId}`,
      aelfScanUrl: `https://testnet.aelfscan.io/AELF/tx/${transactionId}`,
      effectKind: "TOKEN_SEED_PAYMENT_APPROVE",
      effectDigest: `sha256:${effectDigest}`,
      observedStateDigest: "c".repeat(64)
    }, "AELF")).toMatchObject({
      transactionId: transactionId.toLowerCase(),
      aelfScanUrl: `https://testnet.aelfscan.io/AELF/tx/${transactionId.toLowerCase()}`,
      effectDigest: effectDigest.toLowerCase()
    });
  });

  it.each([
    ["transactionId", `TX:${"a".repeat(64)}`],
    ["effectDigest", `SHA256:${"b".repeat(64)}`],
    ["aelfScanUrl", `https://testnet.aelfscan.io/AELF/tx/${"a".repeat(64)}?network=test`],
    ["aelfScanUrl", `https://user@testnet.aelfscan.io/AELF/tx/${"a".repeat(64)}`],
    ["aelfScanUrl", `https://testnet.aelfscan.io:443/AELF/tx/${"a".repeat(64)}`]
  ] as const)("rejects non-canonical public %s boundary variants", (field, value) => {
    expect(() => parseFixturePublicObservation({
      transactionId: "a".repeat(64),
      aelfScanUrl: `https://testnet.aelfscan.io/AELF/tx/${"a".repeat(64)}`,
      effectKind: "TOKEN_SEED_PAYMENT_APPROVE",
      effectDigest: "b".repeat(64),
      observedStateDigest: "c".repeat(64),
      [field]: value
    }, "AELF")).toThrow(/public|transaction|effect|AElfScan/iu);
  });
});

function reviewedPlanSource() {
  const plan = {
    schemaVersion: 2,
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
        itemSupply: "10000",
        tradeQuantity: "1",
        decimals: 0,
        priceSymbol: "ELF",
        priceRaw: "100000"
      }
    },
    caps: { AELF: FIXTURE_AELF_CAP_RAW, tDVV: FIXTURE_TDVV_CAP_RAW },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    steps: []
  } as const;
  const steps = FIXTURE_STEP_CATALOG.map((descriptor) => {
    const step = {
      ...descriptor,
      workflowId: `fixture-workflow-${fixtureWorkflowGroup(descriptor.stepId)}`,
      idempotencyKey: `fixture-idempotency-${descriptor.stepId.toLowerCase()}`,
      prepareSpec: createFixturePrepareSpec(descriptor.stepId),
      expiresAt: "2030-01-01T00:00:00.000Z"
    } as const;
    return { ...step, requestDigest: fixtureReviewedRequestDigest(plan, step) };
  });
  return { ...plan, steps } as const;
}
