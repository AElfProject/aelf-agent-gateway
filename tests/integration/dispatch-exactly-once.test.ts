import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  providerWorkerProtocolVersion,
  type PrepareDispatchRequest,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type RecoveredDispatchResult,
  type SubmitDispatchRequest,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { closeDatabaseClient, createSqliteRepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { DispatchService, type DispatchFailpoint } from "../../src/services/dispatch-service.js";
import {
  DispatchReconciler,
  startDispatchReconcilerWorker
} from "../../src/workers/dispatch-reconciler.js";

const gatewayToken = "test-gateway-token";
const headers = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_dispatch_owner",
  "x-nyxid-agent-id": "agent_dispatch_test"
};
const baseAddress = "DISPATCHBASE123456";
const destination = "ELF_DISPATCHDEST123_AELF";

describe("HTTP integration boundary: durable exactly-once dispatch", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let worker: DurableDispatchWorkerFake;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-dispatch-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    worker = new DurableDispatchWorkerFake();
    app = await openApp(db, worker);
  });

  afterEach(async () => {
    await app?.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("returns one terminal result and one 202 for two concurrent sends without duplicate prepare or submit", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-two-way");
    worker.pausePrepare();

    const first = sendTransfer(app, prepared.prepareId);
    await worker.waitForPrepare();
    const concurrent = await sendTransfer(app, prepared.prepareId);
    worker.resumePrepare();
    const completed = await first;

    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      prepareId: prepared.prepareId,
      txId: worker.txIdFor(prepared.prepareId),
      status: "SENT",
      chainId: "AELF"
    });
    expect(concurrent.statusCode).toBe(202);
    expect(concurrent.json()).toEqual({
      prepareId: prepared.prepareId,
      chainId: "AELF",
      status: "SEND_IN_PROGRESS",
      retryAfterSeconds: 1
    });
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(1);
  });

  it("allows 100 concurrent sends while invoking worker prepare and submit once", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-hundred-way");
    worker.pausePrepare();

    const requests = Array.from({ length: 100 }, async () => await sendTransfer(app, prepared.prepareId));
    await worker.waitForPrepare();
    await Promise.resolve();
    worker.resumePrepare();
    const responses = await Promise.all(requests);

    expect(responses.filter((response) => response.statusCode === 200)).toHaveLength(1);
    expect(responses.filter((response) => response.statusCode === 202)).toHaveLength(99);
    expect(new Set(responses.map((response) => response.json().prepareId))).toEqual(new Set([prepared.prepareId]));
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(1);
  });

  it("uses atomic claim outcomes across two coordinators so only the winner contacts the worker", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-two-coordinator");
    const firstBundle = createSqliteRepositoryBundle(db);
    const secondBundle = createSqliteRepositoryBundle(db);
    const firstCoordinator = createCoordinator(firstBundle, worker);
    const secondCoordinator = createCoordinator(secondBundle, worker);
    worker.pausePrepare();

    const first = firstCoordinator.dispatch("nyx_dispatch_owner", prepared.prepareId, "TRANSFER");
    await worker.waitForPrepare();
    const second = await secondCoordinator.dispatch("nyx_dispatch_owner", prepared.prepareId, "TRANSFER");
    worker.resumePrepare();
    const completed = await first;

    expect(completed.status).toBe("SENT");
    expect(second).toEqual({
      prepareId: prepared.prepareId,
      chainId: "AELF",
      status: "SEND_IN_PROGRESS",
      retryAfterSeconds: 1
    });
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(1);
  });

  it.each<DispatchFailpoint>([
    "after-worker-prepare",
    "after-signed-persistence",
    "after-submit",
    "before-final-db-update"
  ])("recovers after crash failpoint %s without a second prepare or submit", async (failpoint) => {
    const prepared = await createApprovedTransfer(app, `dispatch-fail-${failpoint}`);
    await app.close();
    let armed = true;
    app = await openApp(db, worker, async (point) => {
      if (armed && point === failpoint) {
        armed = false;
        throw new Error(`simulated crash at ${point}`);
      }
    });

    const crashed = await sendTransfer(app, prepared.prepareId);
    expect(crashed.statusCode).toBe(500);

    await app.close();
    app = await openApp(db, worker);
    const retry = await sendTransfer(app, prepared.prepareId);
    expect(retry.statusCode).toBe(202);
    const bundle = createSqliteRepositoryBundle(db);
    const reconciler = new DispatchReconciler(bundle.txDispatchRepository, createCoordinator(bundle, worker));
    expect(await reconciler.reconcileOnce(10)).toEqual([
      expect.objectContaining({ prepareId: prepared.prepareId, outcome: "COMPLETED" })
    ]);
    const recovered = await sendTransfer(app, prepared.prepareId);
    const duplicate = await sendTransfer(app, prepared.prepareId);

    expect(recovered.statusCode).toBe(200);
    expect(duplicate.statusCode).toBe(200);
    expect(recovered.json()).toEqual(duplicate.json());
    expect(recovered.json().txId).toBe(worker.txIdFor(prepared.prepareId));
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(1);

    const persisted = await db.get<{
      state: string;
      txId: string;
      signedDigest: string;
      intentStatus: string;
      intentTxId: string;
    }>(
      `SELECT d.state,
              d.tx_id AS txId,
              d.signed_digest AS signedDigest,
              i.status AS intentStatus,
              i.tx_id AS intentTxId
         FROM tx_dispatches d
         JOIN tx_intents i ON i.id = d.prepare_id
        WHERE d.prepare_id = ?`,
      [prepared.prepareId]
    );
    expect(persisted).toEqual({
      state: "SUBMITTED",
      txId: worker.txIdFor(prepared.prepareId),
      signedDigest: worker.digestFor(prepared.prepareId),
      intentStatus: "SENT",
      intentTxId: worker.txIdFor(prepared.prepareId)
    });
  });

  it("keeps public retry in progress and lets the reconciler perform the first prepare after claim-only crash", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-missing-claimed-journal");
    await app.close();
    let armed = true;
    app = await openApp(db, worker, async (point) => {
      if (armed && point === "after-claim") {
        armed = false;
        throw new Error("simulated crash after durable claim");
      }
    });
    expect((await sendTransfer(app, prepared.prepareId)).statusCode).toBe(500);
    expect(worker.prepareCount).toBe(0);

    await app.close();
    app = await openApp(db, worker);
    const retry = await sendTransfer(app, prepared.prepareId);

    expect(retry.statusCode).toBe(202);
    expect(worker.prepareCount).toBe(0);
    expect(worker.submitCount).toBe(0);

    const bundle = createSqliteRepositoryBundle(db);
    const reconciler = new DispatchReconciler(bundle.txDispatchRepository, createCoordinator(bundle, worker));
    const outcomes = await reconciler.reconcileOnce(10);
    const recovered = await sendTransfer(app, prepared.prepareId);

    expect(outcomes).toEqual([
      expect.objectContaining({ prepareId: prepared.prepareId, outcome: "COMPLETED" })
    ]);
    expect(recovered.statusCode).toBe(200);
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(1);
    expect(await db.get<{ state: string }>("SELECT state FROM tx_dispatches WHERE prepare_id = ?", [prepared.prepareId]))
      .toEqual({ state: "SUBMITTED" });
  });

  it("runs bounded recovery from the live app startup lifecycle and stops it on app close", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-live-startup-recovery");
    await app.close();
    let armed = true;
    app = await openApp(db, worker, async (point) => {
      if (armed && point === "after-claim") {
        armed = false;
        throw new Error("simulated process crash after claim");
      }
    });
    expect((await sendTransfer(app, prepared.prepareId)).statusCode).toBe(500);

    await app.close();
    app = await openApp(db, worker, undefined, true);
    const recovered = await sendTransfer(app, prepared.prepareId);

    expect(app.extensionSeams.dispatchReconcilerWorker?.enabled).toBe(true);
    expect(recovered.statusCode).toBe(200);
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(1);
    await app.close();
    await expect(app.extensionSeams.dispatchReconcilerWorker?.stop()).resolves.toBeUndefined();
  });

  it("drains a blocked app-owned reconciliation before closing its repository and prevents later runs", async () => {
    const ownedWorker = new DurableDispatchWorkerFake();
    let crashAfterClaim = true;
    const ownedApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      portkeyEoaProvider: createEoaProvider(),
      providerWorkerClient: ownedWorker.rpc,
      dispatchServiceOptions: {
        retryAfterSeconds: 1,
        onFailpoint(point) {
          if (crashAfterClaim && point === "after-claim") {
            crashAfterClaim = false;
            throw new Error("simulated crash after app-owned durable claim");
          }
        }
      },
      dispatchReconcilerConfig: {
        enabled: true,
        intervalMs: 60_000,
        batchSize: 10
      },
      transferNow: () => new Date("2030-01-01T00:00:00.000Z")
    });
    await ownedApp.ready();

    try {
      const prepared = await createApprovedTransfer(ownedApp, "dispatch-app-owned-drain");
      expect((await sendTransfer(ownedApp, prepared.prepareId)).statusCode).toBe(500);
      ownedWorker.pauseGetDispatch();

      const lifecycle = ownedApp.extensionSeams.dispatchReconcilerWorker;
      const reconciliation = lifecycle?.runOnce();
      await ownedWorker.waitForGetDispatch();
      let closeSettled = false;
      const closing = ownedApp.close().finally(() => {
        closeSettled = true;
      });

      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closeSettled).toBe(false);
      ownedWorker.resumeGetDispatch();
      await expect(reconciliation).resolves.toEqual([
        expect.objectContaining({ prepareId: prepared.prepareId, outcome: "COMPLETED" })
      ]);
      await closing;

      const requestsAfterClose = ownedWorker.requestCount;
      await expect(lifecycle?.runOnce()).resolves.toEqual([]);
      expect(ownedWorker.requestCount).toBe(requestsAfterClose);
    } finally {
      ownedWorker.resumeGetDispatch();
      await ownedApp.close();
    }
  });

  it("prevents overlapping scheduled reconciliation and disposes its timer", async () => {
    vi.useFakeTimers();
    try {
      let release: ((value: []) => void) | undefined;
      const blocked = new Promise<[]>((resolve) => {
        release = resolve;
      });
      const reconcileOnce = vi.fn(async () => await blocked);
      const reconciler = { reconcileOnce } as unknown as DispatchReconciler;
      const lifecycle = startDispatchReconcilerWorker(reconciler, {
        enabled: true,
        intervalMs: 1_000,
        batchSize: 10
      });

      await vi.advanceTimersByTimeAsync(3_000);
      expect(reconcileOnce).toHaveBeenCalledTimes(1);
      release?.([]);
      await blocked;
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(reconcileOnce).toHaveBeenCalledTimes(2);

      await lifecycle.stop();
      release?.([]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(reconcileOnce).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails closed and marks UNKNOWN when worker tx metadata no longer matches the durable dispatch", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-integrity-mismatch");
    await app.close();
    let armed = true;
    app = await openApp(db, worker, async (point) => {
      if (armed && point === "after-signed-persistence") {
        armed = false;
        throw new Error("simulated crash after signed persistence");
      }
    });
    expect((await sendTransfer(app, prepared.prepareId)).statusCode).toBe(500);

    worker.corruptDigest(prepared.prepareId);
    await app.close();
    app = await openApp(db, worker);
    expect((await sendTransfer(app, prepared.prepareId)).statusCode).toBe(202);
    const bundle = createSqliteRepositoryBundle(db);
    const reconciler = new DispatchReconciler(bundle.txDispatchRepository, createCoordinator(bundle, worker));
    expect(await reconciler.reconcileOnce(10)).toEqual([
      expect.objectContaining({ prepareId: prepared.prepareId, outcome: "BLOCKED", errorCode: "DISPATCH_INTEGRITY_ERROR" })
    ]);
    const mismatched = await sendTransfer(app, prepared.prepareId);

    expect(mismatched.statusCode).toBe(409);
    expect(mismatched.json().error).toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR",
      retriable: false
    });
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(0);
    expect(await db.get<{ state: string }>("SELECT state FROM tx_dispatches WHERE prepare_id = ?", [prepared.prepareId]))
      .toEqual({ state: "UNKNOWN" });
  });

  it("marks a SIGNED dispatch UNKNOWN when reconciliation cannot find its authoritative worker journal", async () => {
    const prepared = await createApprovedTransfer(app, "dispatch-signed-journal-missing");
    await app.close();
    let armed = true;
    app = await openApp(db, worker, async (point) => {
      if (armed && point === "after-signed-persistence") {
        armed = false;
        throw new Error("simulated crash after signed persistence");
      }
    });
    expect((await sendTransfer(app, prepared.prepareId)).statusCode).toBe(500);
    expect(worker.prepareCount).toBe(1);
    worker.forget(prepared.prepareId);

    await app.close();
    app = await openApp(db, worker);
    expect((await sendTransfer(app, prepared.prepareId)).statusCode).toBe(202);
    const bundle = createSqliteRepositoryBundle(db);
    const reconciler = new DispatchReconciler(bundle.txDispatchRepository, createCoordinator(bundle, worker));

    expect(await reconciler.reconcileOnce(10)).toEqual([
      expect.objectContaining({ prepareId: prepared.prepareId, outcome: "BLOCKED", errorCode: "DISPATCH_INTEGRITY_ERROR" })
    ]);
    expect(worker.prepareCount).toBe(1);
    expect(worker.submitCount).toBe(0);
    expect(await db.get<{ state: string }>("SELECT state FROM tx_dispatches WHERE prepare_id = ?", [prepared.prepareId]))
      .toEqual({ state: "UNKNOWN" });
  });
});

