import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  EoaWorkerProvider,
  type EoaWorkerFailpoint,
  type EoaWorkerSdk,
  type PreparedSignedTransaction
} from "../../provider-worker/providers/eoa.js";
import { planDomainContractOperation } from "../../provider-worker/providers/domain-contract-planner.js";
import {
  createProviderWorkerRpcRouter,
  sanitizeWorkerError
} from "../../provider-worker/rpc.js";
import type {
  ProviderWorkerRpc,
  WorkerMethod,
  WorkerRequestFor,
  WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import { providerWorkerProtocolVersion } from "../../src/adapters/provider-worker-contract.js";
import type { EforestProviderConfig } from "../../src/config/domain-providers.js";
import {
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { TxDispatch } from "../../src/db/repositories/tx-dispatch-repository.js";
import {
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import type { TokenOperationKind } from "../../src/domain/token-operation.js";
import {
  DispatchService,
  type DispatchFailpoint,
  type DispatchPublicResult
} from "../../src/services/dispatch-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import {
  TokenLifecycleService,
  type TokenBudgetAuthorization,
  type TokenLifecycleChainReader
} from "../../src/services/token-lifecycle-service.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const require = createRequire(import.meta.url);
const AElf = require("aelf-sdk") as {
  utils: { base58: { encode(value: Uint8Array): string } };
};
const expiresAt = "2030-01-01T00:05:00.000Z";
const quoteId = "b".repeat(64);
const contractSetHash = "a".repeat(64);
const proxyAccountHash = "c".repeat(64);
const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;
const ownerAelf = address("A", "AELF");
const ownerTdvv = address("A", "tDVV");
const issueTo = address("B", "AELF");
const issuer = address("I", "AELF");
const recipient = AElf.utils.base58.encode(Buffer.alloc(32, 9));
const multiTokenAelf = address("C", "AELF");
const symbolRegister = address("D", "AELF");
const tokenAdapter = address("E", "AELF");
const proxyAelf = address("F", "AELF");
const multiTokenTdvv = address("G", "tDVV");
const proxyTdvv = address("H", "tDVV");

type TargetFamily = "purchase" | "seed-approve" | "create" | "issue";

const dispatchCrashWindows = [
  "after-claim",
  "after-worker-prepare",
  "after-signed-persistence",
  "after-submit",
  "before-final-db-update"
] as const satisfies readonly DispatchFailpoint[];

describe("Token lifecycle real WP04 exactly-once dispatch", () => {
  it.each(["purchase", "seed-approve", "create", "issue"] as const)(
    "signs and submits one %s effect across 100 concurrent sends and terminal replay",
    async (family) => {
      const paths = await tempRuntimePaths("token-exactly-once");
      const sdk = new CountingEoaSdk(true);
      let runtime: TokenRuntime | undefined;
      try {
        runtime = await openRuntime({ ...paths, sdk });
        const prepared = await createApprovedTarget(runtime, family, `concurrent-${family}`);

        const sends = Array.from({ length: 100 }, async () =>
          await sendTarget(runtime as TokenRuntime, prepared)
        );
        await Promise.race([
          sdk.preparationEntered,
          sends[0]?.then((result) => {
            throw new Error(`Token send completed before worker preparation: ${JSON.stringify(result)}`);
          })
        ]);
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
        sdk.releasePreparation();
        const results = await Promise.all(sends);

        expect(results).toHaveLength(100);
        expect(results).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ prepareId: prepared.prepareId, status: "SENT" }),
            expect.objectContaining({
              prepareId: prepared.prepareId,
              status: "SEND_IN_PROGRESS"
            })
          ])
        );
        await expect(sendTarget(runtime, prepared)).resolves.toMatchObject({
          prepareId: prepared.prepareId,
          status: "SENT"
        });
        expect(sdk.prepareCounts.get(prepared.prepareId)).toBe(1);
        expect(sdk.submitCounts.get(prepared.prepareId)).toBe(1);
        await expect(
          runtime.bundle.txDispatchRepository.getByOwner(
            prepared.ownerNyxUserId,
            prepared.prepareId
          )
        ).resolves.toMatchObject({ state: "SUBMITTED" });
      } finally {
        await closeRuntime(runtime);
        paths.journalKey.fill(0);
        await rm(paths.directory, { recursive: true, force: true });
      }
    },
    30_000
  );

  it.each(dispatchCrashWindows)(
    "recovers the WP04 %s crash boundary without a second signature or submission",
    async (point) => {
      const paths = await tempRuntimePaths("token-dispatch-crash");
      const sdk = new CountingEoaSdk();
      let runtime: TokenRuntime | undefined;
      let armed = false;
      try {
        runtime = await openRuntime({
          ...paths,
          sdk,
          dispatchFailpoint(current) {
            if (armed && current === point) {
              armed = false;
              throw new Error(`TOKEN_DISPATCH_CRASH:${point}`);
            }
          }
        });
        const prepared = await createApprovedTarget(runtime, "purchase", point);
        armed = true;
        await expect(sendTarget(runtime, prepared)).rejects.toThrow(
          `TOKEN_DISPATCH_CRASH:${point}`
        );

        await closeRuntime(runtime);
        runtime = await openRuntime({ ...paths, sdk });
        await expect(sendTarget(runtime, prepared)).resolves.toMatchObject({
          prepareId: prepared.prepareId,
          status: "SEND_IN_PROGRESS"
        });
        const claimed = await requireDispatch(runtime, prepared);
        await expect(runtime.dispatcher.reconcile(claimed)).resolves.toMatchObject({
          prepareId: prepared.prepareId,
          status: "SENT"
        });
        await expect(sendTarget(runtime, prepared)).resolves.toMatchObject({
          prepareId: prepared.prepareId,
          status: "SENT"
        });

        const persisted = await requireDispatch(runtime, prepared);
        expect(persisted.state).toBe("SUBMITTED");
        await expect(runtime.worker.getDispatch(persisted.workerDispatchRef)).resolves.toMatchObject({
          state: "SUBMITTED",
          txId: persisted.txId,
          signedDigest: persisted.signedDigest
        });
        expect(sdk.prepareCounts.get(prepared.prepareId)).toBe(1);
        expect(sdk.submitCounts.get(prepared.prepareId)).toBe(1);
      } finally {
        await closeRuntime(runtime);
        paths.journalKey.fill(0);
        await rm(paths.directory, { recursive: true, force: true });
      }
    },
    30_000
  );

  it("recovers after the worker journals signed bytes but crashes before its response", async () => {
    const paths = await tempRuntimePaths("token-worker-recoverable");
    const sdk = new CountingEoaSdk();
    let runtime: TokenRuntime | undefined;
    let armed = false;
    try {
      runtime = await openRuntime({
        ...paths,
        sdk,
        workerFailpoint(point) {
          if (armed && point === "after-journal-before-response") {
            armed = false;
            throw new Error("TOKEN_WORKER_CRASH:after-journal-before-response");
          }
        }
      });
      const prepared = await createApprovedTarget(runtime, "purchase", "worker-journaled");
      armed = true;
      await expect(sendTarget(runtime, prepared)).rejects.toMatchObject({
        code: "PROVIDER_WORKER_UNAVAILABLE"
      });

      await closeRuntime(runtime);
      runtime = await openRuntime({ ...paths, sdk });
      await expect(sendTarget(runtime, prepared)).resolves.toMatchObject({
        status: "SEND_IN_PROGRESS"
      });
      await expect(
        runtime.dispatcher.reconcile(await requireDispatch(runtime, prepared))
      ).resolves.toMatchObject({ status: "SENT" });
      expect(sdk.prepareCounts.get(prepared.prepareId)).toBe(1);
      expect(sdk.submitCounts.get(prepared.prepareId)).toBe(1);
    } finally {
      await closeRuntime(runtime);
      paths.journalKey.fill(0);
      await rm(paths.directory, { recursive: true, force: true });
    }
  }, 30_000);

  it.each([
    ["after-preparation-claim", 0],
    ["after-sign-before-journal", 1]
  ] as const)(
    "marks an unrecoverable worker %s crash UNKNOWN and blocks automatic retry",
    async (workerPoint, expectedSignatures) => {
      const paths = await tempRuntimePaths("token-worker-unknown");
      const sdk = new CountingEoaSdk();
      let runtime: TokenRuntime | undefined;
      let armed = false;
      try {
        runtime = await openRuntime({
          ...paths,
          sdk,
          workerFailpoint(point) {
            if (armed && point === workerPoint) {
              armed = false;
              throw new Error(`TOKEN_WORKER_CRASH:${workerPoint}`);
            }
          }
        });
        const prepared = await createApprovedTarget(runtime, "purchase", workerPoint);
        armed = true;
        await expect(sendTarget(runtime, prepared)).rejects.toMatchObject({
          code: "PROVIDER_WORKER_UNAVAILABLE"
        });

        await closeRuntime(runtime);
        runtime = await openRuntime({ ...paths, sdk });
        await expect(sendTarget(runtime, prepared)).resolves.toMatchObject({
          status: "SEND_IN_PROGRESS"
        });
        await expect(
          runtime.dispatcher.reconcile(await requireDispatch(runtime, prepared))
        ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR", retriable: false });
        await expect(requireDispatch(runtime, prepared)).resolves.toMatchObject({
          state: "UNKNOWN"
        });
        await expect(sendTarget(runtime, prepared)).rejects.toMatchObject({
          code: "TOKEN_SEND_UNKNOWN",
          retriable: false
        });
        expect(sdk.prepareCounts.get(prepared.prepareId) ?? 0).toBe(expectedSignatures);
        expect(sdk.submitCounts.get(prepared.prepareId) ?? 0).toBe(0);
      } finally {
        await closeRuntime(runtime);
        paths.journalKey.fill(0);
        await rm(paths.directory, { recursive: true, force: true });
      }
    },
    30_000
  );

  it("rejects MOBILE approval without creating a dispatch or falling back locally", async () => {
    const paths = await tempRuntimePaths("token-mobile-rejection");
    const sdk = new CountingEoaSdk();
    let runtime: TokenRuntime | undefined;
    try {
      runtime = await openRuntime({ ...paths, sdk });
      const prepared = await createApprovedTarget(runtime, "purchase", "mobile");
      await runtime.database.run(
        "UPDATE approval_events SET channel = 'MOBILE' WHERE id = ?",
        [prepared.approvalId]
      );

      await expect(sendTarget(runtime, prepared)).rejects.toMatchObject({
        code: "TOKEN_APPROVAL_REQUIRED",
        retriable: false
      });
      await expect(
        runtime.bundle.txDispatchRepository.getByOwner(
          prepared.ownerNyxUserId,
          prepared.prepareId
        )
      ).resolves.toBeUndefined();
      expect(sdk.prepareCount).toBe(0);
      expect(sdk.submitCount).toBe(0);
    } finally {
      await closeRuntime(runtime);
      paths.journalKey.fill(0);
      await rm(paths.directory, { recursive: true, force: true });
    }
  });

  it.each(["seed-approve", "create", "issue"] as const)(
    "blocks %s before the real WP04 claim when the production resolver is absent",
    async (family) => {
      const paths = await tempRuntimePaths("token-resolver-absent");
      const sdk = new CountingEoaSdk();
      let runtime: TokenRuntime | undefined;
      try {
        runtime = await openRuntime({ ...paths, sdk, chainReader: unusedChainReader });
        const prepared = await createApprovedTarget(runtime, family, `resolver-absent-${family}`);

        await expect(sendTarget(runtime, prepared)).rejects.toMatchObject({
          code: "TOKEN_EXTERNAL_PREREQUISITE_BLOCKED",
          retriable: true
        });
        await expect(
          runtime.bundle.txDispatchRepository.getByOwner(
            prepared.ownerNyxUserId,
            prepared.prepareId
          )
        ).resolves.toBeUndefined();
        expect(sdk.prepareCount).toBe(0);
        expect(sdk.submitCount).toBe(0);
      } finally {
        await closeRuntime(runtime);
        paths.journalKey.fill(0);
        await rm(paths.directory, { recursive: true, force: true });
      }
    }
  );

  it.each([
    ["seed-approve", "error"],
    ["seed-approve", "drift"],
    ["create", "error"],
    ["create", "drift"],
    ["issue", "error"],
    ["issue", "drift"]
  ] as const)(
    "keeps %s at zero claim/sign/submit when the fresh resolver returns %s",
    async (family, outcome) => {
      const paths = await tempRuntimePaths("token-resolver-fail-closed");
      const sdk = new CountingEoaSdk();
      const resolveConfirmedSeed = vi.fn(confirmedChainReader.resolveConfirmedSeed);
      const resolveConfirmedCreate = vi.fn(confirmedChainReader.resolveConfirmedCreate);
      if (family !== "issue") {
        resolveConfirmedSeed.mockImplementationOnce(async (input) => {
          if (outcome === "error") throw new Error("private provider detail");
          return {
            chainId: "AELF",
            purchasePrepareId: input.purchasePrepareId,
            purchaseTxId: input.purchaseTxId,
            seedSymbol: "SEED-999",
            tokenSymbol: input.tokenSymbol
          };
        });
      } else {
        resolveConfirmedCreate.mockImplementationOnce(async (input) => {
          if (outcome === "error") throw new Error("private provider detail");
          return {
            chainId: "tDVV",
            createPrepareId: input.createPrepareId,
            createTxId: input.createTxId,
            symbol: input.symbol,
            proxyIssuer: ownerTdvv,
            proxyAccountHash: "d".repeat(64),
            totalSupply: "1000000000000000000",
            issuedSupply: "100"
          };
        });
      }
      let runtime: TokenRuntime | undefined;
      try {
        runtime = await openRuntime({
          ...paths,
          sdk,
          chainReader: {
            ...confirmedChainReader,
            resolveConfirmedSeed,
            resolveConfirmedCreate
          }
        });
        const prepared = await createApprovedTarget(runtime, family, `${outcome}-${family}`);

        const sendResult = sendTarget(runtime, prepared);
        await expect(sendResult).rejects.toMatchObject({
          code: outcome === "error"
            ? "TOKEN_EXTERNAL_PREREQUISITE_BLOCKED"
            : "TOKEN_PREREQUISITE_INTEGRITY"
        });
        await expect(sendResult).rejects.not.toThrow("private provider detail");
        await expect(
          runtime.bundle.txDispatchRepository.getByOwner(
            prepared.ownerNyxUserId,
            prepared.prepareId
          )
        ).resolves.toBeUndefined();
        expect(sdk.prepareCount).toBe(0);
        expect(sdk.submitCount).toBe(0);

        if (family !== "issue") {
          expect(resolveConfirmedSeed).toHaveBeenCalledWith(expect.objectContaining({
            owner: ownerAelf,
            walletId: expect.stringContaining(`wallet_${family}`),
            workflowId: expect.stringContaining(`workflow_${family}`),
            tokenSymbol: "AGENT",
            purchaseContract: symbolRegister,
            seedTokenContract: multiTokenAelf,
            tokenAdapterContract: tokenAdapter
          }));
        } else {
          expect(resolveConfirmedCreate).toHaveBeenCalledWith(expect.objectContaining({
            ownerAelf,
            ownerTdvv,
            walletId: expect.stringContaining("wallet_issue"),
            workflowId: expect.stringContaining("workflow_issue"),
            symbol: "AGENT",
            createContract: tokenAdapter,
            tokenContract: multiTokenTdvv,
            proxyContract: proxyTdvv,
            createInput: expect.objectContaining({
              symbol: "AGENT",
              seedSymbol: "SEED-321",
              tokenName: "Agent Token"
            })
          }));
        }
      } finally {
        await closeRuntime(runtime);
        paths.journalKey.fill(0);
        await rm(paths.directory, { recursive: true, force: true });
      }
    }
  );
});

