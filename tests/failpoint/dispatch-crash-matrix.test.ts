import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  EoaWorkerProvider,
  type EoaWorkerSdk,
  type PreparedSignedTransaction
} from "../../provider-worker/providers/eoa.js";
import {
  createProviderWorkerRpcRouter,
  sanitizeWorkerError
} from "../../provider-worker/rpc.js";
import type { FastifyInstance } from "fastify";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import {
  closeDatabaseClient,
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { TxDispatch } from "../../src/db/repositories/tx-dispatch-repository.js";
import { createProviderSnapshot } from "../../src/domain/domain-intent.js";
import type { DispatchFailpoint } from "../../src/services/dispatch-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { planDomainContractOperation } from "../../provider-worker/providers/domain-contract-planner.js";

const gatewayToken = "dispatch-crash-matrix-token";
const fixedNow = new Date("2030-01-01T00:00:00.000Z");
const domainExpiresAt = "2030-01-01T00:01:00.000Z";
const domainOwnerBase = "A".repeat(48);
const domainOwnerAddress = `ELF_${domainOwnerBase}_AELF`;
const domainCollectionContract = `ELF_${"C".repeat(48)}_AELF`;
const domainMultiTokenContract = `ELF_${"T".repeat(48)}_AELF`;
const domainMarketContract = `ELF_${"M".repeat(48)}_AELF`;
const tokenSymbolRegisterContract = `ELF_${"S".repeat(48)}_AELF`;
const tokenAdapterContract = `ELF_${"D".repeat(48)}_AELF`;
const tokenContractSetHash = "a".repeat(64);
const tokenQuoteId = "b".repeat(64);

const crashWindows = [
  { point: "after-claim", databaseState: "CLAIMED", journalState: undefined },
  { point: "after-worker-prepare", databaseState: "CLAIMED", journalState: "SIGNED" },
  { point: "after-signed-persistence", databaseState: "SIGNED", journalState: "SIGNED" },
  { point: "after-submit", databaseState: "SIGNED", journalState: "SUBMITTED" },
  { point: "before-final-db-update", databaseState: "SIGNED", journalState: "SUBMITTED" }
] as const satisfies readonly {
  point: DispatchFailpoint;
  databaseState: "CLAIMED" | "SIGNED";
  journalState: "SIGNED" | "SUBMITTED" | undefined;
}[];

describe("durable dispatch crash matrix", () => {
  it.each(crashWindows)(
    "recovers $point with one signature and one business submission",
    async ({ point, databaseState, journalState }) => {
      const tempDir = await mkdtemp(join(tmpdir(), "gateway-dispatch-crash-"));
      const dataDir = join(tempDir, "worker-journal");
      const databasePath = join(tempDir, "gateway.sqlite");
      const journalKey = randomBytes(32);
      const sdk = new CrashMatrixEoaSdk();
      const ownerNyxUserId = `nyx_crash_${point.replaceAll("-", "_")}`;
      let runtime: CrashRuntime | undefined;

      try {
        let armed = true;
        runtime = await openRuntime({
          databasePath,
          dataDir,
          journalKey,
          sdk,
          ownerNyxUserId,
          onFailpoint(current) {
            if (armed && current === point) {
              armed = false;
              throw new Error(`SIMULATED_CRASH:${point}`);
            }
          }
        });
        const prepared = await createApprovedTransfer(runtime.app, ownerNyxUserId, point);
        const crashed = await sendTransfer(runtime.app, ownerNyxUserId, prepared.prepareId);
        expect(crashed.statusCode).toBe(500);

        const beforeRestart = await readDispatch(runtime.db, ownerNyxUserId, prepared.prepareId);
        expect(beforeRestart).toMatchObject({ state: databaseState });
        const beforeWorker =
          journalState === undefined
            ? undefined
            : await runtime.worker.getDispatch(beforeRestart.workerDispatchRef);
        expect(beforeWorker?.state).toBe(journalState);

        await closeRuntime(runtime);
        runtime = await openRuntime({ databasePath, dataDir, journalKey, sdk, ownerNyxUserId });

        const retry = await sendTransfer(runtime.app, ownerNyxUserId, prepared.prepareId);
        expect(retry.statusCode).toBe(202);
        expect(retry.json()).toMatchObject({
          prepareId: prepared.prepareId,
          status: "SEND_IN_PROGRESS"
        });
        const reconciliation = await runtime.app.extensionSeams.dispatchReconcilerWorker?.runOnce();
        expect(reconciliation).toEqual([
          expect.objectContaining({ prepareId: prepared.prepareId, outcome: "COMPLETED" })
        ]);
        const terminal = await sendTransfer(runtime.app, ownerNyxUserId, prepared.prepareId);
        expect(terminal.statusCode).toBe(200);

        const persisted = await readDispatch(runtime.db, ownerNyxUserId, prepared.prepareId);
        const workerRecord = await runtime.worker.getDispatch(persisted.workerDispatchRef);
        expect(persisted).toMatchObject({
          state: "SUBMITTED",
          txId: workerRecord.txId,
          signedDigest: workerRecord.signedDigest
        });
        expect(workerRecord.state).toBe("SUBMITTED");
        if (beforeWorker !== undefined) {
          expect(workerRecord.txId).toBe(beforeWorker.txId);
          expect(workerRecord.signedDigest).toBe(beforeWorker.signedDigest);
        }
        expect(terminal.json()).toMatchObject({ txId: workerRecord.txId, status: "SENT" });
        expect(sdk.prepareCount).toBe(1);
        expect(sdk.submitCalls).toBe(1);
        expect(sdk.businessSubmissions).toEqual(new Set([workerRecord.txId]));
      } finally {
        await closeRuntime(runtime);
        journalKey.fill(0);
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    30_000
  );

  it.each(crashWindows)(
    "recovers domain dispatch $point without re-signing or re-submitting",
    async ({ point, databaseState, journalState }) => {
      const tempDir = await mkdtemp(join(tmpdir(), "gateway-domain-crash-"));
      const dataDir = join(tempDir, "worker-journal");
      const databasePath = join(tempDir, "gateway.sqlite");
      const journalKey = randomBytes(32);
      const sdk = new CrashMatrixEoaSdk();
      const ownerNyxUserId = `nyx_domain_crash_${point.replaceAll("-", "_")}`;
      let runtime: CrashRuntime | undefined;

      try {
        let armed = true;
        runtime = await openRuntime({
          databasePath,
          dataDir,
          journalKey,
          sdk,
          ownerNyxUserId,
          onFailpoint(current) {
            if (armed && current === point) {
              armed = false;
              throw new Error(`SIMULATED_DOMAIN_CRASH:${point}`);
            }
          }
        });
        const prepareId = await createApprovedDomainIntent(runtime.db, ownerNyxUserId, point);
        const crashed = await sendNftCollection(runtime.app, ownerNyxUserId, prepareId);
        expect(crashed.statusCode, crashed.body).toBe(500);

        const beforeRestart = await readDispatch(runtime.db, ownerNyxUserId, prepareId);
        expect(beforeRestart).toMatchObject({
          operation: "NFT_COLLECTION_CREATE_APPROVE",
          state: databaseState
        });
        const beforeWorker =
          journalState === undefined
            ? undefined
            : await runtime.worker.getDispatch(beforeRestart.workerDispatchRef);
        expect(beforeWorker?.state).toBe(journalState);

        await closeRuntime(runtime);
        runtime = await openRuntime({ databasePath, dataDir, journalKey, sdk, ownerNyxUserId });
        const retry = await sendNftCollection(runtime.app, ownerNyxUserId, prepareId);
        expect(retry.statusCode).toBe(202);
        await expect(runtime.app.extensionSeams.dispatchReconcilerWorker?.runOnce()).resolves.toEqual([
          expect.objectContaining({ prepareId, outcome: "COMPLETED" })
        ]);
        const terminal = await sendNftCollection(runtime.app, ownerNyxUserId, prepareId);
        expect(terminal.statusCode).toBe(200);

        const persisted = await readDispatch(runtime.db, ownerNyxUserId, prepareId);
        const workerRecord = await runtime.worker.getDispatch(persisted.workerDispatchRef);
        expect(persisted).toMatchObject({
          operation: "NFT_COLLECTION_CREATE_APPROVE",
          state: "SUBMITTED",
          txId: workerRecord.txId,
          signedDigest: workerRecord.signedDigest
        });
        expect(sdk.prepareCount).toBe(1);
        expect(sdk.submitCalls).toBe(1);
        expect(sdk.businessSubmissions).toEqual(new Set([workerRecord.txId]));
      } finally {
        await closeRuntime(runtime);
        journalKey.fill(0);
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    30_000
  );

  it.each(
    (["TOKEN_SEED_APPROVE", "TOKEN_CREATE"] as const).flatMap((kind) =>
      crashWindows.map((window) => ({ kind, ...window }))
    )
  )(
    "recovers $kind at $point with the same journaled Token transaction",
    async ({ kind, point, databaseState, journalState }) => {
      const tempDir = await mkdtemp(join(tmpdir(), "gateway-token-crash-"));
      const dataDir = join(tempDir, "worker-journal");
      const databasePath = join(tempDir, "gateway.sqlite");
      const journalKey = randomBytes(32);
      const sdk = new CrashMatrixEoaSdk();
      const ownerNyxUserId = `nyx_token_${kind.toLowerCase()}_${point.replaceAll("-", "_")}`;
      let runtime: TokenCrashRuntime | undefined;

      try {
        let armed = false;
        runtime = await openTokenCrashRuntime({
          databasePath,
          dataDir,
          journalKey,
          sdk,
          onFailpoint(current) {
            if (armed && current === point) {
              armed = false;
              throw new Error(`SIMULATED_TOKEN_CRASH:${kind}:${point}`);
            }
          }
        });
        const preparedToken = await createApprovedTokenIntent(
          runtime,
          ownerNyxUserId,
          kind,
          point
        );
        const prepareId = preparedToken.prepareId;
        armed = true;
        await expect(
          runtime.dispatcher.dispatch(ownerNyxUserId, prepareId, kind)
        ).rejects.toThrow(`SIMULATED_TOKEN_CRASH:${kind}:${point}`);

        const beforeRestart = await readBundleDispatch(
          runtime.bundle,
          ownerNyxUserId,
          prepareId
        );
        expect(beforeRestart).toMatchObject({ operation: kind, state: databaseState });
        const beforeWorker = journalState === undefined
          ? undefined
          : await runtime.worker.getDispatch(beforeRestart.workerDispatchRef);
        expect(beforeWorker?.state).toBe(journalState);

        await closeTokenCrashRuntime(runtime);
        runtime = await openTokenCrashRuntime({
          databasePath,
          dataDir,
          journalKey,
          sdk
        });
        await expect(
          runtime.dispatcher.dispatch(ownerNyxUserId, prepareId, kind)
        ).resolves.toMatchObject({ prepareId, status: "SEND_IN_PROGRESS" });
        const claimed = await readBundleDispatch(runtime.bundle, ownerNyxUserId, prepareId);
        await expect(runtime.dispatcher.reconcile(claimed)).resolves.toMatchObject({
          prepareId,
          status: "SENT"
        });
        await expect(
          runtime.dispatcher.dispatch(ownerNyxUserId, prepareId, kind)
        ).resolves.toMatchObject({ prepareId, status: "SENT" });

        const persisted = await readBundleDispatch(runtime.bundle, ownerNyxUserId, prepareId);
        const workerRecord = await runtime.worker.getDispatch(persisted.workerDispatchRef);
        expect(persisted).toMatchObject({
          operation: kind,
          state: "SUBMITTED",
          txId: workerRecord.txId,
          signedDigest: workerRecord.signedDigest
        });
        if (beforeWorker !== undefined) {
          expect(workerRecord.txId).toBe(beforeWorker.txId);
          expect(workerRecord.signedDigest).toBe(beforeWorker.signedDigest);
        }
        expect(sdk.prepareCount).toBe(2);
        expect(sdk.submitCalls).toBe(2);
        expect(sdk.prepareCountsById.get(preparedToken.prerequisitePrepareId)).toBe(1);
        expect(sdk.submitCountsById.get(preparedToken.prerequisitePrepareId)).toBe(1);
        expect(sdk.prepareCountsById.get(prepareId)).toBe(1);
        expect(sdk.submitCountsById.get(prepareId)).toBe(1);
        expect(sdk.businessSubmissions).toEqual(
          new Set([preparedToken.prerequisiteTxId, workerRecord.txId])
        );
        await expect(
          runtime.bundle.txIntentRepository.getByOwner(
            ownerNyxUserId,
            preparedToken.prerequisitePrepareId
          )
        ).resolves.toMatchObject({
          operation: "TOKEN_SEED_PURCHASE",
          workflowStage: "TARGET",
          status: "CONFIRMED",
          txId: preparedToken.prerequisiteTxId
        });
        await expect(
          runtime.bundle.txDispatchRepository.getByOwner(
            ownerNyxUserId,
            preparedToken.prerequisitePrepareId
          )
        ).resolves.toEqual(preparedToken.prerequisiteDispatch);
        await expect(
          runtime.worker.getDispatch(preparedToken.prerequisiteDispatch.workerDispatchRef)
        ).resolves.toEqual(preparedToken.prerequisiteJournal);
      } finally {
        await closeTokenCrashRuntime(runtime);
        journalKey.fill(0);
        await rm(tempDir, { recursive: true, force: true });
      }
    },
    30_000
  );

  it("marks an integrity mismatch UNKNOWN, removes it from automation, and degrades readiness", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "gateway-dispatch-unknown-"));
    const dataDir = join(tempDir, "worker-journal");
    const databasePath = join(tempDir, "gateway.sqlite");
    const journalKey = randomBytes(32);
    const sdk = new CrashMatrixEoaSdk();
    const ownerNyxUserId = `nyx_unknown_${randomUUID()}`;
    let runtime: CrashRuntime | undefined;

    try {
      let armed = true;
      runtime = await openRuntime({
        databasePath,
        dataDir,
        journalKey,
        sdk,
        ownerNyxUserId,
        onFailpoint(point) {
          if (armed && point === "after-signed-persistence") {
            armed = false;
            throw new Error("SIMULATED_CRASH:after-signed-persistence");
          }
        }
      });
      const prepared = await createApprovedTransfer(runtime.app, ownerNyxUserId, "unknown-readiness");
      expect((await sendTransfer(runtime.app, ownerNyxUserId, prepared.prepareId)).statusCode).toBe(500);
      await closeRuntime(runtime);

      runtime = await openRuntime({
        databasePath,
        dataDir,
        journalKey,
        sdk,
        ownerNyxUserId,
        corruptGetDispatch: true,
        reconcilerEnabled: true
      });
      const unknown = await readDispatch(runtime.db, ownerNyxUserId, prepared.prepareId);
      expect(unknown).toMatchObject({ state: "UNKNOWN", lastErrorCode: "DISPATCH_INTEGRITY_ERROR" });
      await expect(runtime.app.extensionSeams.dispatchReconcilerWorker?.runOnce()).resolves.toEqual([]);
      const send = await sendTransfer(runtime.app, ownerNyxUserId, prepared.prepareId);
      expect(send.statusCode).toBe(409);
      expect(send.json().error).toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR", retriable: false });

      const readiness = await runtime.app.inject({
        method: "GET",
        url: "/admin/operator-readiness",
        headers: authHeaders(ownerNyxUserId)
      });
      expect(readiness.statusCode).toBe(200);
      expect(readiness.json()).toMatchObject({
        status: "degraded",
        dispatch: {
          enabled: true,
          configured: true,
          reconcilerEnabled: true,
          unknownCount: 1,
          status: "degraded"
        }
      });
      expect(sdk.prepareCount).toBe(1);
      expect(sdk.submitCalls).toBe(0);
      expect(sdk.businessSubmissions.size).toBe(0);
    } finally {
      await closeRuntime(runtime);
      journalKey.fill(0);
      await rm(tempDir, { recursive: true, force: true });
    }
  }, 30_000);
});

interface OpenRuntimeOptions {
  databasePath: string;
  dataDir: string;
  journalKey: Uint8Array;
  sdk: CrashMatrixEoaSdk;
  ownerNyxUserId: string;
  onFailpoint?: (point: DispatchFailpoint) => void | Promise<void>;
  corruptGetDispatch?: boolean;
  reconcilerEnabled?: boolean;
}

interface CrashRuntime {
  app: FastifyInstance & {
    extensionSeams: {
      dispatchReconcilerWorker?: {
        runOnce(): Promise<unknown>;
      };
    };
  };
  db: SqliteDatabase;
  journal: EncryptedDispatchJournal;
  worker: EoaWorkerProvider;
}

interface TokenCrashRuntime {
  bundle: RepositoryBundle;
  journal: EncryptedDispatchJournal;
  worker: EoaWorkerProvider;
  dispatcher: DispatchService;
}

interface OpenTokenCrashRuntimeOptions {
  databasePath: string;
  dataDir: string;
  journalKey: Uint8Array;
  sdk: CrashMatrixEoaSdk;
  onFailpoint?: (point: DispatchFailpoint) => void | Promise<void>;
}

async function openTokenCrashRuntime(
  options: OpenTokenCrashRuntimeOptions
): Promise<TokenCrashRuntime> {
  const db = await bootstrapDatabase({ filename: options.databasePath, busyTimeoutMs: 1_000 });
  const bundle = createSqliteRepositoryBundle(db, { closeClient: true });
  const journal = await EncryptedDispatchJournal.open({
    dataDir: options.dataDir,
    key: options.journalKey
  });
  const worker = new EoaWorkerProvider({
    journal,
    sdk: options.sdk,
    now: () => fixedNow
  });
  const dispatcher = new DispatchService(
    {
      unitOfWork: bundle.unitOfWork,
      txIntentRepository: bundle.txIntentRepository,
      walletRepository: bundle.walletRepository,
      txDispatchRepository: bundle.txDispatchRepository,
      worker: createInProcessWorkerRpc(worker, false)
    },
    {
      now: () => fixedNow,
      retryAfterSeconds: 1,
      ...(options.onFailpoint === undefined ? {} : { onFailpoint: options.onFailpoint })
    }
  );
  return { bundle, journal, worker, dispatcher };
}

async function closeTokenCrashRuntime(runtime: TokenCrashRuntime | undefined): Promise<void> {
  if (runtime === undefined) {
    return;
  }
  await runtime.journal.close();
  await runtime.bundle.close();
}

async function openRuntime(options: OpenRuntimeOptions): Promise<CrashRuntime> {
  const db = await bootstrapDatabase({ filename: options.databasePath, busyTimeoutMs: 1_000 });
  const journal = await EncryptedDispatchJournal.open({
    dataDir: options.dataDir,
    key: options.journalKey
  });
  const worker = new EoaWorkerProvider({
    journal,
    sdk: options.sdk,
    now: () => fixedNow
  });
  const workerRpc = createInProcessWorkerRpc(worker, options.corruptGetDispatch ?? false);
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
      adminSubjectIds: new Set([options.ownerNyxUserId])
    },
    database: db,
    portkeyEoaProvider: createEoaProvider(),
    providerWorkerClient: workerRpc,
    domainProviderConfig: domainProviderConfigForCrashMatrix(),
    dispatchServiceOptions: {
      retryAfterSeconds: 1,
      ...(options.onFailpoint === undefined ? {} : { onFailpoint: options.onFailpoint })
    },
    dispatchReconcilerConfig: {
      enabled: options.reconcilerEnabled ?? false,
      intervalMs: 60_000,
      batchSize: 10
    },
    transferNow: () => fixedNow
  });
  await app.ready();
  return { app: app as CrashRuntime["app"], db, journal, worker };
}

