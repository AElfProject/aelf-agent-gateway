import { describe, expect, it, vi } from "vitest";
import { AwakenAdapter, type AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import { TomorrowDaoAdapter, type TomorrowDaoReadSdk } from "../../src/adapters/tomorrowdao-adapter.js";
import { EforestAdapter, type EforestReadSdk } from "../../src/adapters/eforest-adapter.js";
import {
  DomainReadProviderError,
  assertSafeProviderPayload,
  copyBoundedMetadata,
  optionalProviderAddress,
  providerBoolean,
  providerInteger
} from "../../src/adapters/domain-provider-types.js";

const aelfAddress = `ELF_${"A".repeat(48)}_AELF`;
const tdvvAddress = `ELF_${"B".repeat(48)}_tDVV`;

describe("curated domain read provider boundaries", () => {
  it("normalizes Awaken values without returning provider-native fields", async () => {
    const sdk = awakenSdk();
    const adapter = new AwakenAdapter({
      networks: awakenNetworks(),
      sdk,
      viewInvoker: vi.fn(async () => ({ decimals: 8 }))
    });

    await expect(
      adapter.getQuote({ chainId: "tDVV", symbolIn: "ELF", symbolOut: "USDT", amountIn: "1.25" })
    ).resolves.toEqual({
      chainId: "tDVV",
      symbolIn: "ELF",
      symbolOut: "USDT",
      amountIn: "1.25",
      amountOut: "2.5",
      splits: 1,
      distributions: [
        {
          percent: 100,
          amountIn: "1.25",
          amountOut: "2.5",
          symbols: ["ELF", "USDT"],
          feeRatesBps: [30]
        }
      ]
    });
    await expect(
      adapter.getPair({ chainId: "tDVV", token0: "ELF", token1: "USDT", feeRate: "0.3" })
    ).resolves.toMatchObject({
      chainId: "tDVV",
      pairId: "pair-1",
      address: tdvvAddress,
      token0: { symbol: "ELF", decimals: 8 },
      token1: { symbol: "USDT", decimals: 6 },
      feeRate: "0.003",
      price: "2",
      tvl: "1000"
    });
    const positions = await adapter.getLiquidityPositions({ chainId: "tDVV", address: tdvvAddress });
    expect(positions).toMatchObject({
      chainId: "tDVV",
      address: tdvvAddress,
      total: 1,
      items: [
        {
          pairId: "pair-1",
          symbol0: "ELF",
          symbol1: "USDT",
          lpTokenAmount: "3",
          valueUsd: "12.5"
        }
      ]
    });
    expect(JSON.stringify({ positions })).not.toContain("providerOnly");
  });

  it("normalizes TomorrowDAO paged and owner-context responses", async () => {
    const adapter = new TomorrowDaoAdapter({
      apiBaseUrl: "https://dao.test",
      authToken: "test-only-provider-token",
      sdk: tomorrowDaoSdk()
    });

    const proposals = await adapter.listNetworkProposals({ chainId: "AELF", offset: 0, limit: 20 });
    expect(proposals).toEqual({
      chainId: "AELF",
      offset: 0,
      limit: 20,
      total: 1,
      items: [
        {
          proposalId: "proposal-1",
          title: "Upgrade policy",
          status: "ACTIVE",
          proposer: aelfAddress,
          proposalType: "PARLIAMENT",
          expiresAt: "2030-01-01T00:00:00.000Z"
        }
      ]
    });
    await expect(
      adapter.getProposalContext({
        chainId: "AELF",
        proposalId: "proposal-1",
        daoId: "dao-1",
        address: aelfAddress
      })
    ).resolves.toEqual({
      chainId: "AELF",
      proposalId: "proposal-1",
      daoId: "dao-1",
      address: aelfAddress,
      canVote: true,
      hasVoted: false,
      votingPower: "9007199254740993",
      balance: "9007199254740993",
      allowance: "100"
    });
  });

  it("normalizes eForest collection, item, market and quote values", async () => {
    const adapter = new EforestAdapter({ apiBaseUrl: "https://eforest.test", sdk: eforestSdk() });

    await expect(adapter.getCollection({ chainId: "tDVV", symbol: "FOREST-0" })).resolves.toMatchObject({
      chainId: "tDVV",
      symbol: "FOREST-0",
      name: "Forest",
      totalSupply: "9007199254740993",
      itemCount: 1
    });
    await expect(adapter.getItem({ chainId: "tDVV", symbol: "FOREST-1" })).resolves.toMatchObject({
      chainId: "tDVV",
      symbol: "FOREST-1",
      collectionSymbol: "FOREST-0",
      supply: "1",
      burnable: true
    });
    await expect(adapter.getMarketDetail({ chainId: "tDVV", symbol: "FOREST-1" })).resolves.toMatchObject({
      chainId: "tDVV",
      symbol: "FOREST-1",
      listingId: "listing-1",
      price: "5.125",
      quantity: "1"
    });
    await expect(
      adapter.getPriceQuote({ chainId: "tDVV", symbol: "FOREST-1", quantity: "2" })
    ).resolves.toMatchObject({
      chainId: "tDVV",
      symbol: "FOREST-1",
      quantity: "2",
      unitPrice: "5.125",
      totalPrice: "10.25",
      paymentSymbol: "ELF"
    });
  });

  it("fails closed on secret-bearing, malformed and oversized provider payloads", async () => {
    const secretSdk = awakenSdk({ privateKey: "provider-private-key" });
    const secretAdapter = new AwakenAdapter({ networks: awakenNetworks(), sdk: secretSdk });
    await expect(
      secretAdapter.getPair({ chainId: "tDVV", token0: "ELF", token1: "USDT" })
    ).rejects.toMatchObject({ code: "SECRET_RESPONSE" } satisfies Partial<DomainReadProviderError>);

    const valueSecretSdk = awakenSdk({ providerOnly: "Bearer provider-token-value" });
    const valueSecretAdapter = new AwakenAdapter({ networks: awakenNetworks(), sdk: valueSecretSdk });
    await expect(
      valueSecretAdapter.getPair({ chainId: "tDVV", token0: "ELF", token1: "USDT" })
    ).rejects.toMatchObject({ code: "SECRET_RESPONSE" } satisfies Partial<DomainReadProviderError>);

    await expect(
      new AwakenAdapter({ networks: awakenNetworks(), sdk: awakenSdk({ providerOnly: "a".repeat(64) }) }).getPair({
        chainId: "tDVV",
        token0: "ELF",
        token1: "USDT"
      })
    ).resolves.toMatchObject({ pairId: "pair-1" });

    const malformedDao = tomorrowDaoSdk();
    malformedDao.getTomorrowDaoNetworkProposal = vi.fn(async () => ({ success: true, data: { title: "No ID" } }));
    const daoAdapter = new TomorrowDaoAdapter({ apiBaseUrl: "https://dao.test", sdk: malformedDao });
    await expect(
      daoAdapter.getNetworkProposal({ chainId: "AELF", proposalId: "proposal-1" })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" } satisfies Partial<DomainReadProviderError>);

    const oversized = eforestSdk();
    oversized.getCollection = vi.fn(async () => ({
      symbol: "FOREST-0",
      name: "x".repeat(140_000),
      owner: tdvvAddress,
      issuer: tdvvAddress,
      totalSupply: "1",
      itemCount: 0
    }));
    const nftAdapter = new EforestAdapter({ apiBaseUrl: "https://eforest.test", sdk: oversized });
    await expect(nftAdapter.getCollection({ chainId: "tDVV", symbol: "FOREST-0" })).rejects.toMatchObject({
      code: "RESPONSE_TOO_LARGE"
    } satisfies Partial<DomainReadProviderError>);
  });

  it("times out and opens only the failed capability circuit", async () => {
    const sdk = awakenSdk();
    sdk.getAwakenSwapQuote = vi.fn(async () => await new Promise(() => undefined));
    const adapter = new AwakenAdapter({
      networks: awakenNetworks(),
      sdk,
      timeoutMs: 5,
      circuitFailureThreshold: 1,
      circuitOpenMs: 1_000
    });

    await expect(
      adapter.getQuote({ chainId: "tDVV", symbolIn: "ELF", symbolOut: "USDT", amountIn: "1" })
    ).rejects.toMatchObject({ code: "TIMEOUT" } satisfies Partial<DomainReadProviderError>);
    await expect(
      adapter.getQuote({ chainId: "tDVV", symbolIn: "ELF", symbolOut: "USDT", amountIn: "1" })
    ).rejects.toMatchObject({ code: "CIRCUIT_OPEN" } satisfies Partial<DomainReadProviderError>);
    await expect(adapter.getPair({ chainId: "tDVV", token0: "ELF", token1: "USDT" })).resolves.toMatchObject({
      pairId: "pair-1"
    });
  });

  it("rejects provider responses that do not remain bound to the curated request", async () => {
    const negativeSdk = awakenSdk();
    negativeSdk.getAwakenSwapQuote = vi.fn(async () => ({
      amountIn: "1",
      amountOut: "-1",
      splits: 1,
      distributions: []
    }));
    await expect(
      new AwakenAdapter({ networks: awakenNetworks(), sdk: negativeSdk }).getQuote({
        chainId: "tDVV",
        symbolIn: "ELF",
        symbolOut: "USDT",
        amountIn: "1"
      })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });

    for (const invalidFeeRate of [0.00001, 1.0001]) {
      const invalidFeeSdk = awakenSdk();
      invalidFeeSdk.getAwakenSwapQuote = vi.fn(async () => ({
        amountIn: "1",
        amountOut: "2",
        splits: 1,
        distributions: [{
          percent: 100,
          amountIn: "1",
          amountOut: "2",
          tokens: [{ symbol: "ELF" }, { symbol: "USDT" }],
          feeRates: [invalidFeeRate]
        }]
      }));
      await expect(
        new AwakenAdapter({ networks: awakenNetworks(), sdk: invalidFeeSdk }).getQuote({
          chainId: "tDVV",
          symbolIn: "ELF",
          symbolOut: "USDT",
          amountIn: "1"
        })
      ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });
    }

    const mismatchedQuoteSdk = awakenSdk();
    mismatchedQuoteSdk.getAwakenSwapQuote = vi.fn(async () => ({
      amountIn: "2",
      amountOut: "4",
      splits: 1,
      distributions: [{
        percent: 100,
        amountIn: "2",
        amountOut: "4",
        tokens: [{ symbol: "USDT" }, { symbol: "ELF" }],
        feeRates: [0.003]
      }]
    }));
    await expect(
      new AwakenAdapter({ networks: awakenNetworks(), sdk: mismatchedQuoteSdk }).getQuote({
        chainId: "tDVV",
        symbolIn: "ELF",
        symbolOut: "USDT",
        amountIn: "1"
      })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });

    const mismatchedPairSdk = awakenSdk();
    mismatchedPairSdk.getAwakenPair = vi.fn(async () => ({
      id: "pair-1",
      address: tdvvAddress,
      token0: { symbol: "BTC", decimals: 8 },
      token1: { symbol: "USDT", decimals: 6 },
      feeRate: "0.003",
      price: "2",
      tvl: "1000",
      valueLocked0: "500",
      valueLocked1: "1000"
    }));
    await expect(
      new AwakenAdapter({ networks: awakenNetworks(), sdk: mismatchedPairSdk }).getPair({
        chainId: "tDVV",
        token0: "ELF",
        token1: "USDT"
      })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });

    const addressSdk = awakenSdk();
    addressSdk.getAwakenLiquidityPositions = vi.fn(async () => ({ address: aelfAddress, positions: [] }));
    await expect(
      new AwakenAdapter({ networks: awakenNetworks(), sdk: addressSdk }).getLiquidityPositions({
        chainId: "tDVV",
        address: tdvvAddress
      })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });

    const dao = new TomorrowDaoAdapter({ apiBaseUrl: "https://dao.test", sdk: tomorrowDaoSdk() });
    await expect(
      dao.getProposalContext({ chainId: "AELF", proposalId: "proposal-1", daoId: "dao-1", address: aelfAddress })
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });

    const quoteSdk = eforestSdk();
    quoteSdk.getPriceQuote = vi.fn(async () => ({
      symbol: "FOREST-1",
      listingId: "listing-1",
      seller: tdvvAddress,
      quantity: "3",
      paymentSymbol: "USDT",
      unitPrice: "5",
      totalPrice: "15",
      observedAt: "2029-12-31T23:59:00.000Z",
      expiresAt: "2030-01-01T00:00:00.000Z"
    }));
    const nft = new EforestAdapter({ apiBaseUrl: "https://eforest.test", sdk: quoteSdk });
    await expect(
      nft.getPriceQuote({ chainId: "tDVV", symbol: "FOREST-1", quantity: "2", paymentSymbol: "ELF" })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });
  });

  it("enforces structural bounds on optional provider fields", () => {
    const circular: { child?: unknown } = {};
    circular.child = circular;
    expect(() => assertSafeProviderPayload("eforest", circular)).toThrowError(
      expect.objectContaining({ code: "MALFORMED_RESPONSE" })
    );
    expect(copyBoundedMetadata("eforest", undefined)).toBeUndefined();
    expect(() => copyBoundedMetadata("eforest", Object.fromEntries(
      Array.from({ length: 33 }, (_, index) => [`key-${index}`, "value"])
    ))).toThrowError(expect.objectContaining({ code: "MALFORMED_RESPONSE" }));
    expect(providerInteger("awaken", "2", "count", { minimum: 1, maximum: 3 })).toBe(2);
    expect(providerBoolean("tomorrowdao", undefined, "optional", { optional: true })).toBeUndefined();
    expect(optionalProviderAddress("eforest", undefined, "owner", "tDVV")).toBeUndefined();
  });

  it("classifies top-level undefined as a malformed provider response", async () => {
    const sdk = awakenSdk();
    sdk.getAwakenPair = vi.fn(async () => undefined);
    await expect(
      new AwakenAdapter({ networks: awakenNetworks(), sdk }).getPair({
        chainId: "tDVV",
        token0: "ELF",
        token1: "USDT"
      })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });
  });
});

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

