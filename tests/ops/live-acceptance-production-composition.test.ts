import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import {
  providerWorkerProtocolVersion,
  workerMethodValues,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod
} from "../../src/adapters/provider-worker-contract.js";
import {
  loadDomainProviderConfig,
  loadFixtureOperationFoundationConfig
} from "../../src/config/domain-providers.js";
import type { RuntimeConfig } from "../../src/config/env.js";
import { resolveGatewayWriteDomain } from "../../src/config/write-mode.js";
import type { RepositoryBundle } from "../../src/db/client.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { computeTransferPayloadHash } from "../../src/domain/approval-state.js";
import { LiveCaseReadinessService } from "../../src/services/live-case-readiness-service.js";
import type { AelfBalanceProvider } from "../../src/services/balance-service.js";
import {
  LIVE_CASE_CATALOG,
  LIVE_DOMAINS,
  createInitialLiveLedger,
  reserveNormalBudget,
  type RollbackSnapshot
} from "../../src/domain/live-acceptance.js";
import {
  createDefaultLiveCliComposition,
  createPrivateLedgerRepository,
  parseReviewedCasePlan,
  projectActiveDomainRuntimeConfig,
  runLiveAcceptance,
  runLiveAcceptanceCli,
  type GatewayLiveCompositionDependencies,
  type LiveExecutionCase,
  type ReviewedLiveCasePlan
} from "../../scripts/live-acceptance.js";

const roots: string[] = [];
const owner = "operator-owner";
const walletId = "wallet-live-production";
const baseAddress = "LIVEPRODUCTIONBASE12345";
const fromAddress = `ELF_${baseAddress}_tDVV`;
const destination = "ELF_LIVEDESTINATION12345_tDVV";
const txId = "c".repeat(64);
const now = new Date("2030-01-01T00:00:00.000Z");