function domainProviderConfigForCrashMatrix() {
  const config = loadDomainProviderConfig({});
  return {
    ...config,
    eforest: {
      ...config.eforest,
      enabled: true,
      apiBaseUrl: "http://provider.test/",
      cmsBaseUrl: "http://cms.test/",
      maxSupply: "1000",
      maxPaymentBySymbol: { ELF: "1000" },
      allowedSymbolPrefixes: ["SEED"],
      chains: {
        AELF: {
          writeEnabled: true,
          contracts: {
            collection: domainCollectionContract,
            multiToken: domainMultiTokenContract,
            market: domainMarketContract
          }
        },
        tDVV: { writeEnabled: false }
      }
    }
  };
}

async function closeRuntime(runtime: CrashRuntime | undefined): Promise<void> {
  if (runtime === undefined) {
    return;
  }
  await runtime.app.close();
  await runtime.journal.close();
  await closeDatabaseClient(runtime.db);
}

function createInProcessWorkerRpc(worker: EoaWorkerProvider, corruptGetDispatch: boolean): ProviderWorkerRpc {
  const router = createProviderWorkerRpcRouter(worker);
  return {
    request: (async <M extends WorkerMethod>(
      request: WorkerRequestFor<M>
    ): Promise<WorkerResponseFor<M>> => {
      try {
        let result = await router.handle(request as WorkerRequestFor<WorkerMethod>);
        if (corruptGetDispatch && request.method === "getDispatch") {
          result = {
            ...(result as PreparedDispatchResult),
            signedDigest: "0".repeat(64)
          };
        }
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: true,
          result
        } as WorkerResponseFor<M>;
      } catch (error) {
        return {
          version: providerWorkerProtocolVersion,
          requestId: request.requestId,
          ok: false,
          error: sanitizeWorkerError(error)
        } as WorkerResponseFor<M>;
      }
    }) as ProviderWorkerRpc["request"]
  };
}

function createEoaProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "crash_matrix_wallet_ref",
        baseAddress: "CRASHMATRIXBASE",
        aelfAddress: "ELF_CRASHMATRIXBASE_AELF",
        tdvvAddress: "ELF_CRASHMATRIXBASE_tDVV",
        storageRef: "crash_matrix_wallet_ref"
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

async function createApprovedTransfer(app: FastifyInstance, ownerNyxUserId: string, seed: string) {
  const headers = authHeaders(ownerNyxUserId);
  const wallet = await app.inject({
    method: "POST",
    url: "/wallets",
    headers,
    payload: {
      walletType: "EOA",
      label: "Crash matrix wallet",
      idempotencyKey: `crash-wallet-${seed}-${randomUUID()}`
    }
  });
  expect(wallet.statusCode).toBe(201);
  const prepared = await app.inject({
    method: "POST",
    url: "/transfers/prepare",
    headers,
    payload: {
      fromWalletId: wallet.json().walletId,
      to: "ELF_CRASHMATRIXDESTINATION_AELF",
      symbol: "ELF",
      amount: "0.01",
      chainId: "AELF",
      idempotencyKey: `crash-prepare-${seed}-${randomUUID()}`
    }
  });
  expect(prepared.statusCode).toBe(200);
  const body = prepared.json();
  const approved = await app.inject({
    method: "POST",
    url: `/approvals/${body.approvalId}`,
    headers,
    payload: { decision: "APPROVE" }
  });
  expect(approved.statusCode).toBe(200);
  return { prepareId: body.prepareId as string };
}

