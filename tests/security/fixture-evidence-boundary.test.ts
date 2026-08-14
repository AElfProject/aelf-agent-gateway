import { describe, expect, it } from "vitest";
import {
  FIXTURE_STEP_CATALOG,
  type PublicFixtureEvidence
} from "../../src/domain/fixture-closure.js";
import { LIVE_CASE_CATALOG, type PublicLiveEvidence } from "../../src/domain/live-acceptance.js";
import type { LiveExecutionCase, ReviewedLiveCasePlan } from "../../scripts/live-acceptance.js";
import {
  bridgeConfirmedFixturesToExact14,
  parsePublicFixtureEvidence
} from "../../scripts/publish-fixture-evidence.js";

describe("fixture public evidence boundary", () => {
  it.each([
    ["credential key", { credential: "secret" }],
    ["internal wallet ID", { walletId: "internal-wallet" }],
    ["signed bytes", { signedBytes: "deadbeef" }],
    ["raw provider payload", { rawProviderPayload: { ok: true } }],
    ["private path", { note: "/Users/operator/private-ledger.json" }],
    ["stack trace", { note: "Error: failure\n    at internal.ts:1:1" }]
  ])("rejects %s while allowing public wallet addresses and tx references", (_name, forbidden) => {
    const source = completeFixtureEvidence();
    expect(() => parsePublicFixtureEvidence({ ...source, ...forbidden })).toThrow();
    expect(parsePublicFixtureEvidence(source).steps[0]!.address).toBe(source.steps[0]!.address);
  });

  it.each([
    ["credential token", "credential-secret"],
    ["private-key token", "private-key-material"],
    ["signed-bytes token", "signed-bytes-deadbeef"],
    ["raw-provider token", "raw-provider-response"],
    ["internal account ID token", "account-id-internal"]
  ])("rejects %s embedded in the allowed runId field", (_name, runId) => {
    const source = { ...completeFixtureEvidence(), runId };
    expect(() => parsePublicFixtureEvidence(source)).toThrow(/positive public allowlist/iu);
  });

  it("bridges only complete confirmed fixture facts into a fresh exact-14 and preserves prior facts", () => {
    const basePlan = exact14Plan();
    const previousEvidence = exact14PreviousEvidence(basePlan);
    const result = bridgeConfirmedFixturesToExact14({
      basePlan,
      fixtureEvidence: completeFixtureEvidence(),
      previousEvidence,
      runId: "exact14-fixture-18",
      revision: "bbbbbbb"
    });

    expect(result.plan.cases).toHaveLength(14);
    expect(new Set(result.plan.cases.map(({ caseId }) => caseId))).toHaveLength(14);
    expect(result.previousEvidence).toBe(previousEvidence);
    expect(result.previousEvidence.cases[0]).toBe(previousEvidence.cases[0]);
    expect(result.mobileDeliveryCount).toBe(0);
    expect(result.plan.cases.find(({ caseId }) => caseId === "DAO-01")?.prepareBody).toMatchObject({
      daoId: "dao-fixture-18"
    });

    expect(() => bridgeConfirmedFixturesToExact14({
      basePlan,
      fixtureEvidence: { ...completeFixtureEvidence(), terminalStatus: "PREFLIGHT" },
      previousEvidence,
      runId: "exact14-fixture-18",
      revision: "bbbbbbb"
    })).toThrow(/COMPLETE|confirmed/iu);
  });

  it("fails closed for missing, mismatched, or non-confirmed predecessor evidence", () => {
    const basePlan = exact14Plan();
    const previousEvidence = exact14PreviousEvidence(basePlan);
    const bridge = (overrides: Partial<PublicLiveEvidence>) => bridgeConfirmedFixturesToExact14({
      basePlan,
      fixtureEvidence: completeFixtureEvidence(),
      previousEvidence: { ...previousEvidence, ...overrides },
      runId: "exact14-fixture-18",
      revision: "bbbbbbb"
    });

    expect(() => bridge({ cases: [] })).toThrow(/14|inventory|case/iu);
    expect(() => bridge({ revision: "9999999" })).toThrow(/revision|predecessor/iu);
    expect(() => bridge({
      cases: previousEvidence.cases.map((entry) => entry.caseId === "CORE-01"
        ? withoutConfirmedEffect(entry)
        : entry)
    })).toThrow(/CORE-01|PASS|confirmed/iu);
    expect(() => bridge({
      cases: previousEvidence.cases.map((entry) => entry.caseId === "CORE-01"
        ? { ...entry, status: "BLOCKED_EXTERNAL", observation: "Readiness only; no confirmed effect." }
        : entry)
    })).toThrow(/CORE-01|PASS|confirmed/iu);
    expect(() => bridge({
      cases: previousEvidence.cases.map((entry) => entry.caseId === "CORE-01"
        ? { ...entry, chainId: "AELF" }
        : entry)
    })).toThrow(/chain|mapping|predecessor/iu);
  });
});