interface RuntimePaths {
  directory: string;
  databasePath: string;
  dataDir: string;
  journalKey: Buffer;
}

interface OpenRuntimeOptions extends RuntimePaths {
  sdk: CountingEoaSdk;
  chainReader?: TokenLifecycleChainReader;
  dispatchFailpoint?: (point: DispatchFailpoint) => void | Promise<void>;
  workerFailpoint?: (point: EoaWorkerFailpoint) => void | Promise<void>;
}

interface TokenRuntime {
  database: SqliteDatabase;
  bundle: RepositoryBundle;
  journal: EncryptedDispatchJournal;
  worker: EoaWorkerProvider;
  dispatcher: DispatchService;
  service: TokenLifecycleService;
}

interface PreparedTarget {
  family: TargetFamily;
  ownerNyxUserId: string;
  prepareId: string;
  approvalId: string;
  operation:
    | "TOKEN_SEED_PURCHASE"
    | "TOKEN_SEED_APPROVE"
    | "TOKEN_CREATE"
    | "TOKEN_ISSUE";
}

async function tempRuntimePaths(prefix: string): Promise<RuntimePaths> {
  const directory = await mkdtemp(join(tmpdir(), `${prefix}-`));
  return {
    directory,
    databasePath: join(directory, "gateway.sqlite"),
    dataDir: join(directory, "journal"),
    journalKey: randomBytes(32)
  };
}

