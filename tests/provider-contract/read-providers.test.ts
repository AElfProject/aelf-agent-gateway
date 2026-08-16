import { describe, expect, it, vi } from "vitest";
import {
  OfficialAelfScanAdapter,
  createHttpAelfScanAdapterFromEnv,
  toRedactedRecord,
  type AelfScanSdk
} from "../../src/adapters/aelfscan-adapter.js";
import {
  ContractViewAdapter,
  OfficialAelfNodeContractViewProvider,
  ContractViewProviderUnavailableError,
  createOfficialAelfNodeContractViewProviderFromEnv,
  type AelfNodeContractViewSdk
} from "../../src/adapters/contract-view-adapter.js";
import {
  OfficialPortfolioProvider,
  createOfficialPortfolioProviderFromEnv,
  createUnavailablePortfolioProvider,
  PortfolioProviderUnavailableError,
  type PortfolioSdk
} from "../../src/adapters/portfolio-adapter.js";
import {
  ProviderCircuitBreaker,
  ProviderCircuitOpenError,
  ProviderTimeoutError
} from "../../src/adapters/provider-circuit-breaker.js";

const address = `ELF_${"A".repeat(48)}_AELF`;
const txId = "f".repeat(64);

describe("official read-provider anti-corruption adapters", () => {
  it("activates concrete default providers only from configured endpoints", () => {
    const readiness = createHttpAelfScanAdapterFromEnv({
      AELFSCAN_API_BASE_URL: "https://aelfscan.example"
    }).getReadiness();
    expect(readiness).toMatchObject({
      provider: "AelfScan",
      configured: true,
      runtime: { mode: "official-sdk" }
    });
    expect(readiness.status).toBe(readiness.runtime.status === "ready" ? "ready" : "degraded");
    expect(
      createUnavailablePortfolioProvider({ PORTKEY_ASSET_API_BASE_URL: "https://assets.example" })
    ).toBeInstanceOf(OfficialPortfolioProvider);
    expect(
      createOfficialAelfNodeContractViewProviderFromEnv({
        AELF_NODE_AELF_RPC_URL: "https://aelf-node.example",
        AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example"
      })
    ).toBeInstanceOf(OfficialAelfNodeContractViewProvider);
  });

  it("projects every AelfScan SDK response into bounded Gateway DTOs", async () => {
    const sdk = createAelfScanSdk({
      search: {
        accounts: [{ address, name: "Public wallet", privateKey: "must-not-leak" }],
        transaction: { transactionId: txId, status: "MINED" }
      },
      address: { address, balance: 12.5, txns: 7, rawKeystore: "must-not-leak" },
      transaction: {
        transactionId: txId,
        status: "MINED",
        methodName: "Transfer",
        blockHeight: 123,
        blockTime: "2030-01-01T00:00:00.000Z"
      },
      block: { blockHeight: 123, blockHash: "a".repeat(64), txns: 3, blockTime: "2030-01-01" },
      statistics: { transactions: 99, activeAddresses: 7, providerToken: "must-not-leak" },
      token: { symbol: "ELF", tokenName: "aelf", decimals: 8, holders: 42, supply: "1000" },
      nft: { collectionSymbol: "FOREST", symbol: "FOREST-42", owner: address, privateKey: "must-not-leak" },
      events: {
        logEvents: [
          {
            name: "Transferred",
            blockHeight: 120,
            transactionId: txId,
            data: { amount: "1", providerSecret: "must-not-leak" }
          }
        ]
      }
    });
    const adapter = new OfficialAelfScanAdapter({
      apiBaseUrl: "https://aelfscan.example",
      sdk
    });

    const search = await adapter.search({ query: address, chainId: "AELF" });
    const addressDetail = await adapter.getAddressDetail({ address, chainId: "AELF" });
    const transaction = await adapter.getTransactionDetail({ txId, chainId: "AELF" });
    const block = await adapter.getBlockDetail({ blockId: "123", chainId: "AELF" });
    const statistics = await adapter.getStatistics({ chainId: "AELF", fromBlock: 100, toBlock: 200 });
    const token = await adapter.getTokenDetail({ tokenId: "ELF", chainId: "AELF" });
    const nft = await adapter.getNftDetail({ collection: "FOREST", tokenId: "42", chainId: "AELF" });
    const events = await adapter.listContractEvents({
      contractAddress: address,
      chainId: "AELF",
      eventName: "Transferred",
      fromBlock: 100,
      toBlock: 200,
      limit: 10,
      offset: 0
    });

    expect(search.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "ADDRESS", id: address, address }),
        expect.objectContaining({ type: "TRANSACTION", id: txId, txId })
      ])
    );
    expect(addressDetail).toMatchObject({ address, balance: "12.5", transactionCount: 7 });
    expect(transaction).toMatchObject({ txId, status: "CONFIRMED", method: "Transfer", blockHeight: 123 });
    expect(block).toMatchObject({ blockHeight: 123, transactionCount: 3 });
    expect(statistics).toMatchObject({
      range: { fromBlock: 100, toBlock: 200 },
      metrics: { transactions: 99, activeAddresses: 7, providerToken: "[REDACTED]" }
    });
    expect(token).toMatchObject({ symbol: "ELF", name: "aelf", holders: 42, totalSupply: "1000" });
    expect(nft).toMatchObject({ collection: "FOREST", tokenId: "42", owner: address });
    expect(events.events[0]).toMatchObject({
      eventName: "Transferred",
      txId,
      data: { amount: "1", providerSecret: "[REDACTED]" }
    });

    const serialized = JSON.stringify({ search, addressDetail, transaction, block, statistics, token, nft, events });
    expect(serialized).not.toContain("must-not-leak");
    expect(serialized).not.toContain("rawKeystore");
    expect(search.rawDetails).toEqual({ provider: "AelfScan", providerTraceId: "sdk-trace" });
    expect(sdk.getLogEvents).toHaveBeenCalledWith(
      expect.objectContaining({ maxResultCount: 10, skipCount: 0, startBlockHeight: 100, endBlockHeight: 200 })
    );
  });

  it("rejects malformed official SDK envelopes without forwarding provider internals", async () => {
    const sdk = createAelfScanSdk({ address: "malformed" });
    const adapter = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk });

    await expect(adapter.getAddressDetail({ address, chainId: "AELF" })).rejects.toMatchObject({
      name: "ExplorerProviderUnavailableError",
      message: "AelfScan provider returned an invalid response"
    });
  });

  it("maps the exact pinned node failure spelling from AelfScan to FAILED", async () => {
    const sdk = createAelfScanSdk({
      transaction: { transactionId: txId, status: "NODEVALIDATIONFAILED" }
    });
    const adapter = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk });

    await expect(adapter.getTransactionDetail({ txId, chainId: "AELF" })).resolves.toMatchObject({
      status: "FAILED"
    });
  });

  it("normalizes AelfScan fallback collections, alternate statuses, and bounded public values", async () => {
    const sdk = createAelfScanSdk({
      search: {
        items: [
          { type: "BLOCK", blockNumber: "42", network: "AELF" },
          { category: "NFT", symbol: "FOREST-7", tokenName: "Forest #7" },
          { Type: "TX", Hash: txId },
          { id: "mystery" }
        ]
      },
      address: { Address: address, Balance: "7", Transactions: "8", TokenCount: "2", NFTCount: 1 },
      transaction: { Hash: txId, Status: "queued", From: address, To: address, BlockNumber: "9" },
      statistics: { Metrics: [1, true, null] },
      nft: { Metadata: ["public", { providerSecret: "redact-me" }] },
      events: {
        items: [
          {
            ContractAddress: address,
            EventName: "IndexedEvent",
            Height: "11",
            Hash: txId,
            LogIndex: "3",
            indexed: ["topic"],
            nonIndexed: { amount: "1" }
          }
        ]
      }
    });
    const adapter = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example/path///", sdk });

    const search = await adapter.search({ query: "fallback" });
    expect(search).not.toHaveProperty("chainId");
    expect(search.results.map((item) => item.type)).toEqual(["BLOCK", "TOKEN", "TRANSACTION", "UNKNOWN"]);
    expect(search.results[0]).toMatchObject({ id: "42", blockHeight: 42, metadata: { network: "AELF" } });
    await expect(adapter.getAddressDetail({ address, chainId: "AELF" })).resolves.toMatchObject({
      balance: "7",
      transactionCount: 8,
      tokenCount: 2,
      nftCount: 1
    });
    await expect(adapter.getTransactionDetail({ txId, chainId: "AELF" })).resolves.toMatchObject({
      status: "PENDING",
      blockHeight: 9
    });
    await expect(adapter.getStatistics({ chainId: "AELF" })).resolves.toEqual({
      chainId: "AELF",
      metrics: { items: [1, true, null] },
      rawDetails: { provider: "AelfScan", providerTraceId: "sdk-trace" }
    });
    await expect(adapter.getNftDetail({ collection: "FOREST", tokenId: "FOREST-7", chainId: "AELF" })).resolves.toMatchObject({
      metadata: { items: ["public", { providerSecret: "[REDACTED]" }] }
    });
    await expect(
      adapter.listContractEvents({
        contractAddress: address,
        chainId: "AELF",
        limit: 500,
        offset: 2
      })
    ).resolves.toMatchObject({
      events: [
        {
          eventName: "IndexedEvent",
          blockHeight: 11,
          txId,
          index: 3,
          data: { indexed: ["topic"], nonIndexed: { amount: "1" } }
        }
      ]
    });
    expect(sdk.getLogEvents).toHaveBeenCalledWith(expect.objectContaining({ maxResultCount: 100, skipCount: 2 }));

    expect(toRedactedRecord("x".repeat(2_100))).toEqual({ value: `${"x".repeat(2_048)}[TRUNCATED]` });
    expect(toRedactedRecord(undefined)).toEqual({ value: "undefined" });
    expect(toRedactedRecord({ a: { b: { c: { d: { e: "too-deep" } } } } })).toEqual({
      a: { b: { c: { d: { e: "[TRUNCATED]" } } } }
    });
  });

  it("maps AelfScan provider failures, missing configuration, and unsafe trace ids", async () => {
    const unavailableSdk = createAelfScanSdk({});
    unavailableSdk.search = vi.fn(async () => ({
      success: false,
      error: { code: "RATE_LIMITED" },
      traceId: "provider-internal"
    }));
    const unavailable = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk: unavailableSdk });
    await expect(unavailable.search({ query: "failure", chainId: "AELF" })).rejects.toMatchObject({
      message: "AelfScan provider unavailable",
      details: { providerCode: "RATE_LIMITED" }
    });

    const thrownSdk = createAelfScanSdk({});
    thrownSdk.search = vi.fn(async () => Promise.reject(new TypeError("provider detail")));
    const thrown = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk: thrownSdk });
    await expect(thrown.search({ query: "failure" })).rejects.toMatchObject({
      details: { cause: "TypeError" }
    });

    const unconfigured = new OfficialAelfScanAdapter({ sdk: createAelfScanSdk({}) });
    expect(unconfigured.getReadiness()).toMatchObject({ configured: false, status: "degraded" });
    await expect(unconfigured.search({ query: "failure" })).rejects.toThrow("AelfScan provider unavailable");

    const invalidTraceSdk = createAelfScanSdk({ address: { address } });
    invalidTraceSdk.getAddressDetail = vi.fn(async () => ({
      success: true,
      data: { address },
      traceId: "unsafe trace with spaces"
    }));
    await expect(
      new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk: invalidTraceSdk }).getAddressDetail({
        address,
        chainId: "AELF"
      })
    ).resolves.toMatchObject({ rawDetails: { providerTraceId: "unavailable" } });
  });

  it("validates AelfScan endpoint options and rejects invalid block identifiers", async () => {
    const sdk = createAelfScanSdk({});
    for (const apiBaseUrl of ["not-a-url", "ftp://aelfscan.example", "https://user:pass@aelfscan.example", "https://aelfscan.example?q=1", "https://aelfscan.example/#fragment"]) {
      expect(() => new OfficialAelfScanAdapter({ apiBaseUrl, sdk })).toThrow(/AelfScan apiBaseUrl/u);
    }
    const adapter = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk });
    await expect(adapter.getBlockDetail({ blockId: "-1", chainId: "AELF" })).rejects.toThrow(
      "AelfScan provider returned an invalid response"
    );
    await expect(adapter.getBlockDetail({ blockId: "not-a-block", chainId: "AELF" })).rejects.toThrow(
      "AelfScan provider returned an invalid response"
    );
    adapter.dispose();

    const externalBreaker = new ProviderCircuitBreaker({ timeoutMs: 100, failureThreshold: 1, openDurationMs: 100 });
    const external = new OfficialAelfScanAdapter({ apiBaseUrl: "https://aelfscan.example", sdk, circuitBreaker: externalBreaker });
    external.dispose();
    expect(externalBreaker.size).toBe(0);
  });

  it("maps Portkey public asset responses and never invokes write-capable SDK methods", async () => {
    const sdk = createPortfolioSdk();
    const provider = new OfficialPortfolioProvider({
      apiBaseUrl: "https://assets.example",
      sdk
    });

    const tokenPayload = await provider.getTokenList({ chainId: "AELF", address, walletId: "wallet-1" });
    const portfolioPayload = await provider.getPortfolio({ chainId: "AELF", address, walletId: "wallet-1" });

    expect(tokenPayload).toMatchObject({
      address,
      tokens: [
        {
          symbol: "ELF",
          balanceRaw: "123456789",
          decimals: 8,
          tokenContractAddress: "ELF_TOKEN"
        }
      ]
    });
    expect(portfolioPayload).toMatchObject({
      address,
      nfts: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }]
    });
    expect(sdk.getTokenList).toHaveBeenCalledWith(
      { network: "mainnet", apiUrl: "https://assets.example" },
      expect.objectContaining({ address, chainId: "AELF", maxResultCount: 100 })
    );
    expect(sdk.transfer).not.toHaveBeenCalled();
    expect(sdk.callSendMethod).not.toHaveBeenCalled();
  });

  it("normalizes nested portfolio payloads, chainless collections, and NFT token-id fallbacks", async () => {
    const sdk: PortfolioSdk = {
      getTokenList: vi.fn(async () => ({
        Data: {
          Items: [
            { ChainId: "AELF", Symbol: "CPU", BalanceRaw: 12, Decimals: "2", ContractAddress: "ELF_CPU" },
            { ChainId: "tDVV", Symbol: "CPU", Balance: "99" },
            "ignore"
          ]
        }
      })),
      getNFTCollections: vi.fn(async () => [
        { CollectionName: "Forest", CollectionSymbol: "FOREST" },
        { ChainId: "AELF", Name: "No symbol" },
        { ChainId: "tDVV", Symbol: "WRONG" }
      ]),
      getNFTItems: vi.fn(async () => ({
        list: [
          { ChainId: "AELF", Symbol: "FOREST-42", Balance: 1 },
          { Symbol: "NOSEPARATOR", AmountRaw: "2" },
          { ChainId: "tDVV", Symbol: "FOREST-99" }
        ]
      }))
    };
    const provider = new OfficialPortfolioProvider({ apiBaseUrl: "https://assets.example/path///", sdk });

    await expect(provider.getTokenList({ chainId: "AELF", address, walletId: "wallet-alt" })).resolves.toEqual({
      address,
      tokens: [{ symbol: "CPU", balanceRaw: "12", decimals: 2, tokenContractAddress: "ELF_CPU" }]
    });
    await expect(provider.getPortfolio({ chainId: "AELF", address, walletId: "wallet-alt" })).resolves.toMatchObject({
      nfts: [
        { collection: "Forest", tokenId: "42", amountRaw: "1" },
        { collection: "Forest", tokenId: "NOSEPARATOR", amountRaw: "2" }
      ]
    });
    expect(sdk.getNFTItems).toHaveBeenCalledTimes(1);
    expect(provider.getReadiness()).toMatchObject({
      provider: "portkey-assets",
      configured: true,
      status: "ready"
    });
    provider.dispose();
  });

  it("maps portfolio provider failures and retains explicit unavailable errors", async () => {
    const failedSdk: PortfolioSdk = {
      getTokenList: vi.fn(async () => Promise.reject(new TypeError("provider internals"))),
      getNFTCollections: vi.fn(async () => []),
      getNFTItems: vi.fn(async () => [])
    };
    const failed = new OfficialPortfolioProvider({ apiBaseUrl: "https://assets.example", sdk: failedSdk });
    await expect(failed.getTokenList({ chainId: "AELF", address, walletId: "wallet-failed" })).rejects.toMatchObject({
      message: "Portfolio provider unavailable",
      details: { cause: "TypeError" }
    });

    const explicit = new PortfolioProviderUnavailableError("explicit unavailable", { provider: "fixture" });
    failedSdk.getTokenList = vi.fn(async () => Promise.reject(explicit));
    await expect(failed.getTokenList({ chainId: "AELF", address, walletId: "wallet-failed" })).rejects.toBe(explicit);

    const nftFailureSdk = createPortfolioSdk();
    nftFailureSdk.getNFTCollections = vi.fn(async () => Promise.reject("offline"));
    const nftFailure = new OfficialPortfolioProvider({ apiBaseUrl: "https://assets.example", sdk: nftFailureSdk });
    await expect(nftFailure.getPortfolio({ chainId: "AELF", address, walletId: "wallet-failed" })).rejects.toMatchObject({
      message: "Portfolio provider unavailable",
      details: undefined
    });
  });

  it("validates portfolio endpoint composition and exposes stable unavailable factories", async () => {
    expect(createOfficialPortfolioProviderFromEnv({})).toBeUndefined();
    const unavailable = createUnavailablePortfolioProvider({});
    await expect(unavailable.getPortfolio({ chainId: "AELF", address, walletId: "wallet-none" })).rejects.toThrow(
      "Portfolio provider unavailable"
    );
    await expect(unavailable.getTokenList?.({ chainId: "AELF", address, walletId: "wallet-none" })).rejects.toThrow(
      "Portfolio provider unavailable"
    );

    const sdk = createPortfolioSdk();
    for (const apiBaseUrl of [
      "ftp://assets.example",
      "https://user:pass@assets.example",
      "https://assets.example?q=1",
      "https://assets.example/#fragment"
    ]) {
      expect(() => new OfficialPortfolioProvider({ apiBaseUrl, sdk })).toThrow(/Portfolio apiBaseUrl/u);
    }

    const breaker = new ProviderCircuitBreaker({ timeoutMs: 100, failureThreshold: 1, openDurationMs: 100 });
    const external = new OfficialPortfolioProvider({ apiBaseUrl: "https://assets.example", sdk, circuitBreaker: breaker });
    external.dispose();
    expect(breaker.size).toBe(0);
  });

  it("normalizes base and chain-formatted contracts before calling the official contract view SDK", async () => {
    const callContractView = vi.fn(async (_input: Parameters<AelfNodeContractViewSdk["callContractView"]>[0]) => ({
      ok: true,
      data: { value: "42" },
      traceId: "node-sdk-trace"
    }));
    const sdk: AelfNodeContractViewSdk = {
      callContractView
    };
    const provider = new OfficialAelfNodeContractViewProvider({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });
    const adapter = new ContractViewAdapter(provider);
    const baseContract = "B".repeat(48);

    await expect(
      adapter.viewContract({
        chainId: "AELF",
        contractAddress: baseContract,
        methodName: "GetValue",
        params: { key: "base" }
      })
    ).resolves.toEqual({ value: "42" });
    await expect(
      adapter.viewContract({
        chainId: "AELF",
        contractAddress: `ELF_${baseContract}_AELF`,
        methodName: "GetValue",
        params: { key: "aelf" }
      })
    ).resolves.toEqual({ value: "42" });
    await expect(
      adapter.viewContract({
        chainId: "tDVV",
        contractAddress: `ELF_${baseContract}_tDVV`,
        methodName: "GetValue",
        params: { key: "tdvv" }
      })
    ).resolves.toEqual({ value: "42" });
    expect(callContractView.mock.calls.map(([input]) => input)).toEqual([
      {
        chainId: "AELF",
        rpcUrl: "https://aelf-node.example/",
        contractAddress: baseContract,
        methodName: "GetValue",
        params: { key: "base" }
      },
      {
        chainId: "AELF",
        rpcUrl: "https://aelf-node.example/",
        contractAddress: baseContract,
        methodName: "GetValue",
        params: { key: "aelf" }
      },
      {
        chainId: "tDVV",
        rpcUrl: "https://tdvv-node.example/",
        contractAddress: baseContract,
        methodName: "GetValue",
        params: { key: "tdvv" }
      }
    ]);
    expect(JSON.stringify(callContractView.mock.calls)).not.toMatch(/privateKey|signer|password/iu);
  });

  it("fails closed before provider invocation when a contract suffix mismatches the requested chain", async () => {
    const viewContract = vi.fn(async () => ({ value: "must-not-run" }));
    const adapter = new ContractViewAdapter({ viewContract });

    await expect(
      adapter.viewContract({
        chainId: "tDVV",
        contractAddress: `ELF_${"B".repeat(48)}_AELF`,
        methodName: "GetValue",
        params: {}
      })
    ).rejects.toMatchObject({ code: "CONTRACT_PROVIDER_UNAVAILABLE", statusCode: 503 });
    expect(viewContract).not.toHaveBeenCalled();
  });

  it("fails closed for missing and failed contract-view nodes with safe provider diagnostics", async () => {
    expect(createOfficialAelfNodeContractViewProviderFromEnv({})).toBeUndefined();
    const missing = new OfficialAelfNodeContractViewProvider({ sdk: { callContractView: vi.fn() } });
    await expect(
      missing.viewContract({ chainId: "AELF", contractAddress: address, methodName: "Get", params: {} })
    ).rejects.toBeInstanceOf(ContractViewProviderUnavailableError);

    const failedSdk: AelfNodeContractViewSdk = {
      callContractView: vi.fn(async () => ({
        ok: false,
        error: { code: "VIEW_REJECTED" },
        traceId: "safe-trace"
      }))
    };
    const failed = new OfficialAelfNodeContractViewProvider({ aelfRpcUrl: "https://aelf.example", sdk: failedSdk });
    await expect(
      failed.viewContract({ chainId: "AELF", contractAddress: address, methodName: "Get", params: {} })
    ).rejects.toMatchObject({ details: { providerCode: "VIEW_REJECTED" } });

    failedSdk.callContractView = vi.fn(async () => Promise.reject(new TypeError("private detail")));
    await expect(
      failed.viewContract({ chainId: "AELF", contractAddress: address, methodName: "Get", params: {} })
    ).rejects.toMatchObject({ details: { cause: "TypeError" } });
  });

  it("reports sanitized contract-view readiness and keeps external provider ownership", async () => {
    const breaker = new ProviderCircuitBreaker({ timeoutMs: 100, failureThreshold: 1, openDurationMs: 100 });
    const provider = new OfficialAelfNodeContractViewProvider({
      aelfRpcUrl: "https://aelf.example",
      tdvvRpcUrl: "https://tdvv.example",
      sdk: { callContractView: vi.fn() },
      circuitBreaker: breaker
    });
    expect(provider.getReadiness()).toMatchObject({
      chains: { AELF: { configured: true }, tDVV: { configured: true } },
      runtime: { status: "ready" }
    });
    provider.dispose();
    expect(breaker.size).toBe(0);

    const injected = { viewContract: vi.fn(async () => ({ value: "ok" })), dispose: vi.fn() };
    const adapter = new ContractViewAdapter(injected);
    await expect(
      adapter.viewContract({ chainId: "AELF", contractAddress: address, methodName: "Get", params: {} })
    ).resolves.toEqual({ value: "ok" });
    adapter.dispose();
    expect(injected.dispose).not.toHaveBeenCalled();

    injected.viewContract.mockRejectedValueOnce(new Error("private"));
    await expect(
      adapter.viewContract({ chainId: "AELF", contractAddress: address, methodName: "Get", params: {} })
    ).rejects.toMatchObject({ code: "CONTRACT_PROVIDER_UNAVAILABLE", statusCode: 503 });
  });
});