async function openApp(
  db: SqliteDatabase,
  worker: DurableDispatchWorkerFake,
  onFailpoint?: (point: DispatchFailpoint) => void | Promise<void>,
  reconcilerEnabled = false
) {
  const nextApp = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    database: db,
    portkeyEoaProvider: createEoaProvider(),
    providerWorkerClient: worker.rpc,
    dispatchServiceOptions: {
      retryAfterSeconds: 1,
      ...(onFailpoint === undefined ? {} : { onFailpoint })
    },
    dispatchReconcilerConfig: {
      enabled: reconcilerEnabled,
      intervalMs: 60_000,
      batchSize: 10
    },
    transferNow: () => new Date("2030-01-01T00:00:00.000Z")
  });
  await nextApp.ready();
  return nextApp;
}

function createEoaProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "dispatch-wallet-ref",
        baseAddress,
        aelfAddress: `ELF_${baseAddress}_AELF`,
        tdvvAddress: `ELF_${baseAddress}_tDVV`,
        storageRef: "dispatch_wallet_ref"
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

function createCoordinator(
  bundle: ReturnType<typeof createSqliteRepositoryBundle>,
  worker: DurableDispatchWorkerFake
): DispatchService {
  return new DispatchService(
    {
      unitOfWork: bundle.unitOfWork,
      txIntentRepository: bundle.txIntentRepository,
      walletRepository: bundle.walletRepository,
      txDispatchRepository: bundle.txDispatchRepository,
      worker: worker.rpc
    },
    {
      retryAfterSeconds: 1,
      now: () => new Date("2030-01-01T00:00:00.000Z")
    }
  );
}

