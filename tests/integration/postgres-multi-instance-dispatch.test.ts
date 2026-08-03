import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  providerWorkerProtocolVersion,
  type PrepareDispatchRequest,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type SubmitDispatchRequest,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import type { RepositoryBundle, StorageBackendConfig } from "../../src/db/client.js";
import { migratePostgresDatabase } from "../../src/db/migrate.js";
import {
  createPostgresClient,
  createPostgresRepositoryBundle,
  type PostgresQueryClient
} from "../../src/db/postgres-client.js";

const gatewayToken = "postgres-multi-instance-token";
const livePostgresDsn = readLivePostgresDsn();
const describeLivePostgres = livePostgresDsn === undefined ? describe.skip : describe;

describeLivePostgres("live Postgres multi-instance dispatch", () => {
  let clients: [PostgresQueryClient, PostgresQueryClient];
  let bundles: [RepositoryBundle, RepositoryBundle];
  let apps: [Awaited<ReturnType<typeof buildApp>>, Awaited<ReturnType<typeof buildApp>>];
  let ownerNyxUserId: string;
  let worker: SharedDispatchWorker;

  beforeEach(async () => {
    ownerNyxUserId = `nyx_pg_dispatch_${randomUUID()}`;
    const postgresConfig = {
      connectionString: livePostgresDsn as string,
      sslMode: "prefer" as const,
      maxPoolSize: 4,
      statementTimeoutMs: 15_000
    };
    const storageConfig: StorageBackendConfig = {
      backend: "postgres",
      sqlite: { filename: ":memory:", busyTimeoutMs: 5_000, readonly: false },
      postgres: postgresConfig
    };
    clients = [createPostgresClient(postgresConfig), createPostgresClient(postgresConfig)];
    await migratePostgresDatabase(clients[0]);
    bundles = [
      createPostgresRepositoryBundle(clients[0], storageConfig),
      createPostgresRepositoryBundle(clients[1], storageConfig)
    ];
    worker = new SharedDispatchWorker();
    apps = [await openGateway(bundles[0], worker.rpc), await openGateway(bundles[1], worker.rpc)];
  });

  afterEach(async () => {
    if (apps !== undefined) {
      await Promise.all(apps.map(async (app) => await app.close()));
    }
    if (clients?.[0] !== undefined && ownerNyxUserId !== undefined) {
      await clients[0].transaction(async (client) => {
        await client.query("DELETE FROM audit_events WHERE nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM tx_dispatches WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM ca_auth_sessions WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM approval_events WHERE approver_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM tx_intents WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM wallet_provisions WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
        await client.query("DELETE FROM wallet_profiles WHERE owner_nyx_user_id = $1", [ownerNyxUserId]);
      });
    }
    if (bundles !== undefined) {
      await Promise.all(bundles.map(async (bundle) => await bundle.close()));
    }
  });

  it(
    "claims, signs, and submits one transaction across two Gateway instances",
    async () => {
      const headers = authHeaders(ownerNyxUserId);
      const walletResponse = await apps[0].inject({
        method: "POST",
        url: "/wallets",
        headers,
        payload: {
          walletType: "EOA",
          label: "Postgres dispatch wallet",
          idempotencyKey: `pg-wallet-${randomUUID()}`
        }
      });
      expect(walletResponse.statusCode).toBe(201);
      const prepareResponse = await apps[0].inject({
        method: "POST",
        url: "/transfers/prepare",
        headers,
        payload: {
          fromWalletId: walletResponse.json().walletId,
          to: "ELF_POSTGRESMULTIINSTANCEDESTINATION_AELF",
          symbol: "ELF",
          amount: "0.01",
          chainId: "AELF",
          idempotencyKey: `pg-prepare-${randomUUID()}`
        }
      });
      expect(prepareResponse.statusCode).toBe(200);
      const prepared = prepareResponse.json();
      const approvalResponse = await apps[0].inject({
        method: "POST",
        url: `/approvals/${prepared.approvalId}`,
        headers,
        payload: { decision: "APPROVE" }
      });
      expect(approvalResponse.statusCode).toBe(200);

      worker.pausePreparation();
      const sends = apps.map(async (app) =>
        await app.inject({
          method: "POST",
          url: "/transfers/send",
          headers,
          payload: { prepareId: prepared.prepareId }
        })
      );
      await worker.waitForPreparation();
      worker.resumePreparation();
      const responses = await Promise.all(sends);

      expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 202]);
      expect(responses.find((response) => response.statusCode === 202)?.json()).toMatchObject({
        prepareId: prepared.prepareId,
        status: "SEND_IN_PROGRESS"
      });
      expect(worker.prepareCount).toBe(1);
      expect(worker.submitCount).toBe(1);

      const terminal = await Promise.all(
        apps.map(async (app) =>
          await app.inject({
            method: "POST",
            url: "/transfers/send",
            headers,
            payload: { prepareId: prepared.prepareId }
          })
        )
      );
      expect(terminal.map((response) => response.statusCode)).toEqual([200, 200]);
      expect(new Set(terminal.map((response) => response.json().txId)).size).toBe(1);
      const persisted = await clients[0].query<{ count: string; tx_id: string; state: string }>(
        "SELECT COUNT(*)::text AS count, MIN(tx_id) AS tx_id, MIN(state) AS state FROM tx_dispatches WHERE owner_nyx_user_id = $1 AND prepare_id = $2",
        [ownerNyxUserId, prepared.prepareId]
      );
      expect(persisted.rows).toEqual([
        expect.objectContaining({ count: "1", tx_id: worker.txIdFor(prepared.prepareId), state: "SUBMITTED" })
      ]);
    },
    60_000
  );
});

