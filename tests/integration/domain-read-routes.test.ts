import fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AwakenAdapter, type AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import { EforestAdapter, type EforestReadSdk } from "../../src/adapters/eforest-adapter.js";
import { EforestRuntimeSdk } from "../../src/adapters/eforest-runtime-sdk.js";
import type { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import { TomorrowDaoAdapter, type TomorrowDaoReadSdk } from "../../src/adapters/tomorrowdao-adapter.js";
import type { WalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerAwakenReadRoutes } from "../../src/routes/awaken-read.js";
import { registerDaoReadRoutes } from "../../src/routes/dao-read.js";
import { registerNftReadRoutes } from "../../src/routes/nft-read.js";
import { AwakenReadService } from "../../src/services/awaken-read-service.js";
import { DaoReadService } from "../../src/services/dao-read-service.js";
import { NftReadService } from "../../src/services/nft-read-service.js";

const ownerId = "nyx-owner";
const walletId = "wlt-eoa";
const aelfAddress = `ELF_${"A".repeat(48)}_AELF`;
const tdvvAddress = `ELF_${"B".repeat(48)}_tDVV`;

describe("curated domain read routes", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      request.identity = {
        userId: ownerId,
        scopes: ["aelf:gateway"],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });

    const wallets = walletRepository();
    const awaken = new AwakenReadService(
      new AwakenAdapter({ networks: awakenNetworks(), sdk: awakenSdk() }),
      wallets
    );
    const dao = new DaoReadService(
      new TomorrowDaoAdapter({ apiBaseUrl: "https://dao.test", authToken: "provider-token", sdk: daoSdk() }),
      wallets
    );
    const nft = new NftReadService(
      new EforestAdapter({ apiBaseUrl: "https://eforest.test", sdk: eforestSdk() })
    );

    await registerAwakenReadRoutes(app, awaken);
    await registerDaoReadRoutes(app, dao);
    await registerNftReadRoutes(app, nft);
  });

  afterEach(async () => {
    await app.close();
  });

  it("serves all 11 allowlisted read operations with Gateway-owned envelopes", async () => {
    const requests = [
      "/defi/awaken/quotes?chainId=tDVV&symbolIn=ELF&symbolOut=USDT&amountIn=1.25",
      "/defi/awaken/pairs?chainId=tDVV&token0=ELF&token1=USDT",
      `/wallets/${walletId}/defi/awaken/positions?chainId=tDVV`,
      "/dao/network/proposals?chainId=AELF&limit=20&offset=0",
      "/dao/network/proposals/proposal-1?chainId=AELF",
      `/dao/proposals/proposal-1/context?chainId=AELF&walletId=${walletId}&daoId=dao-1`,
      "/dao/proposals/proposal-1/discussions?chainId=AELF&limit=20&offset=0",
      "/nfts/collections/FOREST-0?chainId=tDVV",
      "/nfts/items/FOREST-1?chainId=tDVV",
      "/nfts/items/FOREST-1/market?chainId=tDVV",
      "/nfts/items/FOREST-1/quote?chainId=tDVV&quantity=2"
    ];

    for (const url of requests) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
      const body = response.json() as Record<string, unknown>;
      expect(body.ok).toBe(true);
      expect(body.traceId).toEqual(expect.any(String));
      expect(JSON.stringify(body)).not.toMatch(/providerOnly|privateKey|provider-token/u);
    }

    for (const url of [
      `/wallets/${walletId}/defi/awaken/positions?chainId=tDVV&token0=ELF&token1=USDT`,
      "/dao/network/proposals?chainId=AELF&proposalType=1",
      "/dao/proposals/proposal-1/discussions?chainId=AELF&alias=alice",
      "/nfts/items/FOREST-1/quote?chainId=tDVV&quantity=1&paymentSymbol=ELF"
    ]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
    }
  });

  it("fails closed on unknown query fields and wallet ownership mismatches", async () => {
    const unknown = await app.inject({
      method: "GET",
      url: "/defi/awaken/quotes?chainId=tDVV&symbolIn=ELF&symbolOut=USDT&amountIn=1&raw=true"
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });

    const missing = await app.inject({
      method: "GET",
      url: "/wallets/not-owned/defi/awaken/positions?chainId=tDVV"
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ ok: false, error: { code: "WALLET_NOT_FOUND" } });
  });

  it("maps provider integrity failures without exposing provider response details", async () => {
    const isolated = fastify({ logger: false });
    await registerTracePlugin(isolated);
    registerErrorHandler(isolated);
    isolated.decorateRequest("identity");
    isolated.addHook("onRequest", async (request) => {
      request.identity = {
        userId: ownerId,
        scopes: [],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    const sdk = awakenSdk();
    sdk.getAwakenPair = vi.fn(async () => ({ privateKey: "must-never-escape" }));
    await registerAwakenReadRoutes(
      isolated,
      new AwakenReadService(new AwakenAdapter({ networks: awakenNetworks(), sdk }), walletRepository())
    );

    const response = await isolated.inject({
      method: "GET",
      url: "/defi/awaken/pairs?chainId=tDVV&token0=ELF&token1=USDT"
    });
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      ok: false,
      error: { code: "DOMAIN_PROVIDER_INVALID_RESPONSE", retriable: false }
    });
    expect(response.body).not.toContain("must-never-escape");
    await isolated.close();
  });

  it("fails symbol-only production eForest resource reads before provider HTTP without leaking scope", async () => {
    const isolated = fastify({ logger: false });
    await registerTracePlugin(isolated);
    registerErrorHandler(isolated);
    isolated.decorateRequest("identity");
    isolated.addHook("onRequest", async (request) => {
      request.identity = {
        userId: ownerId,
        scopes: [],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    let fetchInvocations = 0;
    const runtime = new EforestRuntimeSdk({
      chainReader: {} as DomainChainReadAdapter,
      fetchFn: async () => {
        fetchInvocations += 1;
        return new Response(JSON.stringify({ providerOnly: "must-never-escape" }), { status: 200 });
      }
    });
    await registerNftReadRoutes(
      isolated,
      new NftReadService(new EforestAdapter({ apiBaseUrl: "https://eforest.test/api", sdk: runtime }))
    );

    for (const url of [
      "/nfts/collections/FOREST-0?chainId=tDVV",
      "/nfts/items/FOREST-1?chainId=tDVV"
    ]) {
      const response = await isolated.inject({ method: "GET", url });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({
        ok: false,
        error: { code: "DOMAIN_PROVIDER_UNAVAILABLE", retriable: true }
      });
      expect(response.body).not.toMatch(/must-never-escape|eforest\.test|stack|query-secret/iu);
    }
    expect(fetchInvocations).toBe(0);
    await isolated.close();
  });
});

function walletRepository(): WalletProfileRepository {
  const wallet = {
    id: walletId,
    ownerNyxUserId: ownerId,
    walletType: "EOA" as const,
    label: null,
    baseAddress: "B".repeat(48),
    aelfAddress,
    tdvvAddress,
    caHash: null,
    caAddress: null,
    storageRef: "worker://wallet/eoa",
    active: true,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z"
  };
  return {
    create: vi.fn(async () => wallet),
    listByOwner: vi.fn(async (owner) => (owner === ownerId ? [wallet] : [])),
    getByOwner: vi.fn(async (owner, id) => (owner === ownerId && id === walletId ? wallet : undefined)),
    setActive: vi.fn(async (owner, id) => (owner === ownerId && id === walletId ? wallet : undefined))
  };
}

function awakenNetworks() {
  return {
    AELF: {
      chainId: "AELF",
      rpcUrl: "https://aelf.test",
      apiBaseUrl: "https://awaken.test",
      tokenContract: aelfAddress,
      swapHookContract: aelfAddress,
      router: {},
      factory: {}
    },
    tDVV: {
      chainId: "tDVV",
      rpcUrl: "https://tdvv.test",
      apiBaseUrl: "https://awaken.test",
      tokenContract: tdvvAddress,
      swapHookContract: tdvvAddress,
      router: {},
      factory: {}
    }
  } as const;
}

function awakenSdk(): AwakenReadSdk {
  return {
    getAwakenSwapQuote: vi.fn(async (_config, params) => ({
      amountIn: params.amountIn,
      amountOut: "2.5",
      splits: 1,
      distributions: [{
        percent: 100,
        amountIn: params.amountIn,
        amountOut: "2.5",
        tokens: [{ symbol: "ELF" }, { symbol: "USDT" }],
        feeRates: [0.003]
      }]
    })),
    getAwakenPair: vi.fn(async () => ({
      id: "pair-1",
      address: tdvvAddress,
      token0: { symbol: "ELF", decimals: 8 },
      token1: { symbol: "USDT", decimals: 6 },
      feeRate: "0.003",
      price: "2",
      tvl: "1000",
      valueLocked0: "500",
      valueLocked1: "1000"
    })),
    getAwakenLiquidityPositions: vi.fn(async (_config, params) => ({
      address: params.address,
      positions: [{
        pairId: "pair-1",
        token0: { symbol: "ELF", decimals: 8 },
        token1: { symbol: "USDT", decimals: 6 },
        feeRate: "0.3%",
        lpTokenAmount: "1",
        lpTokenAmountOnChain: "1",
        token0Amount: "1",
        token1Amount: "2"
      }]
    }))
  };
}

function daoSdk(): TomorrowDaoReadSdk {
  const proposal = {
    proposalId: "proposal-1",
    title: "Proposal",
    status: "ACTIVE",
    proposer: aelfAddress
  };
  return {
    listTomorrowDaoNetworkProposals: vi.fn(async () => ({ success: true, data: { totalCount: 1, items: [proposal] } })),
    getTomorrowDaoNetworkProposal: vi.fn(async () => ({
      success: true,
      data: { proposal, organization: {}, bpList: [], parliamentProposerList: [] }
    })),
    getTomorrowDaoProposalContext: vi.fn(async (_context, params) => ({
      success: true,
      data: { ...params, canVote: true, hasVoted: false }
    })),
    listTomorrowDaoProposalDiscussions: vi.fn(async (_context, params) => ({
      success: true,
      data: { totalCount: 1, items: [{ id: "discussion-1", proposalId: params.proposalId, content: "Approved" }] }
    }))
  };
}

function eforestSdk(): EforestReadSdk {
  return {
    getCollection: vi.fn(async (_base, input) => ({
      symbol: input.symbol,
      name: "Forest",
      owner: tdvvAddress,
      issuer: tdvvAddress,
      totalSupply: "1",
      itemCount: 1
    })),
    getItem: vi.fn(async (_base, input) => ({
      symbol: input.symbol,
      collectionSymbol: "FOREST-0",
      name: "Tree",
      owner: tdvvAddress,
      issuer: tdvvAddress,
      supply: "1",
      burnable: true
    })),
    getMarketDetail: vi.fn(async (_base, input) => ({
      symbol: input.symbol,
      listingId: "listing-1",
      seller: tdvvAddress,
      quantity: "1",
      paymentSymbol: "ELF",
      priceRaw: "500000000",
      price: "5",
      status: "ACTIVE"
    })),
    getPriceQuote: vi.fn(async (_base, input) => ({
      symbol: input.symbol,
      listingId: "listing-1",
      seller: tdvvAddress,
      quantity: input.quantity,
      paymentSymbol: input.paymentSymbol ?? "ELF",
      unitPrice: "5",
      totalPrice: input.quantity === "2" ? "10" : "5",
      observedAt: "2026-08-03T00:00:00.000Z",
      expiresAt: "2026-08-03T00:01:00.000Z"
    }))
  };
}