function awakenSdk(pairExtra: Record<string, unknown> = {}): AwakenReadSdk {
  return {
    getAwakenSwapQuote: vi.fn(async () => ({
      amountIn: "1.25",
      amountOut: "2.5",
      splits: 1,
      distributions: [
        {
          percent: 100,
          amountIn: "1.25",
          amountOut: "2.5",
          tokens: [{ symbol: "ELF", decimals: 8 }, { symbol: "USDT", decimals: 6 }],
          feeRates: [0.003]
        }
      ]
    })),
    getAwakenPair: vi.fn(async () => ({
      id: "pair-1",
      address: tdvvAddress,
      token0: { symbol: "ELF", decimals: 8 },
      token1: { symbol: "USDT", decimals: 6 },
      feeRate: 0.003,
      price: 2,
      priceUSD: 2,
      tvl: 1000,
      volume24h: 50,
      valueLocked0: "500",
      valueLocked1: "1000",
      providerOnly: "not-public",
      ...pairExtra
    })),
    getAwakenLiquidityPositions: vi.fn(async (_config, params) => ({
      address: params.address,
      totalPositions: 1,
      positions: [
        {
          pairId: "pair-1",
          token0: { symbol: "ELF", decimals: 8 },
          token1: { symbol: "USDT", decimals: 6 },
          feeRate: "0.3%",
          lpTokenAmount: "3",
          lpTokenAmountOnChain: "3",
          token0Amount: "2",
          token1Amount: "4",
          assetUSD: 12.5,
          pairPrice: 2
        }
      ]
    }))
  };
}