async function openRuntime(options: OpenRuntimeOptions): Promise<TokenRuntime> {
  const database = await bootstrapDatabase({ filename: options.databasePath, busyTimeoutMs: 1_000 });
  const bundle = createSqliteRepositoryBundle(database, { closeClient: true });
  const journal = await EncryptedDispatchJournal.open({
    dataDir: options.dataDir,
    key: options.journalKey
  });
  const worker = new EoaWorkerProvider({
    journal,
    sdk: options.sdk,
    now: () => now,
    ...(options.workerFailpoint === undefined
      ? {}
      : { onFailpoint: options.workerFailpoint })
  });
  const dispatcher = new DispatchService(
    {
      unitOfWork: bundle.unitOfWork,
      txIntentRepository: bundle.txIntentRepository,
      approvalEventRepository: bundle.approvalEventRepository,
      walletRepository: bundle.walletRepository,
      txDispatchRepository: bundle.txDispatchRepository,
      worker: createWorkerRpc(worker)
    },
    {
      now: () => now,
      retryAfterSeconds: 1,
      ...(options.dispatchFailpoint === undefined
        ? {}
        : { onFailpoint: options.dispatchFailpoint })
    }
  );
  const service = new TokenLifecycleService(
    {
      config: tokenConfig(),
      walletRepository: bundle.walletRepository,
      txIntentRepository: bundle.txIntentRepository,
      txDispatchRepository: bundle.txDispatchRepository,
      approvalEventRepository: bundle.approvalEventRepository,
      domainIntentService: new DomainIntentService(bundle.unitOfWork, { now: () => now }),
      quoteReader: {
        async getTokenSeedQuote() {
          throw new Error("not used by send-only test");
        }
      },
      chainReader: options.chainReader ?? createReceiverBoundConfirmedChainReader(),
      budgetAuthorizer: {
        async getAuthorization(input) {
          return authorization(input.ownerNyxUserId, input.walletId, input.authorizationId);
        }
      },
      isGlobalWriteEnabled: () => true,
      sender: dispatcher,
      maxIssueAmount: "500000000000000000"
    },
    { now: () => now }
  );
  return { database, bundle, journal, worker, dispatcher, service };
}

