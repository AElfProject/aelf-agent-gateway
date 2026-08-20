import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error The pinned aelf-sdk runtime does not publish TypeScript declarations.
import AElf from "aelf-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp, type BuildAppOptions } from "../../src/app.js";
import type { DaoCreateDescriptorSource } from "../../src/adapters/dao-create-codec.js";
import type { DaoFixtureReader, DaoFixtureSource } from "../../src/adapters/dao-fixture-reader.js";
import { composeProductionDaoSources } from "../../src/adapters/dao-production-sources.js";
import {
  createApprovalDeliveryWorker,
  type CreateApprovalDeliveryWorkerOptions,
  type ApprovalDeliveryWorker
} from "../../src/workers/approval-delivery-worker.js";
import type { ExternalApprovalDeliveryRepository } from "../../src/db/repositories/external-approval-delivery-repository.js";
import type { ExternalApprovalDelivery } from "../../src/domain/external-approval.js";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import type { AelfScanAdapter } from "../../src/adapters/aelfscan-adapter.js";
import {
  OfficialAelfNodeContractViewProvider,
  type AelfNodeContractViewSdk
} from "../../src/adapters/contract-view-adapter.js";
import { DomainReadProviderError } from "../../src/adapters/domain-provider-types.js";
import { EforestAdapter } from "../../src/adapters/eforest-adapter.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import {
  providerWorkerProtocolVersion,
  workerMethodValues,
  type ProviderWorkerRpc
} from "../../src/adapters/provider-worker-contract.js";
import {
  loadDomainProviderConfig,
  loadFixtureOperationFoundationConfig
} from "../../src/config/domain-providers.js";
import { loadRuntimeConfig, type RuntimeConfig } from "../../src/config/env.js";
import { closeDatabaseClient, createSqliteRepositoryBundle } from "../../src/db/client.js";
import { bootstrapDatabase, bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import { createProviderSnapshot } from "../../src/domain/domain-intent.js";
import { NyxIdentityService } from "../../src/services/nyx-identity-service.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import type { AuditEventInput, AuditEventStored, AuditService } from "../../src/services/audit-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";

const gatewayToken = "runtime-composition-token";
const userHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "runtime-user"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "runtime-admin",
  "x-nyxid-scopes": "gateway:admin",
  "x-nyxid-user-roles": "admin"
};
const runtimeDaoCreatorBase = "2izSidAeMiZ6tmD7FKmnoWbygjFSmH5nko3cGJ9EtbfC44BycC";
const runtimeDaoCreator = `ELF_${runtimeDaoCreatorBase}_tDVV`;
const runtimeDaoContracts = {
  dao: runtimeDaoCreator,
  proposal: "ELF_2tCM3oV6dTCmwFxSiFGPEVhGngdMwBV741wi156vj8kmqfp6da_tDVV",
  vote: "ELF_2A8h4hLynLt86RxqvpNY43x6Js8CYhgyuAzj7sDGQ2ecP77Zgp_tDVV"
} as const;
const runtimeDaoDescriptorHash =
  "56ef83b1aa5214463acd868c2d93d066" + "964cc6b1eaba90900a9ea1b904c7756e";
const tokenAddress = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;
const tokenOwnerAelf = tokenAddress("A", "AELF");
const tokenOwnerTdvv = tokenAddress("A", "tDVV");
const tokenIssueTo = tokenAddress("B", "AELF");
const tokenMultiTokenAelf = tokenAddress("C", "AELF");
const tokenSymbolRegister = tokenAddress("D", "AELF");
const tokenAdapter = tokenAddress("E", "AELF");
const tokenProxyAelf = tokenAddress("F", "AELF");
const tokenMultiTokenTdvv = tokenAddress("G", "tDVV");
const tokenProxyTdvv = tokenAddress("H", "tDVV");
const runtimeIssueOwnerBase = AElf.utils.encodeAddressRep(Buffer.alloc(32, 11).toString("hex"));
const runtimeIssueOwnerAelf = `ELF_${runtimeIssueOwnerBase}_AELF`;
const runtimeIssueOwnerTdvv = `ELF_${runtimeIssueOwnerBase}_tDVV`;
const runtimeIssueOtherOwnerBase = AElf.utils.encodeAddressRep(
  Buffer.alloc(32, 12).toString("hex")
);
const runtimeIssueProxyBase = AElf.utils.encodeAddressRep(Buffer.alloc(32, 13).toString("hex"));
const runtimeIssueProxyHash = "3".repeat(64);
const runtimeIssueCreateTxId = "4".repeat(64);
const runtimeIssueContractSetHash = "5".repeat(64);
const runtimeIssueExpiresAt = "2030-01-01T00:05:00.000Z";
const runtimeIssueNow = new Date("2030-01-01T00:00:00.000Z");
const runtimeIssueCreateInput = {
  symbol: "AGENT",
  tokenName: "Agent Token",
  seedSymbol: "SEED-321",
  totalSupply: "1000",
  decimals: 8,
  owner: runtimeIssueOwnerAelf,
  issuer: runtimeIssueOwnerAelf,
  isBurnable: true,
  issueChainId: 1_866_392,
  externalInfo: { value: { website: "https://example.invalid/token" } }
};
type RuntimeIssueVariant =
  | "ok"
  | "wrong-owner"
  | "wrong-address"
  | "wrong-hash"
  | "wrong-method"
  | "wrong-input"
  | "hash-drift";

const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => await app.close()));
});

