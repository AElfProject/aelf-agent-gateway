import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AelfNodeProviderUnavailableError, type AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import { buildApp } from "../../src/app.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { GatewayMetricPoint } from "../../src/plugins/metrics.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";

const gatewayToken = "test-gateway-token";
const authHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_metrics_user",
  "x-nyxid-agent-id": "agent_metrics"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_metrics_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const baseAddress = "METRICSBASE1234567890";
const txId = "9".repeat(64);

describe("Operational metrics and structured logging hygiene", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-wp07-metrics-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    const nodeAdapter: AelfNodeAdapter = {
      getTransactionResult: vi.fn(async () => {
        throw new AelfNodeProviderUnavailableError("aelf node provider unavailable");
      })
    };
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      portkeyEoaProvider: createProvider(),
      aelfNodeAdapter: nodeAdapter
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("keeps metrics admin-only and records required operation, policy, provider, and duration counters", async () => {
    const forbidden = await app.inject({
      method: "GET",
      url: "/admin/metrics",
      headers: authHeaders
    });
    expect(forbidden.statusCode).toBe(403);

    const createdWallet = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: authHeaders,
      payload: { label: "Metrics wallet", idempotencyKey: "metrics-wallet-create-001" }
    });
    const wallet = createdWallet.json();
    await app.inject({
      method: "GET",
      url: `/balances?walletId=${wallet.walletId}&chainId=AELF&symbol=ELF`,
      headers: authHeaders
    });
    await app.inject({
      method: "POST",
      url: "/transfers/prepare",
      headers: authHeaders,
      payload: {
        fromWalletId: wallet.walletId,
        to: "ELF_METRICSDEST123_AELF",
        symbol: "ELF",
        amount: "6",
        chainId: "AELF",
        idempotencyKey: "metrics-policy-denied"
      }
    });
    await app.inject({
      method: "GET",
      url: `/transactions/${txId}?chainId=AELF`,
      headers: authHeaders
    });

    const metricsResponse = await app.inject({
      method: "GET",
      url: "/admin/metrics",
      headers: { ...adminHeaders, "x-trace-id": "trace-metrics" }
    });
    const body = metricsResponse.json();

    expect(metricsResponse.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-metrics"
    });
    expect(getCounter(body.metrics.counters, "gateway_operation_total", { operation: "createAelfWallet" })).toBe(1);
    expect(getCounter(body.metrics.counters, "gateway_operation_total", { operation: "getAelfBalance" })).toBe(1);
    expect(getCounter(body.metrics.counters, "gateway_operation_total", { operation: "prepareAelfTransfer" })).toBe(1);
    expect(getCounter(body.metrics.counters, "gateway_operation_total", { operation: "getAelfTransactionResult" })).toBe(1);
    expect(getCounter(body.metrics.counters, "gateway_policy_denied_total", { code: "POLICY_DENIED" })).toBe(1);
    expect(
      getCounter(body.metrics.counters, "gateway_provider_unavailable_total", { code: "AELF_NODE_UNAVAILABLE" })
    ).toBe(1);
    expect(body.metrics.durations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "gateway_request_duration_ms",
          labels: expect.objectContaining({ operation: "createAelfWallet" }),
          count: 1
        })
      ])
    );

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain(gatewayToken);
    expect(serialized).not.toContain("provider-private-key");
    expect(serialized).not.toContain("seed phrase should not leak");
  });
});

function createProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "metrics-provider-wallet",
        baseAddress,
        aelfAddress: `ELF_${baseAddress}_AELF`,
        tdvvAddress: `ELF_${baseAddress}_tDVV`,
        storageRef: "portkey-eoa://wallets/metrics-provider-wallet"
      };
    },
    async getBalance(input) {
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: "1000000000",
        decimals: 8
      };
    }
  };
}

function getCounter(
  counters: GatewayMetricPoint[],
  name: string,
  labels: Partial<Record<string, string>>
): number | undefined {
  return counters.find(
    (counter) =>
      counter.name === name &&
      Object.entries(labels).every(([labelName, labelValue]) => counter.labels[labelName] === labelValue)
  )?.value;
}
