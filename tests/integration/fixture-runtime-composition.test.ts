import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import { HttpAelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import { EforestRuntimeSdk } from "../../src/adapters/eforest-runtime-sdk.js";
import { EforestAdapter, type EforestReadSdk } from "../../src/adapters/eforest-adapter.js";
import type { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import {
  providerWorkerProtocolVersion,
  workerMethodValues,
  type ProviderWorkerRpc
} from "../../src/adapters/provider-worker-contract.js";
import type { FixtureGatewayBoundary } from "../../src/adapters/fixture-gateway-client.js";
import {
  createFixtureConfirmedPublicReadbackReader,
  projectFixtureObservationFields,
  type FixtureConfirmedPublicStateSource
} from "../../src/adapters/fixture-observation-projector.js";
import {
  createProductionFixtureRuntimeSession,
  FixtureProductionReaderDependencyError,
  type ProductionFixtureRuntimeSession
} from "../../src/adapters/production-fixture-gateway.js";
import {
  PRODUCTION_FIXTURE_CONFIRMED_OBSERVER_STRATEGIES
} from "../../src/adapters/production-fixture-observer.js";
import {
  createProductionFixtureReaders,
  injectFixtureReaderRoute,
  productionFixtureReaderHeaders,
  ProductionFixtureReaderConfigurationError
} from "../../src/adapters/production-fixture-readers.js";
import {
  buildApp,
  composeFixtureCandidateRuntime,
  composeFixtureCandidateServices
} from "../../src/app.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import {
  createDisabledFixtureCandidateConfig
} from "../../src/config/fixture-closure.js";
import {
  createSqliteRepositoryBundle,
  type RepositoryBundle
} from "../../src/db/client.js";
import { bootstrapDatabase, bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { createSqliteGatewayUnitOfWork } from "../../src/db/unit-of-work.js";
import {
  fixtureDigest,
  type FixtureFreshPrepareFacts,
  type FixturePlanStep,
  type PrivateFixtureLedger,
  type ReviewedFixturePlan
} from "../../src/domain/fixture-closure.js";
import { parseFixtureFreshPrepareFacts } from "../../src/services/fixture-prepare-resolver.js";
import type {
  FixtureExposureForecastFacts,
  FixturePredecessorPublicFact,
  FixtureReadinessFacts
} from "../../src/services/fixture-readiness-service.js";
import {
  FixtureExposureForecastService,
  FixtureReadinessService
} from "../../src/services/fixture-readiness-service.js";
import type { TokenLifecycleChainReader } from "../../src/services/token-lifecycle-service.js";
import { createProductionFixtureClosureComposition } from "../../scripts/fixture-closure.js";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";

const temporaryRoots: string[] = [];
const aelfAddressCodec = (createRequire(import.meta.url)("aelf-sdk") as {
  utils: {
    encodeAddressRep(value: string): string;
    decodeAddressRep(value: string): string;
  };
}).utils;

const PRODUCTION_POSTCONDITION_MUTATIONS = [
  ["FT-SEED-PAYMENT-APPROVE", "allowance"],
  ["FT-SEED-PURCHASE", "token owner"],
  ["FT-SEED-APPROVE", "allowance"],
  ["FT-CREATE", "token decimals"],
  ["FT-ISSUE", "issued seller balance"],
  ["DAO-CREATE", "governance token"],
  ["DAO-PROPOSAL", "harmless proposal action"],
  ["DAO-VOTE", "vote option"],
  ["NFT-SEED-PAYMENT-APPROVE", "allowance"],
  ["NFT-SEED-PURCHASE", "token owner"],
  ["NFT-COLLECTION-APPROVE", "allowance"],
  ["NFT-COLLECTION-CREATE", "tDVV collection sync"],
  ["NFT-ITEM-CREATE", "item parent symbol"],
  ["NFT-LIST-APPROVE", "allowance"],
  ["NFT-LIST", "listing price"],
  ["NFT-BUY-APPROVE", "allowance"],
  ["NFT-BUY", "buyer ownership"],
  ["NFT-RETURN", "seller return ownership"]
] as const;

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

  it("fails closed before session build or route calls for writes, NYXID, Mobile, domain, and disabled services", () => {
    const config = createDisabledFixtureCandidateConfig();
    const buildSession = vi.fn();
    const callRoute = vi.fn();
    const composeSession = (candidate: unknown) => {
      const composition = composeFixtureCandidateRuntime(
        loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/fixture-candidate-home" }),
        candidate as never
      );
      buildSession(composition);
      callRoute();
    };
    for (const candidate of [
      { ...config, writeMode: "enabled" },
      { ...config, approvalProvider: "NYXID" },
      { ...config, mobileDeliveryCount: 1 },
      { ...config, enabledDomains: ["DAO"] }
    ]) {
      expect(() => composeSession(candidate)).toThrow(/disabled|LOCAL|Mobile|domain/iu);
    }
    const disabled = composeFixtureCandidateServices({});
    if (disabled.status === "READY") {
      buildSession(disabled);
      callRoute();
    }
    expect(disabled).toEqual({ status: "DISABLED", blockerCode: "FIXTURE_CANDIDATE_DISABLED" });
    expect(buildSession).not.toHaveBeenCalled();
    expect(callRoute).not.toHaveBeenCalled();
  });

  it("exposes READY only with gateway, readiness, and independent exposure forecast dependencies", () => {
    expect(composeFixtureCandidateServices({})).toEqual({
      status: "DISABLED",
      blockerCode: "FIXTURE_CANDIDATE_DISABLED"
    });
    expect(composeFixtureCandidateServices({ gateway: {} as never })).toEqual({
      status: "DEGRADED",
      blockerCode: "FIXTURE_CANDIDATE_DEPENDENCY_MISSING"
    });
    expect(composeFixtureCandidateServices({
      gateway: {} as never,
      readiness: {} as never
    })).toEqual({
      status: "DEGRADED",
      blockerCode: "FIXTURE_CANDIDATE_DEPENDENCY_MISSING"
    });
    const ready = composeFixtureCandidateServices({
      gateway: {} as never,
      readiness: {} as never,
      exposureForecast: {} as never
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

  it.each([
    ["readiness", "readinessReader"],
    ["exposureForecast", "exposureForecastReader"],
    ["confirmedPublicReadback", "confirmedPublicReadbackReader"]
  ] as const)(
    "rejects a missing %s capability before session build, routes, runner state, or writes",
    async (capability, omittedOption) => {
      const root = await mkdtemp(join(tmpdir(), `fixture-missing-${capability}-`));
      temporaryRoots.push(root);
      const bundle = await bootstrapRepositoryBundle({
        sqlite: { filename: join(root, "fixture.sqlite") }
      });
      const plan = productionFixturePlan();
      const buildGatewayApp = vi.fn(async () => { throw new Error("app build must remain unreachable"); });
      const ledgerRepository = {
        load: vi.fn(async () => undefined),
        create: vi.fn(async () => undefined),
        save: vi.fn(async () => undefined)
      };
      const readerOptions = {
        readinessReader: inertReadinessReader(),
        exposureForecastReader: inertExposureForecastReader(),
        confirmedPublicReadbackReader: inertConfirmedPublicReadbackReader()
      };
      const options = Object.fromEntries(
        Object.entries(readerOptions).filter(([key]) => key !== omittedOption)
      );

      await expect(createProductionFixtureRuntimeSession({
        plan,
        baseRuntimeConfig: composeFixtureCandidateRuntime(
          loadRuntimeConfig(fixtureExecutionEnvironment(root)),
          createDisabledFixtureCandidateConfig()
        ).runtimeConfig,
        repositoryBundle: bundle,
        ledgerRepository,
        buildGatewayApp,
        ...options
      })).rejects.toEqual(expect.objectContaining({
        blockerCode: "ENDPOINT",
        missingCapabilities: [capability]
      }));
      expect(FixtureProductionReaderDependencyError).toBeTypeOf("function");
      expect(buildGatewayApp).not.toHaveBeenCalled();
      expect(ledgerRepository.load).not.toHaveBeenCalled();
      expect(ledgerRepository.create).not.toHaveBeenCalled();
      expect(ledgerRepository.save).not.toHaveBeenCalled();
      expect(readerOptions.readinessReader.read).not.toHaveBeenCalled();
      expect(readerOptions.exposureForecastReader.read).not.toHaveBeenCalled();
      expect(readerOptions.confirmedPublicReadbackReader.read).not.toHaveBeenCalled();
      await bundle.close();
    }
  );

  it("reads the tDVV collection without AELF general NFT contracts or write side effects", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-tdvv-nft-contracts-"));
    temporaryRoots.push(root);
    const environment: Record<string, string | undefined> = fixtureObserverEnvironment(root);
    delete environment.EFOREST_AELF_COLLECTION_CONTRACT;
    delete environment.EFOREST_AELF_MULTITOKEN_CONTRACT;
    delete environment.EFOREST_AELF_MARKET_CONTRACT;
    const runtimeConfig = loadRuntimeConfig(environment);
    const isolatedRuntimeConfig = composeFixtureCandidateRuntime(
      runtimeConfig,
      createDisabledFixtureCandidateConfig()
    ).runtimeConfig;
    const plan = productionFixturePlan();
    const step = plan.steps.find(({ stepId }) => stepId === "NFT-COLLECTION-CREATE")!;
    const state = validProductionPostconditionState(plan, step.stepId);
    const transactionId = "7".repeat(64);
    const injectGateway = vi.fn(async (
      method: "GET" | "POST",
      url: string,
      payload?: Readonly<Record<string, unknown>>
    ) => productionPostconditionResponse(method, url, payload, state));

    expect(runtimeConfig.domainProviders.eforest.chains.AELF.contracts).toBeUndefined();
    expect(runtimeConfig.domainProviders.eforest.chains.tDVV.contracts).toBeDefined();
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig: isolatedRuntimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway
    }).confirmedPublicReadbackReader;
    const bundle = await bootstrapRepositoryBundle({
      sqlite: { filename: join(root, "fixture.sqlite") }
    });
    let productionGateway: FixtureGatewayBoundary | undefined;
    const session = await createProductionFixtureRuntimeSession({
      plan,
      baseRuntimeConfig: isolatedRuntimeConfig,
      repositoryBundle: bundle,
      ledgerRepository: memoryLedgerRepository(),
      readinessReader: inertReadinessReader(),
      exposureForecastReader: inertExposureForecastReader(),
      confirmedPublicReadbackReader: reader,
      appOptions: {
        aelfNodeAdapter: {
          async getTransactionResult(input) {
            return {
              chainId: input.chainId,
              txId: input.txId,
              status: "CONFIRMED" as const,
              rawDetails: { logs: [flattenedProductionEvent(step.stepId)] }
            };
          }
        }
      },
      buildGatewayApp: async (options) => {
        if (options?.fixtureGateway === undefined) {
          throw new Error("Production fixture Gateway boundary is unavailable");
        }
        productionGateway = options.fixtureGateway;
        return await buildApp(options);
      }
    });
    if (productionGateway === undefined) throw new Error("Production fixture Gateway boundary was not captured");

    try {
      await expect(productionGateway.observeConfirmedEffect({
        prepareId: "prepare-tdvv-collection-readback",
        stepId: step.stepId,
        transactionId
      })).resolves.toMatchObject({
        stepId: "NFT-COLLECTION-CREATE",
        transactionId,
        publicNodeConfirmed: true
      });
      expect(injectGateway.mock.calls.filter(([, url]) => String(url).includes("chainId=AELF"))).toHaveLength(0);
      expect(session.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
    } finally {
      await session.close();
    }
  });

  it.each([
    ["readiness", "TOKEN"],
    ["exposureForecast", "TOKEN"],
    ["readiness", "FEE"],
    ["exposureForecast", "FEE"],
    ["confirmedPublicReadback", "CONFIRMED_DOMAINS"]
  ] as const)(
    "rejects partial %s source configuration as typed ENDPOINT before any public route",
    (capability, missingSource) => {
      const root = `/tmp/fixture-reader-config-${capability}`;
      const environment: Record<string, string | undefined> = missingSource === "TOKEN"
        ? fixtureObserverEnvironment(root)
        : fixtureExecutionEnvironment(root);
      if (missingSource === "FEE") {
        environment.TOKEN_BUDGET_AUTHORIZATION_FILE = join(root, "token-budget.json");
        delete environment.FIXTURE_FEE_FACTS_FILE;
      }
      const runtimeConfig = loadRuntimeConfig(environment);
      const injectGateway = vi.fn();
      let thrown: unknown;
      try {
        createProductionFixtureReaders({
          plan: productionFixturePlan(),
          runtimeConfig,
          tokenBudgetAuthorizationId: "fixture-ft-budget",
          requiredCapabilities: [capability],
          injectGateway
        });
      } catch (error) {
        thrown = error;
      }
      expect(ProductionFixtureReaderConfigurationError).toBeTypeOf("function");
      expect(thrown).toEqual(expect.objectContaining({
        blockerCode: "ENDPOINT",
        missingCapabilities: [capability]
      }));
      expect(injectGateway).not.toHaveBeenCalled();
    }
  );

  it("blocks a missing fee-fact source before ledger, Gateway route, or write-side activity", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-missing-fee-preflight-"));
    temporaryRoots.push(root);
    const environment: Record<string, string | undefined> = {
      ...fixtureObserverEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: join(root, "token-budget.json")
    };
    delete environment.FIXTURE_FEE_FACTS_FILE;
    const repository = {
      load: vi.fn(async () => undefined),
      create: vi.fn(async () => undefined),
      save: vi.fn(async () => undefined)
    };

    await expect(createProductionFixtureClosureComposition(environment).preflight!({
      plan: productionFixturePlan(),
      repository
    })).resolves.toMatchObject({
      status: "BLOCKED",
      blockerCodes: ["ENDPOINT"],
      sideEffectCounters: { prepare: 0, sign: 0, send: 0, broadcast: 0 }
    });
    expect(repository.load).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("maps a drifted step fee fact to ENDPOINT before any Gateway route", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-drifted-fee-forecast-"));
    temporaryRoots.push(root);
    const plan = productionFixturePlan();
    const feeDocument = fixtureFeeFactsDocument(plan, "2026-08-17T00:00:00.000Z");
    feeDocument.facts[5]!.requestDigest = "9".repeat(64);
    await writeFile(
      join(root, "fixture-fee-facts.json"),
      `${JSON.stringify(feeDocument)}\n`,
      { mode: 0o600 }
    );
    const injectGateway = vi.fn();
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig: loadRuntimeConfig({
        ...fixtureExecutionEnvironment(root),
        TOKEN_BUDGET_AUTHORIZATION_FILE: join(root, "token-budget.json")
      }),
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["exposureForecast"],
      injectGateway
    }).exposureForecastReader;
    const step = plan.steps[5]!;

    await expect(new FixtureExposureForecastService(reader).forecast({
      plan,
      step,
      checkedAt: "2026-08-17T00:10:00.000Z"
    })).resolves.toEqual({ status: "BLOCKED", blockerCode: "ENDPOINT" });
    expect(injectGateway).not.toHaveBeenCalled();
  });

  it("derives the FT seed purchase forecast from the authorized public quote", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-authorized-ft-forecast-"));
    temporaryRoots.push(root);
    const now = new Date("2026-08-17T00:00:00.000Z");
    const authorizationPath = join(root, "token-budget.json");
    const feeFactsPath = join(root, "fixture-fee-facts.json");
    const environment = {
      ...fixtureExecutionEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationPath,
      FIXTURE_FEE_FACTS_FILE: feeFactsPath
    };
    const runtimeConfig = loadRuntimeConfig(environment);
    const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
    if (tokenLifecycle === undefined) throw new Error("Fixture Token lifecycle config is unavailable");
    const eforestAdapter = new EforestAdapter({
      apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl!,
      sdk: {
        async getCollection() { throw new Error("inert collection source"); },
        async getItem() { throw new Error("inert item source"); },
        async getMarketDetail() { throw new Error("inert market source"); },
        async getPriceQuote() { throw new Error("inert price source"); },
        async getTokenSeedQuote(_apiBaseUrl, symbol) {
          return {
            symbol,
            tokenType: "FT",
            status: 0,
            tokenPrice: { symbol: "ELF", amount: "1.75" },
            expiresAt: "2030-01-01T00:00:00.000Z"
          };
        }
      },
      tokenLifecycle,
      now: () => now
    });
    const quote = await eforestAdapter.getTokenSeedQuote({ symbol: "NYXGOV" });
    const plan = productionFixturePlan({ AELF: quote.contractSetHash });
    const authorization = {
      authorizationId: "fixture-ft-budget",
      ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
      walletId: plan.wallets.seller.walletId,
      status: "APPROVED",
      quoteId: quote.quoteId,
      contractSetHash: quote.contractSetHash,
      paymentAmount: "1.75",
      approvedCap: "4.75",
      projectedExposure: "1.8",
      expectedFee: "0.03",
      reserve: "0.02",
      expectedPrerequisiteCount: 1,
      expiresAt: "2030-01-01T00:00:00.000Z"
    } as const;
    await writeFile(authorizationPath, `${JSON.stringify({
      schemaVersion: 1,
      authorizations: [authorization]
    })}\n`, { mode: 0o600 });
    await writeFixtureFeeFacts(root, plan, now.toISOString(), {
      "FT-SEED-PURCHASE": "5000000"
    });
    const readers = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: authorization.authorizationId,
      requiredCapabilities: ["exposureForecast"],
      injectGateway: async (method, url) => {
        if (method === "GET" && url.startsWith("/tokens/seeds/quote?")) {
          return { statusCode: 200, body: { ...quote } };
        }
        throw new Error(`Unexpected forecast route ${method} ${url}`);
      }
    });
    const purchaseStep = plan.steps.find(({ stepId }) => stepId === "FT-SEED-PURCHASE")!;

    await expect(readers.exposureForecastReader.read({
      plan,
      step: purchaseStep,
      checkedAt: now.toISOString(),
      timeoutMs: 15_000,
      signal: new AbortController().signal
    })).resolves.toMatchObject({
      valueRaw: "175000000",
      newAllowanceRaw: "0",
      feeReserveRaw: "5000000"
    });
  });

  it("keeps Token readiness identity stable when a fresh quote clock advances", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-token-readiness-digest-"));
    temporaryRoots.push(root);
    const now = "2026-08-17T00:00:00.000Z";
    const walletAddresses = validProductionWalletAddresses();
    const plan = productionFixturePlan({}, walletAddresses);
    const authorizationPath = join(root, "token-budget.json");
    const authorization = {
      authorizationId: "fixture-ft-budget",
      ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
      walletId: plan.wallets.seller.walletId,
      status: "APPROVED",
      quoteId: "1".repeat(64),
      contractSetHash: plan.contractSetHashes.AELF,
      paymentAmount: "2",
      approvedCap: "4.75",
      projectedExposure: "2.02",
      expectedFee: "0.01",
      reserve: "0.01",
      expectedPrerequisiteCount: 1,
      expiresAt: "2030-01-01T00:00:00.000Z"
    } as const;
    await writeFile(authorizationPath, `${JSON.stringify({
      schemaVersion: 1,
      authorizations: [authorization]
    })}\n`, { mode: 0o600 });
    await writeFixtureFeeFacts(root, plan, now, {
      "FT-SEED-PAYMENT-APPROVE": "2000000"
    });
    const runtimeConfig = loadRuntimeConfig({
      ...fixtureExecutionEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationPath
    });
    let quotedAt = now;
    const readers = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: authorization.authorizationId,
      requiredCapabilities: ["readiness"],
      injectGateway: async (method, url) => {
        if (method === "GET" && url === "/admin/operator-readiness") {
          return {
            statusCode: 200,
            body: { writeMode: "disabled", approvalProvider: "LOCAL", mobileDeliveryCount: 0, enabledDomains: [] }
          };
        }
        if (method === "GET" && url.startsWith("/balances?")) {
          return {
            statusCode: 200,
            body: { address: plan.wallets.seller.address, rawAmount: "100000000000" }
          };
        }
        if (method === "GET" && url.startsWith("/tokens/seeds/quote?")) {
          return {
            statusCode: 200,
            body: {
              symbol: "NYXGOV",
              tokenType: "FT",
              status: "AVAILABLE",
              priceSymbol: "ELF",
              priceAmount: "2",
              quoteId: authorization.quoteId,
              contractSetHash: plan.contractSetHashes.AELF,
              quotedAt,
              expiresAt: "2030-01-01T00:05:00.000Z"
            }
          };
        }
        throw new Error(`Unexpected readiness route ${method} ${url}`);
      }
    });
    const step = plan.steps.find(({ stepId }) => stepId === "FT-SEED-PAYMENT-APPROVE")!;
    const read = () => readers.readinessReader.read({
      plan,
      step,
      checkedAt: now,
      phase: "PREFLIGHT",
      predecessorProjection: [],
      predecessorPublicFacts: [],
      timeoutMs: 15_000,
      signal: new AbortController().signal
    });

    const first = await read();
    quotedAt = "2026-08-17T00:00:01.000Z";
    const second = await read();

    expect(second.observedStateDigest).toBe(first.observedStateDigest);
    expect(second.expiresAt).toBe(first.expiresAt);
  });

  it("binds NFT SEED exposure to the fresh quote while preserving the independent trade price", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-nft-seed-exposure-"));
    temporaryRoots.push(root);
    const now = "2026-08-17T00:00:00.000Z";
    const plan = productionFixturePlan();
    const authorizationPath = join(root, "token-budget.json");
    const feeFactsPath = join(root, "fixture-fee-facts.json");
    await writeFile(authorizationPath, `${JSON.stringify({
      schemaVersion: 1,
      authorizations: [{
        authorizationId: "fixture-ft-budget",
        ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
        walletId: plan.wallets.seller.walletId,
        status: "APPROVED",
        quoteId: "1".repeat(64),
        contractSetHash: plan.contractSetHashes.AELF,
        paymentAmount: "2",
        approvedCap: "4.75",
        projectedExposure: "2.02",
        expectedFee: "0.01",
        reserve: "0.01",
        expectedPrerequisiteCount: 1,
        expiresAt: plan.steps[0]!.expiresAt
      }]
    })}\n`, { mode: 0o600 });
    await writeFile(feeFactsPath, `${JSON.stringify(fixtureFeeFactsDocument(plan, now))}\n`, {
      mode: 0o600
    });
    const runtimeConfig = loadRuntimeConfig({
      ...fixtureExecutionEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationPath,
      FIXTURE_FEE_FACTS_FILE: feeFactsPath
    });
    let quotedAt = now;
    let expiresAt = "2026-08-17T00:05:00.000Z";
    let generateFutureQuoteAfterRequest = false;
    const quoteReads = vi.fn(async () => {
      if (generateFutureQuoteAfterRequest) {
        await Promise.resolve();
        quotedAt = "2026-08-17T00:00:01.000Z";
      }
      return {
        statusCode: 200,
        body: {
          quote: {
            assetType: "NFT_COLLECTION",
            providerTokenType: "NFT",
            symbol: "NYXART-0",
            available: true,
            priceSymbol: "ELF",
            price: "2",
            priceRaw: "200000000",
            quotedAt,
            expiresAt,
            contractSetHash: plan.contractSetHashes.AELF,
            quoteDigest: "5".repeat(64)
          }
        }
      };
    });
    const readers = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["exposureForecast"],
      injectGateway: async (method, url) => {
        if (method === "GET" && url.startsWith("/nfts/collections/seed-quotes/")) {
          return await quoteReads();
        }
        throw new Error(`Unexpected NFT forecast route ${method} ${url}`);
      }
    });
    const forecast = async (stepId: FixturePlanStep["stepId"]) => {
      const step = plan.steps.find((candidate) => candidate.stepId === stepId)!;
      return await readers.exposureForecastReader.read({
        plan,
        step,
        checkedAt: now,
        timeoutMs: 15_000,
        signal: new AbortController().signal
      });
    };

    await expect(forecast("NFT-SEED-PAYMENT-APPROVE")).resolves.toMatchObject({
      valueRaw: "0",
      newAllowanceRaw: "200000000",
      feeReserveRaw: "109"
    });
    await expect(forecast("NFT-SEED-PURCHASE")).resolves.toMatchObject({
      valueRaw: "200000000",
      newAllowanceRaw: "0",
      feeReserveRaw: "110"
    });
    await expect(forecast("NFT-BUY-APPROVE")).resolves.toMatchObject({
      valueRaw: "0",
      newAllowanceRaw: "100000",
      feeReserveRaw: "116"
    });
    await expect(forecast("NFT-BUY")).resolves.toMatchObject({
      valueRaw: "100000",
      newAllowanceRaw: "0",
      feeReserveRaw: "117"
    });

    // A fresh quote can be produced after the readiness clock starts but before
    // the HTTP response is observed; the old checkedAt-only guard rejected it.
    generateFutureQuoteAfterRequest = true;
    await expect(forecast("NFT-SEED-PURCHASE")).resolves.toMatchObject({
      valueRaw: "200000000",
      newAllowanceRaw: "0",
      feeReserveRaw: "110"
    });

    generateFutureQuoteAfterRequest = false;
    quotedAt = "2026-08-17T00:00:10.000Z";
    await expect(forecast("NFT-SEED-PURCHASE")).rejects.toThrow(/drifted|expired/iu);

    quotedAt = now;
    expiresAt = now;
    await expect(forecast("NFT-SEED-PURCHASE")).rejects.toThrow(/drifted|expired/iu);

    expect(quoteReads).toHaveBeenCalledTimes(5);
  });

  it("keeps fresh production quotes authorized and blocks commercial drift before prepare", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-default-production-readers-"));
    temporaryRoots.push(root);
    const now = new Date("2026-08-17T00:00:00.000Z");
    let quoteNow = now;
    let preflightNow = now;
    let priceAmount = "2";
    const databasePath = join(root, "fixture.sqlite");
    const authorizationPath = join(root, "token-budget.json");
    const environment = {
      ...fixtureObserverEnvironment(root),
      GATEWAY_DB_PATH: databasePath,
      TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationPath
    };
    const runtimeConfig = loadRuntimeConfig(environment);
    const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
    if (tokenLifecycle === undefined) throw new Error("Fixture Token lifecycle config is unavailable");
    const quoteReads = vi.fn(async (
      _apiBaseUrl: string,
      symbol: string,
      tokenType: "FT" | "NFT"
    ) => tokenType === "NFT"
      ? {
          symbol: `${symbol}-0`,
          tokenType: "NFT",
          status: 0,
          tokenPrice: { symbol: "ELF", amount: "2" }
        }
      : {
          symbol,
          tokenType: "FT",
          status: 0,
          tokenPrice: { symbol: "ELF", amount: priceAmount },
          expiresAt: "2030-01-01T00:00:00.000Z"
        });
    const eforestAdapter = new EforestAdapter({
      apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl!,
      sdk: {
        async getCollection() { throw new Error("inert collection source"); },
        async getItem() { throw new Error("inert item source"); },
        async getMarketDetail() { throw new Error("inert market source"); },
        async getPriceQuote() { throw new Error("inert price source"); },
        getTokenSeedQuote: quoteReads
      },
      tokenLifecycle,
      nftSeedQuoteEnabled: true,
      now: () => quoteNow
    });
    const quote = await eforestAdapter.getTokenSeedQuote({ symbol: "NYXGOV" });
    await expect(eforestAdapter.getNftCollectionSeedQuote({ symbol: "NYXART-0" }))
      .resolves.toMatchObject({ priceRaw: "200000000", providerTokenType: "NFT" });
    const plan = productionFixturePlan({ AELF: quote.contractSetHash });
    const authorization = {
      authorizationId: "fixture-ft-budget",
      ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
      walletId: plan.wallets.seller.walletId,
      status: "APPROVED",
      quoteId: quote.quoteId,
      contractSetHash: quote.contractSetHash,
      paymentAmount: "2",
      approvedCap: "4.75",
      projectedExposure: "2.02",
      expectedFee: "0.01",
      reserve: "0.01",
      expectedPrerequisiteCount: 1,
      expiresAt: "2030-01-01T00:00:00.000Z"
    } as const;
    await writeFile(authorizationPath, `${JSON.stringify({
      schemaVersion: 1,
      authorizations: [authorization]
    })}\n`, { mode: 0o600 });
    await writeFixtureFeeFacts(root, plan, now.toISOString(), {
      "FT-SEED-PAYMENT-APPROVE": "2000000",
      "FT-SEED-PURCHASE": "2000000"
    });
    const seedBundle = await bootstrapRepositoryBundle({ sqlite: { filename: databasePath } });
    await seedFixtureWallets(seedBundle, plan);
    await seedBundle.close();
    const balanceReads = vi.fn(async (input: {
      chainId: "AELF" | "tDVV";
      address: string;
      symbol: string;
    }) => ({ ...input, rawAmount: "1000000000", decimals: 8 }));
    const quoteRuntime = structuredClone(runtimeConfig);
    quoteRuntime.fixtureOperations = {
      ...quoteRuntime.fixtureOperations,
      nftSeedQuoteEnabled: true
    };
    const quoteApp = await buildApp({
      runtimeConfig: quoteRuntime,
      eforestAdapter,
      fixtureNow: () => preflightNow
    });
    try {
      const quoteResponse = await injectFixtureReaderRoute(
        quoteApp,
        productionFixtureReaderHeaders(quoteRuntime, plan, environment),
        "GET",
        "/nfts/collections/seed-quotes/NYXART-0?chainId=AELF"
      );
      expect(quoteResponse.statusCode, JSON.stringify(quoteResponse.body)).toBe(200);
    } finally {
      await quoteApp.close();
    }
    const composition = createProductionFixtureClosureComposition(environment, {
      openRepositoryBundle: async () => await bootstrapRepositoryBundle({ sqlite: { filename: databasePath } }),
      appOptions: {
        eforestAdapter,
        balanceProvider: { getBalance: balanceReads },
        tokenBudgetAuthorizer: {
          async getAuthorization(input: {
            ownerNyxUserId: string;
            walletId: string;
            authorizationId: string;
          }) {
            return input.authorizationId === authorization.authorizationId ? authorization : undefined;
          }
        },
        aelfNodeAdapter: {
          async getTransactionResult() { throw new Error("transaction source is inert during preflight"); },
          async checkReadiness() {
            return {
              mode: "strict" as const,
              chains: {
                AELF: { configured: true, status: "ready" as const },
                tDVV: { configured: true, status: "ready" as const }
              },
              runtime: { status: "ready" as const, mode: "injected" as const }
            };
          }
        }
      },
      now: () => preflightNow,
      tokenBudgetAuthorizationId: authorization.authorizationId
    });

    quoteNow = new Date("2026-08-17T00:00:01.000Z");
    preflightNow = quoteNow;
    const report = await composition.preflight!({
      plan,
      repository: memoryLedgerRepository()
    });

    expect(report).toMatchObject({
      status: "READY_FOR_OPERATOR_REVIEW",
      checkedStepCount: plan.steps.length,
      forecastStepCount: plan.steps.length,
      blockerCodes: [],
      sideEffectCounters: { prepare: 0, sign: 0, send: 0, broadcast: 0 }
    });
    expect(quoteReads).toHaveBeenCalled();
    expect(balanceReads).toHaveBeenCalled();

    priceAmount = "2.1";
    const driftedQuote = await eforestAdapter.getTokenSeedQuote({ symbol: "NYXGOV" });
    expect(driftedQuote.quoteId).not.toBe(quote.quoteId);
    await expect(composition.preflight!({
      plan,
      repository: memoryLedgerRepository()
    })).resolves.toMatchObject({
      status: "BLOCKED",
      blockerCodes: expect.arrayContaining(["ENDPOINT"]),
      sideEffectCounters: { prepare: 0, sign: 0, send: 0, broadcast: 0 }
    });
  });

  it("closes the production confirmed-observer catalog over all 18 reviewed steps", () => {
    const plan = productionFixturePlan();
    expect(Object.keys(PRODUCTION_FIXTURE_CONFIRMED_OBSERVER_STRATEGIES))
      .toEqual(plan.steps.map(({ stepId }) => stepId));
    expect(Object.entries(PRODUCTION_FIXTURE_CONFIRMED_OBSERVER_STRATEGIES)
      .filter(([, observerStrategy]) => observerStrategy.stateKind === "ALLOWANCE")
      .map(([stepId]) => stepId))
      .toEqual([
        "FT-SEED-PAYMENT-APPROVE",
        "FT-SEED-APPROVE",
        "NFT-SEED-PAYMENT-APPROVE",
        "NFT-COLLECTION-APPROVE",
        "NFT-LIST-APPROVE",
        "NFT-BUY-APPROVE"
      ]);
  });

  it("preserves production AElf protobuf logs through the transaction route and shipped reader", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-aelf-logs-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
    const plan = productionFixturePlan();
    const step = plan.steps.find(({ stepId }) => stepId === "FT-SEED-PAYMENT-APPROVE")!;
    const gatewayToken = "fixture-production-aelf-log-token";
    const transactionId = "7".repeat(64);
    const logs = [
      productionAelfLog("Approved", [
        protoStringField(3, "ELF"),
        protoVarintField(4, 200000000n)
      ]),
      productionAelfLog("TransactionFeeCharged", [
        protoStringField(1, "ELF"),
        protoVarintField(2, 317500n)
      ]),
      productionAelfLog("TransactionFeeCharged", [
        protoStringField(1, "ELF"),
        protoVarintField(2, 2500n)
      ])
    ];
    const fetchFn = vi.fn(async () => Response.json({
      TransactionId: transactionId,
      Status: "MINED",
      Transaction: {
        From: plan.wallets.seller.address,
        To: `ELF_${"C".repeat(48)}_AELF`,
        MethodName: "Approve",
        Params: ""
      },
      Logs: logs
    }));
    const aelfNodeAdapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example.invalid",
      tdvvRpcUrl: "https://tdvv-node.example.invalid",
      fetchFn
    });
    const app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8788,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      aelfNodeAdapter
    });
    const injectGateway = vi.fn(async (
      method: "GET" | "POST",
      url: string,
      payload?: Readonly<Record<string, unknown>>
    ) => {
      if (method === "GET" && url.startsWith("/balances?")) {
        return { statusCode: 200, body: { rawAmount: "900000000" } };
      }
      if (method === "POST" && url === "/contracts/view" && payload?.methodName === "GetAllowance") {
        return { statusCode: 200, body: { result: { allowance: "200000000" } } };
      }
      throw new Error(`Unexpected observer route ${method} ${url}`);
    });
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway
    }).confirmedPublicReadbackReader;
    try {
      const transactionResponse = await app.inject({
        method: "GET",
        url: `/transactions/${transactionId}?chainId=AELF`,
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          "x-nyxid-user-id": "fixture-owner",
          "x-nyxid-agent-id": "fixture-agent"
        }
      });
      expect(transactionResponse.statusCode).toBe(200);
      const transaction = transactionResponse.json() as Record<string, unknown>;
      expect(transaction.rawDetails).toMatchObject({ Logs: logs });
      await expect(reader.read({
        transaction: {
          chainId: step.chainId,
          transactionId,
          details: transaction.rawDetails as Record<string, unknown>
        },
        coordinates: {
          stepId: step.stepId,
          walletAddress: plan.wallets[step.walletRole].address
        },
        checkedAt: "2026-08-17T00:00:00.000Z",
        signal: new AbortController().signal
      })).resolves.toMatchObject({
        symbol: "ELF",
        confirmedExposure: {
          valueRaw: "0",
          newAllowanceRaw: "200000000",
          feeReserveRaw: "320000"
        }
      });
      expect(fetchFn).toHaveBeenCalledOnce();
    } finally {
      await app.close();
      aelfNodeAdapter.dispose();
    }
  });

  it("decodes DAOCreated field 3 as a nested aelf.Hash identity", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-dao-created-log-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
    const plan = productionFixturePlan();
    const step = plan.steps.find(({ stepId }) => stepId === "DAO-CREATE")!;
    const daoId = "2".repeat(64);
    const state = validProductionPostconditionState(plan, step.stepId);
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway: async (method, url, payload) =>
        productionPostconditionResponse(method, url, payload, state)
    }).confirmedPublicReadbackReader;

    await expect(reader.read({
      transaction: {
        chainId: step.chainId,
        transactionId: "7".repeat(64),
        details: {
          Logs: [
            {
              Name: "DAOCreated",
              Indexed: [protoBytesField(
                3,
                protoBytesField(1, Buffer.from(daoId, "hex"))
              ).toString("base64")]
            },
            productionAelfLog("TransactionFeeCharged", [
              protoStringField(1, "ELF"),
              protoVarintField(2, 1n)
            ])
          ]
        }
      },
      coordinates: {
        stepId: step.stepId,
        walletAddress: plan.wallets[step.walletRole].address
      },
      checkedAt: "2026-08-17T00:00:00.000Z",
      signal: new AbortController().signal
    })).resolves.toMatchObject({ publicId: daoId });
  });

  it.each([
    [
      "FT-SEED-PURCHASE",
      "SeedCreated",
      [protoStringField(1, "NYXGOV")],
      { symbol: "NYXGOV" }
    ],
    [
      "FT-CREATE",
      "TokenCreated",
      [protoStringField(1, "NYXGOV"), protoVarintField(3, 100000000000000000n)],
      { symbol: "NYXGOV" }
    ],
    [
      "FT-CREATE",
      "ManagerTokenCreated",
      [protoStringField(1, "NYXGOV"), protoVarintField(2, 100000000000n)],
      { symbol: "NYXGOV" }
    ],
    [
      "FT-ISSUE",
      "Issued",
      [protoStringField(1, "NYXGOV"), protoVarintField(2, 100000000000n)],
      { symbol: "NYXGOV", amountRaw: "100000000000" }
    ],
    [
      "DAO-PROPOSAL",
      "ProposalCreated",
      [protoBytesField(2, protoBytesField(1, Buffer.from("3".repeat(64), "hex")))],
      { publicId: "3".repeat(64) }
    ],
    [
      "DAO-VOTE",
      "Voted",
      [
        protoBytesField(1, protoBytesField(1, Buffer.from("3".repeat(64), "hex"))),
        protoVarintField(3, 100000000n)
      ],
      { publicId: "3".repeat(64), amountRaw: "100000000" }
    ]
  ] as const)(
    "decodes authoritative %s %s protobuf fields",
    (stepId, eventName, fields, expected) => {
      expect(projectFixtureObservationFields({
        stepId,
        publicReadback: {},
        transactionDetails: { Logs: [productionAelfNonIndexedLog(eventName, fields)] }
      })).toEqual(expected);
    }
  );

  it.each([
    ["FT-SEED-PAYMENT-APPROVE", "AllowanceChanged"],
    ["FT-ISSUE", "TokenIssued"],
    ["DAO-CREATE", "OrganizationCreated"],
    ["DAO-VOTE", "VoteRecorded"],
    ["NFT-ITEM-CREATE", "NFTCreated"],
    ["NFT-RETURN", "NFTTransferred"]
  ] as const)(
    "rejects unproven production protobuf alias %s %s while retaining flattened compatibility",
    (stepId, eventName) => {
      expect(() => projectFixtureObservationFields({
        stepId,
        publicReadback: {},
        transactionDetails: {
          Logs: [productionAelfNonIndexedLog(eventName, [protoStringField(1, "ELF")])]
        }
      })).toThrow(/protobuf schema is not authoritative/iu);
      expect(() => projectFixtureObservationFields({
        stepId,
        publicReadback: {},
        transactionDetails: { logs: [{ name: eventName, symbol: "ELF", feeRaw: "1" }] }
      })).not.toThrow();
    }
  );

  it.each([
    [
      "DAO-CREATE",
      productionAelfNonIndexedLog("DAOCreated", [
        protoBytesField(3, protoBytesField(1, Buffer.from("2".repeat(64), "utf8")))
      ])
    ],
    [
      "NFT-LIST",
      productionAelfNonIndexedLog("FixedPriceNFTListed", [
        protoStringField(1, "NYXART-1"),
        protoBytesField(3, protoBytesField(1, Buffer.from("1".repeat(64), "utf8"))),
        protoVarintField(4, 1n),
        protoBytesField(5, Buffer.concat([
          protoStringField(1, "ELF"),
          protoVarintField(2, 100000n)
        ])),
        protoBytesField(6, protoVarintField(3, 1n))
      ])
    ]
  ] as const)("rejects non-canonical 64-byte nested identity for %s", (stepId, event) => {
    expect(() => projectFixtureObservationFields({
      stepId,
      publicReadback: {},
      transactionDetails: { Logs: [event] }
    })).toThrow(/identity|address|32|nested/iu);
  });

  it("binds Voted field 1 and field 3 to the public vote record", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-voted-log-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
    const plan = productionFixturePlan();
    const step = plan.steps.find(({ stepId }) => stepId === "DAO-VOTE")!;
    const votingItemId = "3".repeat(64);
    const state = validProductionPostconditionState(plan, step.stepId);
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway: async (method, url, payload) =>
        productionPostconditionResponse(method, url, payload, state)
    }).confirmedPublicReadbackReader;
    const context = (amount: bigint) => ({
      transaction: {
        chainId: step.chainId,
        transactionId: "7".repeat(64),
        details: {
          Logs: [
            productionAelfNonIndexedLog("Voted", [
              protoBytesField(1, protoBytesField(1, Buffer.from(votingItemId, "hex"))),
              protoVarintField(3, amount)
            ]),
            productionAelfLog("TransactionFeeCharged", [
              protoStringField(1, "ELF"),
              protoVarintField(2, 1n)
            ])
          ]
        }
      },
      coordinates: {
        stepId: step.stepId,
        walletAddress: plan.wallets[step.walletRole].address
      },
      checkedAt: "2026-08-17T00:00:00.000Z",
      signal: new AbortController().signal
    } as const);

    await expect(reader.read(context(100000000n))).resolves.toMatchObject({
      publicId: votingItemId,
      amountRaw: "100000000"
    });
    await expect(reader.read(context(99999999n))).rejects.toThrow(/vote amount|postcondition|drift/iu);
  });

  it.each([
    [
      "NFT-COLLECTION-CREATE",
      "ManagerTokenCreated",
      [protoStringField(1, "NYXART-0"), protoVarintField(2, 1n)],
      { symbol: "NYXART-0", amountRaw: "1" }
    ],
    [
      "NFT-ITEM-CREATE",
      "TokenCreated",
      [protoStringField(1, "NYXART-1"), protoVarintField(3, 1n)],
      { symbol: "NYXART-1", quantity: "1" }
    ]
  ] as const)(
    "decodes authoritative NFT create event %s %s",
    (stepId, eventName, fields, expected) => {
      expect(projectFixtureObservationFields({
        stepId,
        publicReadback: {},
        transactionDetails: { Logs: [productionAelfNonIndexedLog(eventName, fields)] }
      })).toEqual(expected);
    }
  );

  it("binds FixedPriceNFTListed to the unique symbol-owner public listing composite", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-nft-list-log-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
    const plan = productionFixturePlan({}, validProductionWalletAddresses());
    const step = plan.steps.find(({ stepId }) => stepId === "NFT-LIST")!;
    const market = {
      symbol: "NYXART-1",
      owner: plan.wallets.seller.address,
      quantity: "1",
      listType: "FIXED_PRICE",
      price: { symbol: "ELF", amount: "100000" },
      duration: { durationHours: "1", durationMinutes: "0" }
    };
    const injectGateway = vi.fn(async (
      method: "GET" | "POST",
      url: string,
      payload?: Readonly<Record<string, unknown>>
    ) => {
      if (method === "GET" && url.startsWith("/balances?")) {
        return { statusCode: 200, body: { rawAmount: "1" } };
      }
      if (
        method === "POST" && url === "/contracts/view" &&
        payload?.methodName === "GetListedNFTInfoList"
      ) {
        return { statusCode: 200, body: { result: { value: [market] } } };
      }
      throw new Error(`Unexpected listing observer route ${method} ${url}`);
    });
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway
    }).confirmedPublicReadbackReader;
    const context = (owner: string, priceRaw = 100000n) => ({
      transaction: {
        chainId: step.chainId,
        transactionId: "7".repeat(64),
        details: {
          Logs: [
            productionAelfNonIndexedLog("FixedPriceNFTListed", [
              protoStringField(1, "NYXART-1"),
              protoAddressField(3, owner),
              protoVarintField(4, 1n),
              protoBytesField(5, Buffer.concat([
                protoStringField(1, "ELF"),
                protoVarintField(2, priceRaw)
              ])),
              protoBytesField(6, Buffer.concat([
                protoVarintField(3, 1n),
                protoVarintField(4, 0n)
              ]))
            ]),
            productionAelfLog("TransactionFeeCharged", [
              protoStringField(1, "ELF"),
              protoVarintField(2, 1n)
            ])
          ]
        }
      },
      coordinates: {
        stepId: step.stepId,
        walletAddress: plan.wallets[step.walletRole].address
      },
      checkedAt: "2026-08-17T00:00:00.000Z",
      signal: new AbortController().signal
    } as const);

    const observation = await reader.read(context(plan.wallets.seller.address));
    expect(observation).toMatchObject({ symbol: "NYXART-1", quantity: "1" });
    expect(observation).not.toHaveProperty("publicId");
    expect(injectGateway).toHaveBeenCalledWith(
      "POST",
      "/contracts/view",
      expect.objectContaining({
        methodName: "GetListedNFTInfoList",
        params: { symbol: "NYXART-1", owner: plan.wallets.seller.address }
      }),
      expect.any(AbortSignal)
    );

    await expect(reader.read(context(plan.wallets.buyer.address)))
      .rejects.toThrow(/listing owner|postcondition|drift|composite/iu);
    await expect(reader.read(context(plan.wallets.seller.address, 100001n)))
      .rejects.toThrow(/listing price|postcondition|drift/iu);
  });

  it("requires Sold plus public buyer ownership for NFT-BUY and rejects plain Transferred", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-nft-sold-log-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
    const plan = productionFixturePlan({}, validProductionWalletAddresses());
    const step = plan.steps.find(({ stepId }) => stepId === "NFT-BUY")!;
    const state = validProductionPostconditionState(plan, step.stepId);
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway: async (method, url, payload) =>
        productionPostconditionResponse(method, url, payload, state)
    }).confirmedPublicReadbackReader;
    const context = (event: Record<string, unknown>) => ({
      transaction: {
        chainId: step.chainId,
        transactionId: "7".repeat(64),
        details: {
          Logs: [
            event,
            productionAelfLog("TransactionFeeCharged", [
              protoStringField(1, "ELF"),
              protoVarintField(2, 1n)
            ])
          ]
        }
      },
      coordinates: {
        stepId: step.stepId,
        walletAddress: plan.wallets[step.walletRole].address
      },
      checkedAt: "2026-08-17T00:00:00.000Z",
      signal: new AbortController().signal
    } as const);
    const sold = (to: string) => productionAelfNonIndexedLog("Sold", [
      protoAddressField(1, plan.wallets.seller.address),
      protoAddressField(2, to),
      protoStringField(3, "NYXART-1"),
      protoVarintField(5, 1n),
      protoStringField(6, "ELF"),
      protoVarintField(7, 100000n)
    ]);

    await expect(reader.read(context(sold(plan.wallets.buyer.address)))).resolves.toMatchObject({
      symbol: "NYXART-1",
      quantity: "1"
    });
    await expect(reader.read(context(sold(plan.wallets.seller.address))))
      .rejects.toThrow(/buyer|recipient|postcondition|drift/iu);
    await expect(reader.read(context(productionAelfLog("Transferred", [
      protoStringField(3, "NYXART-1"),
      protoVarintField(4, 1n)
    ])))).rejects.toThrow(/protobuf schema is not authoritative/iu);
  });

  it("decodes return Transferred without inventing a listing identity and requires seller ownership", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-nft-return-transfer-log-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
    const plan = productionFixturePlan({}, validProductionWalletAddresses());
    const step = plan.steps.find(({ stepId }) => stepId === "NFT-RETURN")!;
    const state = validProductionPostconditionState(plan, step.stepId);
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["confirmedPublicReadback"],
      injectGateway: async (method, url, payload) =>
        productionPostconditionResponse(method, url, payload, state)
    }).confirmedPublicReadbackReader;
    const context = {
      transaction: {
        chainId: step.chainId,
        transactionId: "7".repeat(64),
        details: {
          Logs: [
            productionAelfLog("Transferred", [
              protoAddressField(1, plan.wallets.buyer.address),
              protoAddressField(2, plan.wallets.seller.address),
              protoStringField(3, "NYXART-1"),
              protoVarintField(4, 1n)
            ]),
            productionAelfLog("TransactionFeeCharged", [
              protoStringField(1, "ELF"),
              protoVarintField(2, 1n)
            ])
          ]
        }
      },
      coordinates: {
        stepId: step.stepId,
        walletAddress: plan.wallets[step.walletRole].address
      },
      checkedAt: "2026-08-17T00:00:00.000Z",
      signal: new AbortController().signal
    } as const;

    const observation = await reader.read(context);
    expect(observation).toMatchObject({ symbol: "NYXART-1", quantity: "1" });
    expect(observation).not.toHaveProperty("publicId");

    state.item.owner = plan.wallets.buyer.address;
    await expect(reader.read(context)).rejects.toThrow(/NFT owner postcondition drifted/iu);
  });

  it("reads every successor at the prepare frontier after its durable predecessor is confirmed", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-production-successor-readiness-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig({
      ...fixtureObserverEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: join(root, "token-budget.json")
    });
    const plan = productionFixturePlan();
    await writeFixtureFeeFacts(root, plan, "2026-08-17T00:00:00.000Z");
    await writeFile(join(root, "token-budget.json"), `${JSON.stringify({
      schemaVersion: 1,
      authorizations: [{
        authorizationId: "fixture-ft-budget",
        ownerNyxUserId: plan.wallets.seller.ownerNyxUserId,
        walletId: plan.wallets.seller.walletId,
        status: "APPROVED",
        quoteId: "1".repeat(64),
        contractSetHash: plan.contractSetHashes.AELF,
        paymentAmount: "2",
        approvedCap: "4.75",
        projectedExposure: "2.00000102",
        expectedFee: "0.00000051",
        reserve: "0.00000051",
        expectedPrerequisiteCount: 1,
        expiresAt: plan.steps[1]!.expiresAt
      }]
    })}\n`, { mode: 0o600 });
    const results = await Promise.allSettled(plan.steps.slice(1).map(async (step, index) => {
      const predecessorStep = plan.steps[index]!;
      const injectGateway = vi.fn(async (
        method: "GET" | "POST",
        url: string,
        payload?: Readonly<Record<string, unknown>>
      ) => {
        const response = await productionSuccessorReadinessResponse(
          method,
          url,
          payload,
          predecessorStep.stepId
        );
        if (index === 0 && method === "GET" && url.startsWith("/balances?")) {
          const body = { ...response.body };
          delete body.address;
          return { ...response, body };
        }
        if (index === 1 && method === "GET" && url.startsWith("/balances?")) {
          return { ...response, body: { ...response.body, address: `X${String(response.body.address)}X` } };
        }
        return response;
      });
      const reader = createProductionFixtureReaders({
        plan,
        runtimeConfig,
        tokenBudgetAuthorizationId: "fixture-ft-budget",
        requiredCapabilities: ["readiness"],
        injectGateway
      }).readinessReader;
      const predecessorProjection = [{
        stepId: predecessorStep.stepId,
        effectDigest: `${(index % 8) + 1}`.repeat(64),
        stateDigest: `${((index + 1) % 8) + 1}`.repeat(64)
      }];
      return await reader.read({
        plan,
        step,
        checkedAt: "2026-08-17T00:00:00.000Z",
        phase: "PREPARE_FRONTIER",
        predecessorProjection,
        predecessorPublicFacts: [{
          ...confirmedPredecessorPublicFacts(predecessorStep.stepId, plan),
          effectDigest: predecessorProjection[0]!.effectDigest,
          observedStateDigest: predecessorProjection[0]!.stateDigest
        }],
        timeoutMs: 15_000,
        signal: new AbortController().signal
      } as never);
    }));

    expect(results.map((result) => result.status)).toEqual(Array(17).fill("fulfilled"));
    expect(results.flatMap((result) => result.status === "fulfilled" ? [result.value.stepId] : []))
      .toEqual(plan.steps.slice(1).map(({ stepId }) => stepId));
    expect(results.slice(0, 2).map((result) =>
      result.status === "fulfilled" && result.value.identityMatches
    )).toEqual([false, false]);
    expect(results.slice(2).map((result) =>
      result.status === "fulfilled" && result.value.identityMatches
    )).toEqual(Array(15).fill(true));
  });

  it.each([
    ["valid atomic price", (state: ProductionRouteNftListingState) => state, {
      status: "READY",
      prepareFacts: { kind: "NFT-BUY", listingId: "provider-listing-18", maxPayment: "0.001" }
    }],
    ["missing atomic price", (state: ProductionRouteNftListingState) => {
      delete state.providerListing.price;
    }, { status: "BLOCKED", blockerCode: "ENDPOINT" }],
    ["malformed atomic price", (state: ProductionRouteNftListingState) => {
      state.providerListing.price = "0.001";
    }, { status: "BLOCKED", blockerCode: "ENDPOINT" }],
    ["mismatched atomic price", (state: ProductionRouteNftListingState) => {
      state.providerListing.price = "100001";
    }, { status: "BLOCKED", blockerCode: "LISTING_DRIFT" }],
    ["missing NFT token decimals", (state: ProductionRouteNftListingState) => {
      delete state.tokenDecimals.item;
    }, { status: "BLOCKED", blockerCode: "ENDPOINT" }],
    ["mismatched payment token decimals", (state: ProductionRouteNftListingState) => {
      state.tokenDecimals.payment = 7;
    }, { status: "BLOCKED", blockerCode: "LISTING_DRIFT" }],
    ["missing chain listing", (state: ProductionRouteNftListingState) => {
      state.chainListings = [];
    }, { status: "BLOCKED", blockerCode: "LISTING_DRIFT" }],
    ["inactive chain listing", (state: ProductionRouteNftListingState) => {
      state.chainListings[0]!.duration = nftListingDuration("2026-08-16T00:00:00.000Z");
    }, { status: "BLOCKED", blockerCode: "ACTIVE_WINDOW_DRIFT" }]
  ] as const)(
    "%s through the shipped eForest market route and production reader",
    async (_caseName, mutate, expected) => {
    const root = await mkdtemp(join(tmpdir(), "fixture-nft-buy-production-route-"));
    temporaryRoots.push(root);
    const runtimeConfig = loadRuntimeConfig({
      ...fixtureObserverEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: join(root, "token-budget.json")
    });
    const plan = productionFixturePlan();
    await writeFixtureFeeFacts(root, plan, "2026-08-17T00:00:00.000Z");
    const step = plan.steps.find(({ stepId }) => stepId === "NFT-BUY")!;
    const predecessor = plan.steps.find(({ stepId }) => stepId === "NFT-BUY-APPROVE")!;
    const listingStart = "2026-08-17T00:00:00.000Z";
    const state: ProductionRouteNftListingState = {
      providerListing: {
        id: "provider-listing-18",
        chainId: "tDVV",
        symbol: "NYXART-1",
        owner: plan.wallets.seller.address,
        quantity: "1",
        purchaseToken: { symbol: "ELF" },
        price: "100000",
        publicTime: listingStart,
        expiresAt: "2026-08-17T01:00:00.000Z"
      },
      chainListings: [{
        symbol: "NYXART-1",
        owner: plan.wallets.seller.address,
        quantity: "1",
        listType: "FIXED_PRICE",
        price: { symbol: "ELF", amount: "100000" },
        duration: nftListingDuration(listingStart)
      }],
      tokenDecimals: { item: 0, payment: 8 }
    };
    mutate(state);
    const fetchFn = vi.fn(async () => Response.json({
      data: {
        totalCount: 1,
        items: [state.providerListing]
      }
    }));
    const eforestReadSdk = new EforestRuntimeSdk({
      chainReader: {} as DomainChainReadAdapter,
      fetchFn
    });
    const app = await buildApp({ runtimeConfig, eforestReadSdk });
    const headers = productionFixtureReaderHeaders(runtimeConfig, plan, {});
    const injectGateway = vi.fn(async (
      method: "GET" | "POST",
      url: string,
      payload?: Readonly<Record<string, unknown>>,
      signal?: AbortSignal
    ) => {
      if (method === "GET" && url === "/nfts/items/NYXART-1/market?chainId=tDVV") {
        return await injectFixtureReaderRoute(app, headers, method, url, payload, signal);
      }
      if (method === "POST" && url === "/contracts/view" && payload?.methodName === "GetTokenInfo") {
        const params = payload.params as Readonly<Record<string, unknown>>;
        const symbol = String(params.symbol);
        return {
          statusCode: 200,
          body: {
            result: {
              symbol,
              decimals: symbol === "NYXART-1" ? state.tokenDecimals.item : state.tokenDecimals.payment
            }
          }
        };
      }
      if (
        method === "POST" && url === "/contracts/view" &&
        payload?.methodName === "GetListedNFTInfoList"
      ) {
        return { statusCode: 200, body: { result: { value: state.chainListings } } };
      }
      return await productionSuccessorReadinessResponse(method, url, payload, predecessor.stepId);
    });
    const reader = createProductionFixtureReaders({
      plan,
      runtimeConfig,
      tokenBudgetAuthorizationId: "fixture-ft-budget",
      requiredCapabilities: ["readiness"],
      injectGateway
    }).readinessReader;
    const predecessorProjection = [{
      stepId: predecessor.stepId,
      effectDigest: "7".repeat(64),
      stateDigest: "8".repeat(64)
    }];

    try {
      await expect(new FixtureReadinessService(reader).evaluate({
        plan,
        step,
        checkedAt: "2026-08-17T00:30:00.000Z",
        phase: "PREPARE_FRONTIER",
        predecessorProjection,
        predecessorPublicFacts: [{
          ...confirmedPredecessorPublicFacts(predecessor.stepId, plan),
          effectDigest: predecessorProjection[0]!.effectDigest,
          observedStateDigest: predecessorProjection[0]!.stateDigest
        }]
      })).resolves.toMatchObject(expected);
      expect(fetchFn).toHaveBeenCalledOnce();
      expect(injectGateway).toHaveBeenCalledWith(
        "GET",
        "/nfts/items/NYXART-1/market?chainId=tDVV",
        undefined,
        expect.any(AbortSignal)
      );
    } finally {
      await app.close();
    }
  });

  it.each([
    ["missing", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => { state.chainListings = []; }],
    ["seller", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.chainListings[0]!.owner = `o${"C".repeat(49)}`;
    }],
    ["price", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.chainListings[0]!.price = { symbol: "ELF", amount: "100001" };
    }],
    ["quantity", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.chainListings[0]!.quantity = "2";
    }],
    ["expiry window", "ACTIVE_WINDOW_DRIFT", (state: NftBuyListingReadinessState) => {
      state.chainListings[0]!.duration = nftListingDuration("2026-08-16T00:00:00.000Z");
    }],
    ["provider missing ID", "ENDPOINT", (state: NftBuyListingReadinessState) => {
      delete state.providerMarket.listingId;
    }],
    ["provider seller", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.providerMarket.seller = `o${"C".repeat(49)}`;
    }],
    ["provider price", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.providerMarket.priceRaw = "100001";
    }],
    ["missing atomic provider price", "ENDPOINT", (state: NftBuyListingReadinessState) => {
      delete state.providerMarket.priceRaw;
    }],
    ["NFT token decimals", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.tokenDecimals.item = 1;
    }],
    ["payment token decimals", "LISTING_DRIFT", (state: NftBuyListingReadinessState) => {
      state.tokenDecimals.payment = 7;
    }],
    ["missing NFT token decimals", "ENDPOINT", (state: NftBuyListingReadinessState) => {
      delete state.tokenDecimals.item;
    }],
    ["protobuf timestamp overflow", "ENDPOINT", (state: NftBuyListingReadinessState) => {
      state.chainListings[0]!.duration.startTime = {
        seconds: "8640000000000",
        nanos: 999_999_999
      };
    }]
  ] as const)(
    "NFT-BUY listing %s drift blocks the production prepare frontier",
    async (_drift, blockerCode, mutate) => {
      const root = await mkdtemp(join(tmpdir(), "fixture-nft-buy-listing-readiness-"));
      temporaryRoots.push(root);
      const runtimeConfig = loadRuntimeConfig({
        ...fixtureObserverEnvironment(root),
        TOKEN_BUDGET_AUTHORIZATION_FILE: join(root, "token-budget.json")
      });
      const plan = productionFixturePlan();
      await writeFixtureFeeFacts(root, plan, "2026-08-17T00:00:00.000Z");
      const step = plan.steps.find(({ stepId }) => stepId === "NFT-BUY")!;
      const predecessor = plan.steps.find(({ stepId }) => stepId === "NFT-BUY-APPROVE")!;
      const listingStart = "2026-08-17T00:00:00.000Z";
      const state: NftBuyListingReadinessState = {
        chainListings: [{
          symbol: "NYXART-1",
          owner: plan.wallets.seller.address,
          quantity: "1",
          listType: "FIXED_PRICE",
          price: { symbol: "ELF", amount: "100000" },
          duration: nftListingDuration(listingStart)
        }],
        providerMarket: {
          chainId: "tDVV",
          symbol: "NYXART-1",
          listingId: "provider-listing-18",
          seller: plan.wallets.seller.address,
          quantity: "1",
          paymentSymbol: "ELF",
          priceRaw: "100000"
        },
        tokenDecimals: { item: 0, payment: 8 }
      };
      mutate(state);
      const injectGateway = vi.fn(async (
        method: "GET" | "POST",
        url: string,
        payload?: Readonly<Record<string, unknown>>
      ) => {
        if (method === "GET" && url === "/nfts/items/NYXART-1/market?chainId=tDVV") {
          return { statusCode: 200, body: { market: state.providerMarket } };
        }
        if (
          method === "POST" && url === "/contracts/view" &&
          payload?.methodName === "GetListedNFTInfoList"
        ) {
          return { statusCode: 200, body: { result: { value: state.chainListings } } };
        }
        if (method === "POST" && url === "/contracts/view" && payload?.methodName === "GetTokenInfo") {
          const params = payload.params as Readonly<Record<string, unknown>>;
          const symbol = String(params.symbol);
          return {
            statusCode: 200,
            body: {
              result: {
                symbol,
                decimals: symbol === "NYXART-1" ? state.tokenDecimals.item : state.tokenDecimals.payment
              }
            }
          };
        }
        return await productionSuccessorReadinessResponse(method, url, payload, predecessor.stepId);
      });
      const reader = createProductionFixtureReaders({
        plan,
        runtimeConfig,
        tokenBudgetAuthorizationId: "fixture-ft-budget",
        requiredCapabilities: ["readiness"],
        injectGateway
      }).readinessReader;
      const predecessorProjection = [{
        stepId: predecessor.stepId,
        effectDigest: "7".repeat(64),
        stateDigest: "8".repeat(64)
      }];
      const readiness = new FixtureReadinessService(reader);

      if (_drift === "protobuf timestamp overflow") {
        await expect(reader.read({
          plan,
          step,
          checkedAt: "2026-08-17T00:30:00.000Z",
          phase: "PREPARE_FRONTIER",
          predecessorProjection,
          predecessorPublicFacts: [{
            ...confirmedPredecessorPublicFacts(predecessor.stepId, plan),
            effectDigest: predecessorProjection[0]!.effectDigest,
            observedStateDigest: predecessorProjection[0]!.stateDigest
          }],
          timeoutMs: 15_000,
          signal: new AbortController().signal
        })).rejects.toThrow("Fixture production NFT chain listing start is invalid");
      }

      await expect(readiness.evaluate({
        plan,
        step,
        checkedAt: "2026-08-17T00:30:00.000Z",
        phase: "PREPARE_FRONTIER",
        predecessorProjection,
        predecessorPublicFacts: [{
          ...confirmedPredecessorPublicFacts(predecessor.stepId, plan),
          effectDigest: predecessorProjection[0]!.effectDigest,
          observedStateDigest: predecessorProjection[0]!.stateDigest
        }]
      })).resolves.toEqual({ status: "BLOCKED", blockerCode });
      expect(injectGateway).toHaveBeenCalledWith(
        "POST",
        "/contracts/view",
        expect.objectContaining({
          methodName: "GetAllowance",
          params: expect.objectContaining({ owner: plan.wallets.buyer.address, symbol: "ELF" })
        }),
        expect.any(AbortSignal)
      );
      expect(injectGateway).toHaveBeenCalledWith(
        "POST",
        "/contracts/view",
        expect.objectContaining({
          methodName: "GetListedNFTInfoList",
          params: { symbol: "NYXART-1", owner: plan.wallets.seller.address }
        }),
        expect.any(AbortSignal)
      );
    }
  );

  it.each(PRODUCTION_POSTCONDITION_MUTATIONS)(
    "rejects %s when %s drifts while transaction identity stays unchanged",
    async (stepId, mutation) => {
      const root = await mkdtemp(join(tmpdir(), `fixture-postcondition-${stepId.toLowerCase()}-`));
      temporaryRoots.push(root);
      const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
      const plan = productionFixturePlan();
      const step = plan.steps.find((candidate) => candidate.stepId === stepId)!;
      const publicState = validProductionPostconditionState(plan, stepId);
      const injectGateway = vi.fn(async (
        method: "GET" | "POST",
        url: string,
        payload?: Readonly<Record<string, unknown>>
      ) => productionPostconditionResponse(method, url, payload, publicState));
      const reader = createProductionFixtureReaders({
        plan,
        runtimeConfig,
        tokenBudgetAuthorizationId: "fixture-ft-budget",
        requiredCapabilities: ["confirmedPublicReadback"],
        injectGateway
      }).confirmedPublicReadbackReader;
      const context = {
        transaction: {
          chainId: step.chainId,
          transactionId: "7".repeat(64),
          details: { logs: [flattenedProductionEvent(stepId)] }
        },
        coordinates: {
          stepId,
          walletAddress: plan.wallets[step.walletRole].address
        },
        checkedAt: "2026-08-17T00:00:00.000Z",
        signal: new AbortController().signal
      } as const;

      await expect(reader.read(context)).resolves.toMatchObject({ stepId, publicNodeConfirmed: true });
      applyProductionPostconditionMutation(publicState, mutation);
      await expect(reader.read(context)).rejects.toThrow(/postcondition|drift|exact|mismatch/iu);
    }
  );

  it.each([
    ["seedSymbol", "FT-SEED-PURCHASE", "SeedCreated", "symbol", "NYXGOV"],
    ["tokenSymbol", "FT-CREATE", "TokenCreated", "symbol", "NYXGOV"],
    ["daoId", "DAO-CREATE", "DAOCreated", "daoId", "2".repeat(64)],
    ["proposalId", "DAO-PROPOSAL", "ProposalCreated", "proposalId", "3".repeat(64)],
    ["itemSymbol", "NFT-ITEM-CREATE", "ItemCreated", "symbol", "NYXART-1"],
    ["itemSymbol", "NFT-LIST", "Listed", "symbol", "NYXART-1"]
  ] as const)(
    "requires %s identity from both transaction event and independent public state",
    async (_identityKind, stepId, eventName, eventField, canonicalIdentity) => {
      const root = await mkdtemp(join(tmpdir(), `fixture-observer-${stepId.toLowerCase()}-`));
      temporaryRoots.push(root);
      const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
      const plan = productionFixturePlan();
      const step = plan.steps.find((candidate) => candidate.stepId === stepId)!;
      let observedIdentity = canonicalIdentity;
      const injectGateway = vi.fn(async (
        method: "GET" | "POST",
        url: string,
        payload?: Readonly<Record<string, unknown>>
      ) => observerIdentityResponse(method, url, payload, stepId, observedIdentity, plan));
      const reader = createProductionFixtureReaders({
        plan,
        runtimeConfig,
        tokenBudgetAuthorizationId: "fixture-ft-budget",
        requiredCapabilities: ["confirmedPublicReadback"],
        injectGateway
      }).confirmedPublicReadbackReader;
      const event = {
        name: eventName,
        [eventField]: canonicalIdentity,
        amountRaw: "200000000",
        feeRaw: "1"
      };
      if (stepId === "NFT-ITEM-CREATE" || stepId === "NFT-LIST") {
        Object.assign(event, {
          quantity: stepId === "NFT-ITEM-CREATE"
            ? plan.assets.nft.itemSupply
            : plan.assets.nft.tradeQuantity
        });
      }
      const context = {
        transaction: {
          chainId: step.chainId,
          transactionId: "7".repeat(64),
          details: { logs: [event] }
        },
        coordinates: { stepId, walletAddress: plan.wallets[step.walletRole].address },
        checkedAt: "2026-08-17T00:00:00.000Z",
        signal: new AbortController().signal
      } as const;

      await expect(reader.read(context)).resolves.toMatchObject(
        eventField === "symbol" ? { symbol: canonicalIdentity } : { publicId: canonicalIdentity }
      );

      observedIdentity = eventField === "symbol" ? "NYXDRIFT" : "9".repeat(64);
      await expect(reader.read(context)).rejects.toThrow(/event and public state identity drifted|listing composite/iu);

      observedIdentity = canonicalIdentity;
      const driftedEvent = {
        ...event,
        [eventField]: eventField === "symbol" ? "NYXDRIFT" : "8".repeat(64)
      };
      await expect(reader.read({
        ...context,
        transaction: { ...context.transaction, details: { logs: [driftedEvent] } }
      })).rejects.toThrow(/event and public state identity drifted|listing composite/iu);
    }
  );

  it.each([
    ["FT-SEED-PAYMENT-APPROVE", "seller", "ELF", "symbolRegister", "TOKEN"],
    ["FT-SEED-APPROVE", "seller", "NYXGOV", "tokenAdapter", "TOKEN"],
    ["NFT-SEED-PAYMENT-APPROVE", "seller", "ELF", "symbolRegister", "TOKEN"],
    ["NFT-COLLECTION-APPROVE", "seller", "NYXART-0", "collection", "NFT"],
    ["NFT-LIST-APPROVE", "seller", "NYXART-1", "market", "NFT"],
    ["NFT-BUY-APPROVE", "buyer", "ELF", "market", "NFT"]
  ] as const)(
    "binds %s allowance to the reviewed %s owner, spender, symbol, and public state",
    async (stepId, walletRole, symbol, spenderKey, contractFamily) => {
      const root = await mkdtemp(join(tmpdir(), `fixture-allowance-${stepId.toLowerCase()}-`));
      temporaryRoots.push(root);
      const runtimeConfig = loadRuntimeConfig(fixtureObserverEnvironment(root));
      const plan = productionFixturePlan();
      const step = plan.steps.find((candidate) => candidate.stepId === stepId)!;
      const contractViews: Readonly<Record<string, unknown>>[] = [];
      const injectGateway = vi.fn(async (
        method: "GET" | "POST",
        url: string,
        payload?: Readonly<Record<string, unknown>>
      ) => {
        if (method === "GET" && url.startsWith("/balances?")) {
          return { statusCode: 200, body: { rawAmount: "1000000000" } };
        }
        if (method === "POST" && url === "/contracts/view" && payload?.methodName === "GetAllowance") {
          contractViews.push(payload);
          return { statusCode: 200, body: { result: { allowance: "200000000" } } };
        }
        throw new Error(`Unexpected observer route ${method} ${url}`);
      });
      const reader = createProductionFixtureReaders({
        plan,
        runtimeConfig,
        tokenBudgetAuthorizationId: "fixture-ft-budget",
        requiredCapabilities: ["confirmedPublicReadback"],
        injectGateway
      }).confirmedPublicReadbackReader;
      const tokenContracts = runtimeConfig.domainProviders.eforest.token!.chains.AELF.contracts!;
      const nftContracts = runtimeConfig.domainProviders.eforest.chains[step.chainId].contracts!;
      const expectedSpender = spenderKey === "symbolRegister"
        ? tokenContracts.symbolRegister
        : spenderKey === "tokenAdapter"
          ? tokenContracts.tokenAdapter
          : nftContracts[spenderKey];
      const expectedContract = contractFamily === "TOKEN"
        ? runtimeConfig.domainProviders.eforest.token!.chains[step.chainId].contracts!.multiToken
        : nftContracts.multiToken;

      await expect(reader.read({
        transaction: {
          chainId: step.chainId,
          transactionId: "7".repeat(64),
          details: { logs: [{ name: "Approved", symbol, amountRaw: "200000000", feeRaw: "1" }] }
        },
        coordinates: { stepId, walletAddress: plan.wallets[walletRole].address },
        checkedAt: "2026-08-17T00:00:00.000Z",
        signal: new AbortController().signal
      })).resolves.toMatchObject({
        confirmedExposure: { newAllowanceRaw: "200000000" },
        symbol
      });
      expect(contractViews).toEqual([{
        chainId: step.chainId,
        contractAddress: expectedContract,
        methodName: "GetAllowance",
        params: {
          owner: plan.wallets[walletRole].address,
          spender: expectedSpender,
          symbol
        }
      }]);
    }
  );

  it("projects the confirmed proposal identity instead of the parent DAO identity", () => {
    const proposalId = "6".repeat(64);
    expect(projectFixtureObservationFields({
      stepId: "DAO-PROPOSAL",
      publicReadback: { publicId: "2".repeat(64) },
      transactionDetails: { logs: [{ name: "ProposalCreated", proposalId }] }
    }).publicId).toBe(proposalId);
  });

  it("projects the confirmed listing symbol without inventing a listing identity", () => {
    const fields = projectFixtureObservationFields({
      stepId: "NFT-LIST",
      publicReadback: {},
      transactionDetails: { logs: [{ name: "Listed", symbol: "NYXART-1", listingId: "7".repeat(64) }] }
    });
    expect(fields.symbol).toBe("NYXART-1");
    expect(fields).not.toHaveProperty("publicId");
  });

  it("projects the successor NFT item symbol instead of inheriting the parent collection symbol", () => {
    expect(projectFixtureObservationFields({
      stepId: "NFT-ITEM-CREATE",
      publicReadback: { symbol: "NYXART-0" },
      transactionDetails: { logs: [{ name: "ItemCreated", symbol: "NYXART-1" }] }
    }).symbol).toBe("NYXART-1");
  });

  it("derives confirmed identity, state digest, and exposure from transaction events plus public readback", async () => {
    const transactionId = "7".repeat(64);
    const publicState = Object.freeze({
      symbol: "ELF",
      allowanceRaw: "200000000",
      balanceRaw: "880000000",
      feeChargedRaw: "1000000"
    });
    const publicStateRead = vi.fn<FixtureConfirmedPublicStateSource["read"]>(async (input) => {
      expect(input).toMatchObject({
        chainId: "AELF",
        transactionId,
        stepId: "FT-SEED-PAYMENT-APPROVE",
        walletAddress: `2${"A".repeat(49)}`,
        symbol: "ELF"
      });
      return {
        chainId: "AELF",
        transactionId,
        publicNodeConfirmed: true as const,
        publicState
      };
    });
    const reader = createFixtureConfirmedPublicReadbackReader({ read: publicStateRead });
    const context = {
      transaction: {
        chainId: "AELF",
        transactionId,
        details: {
          logs: [{
            name: "Approved",
            symbol: "ELF",
            amountRaw: "200000000",
            feeReserveRaw: "1000000"
          }]
        }
      },
      coordinates: {
        stepId: "FT-SEED-PAYMENT-APPROVE",
        walletAddress: `2${"A".repeat(49)}`
      },
      checkedAt: "2026-08-17T00:00:00.000Z",
      signal: new AbortController().signal
    } as const;

    expect(context).not.toHaveProperty("plan");
    expect(context).not.toHaveProperty("step");
    expect(context).not.toHaveProperty("prepareId");
    await expect(reader.read(context)).resolves.toMatchObject({
      stepId: "FT-SEED-PAYMENT-APPROVE",
      chainId: "AELF",
      transactionId,
      publicNodeConfirmed: true,
      observedStateDigest: fixtureDigest(publicState),
      confirmedExposure: {
        valueRaw: "0",
        newAllowanceRaw: "200000000",
        feeReserveRaw: "1000000"
      },
      symbol: "ELF"
    });
    expect(publicStateRead).toHaveBeenCalledOnce();

    await expect(reader.read({
      ...context,
      transaction: { ...context.transaction, details: { logs: [] } }
    })).rejects.toThrow(/transaction event/iu);
    const unavailableReader = createFixtureConfirmedPublicReadbackReader({
      read: async () => { throw new Error("public state unavailable"); }
    });
    await expect(unavailableReader.read(context)).rejects.toThrow(/public state unavailable/iu);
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
    const readExposureForecast = vi.fn(async (context): Promise<FixtureExposureForecastFacts> => ({
      stepId: context.step.stepId,
      chainId: context.step.chainId,
      observedAt: context.checkedAt,
      expiresAt: context.step.expiresAt,
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    }));
    const composition = createProductionFixtureClosureComposition({
      NODE_ENV: "test",
      HOME: root,
      GATEWAY_BEARER_TOKEN: "fixture-runtime-token",
      GATEWAY_ADMIN_NYX_USER_IDS: "fixture-owner"
    }, {
      openRepositoryBundle: async () => bundle,
      fixtureReadinessReader: { read },
      fixtureExposureForecastReader: { read: readExposureForecast },
      fixtureConfirmedPublicReadbackReader: inertConfirmedPublicReadbackReader()
    });
    const ledger = memoryLedgerRepository();
    const session = await composition.compose!({ plan, repository: ledger });

    try {
      await expect(session.runner.run({ plan, execute: false })).resolves.toMatchObject({
        mode: "PREFLIGHT",
        exitCode: 0
      });
      expect(read).toHaveBeenCalledOnce();
      expect(readExposureForecast).toHaveBeenCalledTimes(plan.steps.length);
      expect(session.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
    } finally {
      await session.close();
    }
  });

  it("keeps one shared repository bundle alive across app rebuilds and closes it once with the session", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-runtime-rebuild-"));
    temporaryRoots.push(root);
    const sourceBundle = await bootstrapRepositoryBundle({
      sqlite: { filename: join(root, "fixture.sqlite") }
    });
    const closeSourceBundle = sourceBundle.close.bind(sourceBundle);
    const close = vi.fn(closeSourceBundle);
    const bundle: RepositoryBundle = { ...sourceBundle, close };
    const plan = productionFixturePlan();
    await seedFixtureWallets(bundle, plan);
    let readinessReadCount = 0;
    const readinessReader = {
      read: vi.fn(async (context): Promise<FixtureReadinessFacts> => ({
        ...productionReadyFacts(context.plan, context.step, context.checkedAt),
        endpointReady: readinessReadCount++ === 0
      }))
    };
    const buildGatewayApp = vi.fn(async (options: Parameters<typeof buildApp>[0]) => await buildApp(options));
    const runtimeConfig = composeFixtureCandidateRuntime(
      loadRuntimeConfig({
        NODE_ENV: "test",
        HOME: root,
        GATEWAY_BEARER_TOKEN: "fixture-rebuild-token",
        GATEWAY_ADMIN_NYX_USER_IDS: "fixture-owner"
      }),
      createDisabledFixtureCandidateConfig()
    ).runtimeConfig;
    const session = await createProductionFixtureRuntimeSession({
      plan,
      baseRuntimeConfig: runtimeConfig,
      repositoryBundle: bundle,
      ledgerRepository: memoryLedgerRepository(),
      readinessReader,
      exposureForecastReader: inertExposureForecastReader(),
      confirmedPublicReadbackReader: inertConfirmedPublicReadbackReader(),
      buildGatewayApp
    });

    await expect(session.runner.run({ plan, execute: true })).resolves.toMatchObject({
      mode: "STOPPED",
      exitCode: 1,
      stopCode: "PREDECESSOR_OR_READINESS_DRIFT"
    });
    expect(buildGatewayApp).toHaveBeenCalledTimes(3);
    expect(buildGatewayApp.mock.calls.map(([options]) => options?.repositoryBundle))
      .toEqual([bundle, bundle, bundle]);
    expect(close).not.toHaveBeenCalled();
    await expect(bundle.walletRepository.getByOwner("fixture-owner", plan.wallets.seller.walletId))
      .resolves.toBeDefined();

    await session.close();
    await session.close();
    expect(close).toHaveBeenCalledOnce();
  });

  it("fails closed when black-box operator readiness disagrees with projected runtime posture", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-runtime-posture-"));
    temporaryRoots.push(root);
    const bundle = await bootstrapRepositoryBundle({
      sqlite: { filename: join(root, "fixture.sqlite") }
    });
    const plan = productionFixturePlan();
    await seedFixtureWallets(bundle, plan);
    const runtimeConfig = composeFixtureCandidateRuntime(
      loadRuntimeConfig({
        NODE_ENV: "test",
        HOME: root,
        GATEWAY_BEARER_TOKEN: "fixture-posture-token",
        GATEWAY_ADMIN_NYX_USER_IDS: "fixture-owner"
      }),
      createDisabledFixtureCandidateConfig()
    ).runtimeConfig;
    const readinessBodies: Array<Record<string, unknown>> = [];
    const session = await createProductionFixtureRuntimeSession({
      plan,
      baseRuntimeConfig: runtimeConfig,
      repositoryBundle: bundle,
      ledgerRepository: memoryLedgerRepository(),
      readinessReader: inertReadinessReader(),
      exposureForecastReader: inertExposureForecastReader(),
      confirmedPublicReadbackReader: inertConfirmedPublicReadbackReader(),
      buildGatewayApp: async (options) => {
        const app = await buildApp(options);
        app.addHook("preSerialization", async (request, _reply, payload) =>
          request.url === "/admin/operator-readiness"
            ? {
                ...(payload as Record<string, unknown>),
                writeMode: { mode: "enabled", status: "ready" }
              }
            : payload
        );
        app.addHook("onSend", async (request, _reply, payload) => {
          if (request.url === "/admin/operator-readiness") {
            readinessBodies.push(JSON.parse(String(payload)) as Record<string, unknown>);
          }
          return payload;
        });
        return app;
      }
    });

    try {
      await expect(session.runner.run({ plan, execute: false })).resolves.toMatchObject({
        mode: "STOPPED",
        exitCode: 1,
        stopCode: "WRITE_SHUTDOWN_FAILED"
      });
      expect(session.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
      expect(readinessBodies).toHaveLength(2);
      for (const body of readinessBodies) {
        expect(body).toMatchObject({
          writeMode: { mode: "enabled", status: "ready" },
          approvalProvider: { provider: "LOCAL" }
        });
      }
    } finally {
      await session.close();
    }
  });

  it("rejects a wrong decision owner before prepare, approval route, send, or broadcast", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-runtime-wrong-owner-"));
    temporaryRoots.push(root);
    const harness = await createCapturedProductionSession(root);
    try {
      await expect(harness.gateway.approveLocal({
        prepareId: "prepare-wrong-owner",
        previewDigest: "f".repeat(64),
        decisionOwner: "different-owner"
      })).resolves.toEqual({
        status: "REJECTED",
        provider: "LOCAL",
        durable: false,
        decisionOwner: "fixture-owner",
        mobileDeliveryCount: 0
      });
      expect(harness.session.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
      expect(harness.postRoutes).toEqual([]);
    } finally {
      await harness.session.close();
    }
  });

  it.each(["transactionId", "chainId"] as const)(
    "rejects confirmed public readback %s drift at the production gateway boundary",
    async (driftField) => {
      const root = await mkdtemp(join(tmpdir(), `fixture-runtime-readback-${driftField}-`));
      temporaryRoots.push(root);
      const transactionId = "7".repeat(64);
      const harness = await createCapturedProductionSession(root, {
        transactionId,
        readbackDrift: driftField
      });
      try {
        await expect(harness.gateway.observeConfirmedEffect({
          prepareId: "prepare-confirmed-readback",
          stepId: "FT-SEED-PAYMENT-APPROVE",
          transactionId
        })).rejects.toThrow(/public readback identity/iu);
        expect(harness.session.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
        expect(harness.postRoutes).toEqual([]);
      } finally {
        await harness.session.close();
      }
    }
  );

  it("executes real prepare, LOCAL approval, send, reconcile, then re-observes confirmed restart without replay", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-runtime-confirmed-restart-"));
    temporaryRoots.push(root);
    const now = new Date("2026-08-17T00:00:00.000Z");
    const database = await bootstrapDatabase({ filename: join(root, "fixture.sqlite") });
    const bundle = createSqliteRepositoryBundle(database, { closeClient: true });
    const gatewayUnitOfWork = createSqliteGatewayUnitOfWork(database, {
      transactionNow: () => now
    });
    const quoteExpiresAt = "2026-08-17T00:05:00.000Z";
    const transactionId = "7".repeat(64);
    const runtimeConfig = composeFixtureCandidateRuntime(
      loadRuntimeConfig(fixtureExecutionEnvironment(root)),
      createDisabledFixtureCandidateConfig()
    ).runtimeConfig;
    const eforestSdk: EforestReadSdk = {
      async getCollection() { throw new Error("inert collection source"); },
      async getItem() { throw new Error("inert item source"); },
      async getMarketDetail() { throw new Error("inert market source"); },
      async getPriceQuote() { throw new Error("inert price source"); },
      async getTokenSeedQuote(_apiBaseUrl, symbol) {
        return {
          symbol,
          tokenType: "FT",
          status: 0,
          tokenPrice: { symbol: "ELF", amount: "2" },
          expiresAt: quoteExpiresAt
        };
      }
    };
    const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
    if (tokenLifecycle === undefined) throw new Error("Fixture Token lifecycle config is unavailable");
    const eforestAdapter = new EforestAdapter({
      apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl!,
      sdk: eforestSdk,
      tokenLifecycle,
      now: () => now
    });
    const quote = await eforestAdapter.getTokenSeedQuote({ symbol: "NYXGOV" });
    const plan = productionFixturePlan({ AELF: quote.contractSetHash });
    await seedFixtureWallets(bundle, plan);
    const ledgerRepository = memoryLedgerRepository();
    const workerMethods: string[] = [];
    const gatewayResponses: Array<{ url: string; statusCode: number; payload: string }> = [];
    const providerWorkerClient = fixtureExecutionWorker(workerMethods, transactionId);
    const readinessReader = {
      read: vi.fn(async (context): Promise<FixtureReadinessFacts> => {
        const facts = productionReadyFacts(context.plan, context.step, context.checkedAt);
        if (context.step.stepId !== "FT-SEED-PAYMENT-APPROVE") {
          return { ...facts, endpointReady: false };
        }
        return {
          ...facts,
          valueRaw: "0",
          newAllowanceRaw: "200000000",
          feeReserveRaw: "1000000",
          prepareFacts: parseFixtureFreshPrepareFacts({
            kind: "FT-SEED-PAYMENT-APPROVE",
            symbol: "NYXGOV",
            quoteId: quote.quoteId,
            maximumPayment: "2.5",
            tokenBudget: {
              authorizationId: "fixture-ft-budget",
              approvedCap: "4.75",
              projectedExposure: "2.02",
              expectedFee: "0.01",
              reserve: "0.01",
              expectedPrerequisiteCount: 1,
              expiresAt: quoteExpiresAt
            }
          }, "FT-SEED-PAYMENT-APPROVE")
        };
      })
    };
    const confirmedPublicState = {
      symbol: "ELF",
      allowanceRaw: "200000000",
      balanceRaw: "800000000",
      feeChargedRaw: "1000000"
    } as const;
    const confirmedStateRead = vi.fn(async (input) => ({
      chainId: input.chainId,
      transactionId: input.transactionId,
      publicNodeConfirmed: true as const,
      publicState: confirmedPublicState
    }));
    const productionConfirmedReader = createFixtureConfirmedPublicReadbackReader({
      read: confirmedStateRead
    });
    const confirmedRead = vi.fn(productionConfirmedReader.read.bind(productionConfirmedReader));
    const appOptions = {
      eforestAdapter,
      providerWorkerClient,
      gatewayUnitOfWork,
      tokenLifecycleNow: () => now,
      transferNow: () => now,
      dispatchServiceOptions: { now: () => now },
      tokenLifecycleChainReader: {
        async getAllowance(input: Parameters<TokenLifecycleChainReader["getAllowance"]>[0]) {
          return { ...input, amount: "0" };
        },
        async getBalance(input: Parameters<TokenLifecycleChainReader["getBalance"]>[0]) {
          return { ...input, amount: "1000000000" };
        },
        async getTokenInfo(input: Parameters<TokenLifecycleChainReader["getTokenInfo"]>[0]) {
          return { ...input, decimals: 8 };
        }
      },
      tokenBudgetAuthorizer: {
        async getAuthorization(input: { ownerNyxUserId: string; walletId: string; authorizationId: string }) {
          return {
            ...input,
            status: "APPROVED" as const,
            quoteId: quote.quoteId,
            contractSetHash: quote.contractSetHash,
            paymentAmount: "2",
            approvedCap: "4.75",
            projectedExposure: "2.02",
            expectedFee: "0.01",
            reserve: "0.01",
            expectedPrerequisiteCount: 1,
            expiresAt: quoteExpiresAt
          };
        }
      },
      aelfNodeAdapter: {
        async getTransactionResult(input: { chainId: "AELF" | "tDVV"; txId: string }) {
          return {
            chainId: input.chainId,
            txId: input.txId,
            status: "CONFIRMED" as const,
            rawDetails: {
              logs: [{ name: "Approved", symbol: "ELF", amountRaw: "200000000", feeRaw: "1000000" }]
            }
          };
        }
      }
    };
    const buildGatewayApp = async (options: Parameters<typeof buildApp>[0]) => {
      const app = await buildApp(options);
      app.addHook("onSend", async (request, reply, payload) => {
        if (request.method === "POST") {
          gatewayResponses.push({ url: request.url, statusCode: reply.statusCode, payload: String(payload) });
        }
        return payload;
      });
      return app;
    };
    const firstSession = await createProductionFixtureRuntimeSession({
      plan,
      baseRuntimeConfig: runtimeConfig,
      repositoryBundle: { ...bundle, close: async () => undefined },
      ledgerRepository,
      readinessReader,
      exposureForecastReader: inertExposureForecastReader(),
      confirmedPublicReadbackReader: { read: confirmedRead },
      appOptions,
      buildGatewayApp
    });
    const firstResult = await firstSession.runner.run({ plan, execute: true });
    const firstLedger = await ledgerRepository.load();
    const firstStep = firstLedger?.steps[0];
    const persistedIntent = firstStep?.prepareId === undefined
      ? undefined
      : await bundle.txIntentRepository.getByOwner("fixture-owner", firstStep.prepareId);
    expect(firstResult).toMatchObject({ mode: "STOPPED", exitCode: 1, stopCode: "ENDPOINT" });
    expect(firstSession.counters()).toEqual({ prepare: 1, sign: 1, send: 1, broadcast: 1 });
    expect(firstStep).toMatchObject({
      state: "CONFIRMED",
      prepareId: expect.any(String),
      approvalDigest: expect.any(String)
    });
    expect(persistedIntent?.approvalId).toEqual(expect.any(String));
    expect(gatewayResponses.map(({ url, statusCode }) => ({ url, statusCode }))).toEqual([
      { url: "/tokens/seeds/purchase/prepare", statusCode: 201 },
      { url: expect.stringMatching(/^\/approvals\//u), statusCode: 200 },
      { url: "/tokens/seeds/purchase/send", statusCode: 200 }
    ]);
    await firstSession.close();

    const secondSession = await createProductionFixtureRuntimeSession({
      plan,
      baseRuntimeConfig: runtimeConfig,
      repositoryBundle: bundle,
      ledgerRepository,
      readinessReader,
      exposureForecastReader: inertExposureForecastReader(),
      confirmedPublicReadbackReader: { read: confirmedRead },
      appOptions,
      buildGatewayApp
    });
    try {
      await expect(secondSession.runner.run({ plan, execute: true })).resolves.toMatchObject({
        mode: "STOPPED",
        exitCode: 1,
        stopCode: "ENDPOINT"
      });
      expect(secondSession.counters()).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
      expect(confirmedRead).toHaveBeenCalledTimes(2);
      expect(workerMethods.filter((method) => method === "prepareDispatch")).toHaveLength(1);
      expect(workerMethods.filter((method) => method === "submitDispatch")).toHaveLength(1);
    } finally {
      await secondSession.close();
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

function productionFixturePlan(
  contractSetHashes: Partial<ReviewedFixturePlan["contractSetHashes"]> = {},
  walletAddresses: { readonly seller: string; readonly buyer: string } = {
    seller: `2${"A".repeat(49)}`,
    buyer: `o${"B".repeat(49)}`
  }
): ReviewedFixturePlan {
  return buildReviewedFixturePlan({
    runId: "fixture-runtime-composition",
    revision: "a9ef178",
    wallets: {
      seller: {
        walletId: "fixture-seller-wallet",
        ownerNyxUserId: "fixture-owner",
        address: walletAddresses.seller
      },
      buyer: {
        walletId: "fixture-buyer-wallet",
        ownerNyxUserId: "fixture-owner",
        address: walletAddresses.buyer
      }
    },
    contractSetHashes: { AELF: contractSetHashes.AELF ?? "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  });
}

function fixtureFeeFactsDocument(
  plan: ReviewedFixturePlan,
  observedAt: string,
  reserves: Partial<Record<FixturePlanStep["stepId"], string>> = {}
) {
  const expiresAt = new Date(Date.parse(observedAt) + 3_600_000).toISOString();
  return {
    schemaVersion: 1,
    facts: plan.steps.map((step, index) => ({
      runId: plan.runId,
      stepId: step.stepId,
      chainId: step.chainId,
      requestDigest: step.requestDigest,
      contractSetHash: plan.contractSetHashes[step.chainId],
      feeReserveRaw: reserves[step.stepId] ?? String(101 + index),
      proofKind: (reserves[step.stepId] ?? String(101 + index)) === "0"
        ? "ZERO_FEE"
        : "BOUNDED_RESERVE",
      observedAt,
      expiresAt
    }))
  };
}

async function writeFixtureFeeFacts(
  root: string,
  plan: ReviewedFixturePlan,
  observedAt: string,
  reserves: Partial<Record<FixturePlanStep["stepId"], string>> = {}
): Promise<void> {
  await writeFile(
    join(root, "fixture-fee-facts.json"),
    `${JSON.stringify(fixtureFeeFactsDocument(plan, observedAt, reserves))}\n`,
    { mode: 0o600 }
  );
}

function validProductionWalletAddresses(): { readonly seller: string; readonly buyer: string } {
  return {
    seller: aelfAddressCodec.encodeAddressRep("11".repeat(32)),
    buyer: aelfAddressCodec.encodeAddressRep("22".repeat(32))
  };
}

async function createCapturedProductionSession(
  root: string,
  options: {
    readonly transactionId?: string;
    readonly readbackDrift?: "transactionId" | "chainId";
  } = {}
): Promise<{
  readonly session: ProductionFixtureRuntimeSession;
  readonly gateway: FixtureGatewayBoundary;
  readonly postRoutes: readonly string[];
}> {
  const transactionId = options.transactionId ?? "7".repeat(64);
  const plan = productionFixturePlan();
  const bundle = await bootstrapRepositoryBundle({
    sqlite: { filename: join(root, "fixture.sqlite") }
  });
  let gateway: FixtureGatewayBoundary | undefined;
  const postRoutes: string[] = [];
  const buildGatewayApp = async (buildOptions: Parameters<typeof buildApp>[0]) => {
    if (buildOptions?.fixtureGateway === undefined) {
      throw new Error("Captured fixture Gateway boundary is unavailable");
    }
    gateway = buildOptions.fixtureGateway;
    const app = await buildApp(buildOptions);
    app.addHook("onRequest", async (request) => {
      if (request.method === "POST") postRoutes.push(request.url);
    });
    return app;
  };
  try {
    const session = await createProductionFixtureRuntimeSession({
      plan,
      baseRuntimeConfig: composeFixtureCandidateRuntime(
        loadRuntimeConfig(fixtureExecutionEnvironment(root)),
        createDisabledFixtureCandidateConfig()
      ).runtimeConfig,
      repositoryBundle: bundle,
      ledgerRepository: memoryLedgerRepository(),
      readinessReader: inertReadinessReader(),
      exposureForecastReader: inertExposureForecastReader(),
      confirmedPublicReadbackReader: {
        async read(context) {
          return {
            stepId: context.coordinates.stepId,
            chainId: options.readbackDrift === "chainId" ? "tDVV" : context.transaction.chainId,
            transactionId: options.readbackDrift === "transactionId"
              ? "8".repeat(64)
              : context.transaction.transactionId,
            publicNodeConfirmed: true,
            observedStateDigest: "9".repeat(64),
            confirmedExposure: { valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "0" },
            symbol: "ELF"
          };
        }
      },
      appOptions: {
        aelfNodeAdapter: {
          async getTransactionResult(input: { chainId: "AELF" | "tDVV"; txId: string }) {
            return {
              chainId: input.chainId,
              txId: input.txId,
              status: "CONFIRMED" as const,
              rawDetails: { logs: [{ name: "Approved", symbol: "ELF" }] }
            };
          }
        }
      },
      buildGatewayApp
    });
    if (gateway === undefined) throw new Error("Production fixture Gateway boundary was not captured");
    return { session, gateway, postRoutes };
  } catch (error) {
    await bundle.close().catch(() => undefined);
    throw error;
  }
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

function inertReadinessReader() {
  return {
    read: vi.fn(async (context: {
      plan: ReviewedFixturePlan;
      step: FixturePlanStep;
      checkedAt: string;
    }): Promise<FixtureReadinessFacts> =>
      productionReadyFacts(context.plan, context.step, context.checkedAt)
    )
  };
}

function inertExposureForecastReader() {
  return {
    read: vi.fn(async (context: {
      step: FixturePlanStep;
      checkedAt: string;
    }): Promise<FixtureExposureForecastFacts> => ({
      stepId: context.step.stepId,
      chainId: context.step.chainId,
      observedAt: context.checkedAt,
      expiresAt: context.step.expiresAt,
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    }))
  };
}

function inertConfirmedPublicReadbackReader() {
  return {
    read: vi.fn(async () => {
      throw new Error("Inert confirmed public readback must remain unreachable");
    })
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
  if (kind === "NFT-BUY-APPROVE" || kind === "NFT-BUY") {
    return parse({ kind, listingId: "provider-listing-18", maxPayment: "0.001" });
  }
  return parse({ kind });
}

function checkedAtForQuote(_step: FixturePlanStep): string {
  return "2026-08-17T00:00:00.000Z";
}

async function seedFixtureWallets(bundle: RepositoryBundle, plan: ReviewedFixturePlan): Promise<void> {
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
}

function fixtureExecutionEnvironment(root: string): Record<string, string> {
  const contract = (marker: string, chainId: "AELF" | "tDVV") => `ELF_${marker.repeat(48)}_${chainId}`;
  return {
    NODE_ENV: "test",
    HOME: root,
    GATEWAY_BEARER_TOKEN: "fixture-execution-token",
    GATEWAY_ADMIN_NYX_USER_IDS: "fixture-owner",
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://eforest.example.invalid/api",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    AELF_NODE_AELF_RPC_URL: "https://aelf.example.invalid/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv.example.invalid/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: contract("C", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: contract("D", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: contract("E", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: contract("F", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: contract("G", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: contract("H", "tDVV"),
    FIXTURE_FEE_FACTS_FILE: join(root, "fixture-fee-facts.json"),
    EFOREST_MAX_SUPPLY: "1000000"
  };
}

function fixtureObserverEnvironment(root: string): Record<string, string> {
  const contract = (marker: string, chainId: "AELF" | "tDVV") => `ELF_${marker.repeat(48)}_${chainId}`;
  return {
    ...fixtureExecutionEnvironment(root),
    TOMORROWDAO_PROVIDER_ENABLED: "true",
    TOMORROWDAO_API_BASE_URL: "https://dao.example.invalid/api",
    TOMORROWDAO_TDVV_DAO_CONTRACT: contract("J", "tDVV"),
    TOMORROWDAO_TDVV_PROPOSAL_CONTRACT: contract("K", "tDVV"),
    TOMORROWDAO_TDVV_VOTE_CONTRACT: contract("L", "tDVV"),
    EFOREST_AELF_COLLECTION_CONTRACT: contract("M", "AELF"),
    EFOREST_AELF_MULTITOKEN_CONTRACT: contract("N", "AELF"),
    EFOREST_AELF_MARKET_CONTRACT: contract("P", "AELF"),
    EFOREST_TDVV_COLLECTION_CONTRACT: contract("Q", "tDVV"),
    EFOREST_TDVV_MULTITOKEN_CONTRACT: contract("R", "tDVV"),
    EFOREST_TDVV_MARKET_CONTRACT: contract("S", "tDVV")
  };
}

function observerIdentityResponse(
  method: "GET" | "POST",
  url: string,
  payload: Readonly<Record<string, unknown>> | undefined,
  stepId: string,
  identity: string,
  plan: ReviewedFixturePlan
): { readonly statusCode: number; readonly body: Record<string, unknown> } {
  const state = validProductionPostconditionState(plan, stepId as FixturePlanStep["stepId"]);
  if (method === "GET" && url.startsWith("/balances?")) {
    return {
      statusCode: 200,
      body: { rawAmount: stepId === "NFT-ITEM-CREATE" ? plan.assets.nft.itemSupply : "1000000000" }
    };
  }
  if (method === "POST" && url === "/contracts/view") {
    if (payload?.methodName === "GetTokenInfo") {
      return { statusCode: 200, body: { result: { ...state.tokenInfo, symbol: identity } } };
    }
    if (payload?.methodName === "GetDAOInfo") {
      return { statusCode: 200, body: { result: { ...state.daoInfo, daoId: identity } } };
    }
    if (payload?.methodName === "GetListedNFTInfoList") {
      return {
        statusCode: 200,
        body: {
          result: {
            value: [{ ...state.market, symbol: identity, owner: plan.wallets.seller.address }]
          }
        }
      };
    }
  }
  if (method === "GET" && url.startsWith("/dao/network/proposals/")) {
    return { statusCode: 200, body: { proposal: { ...state.proposal, proposalId: identity } } };
  }
  if (method === "GET" && url.startsWith("/nfts/items/")) {
    return { statusCode: 200, body: { item: { ...state.item, symbol: identity } } };
  }
  throw new Error(`Unexpected ${stepId} observer route ${method} ${url}`);
}

function fixtureExecutionWorker(methods: string[], transactionId: string): ProviderWorkerRpc {
  return {
    async request(request) {
      methods.push(request.method);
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
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: {
            dispatchRef: request.payload.dispatchRef,
            prepareId: request.payload.prepareId,
            payloadHash: request.payload.payloadHash,
            txId: transactionId,
            signedDigest: "8".repeat(64),
            state: "SIGNED"
          }
        } as never;
      }
      if (request.method === "submitDispatch") {
        const payload = request.payload as {
          dispatchRef: string;
          txId: string;
          signedDigest: string;
        };
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result: {
            dispatchRef: payload.dispatchRef,
            txId: payload.txId,
            signedDigest: payload.signedDigest,
            state: "SUBMITTED"
          }
        } as never;
      }
      throw new Error(`Unexpected fixture worker method ${request.method}`);
    }
  };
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

async function productionSuccessorReadinessResponse(
  method: "GET" | "POST",
  url: string,
  payload: Readonly<Record<string, unknown>> | undefined,
  predecessorStepId: FixturePlanStep["stepId"]
): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> {
  if (method === "GET" && url === "/admin/operator-readiness") {
    return {
      statusCode: 200,
      body: {
        writeMode: "disabled",
        approvalProvider: "LOCAL",
        mobileDeliveryCount: 0,
        enabledDomains: []
      }
    };
  }
  if (method === "GET" && url.startsWith("/balances?")) {
    const query = new URL(url, "https://fixture.invalid").searchParams;
    const symbol = query.get("symbol") ?? "ELF";
    return {
      statusCode: 200,
      body: {
        address: query.get("address") ?? "",
        symbol,
        rawAmount: symbol === "NYXART-1"
          ? predecessorStepId === "NFT-ITEM-CREATE" ? "10000" : "1"
          : symbol === "NYXGOV" && query.get("chainId") === "tDVV"
            ? "100000000000"
            : "100000000000000"
      }
    };
  }
  if (method === "GET" && url.startsWith("/nfts/collections/seed-quotes/")) {
    return {
      statusCode: 200,
      body: {
        quote: {
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          symbol: "NYXART-0",
          available: true,
          priceSymbol: "ELF",
          price: "0.001",
          priceRaw: "100000",
          quotedAt: "2026-08-17T00:00:00.000Z",
          expiresAt: "2030-01-01T00:00:00.000Z",
          contractSetHash: "a".repeat(64),
          quoteDigest: "5".repeat(64)
        }
      }
    };
  }
  if (method === "POST" && url === "/contracts/view") {
    const params = payload?.params as Readonly<Record<string, unknown>> | undefined;
    if (payload?.methodName === "GetAllowance") {
      const symbol = typeof params?.symbol === "string" ? params.symbol : "ELF";
      const allowance = predecessorStepId === "NFT-SEED-PAYMENT-APPROVE" ||
        predecessorStepId === "NFT-BUY-APPROVE"
        ? "100000"
        : symbol === "ELF" ? "200000000" : "1";
      return { statusCode: 200, body: { result: { allowance } } };
    }
    if (payload?.methodName === "GetTokenInfo") {
      const symbol = typeof params?.symbol === "string" ? params.symbol : "NYXGOV";
      return {
        statusCode: 200,
        body: {
          result: {
            symbol,
            tokenName: "Nyx Governance Test Token",
            decimals: symbol.startsWith("NYXART-") ? 0 : 8,
            totalSupply: "100000000000000000",
            issuer: `2${"A".repeat(49)}`,
            owner: `2${"A".repeat(49)}`,
            issueChainId: "tDVV",
            seedSymbol: "SEED-321",
            maxFee: "0.1",
            synced: true
          }
        }
      };
    }
    if (payload?.methodName === "GetListedNFTInfoList") {
      const listingStart = "2026-08-17T00:00:00.000Z";
      return {
        statusCode: 200,
        body: {
          result: {
            value: [{
              symbol: "NYXART-1",
              owner: `2${"A".repeat(49)}`,
              quantity: "1",
              listType: "FIXED_PRICE",
              price: { symbol: "ELF", amount: "100000" },
              duration: nftListingDuration(listingStart)
            }]
          }
        }
      };
    }
    if (payload?.methodName === "GetDAOInfo") {
      return {
        statusCode: 200,
        body: {
          result: {
            daoId: params?.daoId,
            governanceToken: "NYXGOV",
            governanceMechanism: "REFERENDUM",
            voteMechanism: "TOKEN_BALLOT",
            proposalThreshold: "100000000",
            voteTokenAmount: "100000000",
            creator: `2${"A".repeat(49)}`,
            status: "ACTIVE",
            schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
            voteSchemeId: "3".repeat(64),
            proposalToken: "4".repeat(64),
            activeTimePeriod: "3600",
            activeStartTime: "0",
            activeEndTime: "0"
          }
        }
      };
    }
    if (payload?.methodName === "GetVotingRecord") {
      return {
        statusCode: 200,
        body: {
          result: {
            votingItemId: "3".repeat(64),
            voter: `2${"A".repeat(49)}`,
            option: "APPROVED",
            amountRaw: "100000000",
            token: "NYXGOV",
            effectCount: 1
          }
        }
      };
    }
  }
  if (method === "GET" && url.startsWith("/dao/network/proposals/")) {
    const proposalId = decodeURIComponent(url.split("/")[4]!.split("?")[0]!);
    return {
      statusCode: 200,
      body: {
        proposal: {
          proposalId,
          daoId: "2".repeat(64),
          votingItemId: "3".repeat(64),
          votingToken: "NYXGOV",
          title: "Start Gateway Governance Test",
          status: "ACTIVE",
          action: { kind: "READ_ONLY", methodName: "GetDAOInfo" }
        }
      }
    };
  }
  if (method === "GET" && url.startsWith("/nfts/collections/")) {
    const symbol = decodeURIComponent(url.split("/")[3]!.split("?")[0]!);
    return {
      statusCode: 200,
      body: {
        collection: {
          symbol,
          owner: `2${"A".repeat(49)}`,
          issuer: `2${"A".repeat(49)}`,
          totalSupply: "1",
          decimals: 0,
          issueChainId: "tDVV",
          contractSetHash: "b".repeat(64),
          syncConfirmed: true
        }
      }
    };
  }
  if (method === "GET" && url === "/nfts/items/NYXART-1/market?chainId=tDVV") {
    return {
      statusCode: 200,
      body: {
        market: {
          chainId: "tDVV",
          symbol: "NYXART-1",
          listingId: "provider-listing-18",
          seller: `2${"A".repeat(49)}`,
          quantity: "1",
          paymentSymbol: "ELF",
          priceRaw: "100000",
          startTime: "2026-08-17T00:00:00.000Z",
          expiresAt: "2026-08-17T01:00:00.000Z",
          nftDecimals: 0,
          paymentDecimals: 8,
          status: "ACTIVE"
        }
      }
    };
  }
  if (method === "GET" && url.startsWith("/nfts/items/")) {
    const symbol = decodeURIComponent(url.split("/")[3]!.split("?")[0]!);
    return {
      statusCode: 200,
      body: {
        item: {
          symbol,
          collectionSymbol: "NYXART-0",
          owner: predecessorStepId === "NFT-BUY"
            ? `o${"B".repeat(49)}`
            : `2${"A".repeat(49)}`,
          quantity: "10000",
          supply: "10000",
          decimals: 0,
          contractSetHash: "b".repeat(64)
        }
      }
    };
  }
  throw new Error(`Unexpected successor readiness route ${method} ${url}`);
}

function confirmedPredecessorPublicFacts(
  stepId: FixturePlanStep["stepId"],
  plan: ReviewedFixturePlan
): FixturePredecessorPublicFact & Readonly<{ prepareFacts: FixtureFreshPrepareFacts }> {
  const symbol = stepId.startsWith("FT-")
    ? stepId === "FT-SEED-PAYMENT-APPROVE" ? "ELF" : "NYXGOV"
    : stepId === "NFT-SEED-PAYMENT-APPROVE" || stepId === "NFT-BUY-APPROVE"
      ? "ELF"
      : stepId.startsWith("NFT-")
        ? ["NFT-SEED-PURCHASE", "NFT-COLLECTION-APPROVE", "NFT-COLLECTION-CREATE"].includes(stepId)
          ? "NYXART-0"
          : "NYXART-1"
        : undefined;
  const publicId = stepId === "DAO-CREATE"
    ? "2".repeat(64)
    : stepId === "DAO-PROPOSAL" || stepId === "DAO-VOTE"
      ? "3".repeat(64)
      : undefined;
  const amountRaw = stepId === "FT-SEED-PAYMENT-APPROVE"
    ? "200000000"
    : stepId === "DAO-VOTE"
      ? "100000000"
    : stepId === "NFT-SEED-PAYMENT-APPROVE" || stepId === "NFT-BUY-APPROVE"
      ? plan.assets.nft.priceRaw
      : ["FT-SEED-APPROVE", "NFT-COLLECTION-APPROVE", "NFT-LIST-APPROVE"].includes(stepId)
        ? "1"
        : stepId === "FT-ISSUE"
          ? plan.assets.governanceToken.issueAtomicAmount
          : undefined;
  return Object.freeze({
    stepId,
    transactionId: "7".repeat(64),
    effectDigest: "8".repeat(64),
    observedStateDigest: "9".repeat(64),
    ...(symbol === undefined ? {} : { symbol }),
    ...(publicId === undefined ? {} : { publicId }),
    ...(amountRaw === undefined ? {} : { amountRaw }),
    ...(stepId === "NFT-ITEM-CREATE" || stepId === "NFT-LIST" ||
      stepId === "NFT-BUY" || stepId === "NFT-RETURN"
      ? { quantity: stepId === "NFT-ITEM-CREATE" ? plan.assets.nft.itemSupply : plan.assets.nft.tradeQuantity }
      : {}),
    ...(stepId === "NFT-BUY-APPROVE" ? { listingId: "provider-listing-18" } : {}),
    prepareFacts: fixturePrepareFacts(plan, plan.steps.find((step) => step.stepId === stepId)!)
  });
}

interface MutableProductionPostconditionState {
  balanceRaw: string;
  allowanceRaw: string;
  tokenInfo: Record<string, unknown>;
  daoInfo: Record<string, unknown>;
  proposal: Record<string, unknown>;
  voteRecord: Record<string, unknown>;
  collection: Record<string, unknown>;
  item: Record<string, unknown>;
  market: Record<string, unknown>;
}

interface NftBuyListingReadinessState {
  chainListings: Array<{
    symbol: string;
    owner: string;
    quantity: string;
    listType: string;
    price: { symbol: string; amount: string };
    duration: ReturnType<typeof nftListingDuration>;
  }>;
  providerMarket: {
    chainId: string;
    symbol: string;
    listingId?: string;
    seller: string;
    quantity: string;
    paymentSymbol: string;
    priceRaw?: string;
  };
  tokenDecimals: { item?: number; payment?: number };
}

interface ProductionRouteNftListingState {
  providerListing: {
    id: string;
    chainId: string;
    symbol: string;
    owner: string;
    quantity: string;
    purchaseToken: { symbol: string };
    price?: string;
    publicTime: string;
    expiresAt: string;
  };
  chainListings: NftBuyListingReadinessState["chainListings"];
  tokenDecimals: NftBuyListingReadinessState["tokenDecimals"];
}

function nftListingDuration(startTime: string) {
  const timestamp = Date.parse(startTime);
  if (!Number.isSafeInteger(timestamp)) throw new Error("Invalid listing test timestamp");
  const protobufTimestamp = { seconds: String(timestamp / 1_000), nanos: 0 };
  return {
    startTime: protobufTimestamp,
    publicTime: protobufTimestamp,
    durationMinutes: 60
  };
}

function validProductionPostconditionState(
  plan: ReviewedFixturePlan,
  stepId: FixturePlanStep["stepId"]
): MutableProductionPostconditionState {
  const seller = plan.wallets.seller.address;
  const buyer = plan.wallets.buyer.address;
  const tokenSymbol = stepId === "NFT-SEED-PURCHASE" ? "NYXART-0" : "NYXGOV";
  return {
    balanceRaw: stepId === "FT-ISSUE"
      ? plan.assets.governanceToken.issueAtomicAmount
      : ["NFT-ITEM-CREATE", "NFT-BUY", "NFT-RETURN"].includes(stepId)
        ? stepId === "NFT-BUY" ? plan.assets.nft.tradeQuantity : plan.assets.nft.itemSupply
        : "100000000000000",
    allowanceRaw: flattenedProductionEvent(stepId).amountRaw ?? "0",
    tokenInfo: {
      symbol: tokenSymbol,
      tokenName: plan.assets.governanceToken.name,
      decimals: plan.assets.governanceToken.decimals,
      totalSupply: plan.assets.governanceToken.atomicSupply,
      issuer: seller,
      owner: seller,
      issueChainId: "tDVV"
    },
    daoInfo: {
      daoId: "2".repeat(64),
      name: "Nyx Gateway Governance Test DAO",
      governanceToken: "NYXGOV",
      governanceMechanism: "REFERENDUM",
      schemeType: "TOKEN_BALLOT",
      proposalThresholdRaw: "100000000",
      voteThresholdRaw: "100000000",
      creator: seller,
      status: "ACTIVE"
    },
    proposal: {
      proposalId: "3".repeat(64),
      daoId: "2".repeat(64),
      title: "Start Gateway Governance Test",
      status: "ACTIVE",
      schemeAddress: `ELF_${"C".repeat(48)}_tDVV`,
      voteSchemeId: "3".repeat(64),
      action: {
        kind: "READ_ONLY",
        methodName: "GetDAOInfo",
        params: { daoId: "2".repeat(64) }
      }
    },
    voteRecord: {
      votingItemId: "3".repeat(64),
      voter: seller,
      option: "APPROVED",
      amountRaw: "100000000",
      token: "NYXGOV",
      effectCount: 1
    },
    collection: {
      symbol: "NYXART-0",
      owner: seller,
      issuer: seller,
      supply: plan.assets.nft.collectionSupply,
      decimals: plan.assets.nft.decimals,
      issueChainId: "tDVV",
      contractSetHash: plan.contractSetHashes.tDVV,
      tdvvReadable: true,
      syncConfirmed: true
    },
    item: {
      symbol: "NYXART-1",
      parentSymbol: "NYXART-0",
      owner: stepId === "NFT-BUY" ? buyer : seller,
      quantity: plan.assets.nft.itemSupply,
      supply: plan.assets.nft.itemSupply,
      decimals: plan.assets.nft.decimals,
      contractSetHash: plan.contractSetHashes.tDVV,
      ownershipHistory: stepId === "NFT-BUY"
        ? [seller, buyer]
        : stepId === "NFT-RETURN"
          ? [seller, buyer, seller]
          : [seller]
    },
    market: {
      symbol: "NYXART-1",
      owner: seller,
      quantity: plan.assets.nft.tradeQuantity,
      listType: "FIXED_PRICE",
      price: {
        symbol: plan.assets.nft.priceSymbol,
        amount: plan.assets.nft.priceRaw
      },
      duration: { durationHours: "1", durationMinutes: "0" }
    }
  };
}

function flattenedProductionEvent(
  stepId: FixturePlanStep["stepId"]
): Record<string, string> {
  const feeRaw = "1";
  switch (stepId) {
    case "FT-SEED-PAYMENT-APPROVE":
      return { name: "Approved", symbol: "ELF", amountRaw: "200000000", feeRaw };
    case "FT-SEED-PURCHASE":
      return { name: "SeedCreated", symbol: "NYXGOV", feeRaw };
    case "FT-SEED-APPROVE":
      return { name: "Approved", symbol: "NYXGOV", amountRaw: "1", feeRaw };
    case "FT-CREATE":
      return { name: "TokenCreated", symbol: "NYXGOV", feeRaw };
    case "FT-ISSUE":
      return { name: "Issued", symbol: "NYXGOV", amountRaw: "100000000000", feeRaw };
    case "DAO-CREATE":
      return { name: "DAOCreated", daoId: "2".repeat(64), feeRaw };
    case "DAO-PROPOSAL":
      return { name: "ProposalCreated", proposalId: "3".repeat(64), feeRaw };
    case "DAO-VOTE":
      return { name: "Voted", votingItemId: "3".repeat(64), amountRaw: "100000000", feeRaw };
    case "NFT-SEED-PAYMENT-APPROVE":
      return { name: "Approved", symbol: "ELF", amountRaw: "100000", feeRaw };
    case "NFT-SEED-PURCHASE":
      return { name: "SeedCreated", symbol: "NYXART-0", feeRaw };
    case "NFT-COLLECTION-APPROVE":
      return { name: "Approved", symbol: "NYXART-0", amountRaw: "1", feeRaw };
    case "NFT-COLLECTION-CREATE":
      return { name: "CollectionCreated", symbol: "NYXART-0", feeRaw };
    case "NFT-ITEM-CREATE":
      return { name: "ItemCreated", symbol: "NYXART-1", quantity: "10000", feeRaw };
    case "NFT-LIST-APPROVE":
      return { name: "Approved", symbol: "NYXART-1", amountRaw: "1", feeRaw };
    case "NFT-LIST":
      return { name: "Listed", symbol: "NYXART-1", quantity: "1", feeRaw };
    case "NFT-BUY-APPROVE":
      return { name: "Approved", symbol: "ELF", amountRaw: "100000", feeRaw };
    case "NFT-BUY":
      return { name: "Bought", symbol: "NYXART-1", listingId: "5".repeat(64), quantity: "1", feeRaw };
    case "NFT-RETURN":
      return { name: "Transferred", symbol: "NYXART-1", quantity: "1", feeRaw };
  }
}

function productionPostconditionResponse(
  method: "GET" | "POST",
  url: string,
  payload: Readonly<Record<string, unknown>> | undefined,
  state: MutableProductionPostconditionState
): { readonly statusCode: number; readonly body: Record<string, unknown> } {
  if (method === "GET" && url.startsWith("/balances?")) {
    return { statusCode: 200, body: { rawAmount: state.balanceRaw } };
  }
  if (method === "POST" && url === "/contracts/view") {
    if (payload?.methodName === "GetAllowance") {
      return { statusCode: 200, body: { result: { allowance: state.allowanceRaw } } };
    }
    if (payload?.methodName === "GetTokenInfo") {
      return { statusCode: 200, body: { result: state.tokenInfo } };
    }
    if (payload?.methodName === "GetDAOInfo") {
      return { statusCode: 200, body: { result: state.daoInfo } };
    }
    if (payload?.methodName === "GetVotingRecord") {
      return { statusCode: 200, body: { result: state.voteRecord } };
    }
    if (payload?.methodName === "GetListedNFTInfoList") {
      return { statusCode: 200, body: { result: { value: [state.market] } } };
    }
  }
  if (method === "GET" && url.startsWith("/dao/network/proposals/")) {
    return { statusCode: 200, body: { proposal: state.proposal } };
  }
  if (method === "GET" && url.startsWith("/nfts/collections/")) {
    return { statusCode: 200, body: { collection: state.collection } };
  }
  if (method === "GET" && url.startsWith("/nfts/items/")) {
    return { statusCode: 200, body: { item: state.item } };
  }
  throw new Error(`Unexpected postcondition route ${method} ${url}`);
}

function applyProductionPostconditionMutation(
  state: MutableProductionPostconditionState,
  mutation: (typeof PRODUCTION_POSTCONDITION_MUTATIONS)[number][1]
): void {
  switch (mutation) {
    case "allowance":
      state.allowanceRaw = "0";
      return;
    case "token owner":
      state.tokenInfo.owner = `ELF_${"Z".repeat(48)}_tDVV`;
      return;
    case "token decimals":
      state.tokenInfo.decimals = 7;
      return;
    case "issued seller balance":
      state.balanceRaw = "99999999999";
      return;
    case "governance token":
      state.daoInfo.governanceToken = "NYXDRIFT";
      return;
    case "harmless proposal action":
      state.proposal.action = { kind: "WRITE", methodName: "Release" };
      return;
    case "vote option":
      state.voteRecord.option = "REJECTED";
      return;
    case "tDVV collection sync":
      state.collection.syncConfirmed = false;
      state.collection.tdvvReadable = false;
      return;
    case "item parent symbol":
      state.item.parentSymbol = "NYXDRIFT-0";
      return;
    case "listing price":
      (state.market.price as Record<string, unknown>).amount = "100001";
      return;
    case "buyer ownership":
      state.item.owner = `2${"A".repeat(49)}`;
      return;
    case "seller return ownership":
      state.item.owner = `ELF_${"Z".repeat(48)}_tDVV`;
  }
}

function productionAelfLog(
  Name: string,
  fields: readonly Buffer[]
): { readonly Name: string; readonly Indexed: readonly string[]; readonly NonIndexed: string } {
  const [indexed = Buffer.alloc(0), ...nonIndexed] = fields;
  return {
    Name,
    Indexed: [indexed.toString("base64")],
    NonIndexed: Buffer.concat(nonIndexed).toString("base64")
  };
}

function productionAelfNonIndexedLog(
  Name: string,
  fields: readonly Buffer[]
): { readonly Name: string; readonly NonIndexed: string } {
  return {
    Name,
    NonIndexed: Buffer.concat(fields).toString("base64")
  };
}

function protoStringField(field: number, value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  return protoBytesField(field, bytes);
}

function protoBytesField(field: number, value: Buffer): Buffer {
  return Buffer.concat([
    protoVarint(BigInt((field << 3) | 2)),
    protoVarint(BigInt(value.length)),
    value
  ]);
}

function protoAddressField(field: number, address: string): Buffer {
  return protoBytesField(
    field,
    protoBytesField(1, Buffer.from(aelfAddressCodec.decodeAddressRep(address), "hex"))
  );
}

function protoVarintField(field: number, value: bigint): Buffer {
  return Buffer.concat([protoVarint(BigInt(field << 3)), protoVarint(value)]);
}

function protoVarint(value: bigint): Buffer {
  const bytes: number[] = [];
  let remaining = value;
  do {
    const low = Number(remaining & 0x7fn);
    remaining >>= 7n;
    bytes.push(remaining === 0n ? low : low | 0x80);
  } while (remaining !== 0n);
  return Buffer.from(bytes);
}