describe("ProviderCircuitBreaker", () => {
  it("opens, half-opens, closes, and leaves unrelated capability keys available", async () => {
    let now = 0;
    const breaker = new ProviderCircuitBreaker({
      timeoutMs: 100,
      failureThreshold: 2,
      openDurationMs: 50,
      now: () => now
    });
    const failed = async () => {
      throw new Error("provider down");
    };

    await expect(breaker.execute("aelfscan:search:AELF", failed)).rejects.toThrow("provider down");
    await expect(breaker.execute("aelfscan:search:AELF", failed)).rejects.toThrow("provider down");
    expect(breaker.getState("aelfscan:search:AELF")).toBe("OPEN");
    await expect(breaker.execute("aelfscan:search:AELF", async () => "blocked")).rejects.toBeInstanceOf(
      ProviderCircuitOpenError
    );
    await expect(breaker.execute("aelfscan:token:tDVV", async () => "healthy")).resolves.toBe("healthy");

    now = 50;
    await expect(breaker.execute("aelfscan:search:AELF", async () => "recovered")).resolves.toBe("recovered");
    expect(breaker.getState("aelfscan:search:AELF")).toBe("CLOSED");
    breaker.dispose();
    expect(breaker.size).toBe(0);
  });

  it("bounds a hung provider call and clears its timeout", async () => {
    vi.useFakeTimers();
    try {
      const breaker = new ProviderCircuitBreaker({ timeoutMs: 20, failureThreshold: 1, openDurationMs: 50 });
      const result = breaker.execute("portfolio:tokens:AELF", async () => await new Promise<never>(() => undefined));
      const rejection = expect(result).rejects.toBeInstanceOf(ProviderTimeoutError);

      await vi.advanceTimersByTimeAsync(20);
      await rejection;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

function createAelfScanSdk(fixtures: {
  search?: unknown;
  address?: unknown;
  transaction?: unknown;
  block?: unknown;
  statistics?: unknown;
  token?: unknown;
  nft?: unknown;
  events?: unknown;
}): AelfScanSdk & Record<string, ReturnType<typeof vi.fn>> {
  const result = (data: unknown) => ({ success: true, data, traceId: "sdk-trace", raw: { apiKey: "must-not-leak" } });
  return {
    search: vi.fn(async () => result(fixtures.search ?? {})),
    getAddressDetail: vi.fn(async () => result(fixtures.address ?? {})),
    getTransactionDetail: vi.fn(async () => result(fixtures.transaction ?? {})),
    getBlockDetail: vi.fn(async () => result(fixtures.block ?? {})),
    getBlockchainOverview: vi.fn(async () => result(fixtures.statistics ?? {})),
    getTokenDetail: vi.fn(async () => result(fixtures.token ?? {})),
    getNftItemDetail: vi.fn(async () => result(fixtures.nft ?? {})),
    getLogEvents: vi.fn(async () => result(fixtures.events ?? { logEvents: [] }))
  };
}

function createPortfolioSdk(): PortfolioSdk & {
  transfer: ReturnType<typeof vi.fn>;
  callSendMethod: ReturnType<typeof vi.fn>;
} {
  return {
    getTokenList: vi.fn(async () => ({
      data: [
        {
          chainId: "AELF",
          symbol: "ELF",
          price: 1,
          balance: "123456789",
          decimals: 8,
          balanceInUsd: "1.23",
          tokenContractAddress: "ELF_TOKEN",
          imageUrl: "https://images.example/elf.png",
          privateKey: "must-not-leak"
        },
        {
          chainId: "tDVV",
          symbol: "ELF",
          balance: "999",
          decimals: 8,
          tokenContractAddress: "TDVV_TOKEN"
        }
      ],
      totalRecordCount: 2,
      totalBalanceInUsd: "1.23"
    })),
    getNFTCollections: vi.fn(async () => ({
      data: [{ chainId: "AELF", collectionName: "Forest", symbol: "FOREST", itemCount: 1 }],
      totalRecordCount: 1
    })),
    getNFTItems: vi.fn(async () => ({
      data: [{ alias: "Forest #42", balance: "1", chainId: "AELF", symbol: "FOREST-42", tokenId: "42" }],
      totalRecordCount: 1
    })),
    transfer: vi.fn(),
    callSendMethod: vi.fn()
  };
}
