import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  LIVE_CASE_GATE_REGISTRY,
  assertCompleteLiveCaseGateRegistry,
  evaluateLiveCaseReadiness,
  type LiveCaseFacts,
  type LiveCaseFactsByCaseId,
  type LiveCaseReadinessResult,
  type WalletExposureFacts,
  type AwakenSwapFacts,
  type TokenCreateFacts,
  type TokenSeedPurchaseFacts
} from "../../src/domain/live-case-readiness.js";
import { LIVE_CASE_CATALOG, type LiveCaseId } from "../../src/domain/live-acceptance.js";
import {
  LiveCaseReadinessService,
  LiveCaseReadinessServiceError,
  type LiveCaseReadContext,
  type LiveCaseReadinessReaders
} from "../../src/services/live-case-readiness-service.js";

const now = "2030-01-01T00:00:00.000Z";
const later = "2030-01-01T00:05:00.000Z";
const digestA = "a".repeat(64);
const digestB = "b".repeat(64);
const eforestPackageVersion = "0.4.3";

describe("closed live-case readiness registry", () => {
  it("contains every catalog case exactly once with immutable reviewed metadata", () => {
    const catalogIds = LIVE_CASE_CATALOG.map(({ caseId }) => caseId);
    const registryIds = Object.keys(LIVE_CASE_GATE_REGISTRY);

    expect(Object.isFrozen(LIVE_CASE_GATE_REGISTRY)).toBe(true);
    expect(registryIds).toEqual(catalogIds);
    expect(new Set(registryIds).size).toBe(LIVE_CASE_CATALOG.length);
    for (const descriptor of LIVE_CASE_CATALOG) {
      expect(LIVE_CASE_GATE_REGISTRY[descriptor.caseId]).toMatchObject({
        caseId: descriptor.caseId,
        chainId: descriptor.chainId,
        classification: descriptor.classification,
        budgetClass: descriptor.budgetClass,
        ...(descriptor.scenarioCapRaw === undefined ? {} : { scenarioCapRaw: descriptor.scenarioCapRaw }),
        revalidateBeforePrepare: descriptor.classification === "WRITE"
      });
    }
  });

  it("is deletion-sensitive and rejects missing, duplicate, and extra definitions", () => {
    const { [LIVE_CASE_CATALOG[0]!.caseId]: _removed, ...missing } = LIVE_CASE_GATE_REGISTRY;
    expect(() => assertCompleteLiveCaseGateRegistry(missing)).toThrow(/exactly once/iu);

    expect(() => assertCompleteLiveCaseGateRegistry([
      ...Object.values(LIVE_CASE_GATE_REGISTRY),
      LIVE_CASE_GATE_REGISTRY["CORE-01"]
    ])).toThrow(/exactly once/iu);

    expect(() => assertCompleteLiveCaseGateRegistry({
      ...LIVE_CASE_GATE_REGISTRY,
      "UNKNOWN-01": LIVE_CASE_GATE_REGISTRY["CORE-01"]
    })).toThrow(/exactly once/iu);
  });

  it.each(LIVE_CASE_CATALOG.map(({ caseId }) => caseId))(
    "%s reaches READY only from its distinct typed fact",
    (caseId) => {
      expect(evaluateLiveCaseReadiness(readyFacts(caseId))).toEqual({ status: "READY" });
    }
  );

  it.each([
    ["CORE-01", "ALREADY_CONFIRMED", { alreadyConfirmed: true }],
    ["CORE-02", "HARMLESS_CONTRACT", { harmlessContractReady: false }],
    ["AWAKEN-01", "LIQUIDITY", { pair: { ...awakenPair(), liquidityRaw: "0" } }],
    ["DAO-01", "PROPOSER_AUTHORITY", { proposerAuthority: false }],
    ["DAO-02", "ACTIVE_PROPOSAL", { proposal: { ...daoProposal(), active: false } }],
    ["NFT-01", "DISPOSABLE_SYMBOL", { disposableSymbol: false }],
    ["NFT-02", "OWNED_COLLECTION", { ownedCollection: false }],
    ["NFT-03", "OWNED_ITEM", { ownedItem: false }],
    ["NFT-04", "ACTIVE_LISTING", { listing: { ...nftListing(), active: false } }],
    ["NFT-05", "RECIPIENT", { recipientReady: false }],
    ["TOKEN-01", "STABLE_QUOTE", { quote: { ...tokenQuote(), status: "REGISTERED" } }],
    ["TOKEN-02", "MAINCHAIN_FUNDING", { mainChainFundingCurrent: false }],
    ["TOKEN-03", "TOKEN_CREATE_SYNC", { seedPurchaseConfirmed: false }],
    ["TOKEN-04", "TOKEN_CREATE_SYNC", { createSyncedOnTdvv: false }]
  ] as const)("%s returns its immediate case-specific %s prerequisite", (caseId, prerequisiteCode, patch) => {
    const result = evaluateLiveCaseReadiness({ ...readyFacts(caseId), ...patch } as LiveCaseFacts);
    expect(result).toMatchObject({ status: "BLOCKED_EXTERNAL", prerequisiteCode });
    const nextAction = result.status === "BLOCKED_EXTERNAL" ? result.nextAction : "";
    expect(nextAction.length).toBeGreaterThanOrEqual(10);
    expect(nextAction.length).toBeLessThanOrEqual(500);
    expect(nextAction).not.toMatch(/(?:\/Users\/|\/home\/|https?:\/\/|file:\/\/)/iu);
  });

  it.each([
    ["NFT-02", { collectionScopeReady: false }, "OWNED_COLLECTION"],
    ["NFT-02", { collectionMatchCount: 0 }, "OWNED_COLLECTION"],
    ["NFT-02", { collectionMatchCount: 2 }, "OWNED_COLLECTION"],
    ["NFT-03", { itemScopeReady: false }, "OWNED_ITEM"],
    ["NFT-03", { itemMatchCount: 2 }, "OWNED_ITEM"],
    ["NFT-04", { listingScopeReady: false }, "ACTIVE_LISTING"],
    ["NFT-04", { listingMatchCount: 0 }, "ACTIVE_LISTING"],
    ["NFT-05", { itemMatchCount: 2 }, "OWNED_ITEM"]
  ] as const)("maps missing or non-unique %s provider scope to %s", (caseId, patch, prerequisiteCode) => {
    expect(evaluateLiveCaseReadiness({ ...readyFacts(caseId), ...patch } as LiveCaseFacts)).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisiteCode
    });
  });

  it.each([
    ["CORE-01", { binding: { ...binding("CORE-01"), observedCaseDigest: digestB } }, "CASE_IDENTITY"],
    ["AWAKEN-01", { quote: { ...awakenQuote(), expiresAt: now } }, "FRESHNESS"],
    ["DAO-02", { proposal: { ...daoProposal(), proposalIdMatches: false } }, "ACTIVE_PROPOSAL"],
    ["NFT-04", { listing: { ...nftListing(), sellerMatches: false } }, "ACTIVE_LISTING"],
    ["TOKEN-01", { quote: { ...tokenQuote(), contractSetHash: digestB } }, "CONTRACT_SET"]
  ] as const)("blocks %s when provider identity or freshness protection is removed", (caseId, patch, code) => {
    expect(evaluateLiveCaseReadiness({ ...readyFacts(caseId), ...patch } as LiveCaseFacts)).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisiteCode: code
    });
  });

  it("checks exposure, exact boundaries, rights, balance, allowance, and recipient without side effects", () => {
    const boundary = readyFacts("AWAKEN-01");
    expect(evaluateLiveCaseReadiness({
      ...boundary,
      wallet: {
        ...boundary.wallet,
        valueRaw: "100000",
        allowanceExposureRaw: "800000",
        feeRaw: "100000",
        balanceRaw: "200000",
        allowanceRaw: "100000",
        requiredAllowanceRaw: "100000"
      }
    })).toEqual({ status: "READY" });

    expect(evaluateLiveCaseReadiness({
      ...boundary,
      wallet: { ...boundary.wallet, feeRaw: "100001", valueRaw: "100000", allowanceExposureRaw: "800000" }
    })).toMatchObject({ prerequisiteCode: "BALANCE" });
    expect(evaluateLiveCaseReadiness({
      ...boundary,
      wallet: {
        ...boundary.wallet,
        feeRaw: "100001",
        valueRaw: "100000",
        allowanceExposureRaw: "800000",
        caseCapRaw: "1000001"
      }
    })).toMatchObject({ prerequisiteCode: "BALANCE" });
    expect(evaluateLiveCaseReadiness({
      ...boundary,
      wallet: { ...boundary.wallet, operatorRemainingRaw: "200000001" }
    })).toMatchObject({ prerequisiteCode: "BALANCE" });
    expect(evaluateLiveCaseReadiness({
      ...boundary,
      wallet: { ...boundary.wallet, allowanceRaw: "99999", requiredAllowanceRaw: "100000" }
    })).toMatchObject({ prerequisiteCode: "ALLOWANCE" });
    expect(evaluateLiveCaseReadiness({
      ...boundary,
      wallet: { ...boundary.wallet, ownerAuthority: false }
    })).toMatchObject({ prerequisiteCode: "OWNER_WALLET" });
  });

  it("keeps TOKEN-01 read-only and does not treat its quote or tDVV funds as Token authorization", () => {
    const token01 = evaluateLiveCaseReadiness(readyFacts("TOKEN-01"));
    expect(token01).toEqual({ status: "READY" });
    expect(readyFacts("TOKEN-01")).toMatchObject({
      classification: "TOKEN_QUOTE",
      valueRaw: "0",
      allowanceRaw: "0",
      effectCount: 0,
      tokenBudgetStatus: "UNAPPROVED"
    });

    expect(evaluateLiveCaseReadiness({
      ...(readyFacts("TOKEN-02") as TokenSeedPurchaseFacts),
      mainChainFundingCurrent: false,
      tdvvFundingCurrent: true,
      tokenBudgetStatus: "APPROVED"
    })).toMatchObject({ prerequisiteCode: "MAINCHAIN_FUNDING" });
    expect(evaluateLiveCaseReadiness({
      ...(readyFacts("TOKEN-02") as TokenSeedPurchaseFacts),
      mainChainFundingCurrent: true,
      tokenBudgetStatus: "UNAPPROVED"
    })).toMatchObject({ prerequisiteCode: "TOKEN_APPROVAL" });
    expect(evaluateLiveCaseReadiness({
      ...(readyFacts("TOKEN-03") as TokenCreateFacts),
      seedPurchaseConfirmed: false,
      quoteAvailable: true
    })).toMatchObject({ prerequisiteCode: "TOKEN_CREATE_SYNC" });
  });
});

