import { describe, expect, it, vi } from "vitest";
import {
  computeEforestNftSeedQuoteDigest,
  EforestAdapter,
  type EforestNftCollectionSeedQuote,
  type EforestReadSdk
} from "../../src/adapters/eforest-adapter.js";
import { EforestRuntimeSdk } from "../../src/adapters/eforest-runtime-sdk.js";
import { NftSeedReader } from "../../src/adapters/nft-seed-reader.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import type { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";

const now = "2030-01-01T00:00:00.000Z";
const digest = /^[a-f0-9]{64}$/u;

describe("eForest NFT collection SEED quote provider contract", () => {
  it("normalizes only the explicit NFT identity, ELF price and reviewed contract set", async () => {
    const quoteRead = vi.fn(async () => quotePayload({ providerOnly: "discard-me" }));
    const adapter = createAdapter(quoteRead);

    const quote = await adapter.getNftCollectionSeedQuote({ symbol: "NYXART-0" });

    expect(quote).toEqual({
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol: "NYXART-0",
      available: true,
      priceSymbol: "ELF",
      price: "2",
      priceRaw: "200000000",
      quotedAt: now,
      expiresAt: "2030-01-01T00:00:45.000Z",
      contractSetHash: expect.stringMatching(digest),
      quoteDigest: expect.stringMatching(digest)
    });
    expect(Object.isFrozen(quote)).toBe(true);
    expect(JSON.stringify(quote)).not.toContain("providerOnly");
    expect(quoteRead).toHaveBeenCalledWith(
      "https://forest.example/api/",
      "NYXART",
      "NFT"
    );
  });

  it.each([
    ["NYXART-0", "NYXART"],
    ["NYXARTA-0", "NYXARTA"]
  ] as const)("binds the closed collection fallback %s to provider base %s", async (symbol, providerSymbol) => {
    const quoteRead = vi.fn(async () => quotePayload({ symbol }));
    await expect(createAdapter(quoteRead).getNftCollectionSeedQuote({ symbol }))
      .resolves.toMatchObject({ symbol, assetType: "NFT_COLLECTION", providerTokenType: "NFT" });
    expect(quoteRead).toHaveBeenCalledWith("https://forest.example/api/", providerSymbol, "NFT");
  });

  it.each(["ART-0", "NYXARTB-0", "NYXART-1", "NYXART", " nyxart-0 "])(
    "rejects non-reviewed symbol %s before provider I/O",
    async (symbol) => {
      const quoteRead = vi.fn(async () => quotePayload());
      await expect(createAdapter(quoteRead).getNftCollectionSeedQuote({ symbol }))
        .rejects.toThrow(/NYXART-0|fallback|collection symbol/iu);
      expect(quoteRead).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["FT response", quotePayload({ tokenType: "FT" })],
    ["missing type", omit(quotePayload(), "tokenType")],
    ["wrong symbol", quotePayload({ symbol: "NYXARTA-0" })],
    ["non ELF price", quotePayload({ tokenPrice: { symbol: "USDT", amount: "2" } })],
    ["missing price", omit(quotePayload(), "tokenPrice")],
    ["unknown wrapper", { payload: quotePayload() }],
    ["ambiguous wrapper", { data: quotePayload(), result: quotePayload() }],
    ["nested wrapper", { data: { result: quotePayload() } }]
  ] as const)("fails closed for %s", async (_label, payload) => {
    await expect(createAdapter(vi.fn(async () => payload)).getNftCollectionSeedQuote({
      symbol: "NYXART-0"
    })).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });
  });

  it("bounds the provider call and never invokes a write export", async () => {
    const quoteRead = vi.fn(async () => await new Promise<never>(() => undefined));
    const adapter = createAdapter(quoteRead, 5);

    await expect(adapter.getNftCollectionSeedQuote({ symbol: "NYXART-0" }))
      .rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("passes NFT through the curated read-only runtime and ignores write exports", async () => {
    const getEforestTokenSeedQuote = vi.fn(async () => quotePayload());
    const buySeed = vi.fn();
    const runtime = new EforestRuntimeSdk({
      chainReader: {} as DomainChainReadAdapter,
      tokenQuoteModuleLoader: async () => ({ getEforestTokenSeedQuote, buySeed })
    });

    await runtime.getTokenSeedQuote("https://forest.example/api///", "NYXART", "NFT");

    expect(getEforestTokenSeedQuote).toHaveBeenCalledWith(
      "https://forest.example/api",
      "NYXART",
      "NFT"
    );
    expect(buySeed).not.toHaveBeenCalled();
  });

  it("re-quotes before prepare while preserving the issued local window and digest", async () => {
    const issued = normalizedQuote();
    const refreshed = normalizedQuote({
      quotedAt: "2030-01-01T00:00:01.000Z",
      expiresAt: "2030-01-01T00:00:46.000Z"
    });
    const quoteReader = {
      getNftCollectionSeedQuote: vi.fn()
        .mockResolvedValueOnce(issued)
        .mockResolvedValueOnce(refreshed)
    };
    const reader = new NftSeedReader(quoteReader, {} as never, { now: () => new Date(now) });

    await expect(reader.getQuote({ symbol: "NYXART-0" })).resolves.toEqual(issued);
    await expect(reader.getQuote({
      symbol: "NYXART-0",
      expectedQuoteDigest: issued.quoteDigest
    })).resolves.toEqual(issued);
    expect(quoteReader.getNftCollectionSeedQuote).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["symbol", { symbol: "NYXARTA-0" }],
    ["token type", { providerTokenType: "FT" as never }],
    ["availability", { available: false }],
    ["payment", { priceSymbol: "USDT" as never }],
    ["price", { price: "2.1", priceRaw: "210000000" }],
    ["contract set", { contractSetHash: "f".repeat(64) }]
  ] as const)("rejects execution-time %s drift", async (_label, drift) => {
    const issued = normalizedQuote();
    const quoteReader = {
      getNftCollectionSeedQuote: vi.fn()
        .mockResolvedValueOnce(issued)
        .mockResolvedValueOnce(normalizedQuote(drift))
    };
    const reader = new NftSeedReader(quoteReader, {} as never, { now: () => new Date(now) });

    await reader.getQuote({ symbol: "NYXART-0" });
    await expect(reader.getQuote({
      symbol: "NYXART-0",
      expectedQuoteDigest: issued.quoteDigest
    })).rejects.toThrow(/quote|drift|changed/iu);
  });

  it("rejects an expired issued local quote before prepare", async () => {
    const issued = normalizedQuote({ expiresAt: "2030-01-01T00:00:01.000Z" });
    const quoteReader = { getNftCollectionSeedQuote: vi.fn(async () => issued) };
    const reader = new NftSeedReader(quoteReader, {} as never, {
      now: () => new Date("2030-01-01T00:00:01.001Z")
    });

    await reader.getQuote({ symbol: "NYXART-0" });
    await expect(reader.getQuote({
      symbol: "NYXART-0",
      expectedQuoteDigest: issued.quoteDigest
    })).rejects.toThrow(/expired|stale|quote/iu);
    expect(quoteReader.getNftCollectionSeedQuote).toHaveBeenCalledTimes(1);
  });

  it("rejects a missing or replaced issued quote before provider re-quote", async () => {
    const issued = normalizedQuote();
    const quoteReader = { getNftCollectionSeedQuote: vi.fn(async () => issued) };
    const reader = new NftSeedReader(quoteReader, {} as never, { now: () => new Date(now) });

    await expect(reader.getQuote({
      symbol: "NYXART-0",
      expectedQuoteDigest: issued.quoteDigest
    })).rejects.toThrow(/unavailable|changed|quote/iu);
    expect(quoteReader.getNftCollectionSeedQuote).not.toHaveBeenCalled();

    await reader.getQuote({ symbol: "NYXART-0" });
    await expect(reader.getQuote({
      symbol: "NYXART-0",
      expectedQuoteDigest: "f".repeat(64)
    })).rejects.toThrow(/unavailable|changed|quote/iu);
    expect(quoteReader.getNftCollectionSeedQuote).toHaveBeenCalledTimes(1);
  });
});