async function sendTransfer(app: FastifyInstance, ownerNyxUserId: string, prepareId: string) {
  return await app.inject({
    method: "POST",
    url: "/transfers/send",
    headers: authHeaders(ownerNyxUserId),
    payload: { prepareId }
  });
}

async function createApprovedDomainIntent(
  db: SqliteDatabase,
  ownerNyxUserId: string,
  seed: string
): Promise<string> {
  const bundle = createSqliteRepositoryBundle(db);
  const prepareId = `prep_domain_crash_${seed}`;
  const approvalId = `appr_domain_crash_${seed}`;
  const walletId = `wallet_domain_crash_${seed}`;
  await bundle.walletRepository.create({
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    baseAddress: domainOwnerBase,
    aelfAddress: domainOwnerAddress,
    tdvvAddress: `ELF_${domainOwnerBase}_tDVV`,
    storageRef: `domain_crash_wallet_ref_${seed}`,
    active: true,
    createdAt: fixedNow
  });
  const service = new DomainIntentService(bundle.unitOfWork, {
    now: () => fixedNow,
    createId: (prefix) => prefix === "prep" ? prepareId : approvalId
  });
  const prepared = await service.prepare({
    ownerNyxUserId,
    walletId,
    chainId: "AELF",
    fromAddress: domainOwnerAddress,
    toAddress: domainMultiTokenContract,
    kind: "NFT_COLLECTION_CREATE_APPROVE",
    idempotencyKey: `domain-crash-idempotency-${seed}`,
    workflowId: `domain-crash-workflow-${seed}`,
    workflowStage: "PREREQUISITE",
    payload: {
      symbol: "SEED-1",
      spender: domainCollectionContract,
      amount: "1",
      tokenContract: domainMultiTokenContract,
      issueChainId: "tDVV"
    },
    summary: {
      action: "APPROVE_NFT_COLLECTION_SEED",
      workflowId: `domain-crash-workflow-${seed}`,
      walletId,
      owner: domainOwnerAddress,
      executionChainId: "AELF",
      seedSymbol: "SEED-1",
      requiredAllowance: "1",
      spender: domainCollectionContract,
      tokenAdapterContract: domainCollectionContract,
      tokenContract: domainMultiTokenContract,
      issueChainId: "tDVV",
      targetRequestDigest: "d".repeat(64),
      deadline: domainExpiresAt
    },
    providerSnapshot: createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: {
        collection: domainCollectionContract,
        multiToken: domainMultiTokenContract,
        market: domainMarketContract
      },
      observedAt: fixedNow.toISOString(),
      expiresAt: domainExpiresAt,
      simulation: {
        method: "Approve",
        seedSymbol: "SEED-1",
        requiredAllowance: "1",
        tokenContract: domainMultiTokenContract,
        spender: domainCollectionContract,
        executionChainId: "AELF",
        issueChainId: "tDVV",
        targetRequestDigest: "d".repeat(64)
      }
    }),
    riskLevel: "HIGH",
    expiresAt: domainExpiresAt
  });
  await bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId,
    approvalId: prepared.approval.id,
    decision: "APPROVE",
    decidedAt: fixedNow
  });
  return prepareId;
}