interface RestartDurableSnapshot {
  readonly intentCount: number;
  readonly dispatchCount: number;
  readonly transactionCount: number;
  readonly effectCount: number;
  readonly typedEffect: {
    readonly confirmationId: string;
    readonly valueRaw: string;
    readonly allowanceRaw: string;
    readonly feeRaw: string;
    readonly effectCount: number;
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

describe("production live acceptance composition", () => {
  it("clears eForest token writes before opening the CORE domain", () => {
    const config = runtimeConfig();
    config.domainProviders.eforest.token!.chains.tDVV.writeEnabled = true;

    const projected = projectActiveDomainRuntimeConfig(config, "CORE", reviewedPlan());

    expect(Object.values(projected.domainProviders.eforest.token!.chains)
      .every(({ writeEnabled }) => !writeEnabled)).toBe(true);
    expect(resolveGatewayWriteDomain(projected.writeMode, projected.domainProviders)).toBe("CORE");
  });

  it("calls the closed readiness service through the production case-gate boundary", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "readiness.sqlite") } });
    await seedWallet(bundle);
    let transferReads = 0;
    const unsupportedRead = async (): Promise<never> => {
      throw new Error("Unexpected readiness reader");
    };
    const liveCaseReadinessService = new LiveCaseReadinessService({
      core: {
        async readTransfer(context) {
          transferReads += 1;
          return alreadyConfirmedCoreFacts(context.evaluatedAt);
        },
        readHarmlessContract: unsupportedRead
      },
      awaken: { readSwap: unsupportedRead },
      dao: { readProposalCreate: unsupportedRead, readVote: unsupportedRead },
      nft: {
        readCollectionCreate: unsupportedRead,
        readItemCreate: unsupportedRead,
        readListing: unsupportedRead,
        readPurchase: unsupportedRead,
        readTransfer: unsupportedRead
      },
      token: {
        readQuote: unsupportedRead,
        readSeedPurchase: unsupportedRead,
        readCreate: unsupportedRead,
        readIssue: unsupportedRead
      }
    });
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      liveCaseReadinessService
    }).composeRuntime(reviewedPlan());

    try {
      await session.runtime.setDomain("CORE", true);
      await expect(session.runtime.readCaseGate("CORE-01")).resolves.toEqual({
        status: "BLOCKED_EXTERNAL",
        prerequisiteCode: "ALREADY_CONFIRMED"
      });
      expect(transferReads).toBe(1);
    } finally {
      await session.close();
    }
  });

  it("returns the TOKEN-01 binding from the typed production readiness evaluation", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "token-quote.sqlite") } });
    let evaluatedAt = "";
    const service = new LiveCaseReadinessService({
      core: { readTransfer: unexpectedRead, readHarmlessContract: unexpectedRead },
      awaken: { readSwap: unexpectedRead },
      dao: { readProposalCreate: unexpectedRead, readVote: unexpectedRead },
      nft: {
        readCollectionCreate: unexpectedRead,
        readItemCreate: unexpectedRead,
        readListing: unexpectedRead,
        readPurchase: unexpectedRead,
        readTransfer: unexpectedRead
      },
      token: {
        async readQuote(context) {
          evaluatedAt = context.evaluatedAt;
          return readyTokenQuoteFacts(context.evaluatedAt);
        },
        readSeedPurchase: unexpectedRead,
        readCreate: unexpectedRead,
        readIssue: unexpectedRead
      }
    });
    const plan = reviewedTokenQuotePlan();
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      liveCaseReadinessService: service
    }).composeRuntime(plan);

    try {
      await expect(session.runtime.readTokenQuote("TOKEN-01")).resolves.toEqual({
        runId: plan.runId,
        quoteDigest: "b".repeat(64),
        contractSetHash: "a".repeat(64),
        chainId: "AELF",
        quoteStatus: "AVAILABLE",
        quoteSymbol: "NYXQA",
        quoteObservedAt: evaluatedAt,
        quoteExpiresAt: "2030-01-01T00:01:00.000Z",
        priceRaw: "200000000",
        feeEstimateRaw: "0",
        reserveRaw: "0",
        prerequisiteCount: 0,
        symbol: "ELF",
        decimals: 8
      });
      await expect(session.runtime.readTokenQuote("TOKEN-02")).resolves.toBeUndefined();
    } finally {
      await session.close();
    }
  });

  it("constructs the default TOKEN-01 readiness reader from the reviewed symbol and real Gateway route", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "default-token-quote.sqlite") } });
    const dependencies = productionDependencies(bundle, createDispatchWorker());
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    let quoteAvailable = true;
    const session = await createDefaultLiveCliComposition({
      ...dependencies,
      loadConfig: () => tokenQuoteRuntimeConfig(),
      observeGatewayRequest(request) {
        requests.push(request);
      },
      appOptions: {
        ...dependencies.appOptions,
        eforestReadSdk: {
          async getCollection() { throw new Error("not used"); },
          async getItem() { throw new Error("not used"); },
          async getMarketDetail() { throw new Error("not used"); },
          async getPriceQuote() { throw new Error("not used"); },
          async getTokenSeedQuote(_apiBaseUrl, symbol) {
            if (!quoteAvailable) throw new Error("Token quote unavailable");
            return {
              symbol,
              tokenType: "FT",
              status: 0,
              tokenPrice: { symbol: "ELF", amount: "2" }
            };
          }
        }
      }
    }).composeRuntime(reviewedTokenQuotePlan());

    try {
      await expect(session.runtime.readCaseGate("TOKEN-01")).resolves.toEqual({ status: "READY" });
      await expect(session.runtime.readTokenQuote("TOKEN-01")).resolves.toMatchObject({
        chainId: "AELF",
        quoteStatus: "AVAILABLE",
        quoteSymbol: "NYXQA",
        priceRaw: "200000000",
        feeEstimateRaw: "0",
        reserveRaw: "0",
        prerequisiteCount: 0,
        symbol: "ELF",
        decimals: 8
      });
      expect(requests.filter(({ method, url }) =>
        method === "GET" && url === "/tokens/seeds/quote?symbol=NYXQA"
      )).toHaveLength(1);
      quoteAvailable = false;
      await expect(session.runtime.readCaseGate("TOKEN-01")).rejects.toMatchObject({
        code: "LIVE_LEDGER_FORMAT_INVALID"
      });
    } finally {
      await session.close();
    }
  });

  it("maps a missing CORE-02 typed read surface to HARMLESS_CONTRACT before prepare", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "default-core-contract.sqlite") } });
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const plan = reviewedCoreContractPlan();
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      observeGatewayRequest(request) {
        requests.push(request);
      }
    }).composeRuntime(plan);
    const repository = createPrivateLedgerRepository({
      ledgerPath: join(root, "core-contract-ledger.json"),
      repositoryRoot: process.cwd()
    });

    try {
      await expect(session.runtime.readCaseGate("CORE-02")).resolves.toEqual({
        status: "BLOCKED_EXTERNAL",
        prerequisiteCode: "HARMLESS_CONTRACT"
      });
      await expect(runLiveAcceptance({
        request: executionRequest(plan.cases),
        runtime: session.runtime,
        repository
      })).resolves.toMatchObject({ mode: "COMPLETE", rollbackVerified: true });
      expect(requests.some(({ method, url }) =>
        method === "POST" && (/\/prepare$/u.test(url) || /\/send$/u.test(url) || url.startsWith("/approvals/"))
      )).toBe(false);
    } finally {
      await session.close();
    }
  });

  it("requires one closed uppercase FT symbol input for reviewed TOKEN-01 plans", () => {
    const plan = reviewedTokenQuotePlan();
    const tokenCase = plan.cases[0]!;
    const {
      valueRaw: _valueRaw,
      allowanceRaw: _allowanceRaw,
      feeCapRaw: _feeCapRaw,
      operatorCaseCapRaw: _operatorCaseCapRaw,
      ...rawTokenCase
    } = tokenCase;
    const { readInput: _readInput, ...missingInput } = rawTokenCase;
    expect(() => parseReviewedCasePlan({ ...plan, cases: [missingInput] })).toThrow(/read input|missing/iu);
    expect(() => parseReviewedCasePlan({
      ...plan,
      cases: [{ ...rawTokenCase, readInput: { symbol: "nyxqa" } }]
    })).toThrow(/read case input/iu);
    expect(parseReviewedCasePlan({ ...plan, cases: [rawTokenCase] }).cases[0]?.readInput)
      .toEqual({ symbol: "NYXQA" });
  });

  it("persists acknowledged same-owner LOCAL approval through the authenticated route", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "local-approval.sqlite") } });
    await seedWallet(bundle);
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      observeGatewayRequest(request) {
        requests.push(request);
      }
    }).composeRuntime(reviewedPlan());

    try {
      await session.runtime.setDomain("CORE", true);
      const prepared = await session.runtime.prepare(coreCase());
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5_000);
      const acknowledged = {
        prepareId: prepared.prepareId,
        preview: prepared.preview,
        intentOwner: owner,
        localHumanAcknowledged: true,
        mobileDeliveryUnusedAcknowledged: true,
        abortSignal: controller.signal
      };
      const decision = await session.runtime.requestLocalApproval(acknowledged);
      clearTimeout(timeout);

      expect(decision).toEqual({ approved: true, decisionOwner: owner, provider: "LOCAL" });
      expect(requests.filter(({ method, url }) => method === "POST" && url.startsWith("/approvals/")))
        .toHaveLength(1);
      expect(requests.some(({ url }) => /mobile|nyx/iu.test(url))).toBe(false);
    } finally {
      await session.close();
    }
  });

  it("rejects missing acknowledgements, aborts, binding drift, owner mismatch, and expiry with zero send", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "local-approval-negative.sqlite") } });
    await seedWallet(bundle);
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    let clockNow = new Date("2030-01-01T00:00:00.000Z");
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      clock: {
        now: () => clockNow,
        async sleep() {}
      },
      observeGatewayRequest(request) {
        requests.push(request);
      }
    }).composeRuntime(reviewedPlan());

    try {
      await session.runtime.setDomain("CORE", true);
      const prepared = await session.runtime.prepare(coreCase());
      clockNow = new Date("2030-01-01T00:06:00.000Z");
      const acknowledged = {
        prepareId: prepared.prepareId,
        preview: prepared.preview,
        intentOwner: owner,
        localHumanAcknowledged: true,
        mobileDeliveryUnusedAcknowledged: true
      };
      const aborted = new AbortController();
      aborted.abort();
      const attempts = [
        { ...acknowledged, localHumanAcknowledged: false },
        { ...acknowledged, mobileDeliveryUnusedAcknowledged: false },
        { ...acknowledged, abortSignal: aborted.signal },
        { ...acknowledged, intentOwner: "different-owner" },
        {
          ...acknowledged,
          preview: { ...prepared.preview, payloadHash: "f".repeat(64) }
        },
        acknowledged
      ];
      for (const attempt of attempts) {
        await expect(session.runtime.requestLocalApproval(attempt)).resolves.toEqual({
          approved: false,
          decisionOwner: owner,
          provider: "LOCAL"
        });
      }
      expect(requests.filter(({ method, url }) => method === "POST" && url.startsWith("/approvals/")))
        .toHaveLength(1);
      expect(requests.some(({ url }) => url.endsWith("/send"))).toBe(false);
      expect(requests.some(({ url }) => /mobile|nyx/iu.test(url))).toBe(false);
    } finally {
      await session.close();
    }
  });

  it("safe-closes the real runner when the reviewed case expires after prepare", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "approval-expiry-rollback.sqlite") } });
    await seedWallet(bundle);
    const plan = reviewedPlan();
    let clockNow = now;
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      clock: {
        now: () => clockNow,
        async sleep() {}
      },
      observeGatewayRequest(request) {
        requests.push(request);
        if (request.method === "POST" && request.url === "/transfers/prepare") {
          clockNow = new Date("2030-01-01T00:06:00.000Z");
        }
      }
    }).composeRuntime(plan);
    const repository = createPrivateLedgerRepository({
      ledgerPath: join(root, "approval-expiry-ledger.json"),
      repositoryRoot: process.cwd()
    });

    try {
      await expect(runLiveAcceptance({
        request: executionRequest(plan.cases),
        runtime: session.runtime,
        repository
      })).resolves.toEqual({ mode: "STOPPED", exitCode: 1, rollbackVerified: true });
      await expect(session.runtime.readConfiguration()).resolves.toEqual({
        gatewayWriteMode: "disabled",
        enabledDomains: [],
        approvalProvider: "NYXID"
      });
      await expect(repository.load()).resolves.toMatchObject({
        mode: "STOPPED",
        stopReason: "PROVIDER_DRIFT",
        activeDomain: null,
        rollbackVerified: true
      });
      expect(requests.filter(({ method, url }) => method === "POST" && url.startsWith("/approvals/")))
        .toHaveLength(0);
      expect(requests.some(({ url }) => url.endsWith("/send"))).toBe(false);
      expect(requests.some(({ url }) => /mobile|nyx/iu.test(url))).toBe(false);
    } finally {
      await session.close();
    }
  });

  it("routes the exact fourteen-case catalog through typed gates and blocks MainChain writes before prepare", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "catalog-readiness.sqlite") } });
    const plan = reviewedCatalogPlan();
    const evaluated: string[] = [];
    const service: Pick<LiveCaseReadinessService, "evaluate"> = {
      async evaluate(request) {
        evaluated.push(request.caseId);
        const caseId = LIVE_CASE_CATALOG.find((entry) => entry.caseId === request.caseId)?.caseId;
        if (caseId === undefined) throw new Error("Unknown test catalog case");
        if (caseId === "TOKEN-02") {
          return {
            caseId,
            result: {
              status: "BLOCKED_EXTERNAL",
              prerequisiteCode: "MAINCHAIN_FUNDING",
              nextAction: "Keep MainChain funding disabled"
            }
          };
        }
        if (caseId === "TOKEN-03") {
          return {
            caseId,
            result: {
              status: "BLOCKED_EXTERNAL",
              prerequisiteCode: "TOKEN_CREATE_SYNC",
              nextAction: "Require confirmed seed purchase before create"
            }
          };
        }
        return { caseId, result: { status: "READY" } };
      }
    };
    const config = readinessRuntimeConfig();
    const gatewayRequests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const session = await createDefaultLiveCliComposition({
      ...productionDependencies(bundle, createDispatchWorker()),
      loadConfig: () => config,
      liveCaseReadinessService: service,
      observeGatewayRequest(request) {
        gatewayRequests.push(request);
      }
    }).composeRuntime(plan);

    try {
      for (const descriptor of LIVE_CASE_CATALOG) {
        const expected = descriptor.caseId === "TOKEN-02"
          ? { status: "BLOCKED_EXTERNAL", prerequisiteCode: "MAINCHAIN_FUNDING" }
          : descriptor.caseId === "TOKEN-03"
            ? { status: "BLOCKED_EXTERNAL", prerequisiteCode: "TOKEN_CREATE_SYNC" }
            : { status: "READY" };
        await expect(session.runtime.readCaseGate(descriptor.caseId)).resolves.toEqual(expected);
      }
      expect(evaluated).toEqual(LIVE_CASE_CATALOG.map(({ caseId }) => caseId));

      const repository = createPrivateLedgerRepository({
        ledgerPath: join(root, "catalog-ledger.json"),
        repositoryRoot: process.cwd()
      });
      const mainChainCases = plan.cases.filter(({ caseId }) => caseId === "TOKEN-02" || caseId === "TOKEN-03");
      await expect(runLiveAcceptance({
        request: executionRequest(mainChainCases),
        runtime: session.runtime,
        repository
      })).resolves.toMatchObject({ mode: "COMPLETE", rollbackVerified: true });
      expect(gatewayRequests.filter(({ method, url }) => method === "POST" && url.endsWith("/prepare")))
        .toHaveLength(0);
      const source = await readFile(new URL("../../scripts/live-acceptance.ts", import.meta.url), "utf8");
      expect(source.match(/unavailableTypedCaseFact\s*\(/gu)).toHaveLength(1);
    } finally {
      await session.close();
    }
  });

  it("constructs closed default outcomes for all fourteen catalog identities", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "default-catalog-readiness.sqlite") } });
    await seedWallet(bundle);
    const dependencies = productionDependencies(bundle, createDispatchWorker());
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const session = await createDefaultLiveCliComposition({
      ...dependencies,
      loadConfig: () => defaultCatalogRuntimeConfig(),
      observeGatewayRequest(request) {
        requests.push(request);
      },
      appOptions: {
        ...dependencies.appOptions,
        policy: catalogReadPolicy(),
        contractViewProvider: catalogContractViewProvider(),
        awakenReadSdk: catalogAwakenSdk(),
        tomorrowDaoReadSdk: catalogTomorrowDaoSdk(),
        eforestReadSdk: catalogEforestSdk()
      }
    }).composeRuntime(reviewedCatalogPlan());
    const expected = new Map<string, object>([
      ["CORE-01", { status: "READY" }],
      ["CORE-02", { status: "READY" }],
      ["AWAKEN-01", { status: "READY" }],
      ["DAO-01", { status: "BLOCKED_EXTERNAL", prerequisiteCode: "HARMLESS_CONTRACT" }],
      ["DAO-02", { status: "BLOCKED_EXTERNAL", prerequisiteCode: "ENDPOINT" }],
      ["NFT-01", { status: "BLOCKED_EXTERNAL", prerequisiteCode: "DISPOSABLE_SYMBOL" }],
      ["NFT-02", { status: "READY" }],
      ["NFT-03", { status: "READY" }],
      ["NFT-04", { status: "BLOCKED_EXTERNAL", prerequisiteCode: "STABLE_QUOTE" }],
      ["NFT-05", { status: "READY" }],
      ["TOKEN-01", { status: "READY" }],
      ["TOKEN-02", { status: "BLOCKED_EXTERNAL", prerequisiteCode: "MAINCHAIN_FUNDING" }],
      ["TOKEN-03", { status: "BLOCKED_EXTERNAL", prerequisiteCode: "TOKEN_CREATE_SYNC" }],
      ["TOKEN-04", { status: "READY" }]
    ]);

    try {
      const actual = new Map<string, object>();
      for (const { caseId } of LIVE_CASE_CATALOG) {
        actual.set(caseId, await session.runtime.readCaseGate(caseId));
      }
      expect(actual).toEqual(expected);
      expect(requests.filter(({ method, url }) =>
        method === "GET" && url === "/tokens/seeds/quote?symbol=NYXQA"
      )).toHaveLength(1);
      for (const expectedRoute of [
        "/balances?",
        "/contracts/view",
        "/defi/awaken/pairs?",
        "/defi/awaken/quotes?",
        "/dao/network/proposals?",
        "/dao/network/proposals/",
        "/dao/proposals/",
        "/nfts/collections/",
        "/nfts/items/",
        "/nfts/items/FOREST-1/market?",
        "/nfts/items/FOREST-1/quote?"
      ]) {
        expect(requests.some(({ url }) => url.startsWith(expectedRoute)), expectedRoute).toBe(true);
      }
      expect(requests.some(({ method, url }) => method === "POST" && /\/(?:prepare|send)$/u.test(url)))
        .toBe(false);
    } finally {
      await session.close();
    }
  });

  it("fails closed for sparse reviewed write bodies across every production readiness reader", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "sparse-catalog-readiness.sqlite") } });
    await seedWallet(bundle);
    const dependencies = productionDependencies(bundle, createDispatchWorker());
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const plan = reviewedCatalogPlan();
    const config = defaultCatalogRuntimeConfig();
    delete config.domainProviders.awaken.chains.tDVV.contracts;
    const sparsePlan: ReviewedLiveCasePlan = {
      ...plan,
      cases: plan.cases.map((executionCase) => executionCase.caseId === "TOKEN-01"
        ? executionCase
        : {
            ...executionCase,
            prepareBody: {},
            ...(executionCase.caseId === "CORE-01" ? { payloadHash: "invalid-digest" } : {})
          })
    };
    const session = await createDefaultLiveCliComposition({
      ...dependencies,
      loadConfig: () => config,
      observeGatewayRequest(request) {
        requests.push(request);
      },
      appOptions: {
        ...dependencies.appOptions,
        policy: catalogReadPolicy(),
        contractViewProvider: catalogContractViewProvider(),
        awakenReadSdk: catalogAwakenSdk(),
        tomorrowDaoReadSdk: catalogTomorrowDaoSdk(),
        eforestReadSdk: catalogEforestSdk()
      }
    }).composeRuntime(sparsePlan);

    try {
      for (const descriptor of LIVE_CASE_CATALOG) {
        const result = await session.runtime.readCaseGate(descriptor.caseId);
        if (descriptor.classification === "WRITE") {
          expect(result.status, descriptor.caseId).toBe("BLOCKED_EXTERNAL");
        }
      }
      expect(requests.some(({ method, url }) =>
        method === "POST" && /\/(?:prepare|send)$/u.test(url)
      )).toBe(false);
    } finally {
      await session.close();
    }
  });

  it("runs the exact fourteen-case typed preflight through the path-only production CLI", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "cli-preflight.sqlite") } });
    await seedWallet(bundle);
    const priorCoreCase = coreCase();
    await bundle.txIntentRepository.create({
      id: "prior-confirmed-core-01",
      ownerNyxUserId: owner,
      walletId,
      operation: "TRANSFER",
      chainId: "tDVV",
      fromAddress,
      toAddress: destination,
      symbol: "ELF",
      humanAmount: "0.008",
      rawAmount: priorCoreCase.valueRaw,
      memo: "nyxid:acceptance",
      payloadHash: priorCoreCase.payloadHash,
      idempotencyKey: "live-production-core-01",
      status: "CONFIRMED",
      riskLevel: "LOW",
      estimatedFeeJson: JSON.stringify({ symbol: "ELF", rawAmount: priorCoreCase.feeCapRaw }),
      expiresAt: priorCoreCase.expiresAt,
      txId,
      createdAt: now,
      updatedAt: now
    });
    const worker = createDispatchWorker();
    const dependencies = productionDependencies(bundle, worker);
    const plan = reviewedCatalogCliPlanSource();
    expect(parseReviewedCasePlan(plan).cases.map(({ caseId }) => caseId))
      .toEqual(LIVE_CASE_CATALOG.map(({ caseId }) => caseId));
    const planPath = join(root, "reviewed-catalog-plan.json");
    const ledgerPath = join(root, "private-preflight-ledger.json");
    const requests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    const stdout: string[] = [];
    const stderr: string[] = [];
    await writeFile(planPath, JSON.stringify(plan), { mode: 0o600 });

    const exitCode = await runLiveAcceptanceCli([
      "--ledger", ledgerPath,
      "--case-plan", planPath
    ], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    }, createDefaultLiveCliComposition({
      ...dependencies,
      loadConfig: () => defaultCatalogRuntimeConfig(),
      observeGatewayRequest(request) {
        requests.push(request);
      },
      appOptions: {
        ...dependencies.appOptions,
        policy: catalogReadPolicy(),
        contractViewProvider: catalogContractViewProvider(),
        awakenReadSdk: catalogAwakenSdk(),
        tomorrowDaoReadSdk: catalogTomorrowDaoSdk(),
        eforestReadSdk: catalogEforestSdk()
      }
    }));

    expect(exitCode, stderr.join("\n")).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout.join("\n")).toContain("mode=PREFLIGHT");
    const ledger = await createPrivateLedgerRepository({
      ledgerPath,
      repositoryRoot: process.cwd()
    }).load();
    expect(ledger.mode).toBe("PREFLIGHT");
    expect(ledger.cases.map(({ caseId }) => caseId)).toEqual(LIVE_CASE_CATALOG.map(({ caseId }) => caseId));
    expect(ledger.cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      dispatchState: "NOT_STARTED",
      observationCode: "BLOCKED_BY_PREREQUISITE",
      prerequisiteCode: "ALREADY_CONFIRMED"
    });
    expect(ledger.cases.find(({ caseId }) => caseId === "TOKEN-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      observationCode: "READ_ONLY_CONFIRMED"
    });
    expect(ledger.tokenBudget).toMatchObject({ status: "UNAPPROVED" });
    expect(ledger.cases.map(({ caseId, status, prerequisiteCode }) => ({ caseId, status, prerequisiteCode })))
      .toEqual([
        { caseId: "CORE-01", status: "BLOCKED_EXTERNAL", prerequisiteCode: "ALREADY_CONFIRMED" },
        { caseId: "CORE-02", status: "NOT_RUN", prerequisiteCode: undefined },
        { caseId: "AWAKEN-01", status: "NOT_RUN", prerequisiteCode: undefined },
        { caseId: "DAO-01", status: "BLOCKED_EXTERNAL", prerequisiteCode: "HARMLESS_CONTRACT" },
        { caseId: "DAO-02", status: "BLOCKED_EXTERNAL", prerequisiteCode: "ENDPOINT" },
        { caseId: "NFT-01", status: "BLOCKED_EXTERNAL", prerequisiteCode: "DISPOSABLE_SYMBOL" },
        { caseId: "NFT-02", status: "NOT_RUN", prerequisiteCode: undefined },
        { caseId: "NFT-03", status: "NOT_RUN", prerequisiteCode: undefined },
        { caseId: "NFT-04", status: "BLOCKED_EXTERNAL", prerequisiteCode: "STABLE_QUOTE" },
        { caseId: "NFT-05", status: "NOT_RUN", prerequisiteCode: undefined },
        { caseId: "TOKEN-01", status: "PASS", prerequisiteCode: undefined },
        { caseId: "TOKEN-02", status: "BLOCKED_EXTERNAL", prerequisiteCode: "MAINCHAIN_FUNDING" },
        { caseId: "TOKEN-03", status: "BLOCKED_EXTERNAL", prerequisiteCode: "TOKEN_CREATE_SYNC" },
        { caseId: "TOKEN-04", status: "NOT_RUN", prerequisiteCode: undefined }
      ]);
    expect(requests.filter(({ method, url }) => method === "POST" &&
      (/\/(?:prepare|send)$/u.test(url) || url.startsWith("/approvals/")))).toHaveLength(0);
    expect(requests.some(({ url }) => /(?:^|\/)(?:mobile|nyxid)(?:\/|$)/iu.test(url))).toBe(false);
    expect(worker.calls.filter((method) => method === "prepareDispatch" || method === "submitDispatch"))
      .toHaveLength(0);
  });

  it("uses the imported buildApp with persistent repositories and proves typed duplicate effects", async () => {
    const root = await temporaryRoot();
    const databasePath = join(root, "gateway.sqlite");
    const ledgerPath = join(root, "private-ledger.json");
    const restartLedgerPath = join(root, "restart-ledger.json");
    const planPath = join(root, "reviewed-plan.json");
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: databasePath } });
    await seedWallet(bundle);
    const worker = createDispatchWorker();
    const plan = reviewedPlan();
    const gatewayRequests: Array<{ readonly method: "GET" | "POST"; readonly url: string }> = [];
    await writeFile(planPath, JSON.stringify(plan), { mode: 0o600 });
    const dependencies: GatewayLiveCompositionDependencies = {
      ...productionDependencies(bundle, worker),
      observeGatewayRequest(request) {
        gatewayRequests.push(request);
      }
    };
    expect("buildGatewayApp" in dependencies).toBe(false);
    const composition = createDefaultLiveCliComposition(dependencies);
    const session = await composition.composeRuntime(plan);
    const ledgerRepository = createPrivateLedgerRepository({
      ledgerPath,
      repositoryRoot: process.cwd()
    });

    let result;
    try {
      result = await runLiveAcceptance({
        request: executionRequest(plan.cases),
        runtime: session.runtime,
        repository: ledgerRepository
      });
    } finally {
      await session.close();
    }

    expect(result).toEqual({ mode: "COMPLETE", exitCode: 0, rollbackVerified: true });
    expect(worker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(worker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    expect(gatewayRequests.filter(({ method, url }) => method === "POST" && url.startsWith("/approvals/")))
      .toHaveLength(1);
    expect(gatewayRequests.some(({ url }) => /mobile|nyx/iu.test(url))).toBe(false);
    const completed = await ledgerRepository.load();
    const completedCase = completed.cases.find(({ caseId }) => caseId === "CORE-01");
    expect(completedCase).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      transactionReference: txId,
      confirmedEffects: {
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        effectCount: 1,
        duplicateOutcome: {
          outcome: "ZERO_ADDITIONAL_EFFECT",
          observedSendCount: 2,
          additionalTransactionCount: 0,
          additionalEffectCount: 0
        }
      }
    });

    const pending = createInitialLiveLedger({
      runId: plan.runId,
      revision: plan.revision,
      timestamp: now.toISOString(),
      normalCapRaw: plan.normalCapRaw,
      rollbackSnapshot: safeSnapshot()
    });
    const restartLedger = {
      ...pending,
      mode: "EXECUTING" as const,
      normalBudget: reserveNormalBudget(pending.normalBudget, {
        reservationId: "reservation-core-01",
        caseId: "CORE-01",
        operatorCaseCapRaw: "1000000",
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        symbol: "ELF",
        decimals: 8
      }),
      cases: pending.cases.map((entry) => entry.caseId === "CORE-01" ? {
        ...entry,
        dispatchState: "PENDING" as const,
        observationCode: "NOT_EXECUTED" as const,
        prepareId: completedCase?.prepareId
      } : entry)
    };
    const restartRepository = createPrivateLedgerRepository({
      ledgerPath: restartLedgerPath,
      repositoryRoot: process.cwd()
    });
    await restartRepository.create(restartLedger);

    const child = await runFreshProcess({ databasePath, ledgerPath: restartLedgerPath, planPath });
    expect(child.exitCode, child.stderr).toBe(0);
    const childReport = JSON.parse(child.stdout) as {
      readonly pid: number;
      readonly result: { readonly mode: string; readonly rollbackVerified: boolean };
      readonly gatewayWritePosts: { readonly prepare: number; readonly send: number };
      readonly workerNonHealthCalls: number;
      readonly durableBefore: RestartDurableSnapshot;
      readonly durableAfter: RestartDurableSnapshot;
      readonly persistedControl: {
        readonly mode: string;
        readonly stopReason: string;
        readonly activeDomain: string | null;
        readonly rollbackVerified: boolean;
      };
      readonly restartPolicy: string;
    };
    expect(childReport.pid).not.toBe(process.pid);
    expect(childReport.result).toMatchObject({ mode: "STOPPED", rollbackVerified: true });
    expect(childReport.gatewayWritePosts).toEqual({ prepare: 0, send: 0 });
    expect(childReport.workerNonHealthCalls).toBe(0);
    expect(childReport.durableBefore).toEqual({
      intentCount: 1,
      dispatchCount: 1,
      transactionCount: 1,
      effectCount: 1,
      typedEffect: {
        confirmationId: txId,
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        effectCount: 1
      }
    });
    expect(childReport.durableAfter).toEqual(childReport.durableBefore);
    expect(childReport.persistedControl).toEqual({
      mode: "STOPPED",
      stopReason: "UNKNOWN_DISPATCH",
      activeDomain: null,
      rollbackVerified: true
    });
    expect(childReport.restartPolicy).toBe("RECONCILE_ONLY");
    const recovered = await restartRepository.load();
    expect(recovered).toMatchObject(childReport.persistedControl);
    expect(recovered.cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      transactionReference: txId,
      confirmedEffects: { valueRaw: "800000", allowanceRaw: "0", feeRaw: "50000", effectCount: 1 }
    });
  }, 20_000);

  it("fails closed through the real app for invalid runtime boundary calls", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "boundary.sqlite") } });
    await seedWallet(bundle);
    const plan = reviewedPlan();
    const session = await createDefaultLiveCliComposition(
      productionDependencies(bundle, createDispatchWorker())
    ).composeRuntime(plan);

    try {
      await expect(session.runtime.readConfiguration()).resolves.toEqual({
        gatewayWriteMode: "disabled",
        enabledDomains: [],
        approvalProvider: "NYXID"
      });
      await expect(session.runtime.readTokenQuote("TOKEN-01")).resolves.toBeUndefined();
      await expect(session.runtime.readCaseGate("UNKNOWN-01")).rejects.toMatchObject({
        code: "LIVE_CASE_UNKNOWN"
      });
      await expect(session.runtime.reconcile({ prepareId: "unknown-prepare", caseId: "UNKNOWN-01" })).resolves.toEqual({
        status: "UNKNOWN"
      });
      await expect(session.runtime.prepare(coreCase())).rejects.toThrow(/prepare route is unavailable/iu);
      await expect(session.runtime.requestLocalApproval({
        prepareId: "unknown-prepare",
        preview: coreCase(),
        intentOwner: owner
      })).resolves.toEqual({ approved: false, decisionOwner: owner, provider: "LOCAL" });
      await expect(session.runtime.sendPrepared({ prepareId: "unknown-prepare" })).rejects.toThrow(/send route is unavailable/iu);

      await session.runtime.setDomain("CORE", true);
      await expect(session.runtime.setDomain("DAO", true)).rejects.toThrow(/only one live domain/iu);
      await expect(session.runtime.readCaseGate("CORE-01")).resolves.toEqual({ status: "READY" });
      const mutableCase = plan.cases[0] as LiveExecutionCase & { prepareBody: Record<string, unknown> };
      const originalCase = structuredClone(coreCase());
      const expectCoreGate = async (
        patch: Partial<LiveExecutionCase>,
        prerequisiteCode: "CONTRACT_SET" | "CASE_IDENTITY" | "OWNER_WALLET"
      ) => {
        Object.assign(mutableCase, structuredClone(originalCase), patch);
        await expect(session.runtime.readCaseGate("CORE-01")).resolves.toEqual({
          status: "BLOCKED_EXTERNAL",
          prerequisiteCode
        });
      };
      await expectCoreGate({ contract: "AElf.ContractNames.Other" }, "CONTRACT_SET");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, chainId: "AELF" } }, "CASE_IDENTITY");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, symbol: "USDT" } }, "CASE_IDENTITY");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, fromWalletId: "" } }, "OWNER_WALLET");
      await expectCoreGate({ prepareBody: { ...originalCase.prepareBody, amount: "0.009" } }, "CASE_IDENTITY");
      Object.assign(mutableCase, structuredClone(originalCase));
      await session.runtime.setDomain("CORE", false);

      for (const [domain, caseId] of [
        ["AWAKEN", "AWAKEN-01"],
        ["DAO", "DAO-01"],
        ["NFT", "NFT-01"]
      ] as const) {
        Object.assign(mutableCase, structuredClone(originalCase), { domain, caseId });
        await session.runtime.setDomain(domain, true);
        await expect(session.runtime.readConfiguration()).resolves.toMatchObject({
          gatewayWriteMode: "enabled",
          enabledDomains: [domain]
        });
        await expect(session.runtime.readCaseGate(caseId)).resolves.toEqual({
          status: "BLOCKED_EXTERNAL",
          prerequisiteCode: "ENDPOINT"
        });
        await session.runtime.setDomain(domain, false);
      }
    } finally {
      await session.close();
    }
  });

  it("rejects unsafe production identity composition before opening repositories", async () => {
    const plan = reviewedPlan();
    let opened = 0;
    const dependencies = (config: RuntimeConfig): GatewayLiveCompositionDependencies => ({
      loadConfig: () => config,
      async openRepositoryBundle() {
        opened += 1;
        throw new Error("repository must not open");
      },
      createAelfNodeAdapter: () => confirmedAelfAdapter()
    });

    const noBearer = runtimeConfig();
    delete noBearer.gateway.gatewayBearerToken;
    await expect(createDefaultLiveCliComposition(dependencies(noBearer)).composeRuntime(plan)).rejects.toThrow(/bearer authentication/iu);

    const wrongOwner = runtimeConfig();
    wrongOwner.identity = { mode: "trusted_headers", adminSubjectIds: new Set(["different-owner"]) };
    await expect(createDefaultLiveCliComposition(dependencies(wrongOwner)).composeRuntime(plan)).rejects.toThrow(/readiness administrator/iu);

    const jwtIdentity = runtimeConfig();
    jwtIdentity.identity = {
      mode: "jwt",
      issuer: "https://issuer.example.test",
      audience: "gateway",
      jwksUrl: "https://issuer.example.test/jwks",
      requiredDelegationScope: "gateway:admin",
      adminSubjectIds: new Set([owner])
    };
    const previousIdentity = process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN;
    const previousDelegation = process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN;
    delete process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN;
    delete process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN;
    try {
      await expect(createDefaultLiveCliComposition(dependencies(jwtIdentity)).composeRuntime(plan)).rejects.toThrow(/identity credentials/iu);
    } finally {
      if (previousIdentity !== undefined) process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN = previousIdentity;
      if (previousDelegation !== undefined) process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN = previousDelegation;
    }
    expect(opened).toBe(0);
  });

  it("disposes opened production dependencies when real buildApp rejects configuration", async () => {
    const root = await temporaryRoot();
    const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: join(root, "rejected.sqlite") } });
    const config = runtimeConfig();
    config.gateway.nodeEnv = "production";
    let disposed = 0;
    const adapter = confirmedAelfAdapter();
    adapter.dispose = async () => {
      disposed += 1;
    };

    await expect(createDefaultLiveCliComposition({
      loadConfig: () => config,
      openRepositoryBundle: async () => bundle,
      createAelfNodeAdapter: () => adapter,
      appOptions: { identityService: {} as never }
    }).composeRuntime(reviewedPlan())).rejects.toThrow(/identity configuration/iu);
    expect(disposed).toBe(1);
  });
});