function tomorrowDaoSdk(): TomorrowDaoReadSdk {
  return {
    listTomorrowDaoNetworkProposals: vi.fn(async () => ({
      success: true,
      data: {
        totalCount: 1,
        items: [
          {
            proposalId: "proposal-1",
            title: "Upgrade policy",
            status: "ACTIVE",
            proposer: aelfAddress,
            proposalType: "PARLIAMENT",
            expiredTime: "2030-01-01T00:00:00.000Z",
            providerOnly: "not-public"
          }
        ]
      }
    })),
    getTomorrowDaoNetworkProposal: vi.fn(async () => ({
      success: true,
      data: {
        proposalId: "proposal-1",
        title: "Upgrade policy",
        description: "Bounded change",
        status: "ACTIVE",
        proposer: aelfAddress,
        proposalType: "PARLIAMENT",
        expiredTime: "2030-01-01T00:00:00.000Z"
      }
    })),
    getTomorrowDaoProposalContext: vi.fn(async (_context, params) => ({
      success: true,
      data: {
        proposalId: params.proposalId,
        daoId: params.daoId,
        address: params.address,
        canVote: true,
        hasVoted: false,
        votingPower: "9007199254740993",
        balance: "9007199254740993",
        allowance: "100"
      }
    })),
    listTomorrowDaoProposalDiscussions: vi.fn(async (_context, params) => ({
      success: true,
      data: {
        totalCount: 1,
        items: [
          {
            id: "comment-1",
            proposalId: params.proposalId,
            author: aelfAddress,
            content: "Looks good",
            createTime: "2030-01-01T00:00:00.000Z"
          }
        ]
      }
    }))
  };
}