async function createApprovedTokenIntent(
  runtime: TokenCrashRuntime,
  ownerNyxUserId: string,
  kind: "TOKEN_SEED_APPROVE" | "TOKEN_CREATE",
  seed: string
): Promise<{
  prepareId: string;
  prerequisitePrepareId: string;
  prerequisiteTxId: string;
  prerequisiteDispatch: TxDispatch;
  prerequisiteJournal: PreparedDispatchResult;
}> {
  const bundle = runtime.bundle;
  const suffix = `${kind.toLowerCase()}_${seed.replaceAll("-", "_")}`;
  const prepareId = `prep_${suffix}`;
  const approvalId = `appr_${suffix}`;
  const walletId = `wallet_${suffix}`;
  const workflowId = `workflow_${suffix}`;
  const prerequisitePrepareId = `prep_confirmed_purchase_${suffix}`;
  const prerequisiteApprovalId = `appr_confirmed_purchase_${suffix}`;
  await bundle.walletRepository.create({
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    baseAddress: domainOwnerBase,
    aelfAddress: domainOwnerAddress,
    tdvvAddress: `ELF_${domainOwnerBase}_tDVV`,
    storageRef: `token_crash_wallet_ref_${suffix}`,
    active: true,
    createdAt: fixedNow
  });
  const prerequisiteService = new DomainIntentService(bundle.unitOfWork, {
    now: () => fixedNow,
    createId: (prefix) => prefix === "prep" ? prerequisitePrepareId : prerequisiteApprovalId
  });
  const prerequisite = await prerequisiteService.prepare({
    ownerNyxUserId,
    walletId,
    chainId: "AELF",
    fromAddress: domainOwnerAddress,
    toAddress: tokenSymbolRegisterContract,
    kind: "TOKEN_SEED_PURCHASE",
    idempotencyKey: `token-crash-prerequisite-${suffix}`,
    workflowId,
    workflowStage: "TARGET",
    payload: {
      contract: tokenSymbolRegisterContract,
      method: "Buy",
      contractInput: { symbol: "AGENT", issueTo: domainOwnerAddress },
      symbol: "AGENT",
      priceSymbol: "ELF",
      paymentAmount: "2",
      paymentDecimals: 8,
      maxPayment: "2",
      issueTo: domainOwnerAddress,
      quoteId: tokenQuoteId,
      quotedAt: fixedNow.toISOString(),
      quoteExpiresAt: domainExpiresAt,
      contractSetHash: tokenContractSetHash,
      paymentApprovalPrepareId: null
    },
    summary: { action: "TOKEN_SEED_PURCHASE", workflowId },
    providerSnapshot: createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: {
        multiToken: domainMultiTokenContract,
        symbolRegister: tokenSymbolRegisterContract,
        tokenAdapter: tokenAdapterContract
      },
      observedAt: fixedNow.toISOString(),
      expiresAt: domainExpiresAt,
      quote: {
        quoteId: tokenQuoteId,
        contractSetHash: tokenContractSetHash,
        maxPayment: "2",
        symbol: "AGENT",
        tokenType: "FT",
        status: "AVAILABLE",
        priceSymbol: "ELF",
        priceAmount: "2",
        quotedAt: fixedNow.toISOString(),
        expiresAt: domainExpiresAt
      }
    }),
    riskLevel: "HIGH",
    expiresAt: domainExpiresAt
  });
  await bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId,
    approvalId: prerequisite.approval.id,
    decision: "APPROVE",
    decidedAt: fixedNow
  });
  await expect(
    runtime.dispatcher.dispatch(
      ownerNyxUserId,
      prerequisite.intent.id,
      "TOKEN_SEED_PURCHASE"
    )
  ).resolves.toMatchObject({ prepareId: prerequisite.intent.id, status: "SENT" });
  const prerequisiteDispatch = await readBundleDispatch(
    bundle,
    ownerNyxUserId,
    prerequisite.intent.id
  );
  const prerequisiteJournal = await runtime.worker.getDispatch(
    prerequisiteDispatch.workerDispatchRef
  );
  const prerequisiteTxId = prerequisiteDispatch.txId;
  if (prerequisiteTxId === null) {
    throw new Error("Dispatched Token purchase prerequisite must persist txId");
  }
  await bundle.txIntentRepository.updateStatus(ownerNyxUserId, prerequisite.intent.id, {
    status: "CONFIRMED",
    txId: prerequisiteTxId,
    updatedAt: fixedNow
  });
  await expect(
    bundle.txIntentRepository.getByOwner(ownerNyxUserId, prerequisite.intent.id)
  ).resolves.toMatchObject({
    ownerNyxUserId,
    walletId,
    operation: "TOKEN_SEED_PURCHASE",
    workflowId,
    workflowStage: "TARGET",
    status: "CONFIRMED",
    txId: prerequisiteTxId
  });
  const confirmedSeed = {
    chainId: "AELF",
    purchasePrepareId: prerequisite.intent.id,
    purchaseTxId: prerequisiteTxId,
    seedSymbol: "SEED-321",
    tokenSymbol: "AGENT"
  };
  const payload = kind === "TOKEN_SEED_APPROVE"
    ? {
        contract: domainMultiTokenContract,
        method: "Approve",
        contractInput: {
          symbol: "SEED-321",
          spender: tokenAdapterContract,
          amount: "1"
        },
        confirmedSeed,
        spender: tokenAdapterContract,
        maxSeedAmount: "1",
        contractSetHash: tokenContractSetHash
      }
    : {
        contract: tokenAdapterContract,
        method: "CreateToken",
        contractInput: {
          symbol: "AGENT",
          tokenName: "Agent Token",
          seedSymbol: "SEED-321",
          totalSupply: "1000000000000000000",
          decimals: 8,
          owner: domainOwnerAddress,
          issuer: `ELF_${"I".repeat(48)}_AELF`,
          isBurnable: true,
          issueChainId: 1_866_392,
          externalInfo: { value: { website: "https://example.invalid/token" } }
        },
        confirmedSeed,
        issueChain: "tDVV",
        contractSetHash: tokenContractSetHash
      };
  const service = new DomainIntentService(bundle.unitOfWork, {
    now: () => fixedNow,
    createId: (prefix) => prefix === "prep" ? prepareId : approvalId
  });
  const prepared = await service.prepare({
    ownerNyxUserId,
    walletId,
    chainId: "AELF",
    fromAddress: domainOwnerAddress,
    toAddress: kind === "TOKEN_SEED_APPROVE" ? domainMultiTokenContract : tokenAdapterContract,
    kind,
    idempotencyKey: `token-crash-idempotency-${suffix}`,
    workflowId,
    workflowStage: kind === "TOKEN_SEED_APPROVE" ? "PREREQUISITE" : "TARGET",
    payload,
    summary: { action: kind, workflowId },
    providerSnapshot: createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: {
        multiToken: domainMultiTokenContract,
        symbolRegister: tokenSymbolRegisterContract,
        tokenAdapter: tokenAdapterContract
      },
      observedAt: fixedNow.toISOString(),
      expiresAt: domainExpiresAt,
      simulation: { contractSetHash: tokenContractSetHash, succeeded: true }
    }),
    riskLevel: "HIGH",
    expiresAt: domainExpiresAt
  });
  await bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId,
    approvalId: prepared.approval.id,
    decision: "APPROVE",
    decidedAt: fixedNow
  });
  return {
    prepareId,
    prerequisitePrepareId,
    prerequisiteTxId,
    prerequisiteDispatch,
    prerequisiteJournal
  };
}

