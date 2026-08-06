import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { RepositoryBundle, StorageBackendDiagnostics } from "../../src/db/client.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { ProviderWorkerClient } from "../../src/adapters/provider-worker-client.js";
import { workerMethodValues } from "../../src/adapters/provider-worker-contract.js";
import { ProviderWorkerSupervisor } from "../../src/workers/provider-worker-supervisor.js";

const gatewayToken = "test-gateway-token";
const authHeader = { authorization: `Bearer ${gatewayToken}` };
const adminHeaders = {
  ...authHeader,
  "x-nyxid-user-id": "nyx_operator_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const userHeaders = {
  ...authHeader,
  "x-nyxid-user-id": "nyx_operator_user"
};
const payloadHash = "a".repeat(64);

describe("HTTP integration boundary: operator readiness", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let repositoryBundle: RepositoryBundle;

  beforeEach(async () => {
    repositoryBundle = await bootstrapRepositoryBundle({ sqlite: { filename: ":memory:" } });
    app = await buildOperatorApp(repositoryBundle);
  });

  afterEach(async () => {
    await app?.close();
    await repositoryBundle?.close();
  });

  it("keeps operator readiness admin-only", async () => {
    const missingBearer = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { "x-trace-id": "trace-operator-missing-bearer" }
    });
    const normalUser = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { ...userHeaders, "x-trace-id": "trace-operator-forbidden" }
    });

    expect(missingBearer.statusCode).toBe(401);
    expect(normalUser.statusCode).toBe(403);
    expect(normalUser.json()).toMatchObject({
      ok: false,
      traceId: "trace-operator-forbidden",
      error: {
        code: "FORBIDDEN",
        retriable: false
      }
    });
  });

  it("lists persisted audit events with bounded filters and public redaction", async () => {
    await app.auditService.record({
      traceId: "trace-operator-success",
      nyxUserId: "nyx_should_not_be_public",
      agentId: "agent_should_not_be_public",
      operationId: "getAelfChains",
      status: "SUCCESS",
      requestHash: payloadHash,
      responseHash: payloadHash
    });
    await app.auditService.record({
      traceId: "trace-operator-failure",
      operationId: "prepareAelfTransfer",
      status: "FAILURE",
      errorCode: "POLICY_DENIED"
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-events?limit=1&offset=0&status=FAILURE&operationId=prepareAelfTransfer",
      headers: { ...adminHeaders, "x-trace-id": "trace-audit-filtered" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toEqual([
      expect.objectContaining({
        traceId: "trace-operator-failure",
        operationId: "prepareAelfTransfer",
        status: "FAILURE",
        errorCode: "POLICY_DENIED"
      })
    ]);
    expect(JSON.stringify(body)).not.toContain("nyx_should_not_be_public");
    expect(JSON.stringify(body)).not.toContain("agent_should_not_be_public");
    expect(JSON.stringify(body)).not.toContain(payloadHash);
  });

  it("returns sanitized readiness across persistence and production runtime capabilities", async () => {
    await seedApprovalReadiness(repositoryBundle);
    await app.auditService.record({
      traceId: "trace-readiness-audit",
      operationId: "getAelfChains",
      status: "SUCCESS"
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { ...adminHeaders, "x-trace-id": "trace-readiness" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      traceId: "trace-readiness",
      status: "degraded",
      storage: {
        backend: "sqlite",
        status: "ready",
        ready: true,
        migrationStatus: "current",
        sqlite: {
          readonly: false
        }
      },
      audit: {
        status: "ready",
        recentSuccess: expect.any(Number),
        recentSuccessCount: expect.any(Number)
      },
      approvals: {
        status: "ready",
        pending: 1,
        expired: 1,
        pendingCount: 1,
        expiredCount: 1,
        terminalCount: 0
      },
      poller: {
        enabled: false,
        status: "disabled"
      },
      catalog: {
        status: "ready",
        requiredOperationIds: 65,
        forbiddenOperationIdsPresent: 0,
        operatorOperationIds: ["getAelfOperatorReadiness"],
        operatorOperationsInRequiredCatalog: ["getAelfOperatorReadiness"]
      },
      writeMode: {
        mode: "enabled",
        status: "ready"
      },
      worker: {
        mode: "disabled",
        enabled: false,
        configured: false,
        healthy: false,
        status: "disabled"
      },
      eoa: {
        enabled: false,
        configured: false,
        providerMode: "mock",
        status: "disabled"
      },
      ca: {
        enabled: false,
        configured: false,
        status: "disabled"
      },
      nodes: {
        mode: "strict",
        status: "degraded",
        chains: {
          AELF: { configured: false, status: "degraded" },
          tDVV: { configured: false, status: "degraded" }
        }
      },
      aelfscan: {
        enabled: true,
        configured: false,
        status: "degraded",
        runtimeMode: "official-sdk"
      },
      identity: {
        mode: "trusted_headers",
        configured: true,
        jwksConfigured: false,
        status: "ready"
      },
      dispatch: {
        enabled: true,
        configured: false,
        reconcilerEnabled: false,
        status: "degraded"
      },
      domainProviders: {
        awaken: disabledDomainProviderReadiness,
        tomorrowDao: disabledDomainProviderReadiness,
        eforest: disabledDomainProviderReadiness
      }
    });
    expect(body.audit.recentSuccess).toBe(body.audit.recentSuccessCount);
    expect(body.audit.recentSuccessCount).toBeGreaterThanOrEqual(1);
  });

  it("reports the configured transaction poller as ready", async () => {
    await app.close();
    app = await buildOperatorApp(repositoryBundle, {
      enabled: true,
      intervalMs: 30_000,
      batchSize: 25,
      maxAttemptsPerRun: 25
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { ...adminHeaders, "x-trace-id": "trace-poller-ready" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().poller).toEqual({
      enabled: true,
      status: "ready"
    });
  });

  it("reports identifier-free Nyx approval write readiness separately from read availability", async () => {
    await app.close();
    app = await buildApp({
      config: testGatewayConfig(),
      repositoryBundle,
      approvalProviderConfig: {
        provider: "NYXID",
        profileDir: "/tmp/identifier-must-not-escape",
        requirePush: true,
        timeoutMs: 1_000,
        pollIntervalMs: 1_000,
        pollBatchSize: 10,
        recoveryPageLimit: 2,
        circuitFailureThreshold: 2,
        circuitOpenMs: 1_000
      },
      approvalReadinessSource: async () => ({
        provider: "NYXID",
        status: "ready",
        readOnlyReady: true,
        writeReady: true,
        session: { status: "ready", ownerMatch: "verified" },
        push: { required: true, status: "ready", deviceRegistered: true },
        worker: { status: "ready" },
        poller: { status: "ready", freshness: "fresh" },
        queue: { status: "ready", queued: 2, retry: 1, ambiguous: 0 },
        lastSuccessAgeSeconds: 4,
        remediationCodes: []
      }),
      approvalDeliveryWorkerFactory: () => ({
        enabled: true,
        async runOnce() { return []; },
        async stop() {}
      })
    });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { ...adminHeaders, "x-trace-id": "trace-nyx-ready" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().approvalProvider).toEqual({
      provider: "NYXID",
      status: "ready",
      readOnlyReady: true,
      writeReady: true,
      session: { status: "ready", ownerMatch: "verified" },
      push: { required: true, status: "ready", deviceRegistered: true },
      worker: { status: "ready" },
      poller: { status: "ready", freshness: "fresh" },
      queue: { status: "ready", queued: 2, retry: 1, ambiguous: 0 },
      lastSuccessAgeSeconds: 4,
      remediationCodes: []
    });
    expect(response.body).not.toContain("identifier-must-not-escape");
  });

  it("accepts only closed approval metric labels and never stores identifier samples", () => {
    app.metrics.incrementCounter("approval_delivery_attempt_total", { outcome: "retry" });
    app.metrics.observeDuration("approval_decision_propagation_ms", { status: "approved" }, 42);

    expect(() => app.metrics.incrementCounter("approval_delivery_attempt_total", {
      outcome: "retry",
      ownerNyxUserId: "owner-secret"
    })).toThrow(/metric labels/u);
    expect(() => app.metrics.incrementCounter("approval_delivery_attempt_total", {
      outcome: "approval-request-identifier"
    })).toThrow(/metric labels/u);

    const snapshot = JSON.stringify(app.metrics.snapshot());
    expect(snapshot).not.toContain("owner-secret");
    expect(snapshot).not.toContain("approval-request-identifier");
  });

  it("redacts postgres diagnostics to booleans and safe knobs", async () => {
    await app.close();
    await repositoryBundle.close();

    const postgresDiagnostics: StorageBackendDiagnostics = {
      backend: "postgres",
      postgres: {
        configured: true,
        connection: "connectionString",
        host: "db-host-sentinel",
        database: "db-name-sentinel",
        user: "db-user-sentinel",
        sslMode: "require",
        maxPoolSize: 5,
        statementTimeoutMs: 10_000
      }
    };
    repositoryBundle = await bootstrapRepositoryBundle({ sqlite: { filename: ":memory:" } });
    app = await buildOperatorApp({
      ...repositoryBundle,
      backend: "postgres",
      diagnostics: postgresDiagnostics
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { ...adminHeaders, "x-trace-id": "trace-readiness-redaction" }
    });
    const serialized = response.body;

    expect(response.statusCode).toBe(200);
    expect(response.json().storage.postgres).toMatchObject({
      configured: true,
      connection: "connectionString",
      hostConfigured: true,
      databaseConfigured: true,
      userConfigured: true,
      sslMode: "require",
      maxPoolSize: 5,
      statementTimeoutMs: 10_000
    });
    for (const forbiddenValue of [
      "db-host-sentinel",
      "db-name-sentinel",
      "db-user-sentinel",
      "pg-dsn-sentinel",
      "local-wallet-path-sentinel",
      "provider-token-sentinel",
      "signer-internal-sentinel"
    ]) {
      expect(serialized).not.toContain(forbiddenValue);
    }
  });

  it("fails readiness closed for an old worker without exact domain dispatch capabilities", async () => {
    await app.close();
    const oldWorker = new ProviderWorkerClient({
      exchange: async (frame) => {
        const request = JSON.parse(frame) as { requestId: string };
        return JSON.stringify({
          version: 1,
          requestId: request.requestId,
          ok: true,
          result: {
            healthy: true,
            protocolVersion: 1,
            journalReady: true,
            methods: [...workerMethodValues]
          }
        });
      }
    });
    const supervisor = new ProviderWorkerSupervisor({
      mode: "external",
      command: "unused",
      args: [],
      workingDirectory: process.cwd(),
      socketPath: "/tmp/unused-old-worker.sock",
      dataDir: "/tmp/unused-old-worker-data",
      journalKeySource: "env:TEST_OLD_WORKER_KEY",
      startupTimeoutMs: 100,
      requestTimeoutMs: 100
    }, oldWorker, { retryIntervalMs: 1 });
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      repositoryBundle,
      providerWorkerClient: oldWorker,
      providerWorkerSupervisor: supervisor,
      dispatchReconcilerConfig: { enabled: false, intervalMs: 60_000, batchSize: 10 }
    });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: { ...adminHeaders, "x-trace-id": "trace-old-worker-readiness" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "degraded",
      worker: {
        mode: "external",
        enabled: true,
        configured: true,
        healthy: false,
        status: "degraded"
      },
      dispatch: { status: "degraded" }
    });
  });
});

const disabledDomainProviderReadiness = {
  enabled: false,
  read: { configured: false, status: "disabled" },
  prepare: { configured: false, status: "disabled" },
  send: { configured: false, status: "disabled" }
} as const;

async function buildOperatorApp(
  repositoryBundle: RepositoryBundle,
  txPollerConfig?: {
    enabled: boolean;
    intervalMs: number;
    batchSize: number;
    maxAttemptsPerRun: number;
  }
) {
  const app = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    repositoryBundle,
    ...(txPollerConfig === undefined ? {} : { txPollerConfig })
  });
  await app.ready();
  return app;
}

