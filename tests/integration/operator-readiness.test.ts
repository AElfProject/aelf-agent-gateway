import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { RepositoryBundle, StorageBackendDiagnostics } from "../../src/db/client.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { ProviderWorkerClient } from "../../src/adapters/provider-worker-client.js";
import { workerMethodValues } from "../../src/adapters/provider-worker-contract.js";
import { ProviderWorkerSupervisor } from "../../src/workers/provider-worker-supervisor.js";
import { createInMemoryAuditService } from "../../src/services/audit-service.js";
import {
  OperatorReadinessService,
  type ApprovalProviderRuntimeReadiness,
  type OperatorReadinessServiceOptions,
  type OperatorRuntimeReadiness
} from "../../src/services/operator-readiness-service.js";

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
        requiredOperationIds: 77,
        forbiddenOperationIdsPresent: 0,
        requiredOperationCount: 77,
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

  it("keeps only the closed Token quote and contract attestation through the runtime sanitizer", async () => {
    const rawSentinels = {
      symbol: "PRIVATE-TOKEN-SYMBOL",
      quoteId: "private-token-quote-id",
      contractSetHash: "private-contract-set-hash",
      provider: "private-provider-payload",
      rawResponse: "private-raw-response",
      address: "ELF_PRIVATE_READINESS_ADDRESS_AELF",
      path: "/private/operator/readiness.json"
    };
    const runtime = {
      ...readyRuntimeReadiness(),
      token: {
        status: "ready",
        quote: { status: "fresh", ...rawSentinels },
        contracts: { status: "ready", ...rawSentinels },
        ...rawSentinels
      }
    } as unknown as OperatorRuntimeReadiness;

    const snapshot = await readServiceSnapshot(repositoryBundle, runtime);

    expect(snapshot.token).toEqual({
      status: "ready",
      quote: { status: "fresh" },
      contracts: { status: "ready" }
    });
    const serialized = JSON.stringify(snapshot);
    for (const sentinel of Object.values(rawSentinels)) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it.each([
    ["missing quote", { status: "degraded", quote: { status: "missing" }, contracts: { status: "ready" } }],
    ["unknown quote", { status: "degraded", quote: { status: "unknown" }, contracts: { status: "ready" } }],
    ["stale quote", { status: "degraded", quote: { status: "stale" }, contracts: { status: "ready" } }],
    ["expired quote", { status: "degraded", quote: { status: "expired" }, contracts: { status: "ready" } }],
    ["incomplete contracts", { status: "degraded", quote: { status: "fresh" }, contracts: { status: "incomplete" } }]
  ])("degrades sanitized runtime readiness for %s", async (_case, token) => {
    const snapshot = await readServiceSnapshot(repositoryBundle, {
      ...readyRuntimeReadiness(),
      token
    } as OperatorRuntimeReadiness);

    expect(snapshot.status).toBe("degraded");
    expect(snapshot.token).toEqual(token);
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

  it.each([
    {
      name: "more than one active write family",
      runtime: () => {
        const runtime = readyRuntimeReadiness();
        const domains = runtime.domainProviders!;
        runtime.domainProviders = {
          awaken: readyDomainProviderReadiness,
          tomorrowDao: readyDomainProviderReadiness,
          eforest: domains.eforest
        };
        return runtime;
      }
    },
    {
      name: "missing required domain readiness",
      runtime: () => ({
        ...readyRuntimeReadiness(),
        domainProviders: undefined
      } as unknown as OperatorRuntimeReadiness)
    },
    {
      name: "malformed durable dispatch count",
      runtime: () => ({
        ...readyRuntimeReadiness(),
        dispatch: { ...readyRuntimeReadiness().dispatch, unknownCount: Number.NaN }
      })
    }
  ])("fails closed for $name", async ({ runtime }) => {
    const snapshot = await readServiceSnapshot(repositoryBundle, runtime());

    expect(snapshot.status).toBe("degraded");
  });

  it("fails closed and sanitizes a rejected runtime readiness source", async () => {
    const forbidden = [
      "runtime-provider-body-sentinel",
      "runtime-private-endpoint-sentinel",
      "runtime-owner-id-sentinel"
    ];
    const snapshot = await readServiceSnapshot(repositoryBundle, async () => {
      throw new Error(forbidden.join(" "));
    });

    expect(snapshot.status).toBe("degraded");
    expect(snapshot.dispatch).toMatchObject({
      status: "degraded",
      errorCode: "DISPATCH_READINESS_UNAVAILABLE"
    });
    for (const sentinel of forbidden) {
      expect(JSON.stringify(snapshot)).not.toContain(sentinel);
    }
  });

  it("serializes only bounded runtime fields when dependencies return adversarial extras", async () => {
    const sentinels = [
      "ELF_RUNTIME_ADDRESS_SENTINEL",
      "runtime-wallet-id-sentinel",
      "runtime-owner-id-sentinel",
      ["https://runtime-private", "invalid/provider"].join("."),
      ["/Users/runtime", "private/ledger.json"].join("/"),
      ["Bearer", "runtime-credential-sentinel"].join(" "),
      "runtime-provider-body-sentinel",
      "runtime-raw-response-sentinel",
      "runtime-signed-bytes-sentinel"
    ];
    const runtime = {
      ...readyRuntimeReadiness(),
      providerPayload: sentinels,
      dispatch: {
        ...readyRuntimeReadiness().dispatch,
        rawFailure: sentinels.join("|")
      }
    } as OperatorRuntimeReadiness;

    const snapshot = await readServiceSnapshot(repositoryBundle, runtime);
    const serialized = JSON.stringify(snapshot);

    expect(snapshot.status).toBe("ready");
    for (const sentinel of sentinels) {
      expect(serialized).not.toContain(sentinel);
    }
  });

  it("fails closed when persistence and approval readiness dependencies reject", async () => {
    const sentinel = "dependency-private-response-sentinel";
    const snapshot = await readServiceSnapshot(
      repositoryBundle,
      readyRuntimeReadiness(),
      readyLocalApprovalReadiness,
      {
        auditService: {
          ...createInMemoryAuditService(),
          async list() { throw new Error(sentinel); }
        },
        approvalEventRepository: {
          ...repositoryBundle.approvalEventRepository,
          async getReadinessSnapshot() { throw new Error(sentinel); }
        },
        txDispatchRepository: {
          ...repositoryBundle.txDispatchRepository,
          async countByState() { throw new Error(sentinel); }
        },
        async readApprovalProviderReadiness() { throw new Error(sentinel); }
      }
    );

    expect(snapshot).toMatchObject({
      status: "degraded",
      audit: { status: "degraded", errorCode: "AUDIT_READINESS_UNAVAILABLE" },
      approvals: { status: "degraded", errorCode: "APPROVAL_READINESS_UNAVAILABLE" },
      approvalProvider: {
        provider: "NYXID",
        status: "degraded",
        writeReady: false,
        remediationCodes: ["APPROVAL_PROVIDER_UNAVAILABLE"]
      },
      dispatch: { status: "degraded", errorCode: "DISPATCH_READINESS_UNAVAILABLE" }
    });
    expect(JSON.stringify(snapshot)).not.toContain(sentinel);
  });

  it("bounds malformed persisted counters without exposing dependency values", async () => {
    const snapshot = await readServiceSnapshot(
      repositoryBundle,
      readyRuntimeReadiness(),
      readyLocalApprovalReadiness,
      {
        approvalEventRepository: {
          ...repositoryBundle.approvalEventRepository,
          async getReadinessSnapshot() {
            return { pendingCount: -1, expiredCount: Number.NaN, terminalCount: Number.POSITIVE_INFINITY };
          }
        },
        txDispatchRepository: {
          ...repositoryBundle.txDispatchRepository,
          async countByState() { return -1; }
        }
      }
    );

    expect(snapshot).toMatchObject({
      status: "degraded",
      approvals: {
        status: "degraded",
        pendingCount: 0,
        expiredCount: 0,
        terminalCount: 0,
        errorCode: "APPROVAL_READINESS_UNAVAILABLE"
      },
      dispatch: { unknownCount: 0, errorCode: "DISPATCH_READINESS_UNAVAILABLE" }
    });
  });

  it.each([
    ["non-record runtime", null],
    ["missing runtime sections", {}],
    [
      "malformed nested runtime sections",
      {
        ...readyRuntimeReadiness(),
        writeMode: { mode: "enabled", status: "disabled" },
        worker: { ...readyRuntimeReadiness().worker, status: "unknown" },
        eoa: { ...readyRuntimeReadiness().eoa, status: "unknown" },
        ca: { ...readyRuntimeReadiness().ca, status: "unknown" },
        nodes: {
          ...readyRuntimeReadiness().nodes,
          status: "unknown",
          chains: {
            AELF: { configured: true, status: "unknown" },
            tDVV: readyRuntimeReadiness().nodes.chains.tDVV
          }
        },
        aelfscan: { ...readyRuntimeReadiness().aelfscan, runtimeMode: "private-client" },
        identity: { ...readyRuntimeReadiness().identity, status: "unknown" },
        dispatch: {
          ...readyRuntimeReadiness().dispatch,
          errorCode: "PRIVATE_DISPATCH_FAILURE"
        },
        domainProviders: {
          awaken: { ...readyDomainProviderReadiness, enabled: "yes" },
          tomorrowDao: {
            enabled: true,
            read: { configured: true, status: "unknown" },
            prepare: { configured: true, status: "unknown" },
            send: { configured: true, status: "unknown" }
          },
          eforest: readyDomainProviderReadiness
        }
      }
    ]
  ])("fails closed for %s", async (_name, runtime) => {
    const snapshot = await readServiceSnapshot(
      repositoryBundle,
      runtime as unknown as OperatorRuntimeReadiness
    );

    expect(snapshot.status).toBe("degraded");
    expect(snapshot.writeMode).toMatchObject({ status: expect.stringMatching(/disabled|ready/u) });
    expect(JSON.stringify(snapshot)).not.toContain("PRIVATE_DISPATCH_FAILURE");
  });

  it("sanitizes invalid approval details and defaults an omitted provider source to LOCAL", async () => {
    const invalid = await readServiceSnapshot(
      repositoryBundle,
      readyRuntimeReadiness(),
      { providerPayload: "approval-private-response-sentinel" } as unknown as ApprovalProviderRuntimeReadiness
    );
    const bounded = await readServiceSnapshot(
      repositoryBundle,
      readyRuntimeReadiness(),
      {
        ...readyNyxApprovalReadiness,
        status: "degraded",
        lastSuccessAgeSeconds: -1,
        remediationCodes: [
          "APPROVAL_POLLER_STALE",
          "APPROVAL_POLLER_STALE",
          "PRIVATE_REMEDIATION_CODE"
        ]
      } as unknown as ApprovalProviderRuntimeReadiness
    );
    const local = await readServiceSnapshotWithoutApprovalSource(repositoryBundle);

    expect(invalid.approvalProvider).toMatchObject({
      provider: "NYXID",
      status: "degraded",
      writeReady: false
    });
    expect(JSON.stringify(invalid)).not.toContain("approval-private-response-sentinel");
    expect(bounded.approvalProvider).toMatchObject({
      status: "degraded",
      writeReady: false,
      lastSuccessAgeSeconds: 0,
      remediationCodes: ["APPROVAL_POLLER_STALE"]
    });
    expect(local.approvalProvider).toMatchObject({
      provider: "LOCAL",
      status: "ready",
      writeReady: true
    });
  });

  it("degrades an incomplete postgres storage configuration", async () => {
    const snapshot = await readServiceSnapshot(
      repositoryBundle,
      readyRuntimeReadiness(),
      readyLocalApprovalReadiness,
      {
        storageDiagnostics: {
          backend: "postgres",
          postgres: {
            configured: false,
            connection: "host",
            sslMode: "require",
            maxPoolSize: 5,
            statementTimeoutMs: 10_000
          }
        }
      }
    );

    expect(snapshot.storage).toMatchObject({
      backend: "postgres",
      status: "degraded",
      ready: false,
      migrationStatus: "unknown",
      postgres: { configured: false }
    });
  });

  it("keeps explicit same-owner LOCAL readiness distinct from safe NyxID closeout", async () => {
    const local = await readServiceSnapshot(
      repositoryBundle,
      readyRuntimeReadiness(),
      readyLocalApprovalReadiness
    );
    const finalRuntime = readyRuntimeReadiness();
    finalRuntime.writeMode = { mode: "disabled", status: "disabled" };
    finalRuntime.dispatch = {
      enabled: false,
      configured: false,
      reconcilerEnabled: false,
      unknownCount: 0,
      status: "disabled"
    };
    finalRuntime.domainProviders = {
      awaken: disabledDomainProviderReadiness,
      tomorrowDao: disabledDomainProviderReadiness,
      eforest: disabledDomainProviderReadiness
    };
    const closeout = await readServiceSnapshot(
      repositoryBundle,
      finalRuntime,
      readyNyxApprovalReadiness
    );

    expect(local).toMatchObject({
      status: "ready",
      approvalProvider: {
        provider: "LOCAL",
        writeReady: true,
        session: { status: "ready", ownerMatch: "verified" },
        push: { required: false, status: "disabled" }
      }
    });
    expect(closeout).toMatchObject({
      status: "degraded",
      writeMode: { mode: "disabled", status: "disabled" },
      approvalProvider: { provider: "NYXID", status: "ready" },
      dispatch: { enabled: false, unknownCount: 0, status: "disabled" },
      domainProviders: {
        awaken: disabledDomainProviderReadiness,
        tomorrowDao: disabledDomainProviderReadiness,
        eforest: disabledDomainProviderReadiness
      }
    });
  });
});

const disabledDomainProviderReadiness = {
  enabled: false,
  read: { configured: false, status: "disabled" },
  prepare: { configured: false, status: "disabled" },
  send: { configured: false, status: "disabled" }
} as const;

const readyDomainProviderReadiness = {
  enabled: true,
  read: { configured: true, status: "ready" },
  prepare: { configured: true, status: "ready" },
  send: { configured: true, status: "ready" }
} as const;

const readyLocalApprovalReadiness: ApprovalProviderRuntimeReadiness = {
  provider: "LOCAL",
  status: "ready",
  readOnlyReady: true,
  writeReady: true,
  session: { status: "ready", ownerMatch: "verified" },
  push: { required: false, status: "disabled", deviceRegistered: false },
  worker: { status: "disabled" },
  poller: { status: "disabled", freshness: "disabled" },
  queue: { status: "ready", queued: 0, retry: 0, ambiguous: 0 },
  remediationCodes: []
};

const readyNyxApprovalReadiness: ApprovalProviderRuntimeReadiness = {
  provider: "NYXID",
  status: "ready",
  readOnlyReady: true,
  writeReady: true,
  session: { status: "ready", ownerMatch: "verified" },
  push: { required: true, status: "ready", deviceRegistered: true },
  worker: { status: "ready" },
  poller: { status: "ready", freshness: "fresh" },
  queue: { status: "ready", queued: 0, retry: 0, ambiguous: 0 },
  remediationCodes: []
};

function readyRuntimeReadiness(): OperatorRuntimeReadiness {
  return {
    writeMode: { mode: "enabled", status: "ready" },
    worker: {
      mode: "external",
      enabled: true,
      configured: true,
      healthy: true,
      status: "ready"
    },
    eoa: { enabled: false, configured: false, providerMode: "mock", status: "disabled" },
    ca: { enabled: false, configured: false, status: "disabled" },
    nodes: {
      mode: "strict",
      status: "ready",
      chains: {
        AELF: { configured: true, status: "ready" },
        tDVV: { configured: true, status: "ready" }
      }
    },
    aelfscan: {
      enabled: true,
      configured: true,
      status: "ready",
      runtimeMode: "official-sdk"
    },
    identity: { mode: "trusted_headers", configured: true, jwksConfigured: false, status: "ready" },
    dispatch: {
      enabled: true,
      configured: true,
      reconcilerEnabled: true,
      unknownCount: 0,
      status: "ready"
    },
    token: {
      status: "ready",
      quote: { status: "fresh" },
      contracts: { status: "ready" }
    },
    domainProviders: {
      awaken: disabledDomainProviderReadiness,
      tomorrowDao: disabledDomainProviderReadiness,
      eforest: disabledDomainProviderReadiness
    }
  };
}

async function readServiceSnapshot(
  repositoryBundle: RepositoryBundle,
  runtime: OperatorRuntimeReadiness | (() => Promise<OperatorRuntimeReadiness>),
  approvalProvider: ApprovalProviderRuntimeReadiness = readyLocalApprovalReadiness,
  overrides: Partial<OperatorReadinessServiceOptions> = {}
) {
  const readRuntimeReadiness = typeof runtime === "function"
    ? runtime
    : async () => runtime;
  return await new OperatorReadinessService({
    storageDiagnostics: repositoryBundle.diagnostics,
    auditService: createInMemoryAuditService(),
    approvalEventRepository: repositoryBundle.approvalEventRepository,
    txDispatchRepository: repositoryBundle.txDispatchRepository,
    readRuntimeReadiness,
    readApprovalProviderReadiness: async () => approvalProvider,
    now: () => new Date("2030-01-01T00:00:00.000Z"),
    ...overrides
  }).getReadiness();
}

async function readServiceSnapshotWithoutApprovalSource(repositoryBundle: RepositoryBundle) {
  return await new OperatorReadinessService({
    storageDiagnostics: repositoryBundle.diagnostics,
    auditService: createInMemoryAuditService(),
    approvalEventRepository: repositoryBundle.approvalEventRepository,
    txDispatchRepository: repositoryBundle.txDispatchRepository,
    readRuntimeReadiness: async () => readyRuntimeReadiness(),
    now: () => new Date("2030-01-01T00:00:00.000Z")
  }).getReadiness();
}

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