async function sendNftCollection(app: FastifyInstance, ownerNyxUserId: string, prepareId: string) {
  return await app.inject({
    method: "POST",
    url: "/nfts/collections/send",
    headers: authHeaders(ownerNyxUserId),
    payload: { prepareId }
  });
}

function authHeaders(ownerNyxUserId: string) {
  return {
    authorization: `Bearer ${gatewayToken}`,
    "x-nyxid-user-id": ownerNyxUserId,
    "x-nyxid-agent-id": "agent_dispatch_crash_matrix"
  };
}

async function readDispatch(db: SqliteDatabase, ownerNyxUserId: string, prepareId: string): Promise<TxDispatch> {
  const repository = createSqliteRepositoryBundle(db).txDispatchRepository;
  const dispatch = await repository.getByOwner(ownerNyxUserId, prepareId);
  if (dispatch === undefined) {
    throw new Error(`Expected durable dispatch ${prepareId}`);
  }
  return dispatch;
}

async function readBundleDispatch(
  bundle: RepositoryBundle,
  ownerNyxUserId: string,
  prepareId: string
): Promise<TxDispatch> {
  const dispatch = await bundle.txDispatchRepository.getByOwner(ownerNyxUserId, prepareId);
  if (dispatch === undefined) {
    throw new Error(`Expected durable Token dispatch ${prepareId}`);
  }
  return dispatch;
}

