import { describe, expect, it, vi } from "vitest";
import {
  EforestAdapter,
  type EforestReadSdk
} from "../../src/adapters/eforest-adapter.js";
import { EforestRuntimeSdk } from "../../src/adapters/eforest-runtime-sdk.js";
import { DomainReadProviderError } from "../../src/adapters/domain-provider-types.js";
import type { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";

const quotedAt = "2030-01-01T00:00:00.000Z";
const symbol = "ABCDEF";
const digestPattern = /^[a-f0-9]{64}$/u;
const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;

describe("eForest FT SEED quote provider contract", () => {
  it("normalizes an available quote into the exact canonical, expiring Gateway DTO", async () => {
    const quoteRead = vi.fn(async () => availablePayload({
      tokenPrice: { symbol: "ELF", amount: "2.5000" },
      providerOnly: "must-not-cross"
    }));
    const adapter = createAdapter(quoteRead);

    const first = await adapter.getTokenSeedQuote({ symbol });
    const second = await adapter.getTokenSeedQuote({ symbol });

    expect(first).toEqual({
      symbol,
      tokenType: "FT",
      status: "AVAILABLE",
      priceSymbol: "ELF",
      priceAmount: "2.5",
      quoteId: expect.stringMatching(digestPattern),
      contractSetHash: expect.stringMatching(digestPattern),
      quotedAt,
      expiresAt: "2030-01-01T00:00:45.000Z"
    });
    expect(second).toEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(JSON.stringify(first)).not.toContain("providerOnly");
    expect(quoteRead).toHaveBeenNthCalledWith(1, "https://forest.example/api/", symbol, "FT");
  });

  it.each([
    [0, "AVAILABLE", true],
    [1, "AUCTION", false],
    [2, "REGISTERED", false],
    [undefined, "UNKNOWN", false],
    [99, "UNKNOWN", false]
  ] as const)("maps provider status %s to %s without inventing purchasability", async (status, expected, priced) => {
    const payload = availablePayload({ status });
    if (status === undefined) delete payload.status;

    const quote = await createAdapter(vi.fn(async () => payload)).getTokenSeedQuote({ symbol });

    expect(quote.status).toBe(expected);
    expect("priceAmount" in quote).toBe(priced);
    expect("priceSymbol" in quote).toBe(priced);
    expect(quote.quoteId).toMatch(digestPattern);
  });

  it.each([
    ["missing symbol", { status: 0, tokenPrice: { symbol: "ELF", amount: 2 } }],
    ["mismatched symbol", availablePayload({ symbol: "ZZZZZZ" })],
    ["wrong token type", availablePayload({ tokenType: "NFT" })],
    ["missing price", { symbol, status: 0 }],
    ["missing price amount", availablePayload({ tokenPrice: { symbol: "ELF" } })],
    ["zero price", availablePayload({ tokenPrice: { symbol: "ELF", amount: 0 } })],
    ["negative price", availablePayload({ tokenPrice: { symbol: "ELF", amount: -1 } })],
    ["non-finite price", availablePayload({ tokenPrice: { symbol: "ELF", amount: Number.NaN } })],
    ["infinite price", availablePayload({ tokenPrice: { symbol: "ELF", amount: Number.POSITIVE_INFINITY } })],
    ["exponent price", availablePayload({ tokenPrice: { symbol: "ELF", amount: "1e3" } })],
    ["floating artifact", availablePayload({ tokenPrice: { symbol: "ELF", amount: 0.1 + 0.2 } })],
    ["payment mismatch", availablePayload({ tokenPrice: { symbol: "USDT", amount: 2 } })],
    ["non-object payload", [availablePayload()]],
    ["null payload", null],
    ["oversized payload", availablePayload({ providerOnly: "x".repeat(140_000) })]
  ] as const)("fails closed for malformed provider data: %s", async (_label, payload) => {
    await expect(
      createAdapter(vi.fn(async () => payload)).getTokenSeedQuote({ symbol })
    ).rejects.toBeInstanceOf(DomainReadProviderError);
  });

  it.each(["A", "ABCDEFGHIJ"])(
    "accepts the live provider FT symbol length boundary %j",
    async (validSymbol) => {
      const quoteRead = vi.fn(async (_apiBaseUrl: string, requestedSymbol: string) =>
        availablePayload({ symbol: requestedSymbol })
      );
      const adapter = createAdapter(quoteRead);

      await expect(adapter.getTokenSeedQuote({ symbol: validSymbol })).resolves.toMatchObject({
        symbol: validSymbol,
        tokenType: "FT"
      });
      expect(quoteRead).toHaveBeenCalledOnce();
      expect(quoteRead).toHaveBeenCalledWith(
        "https://forest.example/api/",
        validSymbol,
        "FT"
      );
    }
  );

  it.each([
    ["a digit", "ABCDE1"],
    ["eleven letters", "ABCDEFGHIJK"],
    ["lowercase letters", "abcDEF"],
    ["punctuation", "ABC-DEF"],
    ["surrounding whitespace", " ABCDEF "]
  ])(
    "rejects an FT symbol with %s (%j) before the SDK call",
    async (_reason, invalidSymbol) => {
      const quoteRead = vi.fn(async () => availablePayload());
      const adapter = createAdapter(quoteRead);

      await expect(adapter.getTokenSeedQuote({ symbol: invalidSymbol })).rejects.toThrow(
        /uppercase FT symbol between 1 and 10 letters/u
      );
      expect(quoteRead).not.toHaveBeenCalled();
    }
  );

  it("sanitizes provider failures and treats provider null as malformed, never free", async () => {
    const rawProviderBody = "provider-native-body-with-local-details";
    const unavailable = createAdapter(vi.fn(async () => {
      throw new Error(`HTTP 500 ${rawProviderBody}`);
    }));

    const error = await unavailable.getTokenSeedQuote({ symbol }).catch((cause: unknown) => cause);

    expect(error).toMatchObject({
      code: "UNAVAILABLE",
      message: "eforest read provider is unavailable"
    });
    expect(String(error)).not.toContain(rawProviderBody);
    expect(JSON.stringify(error)).not.toContain(rawProviderBody);

    await expect(
      createAdapter(vi.fn(async () => null)).getTokenSeedQuote({ symbol })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });
  });

  it("times out and opens the Token quote circuit without invoking a write", async () => {
    const quoteRead = vi.fn(async () => await new Promise<never>(() => undefined));
    const adapter = createAdapter(quoteRead, {}, { timeoutMs: 5, circuitFailureThreshold: 1 });

    await expect(adapter.getTokenSeedQuote({ symbol })).rejects.toMatchObject({ code: "TIMEOUT" });
    await expect(adapter.getTokenSeedQuote({ symbol })).rejects.toMatchObject({ code: "CIRCUIT_OPEN" });
    expect(quoteRead).toHaveBeenCalledTimes(1);
  });

  it("never extends provider freshness beyond the configured Gateway TTL", async () => {
    const shorter = await createAdapter(vi.fn(async () => availablePayload({
      expiresAt: "2030-01-01T00:00:10.000Z"
    }))).getTokenSeedQuote({ symbol });
    expect(shorter.expiresAt).toBe("2030-01-01T00:00:10.000Z");

    await expect(
      createAdapter(vi.fn(async () => availablePayload({ expiresAt: quotedAt }))).getTokenSeedQuote({ symbol })
    ).rejects.toMatchObject({ code: "MALFORMED_RESPONSE" });
  });

  it("keeps authorization identity stable across fresh reads with different clocks", async () => {
    const first = await quoteFor({ now: "2030-01-01T00:00:00.000Z" });
    const second = await quoteFor({ now: "2030-01-01T00:00:01.000Z" });

    expect(second.quoteId).toBe(first.quoteId);
    expect(second.quotedAt).toBe("2030-01-01T00:00:01.000Z");
    expect(second.expiresAt).toBe("2030-01-01T00:00:46.000Z");
    expect(second.quotedAt).not.toBe(first.quotedAt);
    expect(second.expiresAt).not.toBe(first.expiresAt);
  });

  it("invalidates quote identity for every stable commercial or authority fact", async () => {
    const base = await quoteFor();
    const changes = await Promise.all([
      quoteFor({ requestSymbol: "ZZZZZZ", payload: availablePayload({ symbol: "ZZZZZZ" }) }),
      quoteFor({ payload: availablePayload({ tokenPrice: { symbol: "ELF", amount: 3 } }) }),
      quoteFor({ payload: availablePayload({ status: 1 }) }),
      quoteFor({ env: { EFOREST_API_BASE_URL: "https://other-forest.example/api" } }),
      quoteFor({ env: { AELF_NODE_AELF_RPC_URL: "https://other-aelf-node.example/rpc" } }),
      quoteFor({ env: { EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("Z", "AELF") } })
    ]);

    for (const changed of changes) expect(changed.quoteId).not.toBe(base.quoteId);
    for (const changed of changes.slice(3, 6)) {
      expect(changed.contractSetHash).not.toBe(base.contractSetHash);
    }
  });

  it("keeps identity stable across object key order and URL trailing-slash normalization", async () => {
    const canonical = await quoteFor();
    const normalizedUrls = await quoteFor({
      env: {
        EFOREST_API_BASE_URL: "https://forest.example/api///",
        AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc///",
        AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc///"
      }
    });
    const reordered = await quoteFor({ reorderContractSet: true });

    expect(normalizedUrls).toEqual(canonical);
    expect(reordered).toEqual(canonical);
  });

  it("loads and caches only the curated runtime quote function with fixed FT input", async () => {
    const getEforestTokenSeedQuote = vi.fn(async () => availablePayload());
    const buySeed = vi.fn();
    const issueToken = vi.fn();
    const moduleLoader = vi.fn(async () => ({
      getEforestTokenSeedQuote,
      buySeed,
      issueToken
    }));
    const runtime = new EforestRuntimeSdk({
      chainReader: {} as DomainChainReadAdapter,
      tokenQuoteModuleLoader: moduleLoader
    });

    await runtime.getTokenSeedQuote("https://forest.example/api///", symbol, "FT");
    await runtime.getTokenSeedQuote("https://forest.example/api/", symbol, "FT");

    expect(moduleLoader).toHaveBeenCalledTimes(1);
    expect(getEforestTokenSeedQuote).toHaveBeenNthCalledWith(1, "https://forest.example/api", symbol, "FT");
    expect(moduleLoader.mock.results[0]?.value).toBeInstanceOf(Promise);
    expect(buySeed).not.toHaveBeenCalled();
    expect(issueToken).not.toHaveBeenCalled();
  });

  it("fails the runtime closed when the curated export is unavailable", async () => {
    const runtime = new EforestRuntimeSdk({
      chainReader: {} as DomainChainReadAdapter,
      tokenQuoteModuleLoader: async () => ({ buySeed: vi.fn() })
    });

    await expect(
      runtime.getTokenSeedQuote("https://forest.example/api/", symbol, "FT")
    ).rejects.toThrow(/missing getEforestTokenSeedQuote/u);
  });
});