function productionDependencies(
  bundle: RepositoryBundle,
  worker: ReturnType<typeof createDispatchWorker>
): GatewayLiveCompositionDependencies {
  return {
    loadConfig: () => runtimeConfig(),
    openRepositoryBundle: async () => bundle,
    createAelfNodeAdapter: () => confirmedAelfAdapter(),
    appOptions: {
      balanceProvider: balanceProvider(),
      portkeyEoaProvider: balanceProvider(),
      providerWorkerClient: worker.rpc,
      transferFeeEstimator: {
        async estimateTransferFee() {
          return { symbol: "ELF", amount: "0.0005", rawAmount: "50000", decimals: 8 };
        }
      },
      transferNow: () => now,
      approvalBaseUrl: "http://127.0.0.1:8787",
      dispatchReconcilerConfig: { enabled: false, intervalMs: 5_000, batchSize: 25 },
      txPollerConfig: { enabled: false, intervalMs: 5_000, batchSize: 25, maxAttemptsPerRun: 25 }
    }
  };
}

function runtimeConfig(): RuntimeConfig {
  return {
    gateway: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: "gateway-live-production-token"
    },
    policy: {
      requireGatewayBearerToken: true,
      portkeyCaEnabled: false,
      portkeyCaRecoveryEnabled: false,
      portkeyCaGuardianMutationEnabled: false,
      contractWriteEnabled: true,
      contractWriteAllowlist: [],
      storageBackend: "sqlite"
    },
    eoa: {
      providerMode: "real",
      network: "mainnet",
      realModeConfigured: true,
      keystore: {
        network: "mainnet",
        walletDir: "/tmp/live-production-wallets",
        walletContextPath: "/tmp/live-production-wallet-context.json",
        passwordSource: "env:LIVE_PRODUCTION_TEST_PASSWORD"
      }
    },
    identity: { mode: "trusted_headers", adminSubjectIds: new Set([owner]) },
    providerWorker: {
      mode: "external",
      command: "node",
      args: [],
      workingDirectory: "/tmp",
      socketPath: "/tmp/live-production-worker.sock",
      dataDir: "/tmp/live-production-worker-data",
      journalKeySource: "env:LIVE_PRODUCTION_TEST_JOURNAL_KEY",
      startupTimeoutMs: 1_000,
      requestTimeoutMs: 1_000
    },
    domainProviders: loadDomainProviderConfig({}),
    fixtureOperations: loadFixtureOperationFoundationConfig({}),
    approval: {
      provider: "NYXID",
      profileDir: "/tmp/live-production-nyx-profile",
      requirePush: true,
      baseUrl: "https://nyx.example.test",
      timeoutMs: 1_000,
      pollIntervalMs: 250,
      pollBatchSize: 10,
      recoveryPageLimit: 2,
      circuitFailureThreshold: 2,
      circuitOpenMs: 1_000
    },
    tokenBudgetAuthorization: { filePath: undefined, maxFileBytes: 65_536 },
    fixtureFeeFacts: { filePath: undefined, maxFileBytes: 65_536 },
    writeMode: "disabled"
  };
}