const routes: Readonly<Record<string, readonly [string, string]>> = {
  "CORE-01": ["/transfers/prepare", "/transfers/send"],
  "CORE-02": ["/contracts/write/prepare", "/contracts/write/send"],
  "AWAKEN-01": ["/defi/awaken/swaps/prepare", "/defi/awaken/swaps/send"],
  "DAO-01": ["/dao/proposals/prepare", "/dao/proposals/send"],
  "DAO-02": ["/dao/votes/prepare", "/dao/votes/send"],
  "NFT-01": ["/nfts/collections/prepare", "/nfts/collections/send"],
  "NFT-02": ["/nfts/items/prepare", "/nfts/items/send"],
  "NFT-03": ["/nfts/listings/prepare", "/nfts/listings/send"],
  "NFT-04": ["/nfts/purchases/prepare", "/nfts/purchases/send"],
  "NFT-05": ["/nfts/transfers/prepare", "/nfts/transfers/send"],
  "TOKEN-02": ["/tokens/seeds/purchase/prepare", "/tokens/seeds/purchase/send"],
  "TOKEN-03": ["/tokens/create/prepare", "/tokens/create/send"],
  "TOKEN-04": ["/tokens/issues/prepare", "/tokens/issues/send"]
};

function exact14Plan(): ReviewedLiveCasePlan {
  const cases = LIVE_CASE_CATALOG.map((descriptor, index): LiveExecutionCase => {
    const common = {
      caseId: descriptor.caseId,
      chainId: descriptor.chainId,
      domain: descriptor.domain,
      contract: `fixture.contract.${descriptor.caseId}`,
      method: `Method${index}`,
      valueRaw: "0",
      allowanceRaw: "0",
      feeCapRaw: "0",
      operatorCaseCapRaw: descriptor.classification === "READ" ? "0" : "1000000",
      expiresAt: "2030-01-01T00:00:00.000Z",
      risk: "HIGH" as const,
      payloadHash: index.toString(16).repeat(64)
    };
    if (descriptor.classification === "READ") return { ...common, readInput: { symbol: "NYXGOV" } };
    const route = routes[descriptor.caseId]!;
    return { ...common, preparePath: route[0], sendPath: route[1], prepareBody: { fixture: descriptor.caseId } };
  });
  return {
    schemaVersion: 1,
    runId: "base-exact14",
    revision: "aaaaaaa",
    targetChain: "tDVV",
    normalCapRaw: "200000000",
    approvalProvider: "LOCAL",
    decisionOwner: "fixture-owner",
    intentOwner: "fixture-owner",
    cases
  };
}

function withoutConfirmedEffect(entry: PublicLiveEvidence["cases"][number]) {
  const { effectCount: _effectCount, transactionReference: _transactionReference, ...rest } = entry;
  return { ...rest, status: "NOT_RUN" as const };
}

function exact14PreviousEvidence(basePlan: ReviewedLiveCasePlan): PublicLiveEvidence {
  return {
    revision: basePlan.revision,
    generatedAt: "2029-12-31T00:00:00.000Z",
    cases: LIVE_CASE_CATALOG.map((descriptor) => descriptor.caseId === "CORE-01" ? {
      caseId: descriptor.caseId,
      executedAt: "2029-12-31T00:00:00.000Z",
      chainId: descriptor.chainId,
      status: "PASS",
      boundedValue: "0.008 ELF",
      effectCount: 1,
      transactionReference: `tx:${"f".repeat(64)}`,
      observation: "Confirmed on public chain."
    } : {
      caseId: descriptor.caseId,
      executedAt: "2029-12-31T00:00:00.000Z",
      chainId: descriptor.chainId,
      status: "NOT_RUN",
      observation: "Not run."
    })
  };
}

function completeFixtureEvidence(): PublicFixtureEvidence {
  const identityByStep: Record<string, Partial<PublicFixtureEvidence["steps"][number]>> = {
    "FT-CREATE": { symbol: "NYXGOV", publicId: "token-NYXGOV" },
    "DAO-CREATE": { publicId: "dao-fixture-18" },
    "DAO-PROPOSAL": { publicId: "proposal-fixture-18" },
    "NFT-COLLECTION-CREATE": { symbol: "NYXART-0", publicId: "collection-fixture-18" },
    "NFT-ITEM-CREATE": { publicId: "item-fixture-18", quantity: "1" },
    "NFT-LIST": { publicId: "listing-fixture-18", amountRaw: "100000", quantity: "1" }
  };
  return {
    schemaVersion: 1,
    runId: "fixture-run-18",
    revision: "aaaaaaa",
    generatedAt: "2030-01-01T00:00:00.000Z",
    terminalStatus: "COMPLETE",
    steps: FIXTURE_STEP_CATALOG.map((step, index) => {
      const txId = index.toString(16).padStart(64, "0");
      return {
        stepId: step.stepId,
        operation: step.operation,
        chainId: step.chainId,
        walletRole: step.walletRole,
        address: step.walletRole === "seller" ? `2${"A".repeat(49)}` : `o${"B".repeat(49)}`,
        ...identityByStep[step.stepId],
        transactionId: `tx:${txId}`,
        aelfScanUrl: `https://aelfscan.io/${step.chainId}/tx/${txId}`,
        effect: { kind: step.expectedEffectKind, digest: `sha256:${(index + 1).toString(16).padStart(64, "0")}` },
        observedStateDigest: `sha256:${(index + 20).toString(16).padStart(64, "0")}`,
        terminalStatus: "CONFIRMED" as const
      };
    })
  };
}
