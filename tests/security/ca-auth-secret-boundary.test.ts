import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ProviderWorkerRpc,
  WorkerMethod,
  WorkerRequestFor,
  WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import { buildApp } from "../../src/app.js";
import type { EoaRuntimeConfig } from "../../src/config/eoa-runtime.js";
import { loadGatewayPolicyConfig, pinoRedactionPaths } from "../../src/config/policy.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { redactSecrets } from "../../src/domain/secret-redaction.js";

const token = "ca-secret-boundary-token";
const headers = {
  authorization: `Bearer ${token}`,
  "x-nyxid-user-id": "nyx_ca_secret_owner",
  "x-nyxid-agent-id": "agent_ca_secret"
};
const verificationCode = "918273";
const email = "secret-boundary@example.invalid";
const providerProof = "provider-verification-document";
const providerSignature = "provider-verification-signature";

describe("security boundary: CA authorization secret lifetime", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let worker: SecretBoundaryWorker;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "ca-auth-secret-boundary-"));
    db = await bootstrapDatabase({
      filename: join(tempDir, "gateway.sqlite"),
      busyTimeoutMs: 2_000
    });
    worker = new SecretBoundaryWorker();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: token
      },
      policy: loadGatewayPolicyConfig({ NODE_ENV: "test", PORTKEY_CA_ENABLED: "true" }),
      database: db,
      eoaRuntimeConfig: realEoaRuntimeConfig(tempDir),
      providerWorkerClient: worker
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("keeps code and guardian proof out of every Gateway-owned durable or public surface", async () => {
    const provision = await app.inject({
      method: "POST",
      url: "/wallets",
      headers,
      payload: {
        walletType: "CA",
        chainId: "tDVV",
        loginIdentifier: { type: "EMAIL", value: email },
        idempotencyKey: "ca-secret-wallet-001"
      }
    });
    expect(provision.statusCode).toBe(202);
    const started = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: provision.json().provisioningId,
        chainId: "tDVV",
        idempotencyKey: "ca-secret-session-001"
      }
    });
    expect(started.statusCode, started.body).toBe(201);
    const guardian = started.json().guardians[0];
    const challenged = await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.json().sessionId}/challenges`,
      headers,
      payload: {
        guardianRef: guardian.guardianRef,
        verifierId: guardian.verifierOptions[0].verifierId,
        idempotencyKey: "ca-secret-challenge-001"
      }
    });
    const proof = await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.json().sessionId}/proofs`,
      headers,
      payload: {
        guardianRef: guardian.guardianRef,
        verifierId: guardian.verifierOptions[0].verifierId,
        verificationCode,
        idempotencyKey: "ca-secret-proof-001"
      }
    });

    expect(provision.statusCode).toBe(202);
    expect(started.statusCode).toBe(201);
    expect(challenged.statusCode).toBe(202);
    expect(proof.statusCode).toBe(200);
    expect(worker.codesSeenInProofRequests).toEqual([verificationCode]);
    expect(JSON.stringify(worker.responses)).not.toMatch(secretPattern());

    await app.auditPersistence.flush();
    const tableRows = await dumpSqliteRows(db);
    const auditEvents = await app.auditService.list(100);
    const publicArtifacts = JSON.stringify({
      responses: [provision.json(), started.json(), challenged.json(), proof.json()],
      tableRows,
      auditEvents
    });
    expect(publicArtifacts).not.toMatch(secretPattern());
    expect(publicArtifacts).not.toContain(email);

    expect(
      redactSecrets({
        req: {
          body: {
            verificationCode,
            verificationDoc: providerProof,
            guardianProof: providerSignature
          }
        }
      })
    ).toEqual({
      req: {
        body: {
          verificationCode: "[REDACTED]",
          verificationDoc: "[REDACTED]",
          guardianProof: "[REDACTED]"
        }
      }
    });
    expect(pinoRedactionPaths).toEqual(
      expect.arrayContaining([
        "req.body.verificationCode",
        "body.verificationCode",
        "verificationCode",
        "req.body.verificationDoc",
        "req.body.guardianProof"
      ])
    );
  });
});

class SecretBoundaryWorker implements ProviderWorkerRpc {
  readonly codesSeenInProofRequests: string[] = [];
  readonly responses: unknown[] = [];
  private readonly provisions = new Map<string, Record<string, unknown>>();
  private readonly sessions = new Map<string, Record<string, unknown>>();