function reviewedPlan(): ReviewedLiveCasePlan {
  return {
    schemaVersion: 1,
    runId: "run-production-cycle4",
    revision: "abcdef1234567890",
    targetChain: "tDVV",
    normalCapRaw: "200000000",
    approvalProvider: "LOCAL",
    decisionOwner: owner,
    intentOwner: owner,
    cases: [coreCase()]
  };
}

function reviewedTokenQuotePlan(): ReviewedLiveCasePlan {
  return {
    ...reviewedPlan(),
    cases: [{
      caseId: "TOKEN-01",
      chainId: "AELF",
      domain: "TOKEN",
      contract: "AElf.ContractNames.TokenHolder",
      method: "GetSeedQuote",
      readInput: { symbol: "NYXQA" },
      valueRaw: "0",
      allowanceRaw: "0",
      feeCapRaw: "0",
      operatorCaseCapRaw: "0",
      expiresAt: "2030-01-01T00:05:00.000Z",
      risk: "LOW",
      payloadHash: "9".repeat(64)
    }]
  };
}

function reviewedCoreContractPlan(): ReviewedLiveCasePlan {
  return {
    ...reviewedPlan(),
    cases: [{
      caseId: "CORE-02",
      chainId: "tDVV",
      domain: "CORE",
      contract: "ELF_HARMLESSCONTRACT12345_tDVV",
      method: "ReadOnlyNoop",
      valueRaw: "0",
      allowanceRaw: "0",
      feeCapRaw: "50000",
      operatorCaseCapRaw: "1000000",
      expiresAt: "2030-01-01T00:05:00.000Z",
      risk: "LOW",
      payloadHash: "8".repeat(64),
      preparePath: "/contracts/write/prepare",
      sendPath: "/contracts/write/send",
      prepareBody: {
        fromWalletId: walletId,
        chainId: "tDVV",
        contractAddress: "ELF_HARMLESSCONTRACT12345_tDVV",
        methodName: "ReadOnlyNoop",
        params: {},
        idempotencyKey: "live-production-core-02"
      }
    }]
  };
}