async function closeRuntime(runtime: TokenRuntime | undefined): Promise<void> {
  if (runtime === undefined) return;
  await runtime.journal.close();
  await runtime.bundle.close();
}

async function createApprovedTarget(
  runtime: TokenRuntime,
  family: TargetFamily,
  suffix: string
): Promise<PreparedTarget> {
  const safeSuffix = suffix.replace(/[^a-z0-9]+/giu, "_").slice(0, 64);
  const ownerNyxUserId = `owner_${family}_${safeSuffix}`;
  const walletId = `wallet_${family}_${safeSuffix}`;
  const workflowId = `workflow_${family}_${safeSuffix}`;
  await runtime.bundle.walletRepository.create({
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    baseAddress: ownerAelf,
    aelfAddress: ownerAelf,
    tdvvAddress: ownerTdvv,
    storageRef: `worker_wallet_${family}_${safeSuffix}`,
    active: true,
    createdAt: now
  });

  let prerequisite: ConfirmedPrerequisite | undefined;
  if (family === "seed-approve" || family === "create") {
    prerequisite = await createConfirmedPrerequisite(
      runtime,
      ownerNyxUserId,
      walletId,
      workflowId,
      "TOKEN_SEED_PURCHASE",
      safeSuffix
    );
  }
  if (family === "issue") {
    prerequisite = await createConfirmedPrerequisite(
      runtime,
      ownerNyxUserId,
      walletId,
      workflowId,
      "TOKEN_CREATE",
      safeSuffix
    );
  }

  const operation = family === "purchase"
    ? "TOKEN_SEED_PURCHASE"
    : family === "seed-approve"
      ? "TOKEN_SEED_APPROVE"
      : family === "create"
        ? "TOKEN_CREATE"
        : "TOKEN_ISSUE";
  const prepareId = `prep_${family}_${safeSuffix}`;
  const approvalId = `appr_${family}_${safeSuffix}`;
  const service = new DomainIntentService(runtime.bundle.unitOfWork, {
    now: () => now,
    createId: (prefix) => prefix === "prep" ? prepareId : approvalId
  });
  const prepared = await service.prepare({
    ownerNyxUserId,
    walletId,
    chainId: operation === "TOKEN_ISSUE" ? "tDVV" : "AELF",
    fromAddress: operation === "TOKEN_ISSUE" ? ownerTdvv : ownerAelf,
    toAddress: operation === "TOKEN_SEED_PURCHASE"
      ? symbolRegister
      : operation === "TOKEN_SEED_APPROVE"
        ? multiTokenAelf
        : operation === "TOKEN_CREATE"
          ? tokenAdapter
          : proxyTdvv,
    kind: operation,
    idempotencyKey: `idempotency_${family}_${safeSuffix}`,
    workflowId,
    workflowStage: operation === "TOKEN_SEED_APPROVE" ? "PREREQUISITE" : "TARGET",
    payload: targetPayload(operation, prerequisite),
    summary: targetSummary(operation, ownerNyxUserId, walletId, workflowId),
    providerSnapshot: targetSnapshot(operation),
    riskLevel: "HIGH",
    expiresAt
  });
  await runtime.bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId,
    approvalId,
    decision: "APPROVE",
    decidedAt: now
  });
  return { family, ownerNyxUserId, prepareId, approvalId, operation };
}