  async request<M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> {
    let result: unknown;
    if (request.method === "provisionWallet") {
      const id = (request.payload as { provisioningId: string }).provisioningId;
      result = {
        provisioningId: id,
        walletType: "CA",
        status: "AUTH_REQUIRED",
        providerRef: id,
        maskedIdentifier: "s***@example.invalid",
        expiresAt: "2030-01-01T00:15:00.000Z"
      };
      this.provisions.set(id, result as Record<string, unknown>);
    } else if (request.method === "startCaAuthorization") {
      const payload = request.payload as {
        sessionId: string;
        purpose: "WALLET_CREATE";
        targetId: string;
        chainId: "tDVV";
      };
      result = publicSession(payload, "CHALLENGE_REQUIRED");
      this.sessions.set(payload.sessionId, result as Record<string, unknown>);
    } else if (request.method === "sendCaChallenge") {
      const payload = request.payload as { sessionId: string; guardianRef: string };
      result = {
        sessionId: payload.sessionId,
        guardianRef: payload.guardianRef,
        status: "CODE_SENT",
        expiresAt: "2030-01-01T00:10:00.000Z"
      };
    } else if (request.method === "submitCaProof") {
      const payload = request.payload as { sessionId: string; verificationCode: string };
      this.codesSeenInProofRequests.push(payload.verificationCode);
      const existing = this.sessions.get(payload.sessionId)!;
      result = { ...existing, status: "READY", acceptedProofs: 1, ready: true };
      this.sessions.set(payload.sessionId, result as Record<string, unknown>);
      const targetId = existing.targetId as string;
      this.provisions.set(targetId, {
        provisioningId: targetId,
        walletType: "CA",
        status: "ACTIVE",
        providerRef: targetId,
        baseAddress: "CASECRETBOUNDARY",
        aelfAddress: "ELF_CASECRETBOUNDARY_AELF",
        tdvvAddress: "ELF_CASECRETBOUNDARY_tDVV",
        caHash: "CASECRETBOUNDARYHASH",
        caAddress: "ELF_CASECRETBOUNDARY_tDVV",
        maskedIdentifier: "s***@example.invalid",
        expiresAt: "2030-01-01T00:15:00.000Z"
      });
    } else if (request.method === "getProvision") {
      const id = (request.payload as { provisioningId: string }).provisioningId;
      result = this.provisions.get(id);
    } else if (request.method === "getCaAuthorization") {
      result = this.sessions.get((request.payload as { sessionId: string }).sessionId);
    } else if (request.method === "health") {
      result = { healthy: true, protocolVersion: 1, journalReady: true, methods: [] };
    } else {
      return failure(request);
    }
    if (result === undefined) {
      return failure(request, "RESOURCE_NOT_FOUND");
    }
    const response = success(request, result);
    this.responses.push(response);
    return response;
  }
}

function publicSession(
  payload: {
    sessionId: string;
    purpose: "WALLET_CREATE";
    targetId: string;
    chainId: "tDVV";
  },
  status: "CHALLENGE_REQUIRED"
) {
  return {
    sessionId: payload.sessionId,
    purpose: payload.purpose,
    targetId: payload.targetId,
    chainId: payload.chainId,
    status,
    requiredProofs: 1,
    acceptedProofs: 0,
    ready: false,
    guardians: [
      {
        guardianRef: "guardian_boundary_1",
        type: "EMAIL",
        display: "s***@example.invalid",
        verifierOptions: [{ verifierId: "verifier_boundary_1", name: "Email verifier" }]
      }
    ],
    expiresAt: "2030-01-01T00:10:00.000Z"
  };
}

async function dumpSqliteRows(db: SqliteDatabase): Promise<unknown[]> {
  const tables = await db.all<Array<{ name: string }>>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
  );
  const rows: unknown[] = [];
  for (const table of tables) {
    if (!/^[a-z_]+$/u.test(table.name)) {
      throw new Error("Unexpected SQLite table name");
    }
    rows.push({ table: table.name, rows: await db.all(`SELECT * FROM ${table.name}`) });
  }
  return rows;
}

function secretPattern(): RegExp {
  return new RegExp(
    [verificationCode, providerProof, providerSignature, "privateKey", "mnemonic", "raw signed"].join("|"),
    "iu"
  );
}

function success<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  result: unknown
): WorkerResponseFor<M> {
  return { version: 1, requestId: request.requestId, ok: true, result } as WorkerResponseFor<M>;
}

function failure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "METHOD_NOT_SUPPORTED" | "RESOURCE_NOT_FOUND" = "METHOD_NOT_SUPPORTED"
): WorkerResponseFor<M> {
  return {
    version: 1,
    requestId: request.requestId,
    ok: false,
    error: {
      code,
      message:
        code === "RESOURCE_NOT_FOUND"
          ? "Worker resource was not found"
          : "Worker method is not supported",
      retriable: false
    }
  } as WorkerResponseFor<M>;
}

function realEoaRuntimeConfig(tempDir: string): EoaRuntimeConfig {
  return {
    providerMode: "real",
    network: "mainnet",
    realModeConfigured: true,
    keystore: {
      network: "mainnet",
      walletDir: join(tempDir, "eoa-wallets"),
      walletContextPath: join(tempDir, "eoa-wallet-context.json"),
      passwordSource: "env:UNUSED_TEST_PASSWORD"
    }
  };
}
