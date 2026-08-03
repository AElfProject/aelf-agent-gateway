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
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import {
  AtomicPersistenceError,
  createSqliteGatewayUnitOfWork,
  type UnitOfWorkBoundary
} from "../../src/db/unit-of-work.js";

const gatewayToken = "wallet-provisioning-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_alice",
  "x-nyxid-agent-id": "agent_wallet_provision"
};
const bobHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_bob"
};

describe("HTTP integration boundary: durable wallet provisioning", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let worker: IdempotentProvisionWorker;
  let failAt: UnitOfWorkBoundary | undefined;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "wallet-provisioning-"));
    db = await bootstrapDatabase({
      filename: join(tempDir, "gateway.sqlite"),
      busyTimeoutMs: 2_000
    });
    worker = new IdempotentProvisionWorker();
    failAt = undefined;
    app = await openApp();
  });

  async function openApp() {
    const nextApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      gatewayUnitOfWork: createSqliteGatewayUnitOfWork(db, {
        onBoundary(boundary) {
          if (boundary === failAt) {
            throw new AtomicPersistenceError(
              "ATOMIC_STATE_CONFLICT",
              `injected wallet provision failure at ${boundary}`
            );
          }
        }
      }),
      eoaRuntimeConfig: realEoaRuntimeConfig(tempDir),
      providerWorkerClient: worker
    });
    await nextApp.ready();
    return nextApp;
  }

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("creates one EOA wallet for 100 concurrent requests sharing one owner-scoped key", async () => {
    const request = {
      method: "POST" as const,
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Primary",
        idempotencyKey: "wallet-create-concurrent-001"
      }
    };

    const responses = await Promise.all(
      Array.from({ length: 100 }, async () => await app.inject(request))
    );
    const bodies = responses.map((response) => response.json());

    expect(new Set(responses.map((response) => response.statusCode))).toEqual(new Set([201]));
    expect(new Set(bodies.map((body) => body.walletId))).toHaveLength(1);
    expect(worker.walletCreates).toBe(1);
    expect(bodies[0]).toMatchObject({
      walletType: "EOA",
      label: "Primary",
      active: true,
      secretExported: false
    });

    const mismatch = await app.inject({
      ...request,
      payload: {
        ...request.payload,
        label: "Different"
      }
    });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({
      error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH", retriable: false }
    });
    expect(worker.walletCreates).toBe(1);
  });

  it("returns a public 202 provision and exposes owner-scoped polling without provider refs", async () => {
    worker.deferNextProvision = true;
    const created = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Deferred",
        idempotencyKey: "wallet-create-deferred-001"
      }
    });
    const provision = created.json();

    expect(created.statusCode).toBe(202);
    expect(provision).toMatchObject({
      walletType: "EOA",
      status: "PROVISIONING"
    });
    expect(provision.provisioningId).toMatch(/^provision_/u);
    expect(JSON.stringify(provision)).not.toMatch(/providerRef|storageRef|privateKey|mnemonic/iu);

    const ownerPoll = await app.inject({
      method: "GET",
      url: `/wallet-provisions/${provision.provisioningId}`,
      headers: aliceHeaders
    });
    const otherOwnerPoll = await app.inject({
      method: "GET",
      url: `/wallet-provisions/${provision.provisioningId}`,
      headers: bobHeaders
    });

    expect(ownerPoll.statusCode).toBe(200);
    expect(ownerPoll.json()).toEqual(provision);
    expect(otherOwnerPoll.statusCode).toBe(404);
  });

  it("reuses one provision and provider wallet after a post-create provider response failure", async () => {
    worker.failNextProvisionResponse = true;
    const request = {
      method: "POST" as const,
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA" as const,
        label: "Provider retry",
        idempotencyKey: "wallet-create-provider-retry-001"
      }
    };

    const interrupted = await app.inject(request);
    expect(interrupted.statusCode).toBe(503);
    const failedProvision = await provisionRow("wallet-create-provider-retry-001");
    expect(failedProvision).toMatchObject({ status: "FAILED" });

    await app.close();
    app = await openApp();
    const recovered = await app.inject(request);

    expect(recovered.statusCode).toBe(201);
    expect(worker.walletCreates).toBe(1);
    expect(new Set(worker.requestedProvisioningIds)).toEqual(new Set([failedProvision!.id]));
    expect(await provisionRow("wallet-create-provider-retry-001")).toMatchObject({
      id: failedProvision!.id,
      status: "ACTIVE",
      walletId: recovered.json().walletId
    });
  });

  it("recovers a rolled-back DB finalize by polling the same provision after restart", async () => {
    failAt = "wallet-profile.inserted";
    const request = {
      method: "POST" as const,
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA" as const,
        label: "DB finalize retry",
        idempotencyKey: "wallet-create-db-finalize-retry-001"
      }
    };

    const interrupted = await app.inject(request);
    expect(interrupted.statusCode).toBe(409);
    const provision = await provisionRow("wallet-create-db-finalize-retry-001");
    expect(provision).toMatchObject({ status: "PROVISIONING", walletId: null });

    await app.close();
    failAt = undefined;
    app = await openApp();
    const recovered = await app.inject({
      method: "GET",
      url: `/wallet-provisions/${provision!.id}`,
      headers: aliceHeaders
    });

    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({
      provisioningId: provision!.id,
      status: "ACTIVE"
    });
    expect(worker.walletCreates).toBe(1);
    expect(new Set(worker.requestedProvisioningIds)).toEqual(new Set([provision!.id]));
    expect(await provisionRow("wallet-create-db-finalize-retry-001")).toMatchObject({
      id: provision!.id,
      status: "ACTIVE",
      walletId: recovered.json().walletId
    });
  });

  async function provisionRow(idempotencyKey: string) {
    return await db.get<{ id: string; status: string; walletId: string | null }>(
      `SELECT id, status, wallet_id AS walletId
         FROM wallet_provisions
        WHERE owner_nyx_user_id = ? AND idempotency_key = ?`,
      [aliceHeaders["x-nyxid-user-id"], idempotencyKey]
    );
  }
});

