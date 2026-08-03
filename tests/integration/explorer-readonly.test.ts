import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  ExplorerProviderUnavailableError,
  HttpAelfScanAdapter,
  type AelfScanAdapter,
  type AelfScanSdk
} from "../../src/adapters/aelfscan-adapter.js";

const authHeaders = {
  authorization: "Bearer test-gateway-token",
  "x-nyxid-user-id": "user_explorer",
  "x-nyxid-agent-id": "agent_explorer"
};

const adminHeaders = {
  authorization: "Bearer test-gateway-token",
  "x-nyxid-user-id": "user_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};

const txId = "f".repeat(64);
const address = `ELF_${"A".repeat(48)}_AELF`;
const blockHash = "a".repeat(64);

describe("HTTP integration boundary: AelfScan read-only explorer routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const signer = {
    loadPrivateKey: vi.fn(),
    signTransaction: vi.fn(),
    broadcastTransaction: vi.fn()
  };

  beforeAll(async () => {
    const sdkResult = (data: unknown) => ({
      success: true,
      data,
      traceId: "aelfscan-sdk-trace",
      raw: {
        Authorization: "Bearer provider-secret",
        "X-NyxID-Delegation-Token": "delegation-secret"
      }
    });
    const sdk: AelfScanSdk = {
      search: vi.fn(async () =>
        sdkResult({
          accounts: [
            {
              address,
              name: "Public wallet",
              privateKey: "provider-private-key"
            }
          ],
          signer
        })
      ),
      getAddressDetail: vi.fn(async () =>
        sdkResult({
          address,
          balance: "12.5",
          txns: 7,
          rawKeystore: "raw-keystore-secret",
          signer
        })
      ),
      getTransactionDetail: vi.fn(async () =>
        sdkResult({
          transactionId: txId,
          status: "MINED",
          from: address,
          to: `ELF_${"B".repeat(48)}_AELF`,
          blockHeight: 12345,
          mnemonic: "seed words should not leak",
          signer
        })
      ),
      getBlockDetail: vi.fn(async () =>
        sdkResult({
          blockHeight: 12345,
          blockHash,
          txns: 3,
          blockTime: "2030-01-01T00:00:00.000Z",
          privateKey: "block-private-key",
          signer
        })
      ),
      getBlockchainOverview: vi.fn(async () =>
        sdkResult({
          metrics: {
            transactionCount: 99,
            activeAddresses: 7,
            providerToken: "provider-token-secret"
          },
          password: "statistics-password",
          signer
        })
      ),
      getTokenDetail: vi.fn(async () =>
        sdkResult({
          symbol: "ELF",
          tokenName: "aelf",
          contractAddress: address,
          decimals: 8,
          holders: 42,
          totalSupply: "100000000000000000",
          rawSignedTransaction: "raw-signed-token-material",
          signer
        })
      ),
      getNftItemDetail: vi.fn(async () =>
        sdkResult({
          collectionSymbol: "forest",
          tokenId: "42",
          name: "Forest #42",
          owner: address,
          metadata: {
            rarity: "rare",
            privateKey: "nft-private-key"
          },
          mnemonic: "nft seed words should not leak",
          signer
        })
      ),
      getLogEvents: vi.fn(async () =>
        sdkResult({
          logEvents: [
            {
              name: "Transferred",
              blockHeight: 12340,
              transactionId: txId,
              index: 0,
              data: {
                amount: "1",
                providerSecret: "event-provider-secret"
              }
            }
          ],
          apiKey: "events-api-key",
          signer
        })
      )
    };

    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      },
      aelfscanAdapter: new HttpAelfScanAdapter({
        baseUrl: "https://aelfscan.test",
        sdk
      })
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("searches AelfScan through a redacted read-only path", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/explorer/search?query=${encodeURIComponent(address)}&chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-search" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-explorer-search",
      chainId: "AELF",
      query: address,
      results: [
        {
          type: "ADDRESS",
          id: address,
          label: "Public wallet"
        }
      ]
    });
    expect(JSON.stringify(body)).not.toContain("provider-private-key");
    expect(JSON.stringify(body)).not.toContain("provider-secret");
    expect(JSON.stringify(body)).not.toContain("delegation-secret");
    expect(signer.loadPrivateKey).not.toHaveBeenCalled();
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("returns redacted block detail and bounded statistics", async () => {
    const blockResponse = await app.inject({
      method: "GET",
      url: "/explorer/blocks/12345?chainId=AELF",
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-block" }
    });
    const statisticsResponse = await app.inject({
      method: "GET",
      url: "/explorer/statistics?chainId=AELF&fromBlock=100&toBlock=200",
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-statistics" }
    });

    expect(blockResponse.statusCode).toBe(200);
    expect(blockResponse.json()).toMatchObject({
      ok: true,
      traceId: "trace-explorer-block",
      chainId: "AELF",
      blockId: "12345",
      detail: {
        blockHeight: 12345,
        blockHash,
        transactionCount: 3
      }
    });
    expect(statisticsResponse.statusCode).toBe(200);
    expect(statisticsResponse.json()).toMatchObject({
      ok: true,
      traceId: "trace-explorer-statistics",
      chainId: "AELF",
      statistics: {
        chainId: "AELF",
        range: {
          fromBlock: 100,
          toBlock: 200
        },
        metrics: {
          transactionCount: 99,
          activeAddresses: 7,
          providerToken: "[REDACTED]"
        }
      }
    });
    expect(blockResponse.body).not.toContain("block-private-key");
    expect(statisticsResponse.body).not.toContain("statistics-password");
    expect(statisticsResponse.body).not.toContain("provider-token-secret");
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("returns redacted token and NFT detail without signer side effects", async () => {
    const tokenResponse = await app.inject({
      method: "GET",
      url: "/explorer/tokens/ELF?chainId=AELF",
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-token" }
    });
    const nftResponse = await app.inject({
      method: "GET",
      url: "/explorer/nfts/forest/42?chainId=AELF",
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-nft" }
    });

    expect(tokenResponse.statusCode).toBe(200);
    expect(tokenResponse.json()).toMatchObject({
      ok: true,
      traceId: "trace-explorer-token",
      chainId: "AELF",
      tokenId: "ELF",
      detail: {
        symbol: "ELF",
        name: "aelf",
        contractAddress: address,
        decimals: 8,
        holders: 42
      }
    });
    expect(nftResponse.statusCode).toBe(200);
    expect(nftResponse.json()).toMatchObject({
      ok: true,
      traceId: "trace-explorer-nft",
      chainId: "AELF",
      collection: "forest",
      tokenId: "42",
      detail: {
        collection: "forest",
        tokenId: "42",
        owner: address,
        metadata: {
          rarity: "rare",
          privateKey: "[REDACTED]"
        }
      }
    });
    expect(tokenResponse.body).not.toContain("raw-signed-token-material");
    expect(nftResponse.body).not.toContain("nft seed words should not leak");
    expect(nftResponse.body).not.toContain("nft-private-key");
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("lists redacted contract events with LOW-risk audit metadata", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/explorer/contracts/${address}/events?chainId=AELF&eventName=Transferred&fromBlock=12300&toBlock=12400&limit=10&offset=0`,
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-events" }
    });
    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events?operationId=listAelfscanContractEvents",
      headers: { ...adminHeaders, "x-trace-id": "trace-admin-after-events" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ok: true,
      traceId: "trace-explorer-events",
      chainId: "AELF",
      contractAddress: address,
      events: [
        {
          chainId: "AELF",
          contractAddress: address,
          eventName: "Transferred",
          blockHeight: 12340,
          txId,
          index: 0,
          data: {
            amount: "1",
            providerSecret: "[REDACTED]"
          }
        }
      ]
    });
    expect(response.body).not.toContain("event-provider-secret");
    expect(response.body).not.toContain("events-api-key");
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-explorer-events",
          operationId: "listAelfscanContractEvents",
          chainId: "AELF",
          riskLevel: "LOW",
          status: "SUCCESS"
        })
      ])
    );
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("returns redacted address detail and writes LOW-risk audit metadata", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/explorer/address/${address}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-address" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-explorer-address",
      chainId: "AELF",
      address,
      detail: {
        address,
        balance: "12.5",
        transactionCount: 7
      }
    });
    expect(JSON.stringify(body)).not.toContain("raw-keystore-secret");

    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { ...adminHeaders, "x-trace-id": "trace-admin-after-explorer" }
    });

    expect(auditResponse.statusCode).toBe(200);
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-explorer-address",
          operationId: "getAelfscanAddressDetail",
          chainId: "AELF",
          riskLevel: "LOW",
          status: "SUCCESS"
        })
      ])
    );
  });

  it("returns redacted transaction detail without invoking signer methods", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/explorer/transactions/${txId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-tx" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-explorer-tx",
      chainId: "AELF",
      txId,
      detail: {
        txId,
        status: "CONFIRMED",
        blockHeight: 12345
      }
    });
    expect(JSON.stringify(body)).not.toContain("seed words should not leak");
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("maps AelfScan provider failures to EXPLORER_UNAVAILABLE", async () => {
    const unavailableAdapter: AelfScanAdapter = {
      search: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      getAddressDetail: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      getTransactionDetail: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      getBlockDetail: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      getStatistics: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      getTokenDetail: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      getNftDetail: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }),
      listContractEvents: vi.fn(async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      })
    };
    const unavailableApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      },
      aelfscanAdapter: unavailableAdapter
    });
    await unavailableApp.ready();

    const response = await unavailableApp.inject({
      method: "GET",
      url: `/explorer/search?query=${txId}&chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-unavailable" }
    });
    const blockResponse = await unavailableApp.inject({
      method: "GET",
      url: "/explorer/blocks/12345?chainId=AELF",
      headers: { ...authHeaders, "x-trace-id": "trace-explorer-block-unavailable" }
    });

    await unavailableApp.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-explorer-unavailable",
      error: {
        code: "EXPLORER_UNAVAILABLE",
        message: "AelfScan provider unavailable",
        retriable: true
      }
    });
    expect(blockResponse.statusCode).toBe(503);
    expect(blockResponse.json()).toMatchObject({
      error: {
        code: "EXPLORER_UNAVAILABLE",
        retriable: true
      }
    });
  });

  it("rejects invalid address, range and chain inputs before provider access", async () => {
    const invalidAddressResponse = await app.inject({
      method: "GET",
      url: "/explorer/address/not-an-aelf-address?chainId=AELF",
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-address" }
    });
    expect(invalidAddressResponse.statusCode).toBe(400);
    expect(invalidAddressResponse.json()).toMatchObject({
      error: { code: "INVALID_ADDRESS", retriable: false }
    });

    const invalidChainResponse = await app.inject({
      method: "GET",
      url: `/explorer/transactions/${txId}?chainId=BAD`,
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-chain" }
    });
    expect(invalidChainResponse.statusCode).toBe(400);
    expect(invalidChainResponse.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR", retriable: false }
    });

    const boundedAdapter: AelfScanAdapter = {
      search: vi.fn(),
      getAddressDetail: vi.fn(),
      getTransactionDetail: vi.fn(),
      getBlockDetail: vi.fn(),
      getStatistics: vi.fn(),
      getTokenDetail: vi.fn(),
      getNftDetail: vi.fn(),
      listContractEvents: vi.fn()
    };
    const boundedApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      },
      aelfscanAdapter: boundedAdapter
    });
    await boundedApp.ready();

    const invalidRangeResponse = await boundedApp.inject({
      method: "GET",
      url: `/explorer/contracts/${address}/events?chainId=AELF&fromBlock=20&toBlock=10`,
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-range" }
    });
    const tooLargeRangeResponse = await boundedApp.inject({
      method: "GET",
      url: "/explorer/statistics?chainId=AELF&fromBlock=1&toBlock=200000",
      headers: { ...authHeaders, "x-trace-id": "trace-large-range" }
    });
    const invalidLimitResponse = await boundedApp.inject({
      method: "GET",
      url: `/explorer/contracts/${address}/events?chainId=AELF&limit=101`,
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-limit" }
    });

    await boundedApp.close();

    expect(invalidRangeResponse.statusCode).toBe(400);
    expect(invalidRangeResponse.json()).toMatchObject({
      error: { code: "INVALID_BLOCK_RANGE", retriable: false }
    });
    expect(tooLargeRangeResponse.statusCode).toBe(400);
    expect(tooLargeRangeResponse.json()).toMatchObject({
      error: { code: "INVALID_BLOCK_RANGE", retriable: false }
    });
    expect(invalidLimitResponse.statusCode).toBe(400);
    expect(invalidLimitResponse.json()).toMatchObject({
      error: { code: "INVALID_EXPLORER_LIMIT", retriable: false }
    });
    expect(boundedAdapter.listContractEvents).not.toHaveBeenCalled();
    expect(boundedAdapter.getStatistics).not.toHaveBeenCalled();
  });

  it("publishes extended AelfScan operationIds for NyxID discovery", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();

    expect(response.statusCode).toBe(200);
    expect(document.paths["/explorer/blocks/{blockId}"].get.operationId).toBe("getAelfscanBlockDetail");
    expect(document.paths["/explorer/statistics"].get.operationId).toBe("getAelfscanStatistics");
    expect(document.paths["/explorer/tokens/{tokenId}"].get.operationId).toBe("getAelfscanTokenDetail");
    expect(document.paths["/explorer/nfts/{collection}/{tokenId}"].get.operationId).toBe("getAelfscanNftDetail");
    expect(document.paths["/explorer/contracts/{contractAddress}/events"].get.operationId).toBe(
      "listAelfscanContractEvents"
    );
  });
});