interface ConfirmedPrerequisite {
  prepareId: string;
  txId: string;
}

async function createConfirmedPrerequisite(
  runtime: TokenRuntime,
  ownerNyxUserId: string,
  walletId: string,
  workflowId: string,
  operation: "TOKEN_SEED_PURCHASE" | "TOKEN_CREATE",
  suffix: string
): Promise<ConfirmedPrerequisite> {
  const prepareId = `prep_confirmed_${operation.toLowerCase()}_${suffix}`;
  const approvalId = `appr_confirmed_${operation.toLowerCase()}_${suffix}`;
  const txId = digest(`confirmed:${prepareId}`);
  const service = new DomainIntentService(runtime.bundle.unitOfWork, {
    now: () => now,
    createId: (prefix) => prefix === "prep" ? prepareId : approvalId
  });
  const prepared = await service.prepare({
    ownerNyxUserId,
    walletId,
    chainId: "AELF",
    fromAddress: ownerAelf,
    toAddress: operation === "TOKEN_SEED_PURCHASE" ? symbolRegister : tokenAdapter,
    kind: operation,
    idempotencyKey: `confirmed_${operation.toLowerCase()}_${suffix}`,
    workflowId,
    workflowStage: "TARGET",
    payload: operation === "TOKEN_SEED_PURCHASE"
      ? purchasePayload(null)
      : createPayload({ prepareId: "prep_seed_source", txId: digest("seed-source") }),
    summary: { action: operation, walletId, workflowId, symbol: "AGENT" },
    providerSnapshot: targetSnapshot(operation),
    riskLevel: "HIGH",
    expiresAt
  });
  await runtime.bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId,
    approvalId,
    decision: "APPROVE",
    decidedAt: now
  });
  await runtime.bundle.txDispatchRepository.create({
    prepareId,
    ownerNyxUserId,
    walletId,
    walletType: "EOA",
    operation,
    chainId: "AELF",
    payloadHash: prepared.intent.payloadHash,
    workerDispatchRef: `worker_confirmed_${digest(prepareId).slice(0, 32)}`,
    claimedAt: now.toISOString(),
    updatedAt: now.toISOString()
  });
  await runtime.bundle.txDispatchRepository.transition(ownerNyxUserId, prepareId, {
    expectedStates: ["CLAIMED"],
    state: "SIGNED",
    txId,
    signedDigest: digest(`signed:${prepareId}`),
    signedAt: now.toISOString(),
    updatedAt: now.toISOString()
  });
  await runtime.bundle.txDispatchRepository.transition(ownerNyxUserId, prepareId, {
    expectedStates: ["SIGNED"],
    state: "SUBMITTED",
    submittedAt: now.toISOString(),
    updatedAt: now.toISOString()
  });
  await runtime.bundle.txIntentRepository.updateStatus(ownerNyxUserId, prepareId, {
    status: "CONFIRMED",
    txId,
    updatedAt: now
  });
  return { prepareId, txId };
}