function createAdapter(
  quoteRead: (baseUrl: string, symbol: string, tokenType: "FT" | "NFT") => Promise<unknown>,
  timeoutMs = 15_000
): EforestAdapter {
  const config = loadDomainProviderConfig(tokenEnv()).eforest;
  const sdk = {
    getCollection: vi.fn(),
    getItem: vi.fn(),
    getMarketDetail: vi.fn(),
    getPriceQuote: vi.fn(),
    getTokenSeedQuote: quoteRead
  } satisfies EforestReadSdk;
  return new EforestAdapter({
    apiBaseUrl: config.apiBaseUrl!,
    sdk,
    tokenLifecycle: config.token,
    nftSeedQuoteEnabled: true,
    now: () => new Date(now),
    timeoutMs,
    circuitFailureThreshold: 1,
    circuitOpenMs: 1_000
  });
}

function quotePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    symbol: "NYXART-0",
    tokenType: "NFT",
    status: 0,
    tokenPrice: { symbol: "ELF", amount: "2.00000000" },
    expireTime: 1_924_992_000,
    ...overrides
  };
}

function normalizedQuote(
  overrides: Partial<EforestNftCollectionSeedQuote> = {}
): EforestNftCollectionSeedQuote {
  const input = {
    assetType: "NFT_COLLECTION" as const,
    providerTokenType: "NFT" as const,
    symbol: "NYXART-0" as const,
    available: true,
    priceSymbol: "ELF" as const,
    price: "2",
    priceRaw: "200000000",
    quotedAt: now,
    expiresAt: "2030-01-01T00:00:45.000Z",
    contractSetHash: "c".repeat(64),
    ...overrides
  };
  return Object.freeze({
    ...input,
    quoteDigest: computeEforestNftSeedQuoteDigest(input)
  });
}

function omit(value: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

function tokenEnv(): Record<string, string> {
  const address = (marker: string, chain: "AELF" | "tDVV") =>
    `ELF_${marker.repeat(48)}_${chain}`;
  return {
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://forest.example/api",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    EFOREST_TOKEN_QUOTE_TTL_MS: "45000",
    AELF_NODE_AELF_RPC_URL: "https://aelf.example/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv.example/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: address("K", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("L", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: address("M", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: address("N", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: address("O", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: address("P", "tDVV")
  };
}