function tokenQuoteRuntimeConfig(): RuntimeConfig {
  const config = runtimeConfig();
  const address = (marker: string, chainId: "AELF" | "tDVV") =>
    `ELF_${marker.repeat(48)}_${chainId}`;
  config.domainProviders = loadDomainProviderConfig({
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://forest.example.test/api",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    AELF_NODE_AELF_RPC_URL: "https://aelf-node.example.test/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example.test/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: address("K", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("L", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: address("M", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: address("N", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: address("O", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: address("P", "tDVV")
  });
  return config;
}

function defaultCatalogRuntimeConfig(): RuntimeConfig {
  const config = tokenQuoteRuntimeConfig();
  const address = (marker: string, chainId: "AELF" | "tDVV") =>
    `ELF_${marker.repeat(48)}_${chainId}`;
  config.domainProviders.awaken.enabled = true;
  config.domainProviders.awaken.apiBaseUrl = "https://awaken.example.test";
  config.domainProviders.awaken.chains.tDVV.contracts = {
    token: address("A", "tDVV"),
    swapHook: address("B", "tDVV")
  };
  config.domainProviders.tomorrowDao.enabled = true;
  config.domainProviders.tomorrowDao.apiBaseUrl = "https://dao.example.test";
  config.domainProviders.tomorrowDao.chains.tDVV.contracts = {
    dao: address("C", "tDVV"),
    proposal: address("D", "tDVV"),
    vote: address("E", "tDVV")
  };
  config.domainProviders.tomorrowDao.proposalTargetAllowlist = [destination];
  config.domainProviders.eforest.chains.tDVV.contracts = {
    collection: address("F", "tDVV"),
    multiToken: address("G", "tDVV"),
    market: address("H", "tDVV")
  };
  return config;
}

