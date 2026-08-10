import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HttpAelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import { buildApp } from "../../src/app.js";

const core01TxId = "70b663f5f650adf103098e27761d4944" + "9202448e237065ecc8bc885b112fe6a1";
const invalidEvidenceTxId = "d".repeat(64);
const ambiguousParamsTxId = "e".repeat(64);
const mismatchedQueryTxId = "f".repeat(64);
const mismatchedProviderTxId = "0".repeat(64);
const ambiguousStatusTxId = "1".repeat(64);
const pendingTxId = "b".repeat(64);
const failedTxId = "c".repeat(64);
const providerMarker = "provider-internal-marker";
const authHeaders = {
  authorization: "Bearer test-gateway-token",
  "x-nyxid-user-id": "user_public_transaction_effect",
  "x-nyxid-agent-id": "agent_public_transaction_effect"
};

describe("public transaction-effect route reconciliation", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const requestedUrls: URL[] = [];
  const fetchFn = vi.fn(async (input: string | URL) => {
    const url = new URL(input.toString());
    requestedUrls.push(url);
    const transactionId = url.searchParams.get("transactionId");

    if (url.pathname !== "/api/blockChain/transactionResult") {
      return new Response("not found", { status: 404 });
    }
    if (transactionId === core01TxId) {
      return Response.json(confirmedResult({
        transactionId: core01TxId,
        params: JSON.stringify({ symbol: "ELF", amount: 100000 })
      }));
    }
    if (transactionId === invalidEvidenceTxId) {
      return Response.json(confirmedResult({
        transactionId: invalidEvidenceTxId,
        params: JSON.stringify({ symbol: "ELF", amount: 100000, diagnostic: providerMarker })
      }));
    }
    if (transactionId === ambiguousParamsTxId) {
      const payload = confirmedResult({
        transactionId: ambiguousParamsTxId,
        params: JSON.stringify({ symbol: "ELF", amount: 100000 })
      });
      const transaction = payload.Transaction as Record<string, unknown>;
      transaction.params = JSON.stringify({ symbol: "ELF", amount: 99999 });
      payload.providerMarker = providerMarker;
      return Response.json(payload);
    }
    if (transactionId === mismatchedQueryTxId) {
      const payload = confirmedResult({
        transactionId: mismatchedProviderTxId,
        params: JSON.stringify({ symbol: "ELF", amount: 100000 })
      });
      payload.providerMarker = providerMarker;
      return Response.json(payload);
    }
    if (transactionId === ambiguousStatusTxId) {
      const payload = confirmedResult({
        transactionId: ambiguousStatusTxId,
        params: JSON.stringify({ symbol: "ELF", amount: 100000 })
      });
      payload.status = "PENDING";
      payload.providerMarker = providerMarker;
      return Response.json(payload);
    }
    if (transactionId === pendingTxId) {
      return Response.json({ TransactionId: pendingTxId, Status: "PENDING" });
    }
    if (transactionId === failedTxId) {
      return Response.json({
        TransactionId: failedTxId,
        Status: "FAILED",
        Error: "contract execution failed"
      });
    }
    return Response.json(null);
  });

  beforeAll(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      },
      aelfNodeAdapter: new HttpAelfNodeAdapter({
        aelfRpcUrl: "https://aelf-node.example",
        tdvvRpcUrl: "https://tdvv-node.example",
        fetchFn
      })
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns the exact CORE-01 effect through the public tDVV route", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/transactions/${core01TxId}?chainId=tDVV`,
      headers: { ...authHeaders, "x-trace-id": "trace-core-01-route" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-core-01-route",
      chainId: "tDVV",
      txId: core01TxId,
      status: "CONFIRMED",
      blockHeight: 332246938
    });
    expect(body.transactionEffect).toEqual({
      schemaVersion: 1,
      confirmationId: core01TxId,
      operation: "TRANSFER",
      valueRaw: "100000",
      allowanceRaw: "0",
      feeRaw: "317500",
      effectCount: 1,
      symbol: "ELF",
      decimals: 8
    });
    expect(requestedUrls).toEqual(expect.arrayContaining([
      expect.objectContaining({ hostname: "tdvv-node.example" })
    ]));
    expect(requestedUrls.every((url) => !url.searchParams.has("chainId"))).toBe(true);
  });

  it("maps invalid confirmed evidence to the existing safe error envelope", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/transactions/${invalidEvidenceTxId}?chainId=tDVV`,
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-effect" }
    });
    const body = response.json();
    const serialized = JSON.stringify(body);

    expect(response.statusCode).toBe(503);
    expect(body).toEqual({
      ok: false,
      traceId: "trace-invalid-effect",
      error: {
        code: "AELF_NODE_UNAVAILABLE",
        message: "aelf node provider unavailable",
        retriable: true
      }
    });
    expect(serialized).not.toContain("transactionEffect");
    expect(serialized).not.toContain(providerMarker);
    expect(serialized).not.toContain("Params");
    expect(serialized).not.toContain("Indexed");
    expect(serialized).not.toContain("stack");
  });

  it.each([
    [
      "simultaneous valid Params and conflicting params",
      ambiguousParamsTxId,
      "trace-alias-conflict",
      ["100000", "99999"]
    ],
    [
      "provider transaction id different from the route txId",
      mismatchedQueryTxId,
      "trace-provider-txid-mismatch",
      [mismatchedProviderTxId]
    ],
    [
      "conflicting status and Status",
      ambiguousStatusTxId,
      "trace-ambiguous-status",
      ["MINED", "PENDING"]
    ]
  ] as const)("returns a redacted provider failure for %s", async (_label, txId, traceId, aliasValues) => {
    const response = await app.inject({
      method: "GET",
      url: `/transactions/${txId}?chainId=tDVV`,
      headers: { ...authHeaders, "x-trace-id": traceId }
    });
    const body = response.json();
    const serialized = JSON.stringify(body);

    expect(response.statusCode).toBe(503);
    expect(body).toEqual({
      ok: false,
      traceId,
      error: {
        code: "AELF_NODE_UNAVAILABLE",
        message: "aelf node provider unavailable",
        retriable: true
      }
    });
    for (const sensitiveValue of aliasValues) {
      expect(serialized).not.toContain(sensitiveValue);
    }
    for (const sensitiveValue of [
      "transactionEffect",
      "rawDetails",
      "Params",
      "params",
      "Indexed",
      "NonIndexed",
      providerMarker,
      "stack",
      authHeaders["x-nyxid-user-id"],
      authHeaders["x-nyxid-agent-id"]
    ]) {
      expect(serialized).not.toContain(sensitiveValue);
    }
  });

  it("preserves pending and failed status responses without a partial effect", async () => {
    const pendingResponse = await app.inject({
      method: "GET",
      url: `/transactions/${pendingTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-pending-route" }
    });
    const failedResponse = await app.inject({
      method: "GET",
      url: `/transactions/${failedTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-failed-route" }
    });

    expect(pendingResponse.statusCode).toBe(200);
    expect(pendingResponse.json()).toMatchObject({ status: "PENDING", txId: pendingTxId });
    expect(pendingResponse.json()).not.toHaveProperty("transactionEffect");
    expect(failedResponse.statusCode).toBe(200);
    expect(failedResponse.json()).toMatchObject({
      status: "FAILED",
      txId: failedTxId,
      errorMessage: "contract execution failed"
    });
    expect(failedResponse.json()).not.toHaveProperty("transactionEffect");
    expect(requestedUrls).toEqual(expect.arrayContaining([
      expect.objectContaining({ hostname: "aelf-node.example" })
    ]));
  });

  it("retains existing validation for unsupported chain identifiers", async () => {
    const callsBefore = fetchFn.mock.calls.length;
    const response = await app.inject({
      method: "GET",
      url: `/transactions/${core01TxId}?chainId=BAD`,
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-chain" }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR", retriable: false }
    });
    expect(fetchFn).toHaveBeenCalledTimes(callsBefore);
  });
});

function confirmedResult(input: {
  readonly transactionId: string;
  readonly params: string;
}): Record<string, unknown> {
  return {
    TransactionId: input.transactionId,
    Status: "MINED",
    BlockNumber: "332246938",
    Transaction: {
      MethodName: "Transfer",
      Params: input.params
    },
    Logs: [
      {
        Name: "Transferred",
        Indexed: [protobuf([protobufStringField(3, "ELF")])],
        NonIndexed: protobuf([protobufVarintField(4, 100000n)])
      },
      {
        Name: "TransactionFeeCharged",
        Indexed: [protobuf([protobufStringField(1, "ELF")])],
        NonIndexed: protobuf([protobufVarintField(2, 317500n)])
      }
    ]
  };
}

function protobuf(fields: readonly Buffer[]): string {
  return Buffer.concat(fields).toString("base64");
}

function protobufStringField(field: number, value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([
    protobufVarint(BigInt((field << 3) | 2)),
    protobufVarint(BigInt(bytes.length)),
    bytes
  ]);
}

function protobufVarintField(field: number, value: bigint): Buffer {
  return Buffer.concat([protobufVarint(BigInt(field << 3)), protobufVarint(value)]);
}

function protobufVarint(value: bigint): Buffer {
  const bytes: number[] = [];
  let remaining = value;
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0n);
  return Buffer.from(bytes);
}