function testGatewayConfig() {
  return {
    host: "127.0.0.1" as const,
    port: 8787,
    logLevel: "silent" as const,
    nodeEnv: "test" as const,
    gatewayBearerToken: gatewayToken
  };
}

async function seedApprovalReadiness(repositoryBundle: RepositoryBundle): Promise<void> {
  await repositoryBundle.walletRepository.create({
    id: "wallet_operator_readiness",
    ownerNyxUserId: "nyx_operator_admin",
    walletType: "EOA",
    baseAddress: "OPERATORREADINESSBASE",
    aelfAddress: "ELF_OPERATORREADINESSBASE_AELF",
    tdvvAddress: "ELF_OPERATORREADINESSBASE_tDVV",
    storageRef: "portkey-eoa://wallets/operator-readiness",
    active: true,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  });
  await repositoryBundle.txIntentRepository.create({
    id: "tx_operator_pending",
    ownerNyxUserId: "nyx_operator_admin",
    walletId: "wallet_operator_readiness",
    operation: "TRANSFER",
    chainId: "AELF",
    fromAddress: "ELF_OPERATORREADINESSBASE_AELF",
    toAddress: "ELF_DESTINATION_AELF",
    symbol: "ELF",
    humanAmount: "1",
    rawAmount: "100000000",
    payloadHash,
    status: "PENDING_APPROVAL",
    riskLevel: "HIGH",
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  });
  await repositoryBundle.approvalEventRepository.create({
    id: "appr_operator_pending",
    txIntentId: "tx_operator_pending",
    approverNyxUserId: "nyx_operator_admin",
    channel: "NYXID",
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z"
  });
  await repositoryBundle.txIntentRepository.create({
    id: "tx_operator_expired",
    ownerNyxUserId: "nyx_operator_admin",
    walletId: "wallet_operator_readiness",
    operation: "TRANSFER",
    chainId: "AELF",
    fromAddress: "ELF_OPERATORREADINESSBASE_AELF",
    toAddress: "ELF_DESTINATION_AELF",
    symbol: "ELF",
    humanAmount: "2",
    rawAmount: "200000000",
    payloadHash,
    status: "PENDING_APPROVAL",
    riskLevel: "HIGH",
    expiresAt: "2020-01-01T01:00:00.000Z",
    createdAt: "2020-01-01T00:00:00.000Z",
    updatedAt: "2020-01-01T00:00:00.000Z"
  });
  await repositoryBundle.approvalEventRepository.create({
    id: "appr_operator_expired",
    txIntentId: "tx_operator_expired",
    approverNyxUserId: "nyx_operator_admin",
    channel: "NYXID",
    expiresAt: "2020-01-01T01:00:00.000Z",
    createdAt: "2020-01-01T00:00:00.000Z"
  });
}