function targetPayload(
  operation: PreparedTarget["operation"],
  prerequisite: ConfirmedPrerequisite | undefined
): PublicJsonObject {
  if (operation === "TOKEN_SEED_PURCHASE") return purchasePayload(null);
  if (operation === "TOKEN_SEED_APPROVE") {
    if (prerequisite === undefined) throw new Error("SEED approval prerequisite is missing");
    return {
      contract: multiTokenAelf,
      method: "Approve",
      contractInput: {
        symbol: "SEED-321",
        spender: tokenAdapter,
        amount: "1"
      },
      confirmedSeed: {
        chainId: "AELF",
        purchasePrepareId: prerequisite.prepareId,
        purchaseTxId: prerequisite.txId,
        seedSymbol: "SEED-321",
        tokenSymbol: "AGENT"
      },
      spender: tokenAdapter,
      maxSeedAmount: "1",
      contractSetHash
    };
  }
  if (operation === "TOKEN_CREATE") {
    if (prerequisite === undefined) throw new Error("Create prerequisite is missing");
    return createPayload(prerequisite);
  }
  if (prerequisite === undefined) throw new Error("Issue prerequisite is missing");
  return {
    contract: proxyTdvv,
    method: "ForwardCall",
    contractInput: {
      proxyAccountHash,
      contractAddress: multiTokenTdvv,
      methodName: "Issue",
      issueInput: {
        symbol: "AGENT",
        amount: "500000000000000000",
        memo: "Initial bounded issue",
        to: recipient
      }
    },
    confirmedCreate: {
      chainId: "tDVV",
      createPrepareId: prerequisite.prepareId,
      createTxId: prerequisite.txId,
      symbol: "AGENT",
      proxyIssuer: ownerTdvv,
      proxyAccountHash,
      totalSupply: "1000000000000000000"
    },
    maxIssueAmount: "500000000000000000",
    contractSetHash
  };
}

function purchasePayload(paymentApprovalPrepareId: string | null): PublicJsonObject {
  return {
    contract: symbolRegister,
    method: "Buy",
    contractInput: { symbol: "AGENT", issueTo },
    symbol: "AGENT",
    priceSymbol: "ELF",
    paymentAmount: "2",
    paymentDecimals: 8,
    maxPayment: "2.5",
    issueTo,
    quoteId,
    quotedAt: now.toISOString(),
    quoteExpiresAt: expiresAt,
    contractSetHash,
    paymentApprovalPrepareId
  };
}

function createPayload(prerequisite: ConfirmedPrerequisite): PublicJsonObject {
  return {
    contract: tokenAdapter,
    method: "CreateToken",
    contractInput: {
      symbol: "AGENT",
      tokenName: "Agent Token",
      seedSymbol: "SEED-321",
      totalSupply: "1000000000000000000",
      decimals: 8,
      owner: ownerAelf,
      issuer,
      isBurnable: true,
      issueChainId: 1_866_392,
      externalInfo: { value: { website: "https://example.invalid/token" } }
    },
    confirmedSeed: {
      chainId: "AELF",
      purchasePrepareId: prerequisite.prepareId,
      purchaseTxId: prerequisite.txId,
      seedSymbol: "SEED-321",
      tokenSymbol: "AGENT"
    },
    issueChain: "tDVV",
    contractSetHash
  };
}

