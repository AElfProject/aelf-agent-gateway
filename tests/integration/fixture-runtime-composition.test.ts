import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import { EforestAdapter, type EforestReadSdk } from "../../src/adapters/eforest-adapter.js";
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
  type FixturePlanStep,
  type PrivateFixtureLedger,
  type ReviewedFixturePlan
} from "../../src/domain/fixture-closure.js";
import { parseFixtureFreshPrepareFacts } from "../../src/services/fixture-prepare-resolver.js";
import type {
  FixtureExposureForecastFacts,
  FixtureReadinessFacts
} from "../../src/services/fixture-readiness-service.js";
import type { TokenLifecycleChainReader } from "../../src/services/token-lifecycle-service.js";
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

  it.each([
    ["readiness", "TOKEN"],
    ["exposureForecast", "TOKEN"],
    ["confirmedPublicReadback", "CONFIRMED_DOMAINS"]
  ] as const)(
    "rejects partial %s source configuration as typed ENDPOINT before any public route",
    (capability, missingSource) => {
      const root = `/tmp/fixture-reader-config-${capability}`;
      const environment = missingSource === "TOKEN"
        ? fixtureObserverEnvironment(root)
        : fixtureExecutionEnvironment(root);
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

  it("derives the FT seed purchase forecast from the authorized public quote", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-authorized-ft-forecast-"));
    temporaryRoots.push(root);
    const now = new Date("2026-08-17T00:00:00.000Z");
    const authorizationPath = join(root, "token-budget.json");
    const environment = {
      ...fixtureExecutionEnvironment(root),
      TOKEN_BUDGET_AUTHORIZATION_FILE: authorizationPath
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

  it("runs default production readers through inert public providers without fixture-reader injection", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-default-production-readers-"));
    temporaryRoots.push(root);
    const now = new Date("2026-08-17T00:00:00.000Z");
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
    const quoteReads = vi.fn(async (_apiBaseUrl: string, symbol: string) => ({
      symbol,
      tokenType: "FT",
      status: 0,
      tokenPrice: { symbol: "ELF", amount: "2" },
      expiresAt: "2030-01-01T00:00:00.000Z"
    }));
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
    const seedBundle = await bootstrapRepositoryBundle({ sqlite: { filename: databasePath } });
    await seedFixtureWallets(seedBundle, plan);
    await seedBundle.close();
    const balanceReads = vi.fn(async (input: {
      chainId: "AELF" | "tDVV";
      address: string;
      symbol: string;
    }) => ({ ...input, rawAmount: "1000000000", decimals: 8 }));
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
      now: () => now,
      tokenBudgetAuthorizationId: authorization.authorizationId
    });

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

  it.each([
    ["seedSymbol", "FT-SEED-PURCHASE", "SeedCreated", "symbol", "NYXGOV"],
    ["tokenSymbol", "FT-CREATE", "TokenCreated", "symbol", "NYXGOV"],
    ["daoId", "DAO-CREATE", "DAOCreated", "daoId", "2".repeat(64)],
    ["proposalId", "DAO-PROPOSAL", "ProposalCreated", "proposalId", "3".repeat(64)],
    ["itemSymbol", "NFT-ITEM-CREATE", "ItemCreated", "symbol", "NYXART-1"],
    ["listingId", "NFT-LIST", "Listed", "listingId", "4".repeat(64)]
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
      ) => observerIdentityResponse(method, url, payload, stepId, observedIdentity));
      const reader = createProductionFixtureReaders({
        plan,
        runtimeConfig,
        tokenBudgetAuthorizationId: "fixture-ft-budget",
        requiredCapabilities: ["confirmedPublicReadback"],
        injectGateway
      }).confirmedPublicReadbackReader;
      const event = { name: eventName, [eventField]: canonicalIdentity, feeRaw: "1" };
      if (stepId === "NFT-LIST") Object.assign(event, { symbol: "NYXART-1" });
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
      await expect(reader.read(context)).rejects.toThrow(/event and public state identity drifted/iu);

      observedIdentity = canonicalIdentity;
      const driftedEvent = {
        ...event,
        [eventField]: eventField === "symbol" ? "NYXDRIFT" : "8".repeat(64)
      };
      await expect(reader.read({
        ...context,
        transaction: { ...context.transaction, details: { logs: [driftedEvent] } }
      })).rejects.toThrow(/event and public state identity drifted/iu);
    }
  );

  it.each([
    ["FT-SEED-PAYMENT-APPROVE", "seller", "ELF", "symbolRegister", "TOKEN"],
    ["FT-SEED-APPROVE", "seller", "NYXGOV", "tokenAdapter", "TOKEN"],
    ["NFT-SEED-PAYMENT-APPROVE", "seller", "ELF", "symbolRegister", "NFT"],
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
          details: { logs: [{ name: "Approved", symbol, feeRaw: "1" }] }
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

  it("projects the confirmed listing identity from the transaction effect", () => {
    const listingId = "7".repeat(64);
    expect(projectFixtureObservationFields({
      stepId: "NFT-LIST",
      publicReadback: {},
      transactionDetails: { logs: [{ name: "Listed", listingId }] }
    }).publicId).toBe(listingId);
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
            rawDetails: { logs: [{ name: "Approved", symbol: "ELF" }] }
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
  contractSetHashes: Partial<ReviewedFixturePlan["contractSetHashes"]> = {}
): ReviewedFixturePlan {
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
    contractSetHashes: { AELF: contractSetHashes.AELF ?? "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  });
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
  if (kind === "NFT-BUY-APPROVE" || kind === "NFT-BUY") return parse({ kind, maxPayment: "0.001" });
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
  identity: string
): { readonly statusCode: number; readonly body: Record<string, unknown> } {
  if (method === "GET" && url.startsWith("/balances?")) {
    return { statusCode: 200, body: { rawAmount: "1000000000" } };
  }
  if (method === "POST" && url === "/contracts/view") {
    if (payload?.methodName === "GetTokenInfo") {
      return { statusCode: 200, body: { result: { symbol: identity } } };
    }
    if (payload?.methodName === "GetDAOInfo") {
      return { statusCode: 200, body: { result: { daoId: identity } } };
    }
  }
  if (method === "GET" && url.startsWith("/dao/network/proposals/")) {
    return { statusCode: 200, body: { proposal: { proposalId: identity } } };
  }
  if (method === "GET" && url.startsWith("/nfts/items/") && url.includes("/market?")) {
    return {
      statusCode: 200,
      body: { market: { symbol: "NYXART-1", listingId: identity } }
    };
  }
  if (method === "GET" && url.startsWith("/nfts/items/")) {
    return { statusCode: 200, body: { item: { symbol: identity } } };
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
