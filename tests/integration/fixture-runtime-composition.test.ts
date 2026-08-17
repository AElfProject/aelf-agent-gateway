import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import { projectFixtureObservationFields } from "../../src/adapters/fixture-observation-projector.js";
import {
  buildApp,
  composeFixtureCandidateRuntime,
  composeFixtureCandidateServices
} from "../../src/app.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import {
  createDisabledFixtureCandidateConfig
} from "../../src/config/fixture-closure.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import type {
  FixturePlanStep,
  PrivateFixtureLedger,
  ReviewedFixturePlan
} from "../../src/domain/fixture-closure.js";
import { parseFixtureFreshPrepareFacts } from "../../src/services/fixture-prepare-resolver.js";
import type { FixtureReadinessFacts } from "../../src/services/fixture-readiness-service.js";
import { createProductionFixtureClosureComposition } from "../../scripts/fixture-closure.js";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (root) =>
    await rm(root, { recursive: true, force: true })
  ));
});

describe("fixture candidate production composition", () => {
  it("derives an isolated LOCAL/no-Mobile runtime without mutating the normal Gateway config", () => {
    const normal = loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/fixture-candidate-home" });
    const original = structuredClone(normal);
    const composition = composeFixtureCandidateRuntime(
      normal,
      createDisabledFixtureCandidateConfig()
    );

    expect(normal).toEqual(original);
    expect(composition.state).toEqual({
      mode: "PREFLIGHT_ONLY",
      writeMode: "disabled",
      approvalProvider: "LOCAL",
      mobileDeliveryCount: 0,
      enabledDomains: [],
      fixtureOperations: {
        daoCreateWriteEnabled: false,
        nftSeedQuoteEnabled: false,
        nftSeedWriteEnabled: false
      }
    });
    expect(composition.runtimeConfig.writeMode).toBe("disabled");
    expect(composition.runtimeConfig.approval.provider).toBe("LOCAL");
    expect(composition.runtimeConfig.fixtureOperations).toMatchObject({
      daoCreateWriteEnabled: false,
      nftSeedQuoteEnabled: false,
      nftSeedWriteEnabled: false
    });
    expect(composition.runtimeConfig.domainProviders.awaken.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.awaken.chains.tDVV.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.tomorrowDao.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.tomorrowDao.chains.tDVV.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.chains.tDVV.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.token?.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.token?.chains.tDVV.writeEnabled).toBe(false);
  });

  it("fails closed when a candidate attempts to start with writes, NYXID, Mobile, or a domain enabled", () => {
    const config = createDisabledFixtureCandidateConfig();
    for (const candidate of [
      { ...config, writeMode: "enabled" },
      { ...config, approvalProvider: "NYXID" },
      { ...config, mobileDeliveryCount: 1 },
      { ...config, enabledDomains: ["DAO"] }
    ]) {
      expect(() => composeFixtureCandidateRuntime(
        loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/fixture-candidate-home" }),
        candidate as never
      )).toThrow(/disabled|LOCAL|Mobile|domain/iu);
    }
  });

  it("exposes READY only with both runner dependencies and otherwise returns typed degraded states", () => {
    expect(composeFixtureCandidateServices({})).toEqual({
      status: "DISABLED",
      blockerCode: "FIXTURE_CANDIDATE_DISABLED"
    });
    expect(composeFixtureCandidateServices({ gateway: {} as never })).toEqual({
      status: "DEGRADED",
      blockerCode: "FIXTURE_CANDIDATE_DEPENDENCY_MISSING"
    });
    const ready = composeFixtureCandidateServices({
      gateway: {} as never,
      readiness: {} as never
    });
    expect(ready.status).toBe("READY");
    if (ready.status !== "READY") throw new Error("Fixture candidate should be ready");
    expect(ready.createRunner({} as never)).toBeInstanceOf(Object);
  });

  it("exposes the shipped app-inject execution composition", () => {
    const composition = createProductionFixtureClosureComposition({
      NODE_ENV: "test",
      HOME: "/tmp/fixture-candidate-home"
    });

    expect(
      composition.compose,
      "production execution must call the governed Gateway routes through app.inject"
    ).toBeTypeOf("function");
  });

  it("projects the confirmed proposal identity instead of the parent DAO identity", () => {
    const proposalId = "6".repeat(64);
    expect(projectFixtureObservationFields({
      stepId: "DAO-PROPOSAL",
      prepareFacts: {
        kind: "DAO-PROPOSAL",
        daoId: "2".repeat(64),
        schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
        voteSchemeId: "3".repeat(64),
        activeTimePeriod: "3600",
        activeStartTime: "0",
        activeEndTime: "0",
        daoContract: `ELF_${"D".repeat(48)}_tDVV`,
        proposalToken: "4".repeat(64)
      },
      transactionDetails: { logs: [{ name: "ProposalCreated", proposalId }] }
    }).publicId).toBe(proposalId);
  });

  it("projects the confirmed listing identity from the transaction effect", () => {
    const listingId = "7".repeat(64);
    expect(projectFixtureObservationFields({
      stepId: "NFT-LIST",
      prepareFacts: {
        kind: "NFT-LIST",
        paymentAmount: "0.001",
        listingDurationSeconds: 3600
      },
      transactionDetails: { logs: [{ name: "Listed", listingId }] }
    }).publicId).toBe(listingId);
  });

  it("runs the production composition through the real readiness service with an inert reader", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-runtime-composition-"));
    temporaryRoots.push(root);
    const bundle = await bootstrapRepositoryBundle({
      sqlite: { filename: join(root, "fixture.sqlite") }
    });
    const plan = productionFixturePlan();
    await Promise.all(Object.values(plan.wallets).map(async (wallet, index) => {
      await bundle.walletRepository.create({
        id: wallet.walletId,
        ownerNyxUserId: wallet.ownerNyxUserId,
        walletType: "EOA",
        baseAddress: wallet.address,
        aelfAddress: `ELF_${wallet.address}_AELF`,
        tdvvAddress: `ELF_${wallet.address}_tDVV`,
        storageRef: `portkey-eoa://wallets/${wallet.walletId}`,
        active: index === 0,
        createdAt: new Date().toISOString()
      });
    }));
    const read = vi.fn(async (context): Promise<FixtureReadinessFacts> =>
      productionReadyFacts(context.plan, context.step, context.checkedAt)
    );
    const composition = createProductionFixtureClosureComposition({
      NODE_ENV: "test",
      HOME: root,
      GATEWAY_BEARER_TOKEN: "fixture-runtime-token",
      GATEWAY_ADMIN_NYX_USER_IDS: "fixture-owner"
    }, {
      openRepositoryBundle: async () => bundle,
      fixtureReadinessReader: { read }
    });
    const ledger = memoryLedgerRepository();
    const session = await composition.compose!({ plan, repository: ledger });

    try {
      await expect(session.runner.run({ plan, execute: false })).resolves.toMatchObject({
        mode: "PREFLIGHT",
        exitCode: 0
      });
      expect(read).toHaveBeenCalledTimes(plan.steps.length);
      expect(session.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
    } finally {
      await session.close();
    }
  });

  it("composes an Awaken API base URL that cannot produce a double-slash provider path", async () => {
    const gatewayToken = "fixture-awaken-composition-token";
    const seenApiBaseUrls: string[] = [];
    const runtimeConfig = loadRuntimeConfig({
      NODE_ENV: "test",
      HOME: "/tmp/fixture-candidate-home",
      GATEWAY_BEARER_TOKEN: gatewayToken,
      AWAKEN_PROVIDER_ENABLED: "true",
      AWAKEN_API_BASE_URL: "https://awaken.example/provider-root///"
    });
    runtimeConfig.identity = { mode: "trusted_headers", adminSubjectIds: new Set() };
    const awakenReadSdk: AwakenReadSdk = {
      async getAwakenSwapQuote() {
        throw new Error("not used");
      },
      async getAwakenPair(config) {
        seenApiBaseUrls.push(config.apiBaseUrl);
        return {
          id: "fixture-awaken-pair",
          address: `ELF_${"B".repeat(48)}_tDVV`,
          token0: { symbol: "ELF", decimals: 8 },
          token1: { symbol: "USDT", decimals: 6 },
          feeRate: "0.003",
          price: "1",
          tvl: "1",
          valueLocked0: "1",
          valueLocked1: "1"
        };
      },
      async getAwakenLiquidityPositions() {
        throw new Error("not used");
      }
    };
    const app = await buildApp({ runtimeConfig, awakenReadSdk });

    try {
      const response = await app.inject({
        method: "GET",
        url: "/defi/awaken/pairs?chainId=tDVV&token0=ELF&token1=USDT",
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          "x-nyxid-user-id": "fixture-awaken-user"
        }
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(seenApiBaseUrls).toEqual(["https://awaken.example/provider-root"]);
      expect(new URL(`${seenApiBaseUrls[0]}/api/app/trade-pairs`).pathname)
        .toBe("/provider-root/api/app/trade-pairs");
    } finally {
      await app.close();
    }
  });
});

function productionFixturePlan(): ReviewedFixturePlan {
  return buildReviewedFixturePlan({
    runId: "fixture-runtime-composition",
    revision: "a9ef178",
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
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  });
}

function productionReadyFacts(
  plan: ReviewedFixturePlan,
  step: FixturePlanStep,
  checkedAt: string
): FixtureReadinessFacts {
  const wallet = plan.wallets[step.walletRole];
  return {
    stepId: step.stepId,
    chainId: step.chainId,
    domain: step.domain,
    walletRole: step.walletRole,
    walletAddress: wallet.address,
    ownerNyxUserId: wallet.ownerNyxUserId,
    observedAt: checkedAt,
    expiresAt: step.expiresAt,
    contractSetHash: plan.contractSetHashes[step.chainId],
    descriptorHash: plan.descriptorHashes[step.domain],
    predecessorBindings: step.predecessorStepIds.map((stepId) => ({
      stepId,
      effectDigest: "1".repeat(64),
      stateDigest: "2".repeat(64)
    })),
    valueRaw: "0",
    newAllowanceRaw: "0",
    feeReserveRaw: "0",
    endpointReady: true,
    walletAccessible: true,
    identityMatches: true,
    symbolMatches: true,
    quoteCurrent: true,
    feeCurrent: true,
    authorityMatches: true,
    syncConfirmed: true,
    allowanceExact: true,
    listingMatches: true,
    transactionClear: true,
    activeWindow: true,
    balanceSufficient: true,
    publicNodeConfirmed: true,
    observedStateDigest: "3".repeat(64),
    prepareFacts: fixturePrepareFacts(plan, step)
  };
}

function fixturePrepareFacts(plan: ReviewedFixturePlan, step: FixturePlanStep) {
  const kind = step.stepId;
  const parse = (value: unknown) => parseFixtureFreshPrepareFacts(value, kind);
  if (kind === "FT-SEED-PAYMENT-APPROVE" || kind === "FT-SEED-PURCHASE") {
    return parse({
      kind,
      symbol: "NYXGOV",
      quoteId: "1".repeat(64),
      maximumPayment: "2.5",
      tokenBudget: {
        authorizationId: `budget-${kind.toLowerCase()}`,
        approvedCap: "4.75",
        projectedExposure: "2.5",
        expectedFee: "0.01",
        reserve: "0.01",
        expectedPrerequisiteCount: 1,
        expiresAt: step.expiresAt
      }
    });
  }
  if (kind === "DAO-PROPOSAL") {
    return parse({
      kind,
      daoId: "2".repeat(64),
      schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
      voteSchemeId: "3".repeat(64),
      activeTimePeriod: "3600",
      activeStartTime: "0",
      activeEndTime: "0",
      daoContract: `ELF_${"D".repeat(48)}_tDVV`,
      proposalToken: "4".repeat(64)
    });
  }
  if (kind === "DAO-VOTE") {
    return parse({ kind, daoId: "2".repeat(64), votingItemId: "3".repeat(64), votingToken: "NYXGOV" });
  }
  if (kind === "NFT-SEED-PAYMENT-APPROVE" || kind === "NFT-SEED-PURCHASE") {
    const issuedQuote = {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol: "NYXART-0",
      available: true,
      priceSymbol: "ELF",
      price: "2",
      priceRaw: "200000000",
      quotedAt: checkedAtForQuote(step),
      expiresAt: step.expiresAt,
      contractSetHash: plan.contractSetHashes.AELF,
      quoteDigest: "5".repeat(64)
    };
    return parse({ kind, symbol: "NYXART-0", maxPrice: "2.5", quoteDigest: issuedQuote.quoteDigest, issuedQuote });
  }
  if (kind === "NFT-COLLECTION-APPROVE" || kind === "NFT-COLLECTION-CREATE") {
    return parse({ kind, seedSymbol: "SEED-321", maxFee: "0.1" });
  }
  if (kind === "NFT-ITEM-CREATE") return parse({ kind, symbol: "NYXART-1", maxFee: "0.1" });
  if (kind === "NFT-LIST-APPROVE" || kind === "NFT-LIST") {
    return parse({ kind, paymentAmount: "0.001", listingDurationSeconds: 3600 });
  }
  if (kind === "NFT-BUY-APPROVE" || kind === "NFT-BUY") return parse({ kind, maxPayment: "0.001" });
  return parse({ kind });
}

function checkedAtForQuote(_step: FixturePlanStep): string {
  return "2026-08-17T00:00:00.000Z";
}

function memoryLedgerRepository() {
  let ledger: PrivateFixtureLedger | undefined;
  return {
    async load() {
      return ledger === undefined ? undefined : structuredClone(ledger);
    },
    async create(next: NonNullable<typeof ledger>) {
      ledger = structuredClone(next);
    },
    async save(next: NonNullable<typeof ledger>) {
      ledger = structuredClone(next);
    }
  };
}