function quoteOnlyEforestSdk() {
  return {
    async getCollection() { throw new Error("not used"); },
    async getItem() { throw new Error("not used"); },
    async getMarketDetail() { throw new Error("not used"); },
    async getPriceQuote() { throw new Error("not used"); },
    async getTokenSeedQuote(_apiBaseUrl: string, symbol: string) {
      return {
        symbol,
        tokenType: "FT",
        status: 0,
        tokenPrice: { symbol: "ELF", amount: "2" }
      };
    }
  };
}

function catalogReadPolicy() {
  const config = defaultCatalogRuntimeConfig();
  const tokenContract = config.domainProviders.eforest.token!.chains.tDVV.contracts!.multiToken;
  const awakenTokenContract = config.domainProviders.awaken.chains.tDVV.contracts!.token;
  return {
    ...config.policy,
    contractAllowlist: [
      {
        chainId: "tDVV" as const,
        contractAddress: awakenTokenContract,
        methodName: "GetAllowance",
        methodType: "view" as const,
        riskLevel: "LOW" as const
      },
      {
        chainId: "tDVV" as const,
        contractAddress: "ELF_HARMLESSCONTRACT12345_tDVV",
        methodName: "ReadOnlyNoop",
        methodType: "view" as const,
        riskLevel: "LOW" as const
      },
      {
        chainId: "tDVV" as const,
        contractAddress: tokenContract,
        methodName: "GetTokenInfo",
        methodType: "view" as const,
        riskLevel: "LOW" as const
      }
    ]
  };
}

function catalogContractViewProvider() {
  return {
    async viewContract(input: { readonly methodName: string; readonly params: Record<string, unknown> }) {
      if (input.methodName === "ReadOnlyNoop") return { acknowledged: true };
      if (input.methodName === "GetAllowance") return { allowance: "100000" };
      if (input.methodName === "GetTokenInfo") {
        return { symbol: input.params.symbol, issuer: fromAddress };
      }
      throw new Error("Unexpected catalog contract view");
    }
  };
}

function catalogAwakenSdk() {
  return {
    async getAwakenSwapQuote(_config: unknown, params: Record<string, unknown>) {
      return {
        amountIn: params.amountIn,
        amountOut: "0.5",
        splits: 1,
        distributions: [{
          percent: 100,
          amountIn: params.amountIn,
          amountOut: "0.5",
          tokens: [{ symbol: "ELF" }, { symbol: "USDT" }],
          feeRates: [0.003]
        }]
      };
    },
    async getAwakenPair() {
      return {
        id: "pair-elf-usdt",
        address: fromAddress,
        token0: { symbol: "ELF", decimals: 8 },
        token1: { symbol: "USDT", decimals: 6 },
        feeRate: "0.003",
        price: "1",
        tvl: "100",
        valueLocked0: "10",
        valueLocked1: "100"
      };
    },
    async getAwakenLiquidityPositions() {
      throw new Error("not used");
    }
  };
}

function catalogTomorrowDaoSdk() {
  return {
    async listTomorrowDaoNetworkProposals() {
      return {
        success: true,
        data: { totalCount: 1, items: [{ proposalId: "d".repeat(64), status: "ACTIVE" }] }
      };
    },
    async getTomorrowDaoNetworkProposal(_context: unknown, params: Record<string, unknown>) {
      return {
        success: true,
        data: {
          proposal: {
            proposalId: params.proposalId,
            status: "ACTIVE",
            targetAddress: destination,
            methodName: "UpdateMetadata",
            expiresAt: "2030-01-01T00:05:00.000Z"
          }
        }
      };
    },
    async getTomorrowDaoProposalContext(_context: unknown, params: Record<string, unknown>) {
      return {
        success: true,
        data: { ...params, address: fromAddress, canVote: true, hasVoted: false, votingPower: "1", allowance: "0" }
      };
    },
    async listTomorrowDaoProposalDiscussions() {
      throw new Error("not used");
    }
  };
}

function catalogEforestSdk() {
  return {
    async getCollection(_apiBaseUrl: string, input: { readonly symbol: string }) {
      return {
        symbol: input.symbol,
        name: "Forest",
        owner: fromAddress,
        issuer: fromAddress,
        totalSupply: "1",
        itemCount: 1
      };
    },
    async getItem(_apiBaseUrl: string, input: { readonly symbol: string }) {
      return {
        symbol: input.symbol,
        collectionSymbol: "FOREST-0",
        name: "Tree",
        owner: fromAddress,
        issuer: fromAddress,
        supply: "1",
        burnable: true
      };
    },
    async getMarketDetail(_apiBaseUrl: string, input: { readonly symbol: string }) {
      return {
        symbol: input.symbol,
        listingId: "listing-1",
        seller: fromAddress,
        quantity: "1",
        paymentSymbol: "ELF",
        priceRaw: "100000",
        price: "0.001",
        expiresAt: "2030-01-01T00:05:00.000Z",
        status: "ACTIVE"
      };
    },
    async getPriceQuote(_apiBaseUrl: string, input: { readonly symbol: string; readonly quantity: string }) {
      return {
        symbol: input.symbol,
        listingId: "listing-1",
        seller: fromAddress,
        quantity: input.quantity,
        paymentSymbol: "ELF",
        unitPrice: "0.001",
        totalPrice: "0.001",
        observedAt: "2030-01-01T00:00:00.000Z",
        expiresAt: "2030-01-01T00:05:00.000Z"
      };
    },
    async getTokenSeedQuote(_apiBaseUrl: string, symbol: string) {
      return { symbol, tokenType: "FT", status: 0, tokenPrice: { symbol: "ELF", amount: "2" } };
    }
  };
}

function reviewedCatalogPlan(): ReviewedLiveCasePlan {
  return {
    ...reviewedPlan(),
    cases: LIVE_CASE_CATALOG.map((descriptor, index) => catalogReviewedCase(descriptor, index))
  };
}

function reviewedCatalogCliPlanSource(): unknown {
  const plan = reviewedCatalogPlan();
  return {
    ...plan,
    cases: plan.cases.map((entry) => entry.caseId === "TOKEN-01" ? {
      caseId: entry.caseId,
      chainId: entry.chainId,
      domain: entry.domain,
      contract: entry.contract,
      method: entry.method,
      readInput: entry.readInput,
      expiresAt: entry.expiresAt,
      risk: entry.risk,
      payloadHash: entry.payloadHash
    } : {
      ...entry,
      prepareBody: entry.prepareBody ?? {}
    })
  };
}