class CrashMatrixEoaSdk implements EoaWorkerSdk {
  prepareCount = 0;
  submitCalls = 0;
  readonly prepareCountsById = new Map<string, number>();
  readonly submitCountsById = new Map<string, number>();
  readonly businessSubmissions = new Set<string>();

  async createWallet() {
    return { address: "CRASHMATRIXBASE" };
  }

  async recoverWallet() {
    return undefined;
  }

  async getBalance() {
    return { rawAmount: "100000000000", decimals: 8 };
  }

  async getTokenList() {
    return { tokens: [] };
  }

  async getNfts() {
    return { nfts: [] };
  }

  async estimateTransferFee() {
    return { fee: { ELF: 1_000_000 } };
  }

  async viewContract() {
    return {};
  }

  async prepareSignedTransaction(input: WorkerRequestFor<"prepareDispatch">["payload"]): Promise<PreparedSignedTransaction> {
    if (input.operation.startsWith("TOKEN_")) {
      planDomainContractOperation(input);
    }
    this.prepareCount += 1;
    this.prepareCountsById.set(
      input.prepareId,
      (this.prepareCountsById.get(input.prepareId) ?? 0) + 1
    );
    return {
      txId: digest(`tx:${input.prepareId}`),
      signedTransaction: Buffer.from(`signed:${input.prepareId}:${input.payloadHash}`, "utf8")
    };
  }

  async submitSignedTransaction(input: { signedTransaction: Buffer; txId: string }) {
    this.submitCalls += 1;
    const signedText = input.signedTransaction.toString("utf8");
    const prepareId = signedText.split(":")[1];
    if (prepareId === undefined) {
      throw new Error("Crash matrix signed fixture must bind prepareId");
    }
    this.submitCountsById.set(
      prepareId,
      (this.submitCountsById.get(prepareId) ?? 0) + 1
    );
    const expectedDigest = digest(signedText.replace(/^signed:/u, "tx:").split(":").slice(0, 2).join(":"));
    if (input.txId !== expectedDigest) {
      throw new Error("Crash matrix SDK received mismatched signed bytes");
    }
    this.businessSubmissions.add(input.txId);
    return { duplicate: true as const };
  }
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