async function createApprovedTransfer(nextApp: Awaited<ReturnType<typeof buildApp>>, idempotencyKey: string) {
  const wallet = await nextApp.inject({
    method: "POST",
    url: "/wallets",
    headers,
    payload: {
      walletType: "EOA",
      label: "Dispatch wallet",
      idempotencyKey: `dispatch-wallet-${crypto.randomUUID()}`
    }
  });
  expect(wallet.statusCode).toBe(201);

  const prepared = await nextApp.inject({
    method: "POST",
    url: "/transfers/prepare",
    headers,
    payload: {
      fromWalletId: wallet.json().walletId,
      to: destination,
      symbol: "ELF",
      amount: "1",
      chainId: "AELF",
      idempotencyKey
    }
  });
  expect(prepared.statusCode).toBe(200);
  const body = prepared.json();
  const approval = await nextApp.inject({
    method: "POST",
    url: `/approvals/${body.approvalId}`,
    headers,
    payload: { decision: "APPROVE" }
  });
  expect(approval.statusCode).toBe(200);
  return { prepareId: body.prepareId as string };
}

async function sendTransfer(nextApp: Awaited<ReturnType<typeof buildApp>>, prepareId: string) {
  return await nextApp.inject({
    method: "POST",
    url: "/transfers/send",
    headers,
    payload: { prepareId }
  });
}