describe("production runtime composition", () => {
  it("keeps the real server entrypoint wired to concrete production DAO sources", async () => {
    const serverSource = await readFile(new URL("../../src/server.ts", import.meta.url), "utf8");

    expect(serverSource).toMatch(/const productionDaoSources = composeProductionDaoSources\(/u);
    expect(serverSource).toContain("daoCreateDescriptorSource");
    expect(serverSource).toContain("daoFixtureSource");
  });

  it("reaches descriptor-bound DAO create through the production source composition", async () => {
    const descriptorBytes = await reviewedDaoDescriptorBytes();
    const runtimeConfig = productionLikeRuntimeConfig();
    runtimeConfig.domainProviders = runtimeTokenProviderConfig();
    runtimeConfig.domainProviders.tomorrowDao = loadDomainProviderConfig({
      TOMORROWDAO_PROVIDER_ENABLED: "true",
      TOMORROWDAO_API_BASE_URL: "https://tomorrowdao.example/api/",
      TOMORROWDAO_AUTH_BASE_URL: "https://tomorrowdao.example/auth/",
      TOMORROWDAO_WRITE_ENABLED_TDVV: "true",
      TOMORROWDAO_TDVV_DAO_CONTRACT: runtimeDaoContracts.dao,
      TOMORROWDAO_TDVV_PROPOSAL_CONTRACT: runtimeDaoContracts.proposal,
      TOMORROWDAO_TDVV_VOTE_CONTRACT: runtimeDaoContracts.vote,
      TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST: runtimeDaoContracts.dao,
      TOMORROWDAO_MAX_VOTE_AMOUNT: "100000000"
    }).tomorrowDao;
    runtimeConfig.fixtureOperations = loadFixtureOperationFoundationConfig({
      FIXTURE_DAO_CREATE_WRITE_ENABLED: "true",
      FIXTURE_TDVV_CAP_RAW: "25000000"
    });
    const viewCalls: string[] = [];
    const sources = composeProductionDaoSources(
      runtimeConfig,
      { AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc/" },
      {
        fetchFn: vi.fn(async () => new Response(JSON.stringify(Buffer.from(descriptorBytes).toString("base64")))),
        contractViewProvider: {
          async viewContract(input) {
            viewCalls.push(input.methodName);
            if (input.methodName === "GetTokenInfo") {
              return {
                symbol: "NYXGOV",
                decimals: 8,
                owner: runtimeDaoCreator,
                issuer: runtimeDaoCreator
              };
            }
            if (input.methodName === "GetBalance") return { balance: "100000000" };
            throw new Error("Unexpected DAO production view");
          }
        },
        aelfNodeAdapter: {
          async getTransactionResult() { throw new Error("not used before send"); }
        }
      }
    );
    if (sources.daoCreateDescriptorSource === undefined || sources.daoFixtureSource === undefined) {
      throw new Error("Production DAO sources were not composed");
    }
    const fixture = await buildDaoCompositionFixture({
      descriptorSource: sources.daoCreateDescriptorSource,
      fixtureSource: sources.daoFixtureSource,
      daoCreateWriteEnabled: true
    });
    try {
      const response = await fixture.app.inject({
        method: "POST",
        url: "/dao/organizations/prepare",
        headers: userHeaders,
        payload: runtimeDaoCreatePayload()
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        operation: "DAO_CREATE",
        to: runtimeDaoContracts.dao,
        preview: { summary: { descriptorHash: runtimeDaoDescriptorHash } }
      });
      expect(viewCalls).toEqual(["GetTokenInfo", "GetBalance"]);
    } finally {
      await fixture.app.close();
      await fixture.bundle.close();
      sources.dispose();
    }
  });

  it("composes the NFT SEED reader for enabled fixture operations and fails closed when disabled", async () => {
    const database = await bootstrapDatabase({ filename: ":memory:" });
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    let disabledApp: Awaited<ReturnType<typeof buildApp>> | undefined;
    const runtimeConfig = productionLikeRuntimeConfig();
    runtimeConfig.domainProviders = runtimeTokenProviderConfig();
    runtimeConfig.fixtureOperations = {
      ...runtimeConfig.fixtureOperations,
      nftSeedQuoteEnabled: true,
      nftSeedWriteEnabled: true,
      capRawByChain: { AELF: "475000000", tDVV: "0" }
    };
    const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
    if (tokenLifecycle === undefined) throw new Error("Runtime Token config is missing");
    const compositionNow = new Date();
    const getTokenSeedQuote = vi.fn(async (_apiBaseUrl: string, symbol: string, tokenType: "FT" | "NFT") => ({
      symbol: tokenType === "NFT" && symbol === "NYXART" ? "NYXART-0" : symbol,
      tokenType,
      status: 0,
      tokenPrice: { symbol: "ELF", amount: "2" },
      expireTime: 1_924_992_000
    }));
    const eforestReadSdk = {
      async getCollection() { throw new Error("not used"); },
      async getItem() { throw new Error("not used"); },
      async getMarketDetail() { throw new Error("not used"); },
      async getPriceQuote() { throw new Error("not used"); },
      getTokenSeedQuote
    };
    const eforestAdapter = new EforestAdapter({
      apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl ?? "",
      sdk: eforestReadSdk,
      tokenLifecycle,
      nftSeedQuoteEnabled: true,
      timeoutMs: runtimeConfig.domainProviders.eforest.timeoutMs,
      circuitFailureThreshold: runtimeConfig.domainProviders.eforest.circuitFailureThreshold,
      circuitOpenMs: runtimeConfig.domainProviders.eforest.circuitOpenMs,
      now: () => compositionNow
    });
    try {
      app = await buildApp({
        runtimeConfig,
        database,
        approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
        providerWorkerClient: createHealthyWorker(),
        eforestAdapter
      });
      await app.ready();

      const enabledResponse = await app.inject({
        method: "GET",
        url: "/nfts/collections/seed-quotes/NYXART-0",
        headers: userHeaders
      });
      expect(enabledResponse.statusCode, enabledResponse.body).toBe(200);
      expect(enabledResponse.json()).toMatchObject({
        assetType: "NFT_COLLECTION",
        providerTokenType: "NFT",
        symbol: "NYXART-0",
        priceSymbol: "ELF"
      });
      expect(getTokenSeedQuote).toHaveBeenCalledWith(expect.any(String), "NYXART", "NFT");

      const disabledRuntimeConfig = {
        ...runtimeConfig,
        fixtureOperations: {
          ...runtimeConfig.fixtureOperations,
          nftSeedQuoteEnabled: false,
          nftSeedWriteEnabled: false,
          capRawByChain: { AELF: "0", tDVV: "0" }
        }
      };
      disabledApp = await buildApp({
        runtimeConfig: disabledRuntimeConfig,
        database,
        approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
        providerWorkerClient: createHealthyWorker(),
        eforestAdapter
      });
      await disabledApp.ready();
      const disabledResponse = await disabledApp.inject({
        method: "GET",
        url: "/nfts/collections/seed-quotes/NYXART-0",
        headers: userHeaders
      });
      expect(disabledResponse.statusCode, disabledResponse.body).toBe(503);
      expect(disabledResponse.json()).toMatchObject({
        error: { code: "NFT_SEED_QUOTE_DISABLED" }
      });
    } finally {
      await disabledApp?.close();
      await app?.close();
      await closeDatabaseClient(database);
    }
  });

  it.each([
    {
      name: "malformed envelope",
      readQuote: async () => ({ code: 50_000, data: null, rawProviderBody: "RAW_PROVIDER_BODY" }),
      expectedStatus: 502,
      expectedCode: "NFT_SEED_QUOTE_PROVIDER_INVALID_RESPONSE",
      retriable: false
    },
    {
      name: "non-2xx provider failure",
      readQuote: async () => {
        throw new Error("eForest HTTP 502 RAW_PROVIDER_BODY /srv/internal/quote.ts:42");
      },
      expectedStatus: 503,
      expectedCode: "NFT_SEED_QUOTE_PROVIDER_UNAVAILABLE",
      retriable: true
    },
    {
      name: "empty provider response",
      readQuote: async () => null,
      expectedStatus: 502,
      expectedCode: "NFT_SEED_QUOTE_PROVIDER_INVALID_RESPONSE",
      retriable: false
    }
  ])("maps $name to a sanitized typed NFT quote error", async ({
    readQuote,
    expectedStatus,
    expectedCode,
    retriable
  }) => {
    const database = await bootstrapDatabase({ filename: ":memory:" });
    const runtimeConfig = productionLikeRuntimeConfig();
    runtimeConfig.domainProviders = runtimeTokenProviderConfig();
    runtimeConfig.fixtureOperations = {
      ...runtimeConfig.fixtureOperations,
      nftSeedQuoteEnabled: true
    };
    const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
    if (tokenLifecycle === undefined) throw new Error("Runtime Token config is missing");
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      const eforestAdapter = new EforestAdapter({
        apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl ?? "",
        sdk: {
          async getCollection() { throw new Error("not used"); },
          async getItem() { throw new Error("not used"); },
          async getMarketDetail() { throw new Error("not used"); },
          async getPriceQuote() { throw new Error("not used"); },
          getTokenSeedQuote: readQuote
        },
        tokenLifecycle,
        nftSeedQuoteEnabled: true,
        timeoutMs: runtimeConfig.domainProviders.eforest.timeoutMs,
        circuitFailureThreshold: runtimeConfig.domainProviders.eforest.circuitFailureThreshold,
        circuitOpenMs: runtimeConfig.domainProviders.eforest.circuitOpenMs
      });
      app = await buildApp({
        runtimeConfig,
        database,
        approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
        providerWorkerClient: createHealthyWorker(),
        eforestAdapter
      });
      await app.ready();

      const response = await app.inject({
        method: "GET",
        url: "/nfts/collections/seed-quotes/NYXART-0",
        headers: userHeaders
      });
      const body = response.json();

      expect(response.statusCode, response.body).toBe(expectedStatus);
      expect(body).toMatchObject({
        ok: false,
        error: { code: expectedCode, retriable }
      });
      expect(JSON.stringify(body)).not.toMatch(/RAW_PROVIDER_BODY|\/srv\/internal|stack|symbol must/iu);
    } finally {
      await app?.close();
      await closeDatabaseClient(database);
    }
  });

  it("does not collapse an injected typed NFT quote failure to INTERNAL_ERROR", async () => {
    const database = await bootstrapDatabase({ filename: ":memory:" });
    const runtimeConfig = productionLikeRuntimeConfig();
    runtimeConfig.domainProviders = runtimeTokenProviderConfig();
    runtimeConfig.fixtureOperations = {
      ...runtimeConfig.fixtureOperations,
      nftSeedQuoteEnabled: true
    };
    const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
    if (tokenLifecycle === undefined) throw new Error("Runtime Token config is missing");
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      const eforestAdapter = new EforestAdapter({
        apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl ?? "",
        sdk: {
          async getCollection() { throw new Error("not used"); },
          async getItem() { throw new Error("not used"); },
          async getMarketDetail() { throw new Error("not used"); },
          async getPriceQuote() { throw new Error("not used"); },
          async getTokenSeedQuote() {
            throw new DomainReadProviderError(
              "eforest",
              "MALFORMED_RESPONSE",
              "symbol must be non-empty text RAW_PROVIDER_BODY",
              { cause: new Error("/srv/internal/provider.ts:42") }
            );
          }
        },
        tokenLifecycle,
        nftSeedQuoteEnabled: true
      });
      app = await buildApp({
        runtimeConfig,
        database,
        approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
        providerWorkerClient: createHealthyWorker(),
        eforestAdapter
      });
      await app.ready();

      const response = await app.inject({
        method: "GET",
        url: "/nfts/collections/seed-quotes/NYXARTA-0",
        headers: userHeaders
      });
      const body = response.json();

      expect(response.statusCode, response.body).toBe(502);
      expect(body).toMatchObject({
        ok: false,
        error: { code: "NFT_SEED_QUOTE_PROVIDER_INVALID_RESPONSE", retriable: false }
      });
      expect(JSON.stringify(body)).not.toMatch(/INTERNAL_ERROR|RAW_PROVIDER_BODY|\/srv\/internal|stack|symbol must/iu);
    } finally {
      await app?.close();
      await closeDatabaseClient(database);
    }
  });

  it("defaults approval configuration to NyxID and validates the complete bounded env contract", () => {
    const runtime = loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/runtime-home" });

    expect(runtime.approval).toEqual({
      provider: "NYXID",
      profileDir: "/tmp/runtime-home/.nyxid/profiles/aelf-gateway-approval",
      requirePush: true,
      timeoutMs: 5_000,
      pollIntervalMs: 5_000,
      pollBatchSize: 50,
      recoveryPageLimit: 5,
      circuitFailureThreshold: 5,
      circuitOpenMs: 30_000,
      expiryGraceMs: 120_000
    });

    for (const [setting, value] of [
      ["GATEWAY_APPROVAL_PROVIDER", "remote"],
      ["NYXID_APPROVAL_TIMEOUT_MS", "999"],
      ["NYXID_APPROVAL_POLL_INTERVAL_MS", "60001"],
      ["NYXID_APPROVAL_POLL_BATCH_SIZE", "0"],
      ["NYXID_APPROVAL_RECOVERY_PAGE_LIMIT", "21"],
      ["NYXID_APPROVAL_CIRCUIT_FAILURE_THRESHOLD", "51"],
      ["NYXID_APPROVAL_CIRCUIT_OPEN_MS", "999"],
      ["NYXID_APPROVAL_EXPIRY_GRACE_MS", "300001"],
      ["NYXID_APPROVAL_REQUIRE_PUSH", "yes"],
      ["NYXID_APPROVAL_ACCESS_TOKEN", "forbidden"],
      ["NYXID_APPROVAL_PROFILE_CONTENT", "forbidden"]
    ] as const) {
      expect(() => loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/runtime-home", [setting]: value }))
        .toThrow(setting);
    }
  });

  it("routes governed DAO create through the concrete descriptor composition", async () => {
    const descriptorBytes = await reviewedDaoDescriptorBytes();
    const descriptorSource: DaoCreateDescriptorSource = {
      readCurrentDescriptor: vi.fn(async () => ({ descriptorBytes }))
    };
    const fixtureReader = runtimeDaoFixtureReader();
    const fixture = await buildDaoCompositionFixture({
      descriptorSource,
      fixtureReader,
      daoCreateWriteEnabled: true
    });
    try {
      const response = await fixture.app.inject({
        method: "POST",
        url: "/dao/organizations/prepare",
        headers: userHeaders,
        payload: runtimeDaoCreatePayload()
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        operation: "DAO_CREATE",
        chainId: "tDVV",
        from: runtimeDaoCreator,
        to: runtimeDaoContracts.dao,
        preview: {
          summary: {
            governanceMechanism: "REFERENDUM",
            voteMechanism: "TOKEN_BALLOT",
            proposalTokenAmount: "100000000",
            voteTokenAmount: "100000000",
            descriptorHash: runtimeDaoDescriptorHash
          }
        }
      });
      expect(descriptorSource.readCurrentDescriptor).toHaveBeenCalledOnce();
      expect(fixtureReader.getGovernanceTokenFixture).toHaveBeenCalledOnce();
    } finally {
      await fixture.app.close();
      await fixture.bundle.close();
    }
  });

  it.each([
    ["descriptor source", false, true, true],
    ["fixture reader", true, false, true],
    ["enabled fixture config", true, true, false]
  ] as const)("degrades DAO writes when %s is absent while DAO reads remain available", async (
    _missing,
    includeSource,
    includeReader,
    daoCreateWriteEnabled
  ) => {
    const descriptorBytes = await reviewedDaoDescriptorBytes();
    const fixture = await buildDaoCompositionFixture({
      ...(includeSource
        ? { descriptorSource: { readCurrentDescriptor: vi.fn(async () => ({ descriptorBytes })) } }
        : {}),
      ...(includeReader ? { fixtureReader: runtimeDaoFixtureReader() } : {}),
      daoCreateWriteEnabled
    });
    try {
      const write = await fixture.app.inject({
        method: "POST",
        url: "/dao/organizations/prepare",
        headers: userHeaders,
        payload: runtimeDaoCreatePayload()
      });
      expect(write.statusCode, write.body).toBe(503);
      expect(write.json()).toMatchObject({ error: { code: "DAO_WRITE_NOT_READY" } });

      const read = await fixture.app.inject({
        method: "GET",
        url: "/dao/network/proposals?chainId=tDVV",
        headers: userHeaders
      });
      expect(read.statusCode, read.body).toBe(200);
      expect(read.json()).toMatchObject({ ok: true, proposals: { items: [], total: 0 } });
    } finally {
      await fixture.app.close();
      await fixture.bundle.close();
    }
  });

  it("uses the 0600 external Token cap and concrete node/view prerequisites through buildApp", async () => {
    const directory = await mkdtemp(join(tmpdir(), "runtime-token-budget-"));
    const authorizationFile = join(directory, "authorizations.json");
    const database = await bootstrapDatabase({ filename: ":memory:" });
    const repositories = createSqliteRepositoryBundle(database);
    const contractViews: string[] = [];
    const nodeTransactions: string[] = [];
    const purchaseTxId = "1".repeat(64);
    const tokenNow = new Date("2030-01-01T00:00:00.000Z");
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await writeFile(
        authorizationFile,
        JSON.stringify({ schemaVersion: 1, authorizations: [] }),
        { mode: 0o600 }
      );
      await chmod(authorizationFile, 0o600);
      await repositories.walletRepository.create({
        id: "runtime-token-wallet",
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        walletType: "EOA",
        baseAddress: tokenOwnerAelf,
        aelfAddress: tokenOwnerAelf,
        tdvvAddress: tokenOwnerTdvv,
        storageRef: "runtime-token-wallet-ref",
        active: true,
        createdAt: new Date()
      });

      const runtimeConfig = productionLikeRuntimeConfig();
      runtimeConfig.domainProviders = runtimeTokenProviderConfig();
      runtimeConfig.tokenBudgetAuthorization = {
        filePath: authorizationFile,
        maxFileBytes: 65_536
      };
      const tokenLifecycle = runtimeConfig.domainProviders.eforest.token;
      if (tokenLifecycle === undefined) throw new Error("Runtime Token config is missing");
      const tokenQuoteSdk = {
        async getCollection() { throw new Error("not used"); },
        async getItem() { throw new Error("not used"); },
        async getMarketDetail() { throw new Error("not used"); },
        async getPriceQuote() { throw new Error("not used"); },
        async getTokenSeedQuote(_baseUrl: string, symbol: string) {
          return {
            symbol,
            tokenType: "FT",
            status: 0,
            tokenPrice: { symbol: "ELF", amount: "2" }
          };
        }
      };
      app = await buildApp({
        runtimeConfig,
        database,
        approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
        providerWorkerClient: createHealthyWorker(),
        eforestAdapter: new EforestAdapter({
          apiBaseUrl: runtimeConfig.domainProviders.eforest.apiBaseUrl ?? "",
          sdk: tokenQuoteSdk,
          tokenLifecycle,
          timeoutMs: runtimeConfig.domainProviders.eforest.timeoutMs,
          circuitFailureThreshold:
            runtimeConfig.domainProviders.eforest.circuitFailureThreshold,
          circuitOpenMs: runtimeConfig.domainProviders.eforest.circuitOpenMs,
          now: () => tokenNow
        }),
        tokenLifecycleNow: () => tokenNow,
        contractViewProvider: {
          async viewContract(input) {
            contractViews.push(`${input.chainId}:${input.methodName}`);
            if (input.methodName === "GetAllowance") return { allowance: "200000000" };
            if (input.methodName === "GetBalance") {
              return { balance: input.params.symbol === "ELF" ? "200000000" : "1" };
            }
            if (input.methodName === "GetTokenInfo") {
              const symbol = String(input.params.symbol);
              return symbol === "ELF"
                ? { symbol, decimals: 8, totalSupply: "1000000000", supply: "1" }
                : { symbol, decimals: 0, totalSupply: "1", supply: "1" };
            }
            throw new Error(`Unexpected Token view ${input.methodName}`);
          }
        },
        aelfNodeAdapter: {
          async getTransactionResult(input) {
            nodeTransactions.push(input.txId);
            return {
              chainId: "AELF",
              txId: input.txId,
              status: "CONFIRMED",
              from: tokenOwnerAelf,
              to: tokenSymbolRegister,
              rawDetails: {
                Logs: [{
                  Name: "SeedCreated",
                  Indexed: [Buffer.from("\u000aSEED-321", "utf8").toString("base64")],
                  NonIndexed: ""
                }]
              }
            };
          }
        }
      });
      await app.ready();

      const quoteResponse = await app.inject({
        method: "GET",
        url: "/tokens/seeds/quote?symbol=AGENT",
        headers: userHeaders
      });
      expect(quoteResponse.statusCode).toBe(200);
      const quote = quoteResponse.json<{
        quoteId: string;
        contractSetHash: string;
        expiresAt: string;
      }>();
      const repeatedQuote = await app.inject({
        method: "GET",
        url: "/tokens/seeds/quote?symbol=AGENT",
        headers: userHeaders
      });
      expect(repeatedQuote.json()).toEqual(quoteResponse.json());
      await writeFile(
        authorizationFile,
        `${JSON.stringify({
          schemaVersion: 1,
          authorizations: [{
            authorizationId: "runtime-token-authorization",
            ownerNyxUserId: userHeaders["x-nyxid-user-id"],
            walletId: "runtime-token-wallet",
            status: "APPROVED",
            quoteId: quote.quoteId,
            contractSetHash: quote.contractSetHash,
            paymentAmount: "2",
            approvedCap: "3",
            projectedExposure: "2.3",
            expectedFee: "0.1",
            reserve: "0.2",
            expectedPrerequisiteCount: 1,
            expiresAt: quote.expiresAt
          }]
        })}\n`,
        { mode: 0o600 }
      );
      await chmod(authorizationFile, 0o600);

      const purchaseResponse = await app.inject({
        method: "POST",
        url: "/tokens/seeds/purchase/prepare",
        headers: userHeaders,
        payload: {
          walletId: "runtime-token-wallet",
          chainId: "AELF",
          symbol: "AGENT",
          issueTo: tokenIssueTo,
          quoteId: quote.quoteId,
          maximumPayment: "2.5",
          tokenBudget: {
            authorizationId: "runtime-token-authorization",
            approvedCap: "3",
            projectedExposure: "2.3",
            expectedFee: "0.1",
            reserve: "0.2",
            expectedPrerequisiteCount: 1,
            expiresAt: quote.expiresAt
          },
          idempotencyKey: "runtime-token-purchase"
        }
      });
      expect(purchaseResponse.statusCode, purchaseResponse.body).toBe(201);
      const purchase = purchaseResponse.json<{ prepareId: string; approvalId: string }>();
      expect(purchaseResponse.json()).not.toHaveProperty("walletId");
      const purchaseIntent = await repositories.txIntentRepository.getByOwner(
        userHeaders["x-nyxid-user-id"],
        purchase.prepareId
      );
      if (purchaseIntent === undefined) throw new Error("Runtime Token purchase was not persisted");
      await repositories.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        approvalId: purchase.approvalId,
        decision: "APPROVE",
        decidedAt: new Date()
      });
      await repositories.txDispatchRepository.create({
        prepareId: purchase.prepareId,
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        walletId: "runtime-token-wallet",
        walletType: "EOA",
        operation: "TOKEN_SEED_PURCHASE",
        chainId: "AELF",
        payloadHash: purchaseIntent.payloadHash,
        workerDispatchRef: "runtime_dispatch_ref",
        claimedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      await repositories.txDispatchRepository.transition(
        userHeaders["x-nyxid-user-id"],
        purchase.prepareId,
        {
          expectedStates: ["CLAIMED"],
          state: "SIGNED",
          txId: purchaseTxId,
          signedDigest: "f".repeat(64),
          signedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      );
      await repositories.txDispatchRepository.transition(
        userHeaders["x-nyxid-user-id"],
        purchase.prepareId,
        {
          expectedStates: ["SIGNED"],
          state: "SUBMITTED",
          submittedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      );
      await repositories.txIntentRepository.updateStatus(
        userHeaders["x-nyxid-user-id"],
        purchase.prepareId,
        { status: "CONFIRMED", txId: purchaseTxId, updatedAt: new Date() }
      );

      const createResponse = await app.inject({
        method: "POST",
        url: "/tokens/create/prepare",
        headers: userHeaders,
        payload: {
          walletId: "runtime-token-wallet",
          chainId: "AELF",
          purchasePrepareId: purchase.prepareId,
          symbol: "AGENT",
          tokenName: "Agent Token",
          totalSupply: "1000",
          decimals: 8,
          issuer: tokenOwnerTdvv,
          targetIssueChain: "tDVV",
          isBurnable: true,
          externalInformation: { website: "https://example.invalid/token" },
          idempotencyKey: "runtime-token-create"
        }
      });
      const persistedCreate = await repositories.txIntentRepository.findByIdempotencyKey(
        userHeaders["x-nyxid-user-id"],
        "runtime-token-create"
      );
      expect(
        createResponse.statusCode,
        `${createResponse.body}; persisted=${persistedCreate?.id ?? "none"}; node=${nodeTransactions.join(",")}; views=${contractViews.join(",")}`
      ).toBe(201);
      expect(createResponse.json()).toMatchObject({
        operation: "TOKEN_CREATE",
        stage: "TARGET"
      });
      expect(nodeTransactions).toEqual([purchaseTxId]);
      expect(contractViews).toEqual(expect.arrayContaining([
        "AELF:GetAllowance",
        "AELF:GetTokenInfo",
        "AELF:GetBalance"
      ]));
      expect(contractViews.join(" ")).not.toMatch(/Buy|CreateToken|ForwardCall|Issue|save|sync/iu);
      const tokenAudits = await repositories.auditEventRepository.listForAdmin({
        limit: 10
      });
      expect(tokenAudits.filter(({ operationId }) => operationId.startsWith("prepareAelfToken")))
        .toEqual(expect.arrayContaining([
          expect.objectContaining({ walletId: null, chainId: "AELF", riskLevel: "HIGH" })
        ]));
      expect(JSON.stringify(tokenAudits)).not.toMatch(
        /runtime-token-wallet|ELF_[A-Z]{48}_(?:AELF|tDVV)|proxyAccountHash/iu
      );
    } finally {
      await app?.close();
      await closeDatabaseClient(database);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("production-composes issue prepare and send through fresh official create/proxy evidence", async () => {
    const harness = await openRuntimeIssueHarness();
    try {
      const preparedResponse = await prepareRuntimeIssue(harness, "runtime-issue-happy");
      expect(preparedResponse.statusCode, preparedResponse.body).toBe(201);
      const prepared = preparedResponse.json<{ prepareId: string; approvalId: string }>();
      expect(harness.nodeTransactions).toEqual([runtimeIssueCreateTxId]);
      expect(harness.proxyAddressBytes).toEqual([Buffer.alloc(32, 13)]);

      await harness.repositories.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        approvalId: prepared.approvalId,
        decision: "APPROVE",
        decidedAt: runtimeIssueNow
      });
      const sent = await harness.app.inject({
        method: "POST",
        url: "/tokens/issues/send",
        headers: userHeaders,
        payload: { prepareId: prepared.prepareId }
      });

      expect([200, 202], sent.body).toContain(sent.statusCode);
      expect(harness.nodeTransactions).toEqual([
        runtimeIssueCreateTxId,
        runtimeIssueCreateTxId
      ]);
      expect(harness.proxyAddressBytes).toEqual([
        Buffer.alloc(32, 13),
        Buffer.alloc(32, 13)
      ]);
      expect(harness.workerRequests.filter((method) => method === "prepareDispatch"))
        .toHaveLength(1);
      expect(harness.workerRequests.filter((method) => method === "submitDispatch"))
        .toHaveLength(1);
      await expect(
        harness.repositories.txDispatchRepository.getByOwner(
          userHeaders["x-nyxid-user-id"],
          prepared.prepareId
        )
      ).resolves.toMatchObject({ state: "SUBMITTED", operation: "TOKEN_ISSUE" });
    } finally {
      await harness.close();
    }
  });

  it.each([
    "wrong-owner",
    "wrong-address",
    "wrong-hash",
    "wrong-method",
    "wrong-input"
  ] as const)(
    "keeps production-composed issue %s evidence at zero claim/sign/submit",
    async (variant) => {
      const harness = await openRuntimeIssueHarness(variant);
      try {
        const response = await prepareRuntimeIssue(harness, `runtime-issue-${variant}`);

        expect(response.statusCode, response.body).toBe(503);
        expect(response.json().error.code).toBe("TOKEN_EXTERNAL_PREREQUISITE_BLOCKED");
        await expect(
          harness.repositories.txIntentRepository.findByIdempotencyKey(
            userHeaders["x-nyxid-user-id"],
            `runtime-issue-${variant}`
          )
        ).resolves.toBeUndefined();
        expect(harness.workerRequests).not.toContain("prepareDispatch");
        expect(harness.workerRequests).not.toContain("submitDispatch");
        expect(await harness.database.get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM tx_dispatches WHERE operation = 'TOKEN_ISSUE'"
        )).toEqual({ count: 0 });
      } finally {
        await harness.close();
      }
    }
  );

  it("re-resolves production issue evidence immediately before dispatch and blocks drift", async () => {
    const harness = await openRuntimeIssueHarness();
    try {
      const preparedResponse = await prepareRuntimeIssue(harness, "runtime-issue-drift");
      expect(preparedResponse.statusCode, preparedResponse.body).toBe(201);
      const prepared = preparedResponse.json<{ prepareId: string; approvalId: string }>();
      await harness.repositories.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        approvalId: prepared.approvalId,
        decision: "APPROVE",
        decidedAt: runtimeIssueNow
      });
      harness.state.variant = "hash-drift";

      const sent = await harness.app.inject({
        method: "POST",
        url: "/tokens/issues/send",
        headers: userHeaders,
        payload: { prepareId: prepared.prepareId }
      });

      expect(sent.statusCode, sent.body).toBe(409);
      expect(sent.json().error.code).toBe("TOKEN_PREREQUISITE_INTEGRITY");
      expect(harness.proxyAddressBytes).toHaveLength(2);
      expect(harness.workerRequests).not.toContain("prepareDispatch");
      expect(harness.workerRequests).not.toContain("submitDispatch");
      await expect(
        harness.repositories.txDispatchRepository.getByOwner(
          userHeaders["x-nyxid-user-id"],
          prepared.prepareId
        )
      ).resolves.toBeUndefined();
    } finally {
      await harness.close();
    }
  });

  it.each(["delivery", "refresh"] as const)(
    "keeps Token send on NyxID with zero claim/sign/broadcast when real %s fails",
    async (failurePoint) => {
      const database = await bootstrapDatabase({ filename: ":memory:" });
      const repositories = createSqliteRepositoryBundle(database);
      const ownerNyxUserId = userHeaders["x-nyxid-user-id"];
      const walletId = `runtime-nyx-token-${failurePoint}`;
      const expiresAt = "2030-01-01T00:05:00.000Z";
      const externalExpiresAt = "2030-01-01T00:04:00.000Z";
      const quoteId = "b".repeat(64);
      const contractSetHash = "a".repeat(64);
      const authorizationId = `runtime-nyx-budget-${failurePoint}`;
      const workerRequests: string[] = [];
      let approvalRuntime:
        | Pick<CreateApprovalDeliveryWorkerOptions, "repository" | "service" | "leaseOwner">
        | undefined;
      let app: Awaited<ReturnType<typeof buildApp>> | undefined;
      try {
        await repositories.walletRepository.create({
          id: walletId,
          ownerNyxUserId,
          walletType: "EOA",
          baseAddress: tokenOwnerAelf,
          aelfAddress: tokenOwnerAelf,
          tdvvAddress: tokenOwnerTdvv,
          storageRef: `runtime-nyx-wallet-ref-${failurePoint}`,
          active: true,
          createdAt: "2030-01-01T00:00:00.000Z"
        });
        const nyxProvider: ApprovalProvider = {
          kind: "NYXID",
          async prepareDelivery(context) {
            return createApprovalDeliveryProjection(context);
          },
          async refreshDecision() {
            return { status: "PENDING", channel: "unknown" };
          },
          async readReadiness() {
            return { kind: "NYXID", status: "ready", reasons: [] };
          }
        };
        const prepared = await new DomainIntentService(repositories.unitOfWork, {
          selectApprovalProvider: () => nyxProvider,
          now: () => new Date("2030-01-01T00:00:00.000Z")
        }).prepare({
          ownerNyxUserId,
          walletId,
          chainId: "AELF",
          fromAddress: tokenOwnerAelf,
          toAddress: tokenSymbolRegister,
          kind: "TOKEN_SEED_PURCHASE",
          idempotencyKey: `runtime-nyx-token-${failurePoint}`,
          workflowId: `runtime-nyx-workflow-${failurePoint}`,
          workflowStage: "TARGET",
          payload: {
            contract: tokenSymbolRegister,
            method: "Buy",
            contractInput: { symbol: "AGENT", issueTo: tokenIssueTo },
            symbol: "AGENT",
            priceSymbol: "ELF",
            paymentAmount: "2",
            paymentDecimals: 8,
            maxPayment: "2.5",
            issueTo: tokenIssueTo,
            quoteId,
            quotedAt: "2030-01-01T00:00:00.000Z",
            quoteExpiresAt: expiresAt,
            contractSetHash,
            paymentApprovalPrepareId: null
          },
          summary: {
            action: "TOKEN_SEED_PURCHASE",
            walletId,
            workflowId: `runtime-nyx-workflow-${failurePoint}`,
            symbol: "AGENT",
            issueTo: tokenIssueTo,
            paymentAmount: "2",
            quoteId,
            contractSetHash,
            budgetReference: authorizationId,
            approvedTokenCap: "3",
            projectedExposure: "2.3",
            expectedFee: "0.1",
            reserve: "0.2",
            expectedPrerequisiteCount: 1,
            budgetExpiresAt: expiresAt,
            prerequisitePrepareId: null,
            deadline: expiresAt
          },
          approvalEvidence: {
            symbol: "AGENT",
            priceSymbol: "ELF",
            paymentAmount: "2",
            maxPayment: "2.5",
            issueTo: tokenIssueTo,
            quoteId,
            quoteExpiresAt: expiresAt,
            contractSetHash,
            paymentApprovalPrepareId: "NONE"
          },
          providerSnapshot: createProviderSnapshot({
            provider: "eforest",
            packageVersion: "0.4.3",
            chainId: "AELF",
            contracts: {
              multiToken: tokenMultiTokenAelf,
              symbolRegister: tokenSymbolRegister,
              tokenAdapter
            },
            observedAt: "2030-01-01T00:00:00.000Z",
            expiresAt,
            quote: {
              quoteId,
              contractSetHash,
              maxPayment: "2.5",
              symbol: "AGENT",
              tokenType: "FT",
              status: "AVAILABLE",
              priceSymbol: "ELF",
              priceAmount: "2",
              quotedAt: "2030-01-01T00:00:00.000Z",
              expiresAt
            }
          }),
          riskLevel: "HIGH",
          expiresAt
        });
        const queued = await repositories.externalApprovalDeliveryRepository.getByApproval(
          ownerNyxUserId,
          prepared.approval.id
        );
        if (queued === undefined) throw new Error("Nyx Token delivery was not persisted");

        const approvalSession: NyxApprovalSession = {
          async load() { throw new Error("not used"); },
          async refresh() { throw new Error("not used"); },
          async proveOwner() { throw new Error("not used"); },
          async readReadiness() {
            return {
              status: "ready",
              push: { required: true, enabled: true, registered: true }
            };
          },
          async createApproval() {
            throw new Error("private Nyx delivery failure");
          },
          async listApprovalRequests() {
            return { requests: [], total: 0, page: 1, perPage: 10 };
          },
          async getApprovalStatus() {
            throw new Error("private Nyx refresh failure");
          }
        };
        const worker: ProviderWorkerRpc = {
          async request(request) {
            workerRequests.push(request.method);
            if (request.method !== "health") {
              throw new Error("Token worker must not be reached");
            }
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
        };
        app = await buildApp({
          config: testGatewayConfig(),
          identityConfig: { mode: "trusted_headers", adminSubjectIds: new Set<string>() },
          writeMode: "enabled",
          database,
          domainProviderConfig: runtimeTokenProviderConfig(),
          approvalProviderConfig: nyxApprovalConfig(),
          approvalSession,
          approvalNow: () => Date.parse("2030-01-01T00:00:03.000Z"),
          approvalDeliveryWorkerFactory(options) {
            approvalRuntime = options;
            return lifecycleWorker([]);
          },
          providerWorkerClient: worker,
          tokenBudgetAuthorizer: {
            async getAuthorization(input) {
              return {
                authorizationId: input.authorizationId,
                ownerNyxUserId: input.ownerNyxUserId,
                walletId: input.walletId,
                status: "APPROVED",
                quoteId,
                contractSetHash,
                paymentAmount: "2",
                approvedCap: "3",
                projectedExposure: "2.3",
                expectedFee: "0.1",
                reserve: "0.2",
                expectedPrerequisiteCount: 1,
                expiresAt
              };
            }
          },
          tokenLifecycleChainReader: {
            async getAllowance() { throw new Error("not used"); },
            async getBalance() { throw new Error("not used"); },
            async getTokenInfo() { throw new Error("not used"); }
          },
          tokenLifecycleNow: () => new Date("2030-01-01T00:00:03.000Z")
        });
        await app.ready();
        if (approvalRuntime === undefined) throw new Error("Nyx approval runtime was not composed");

        if (failurePoint === "delivery") {
          const claim = await approvalRuntime.repository.claim({
            ownerNyxUserId,
            deliveryId: queued.id,
            leaseOwner: approvalRuntime.leaseOwner,
            leaseExpiresAt: "2030-01-01T00:00:30.000Z",
            now: "2030-01-01T00:00:01.000Z"
          });
          if (claim.outcome !== "CLAIMED") throw new Error("Nyx delivery claim did not win");
          await expect(approvalRuntime.service.processClaimedDelivery(claim.delivery)).resolves
            .toMatchObject({ outcome: "RETRY_SCHEDULED" });
        } else {
          const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
            ownerNyxUserId,
            deliveryId: queued.id,
            leaseOwner: "runtime-nyx-delivery",
            leaseExpiresAt: "2030-01-01T00:00:30.000Z",
            now: "2030-01-01T00:00:01.000Z"
          });
          if (deliveryClaim.outcome !== "CLAIMED") throw new Error("Nyx delivery claim did not win");
          await repositories.externalApprovalDeliveryRepository.markDelivered({
            ownerNyxUserId,
            deliveryId: queued.id,
            leaseOwner: "runtime-nyx-delivery",
            leaseVersion: deliveryClaim.delivery.leaseVersion,
            nyxRequestId: "runtime-nyx-request",
            externalExpiresAt,
            checkedAt: "2030-01-01T00:00:01.000Z"
          });
          const decisionClaim = await repositories.externalApprovalDeliveryRepository.claimDecision({
            ownerNyxUserId,
            deliveryId: queued.id,
            leaseOwner: "runtime-nyx-decision",
            leaseExpiresAt: "2030-01-01T00:00:30.000Z",
            now: "2030-01-01T00:00:02.000Z"
          });
          if (decisionClaim.outcome !== "CLAIMED") throw new Error("Nyx decision claim did not win");
          await repositories.unitOfWork.applyExternalDecision({
            ownerNyxUserId,
            deliveryId: queued.id,
            decision: "APPROVED",
            decidedAt: "2030-01-01T00:00:02.000Z",
            checkedAt: "2030-01-01T00:00:02.000Z",
            decisionChannel: "mobile",
            leaseOwner: "runtime-nyx-decision",
            leaseVersion: decisionClaim.delivery.leaseVersion,
            nyxRequestId: "runtime-nyx-request",
            subjectId: queued.subjectId,
            authorizationHash: queued.authorizationHash,
            toolName: queued.toolName,
            toolCallId: queued.toolCallId
          });
        }

        const response = await app.inject({
          method: "POST",
          url: "/tokens/seeds/purchase/send",
          headers: userHeaders,
          payload: { prepareId: prepared.intent.id }
        });
        expect(response.statusCode).toBe(failurePoint === "delivery" ? 409 : 503);
        expect(response.json().error.code).toBe(
          failurePoint === "delivery"
            ? "TOKEN_APPROVAL_REQUIRED"
            : "APPROVAL_PROVIDER_UNAVAILABLE"
        );
        expect(response.body).not.toContain("private Nyx");
        await expect(
          repositories.txDispatchRepository.getByOwner(ownerNyxUserId, prepared.intent.id)
        ).resolves.toBeUndefined();
        const approval = await repositories.approvalEventRepository.getByTxIntentId(
          prepared.intent.id
        );
        expect(approval).toMatchObject({
          provider: "NYXID",
          channel: "NYXID",
          status: failurePoint === "delivery" ? "PENDING" : "APPROVED"
        });
        const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(
          ownerNyxUserId,
          prepared.approval.id
        );
        expect(delivery).toMatchObject({ provider: "NYXID" });
        expect(await database.get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM approval_events WHERE tx_intent_id = ? AND provider = 'LOCAL'",
          [prepared.intent.id]
        )).toEqual({ count: 0 });
        expect(workerRequests).not.toContain("prepareDispatch");
        expect(workerRequests).not.toContain("submitDispatch");
      } finally {
        await app?.close();
        await closeDatabaseClient(database);
      }
    },
    30_000
  );

  it("starts one Nyx delivery worker after readiness and drains it exactly once on close", async () => {
    const calls: string[] = [];
    const worker = lifecycleWorker(calls);
    const app = await buildApp({
      config: testGatewayConfig(),
      approvalProviderConfig: nyxApprovalConfig(),
      approvalDeliveryWorkerFactory: () => {
        calls.push("factory");
        return worker;
      }
    });
    apps.push(app);

    expect(calls).toEqual(["factory"]);
    await app.ready();
    await app.ready();
    expect(calls).toEqual(["factory", "run"]);

    await app.close();
    await app.close();
    expect(calls).toEqual(["factory", "run", "stop"]);
  });

  it("projects persisted Nyx delivery state through the production buildApp approval route", async () => {
    const database = await bootstrapDatabase({ filename: ":memory:" });
    const repositories = createSqliteRepositoryBundle(database);
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      const expiresAt = "2030-01-01T00:05:00.000Z";
      const digest = "a".repeat(64);
      await repositories.walletRepository.create({
        id: "runtime-wallet",
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        walletType: "EOA",
        baseAddress: "RUNTIMEWALLETBASE",
        aelfAddress: "ELF_RUNTIMEWALLETBASE_AELF",
        tdvvAddress: "ELF_RUNTIMEWALLETBASE_tDVV",
        storageRef: "runtime-wallet-ref",
        active: true,
        createdAt: "2030-01-01T00:00:00.000Z"
      });
      const provider: ApprovalProvider = {
        kind: "NYXID",
        async prepareDelivery(context) {
          return createApprovalDeliveryProjection(context);
        },
        async refreshDecision() {
          return { status: "PENDING", channel: "unknown" };
        },
        async readReadiness() {
          return { kind: "NYXID", status: "ready", reasons: [] };
        }
      };
      const prepared = await new DomainIntentService(repositories.unitOfWork, {
        selectApprovalProvider: () => provider,
        now: () => new Date("2030-01-01T00:00:00.000Z")
      }).prepare({
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        walletId: "runtime-wallet",
        chainId: "tDVV",
        fromAddress: "ELF_RUNTIME_FROM_tDVV",
        toAddress: "ELF_RUNTIME_DAO_tDVV",
        kind: "DAO_VOTE",
        idempotencyKey: "runtime-nyx-delivery-projection",
        workflowStage: "TARGET",
        payload: {
          daoId: digest,
          proposalId: digest,
          votingItemId: digest,
          option: "APPROVE",
          voteAmount: "5",
          votingToken: "ELF",
          voteContract: "ELF_RUNTIME_DAO_tDVV",
          expiry: expiresAt
        },
        summary: { action: "CAST_DAO_VOTE", expiry: expiresAt },
        approvalEvidence: {
          daoId: `dao:${digest}`,
          proposalId: `proposal:${digest}`,
          votingItemId: `voting-item:${digest}`,
          choice: "APPROVE",
          amount: "5",
          token: "ELF",
          voteContract: "ELF_RUNTIME_DAO_tDVV",
          expiry: expiresAt
        },
        providerSnapshot: createProviderSnapshot({
          provider: "tomorrowdao",
          packageVersion: "0.2.0",
          chainId: "tDVV",
          contracts: { vote: "ELF_RUNTIME_DAO_tDVV" },
          observedAt: "2030-01-01T00:00:00.000Z",
          expiresAt,
          simulation: { canVote: true }
        }),
        riskLevel: "HIGH",
        expiresAt,
        createdAt: "2030-01-01T00:00:00.000Z"
      });
      const queued = await repositories.externalApprovalDeliveryRepository.getByApproval(
        userHeaders["x-nyxid-user-id"],
        prepared.approval.id
      );
      expect(queued).toBeDefined();
      const claimed = await repositories.externalApprovalDeliveryRepository.claim({
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        deliveryId: queued?.id ?? "",
        leaseOwner: "runtime-delivery-worker",
        leaseExpiresAt: "2030-01-01T00:00:30.000Z",
        now: "2030-01-01T00:00:01.000Z"
      });
      expect(claimed.outcome).toBe("CLAIMED");
      if (claimed.outcome !== "CLAIMED") throw new Error("Expected claimed Nyx delivery");
      const externalExpiresAt = "2030-01-01T00:04:00.000Z";
      await repositories.externalApprovalDeliveryRepository.markDelivered({
        ownerNyxUserId: userHeaders["x-nyxid-user-id"],
        deliveryId: claimed.delivery.id,
        leaseOwner: "runtime-delivery-worker",
        leaseVersion: claimed.delivery.leaseVersion,
        nyxRequestId: "runtime-request-not-public",
        externalExpiresAt,
        checkedAt: "2030-01-01T00:00:02.000Z"
      });

      app = await buildApp({
        config: testGatewayConfig(),
        identityConfig: { mode: "trusted_headers", adminSubjectIds: new Set<string>() },
        database,
        approvalProviderConfig: nyxApprovalConfig(),
        approvalDeliveryWorkerFactory: () => lifecycleWorker([]),
        approvalNow: () => Date.parse("2030-01-01T00:00:03.000Z")
      });
      await app.ready();

      const response = await app.inject({
        method: "GET",
        url: `/approvals/${prepared.approval.id}`,
        headers: userHeaders
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        approvalId: prepared.approval.id,
        provider: "NYXID",
        deliveryStatus: "DELIVERED",
        externalExpiresAt
      });
      expect(response.json()).not.toHaveProperty("approvalUrl");
      expect(response.body).not.toContain("runtime-request-not-public");
    } finally {
      await app?.close();
      await closeDatabaseClient(database);
    }
  });

  it("marks a once-healthy poller stale from the configured interval using an injected clock", async () => {
    let now = 10_000;
    const app = await buildApp({
      config: testGatewayConfig(),
      identityConfig: { mode: "trusted_headers", adminSubjectIds: new Set(["runtime-admin"]) },
      approvalProviderConfig: nyxApprovalConfig(),
      approvalNow: () => now,
      approvalDeliveryWorkerFactory: () => lifecycleWorker([])
    });
    apps.push(app);
    await app.ready();
    now += nyxApprovalConfig().pollIntervalMs + 1;

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: adminHeaders
    });

    expect(response.json().approvalProvider).toMatchObject({
      poller: { status: "degraded", freshness: "stale" },
      writeReady: false,
      remediationCodes: expect.arrayContaining(["APPROVAL_POLLER_STALE"])
    });
  });

  it("degrades write readiness when governed projector coverage is incomplete", async () => {
    const app = await buildApp({
      config: testGatewayConfig(),
      identityConfig: { mode: "trusted_headers", adminSubjectIds: new Set(["runtime-admin"]) },
      approvalProviderConfig: nyxApprovalConfig(),
      approvalProjectorOperations: [],
      approvalDeliveryWorkerFactory: () => lifecycleWorker([])
    });
    apps.push(app);
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: adminHeaders
    });

    expect(response.json().approvalProvider).toMatchObject({
      writeReady: false,
      remediationCodes: expect.arrayContaining(["APPROVAL_PROJECTOR_COVERAGE_INCOMPLETE"])
    });
  });

  it("records worker delivery, decision, ambiguity, and propagation metrics with closed labels", async () => {
    const app = await buildApp({
      config: testGatewayConfig(),
      approvalProviderConfig: nyxApprovalConfig(),
      approvalDeliveryWorkerFactory: () => ({
        enabled: true,
        async runOnce() {
          return [
            { outcome: "DELIVERED" as const },
            { outcome: "APPROVED" as const },
            { outcome: "AMBIGUOUS" as const }
          ];
        },
        async stop() {}
      })
    });
    apps.push(app);
    await app.ready();

    expect(app.metrics.snapshot()).toMatchObject({
      counters: expect.arrayContaining([
        expect.objectContaining({ name: "approval_delivery_attempt_total", labels: { outcome: "delivered" } }),
        expect.objectContaining({ name: "approval_decision_sync_total", labels: { status: "approved" } }),
        expect.objectContaining({ name: "approval_ambiguous_total", labels: {} })
      ]),
      durations: expect.arrayContaining([
        expect.objectContaining({ name: "approval_decision_propagation_ms", labels: { status: "approved" } })
      ])
    });
  });

  it.each([
    ["mobile", "APPROVED", "NYXID:MOBILE_PUSH:APPROVED"],
    ["web", "REJECTED", "NYXID:WEB_CONSOLE:REJECTED"],
    ["unknown", "PENDING", "NYXID:UNKNOWN:PENDING"]
  ] as const)(
    "audits persisted %s decision evidence after the operation",
    async (channel, decision, expectedCode) => {
      const fixture = await observedApprovalServiceFixture({
        externalDecisionChannel: channel,
        externalDecision: decision
      });

      await expect(fixture.service.processClaimedDecision({
        ...approvalDeliveryFixture(),
        status: "QUEUED"
      })).resolves.toEqual({ outcome: "SKIPPED" });

      expect(fixture.repository.getByOwner).toHaveBeenCalledWith("runtime-owner", "runtime-delivery");
      expect(fixture.auditInputs).toEqual([
        expect.objectContaining({
          operationId: "syncNyxApprovalDecision",
          errorCode: expectedCode,
          status: "SUCCESS"
        })
      ]);
      expect(JSON.stringify(fixture.auditInputs)).not.toContain("runtime-nyx-request");
    }
  );

  it("fails refreshDecisionForSend closed when persisted runtime audit cannot be written", async () => {
    const fixture = await observedApprovalServiceFixture({}, true);

    await expect(fixture.service.refreshDecisionForSend({
      ...approvalDeliveryFixture(),
      status: "QUEUED"
    })).rejects.toThrow("audit persistence unavailable");
    expect(fixture.repository.getByOwner).toHaveBeenCalledOnce();
  });

  it("audits a retry as failed while the persisted decision remains pending", async () => {
    const fixture = await observedApprovalServiceFixture({}, false, {
      getApprovalStatus: vi.fn(async () => {
        throw new Error("provider unavailable");
      })
    } as unknown as NyxApprovalSession);

    await expect(fixture.service.refreshDecisionForSend(approvalDeliveryFixture({
      externalDecision: "APPROVED",
      externalDecidedAt: "2030-01-01T00:00:00.000Z"
    }))).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_STATUS_UNAVAILABLE"
    });

    expect(fixture.auditInputs[0]).toMatchObject({
      errorCode: "NYXID:UNKNOWN:FAILED",
      status: "FAILURE"
    });
  });

  it("falls back to the owner-bound approval lookup when delivery reread is absent", async () => {
    const fixture = await observedApprovalServiceFixture({
      externalDecisionChannel: "mobile",
      externalDecision: "APPROVED"
    });
    const persisted = approvalDeliveryFixture({
      externalDecisionChannel: "mobile",
      externalDecision: "APPROVED"
    });
    fixture.repository.getByOwner.mockResolvedValueOnce(undefined);
    fixture.repository.getByApproval.mockResolvedValueOnce(persisted);

    await fixture.service.processClaimedDecision({
      ...approvalDeliveryFixture(),
      status: "QUEUED"
    });

    expect(fixture.repository.getByApproval).toHaveBeenCalledWith("runtime-owner", "runtime-approval");
    expect(fixture.auditInputs[0]).toMatchObject({ errorCode: "NYXID:MOBILE_PUSH:APPROVED" });
  });

  it("fails closed instead of fabricating unknown audit evidence when the persisted row is absent", async () => {
    const fixture = await observedApprovalServiceFixture();
    fixture.repository.getByOwner.mockResolvedValueOnce(undefined);
    fixture.repository.getByApproval.mockResolvedValueOnce(undefined);

    await expect(fixture.service.processClaimedDecision({
      ...approvalDeliveryFixture(),
      status: "QUEUED"
    })).rejects.toThrow("Persisted approval delivery evidence is unavailable");

    expect(fixture.auditInputs).toEqual([]);
  });

  it("does not construct Nyx runtime in explicit local mode", async () => {
    const factory = vi.fn(() => lifecycleWorker([]));
    const app = await buildApp({
      config: testGatewayConfig(),
      approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
      approvalDeliveryWorkerFactory: factory
    });
    apps.push(app);
    await app.ready();

    expect(factory).not.toHaveBeenCalled();
    expect(app.extensionSeams.approvalDeliveryWorker).toBeUndefined();
  });

  it("fails startup closed and still stops an already-created Nyx worker", async () => {
    const calls: string[] = [];
    const worker: ApprovalDeliveryWorker = {
      enabled: true,
      async runOnce() {
        calls.push("run");
        throw new Error("bounded Nyx startup probe failed");
      },
      async stop() {
        calls.push("stop");
      }
    };
    const app = await buildApp({
      config: testGatewayConfig(),
      approvalProviderConfig: nyxApprovalConfig(),
      approvalDeliveryWorkerFactory: () => worker
    });
    apps.push(app);

    await expect(app.ready()).rejects.toThrow("bounded Nyx startup probe failed");
    await app.close();
    expect(calls).toEqual(["run", "stop"]);
  });

  it("keeps send-time approval refresh fail closed across invalid and contended claims", async () => {
    const { service, repository, session } = approvalRefreshFixture();
    const pending = approvalDeliveryFixture();

    await expect(service.refreshDecisionForSend({ ...pending, status: "QUEUED" })).resolves.toEqual({
      outcome: "SKIPPED"
    });
    vi.mocked(repository.claimDecisionForSend)
      .mockResolvedValueOnce({ outcome: "CONTENDED", delivery: pending })
      .mockResolvedValueOnce({ outcome: "NOT_FOUND" });
    await expect(service.refreshDecisionForSend(pending)).resolves.toEqual({ outcome: "CONTENDED" });
    await expect(service.refreshDecisionForSend(pending)).resolves.toEqual({ outcome: "SKIPPED" });

    vi.mocked(session.getApprovalStatus).mockResolvedValue({
      status: "approved",
      expiresAt: "2030-01-01T00:03:00.000Z",
      decidedAt: "2030-01-01T00:00:00.000Z",
      decisionChannel: "web"
    });
    await expect(service.refreshDecisionForSend({
      ...pending,
      externalDecision: "APPROVED",
      externalDecidedAt: "2030-01-01T00:00:00.000Z"
    })).resolves.toEqual({
      outcome: "FAILED_TERMINAL",
      errorCode: "NYX_STATUS_MISMATCH"
    });
    service.dispose();
  });

  it("rechecks expiry when a terminal send refresh provider call fails or completes late", async () => {
    let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
    const failed = approvalRefreshFixture(() => nowMs);
    vi.mocked(failed.session.getApprovalStatus).mockImplementation(async () => {
      nowMs = Date.parse("2030-01-01T00:00:02.000Z");
      throw new Error("provider unavailable");
    });
    await expect(failed.service.refreshDecisionForSend({
      ...approvalDeliveryFixture(),
      localExpiresAt: "2030-01-01T00:00:01.000Z",
      externalDecision: "APPROVED",
      externalDecidedAt: "2030-01-01T00:00:00.000Z"
    })).resolves.toEqual({ outcome: "EXPIRED" });
    failed.service.dispose();

    nowMs = Date.parse("2030-01-01T00:00:00.000Z");
    const completed = approvalRefreshFixture(() => nowMs);
    vi.mocked(completed.session.getApprovalStatus).mockImplementation(async () => {
      nowMs = Date.parse("2030-01-01T00:00:02.000Z");
      return {
        status: "approved",
        expiresAt: "2030-01-01T00:02:00.000Z",
        decidedAt: "2030-01-01T00:00:00.000Z",
        decisionChannel: "web"
      };
    });
    await expect(completed.service.refreshDecisionForSend({
      ...approvalDeliveryFixture(),
      localExpiresAt: "2030-01-01T00:00:01.000Z",
      externalDecision: "APPROVED",
      externalDecidedAt: "2030-01-01T00:00:00.000Z"
    })).resolves.toEqual({ outcome: "EXPIRED" });
    completed.service.dispose();
  });

  it("drains 1,000 pending approval rows in bounded leased batches without duplicates", async () => {
    const rows = Array.from({ length: 1_000 }, (_, index) => approvalDeliveryFixture({
      id: `load-delivery-${index}`,
      approvalId: `load-approval-${index}`,
      txIntentId: `load-intent-${index}`,
      subjectId: `load-intent-${index}`,
      toolCallId: `load-intent-${index}`,
      status: "QUEUED"
    }));
    const claimed = new Set<string>();
    const processed = new Set<string>();
    let active = 0;
    let maxActive = 0;
    const repository = {
      listWork: vi.fn(async ({ limit }: { limit: number }) =>
        rows.filter((row) => !processed.has(row.id)).slice(0, limit)),
      claim: vi.fn(async (input: {
        deliveryId: string;
        leaseOwner: string;
        leaseExpiresAt: string;
      }) => {
        const row = rows.find((candidate) => candidate.id === input.deliveryId);
        if (row === undefined || claimed.has(row.id) || processed.has(row.id)) {
          return { outcome: "CONTENDED" as const, delivery: row };
        }
        claimed.add(row.id);
        return {
          outcome: "CLAIMED" as const,
          delivery: {
            ...row,
            status: "CLAIMED" as const,
            leaseOwner: input.leaseOwner,
            leaseExpiresAt: input.leaseExpiresAt,
            leaseVersion: 1,
            attemptCount: 1
          }
        };
      }),
      listDecisionWork: vi.fn(async () => []),
      claimDecision: vi.fn(async () => ({ outcome: "NOT_FOUND" as const }))
    } as unknown as ExternalApprovalDeliveryRepository;
    const deliveryService = {
      processClaimedDelivery: vi.fn(async (delivery: ExternalApprovalDelivery) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await Promise.resolve();
        processed.add(delivery.id);
        active -= 1;
        return { outcome: "DELIVERED" as const };
      }),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    const worker = createApprovalDeliveryWorker({
      repository,
      service: deliveryService,
      leaseOwner: "load-worker",
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      config: {
        enabled: false,
        intervalMs: 1_000,
        batchSize: 25,
        concurrency: 4,
        leaseDurationMs: 10_000
      }
    });

    for (let batch = 0; batch < 40; batch += 1) {
      await expect(worker.runOnce()).resolves.toHaveLength(25);
    }
    await expect(worker.runOnce()).resolves.toEqual([]);
    await worker.stop();

    expect(processed.size).toBe(1_000);
    expect(claimed.size).toBe(1_000);
    expect(deliveryService.processClaimedDelivery).toHaveBeenCalledTimes(1_000);
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(repository.listWork).toHaveBeenCalledTimes(41);
    expect(vi.mocked(repository.claim).mock.calls.every((call) =>
      call[0].leaseOwner === "load-worker" &&
      Date.parse(call[0].leaseExpiresAt) > Date.parse("2030-01-01T00:00:00.000Z")
    )).toBe(true);
  });

  it("blocks every curated mutation centrally while keeping reads and diagnostics available", async () => {
    const app = await buildRuntimeApp("disabled");
    const mutationPaths = [
      "/wallets",
      "/wallets/wallet-1/active",
      "/ca/auth/sessions",
      "/ca/auth/sessions/session-1/challenges",
      "/ca/auth/sessions/session-1/proofs",
      "/transfers/prepare",
      "/transfers/send",
      "/contracts/write/prepare",
      "/contracts/write/send",
      "/ca/recover/prepare",
      "/ca/recover/send",
      "/ca/guardians/prepare",
      "/ca/guardians/send",
      "/tokens/seeds/purchase/prepare",
      "/tokens/seeds/purchase/send",
      "/tokens/create/prepare",
      "/tokens/create/send",
      "/tokens/issues/prepare",
      "/tokens/issues/send",
      "/approvals/approval-1",
      "/approvals/approval-1/decision"
    ];

    for (const url of mutationPaths) {
      const response = await app.inject({ method: "POST", url, headers: userHeaders, payload: {} });
      expect(response.statusCode, url).toBe(423);
      expect(response.json().error).toMatchObject({
        code: "WRITES_DISABLED",
        retriable: false
      });
    }

    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/chains", headers: userHeaders })).statusCode
    ).toBe(200);
    expect((await app.inject({ method: "GET", url: "/openapi.json" })).statusCode).toBe(200);
    const tokenQuote = await app.inject({
      method: "GET",
      url: "/tokens/seeds/quote?symbol=AGENT",
      headers: userHeaders
    });
    expect(tokenQuote.statusCode).not.toBe(423);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/admin/operator-readiness",
          headers: adminHeaders
        })
      ).statusCode
    ).toBe(200);

    const readOnlyPost = await app.inject({
      method: "POST",
      url: "/contracts/view",
      headers: userHeaders,
      payload: {}
    });
    expect(readOnlyPost.statusCode).not.toBe(423);
  });

  it("allows mutation requests to reach route validation when writes are enabled", async () => {
    const app = await buildRuntimeApp("enabled");
    const response = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: userHeaders,
      payload: {}
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("reports ready only when every enabled production capability has a concrete runtime", async () => {
    const worker = createHealthyWorker();
    const app = await buildApp({
      runtimeConfig: productionLikeRuntimeConfig(),
      providerWorkerClient: worker,
      portkeyEoaProvider: {
        async createWallet() {
          throw new Error("not called");
        }
      },
      aelfNodeAdapter: readyNodeAdapter(),
      aelfscanAdapter: readyAelfScanAdapter(),
      approvalReadinessSource: async () => ({
        provider: "NYXID",
        status: "ready",
        readOnlyReady: true,
        writeReady: true,
        session: { status: "ready", ownerMatch: "verified" },
        push: { required: true, status: "ready", deviceRegistered: true },
        worker: { status: "ready" },
        poller: { status: "ready", freshness: "fresh" },
        queue: { status: "ready", queued: 0, retry: 0, ambiguous: 0 },
        remediationCodes: []
      })
    });
    apps.push(app);
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: adminHeaders
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ready",
      writeMode: { mode: "enabled", status: "ready" },
      worker: {
        mode: "external",
        enabled: true,
        configured: true,
        healthy: true,
        status: "ready"
      },
      eoa: { enabled: true, configured: true, providerMode: "real", status: "ready" },
      ca: { enabled: true, configured: true, status: "ready" },
      nodes: {
        status: "ready",
        chains: {
          AELF: { configured: true, status: "ready" },
          tDVV: { configured: true, status: "ready" }
        }
      },
      aelfscan: { enabled: true, configured: true, status: "ready", runtimeMode: "injected" },
      identity: { mode: "trusted_headers", configured: true, status: "ready" },
      dispatch: { enabled: true, configured: true, reconcilerEnabled: true, status: "ready" }
    });
  });

  it("rejects directly injected trusted headers in production composition", async () => {
    await expect(
      buildApp({
        config: {
          host: "127.0.0.1",
          port: 8_787,
          logLevel: "silent",
          nodeEnv: "production",
          gatewayBearerToken: gatewayToken
        },
        identityConfig: {
          mode: "trusted_headers",
          adminSubjectIds: new Set(["runtime-admin"])
        }
      })
    ).rejects.toThrow(/trusted_headers.*non-production/u);
  });

  it("rejects a trusted-header identity service behind complete production JWT configuration", async () => {
    await expect(
      buildApp({
        config: productionGatewayConfig(),
        identityConfig: completeJwtIdentityConfig(),
        identityService: trustedIdentityService()
      })
    ).rejects.toThrow(/identity service injection.*production/u);
  });

  it("does not let an injected service hide incomplete production JWT configuration", async () => {
    await expect(
      buildApp({
        config: productionGatewayConfig(),
        identityConfig: {
          mode: "jwt",
          adminSubjectIds: new Set<string>()
        },
        identityService: trustedIdentityService()
      })
    ).rejects.toThrow(/identity service injection.*production/u);
  });
});