class IdempotentProvisionWorker implements ProviderWorkerRpc {
  walletCreates = 0;
  deferNextProvision = false;
  failNextProvisionResponse = false;
  readonly requestedProvisioningIds: string[] = [];
  private readonly provisions = new Map<string, Record<string, unknown>>();

  async request<M extends WorkerMethod>(
    request: WorkerRequestFor<M>
  ): Promise<WorkerResponseFor<M>> {
    if (request.method === "provisionWallet") {
      const payload = request.payload as {
        provisioningId: string;
        walletType: "EOA" | "CA";
      };
      this.requestedProvisioningIds.push(payload.provisioningId);
      let result = this.provisions.get(payload.provisioningId);
      if (result === undefined) {
        this.walletCreates += 1;
        result = this.deferNextProvision
          ? {
              provisioningId: payload.provisioningId,
              walletType: "EOA",
              status: "PROVISIONING",
              expiresAt: "2030-01-01T00:15:00.000Z"
            }
          : {
              provisioningId: payload.provisioningId,
              walletType: "EOA",
              status: "ACTIVE",
              providerRef: "EOAADDRESSPROVISIONING",
              baseAddress: "EOAADDRESSPROVISIONING",
              aelfAddress: "ELF_EOAADDRESSPROVISIONING_AELF",
              tdvvAddress: "ELF_EOAADDRESSPROVISIONING_tDVV",
              expiresAt: "2030-01-01T00:15:00.000Z"
            };
        this.provisions.set(payload.provisioningId, result);
      }
      if (this.failNextProvisionResponse) {
        this.failNextProvisionResponse = false;
        return failure(request, "PROVIDER_UNAVAILABLE", true);
      }
      return success(request, result);
    }

    if (request.method === "getProvision") {
      const provisioningId = (request.payload as { provisioningId: string }).provisioningId;
      const result = this.provisions.get(provisioningId);
      return result === undefined
        ? failure(request, "RESOURCE_NOT_FOUND", false)
        : success(request, result);
    }

    if (request.method === "health") {
      return success(request, {
        healthy: true,
        protocolVersion: 1,
        journalReady: true,
        methods: [
          "health",
          "provisionWallet",
          "getProvision",
          "getBalance",
          "getPortfolio",
          "getTokenList",
          "estimateTransferFee",
          "viewContract",
          "startCaAuthorization",
          "sendCaChallenge",
          "submitCaProof",
          "getCaAuthorization",
          "prepareDispatch",
          "submitDispatch",
          "getDispatch"
        ]
      });
    }

    return failure(request, "METHOD_NOT_SUPPORTED", false);
  }
}

function success<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  result: unknown
): WorkerResponseFor<M> {
  return {
    version: 1,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function failure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "RESOURCE_NOT_FOUND" | "METHOD_NOT_SUPPORTED" | "PROVIDER_UNAVAILABLE",
  retriable: boolean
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
          : code === "PROVIDER_UNAVAILABLE"
            ? "Wallet provider is unavailable"
            : "Worker method is not supported",
      retriable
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