function createAdapter(
  quoteRead: (apiBaseUrl: string, requestedSymbol: string, tokenType: "FT") => Promise<unknown>,
  envOverrides: Record<string, string | undefined> = {},
  executor: { timeoutMs?: number; circuitFailureThreshold?: number } = {},
  now = quotedAt,
  reorderContractSet = false
): EforestAdapter {
  const providerConfig = loadDomainProviderConfig(tokenLifecycleEnv(envOverrides)).eforest;
  const sdk = sdkWithQuote(quoteRead);
  const token = reorderContractSet
    ? reorder(providerConfig.token)
    : providerConfig.token;
  return new EforestAdapter({
    apiBaseUrl: providerConfig.apiBaseUrl!,
    sdk,
    tokenLifecycle: token,
    now: () => new Date(now),
    circuitOpenMs: 1_000,
    ...executor
  });
}

async function quoteFor(options: {
  requestSymbol?: string;
  payload?: Record<string, unknown>;
  env?: Record<string, string | undefined>;
  now?: string;
  reorderContractSet?: boolean;
} = {}) {
  const requestSymbol = options.requestSymbol ?? symbol;
  return await createAdapter(
    vi.fn(async () => options.payload ?? availablePayload()),
    options.env,
    {},
    options.now,
    options.reorderContractSet
  ).getTokenSeedQuote({ symbol: requestSymbol });
}

function sdkWithQuote(
  quoteRead: (apiBaseUrl: string, requestedSymbol: string, tokenType: "FT") => Promise<unknown>
): EforestReadSdk {
  return {
    getCollection: vi.fn(async () => ({})),
    getItem: vi.fn(async () => ({})),
    getMarketDetail: vi.fn(async () => ({})),
    getPriceQuote: vi.fn(async () => ({})),
    getTokenSeedQuote: quoteRead
  };
}

function availablePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    symbol,
    tokenType: "FT",
    status: 0,
    tokenPrice: { symbol: "ELF", amount: 2 },
    ...overrides
  };
}

function tokenLifecycleEnv(
  overrides: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  return {
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://forest.example/api",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    EFOREST_TOKEN_QUOTE_TTL_MS: "45000",
    AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: address("K", "AELF"),
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: address("L", "AELF"),
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: address("M", "AELF"),
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: address("N", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: address("O", "tDVV"),
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: address("P", "tDVV"),
    ...overrides
  };
}

function reorder<T>(value: T): T {
  if (Array.isArray(value)) return [...value].reverse().map((entry) => reorder(entry)) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .reverse()
      .map(([key, entry]) => [key, reorder(entry)])
  ) as T;
}