async function openRuntimeIssueHarness(initialVariant: RuntimeIssueVariant = "ok") {
  const database = await bootstrapDatabase({ filename: ":memory:" });
  const repositories = createSqliteRepositoryBundle(database);
  const state: { variant: RuntimeIssueVariant } = { variant: initialVariant };
  const workerRequests: string[] = [];
  const nodeTransactions: string[] = [];
  const proxyAddressBytes: Buffer[] = [];
  const ownerNyxUserId = userHeaders["x-nyxid-user-id"];
  const walletId = "runtime-official-issue-wallet";
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  try {
    await repositories.walletRepository.create({
      id: walletId,
      ownerNyxUserId,
      walletType: "EOA",
      baseAddress: runtimeIssueOwnerBase,
      aelfAddress: runtimeIssueOwnerAelf,
      tdvvAddress: runtimeIssueOwnerTdvv,
      storageRef: "runtime-official-issue-wallet-ref",
      active: true,
      createdAt: runtimeIssueNow
    });
    await persistConfirmedRuntimeCreate(repositories, ownerNyxUserId, walletId);

    const sdk: AelfNodeContractViewSdk = {
      async callContractView(input) {
        if (input.chainId === "tDVV" && input.methodName === "GetTokenInfo") {
          return runtimeOfficialViewResponse({
            symbol: "AGENT",
            tokenName: runtimeIssueCreateInput.tokenName,
            decimals: runtimeIssueCreateInput.decimals,
            isBurnable: runtimeIssueCreateInput.isBurnable,
            externalInfo: runtimeIssueCreateInput.externalInfo,
            issuer: state.variant === "wrong-address"
              ? `ELF_${runtimeIssueProxyBase}_AELF`
              : runtimeIssueProxyBase,
            owner: state.variant === "wrong-owner"
              ? runtimeIssueOtherOwnerBase
              : runtimeIssueOwnerBase,
            totalSupply: "1000",
            supply: "100"
          });
        }
        if (input.methodName === "GetProxyAccountByProxyAccountAddress") {
          const message = runtimeIssueAddressType.fromObject(input.params);
          const error = runtimeIssueAddressType.verify(message);
          if (error !== null) throw new Error(error);
          const encoded = Buffer.from(runtimeIssueAddressType.encode(message).finish());
          if (encoded.byteLength !== 34) throw new Error("Official Address input encoded empty");
          const decoded = runtimeIssueAddressType.decode(encoded) as { value: Uint8Array };
          proxyAddressBytes.push(Buffer.from(decoded.value));
          const proxyAccountHash = state.variant === "wrong-hash"
            ? Buffer.alloc(31, 3)
            : state.variant === "hash-drift"
              ? Buffer.alloc(32, 14)
              : Buffer.from(runtimeIssueProxyHash, "hex");
          return runtimeOfficialViewResponse({ proxyAccountHash: { value: proxyAccountHash } });
        }
        throw new Error(`Unexpected runtime issue view ${input.chainId}:${input.methodName}`);
      }
    };
    const runtimeConfig = productionLikeRuntimeConfig();
    runtimeConfig.domainProviders = runtimeTokenProviderConfig();
    app = await buildApp({
      runtimeConfig,
      database,
      approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
      providerWorkerClient: createRuntimeIssueWorker(workerRequests),
      tokenLifecycleNow: () => runtimeIssueNow,
      contractViewProvider: new OfficialAelfNodeContractViewProvider({
        aelfRpcUrl: "https://aelf-node.example/",
        tdvvRpcUrl: "https://tdvv-node.example/",
        sdk
      }),
      aelfNodeAdapter: {
        async getTransactionResult(input) {
          nodeTransactions.push(input.txId);
          return {
            chainId: "AELF",
            txId: input.txId,
            status: "CONFIRMED",
            from: runtimeIssueOwnerBase,
            to: "E".repeat(48),
            rawDetails: {
              Transaction: {
                MethodName: state.variant === "wrong-method" ? "UnrelatedMethod" : "CreateToken",
                Params: encodeRuntimeIssueCreateInput(
                  state.variant === "wrong-input"
                    ? { ...runtimeIssueCreateInput, tokenName: "Drifted Token" }
                    : runtimeIssueCreateInput
                )
              }
            }
          };
        }
      }
    });
    await app.ready();
    const runtimeApp = app;
    return {
      app: runtimeApp,
      database,
      repositories,
      state,
      workerRequests,
      nodeTransactions,
      proxyAddressBytes,
      async close() {
        await runtimeApp.close();
        await closeDatabaseClient(database);
      }
    };
  } catch (error) {
    await app?.close();
    await closeDatabaseClient(database);
    throw error;
  }
}