class DurableDispatchWorkerFake {
  readonly rpc: ProviderWorkerRpc;
  prepareCount = 0;
  submitCount = 0;
  requestCount = 0;
  private readonly records = new Map<string, RecoveredDispatchResult>();
  private prepareStarted: (() => void) | undefined;
  private prepareStartedPromise: Promise<void> = Promise.resolve();
  private prepareRelease: (() => void) | undefined;
  private prepareGate: Promise<void> | undefined;
  private getDispatchStarted: (() => void) | undefined;
  private getDispatchStartedPromise: Promise<void> = Promise.resolve();
  private getDispatchRelease: (() => void) | undefined;
  private getDispatchGate: Promise<void> | undefined;

  constructor() {
    this.rpc = {
      request: vi.fn(async (request: WorkerRequestFor<WorkerMethod>) =>
        await this.handle(request)) as ProviderWorkerRpc["request"]
    };
  }

  pausePrepare(): void {
    this.prepareStartedPromise = new Promise<void>((resolve) => {
      this.prepareStarted = resolve;
    });
    this.prepareGate = new Promise<void>((resolve) => {
      this.prepareRelease = resolve;
    });
  }

  async waitForPrepare(): Promise<void> {
    await this.prepareStartedPromise;
  }

  resumePrepare(): void {
    this.prepareRelease?.();
    this.prepareGate = undefined;
    this.prepareRelease = undefined;
  }

