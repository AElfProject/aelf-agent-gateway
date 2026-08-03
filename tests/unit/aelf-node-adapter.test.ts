import { describe, expect, it, vi } from "vitest";
import {
  HttpAelfNodeAdapter,
  createHttpAelfNodeAdapterFromEnv,
  type AelfNodeReadSdk
} from "../../src/adapters/aelf-node-adapter.js";
import { ProviderCircuitBreaker } from "../../src/adapters/provider-circuit-breaker.js";

const aelfTxId = "a".repeat(64);
const tdvvTxId = "b".repeat(64);

describe("HttpAelfNodeAdapter strict chain routing", () => {
  it("routes AELF and tDVV to distinct configured RPC URLs without a chain query", async () => {
    const requestedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: string | URL) => {
      const url = input.toString();
      requestedUrls.push(url);
      return Response.json({
        TransactionId: new URL(url).searchParams.get("transactionId"),
        Status: "MINED"
      });
    });
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example/rpc",
      tdvvRpcUrl: "https://tdvv-node.example/rpc",
      fetchFn
    });

    await adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId });
    await adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId });

    expect(requestedUrls).toEqual([
      `https://aelf-node.example/rpc/api/blockChain/transactionResult?transactionId=${aelfTxId}`,
      `https://tdvv-node.example/rpc/api/blockChain/transactionResult?transactionId=${tdvvTxId}`
    ]);
    expect(requestedUrls.every((url) => !new URL(url).searchParams.has("chainId"))).toBe(true);
  });

  it("does not reuse the deprecated AELF-only baseUrl for tDVV", async () => {
    const adapter = new HttpAelfNodeAdapter({
      baseUrl: "https://aelf-only.example",
      fetchFn: vi.fn(async () => Response.json({ Status: "PENDING" }))
    });

    await expect(adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId })).rejects.toMatchObject({
      name: "AelfNodeProviderUnavailableError"
    });
  });

  it("allows a single multi-chain proxy only in explicit legacy mode", async () => {
    const fetchFn = vi.fn(async (_input: string | URL) => Response.json({ Status: "PENDING" }));
    const adapter = new HttpAelfNodeAdapter({
      baseUrl: "https://legacy-proxy.example",
      legacyMultiChainProxyMode: true,
      fetchFn
    });

    await adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId });

    const requestedUrl = new URL(String(fetchFn.mock.calls[0]?.[0]));
    expect(requestedUrl.origin).toBe("https://legacy-proxy.example");
    expect(requestedUrl.searchParams.get("chainId")).toBe("tDVV");
  });

  it("mirrors the pinned legacy key and canonicalizes endpoint identity", () => {
    const legacy = createHttpAelfNodeAdapterFromEnv({
      AELF_NODE_BASE_URL: "https://Legacy.EXAMPLE:443/rpc/",
      AELF_NODE_LEGACY_MULTI_CHAIN_PROXY: "true"
    });
    expect(legacy.getReadiness()).toMatchObject({
      mode: "legacy-multi-chain-proxy",
      chains: {
        AELF: { configured: true },
        tDVV: { configured: true }
      }
    });

    for (const [aelfRpcUrl, tdvvRpcUrl] of [
      ["https://same.example", "https://same.example:443"],
      ["https://SAME.example/rpc", "https://same.example/rpc/"],
      ["http://same.example:80/path/", "http://same.example/path"]
    ] as const) {
      expect(() => new HttpAelfNodeAdapter({ aelfRpcUrl, tdvvRpcUrl })).toThrow(/must be distinct/iu);
    }

    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://node.example/rpc?chain=AELF",
          tdvvRpcUrl: "https://tdvv.example"
        })
    ).toThrow(/query parameters/iu);
    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://user:password@node.example",
          tdvvRpcUrl: "https://tdvv.example"
        })
    ).toThrow(/credentials/iu);
    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://node.example/#fragment",
          tdvvRpcUrl: "https://tdvv.example"
        })
    ).toThrow(/fragment/iu);
  });

  it("rejects identical ordinary node URLs and exposes sanitized chain readiness", () => {
    expect(
      () =>
        new HttpAelfNodeAdapter({
          aelfRpcUrl: "https://same-node.example",
          tdvvRpcUrl: "https://same-node.example"
        })
    ).toThrow(/must be distinct/iu);

    const adapter = createHttpAelfNodeAdapterFromEnv({
      AELF_NODE_AELF_RPC_URL: "https://aelf-secret-host.example/rpc",
      AELF_NODE_TDVV_RPC_URL: "https://tdvv-secret-host.example/rpc"
    });
    const readiness = adapter.getReadiness();

    expect(readiness).toMatchObject({
      mode: "strict",
      chains: {
        AELF: { configured: true },
        tDVV: { configured: true }
      },
      runtime: { mode: "official-sdk" }
    });
    const expectedStatus = readiness.runtime.status === "ready" ? "ready" : "degraded";
    expect(readiness.chains.AELF.status).toBe(expectedStatus);
    expect(readiness.chains.tDVV.status).toBe(expectedStatus);
    expect(JSON.stringify(readiness)).not.toContain("secret-host");
  });

  it("checks chain status independently and degrades only a mismatched node", async () => {
    const requestedUrls: string[] = [];
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      fetchFn: vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString());
        requestedUrls.push(url.toString());
        return Response.json({ ChainId: url.hostname.startsWith("aelf-") ? "AELF" : "WRONG" });
      })
    });

    await expect(adapter.checkReadiness()).resolves.toEqual({
      mode: "strict",
      chains: {
        AELF: { configured: true, status: "ready" },
        tDVV: { configured: true, status: "degraded" }
      },
      runtime: { mode: "compatibility-http", status: "ready" }
    });
    expect(requestedUrls).toEqual([
      "https://aelf-node.example/api/blockChain/chainStatus",
      "https://tdvv-node.example/api/blockChain/chainStatus"
    ]);
  });

  it("maps the pinned node-skill NODEVALIDATIONFAILED spelling to FAILED", async () => {
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      fetchFn: vi.fn(async () => Response.json({ TransactionId: aelfTxId, Status: "NODEVALIDATIONFAILED" }))
    });

    await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).resolves.toMatchObject({
      status: "FAILED"
    });
  });

  it("maps official SDK transaction envelopes and chain readiness without HTTP compatibility calls", async () => {
    const sdk: AelfNodeReadSdk = {
      getTransactionResult: vi.fn(async ({ chainId, transactionId }) => ({
        ok: true,
        data: {
          Data: {
            TransactionId: transactionId,
            Status: chainId === "AELF" ? "SUCCESSFUL" : "queued",
            BlockNumber: "12",
            BlockHash: "c".repeat(64),
            Transaction: { From: "ELF_FROM", To: "ELF_TO" },
            ErrorMessage: "public failure detail",
            providerSecret: "must-not-leak"
          }
        },
        traceId: "sdk-trace"
      })),
      getChainStatus: vi.fn(async ({ chainId }) => ({
        ok: true,
        data: { ChainId: chainId },
        traceId: "sdk-trace"
      }))
    };
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });

    await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).resolves.toMatchObject({
      txId: aelfTxId,
      status: "CONFIRMED",
      blockHeight: 12,
      blockHash: "c".repeat(64),
      from: "ELF_FROM",
      to: "ELF_TO",
      errorMessage: "public failure detail",
      rawDetails: { Data: expect.objectContaining({ providerSecret: "[REDACTED]" }) }
    });
    await expect(adapter.getTransactionResult({ chainId: "tDVV", txId: tdvvTxId })).resolves.toMatchObject({
      status: "PENDING"
    });
    await expect(adapter.checkReadiness()).resolves.toMatchObject({
      chains: { AELF: { status: "ready" }, tDVV: { status: "ready" } }
    });
    expect(sdk.getTransactionResult).toHaveBeenCalledTimes(2);
    expect(sdk.getChainStatus).toHaveBeenCalledTimes(2);
  });

  it("maps official SDK failures and chain mismatches to degraded public state", async () => {
    const sdk: AelfNodeReadSdk = {
      getTransactionResult: vi.fn(async () => ({
        ok: false,
        error: { code: "TX_LOOKUP_FAILED" },
        traceId: "sdk-trace"
      })),
      getChainStatus: vi.fn(async ({ chainId }) => ({
        ok: chainId === "AELF",
        data: chainId === "AELF" ? { ChainId: "WRONG" } : undefined,
        error: { code: "CHAIN_STATUS_FAILED" },
        traceId: "sdk-trace"
      }))
    };
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      tdvvRpcUrl: "https://tdvv-node.example",
      sdk
    });

    await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).rejects.toMatchObject({
      details: { providerCode: "TX_LOOKUP_FAILED" }
    });
    await expect(adapter.checkReadiness()).resolves.toMatchObject({
      chains: { AELF: { status: "degraded" }, tDVV: { status: "degraded" } }
    });
  });

  it("maps compatibility transport, HTTP, and JSON failures to safe diagnostics", async () => {
    const cases = [
      vi.fn(async () => Promise.reject(new TypeError("private connection detail"))),
      vi.fn(async () => new Response("offline", { status: 503 })),
      vi.fn(async () => new Response("not-json", { status: 200, headers: { "content-type": "application/json" } }))
    ];
    for (const fetchFn of cases) {
      const adapter = new HttpAelfNodeAdapter({ aelfRpcUrl: "https://aelf-node.example", fetchFn });
      await expect(adapter.getTransactionResult({ chainId: "AELF", txId: aelfTxId })).rejects.toMatchObject({
        name: "AelfNodeProviderUnavailableError"
      });
    }
    await expect(new HttpAelfNodeAdapter({ fetchFn: vi.fn() }).getTransactionResult({
      chainId: "AELF",
      txId: aelfTxId
    })).rejects.toMatchObject({ name: "AelfNodeProviderUnavailableError" });
  });

  it("keeps an external circuit breaker alive and skips unconfigured readiness chains", async () => {
    const breaker = new ProviderCircuitBreaker({ timeoutMs: 100, failureThreshold: 1, openDurationMs: 100 });
    const adapter = new HttpAelfNodeAdapter({
      aelfRpcUrl: "https://aelf-node.example",
      fetchFn: vi.fn(async () => Response.json({ ChainId: "AELF" })),
      circuitBreaker: breaker
    });
    await expect(adapter.checkReadiness()).resolves.toMatchObject({
      chains: { AELF: { status: "ready" }, tDVV: { configured: false, status: "degraded" } }
    });
    adapter.dispose();
    expect(breaker.size).toBe(1);
    breaker.dispose();
  });
});