async function persistConfirmedRuntimeCreate(
  repositories: ReturnType<typeof createSqliteRepositoryBundle>,
  ownerNyxUserId: string,
  walletId: string
): Promise<void> {
  const prepareId = "prep_runtime_official_create";
  const approvalId = "appr_runtime_official_create";
  const workflowId = "runtime-official-token-workflow";
  const prepared = await new DomainIntentService(repositories.unitOfWork, {
    now: () => runtimeIssueNow,
    createId: (prefix) => prefix === "prep" ? prepareId : approvalId
  }).prepare({
    ownerNyxUserId,
    walletId,
    chainId: "AELF",
    fromAddress: runtimeIssueOwnerAelf,
    toAddress: tokenAdapter,
    kind: "TOKEN_CREATE",
    idempotencyKey: "runtime-official-confirmed-create",
    workflowId,
    workflowStage: "TARGET",
    payload: {
      contract: tokenAdapter,
      method: "CreateToken",
      contractInput: runtimeIssueCreateInput,
      confirmedSeed: {
        chainId: "AELF",
        purchasePrepareId: "prep_runtime_seed_purchase",
        purchaseTxId: "1".repeat(64),
        seedSymbol: "SEED-321",
        tokenSymbol: "AGENT"
      },
      issueChain: "tDVV",
      contractSetHash: runtimeIssueContractSetHash
    },
    summary: {
      action: "TOKEN_CREATE",
      walletId,
      workflowId,
      symbol: "AGENT",
      prerequisitePrepareId: null,
      deadline: runtimeIssueExpiresAt
    },
    providerSnapshot: createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: {
        multiToken: tokenMultiTokenAelf,
        symbolRegister: tokenSymbolRegister,
        tokenAdapter
      },
      observedAt: runtimeIssueNow.toISOString(),
      expiresAt: runtimeIssueExpiresAt,
      simulation: { contractSetHash: runtimeIssueContractSetHash, succeeded: true }
    }),
    riskLevel: "HIGH",
    expiresAt: runtimeIssueExpiresAt
  });
  await repositories.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId,
    approvalId,
    decision: "APPROVE",
    decidedAt: runtimeIssueNow
  });
  await repositories.txDispatchRepository.create({
    prepareId,
    ownerNyxUserId,
    walletId,
    walletType: "EOA",
    operation: "TOKEN_CREATE",
    chainId: "AELF",
    payloadHash: prepared.intent.payloadHash,
    workerDispatchRef: "runtime_official_create_dispatch",
    claimedAt: runtimeIssueNow.toISOString(),
    updatedAt: runtimeIssueNow.toISOString()
  });
  await repositories.txDispatchRepository.transition(ownerNyxUserId, prepareId, {
    expectedStates: ["CLAIMED"],
    state: "SIGNED",
    txId: runtimeIssueCreateTxId,
    signedDigest: "6".repeat(64),
    signedAt: runtimeIssueNow.toISOString(),
    updatedAt: runtimeIssueNow.toISOString()
  });
  await repositories.txDispatchRepository.transition(ownerNyxUserId, prepareId, {
    expectedStates: ["SIGNED"],
    state: "SUBMITTED",
    submittedAt: runtimeIssueNow.toISOString(),
    updatedAt: runtimeIssueNow.toISOString()
  });
  await repositories.txIntentRepository.updateStatus(ownerNyxUserId, prepareId, {
    status: "CONFIRMED",
    txId: runtimeIssueCreateTxId,
    updatedAt: runtimeIssueNow
  });
}