function eforestSdk(): EforestReadSdk {
  return {
    getCollection: vi.fn(async (_baseUrl, input) => ({
      symbol: input.symbol,
      name: "Forest",
      description: "Collection",
      owner: tdvvAddress,
      issuer: tdvvAddress,
      totalSupply: "9007199254740993",
      itemCount: 1,
      metadata: { category: "art" }
    })),
    getItem: vi.fn(async (_baseUrl, input) => ({
      symbol: input.symbol,
      collectionSymbol: "FOREST-0",
      name: "Tree",
      owner: tdvvAddress,
      issuer: tdvvAddress,
      supply: "1",
      burnable: true,
      metadata: { rarity: "unique" }
    })),
    getMarketDetail: vi.fn(async (_baseUrl, input) => ({
      symbol: input.symbol,
      listingId: "listing-1",
      seller: tdvvAddress,
      quantity: "1",
      paymentSymbol: "ELF",
      price: "5.125",
      expiresAt: "2030-01-01T00:00:00.000Z",
      status: "ACTIVE"
    })),
    getPriceQuote: vi.fn(async (_baseUrl, input) => ({
      symbol: input.symbol,
      listingId: "listing-1",
      seller: tdvvAddress,
      quantity: input.quantity,
      paymentSymbol: "ELF",
      unitPrice: "5.125",
      totalPrice: "10.25",
      observedAt: "2029-12-31T23:59:00.000Z",
      expiresAt: "2030-01-01T00:00:00.000Z"
    }))
  };
}