function targetSummary(
  operation: PreparedTarget["operation"],
  ownerNyxUserId: string,
  walletId: string,
  workflowId: string
): PublicJsonObject {
  if (operation === "TOKEN_SEED_PURCHASE") {
    const approved = authorization(ownerNyxUserId, walletId, "token-budget-authorization");
    return {
      action: operation,
      walletId,
      workflowId,
      symbol: "AGENT",
      issueTo,
      paymentAmount: approved.paymentAmount,
      quoteId,
      contractSetHash,
      budgetReference: approved.authorizationId,
      approvedTokenCap: approved.approvedCap,
      projectedExposure: approved.projectedExposure,
      expectedFee: approved.expectedFee,
      reserve: approved.reserve,
      expectedPrerequisiteCount: approved.expectedPrerequisiteCount,
      budgetExpiresAt: approved.expiresAt,
      prerequisitePrepareId: null,
      deadline: expiresAt
    };
  }
  return {
    action: operation,
    walletId,
    workflowId,
    symbol: "AGENT",
    ...(operation === "TOKEN_CREATE" ? { prerequisitePrepareId: null } : {}),
    deadline: expiresAt
  };
}

function targetSnapshot(operation: TokenOperationKind) {
  const common = {
    provider: "eforest" as const,
    packageVersion: "0.4.3",
    observedAt: now.toISOString(),
    expiresAt
  };
  if (operation === "TOKEN_SEED_PURCHASE") {
    return createProviderSnapshot({
      ...common,
      chainId: "AELF",
      contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter },
      quote: {
        quoteId,
        contractSetHash,
        maxPayment: "2.5",
        symbol: "AGENT",
        tokenType: "FT",
        status: "AVAILABLE",
        priceSymbol: "ELF",
        priceAmount: "2",
        quotedAt: now.toISOString(),
        expiresAt
      }
    });
  }
  if (operation === "TOKEN_SEED_APPROVE" || operation === "TOKEN_CREATE") {
    return createProviderSnapshot({
      ...common,
      chainId: "AELF",
      contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter },
      simulation: { contractSetHash, succeeded: true }
    });
  }
  return createProviderSnapshot({
    ...common,
    chainId: "tDVV",
    contracts: { multiToken: multiTokenTdvv, proxyAccount: proxyTdvv },
    simulation: { contractSetHash, succeeded: true }
  });
}

async function sendTarget(
  runtime: TokenRuntime,
  prepared: PreparedTarget
): Promise<DispatchPublicResult> {
  const identity = {
    userId: prepared.ownerNyxUserId,
    scopes: [],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: false
  };
  if (prepared.family === "purchase") {
    return await runtime.service.sendSeedPurchase(identity, { prepareId: prepared.prepareId });
  }
  if (prepared.family === "create") {
    return await runtime.service.sendTokenCreate(identity, { prepareId: prepared.prepareId });
  }
  if (prepared.family === "seed-approve") {
    return await runtime.service.sendTokenCreate(identity, { prepareId: prepared.prepareId });
  }
  return await runtime.service.sendTokenIssue(identity, { prepareId: prepared.prepareId });
}

async function requireDispatch(
  runtime: TokenRuntime,
  prepared: PreparedTarget
): Promise<TxDispatch> {
  const dispatch = await runtime.bundle.txDispatchRepository.getByOwner(
    prepared.ownerNyxUserId,
    prepared.prepareId
  );
  if (dispatch === undefined) throw new Error("Expected durable Token dispatch");
  return dispatch;
}