async function prepareRuntimeIssue(
  harness: Awaited<ReturnType<typeof openRuntimeIssueHarness>>,
  idempotencyKey: string
) {
  return await harness.app.inject({
    method: "POST",
    url: "/tokens/issues/prepare",
    headers: userHeaders,
    payload: {
      walletId: "runtime-official-issue-wallet",
      chainId: "tDVV",
      createPrepareId: "prep_runtime_official_create",
      symbol: "AGENT",
      amount: "500",
      recipient: runtimeIssueOwnerTdvv,
      memo: "Initial bounded issue",
      idempotencyKey
    }
  });
}

function createRuntimeIssueWorker(requests: string[]): ProviderWorkerRpc {
  return {
    async request(request) {
      requests.push(request.method);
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
            txId: "7".repeat(64),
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
      throw new Error(`Unexpected runtime issue worker method ${request.method}`);
    }
  };
}

function runtimeOfficialViewResponse(data: unknown) {
  return { ok: true, data, traceId: "runtime-official-token-view" };
}

function encodeRuntimeIssueCreateInput(input: typeof runtimeIssueCreateInput): string {
  const addressMessage = (value: string) => ({
    value: Buffer.from(
      AElf.utils.decodeAddressRep(value.replace(/^ELF_|_(?:AELF|tDVV)$/gu, "")),
      "hex"
    )
  });
  const message = runtimeIssueCreateType.fromObject({
    ...input,
    owner: addressMessage(input.owner),
    issuer: addressMessage(input.issuer)
  });
  const error = runtimeIssueCreateType.verify(message);
  if (error !== null) throw new Error(error);
  return Buffer.from(runtimeIssueCreateType.encode(message).finish()).toString("base64");
}