function catalogReviewedCase(
  descriptor: (typeof LIVE_CASE_CATALOG)[number],
  index: number
): LiveExecutionCase {
  const base = {
    caseId: descriptor.caseId,
    chainId: descriptor.chainId,
    domain: descriptor.domain,
    valueRaw: "0",
    allowanceRaw: "0",
    feeCapRaw: descriptor.classification === "READ" ? "0" : "10000",
    operatorCaseCapRaw: descriptor.classification === "READ" ? "0" : "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "LOW" as const,
    payloadHash: (index + 1).toString(16).padStart(64, "0")
  };
  const idempotencyKey = `live-catalog-${descriptor.caseId.toLowerCase()}`;
  const hash = (marker: string) => marker.repeat(64);

  switch (descriptor.caseId) {
    case "CORE-01":
      return coreCase();
    case "CORE-02":
      return reviewedCoreContractPlan().cases[0]!;
    case "AWAKEN-01":
      return {
        ...base,
        contract: "AElf.ContractNames.Awaken",
        method: "SwapExactTokensForTokens",
        valueRaw: "100000",
        allowanceRaw: "100000",
        preparePath: "/defi/awaken/swaps/prepare",
        sendPath: "/defi/awaken/swaps/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          symbolIn: "ELF",
          symbolOut: "USDT",
          amountIn: "0.001",
          slippageBps: 50,
          idempotencyKey
        }
      };
    case "DAO-01":
      return {
        ...base,
        contract: "AElf.ContractNames.TomorrowDAO",
        method: "CreateProposal",
        preparePath: "/dao/proposals/prepare",
        sendPath: "/dao/proposals/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          idempotencyKey,
          entrypoint: "CreateProposal",
          proposalBasicInfo: {
            daoId: hash("a"),
            proposalTitle: "Live catalog proposal",
            proposalDescription: "Bounded provider readiness fixture",
            schemeAddress: destination,
            voteSchemeId: hash("b"),
            activeTimePeriod: "300",
            activeStartTime: "1893456000",
            activeEndTime: "1893456300"
          },
          expiry: base.expiresAt,
          onChainProposalType: "GOVERNANCE",
          transaction: {
            kind: "DAO_UPDATE_METADATA",
            toAddress: destination,
            contractMethodName: "UpdateMetadata",
            params: {
              daoId: hash("a"),
              metadata: { logoUrl: "", description: "bounded", socialMedia: {} }
            }
          },
          token: hash("c")
        }
      };
    case "DAO-02":
      return {
        ...base,
        contract: "AElf.ContractNames.TomorrowDAO",
        method: "Vote",
        preparePath: "/dao/votes/prepare",
        sendPath: "/dao/votes/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          idempotencyKey,
          daoId: hash("a"),
          proposalId: hash("d"),
          votingItemId: hash("d"),
          option: "APPROVE",
          voteAmount: "1",
          votingToken: "ELF",
          expiry: base.expiresAt
        }
      };
    case "NFT-01":
      return {
        ...base,
        contract: "AElf.ContractNames.TokenAdapter",
        method: "CreateCollection",
        preparePath: "/nfts/collections/prepare",
        sendPath: "/nfts/collections/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          issueChainId: "tDVV",
          symbol: "FOREST-0",
          seedSymbol: "SEED-1",
          name: "Forest",
          totalSupply: "1",
          burnable: true,
          feeSymbol: "ELF",
          maxFee: "0.0001",
          idempotencyKey
        }
      };
    case "NFT-02":
      return {
        ...base,
        contract: "AElf.ContractNames.Token",
        method: "Create",
        preparePath: "/nfts/items/prepare",
        sendPath: "/nfts/items/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          parentSymbol: "FOREST-0",
          symbol: "FOREST-1",
          name: "Tree",
          totalSupply: "1",
          burnable: true,
          metadata: { rarity: "unique" },
          feeSymbol: "ELF",
          maxFee: "0.0001",
          idempotencyKey
        }
      };
    case "NFT-03":
      return {
        ...base,
        contract: "AElf.ContractNames.ForestMarket",
        method: "ListWithFixedPrice",
        preparePath: "/nfts/listings/prepare",
        sendPath: "/nfts/listings/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          symbol: "FOREST-1",
          quantity: "1",
          paymentSymbol: "ELF",
          paymentAmount: "0.001",
          listingDurationSeconds: 300,
          idempotencyKey
        }
      };
    case "NFT-04":
      return {
        ...base,
        contract: "AElf.ContractNames.ForestMarket",
        method: "Deal",
        valueRaw: "100000",
        preparePath: "/nfts/purchases/prepare",
        sendPath: "/nfts/purchases/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          symbol: "FOREST-1",
          listingId: "listing-1",
          quantity: "1",
          paymentSymbol: "ELF",
          maxPayment: "0.001",
          idempotencyKey
        }
      };
    case "NFT-05":
      return {
        ...base,
        contract: "AElf.ContractNames.Token",
        method: "Transfer",
        preparePath: "/nfts/transfers/prepare",
        sendPath: "/nfts/transfers/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          symbol: "FOREST-1",
          quantity: "1",
          recipient: destination,
          idempotencyKey
        }
      };
    case "TOKEN-01":
      return {
        ...base,
        contract: "AElf.ContractNames.TokenHolder",
        method: "GetSeedQuote",
        readInput: { symbol: "NYXQA" }
      };
    case "TOKEN-02":
      return {
        ...base,
        contract: "AElf.ContractNames.TokenHolder",
        method: "Buy",
        preparePath: "/tokens/seeds/purchase/prepare",
        sendPath: "/tokens/seeds/purchase/send"
      };
    case "TOKEN-03":
      return {
        ...base,
        contract: "AElf.ContractNames.Token",
        method: "Create",
        preparePath: "/tokens/create/prepare",
        sendPath: "/tokens/create/send"
      };
    case "TOKEN-04":
      return {
        ...base,
        contract: defaultCatalogRuntimeConfig().domainProviders.eforest.token!.chains.tDVV.contracts!.multiToken,
        method: "Issue",
        publicValueCapRaw: "1",
        publicValueSymbol: "NYXQA",
        publicValueDecimals: 8,
        preparePath: "/tokens/issues/prepare",
        sendPath: "/tokens/issues/send",
        prepareBody: {
          walletId,
          chainId: "tDVV",
          createPrepareId: "create-confirmed-1",
          symbol: "NYXQA",
          amount: "1",
          recipient: destination,
          idempotencyKey
        }
      };
  }
}

function readinessRuntimeConfig(): RuntimeConfig {
  const config = runtimeConfig();
  config.domainProviders.awaken.enabled = true;
  config.domainProviders.awaken.apiBaseUrl = "https://awaken.example.test";
  config.domainProviders.tomorrowDao.enabled = true;
  config.domainProviders.tomorrowDao.apiBaseUrl = "https://dao.example.test";
  config.domainProviders.tomorrowDao.authBaseUrl = "https://dao-auth.example.test";
  config.domainProviders.eforest.enabled = true;
  config.domainProviders.eforest.apiBaseUrl = "https://eforest.example.test";
  config.domainProviders.eforest.cmsBaseUrl = "https://eforest-cms.example.test";
  return config;
}

function coreCase(): LiveExecutionCase {
  const memo = "nyxid:acceptance";
  return {
    caseId: "CORE-01",
    chainId: "tDVV",
    domain: "CORE",
    contract: "AElf.ContractNames.Token",
    method: "Transfer",
    valueRaw: "800000",
    allowanceRaw: "0",
    feeCapRaw: "50000",
    operatorCaseCapRaw: "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "LOW",
    payloadHash: computeTransferPayloadHash({
      ownerNyxUserId: owner,
      walletId,
      operation: "TRANSFER",
      chainId: "tDVV",
      fromAddress,
      toAddress: destination,
      symbol: "ELF",
      rawAmount: "800000",
      memo
    }),
    verifyDuplicateSend: true,
    preparePath: "/transfers/prepare",
    sendPath: "/transfers/send",
    prepareBody: {
      fromWalletId: walletId,
      to: destination,
      symbol: "ELF",
      amount: "0.008",
      chainId: "tDVV",
      memo: "acceptance",
      idempotencyKey: "live-production-core-01"
    }
  };
}

function alreadyConfirmedCoreFacts(evaluatedAt: string) {
  const expiresAt = new Date(Date.parse(evaluatedAt) + 300_000).toISOString();
  const digest = "a".repeat(64);
  return {
    classification: "CORE_TRANSFER",
    binding: {
      caseId: "CORE-01",
      chainId: "tDVV",
      evaluatedAt,
      observedAt: evaluatedAt,
      expiresAt,
      endpointReady: true,
      configurationReady: true,
      requestedIdentity: "identity-core-01",
      observedIdentity: "identity-core-01",
      reviewedCaseDigest: digest,
      observedCaseDigest: digest,
      expectedContractSetHash: digest,
      observedContractSetHash: digest
    },
    wallet: {
      ownerWalletReady: true,
      ownerAuthority: true,
      recipientReady: true,
      valueRaw: "800000",
      allowanceExposureRaw: "0",
      feeRaw: "50000",
      balanceRaw: "1000000",
      allowanceRaw: "0",
      requiredAllowanceRaw: "0",
      caseCapRaw: "1000000",
      operatorRemainingRaw: "200000000"
    },
    tokenSymbol: "ELF",
    recipientReady: true,
    alreadyConfirmed: true
  } as const;
}

async function unexpectedRead(): Promise<never> {
  throw new Error("Unexpected readiness reader");
}

function readyTokenQuoteFacts(evaluatedAt: string) {
  return {
    classification: "TOKEN_QUOTE",
    binding: {
      caseId: "TOKEN-01",
      chainId: "AELF",
      evaluatedAt,
      observedAt: evaluatedAt,
      expiresAt: "2030-01-01T00:01:00.000Z",
      endpointReady: true,
      configurationReady: true,
      requestedIdentity: "token-quote-NYXQA",
      observedIdentity: "token-quote-NYXQA",
      reviewedCaseDigest: "c".repeat(64),
      observedCaseDigest: "c".repeat(64),
      expectedContractSetHash: "a".repeat(64),
      observedContractSetHash: "a".repeat(64)
    },
    symbol: "NYXQA",
    quote: {
      symbol: "NYXQA",
      tokenType: "FT",
      status: "AVAILABLE",
      priceSymbol: "ELF",
      priceAmount: "2",
      quoteId: "b".repeat(64),
      contractSetHash: "a".repeat(64),
      quotedAt: evaluatedAt,
      expiresAt: "2030-01-01T00:01:00.000Z"
    },
    providerPackageVersion: "0.4.3",
    expectedProviderPackageVersion: "0.4.3",
    valueRaw: "0",
    allowanceRaw: "0",
    effectCount: 0,
    tokenBudgetStatus: "UNAPPROVED"
  } as const;
}

function executionRequest(cases: readonly LiveExecutionCase[]) {
  return {
    execute: true,
    runId: "run-production-cycle4",
    revision: "abcdef1234567890",
    targetChain: "tDVV" as const,
    rollbackSnapshot: safeSnapshot(),
    normalCapRaw: "200000000",
    localHumanAcknowledged: true,
    mobileDeliveryUnusedAcknowledged: true,
    approvalProvider: "LOCAL" as const,
    decisionOwner: owner,
    intentOwner: owner,
    cases
  };
}

function safeSnapshot(): RollbackSnapshot {
  return {
    gatewayWriteMode: "disabled",
    approvalProvider: "NYXID",
    domainWriteFlags: LIVE_DOMAINS.map((domain) => ({ domain, enabled: false }))
  };
}

async function seedWallet(bundle: RepositoryBundle): Promise<void> {
  await bundle.walletRepository.create({
    id: walletId,
    ownerNyxUserId: owner,
    walletType: "EOA",
    baseAddress,
    aelfAddress: `ELF_${baseAddress}_AELF`,
    tdvvAddress: fromAddress,
    storageRef: "portkey-eoa://wallets/live-production-wallet",
    active: true,
    createdAt: now
  });
}

function balanceProvider(): PortkeyEoaProvider & AelfBalanceProvider {
  return {
    async createWallet() {
      throw new Error("Wallet creation is outside this acceptance case");
    },
    async getBalance(input) {
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: "100000000",
        decimals: 8
      };
    }
  };
}