function readLivePostgresDsn(): string | undefined {
  const value = process.env.GATEWAY_POSTGRES_TEST_DSN?.trim();
  if (value !== undefined && value !== "") {
    return value;
  }
  if (process.env.GATEWAY_REQUIRE_POSTGRES_TESTS === "true") {
    throw new Error(
      "GATEWAY_POSTGRES_TEST_DSN is required by test:postgres; the mandatory Postgres gate cannot skip"
    );
  }
  return undefined;
}

async function openGateway(repositoryBundle: RepositoryBundle, worker: ProviderWorkerRpc) {
  const app = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    identityConfig: {
      mode: "trusted_headers",
      adminSubjectIds: new Set()
    },
    repositoryBundle,
    portkeyEoaProvider: createEoaProvider(),
    providerWorkerClient: worker,
    transferNow: () => new Date("2030-01-01T00:00:00.000Z")
  });
  await app.ready();
  return app;
}

function createEoaProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "postgres_dispatch_wallet_ref",
        baseAddress: "POSTGRESDISPATCHBASE",
        aelfAddress: "ELF_POSTGRESDISPATCHBASE_AELF",
        tdvvAddress: "ELF_POSTGRESDISPATCHBASE_tDVV",
        storageRef: "postgres_dispatch_wallet_ref"
      };
    },
    async getBalance(input) {
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: "100000000000",
        decimals: 8
      };
    }
  };
}

function authHeaders(ownerNyxUserId: string) {
  return {
    authorization: `Bearer ${gatewayToken}`,
    "x-nyxid-user-id": ownerNyxUserId,
    "x-nyxid-agent-id": "agent_postgres_dispatch"
  };
}

class SharedDispatchWorker {
  readonly rpc: ProviderWorkerRpc;
  prepareCount = 0;
  submitCount = 0;
  private readonly records = new Map<string, PreparedDispatchResult>();
  private preparationStarted: (() => void) | undefined;
  private preparationStartedPromise = Promise.resolve();
  private preparationRelease: (() => void) | undefined;
  private preparationGate: Promise<void> | undefined;

  constructor() {
    this.rpc = {
      request: vi.fn(async (request: WorkerRequestFor<WorkerMethod>) =>
        await this.handle(request)) as ProviderWorkerRpc["request"]
    };
  }

  pausePreparation(): void {
    this.preparationStartedPromise = new Promise<void>((resolve) => {
      this.preparationStarted = resolve;
    });
    this.preparationGate = new Promise<void>((resolve) => {
      this.preparationRelease = resolve;
    });
  }

  async waitForPreparation(): Promise<void> {
    await this.preparationStartedPromise;
  }

  resumePreparation(): void {
    this.preparationRelease?.();
    this.preparationGate = undefined;
    this.preparationRelease = undefined;
  }

  txIdFor(prepareId: string): string {
    return digest(`postgres:tx:${prepareId}`);
  }

  private async handle<M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> {
    if (request.method === "prepareDispatch") {
      return this.success(request, await this.prepare(request.payload as PrepareDispatchRequest));
    }
    if (request.method === "getDispatch") {
      const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
      const record = this.records.get(dispatchRef);
      return record === undefined
        ? this.failure(request, "DISPATCH_NOT_FOUND")
        : this.success(request, record);
    }
    if (request.method === "submitDispatch") {
      return this.success(request, this.submit(request.payload as SubmitDispatchRequest));
    }
    return this.failure(request, "METHOD_NOT_SUPPORTED");
  }

  private async prepare(input: PrepareDispatchRequest): Promise<PreparedDispatchResult> {
    this.preparationStarted?.();
    await this.preparationGate;
    const existing = this.records.get(input.dispatchRef);
    if (existing !== undefined) {
      return existing;
    }
    this.prepareCount += 1;
    const prepared: PreparedDispatchResult = {
      dispatchRef: input.dispatchRef,
      prepareId: input.prepareId,
      payloadHash: input.payloadHash,
      txId: this.txIdFor(input.prepareId),
      signedDigest: digest(`postgres:signed:${input.prepareId}`),
      state: "SIGNED"
    };
    this.records.set(input.dispatchRef, prepared);
    return prepared;
  }

  private submit(input: SubmitDispatchRequest): PreparedDispatchResult {
    const record = this.records.get(input.dispatchRef);
    if (
      record === undefined ||
      record.prepareId !== input.prepareId ||
      record.payloadHash !== input.payloadHash ||
      record.txId !== input.txId ||
      record.signedDigest !== input.signedDigest
    ) {
      throw new Error("Postgres worker submit identity mismatch");
    }
    if (record.state !== "SUBMITTED") {
      this.submitCount += 1;
      this.records.set(input.dispatchRef, { ...record, state: "SUBMITTED" });
    }
    return { ...record, state: "SUBMITTED" };
  }

  private success<M extends WorkerMethod>(request: WorkerRequestFor<M>, result: unknown): WorkerResponseFor<M> {
    return {
      version: providerWorkerProtocolVersion,
      requestId: request.requestId,
      ok: true,
      result
    } as WorkerResponseFor<M>;
  }

  private failure<M extends WorkerMethod>(
    request: WorkerRequestFor<M>,
    code: "DISPATCH_NOT_FOUND" | "METHOD_NOT_SUPPORTED"
  ): WorkerResponseFor<M> {
    return {
      version: providerWorkerProtocolVersion,
      requestId: request.requestId,
      ok: false,
      error: {
        code,
        message: code === "DISPATCH_NOT_FOUND" ? "Dispatch was not found" : "Method is not supported",
        retriable: false
      }
    } as WorkerResponseFor<M>;
  }
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