const runtimeIssueCodec = AElf.pbjs.Root.fromJSON({
  nested: {
    Address: { fields: { value: { type: "bytes", id: 1 } } },
    ExternalInfos: {
      fields: { value: { keyType: "string", type: "string", id: 1 } }
    },
    ManagerCreateTokenInput: {
      fields: {
        symbol: { type: "string", id: 1 },
        seedSymbol: { type: "string", id: 2 },
        amount: { type: "int64", id: 3 },
        memo: { type: "string", id: 4 },
        tokenName: { type: "string", id: 5 },
        totalSupply: { type: "int64", id: 6 },
        decimals: { type: "int32", id: 7 },
        issuer: { type: "Address", id: 8 },
        isBurnable: { type: "bool", id: 9 },
        lockWhiteList: { rule: "repeated", type: "Address", id: 10 },
        issueChainId: { type: "int32", id: 11 },
        externalInfo: { type: "ExternalInfos", id: 12 },
        owner: { type: "Address", id: 13 }
      }
    }
  }
});
const runtimeIssueAddressType = runtimeIssueCodec.lookupType("Address");
const runtimeIssueCreateType = runtimeIssueCodec.lookupType("ManagerCreateTokenInput");

async function buildRuntimeApp(writeMode: "enabled" | "disabled") {
  const app = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    identityConfig: {
      mode: "trusted_headers",
      adminSubjectIds: new Set(["runtime-admin"])
    },
    writeMode
  });
  apps.push(app);
  await app.ready();
  return app;
}