function confirmedAelfAdapter(): AelfNodeAdapter {
  return {
    async getTransactionResult(input) {
      return {
        chainId: input.chainId,
        txId: input.txId,
        status: "CONFIRMED",
        transactionEffect: {
          schemaVersion: 1,
          confirmationId: input.txId,
          operation: "TRANSFER",
          valueRaw: "800000",
          allowanceRaw: "0",
          feeRaw: "50000",
          effectCount: 1,
          symbol: "ELF",
          decimals: 8
        },
        rawDetails: { diagnostic: "typed-boundary-only" }
      };
    }
  };
}

function createDispatchWorker(): { readonly rpc: ProviderWorkerRpc; readonly calls: WorkerMethod[] } {
  const calls: WorkerMethod[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    async request(request) {
      calls.push(request.method);
      if (request.method === "health") {
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: {
            healthy: true,
            protocolVersion: providerWorkerProtocolVersion,
            journalReady: true,
            methods: [...workerMethodValues]
          }
        } as never;
      }
      if (request.method === "prepareDispatch") {
        const payload = request.payload as { dispatchRef: string; prepareId: string; payloadHash: string };
        const prepared = records.get(payload.prepareId) ?? {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId,
          payloadHash: payload.payloadHash,
          txId,
          signedDigest: "d".repeat(64),
          state: "SIGNED" as const
        };
        records.set(payload.prepareId, prepared);
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: prepared
        } as never;
      }
      if (request.method === "submitDispatch") {
        const payload = request.payload as { prepareId: string };
        const prepared = records.get(payload.prepareId);
        if (prepared === undefined) throw new Error("Prepared dispatch is missing");
        records.set(payload.prepareId, { ...prepared, state: "SUBMITTED" });
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: {
            dispatchRef: prepared.dispatchRef,
            txId: prepared.txId,
            signedDigest: prepared.signedDigest,
            state: "SUBMITTED"
          }
        } as never;
      }
      if (request.method === "getDispatch") {
        const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
        const prepared = [...records.values()].find((entry) => entry.dispatchRef === dispatchRef);
        if (prepared === undefined) throw new Error("Dispatch is missing");
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: prepared
        } as never;
      }
      throw new Error(`Unexpected worker method ${request.method}`);
    }
  };
  return { rpc, calls };
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "live-production-composition-"));
  roots.push(root);
  return root;
}

async function runFreshProcess(input: {
  readonly databasePath: string;
  readonly ledgerPath: string;
  readonly planPath: string;
}): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  const script = `
    import { readFile } from "node:fs/promises";
    import { closeDatabaseClient, createDatabaseClient } from "./src/db/client.ts";
    import { bootstrapRepositoryBundle } from "./src/db/migrate.ts";
    import { createDefaultLiveCliComposition, createPrivateLedgerRepository, runLiveAcceptance } from "./scripts/live-acceptance.ts";
    import { LIVE_DOMAINS } from "./src/domain/live-acceptance.ts";
    import { loadDomainProviderConfig } from "./src/config/domain-providers.ts";
    const owner = "${owner}";
    const txId = "${txId}";
    const runtimeConfig = ${JSON.stringify(serializableRuntimeConfig())};
    runtimeConfig.identity.adminSubjectIds = new Set([owner]);
    runtimeConfig.domainProviders = loadDomainProviderConfig({});
    const abortController = new AbortController();
    const gatewayWritePosts = { prepare: 0, send: 0 };
    let workerNonHealthCalls = 0;
    const worker = { async request(request) {
      if (request.method !== "health") {
        workerNonHealthCalls += 1;
        throw new Error("fresh restart attempted a worker write");
      }
      return { version: 1, requestId: request.requestId, ok: true, result: { healthy: true, protocolVersion: 1, journalReady: true, methods: ["health"] } };
    }};
    const adapter = { async getTransactionResult(input) { return {
      chainId: input.chainId, txId: input.txId, status: "CONFIRMED",
      transactionEffect: { schemaVersion: 1, confirmationId: txId, operation: "TRANSFER", valueRaw: "800000", allowanceRaw: "0", feeRaw: "50000", effectCount: 1, symbol: "ELF", decimals: 8 },
      rawDetails: { diagnostic: "typed-boundary-only" }
    }; }};
    const readDurableSnapshot = async () => {
      const database = await createDatabaseClient({
        filename: ${JSON.stringify(input.databasePath)},
        readonly: true
      });
      try {
        const intent = await database.get("SELECT COUNT(*) AS count FROM tx_intents");
        const dispatch = await database.get("SELECT COUNT(*) AS count FROM tx_dispatches");
        const transaction = await database.get("SELECT COUNT(*) AS count FROM (SELECT tx_id FROM tx_intents WHERE tx_id IS NOT NULL UNION SELECT tx_id FROM tx_dispatches WHERE tx_id IS NOT NULL)");
        const observed = await adapter.getTransactionResult({ chainId: "tDVV", txId });
        const effect = observed.transactionEffect;
        if (effect === undefined) throw new Error("fresh restart typed effect is unavailable");
        return {
          intentCount: Number(intent?.count ?? -1),
          dispatchCount: Number(dispatch?.count ?? -1),
          transactionCount: Number(transaction?.count ?? -1),
          effectCount: effect.effectCount,
          typedEffect: {
            confirmationId: effect.confirmationId,
            valueRaw: effect.valueRaw,
            allowanceRaw: effect.allowanceRaw,
            feeRaw: effect.feeRaw,
            effectCount: effect.effectCount
          }
        };
      } finally {
        await closeDatabaseClient(database);
      }
    };
    const composition = createDefaultLiveCliComposition({
      loadConfig: () => runtimeConfig,
      openRepositoryBundle: () => bootstrapRepositoryBundle({ sqlite: { filename: ${JSON.stringify(input.databasePath)} } }),
      createAelfNodeAdapter: () => adapter,
      observeGatewayRequest(request) {
        if (request.method !== "POST") return;
        if (request.url.endsWith("/prepare")) gatewayWritePosts.prepare += 1;
        if (request.url.endsWith("/send")) gatewayWritePosts.send += 1;
        if (request.url.endsWith("/prepare") || request.url.endsWith("/send")) abortController.abort();
      },
      appOptions: {
        portkeyEoaProvider: { async createWallet() { throw new Error("not used"); }, async getBalance(input) { return { ...input, rawAmount: "100000000", decimals: 8 }; } },
        providerWorkerClient: worker,
        transferFeeEstimator: { async estimateTransferFee() { return { symbol: "ELF", amount: "0.0005", rawAmount: "50000", decimals: 8 }; } },
        transferNow: () => new Date("2030-01-01T00:00:00.000Z"),
        dispatchReconcilerConfig: { enabled: false, intervalMs: 5000, batchSize: 25 },
        txPollerConfig: { enabled: false, intervalMs: 5000, batchSize: 25, maxAttemptsPerRun: 25 }
      }
    });
    const plan = JSON.parse(await readFile(${JSON.stringify(input.planPath)}, "utf8"));
    const session = await composition.composeRuntime(plan);
    const privateRepository = createPrivateLedgerRepository({
      ledgerPath: ${JSON.stringify(input.ledgerPath)},
      repositoryRoot: process.cwd()
    });
    try {
      const durableBefore = await readDurableSnapshot();
      const result = await runLiveAcceptance({
        request: { execute: true, runId: plan.runId, revision: plan.revision, targetChain: "tDVV", rollbackSnapshot: { gatewayWriteMode: "disabled", approvalProvider: "NYXID", domainWriteFlags: LIVE_DOMAINS.map((domain) => ({ domain, enabled: false })) }, normalCapRaw: plan.normalCapRaw, localHumanAcknowledged: true, mobileDeliveryUnusedAcknowledged: true, approvalProvider: "LOCAL", decisionOwner: owner, intentOwner: owner, cases: plan.cases, abortSignal: abortController.signal },
        runtime: session.runtime,
        repository: privateRepository
      });
      const durableAfter = await readDurableSnapshot();
      const persisted = await privateRepository.load();
      const persistedControl = {
        mode: persisted.mode,
        stopReason: persisted.stopReason,
        activeDomain: persisted.activeDomain,
        rollbackVerified: persisted.rollbackVerified
      };
      const restartPolicy = gatewayWritePosts.prepare === 0 &&
        gatewayWritePosts.send === 0 &&
        workerNonHealthCalls === 0 &&
        persisted.stopReason === "UNKNOWN_DISPATCH"
        ? "RECONCILE_ONLY"
        : "WRITE_ATTEMPTED";
      process.stdout.write(JSON.stringify({
        pid: process.pid,
        result,
        gatewayWritePosts,
        workerNonHealthCalls,
        durableBefore,
        durableAfter,
        persistedControl,
        restartPolicy
      }));
    } finally { await session.close(); }
  `;
  return await new Promise((resolveResult) => {
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], {
      cwd: process.cwd(),
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("close", (exitCode) => resolveResult({ exitCode, stdout, stderr }));
  });
}

function serializableRuntimeConfig(): Omit<RuntimeConfig, "identity" | "domainProviders"> & {
  identity: Omit<RuntimeConfig["identity"], "adminSubjectIds"> & { adminSubjectIds: string[] };
  domainProviders: Record<string, never>;
} {
  const config = runtimeConfig();
  return {
    ...config,
    identity: { ...config.identity, adminSubjectIds: [] },
    domainProviders: {}
  };
}
