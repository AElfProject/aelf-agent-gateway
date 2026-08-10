import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  AelfNodeProviderUnavailableError,
  HttpAelfNodeAdapter,
  type AelfNodeAdapter
} from "../../src/adapters/aelf-node-adapter.js";
import { transactionEffectSchema } from "../../src/schemas/transaction.js";
import { createChainQueryService } from "../../src/services/chain-query-service.js";

const authHeaders = {
  authorization: "Bearer test-gateway-token",
  "x-nyxid-user-id": "user_transactions",
  "x-nyxid-agent-id": "agent_transactions"
};

const adminHeaders = {
  authorization: "Bearer test-gateway-token",
  "x-nyxid-user-id": "user_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};

const confirmedTxId = "a".repeat(64);
const pendingTxId = "b".repeat(64);
const failedTxId = "c".repeat(64);

describe("HTTP integration boundary: aelf transaction result read path", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const signer = {
    loadPrivateKey: vi.fn(),
    signTransaction: vi.fn(),
    broadcastTransaction: vi.fn()
  };

  beforeAll(async () => {
    const fetchFn = vi.fn(async (input: string | URL) => {
      const url = new URL(input.toString());
      const transactionId = url.searchParams.get("transactionId");

      if (url.pathname !== "/api/blockChain/transactionResult") {
        return new Response("not found", { status: 404 });
      }

      if (transactionId === confirmedTxId) {
        return Response.json({
          TransactionId: confirmedTxId,
          Status: "MINED",
          BlockNumber: 999,
          Transaction: {
            From: "ELF_FROM_AELF",
            To: "ELF_TO_AELF",
            MethodName: "Transfer",
            Params: JSON.stringify({ symbol: "ELF", amount: 800000 })
          },
          Logs: confirmedEffectLogs(800000n, 50000n),
          Authorization: "Bearer node-secret",
          signer
        });
      }

      if (transactionId === pendingTxId) {
        return Response.json({
          TransactionId: pendingTxId,
          Status: "PENDING"
        });
      }

      if (transactionId === failedTxId) {
        return Response.json({
          TransactionId: failedTxId,
          Status: "FAILED",
          Error: "contract execution failed",
          privateKey: "node-private-key"
        });
      }

      return Response.json(null);
    });

    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      },
      aelfNodeAdapter: new HttpAelfNodeAdapter({
        baseUrl: "https://aelf-node.test",
        fetchFn
      })
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns a confirmed transaction result with redacted raw provider details", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/transactions/${confirmedTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-transaction-confirmed" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-transaction-confirmed",
      chainId: "AELF",
      txId: confirmedTxId,
      status: "CONFIRMED",
      blockHeight: 999
    });
    expect(JSON.stringify(body)).not.toContain("node-secret");
    expect(signer.loadPrivateKey).not.toHaveBeenCalled();
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("normalizes pending and failed node statuses", async () => {
    const pendingResponse = await app.inject({
      method: "GET",
      url: `/transactions/${pendingTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-transaction-pending" }
    });
    expect(pendingResponse.statusCode).toBe(200);
    expect(pendingResponse.json()).toMatchObject({
      txId: pendingTxId,
      status: "PENDING"
    });

    const failedResponse = await app.inject({
      method: "GET",
      url: `/transactions/${failedTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-transaction-failed" }
    });
    expect(failedResponse.statusCode).toBe(200);
    expect(failedResponse.json()).toMatchObject({
      txId: failedTxId,
      status: "FAILED",
      errorMessage: "contract execution failed"
    });
    expect(JSON.stringify(failedResponse.json())).not.toContain("node-private-key");
  });

  it("records transaction result reads as LOW-risk audit events", async () => {
    await app.inject({
      method: "GET",
      url: `/transactions/${confirmedTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-transaction-audit" }
    });

    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { ...adminHeaders, "x-trace-id": "trace-admin-after-transaction" }
    });

    expect(auditResponse.statusCode).toBe(200);
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-transaction-audit",
          operationId: "getAelfTransactionResult",
          chainId: "AELF",
          txId: confirmedTxId,
          riskLevel: "LOW",
          status: "SUCCESS"
        })
      ])
    );
  });

  it("rejects invalid tx ids and invalid chains", async () => {
    const invalidTxResponse = await app.inject({
      method: "GET",
      url: "/transactions/not-a-tx?chainId=AELF",
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-tx" }
    });
    expect(invalidTxResponse.statusCode).toBe(400);
    expect(invalidTxResponse.json()).toMatchObject({
      error: { code: "INVALID_TX_ID", retriable: false }
    });

    const invalidChainResponse = await app.inject({
      method: "GET",
      url: `/transactions/${confirmedTxId}?chainId=BAD`,
      headers: { ...authHeaders, "x-trace-id": "trace-invalid-transaction-chain" }
    });
    expect(invalidChainResponse.statusCode).toBe(400);
    expect(invalidChainResponse.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR", retriable: false }
    });
  });

  it("maps aelf node provider failures to AELF_NODE_UNAVAILABLE", async () => {
    const unavailableAdapter: AelfNodeAdapter = {
      getTransactionResult: vi.fn(async () => {
        throw new AelfNodeProviderUnavailableError("aelf node provider unavailable");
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
      aelfNodeAdapter: unavailableAdapter
    });
    await unavailableApp.ready();

    const response = await unavailableApp.inject({
      method: "GET",
      url: `/transactions/${confirmedTxId}?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-node-unavailable" }
    });

    await unavailableApp.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-node-unavailable",
      error: {
        code: "AELF_NODE_UNAVAILABLE",
        message: "aelf node provider unavailable",
        retriable: true
      }
    });
  });

  it("preserves only the closed typed effect through the query service and schema boundary", async () => {
    const adapter: AelfNodeAdapter = {
      async getTransactionResult(input) {
        return {
          chainId: input.chainId,
          txId: input.txId,
          status: "CONFIRMED",
          transactionEffect: {
            schemaVersion: 1,
            confirmationId: input.txId,
            operation: "TRANSFER",
            valueRaw: "800000",
            allowanceRaw: "0",
            feeRaw: "50000",
            effectCount: 1,
            symbol: "ELF",
            decimals: 8
          },
          rawDetails: { providerPayload: "diagnostic-only" }
        };
      }
    };

    const result = await createChainQueryService(adapter).getAelfTransactionResult({
      chainId: "tDVV",
      txId: confirmedTxId
    });

    expect(result.transactionEffect).toEqual({
      schemaVersion: 1,
      confirmationId: confirmedTxId,
      operation: "TRANSFER",
      valueRaw: "800000",
      allowanceRaw: "0",
      feeRaw: "50000",
      effectCount: 1,
      symbol: "ELF",
      decimals: 8
    });
    expect(transactionEffectSchema.additionalProperties).toBe(false);
    expect(transactionEffectSchema.properties.schemaVersion.type).toBe("integer");
    expect(transactionEffectSchema.properties.effectCount.type).toBe("integer");
    expect(transactionEffectSchema.properties.decimals.type).toBe("integer");
    expect(Object.keys(transactionEffectSchema.properties)).toEqual([
      "schemaVersion",
      "confirmationId",
      "operation",
      "valueRaw",
      "allowanceRaw",
      "feeRaw",
      "effectCount",
      "symbol",
      "decimals"
    ]);
  });
});

function confirmedEffectLogs(valueRaw: bigint, feeRaw: bigint): readonly Record<string, unknown>[] {
  return [
    {
      Name: "Transferred",
      Indexed: [protobuf([protobufStringField(3, "ELF")])],
      NonIndexed: protobuf([protobufVarintField(4, valueRaw)])
    },
    {
      Name: "TransactionFeeCharged",
      Indexed: [protobuf([protobufStringField(1, "ELF")])],
      NonIndexed: protobuf([protobufVarintField(2, feeRaw)])
    }
  ];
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