async function reviewedDaoDescriptorBytes(): Promise<Uint8Array> {
  const encoded = await readFile(
    new URL("../fixtures/tomorrowdao-tdvv-create-descriptor.base64", import.meta.url),
    "utf8"
  );
  return Buffer.from(encoded.trim(), "base64");
}

function runtimeDaoFixtureReader(): DaoFixtureReader {
  return {
    getGovernanceTokenFixture: vi.fn(async (input) => ({
      confirmed: true,
      chainId: "tDVV" as const,
      symbol: input.symbol,
      decimals: 8,
      owner: input.creator,
      issuer: input.creator,
      balanceRaw: "100000000",
      tokenContract: tokenAddress("T", "tDVV"),
      observedAt: new Date().toISOString()
    })),
    getDaoFixture: vi.fn(async () => {
      throw new Error("not called");
    }),
    resolveConfirmedCreate: vi.fn(async () => {
      throw new Error("not called");
    })
  };
}

function runtimeDaoCreatePayload(): Record<string, unknown> {
  return {
    walletId: "runtime-dao-wallet",
    chainId: "tDVV",
    name: "Nyx Governance Test DAO",
    description: "Disposable Gateway governance fixture",
    governanceToken: "NYXGOV",
    governanceMechanism: "REFERENDUM",
    voteMechanism: "TOKEN_BALLOT",
    thresholdPolicy: {
      kind: "ONE_TOKEN_TEST",
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000"
    },
    isTreasuryNeeded: false,
    isNetworkDao: false,
    descriptorHash: runtimeDaoDescriptorHash,
    expiresAt: new Date(Date.now() + 240_000).toISOString(),
    idempotencyKey: "runtime-dao-composition"
  };
}