describe("LiveCaseReadinessService", () => {
  it("uses explicit bounded readers for all 14 cases and returns one terminal result per case", async () => {
    const readers = fakeReaders();
    const service = new LiveCaseReadinessService(readers, { pageSize: 20, providerTimeoutMs: 15_000 });
    const results = await service.evaluateAll({ evaluatedAt: now });

    expect(results).toHaveLength(14);
    expect(results.map(({ caseId }) => caseId)).toEqual(LIVE_CASE_CATALOG.map(({ caseId }) => caseId));
    expect(results.every(({ result }) => result.status === "READY")).toBe(true);
    for (const reader of allReaderMocks(readers)) {
      expect(reader).toHaveBeenCalledOnce();
      expect(reader).toHaveBeenCalledWith(expect.objectContaining({
        evaluatedAt: now,
        pageSize: 20,
        timeoutMs: 15_000,
        signal: expect.any(AbortSignal)
      }));
    }
  });

  it("rejects unknown cases and out-of-range provider bounds before a read", async () => {
    const readers = fakeReaders();
    expect(() => new LiveCaseReadinessService(readers, { pageSize: 21, providerTimeoutMs: 15_000 }))
      .toThrow(LiveCaseReadinessServiceError);
    expect(() => new LiveCaseReadinessService(readers, { pageSize: 20, providerTimeoutMs: 15_001 }))
      .toThrow(LiveCaseReadinessServiceError);

    const service = new LiveCaseReadinessService(readers);
    await expect(service.evaluate({ caseId: "UNKNOWN-01", evaluatedAt: now }))
      .rejects.toMatchObject({ code: "LIVE_CASE_UNKNOWN" });
    expect(allReaderMocks(readers).every((reader) => reader.mock.calls.length === 0)).toBe(true);
  });

  it("does not cache READY and turns provider failure or identity drift into a fresh bounded blocker", async () => {
    const readers = fakeReaders();
    const service = new LiveCaseReadinessService(readers);
    await expect(service.evaluate({ caseId: "AWAKEN-01", evaluatedAt: now })).resolves.toMatchObject({
      result: { status: "READY" }
    });
    await expect(service.evaluate({ caseId: "AWAKEN-01", evaluatedAt: now })).resolves.toMatchObject({
      result: { status: "READY" }
    });
    expect(readers.awaken.readSwap).toHaveBeenCalledTimes(2);

    readers.awaken.readSwap.mockRejectedValueOnce(new Error("raw provider response with private detail"));
    await expect(service.evaluate({ caseId: "AWAKEN-01", evaluatedAt: now })).resolves.toEqual({
      caseId: "AWAKEN-01",
      result: blocked("ENDPOINT")
    });

    readers.awaken.readSwap.mockResolvedValueOnce({
      ...readyFacts("AWAKEN-01"),
      binding: { ...binding("AWAKEN-01"), observedIdentity: "changed-identity" }
    });
    await expect(service.evaluate({ caseId: "AWAKEN-01", evaluatedAt: now })).resolves.toMatchObject({
      result: { status: "BLOCKED_EXTERNAL", prerequisiteCode: "CASE_IDENTITY" }
    });
  });

  it("fails closed when a reader ignores the bounded abort signal", async () => {
    const readers = fakeReaders();
    readers.awaken.readSwap.mockImplementationOnce(async () => await new Promise(() => undefined));
    const service = new LiveCaseReadinessService(readers, { providerTimeoutMs: 1 });
    await expect(service.evaluate({ caseId: "AWAKEN-01", evaluatedAt: now })).resolves.toEqual({
      caseId: "AWAKEN-01",
      result: blocked("ENDPOINT")
    });
  });

  it("exposes no prepare, approve, sign, send, or broadcast capability", () => {
    const readers = fakeReaders();
    const service = new LiveCaseReadinessService(readers);
    const surface = [...Object.keys(readers), ...Object.getOwnPropertyNames(Object.getPrototypeOf(service))].join(" ");
    expect(surface).not.toMatch(/prepare|approve|sign|send|broadcast/iu);
  });

  it("has explicit production callers for every case and no generic fallback or prefix dispatch", () => {
    const source = [
      readFileSync("src/domain/live-case-readiness.ts", "utf8"),
      readFileSync("src/services/live-case-readiness-service.ts", "utf8")
    ].join("\n");
    expect(source).not.toMatch(/unavailableTypedCaseFact|startsWith\s*\(/u);
    for (const method of [
      "readTransfer", "readHarmlessContract", "readSwap", "readProposalCreate", "readVote",
      "readCollectionCreate", "readItemCreate", "readListing", "readPurchase", "readQuote",
      "readSeedPurchase", "readCreate", "readIssue"
    ]) {
      expect(source).toContain(method);
    }
  });
});

function readyFacts<CaseId extends LiveCaseId>(caseId: CaseId): LiveCaseFactsByCaseId[CaseId] {
  return readyFactsUnion(caseId) as LiveCaseFactsByCaseId[CaseId];
}

function readyFactsUnion(caseId: LiveCaseId): LiveCaseFacts {
  switch (caseId) {
    case "CORE-01": return {
      classification: "CORE_TRANSFER",
      binding: binding(caseId),
      wallet: wallet(),
      tokenSymbol: "ELF",
      recipientReady: true,
      alreadyConfirmed: false
    };
    case "CORE-02": return {
      classification: "CORE_CONTRACT",
      binding: binding(caseId),
      wallet: wallet({ valueRaw: "0", requiredAllowanceRaw: "0" }),
      harmlessContractReady: true,
      reviewedMethodReady: true,
      callerAuthority: true
    };
    case "AWAKEN-01": return {
      classification: "AWAKEN_SWAP",
      binding: binding(caseId),
      wallet: wallet({ valueRaw: "100000", requiredAllowanceRaw: "100000", allowanceRaw: "100000" }),
      pair: awakenPair(),
      quote: awakenQuote()
    };
    case "DAO-01": return {
      classification: "DAO_PROPOSAL_CREATE",
      binding: binding(caseId),
      wallet: wallet(),
      proposerAuthority: true,
      harmlessTargetReady: true,
      proposalFixtureReady: true
    };
    case "DAO-02": return {
      classification: "DAO_VOTE",
      binding: binding(caseId),
      wallet: wallet({ requiredAllowanceRaw: "100000", allowanceRaw: "100000" }),
      proposal: daoProposal(),
      voterAuthority: true,
      votingPowerRaw: "100000"
    };
    case "NFT-01": return {
      classification: "NFT_COLLECTION_CREATE",
      binding: binding(caseId),
      wallet: wallet(),
      symbol: "NYXC",
      disposableSymbol: true,
      creatorAuthority: true,
      seedAvailable: true,
      quantity: 1
    };
    case "NFT-02": return {
      classification: "NFT_ITEM_CREATE",
      binding: binding(caseId),
      wallet: wallet(),
      collectionScopeReady: true,
      collectionMatchCount: 1,
      ownedCollection: true,
      creatorAuthority: true,
      metadataDigestMatches: true,
      recipientReady: true,
      quantity: 1
    };
    case "NFT-03": return {
      classification: "NFT_LISTING",
      binding: binding(caseId),
      wallet: wallet({ requiredAllowanceRaw: "1", allowanceRaw: "1" }),
      itemScopeReady: true,
      itemMatchCount: 1,
      ownedItem: true,
      marketplaceReady: true,
      listingTermsBounded: true,
      listingExpiresAt: later,
      quantity: 1
    };
    case "NFT-04": return {
      classification: "NFT_PURCHASE",
      binding: binding(caseId),
      wallet: wallet({ valueRaw: "100000", requiredAllowanceRaw: "100000", allowanceRaw: "100000" }),
      listingScopeReady: true,
      listingMatchCount: 1,
      listing: nftListing(),
      quote: nftQuote(),
      quantity: 1
    };
    case "NFT-05": return {
      classification: "NFT_TRANSFER",
      binding: binding(caseId),
      wallet: wallet(),
      itemScopeReady: true,
      itemMatchCount: 1,
      ownedItem: true,
      recipientReady: true,
      quantity: 1
    };
    case "TOKEN-01": return {
      classification: "TOKEN_QUOTE",
      binding: binding(caseId),
      symbol: "NYXQA",
      quote: tokenQuote(),
      providerPackageVersion: eforestPackageVersion,
      expectedProviderPackageVersion: eforestPackageVersion,
      valueRaw: "0",
      allowanceRaw: "0",
      effectCount: 0,
      tokenBudgetStatus: "UNAPPROVED"
    };
    case "TOKEN-02": return {
      classification: "TOKEN_SEED_PURCHASE",
      binding: binding(caseId),
      mainChainFundingCurrent: true,
      tdvvFundingCurrent: true,
      tokenBudgetStatus: "APPROVED",
      completeTokenCap: true
    };
    case "TOKEN-03": return {
      classification: "TOKEN_CREATE",
      binding: binding(caseId),
      seedPurchaseConfirmed: true,
      quoteAvailable: true,
      createAuthority: true,
      createConfigurationCurrent: true
    };
    case "TOKEN-04": return {
      classification: "TOKEN_ISSUE",
      binding: binding(caseId),
      wallet: wallet(),
      createSyncedOnTdvv: true,
      issueAuthority: true,
      recipientReady: true,
      issueAmountBounded: true
    };
  }
}

function binding(caseId: LiveCaseId) {
  const descriptor = LIVE_CASE_CATALOG.find((entry) => entry.caseId === caseId)!;
  return {
    caseId,
    chainId: descriptor.chainId,
    evaluatedAt: now,
    observedAt: now,
    expiresAt: later,
    endpointReady: true,
    configurationReady: true,
    requestedIdentity: `identity-${caseId.toLowerCase()}`,
    observedIdentity: `identity-${caseId.toLowerCase()}`,
    reviewedCaseDigest: digestA,
    observedCaseDigest: digestA,
    expectedContractSetHash: digestA,
    observedContractSetHash: digestA
  } as const;
}

function wallet(overrides: Partial<WalletExposureFacts> = {}): WalletExposureFacts {
  return { ...walletBase(), ...overrides };
}

function walletBase(): WalletExposureFacts {
  return {
    ownerWalletReady: true,
    ownerAuthority: true,
    recipientReady: true,
    valueRaw: "100000",
    allowanceExposureRaw: "0",
    feeRaw: "10000",
    balanceRaw: "200000",
    allowanceRaw: "0",
    requiredAllowanceRaw: "0",
    caseCapRaw: "1000000",
    operatorRemainingRaw: "200000000"
  };
}

function awakenPair() {
  return {
    chainId: "tDVV" as const,
    symbolIn: "ELF" as const,
    symbolOut: "USDT" as const,
    pairIdentityMatches: true,
    routerContractsMatch: true,
    liquidityRaw: "1"
  };
}

function awakenQuote() {
  return {
    chainId: "tDVV" as const,
    symbolIn: "ELF" as const,
    symbolOut: "USDT" as const,
    amountInRaw: "100000",
    amountOutRaw: "1",
    routeIdentityMatches: true,
    quotedAt: now,
    expiresAt: later
  };
}

function daoProposal() {
  return {
    chainId: "tDVV" as const,
    proposalIdMatches: true,
    active: true,
    targetAndMethodMatch: true,
    expiresAt: later
  };
}

function nftListing() {
  return {
    chainId: "tDVV" as const,
    listingIdMatches: true,
    sellerMatches: true,
    active: true,
    quantity: 1,
    observedAt: now,
    expiresAt: later
  };
}

function nftQuote() {
  return {
    chainId: "tDVV" as const,
    listingIdMatches: true,
    sellerMatches: true,
    quantity: 1,
    totalPriceRaw: "100000",
    observedAt: now,
    expiresAt: later
  };
}

function tokenQuote() {
  return {
    symbol: "NYXQA",
    tokenType: "FT" as const,
    status: "AVAILABLE" as const,
    priceSymbol: "ELF" as const,
    priceAmount: "2",
    quoteId: digestA,
    contractSetHash: digestA,
    quotedAt: now,
    expiresAt: later
  };
}

function fakeReaders() {
  const readers = {
    core: {
      readTransfer: vi.fn(async () => readyFacts("CORE-01")),
      readHarmlessContract: vi.fn(async () => readyFacts("CORE-02"))
    },
    awaken: { readSwap: vi.fn(async () => readyFacts("AWAKEN-01")) },
    dao: {
      readProposalCreate: vi.fn(async () => readyFacts("DAO-01")),
      readVote: vi.fn(async () => readyFacts("DAO-02"))
    },
    nft: {
      readCollectionCreate: vi.fn(async () => readyFacts("NFT-01")),
      readItemCreate: vi.fn(async () => readyFacts("NFT-02")),
      readListing: vi.fn(async () => readyFacts("NFT-03")),
      readPurchase: vi.fn(async () => readyFacts("NFT-04")),
      readTransfer: vi.fn(async () => readyFacts("NFT-05"))
    },
    token: {
      readQuote: vi.fn(async () => readyFacts("TOKEN-01")),
      readSeedPurchase: vi.fn(async () => readyFacts("TOKEN-02")),
      readCreate: vi.fn(async () => readyFacts("TOKEN-03")),
      readIssue: vi.fn(async () => readyFacts("TOKEN-04"))
    }
  };
  return readers satisfies LiveCaseReadinessReaders;
}

type MockReaders = ReturnType<typeof fakeReaders>;

function allReaderMocks(readers: MockReaders) {
  return [
    readers.core.readTransfer,
    readers.core.readHarmlessContract,
    readers.awaken.readSwap,
    readers.dao.readProposalCreate,
    readers.dao.readVote,
    readers.nft.readCollectionCreate,
    readers.nft.readItemCreate,
    readers.nft.readListing,
    readers.nft.readPurchase,
    readers.nft.readTransfer,
    readers.token.readQuote,
    readers.token.readSeedPurchase,
    readers.token.readCreate,
    readers.token.readIssue
  ];
}

function blocked(prerequisiteCode: "ENDPOINT"): LiveCaseReadinessResult {
  return {
    status: "BLOCKED_EXTERNAL",
    prerequisiteCode,
    nextAction: "Restore the required bounded public read endpoint before retrying."
  };
}