function createWorkerRpc(worker: EoaWorkerProvider): ProviderWorkerRpc {
  const router = createProviderWorkerRpcRouter(worker);
  return {
    request: (async <M extends WorkerMethod>(
      request: WorkerRequestFor<M>
    ): Promise<WorkerResponseFor<M>> => {
      try {
        const result = await router.handle(request as WorkerRequestFor<WorkerMethod>);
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

class CountingEoaSdk implements EoaWorkerSdk {
  prepareCount = 0;
  submitCount = 0;
  readonly prepareCounts = new Map<string, number>();
  readonly submitCounts = new Map<string, number>();
  readonly preparationEntered: Promise<void>;
  private markPreparationEntered!: () => void;
  private readonly preparationGate: Promise<void>;
  private openPreparationGate!: () => void;
  private readonly gated: boolean;

  constructor(gated = false) {
    this.gated = gated;
    this.preparationEntered = new Promise((resolve) => {
      this.markPreparationEntered = resolve;
    });
    this.preparationGate = new Promise((resolve) => {
      this.openPreparationGate = resolve;
    });
    if (!gated) this.openPreparationGate();
  }

  releasePreparation(): void {
    this.openPreparationGate();
  }

  async createWallet() {
    return { address: ownerAelf };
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

  async prepareSignedTransaction(
    input: WorkerRequestFor<"prepareDispatch">["payload"]
  ): Promise<PreparedSignedTransaction> {
    planDomainContractOperation(input);
    this.prepareCount += 1;
    this.prepareCounts.set(input.prepareId, (this.prepareCounts.get(input.prepareId) ?? 0) + 1);
    this.markPreparationEntered();
    if (this.gated) await this.preparationGate;
    return {
      txId: digest(`tx:${input.prepareId}`),
      signedTransaction: Buffer.from(`signed:${input.prepareId}:${input.payloadHash}`, "utf8")
    };
  }

  async submitSignedTransaction(input: { signedTransaction: Buffer; txId: string }) {
    this.submitCount += 1;
    const prepareId = input.signedTransaction.toString("utf8").split(":")[1];
    if (prepareId === undefined || input.txId !== digest(`tx:${prepareId}`)) {
      throw new Error("Submitted Token transaction does not match signed bytes");
    }
    this.submitCounts.set(prepareId, (this.submitCounts.get(prepareId) ?? 0) + 1);
    return { duplicate: true as const };
  }
}

const unusedChainReader: TokenLifecycleChainReader = {
  async getAllowance() {
    throw new Error("not used by send-only test");
  },
  async getBalance() {
    throw new Error("not used by send-only test");
  },
  async getTokenInfo() {
    throw new Error("not used by send-only test");
  }
};

const confirmedChainReader: TokenLifecycleChainReader = {
  ...unusedChainReader,
  async resolveConfirmedSeed(input) {
    return {
      chainId: "AELF",
      purchasePrepareId: input.purchasePrepareId,
      purchaseTxId: input.purchaseTxId,
      seedSymbol: "SEED-321",
      tokenSymbol: input.tokenSymbol
    };
  },
  async resolveConfirmedCreate(input) {
    return {
      chainId: "tDVV",
      createPrepareId: input.createPrepareId,
      createTxId: input.createTxId,
      symbol: input.symbol,
      proxyIssuer: ownerTdvv,
      proxyAccountHash,
      totalSupply: "1000000000000000000",
      issuedSupply: "100"
    };
  }
};

function createReceiverBoundConfirmedChainReader(): TokenLifecycleChainReader {
  let reader: TokenLifecycleChainReader;
  reader = {
    ...unusedChainReader,
    async resolveConfirmedSeed(input) {
      if (this !== reader) throw new Error("Production resolver receiver was not preserved");
      return confirmedChainReader.resolveConfirmedSeed!(input);
    },
    async resolveConfirmedCreate(input) {
      if (this !== reader) throw new Error("Production resolver receiver was not preserved");
      return confirmedChainReader.resolveConfirmedCreate!(input);
    }
  };
  return reader;
}

function authorization(
  ownerNyxUserId: string,
  walletId: string,
  authorizationId: string
): TokenBudgetAuthorization {
  return {
    authorizationId,
    ownerNyxUserId,
    walletId,
    status: "APPROVED",
    quoteId,
    contractSetHash,
    paymentAmount: "2",
    approvedCap: "3",
    projectedExposure: "2.3",
    expectedFee: "0.1",
    reserve: "0.2",
    expectedPrerequisiteCount: 1,
    expiresAt
  };
}

function tokenConfig(): EforestProviderConfig {
  return {
    enabled: true,
    apiBaseUrl: "https://forest.example/api/",
    quoteTtlMs: 60_000,
    timeoutMs: 5_000,
    circuitFailureThreshold: 3,
    circuitOpenMs: 30_000,
    maxMetadataBytes: 16_384,
    maxRoyaltyBps: 1_000,
    maxSupply: "1000000000000000000",
    maxPaymentBySymbol: {},
    allowedSymbolPrefixes: [],
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: false }
    },
    token: {
      quoteEnabled: true,
      tokenType: "FT",
      paymentSymbol: "ELF",
      quoteTtlMs: 60_000,
      providerPackageVersion: "0.4.3",
      chains: {
        AELF: {
          writeEnabled: true,
          contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter, proxy: proxyAelf }
        },
        tDVV: {
          writeEnabled: true,
          contracts: { multiToken: multiTokenTdvv, proxy: proxyTdvv }
        }
      },
      contractSet: {
        schemaVersion: 1,
        provider: "eforest",
        providerPackageVersion: "0.4.3",
        apiBaseUrl: "https://forest.example/api/",
        tokenType: "FT",
        paymentSymbol: "ELF",
        quoteTtlMs: 60_000,
        chains: {
          AELF: {
            rpcUrl: "https://aelf-node.example/rpc/",
            contracts: { multiToken: multiTokenAelf, symbolRegister, tokenAdapter, proxy: proxyAelf }
          },
          tDVV: {
            rpcUrl: "https://tdvv-node.example/rpc/",
            contracts: { multiToken: multiTokenTdvv, proxy: proxyTdvv }
          }
        }
      }
    }
  };
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