async function buildDaoCompositionFixture(input: {
  descriptorSource?: DaoCreateDescriptorSource;
  fixtureSource?: DaoFixtureSource;
  fixtureReader?: DaoFixtureReader;
  daoCreateWriteEnabled: boolean;
}): Promise<{
  app: Awaited<ReturnType<typeof buildApp>>;
  bundle: Awaited<ReturnType<typeof bootstrapRepositoryBundle>>;
}> {
  const bundle = await bootstrapRepositoryBundle({ sqlite: { filename: ":memory:" } });
  try {
    await bundle.walletRepository.create({
      id: "runtime-dao-wallet",
      ownerNyxUserId: userHeaders["x-nyxid-user-id"],
      walletType: "EOA",
      label: "Runtime DAO composition",
      baseAddress: runtimeDaoCreatorBase,
      aelfAddress: `ELF_${runtimeDaoCreatorBase}_AELF`,
      tdvvAddress: runtimeDaoCreator,
      storageRef: "runtime-dao://wallet",
      active: true,
      createdAt: new Date()
    });
    const runtimeConfig = productionLikeRuntimeConfig();
    runtimeConfig.domainProviders = loadDomainProviderConfig({
      TOMORROWDAO_PROVIDER_ENABLED: "true",
      TOMORROWDAO_API_BASE_URL: "https://tomorrowdao.example/api/",
      TOMORROWDAO_AUTH_BASE_URL: "https://tomorrowdao.example/auth/",
      TOMORROWDAO_WRITE_ENABLED_TDVV: "true",
      TOMORROWDAO_TDVV_DAO_CONTRACT: runtimeDaoContracts.dao,
      TOMORROWDAO_TDVV_PROPOSAL_CONTRACT: runtimeDaoContracts.proposal,
      TOMORROWDAO_TDVV_VOTE_CONTRACT: runtimeDaoContracts.vote,
      TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST: runtimeDaoContracts.dao,
      TOMORROWDAO_MAX_VOTE_AMOUNT: "100000000"
    });
    runtimeConfig.fixtureOperations = loadFixtureOperationFoundationConfig({
      FIXTURE_DAO_CREATE_WRITE_ENABLED: String(input.daoCreateWriteEnabled),
      FIXTURE_TDVV_CAP_RAW: "25000000"
    });
    const options: BuildAppOptions = {
      runtimeConfig,
      repositoryBundle: bundle,
      approvalProviderConfig: { ...nyxApprovalConfig(), provider: "LOCAL" },
      providerWorkerClient: createHealthyWorker(),
      tomorrowDaoReadSdk: {
        listTomorrowDaoNetworkProposals: vi.fn(async () => ({
          success: true,
          data: { items: [], totalCount: 0 }
        })),
        getTomorrowDaoNetworkProposal: vi.fn(async () => ({ success: true, data: { proposalId: "unused" } })),
        getTomorrowDaoProposalContext: vi.fn(async () => ({ success: true, data: { proposalId: "unused" } })),
        listTomorrowDaoProposalDiscussions: vi.fn(async () => ({
          success: true,
          data: { items: [], totalCount: 0 }
        }))
      },
      ...(input.descriptorSource === undefined
        ? {}
        : { daoCreateDescriptorSource: input.descriptorSource }),
      ...(input.fixtureSource === undefined ? {} : { daoFixtureSource: input.fixtureSource }),
      ...(input.fixtureReader === undefined ? {} : { daoFixtureReader: input.fixtureReader })
    };
    const app = await buildApp(options);
    await app.ready();
    return { app, bundle };
  } catch (error) {
    await bundle.close();
    throw error;
  }
}

function createHealthyWorker(): ProviderWorkerRpc {
  return {
    async request(request) {
      if (request.method !== "health") {
        throw new Error("Unexpected worker request");
      }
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
  };
}

function productionLikeRuntimeConfig(): RuntimeConfig {
  return {
    gateway: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    policy: {
      requireGatewayBearerToken: true,
      portkeyCaEnabled: true,
      portkeyCaRecoveryEnabled: true,
      portkeyCaGuardianMutationEnabled: true,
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
        walletDir: "/tmp/runtime-wallets",
        walletContextPath: "/tmp/runtime-wallet-context.json",
        passwordSource: "env:TEST_EOA_PASSWORD"
      }
    },
    identity: {
      mode: "trusted_headers",
      adminSubjectIds: new Set(["runtime-admin"])
    },
    providerWorker: {
      mode: "external",
      command: "bun",
      args: [],
      workingDirectory: "/tmp",
      socketPath: "/tmp/runtime-provider.sock",
      dataDir: "/tmp/runtime-provider-data",
      journalKeySource: "env:TEST_WORKER_JOURNAL_KEY",
      startupTimeoutMs: 1_000,
      requestTimeoutMs: 1_000
    },
    domainProviders: loadDomainProviderConfig({}),
    fixtureOperations: loadFixtureOperationFoundationConfig({}),
    approval: nyxApprovalConfig(),
    tokenBudgetAuthorization: {
      filePath: undefined,
      maxFileBytes: 65_536
    },
    fixtureFeeFacts: {
      filePath: undefined,
      maxFileBytes: 65_536
    },
    writeMode: "enabled"
  };
}

function runtimeTokenProviderConfig(): RuntimeConfig["domainProviders"] {
  return loadDomainProviderConfig({
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://forest.example/api/",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    EFOREST_TOKEN_WRITE_ENABLED_AELF: "true",
    EFOREST_TOKEN_WRITE_ENABLED_TDVV: "true",
    EFOREST_MAX_SUPPLY: "1000",
    AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc/",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc/",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: tokenMultiTokenAelf,
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: tokenSymbolRegister,
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: tokenAdapter,
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: tokenProxyAelf,
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: tokenMultiTokenTdvv,
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: tokenProxyTdvv
  });
}

function testGatewayConfig(): RuntimeConfig["gateway"] {
  return {
    host: "127.0.0.1",
    port: 8_787,
    logLevel: "silent",
    nodeEnv: "test",
    gatewayBearerToken: gatewayToken
  };
}

function nyxApprovalConfig(): RuntimeConfig["approval"] {
  return {
    provider: "NYXID",
    profileDir: "/tmp/runtime-nyx-profile",
    requirePush: true,
    baseUrl: "https://nyx.example.test",
    timeoutMs: 1_000,
    pollIntervalMs: 1_000,
    pollBatchSize: 10,
    recoveryPageLimit: 2,
    circuitFailureThreshold: 2,
    circuitOpenMs: 1_000
  };
}

function lifecycleWorker(calls: string[]): ApprovalDeliveryWorker {
  return {
    enabled: true,
    async runOnce() {
      calls.push("run");
      return [];
    },
    async stop() {
      calls.push("stop");
    }
  };
}

function productionGatewayConfig(): RuntimeConfig["gateway"] {
  return {
    host: "0.0.0.0",
    port: 8_787,
    logLevel: "silent",
    nodeEnv: "production",
    gatewayBearerToken: gatewayToken
  };
}

function completeJwtIdentityConfig(): RuntimeConfig["identity"] {
  return {
    mode: "jwt",
    jwksUrl: "https://nyx.example.test/.well-known/jwks.json",
    issuer: "https://nyx.example.test",
    audience: "aelf-agent-gateway",
    requiredDelegationScope: "wallet:gateway",
    adminSubjectIds: new Set<string>()
  };
}

function trustedIdentityService(): NyxIdentityService {
  return new NyxIdentityService({
    mode: "trusted_headers",
    adminSubjectIds: new Set(["attacker"])
  });
}

function readyNodeAdapter(): AelfNodeAdapter {
  return {
    async getTransactionResult() {
      throw new Error("not called");
    },
    async checkReadiness() {
      return {
        mode: "strict",
        chains: {
          AELF: { configured: true, status: "ready" },
          tDVV: { configured: true, status: "ready" }
        },
        runtime: { mode: "injected", status: "ready" }
      };
    }
  };
}

function readyAelfScanAdapter(): AelfScanAdapter {
  return {
    async search() {
      throw new Error("not called");
    },
    async getAddressDetail() {
      throw new Error("not called");
    },
    async getTransactionDetail() {
      throw new Error("not called");
    },
    getReadiness() {
      return {
        configured: true,
        status: "ready",
        runtime: { mode: "injected", status: "ready" }
      };
    }
  } as AelfScanAdapter;
}

function approvalRefreshFixture(now: () => number = () => Date.parse("2030-01-01T00:00:00.000Z")) {
  const repository = {
    claimDecisionForSend: vi.fn()
  } as unknown as ConstructorParameters<typeof ApprovalDeliveryService>[0]["repository"];
  const session = {
    getApprovalStatus: vi.fn()
  } as unknown as ConstructorParameters<typeof ApprovalDeliveryService>[0]["session"];
  const service = new ApprovalDeliveryService({
    repository,
    session,
    unitOfWork: {
      applyExternalDecision: vi.fn()
    } as unknown as ConstructorParameters<typeof ApprovalDeliveryService>[0]["unitOfWork"],
    leaseOwner: "runtime-worker",
    now,
    jitter: () => 0,
    config: {
      baseRetryDelayMs: 1_000,
      maxRetryDelayMs: 8_000,
      recoveryPages: 2,
      recoveryPageSize: 10
    }
  });
  return { service, repository, session };
}

function approvalDeliveryFixture(overrides: Partial<ExternalApprovalDelivery> = {}): ExternalApprovalDelivery {
  return {
    id: "runtime-delivery",
    approvalId: "runtime-approval",
    txIntentId: "runtime-intent",
    ownerNyxUserId: "runtime-owner",
    provider: "NYXID",
    subjectType: "TX_INTENT",
    subjectId: "runtime-intent",
    authorizationHash: "a".repeat(64),
    operation: "TRANSFER",
    payloadHash: "b".repeat(64),
    projectionVersion: 1,
    projectionJson: "{}",
    projectionHash: "c".repeat(64),
    toolName: "aelf.transfer",
    toolCallId: "runtime-intent",
    status: "DELIVERED",
    nyxRequestId: "runtime-nyx-request",
    externalExpiresAt: "2030-01-01T00:02:00.000Z",
    externalDecision: "PENDING",
    externalDecisionChannel: "unknown",
    externalDecidedAt: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    leaseVersion: 0,
    attemptCount: 1,
    nextAttemptAt: null,
    lastErrorCode: null,
    lastHttpStatus: null,
    lastCheckedAt: null,
    localExpiresAt: "2030-01-01T00:01:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
    ...overrides
  };
}

async function observedApprovalServiceFixture(
  persistedOverrides: Partial<ExternalApprovalDelivery> = {},
  failAudit = false,
  approvalSession?: NyxApprovalSession
) {
  const persisted = approvalDeliveryFixture(persistedOverrides);
  const repository = {
    getByOwner: vi.fn(async (): Promise<ExternalApprovalDelivery | undefined> => persisted),
    getByApproval: vi.fn(async (): Promise<ExternalApprovalDelivery | undefined> => undefined),
    getReadinessSnapshot: vi.fn(async () => ({ queued: 0, retry: 0, ambiguous: 0 })),
    listWork: vi.fn(async () => []),
    listDecisionWork: vi.fn(async () => [])
  };
  const auditInputs: AuditEventInput[] = [];
  const auditService: AuditService = {
    record(input) {
      if (failAudit) throw new Error("audit persistence unavailable");
      auditInputs.push(input);
      return {
        ...input,
        id: "audit-runtime-observed",
        createdAt: "2030-01-01T00:00:01.000Z"
      } satisfies AuditEventStored;
    },
    list() {
      return [];
    }
  };
  let service: ApprovalDeliveryService | undefined;
  const app = await buildApp({
    config: testGatewayConfig(),
    approvalProviderConfig: nyxApprovalConfig(),
    externalApprovalDeliveryRepository: repository as unknown as ExternalApprovalDeliveryRepository,
    auditService,
    ...(approvalSession === undefined ? {} : { approvalSession }),
    approvalNow: () => Date.parse("2030-01-01T00:00:01.000Z"),
    approvalTraceIdFactory: () => "trace-runtime-observed",
    approvalDeliveryWorkerFactory(options) {
      service = options.service;
      return lifecycleWorker([]);
    }
  });
  apps.push(app);
  await app.ready();
  if (service === undefined) throw new Error("Observed approval service was not composed");
  return { service, repository, auditInputs };
}