  pauseGetDispatch(): void {
    this.getDispatchStartedPromise = new Promise<void>((resolve) => {
      this.getDispatchStarted = resolve;
    });
    this.getDispatchGate = new Promise<void>((resolve) => {
      this.getDispatchRelease = resolve;
    });
  }

  async waitForGetDispatch(): Promise<void> {
    await this.getDispatchStartedPromise;
  }

  resumeGetDispatch(): void {
    this.getDispatchRelease?.();
    this.getDispatchGate = undefined;
    this.getDispatchRelease = undefined;
  }

  txIdFor(prepareId: string): string {
    return digest(`tx:${prepareId}`);
  }

  digestFor(prepareId: string): string {
    return digest(`signed:${prepareId}`);
  }

  corruptDigest(prepareId: string): void {
    const record = this.records.get(prepareId);
    if (record !== undefined) {
      this.records.set(prepareId, { ...record, signedDigest: digest(`corrupt:${prepareId}`) });
    }
  }

  forget(prepareId: string): void {
    this.records.delete(prepareId);
  }

  private async handle<M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> {
    this.requestCount += 1;
    if (request.method === "prepareDispatch") {
      return this.success(request, await this.prepare(request.payload as PrepareDispatchRequest));
    }
    if (request.method === "getDispatch") {
      this.getDispatchStarted?.();
      await this.getDispatchGate;
      const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
      const record = Array.from(this.records.values()).find((candidate) => candidate.dispatchRef === dispatchRef);
      if (record === undefined) {
        return this.failure(request, "DISPATCH_NOT_FOUND", false);
      }
      return this.success(request, record);
    }
    if (request.method === "submitDispatch") {
      return this.success(request, this.submit(request.payload as SubmitDispatchRequest));
    }

    return this.failure(request, "METHOD_NOT_SUPPORTED", false);
  }

  private async prepare(input: PrepareDispatchRequest): Promise<PreparedDispatchResult> {
    this.prepareStarted?.();
    await this.prepareGate;
    const existing = this.records.get(input.prepareId);
    if (existing !== undefined) {
      if (
        existing.dispatchRef !== input.dispatchRef ||
        existing.payloadHash !== input.payloadHash
      ) {
        throw new Error("fake worker dispatch integrity mismatch");
      }
      return existing;
    }

    this.prepareCount += 1;
    const prepared: RecoveredDispatchResult = {
      dispatchRef: input.dispatchRef,
      prepareId: input.prepareId,
      payloadHash: input.payloadHash,
      operation: input.operation,
      chainId: input.chainId,
      txId: this.txIdFor(input.prepareId),
      signedDigest: this.digestFor(input.prepareId),
      state: "SIGNED"
    };
    this.records.set(input.prepareId, prepared);
    return prepared;
  }

  private submit(input: SubmitDispatchRequest) {
    const record = this.records.get(input.prepareId);
    if (
      record === undefined ||
      record.dispatchRef !== input.dispatchRef ||
      record.payloadHash !== input.payloadHash ||
      record.txId !== input.txId ||
      record.signedDigest !== input.signedDigest
    ) {
      throw new Error("fake worker submit integrity mismatch");
    }
    if (record.state !== "SUBMITTED") {
      this.submitCount += 1;
      this.records.set(input.prepareId, { ...record, state: "SUBMITTED" });
    }
    return {
      dispatchRef: record.dispatchRef,
      txId: record.txId,
      signedDigest: record.signedDigest,
      state: "SUBMITTED" as const
    };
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
    code: "DISPATCH_NOT_FOUND" | "METHOD_NOT_SUPPORTED",
    retriable: boolean
  ): WorkerResponseFor<M> {
    return {
      version: providerWorkerProtocolVersion,
      requestId: request.requestId,
      ok: false,
      error: {
        code,
        message: code === "DISPATCH_NOT_FOUND" ? "Dispatch was not found" : "Worker method is not supported",
        retriable
      }
    } as WorkerResponseFor<M>;
  }
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
