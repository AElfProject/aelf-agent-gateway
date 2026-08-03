import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PrepareDispatchRequest,
  ProviderWorkerRpc,
  WorkerMethod,
  WorkerRequestFor,
  WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import { providerWorkerProtocolVersion } from "../../src/adapters/provider-worker-contract.js";
import { createSqliteRepositoryBundle, type RepositoryBundle } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createProviderSnapshot } from "../../src/domain/domain-intent.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  EoaWorkerProvider,
  type EoaWorkerSdk
} from "../../provider-worker/providers/eoa.js";
import { planDomainContractOperation } from "../../provider-worker/providers/domain-contract-planner.js";
import { createProviderWorkerRpcRouter } from "../../provider-worker/rpc.js";

const owner = "nyx-domain-dispatch-owner";
const walletId = "domain-wallet";
const prepareId = "prepare-domain-seed-approval";
const approvalId = "approval-domain-seed-approval";
const now = new Date("2029-12-31T23:00:00.000Z");
const expiresAt = "2030-01-01T00:00:00.000Z";

describe("domain dispatch exactly-once integration", () => {
  let tempDir: string;
  let bundle: RepositoryBundle;
  let journal: EncryptedDispatchJournal;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-domain-dispatch-"));
    const db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite") });
    bundle = createSqliteRepositoryBundle(db, { closeClient: true });
    journal = await EncryptedDispatchJournal.open({
      dataDir: join(tempDir, "journal"),
      key: Buffer.alloc(32, 7)
    });
  });

  afterEach(async () => {
    await journal.close();
    await bundle.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("coalesces 100 sends for one collection SEED approval into one digest, txId and submission", async () => {
    await bundle.walletRepository.create({
      id: walletId,
      ownerNyxUserId: owner,
      walletType: "EOA",
      baseAddress: "DOMAINWALLET",
      aelfAddress: "ELF_DOMAINWALLET_AELF",
      tdvvAddress: "ELF_DOMAINWALLET_tDVV",
      storageRef: "domain_wallet_ref",
      active: true,
      createdAt: now
    });
    const domainIntentService = new DomainIntentService(bundle.unitOfWork, {
      now: () => now,
      createId: (prefix) => prefix === "prep" ? prepareId : approvalId
    });
    const snapshot = createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: {
        collection: "collection-contract",
        multiToken: "multi-token-contract",
        market: "market-contract"
      },
      observedAt: now.toISOString(),
      expiresAt,
      simulation: {
        method: "Approve",
        seedSymbol: "SEED-1",
        requiredAllowance: "1",
        tokenContract: "multi-token-contract",
        spender: "collection-contract",
        executionChainId: "AELF",
        issueChainId: "tDVV"
      }
    });
    const prepared = await domainIntentService.prepare({
      ownerNyxUserId: owner,
      walletId,
      chainId: "AELF",
      fromAddress: "ELF_DOMAINWALLET_AELF",
      toAddress: "multi-token-contract",
      kind: "NFT_COLLECTION_CREATE_APPROVE",
      idempotencyKey: "domain-seed-approval-idempotency",
      workflowId: "collection-workflow",
      workflowStage: "PREREQUISITE",
      payload: {
        symbol: "SEED-1",
        spender: "collection-contract",
        amount: "1",
        tokenContract: "multi-token-contract",
        issueChainId: "tDVV"
      },
      summary: { action: "APPROVE_NFT_COLLECTION_SEED" },
      providerSnapshot: snapshot,
      riskLevel: "HIGH",
      expiresAt,
      createdAt: now
    });
    await bundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: owner,
      approvalId: prepared.approval.id,
      decision: "APPROVE",
      decidedAt: new Date("2029-12-31T23:01:00.000Z")
    });

    let releaseSign: (() => void) | undefined;
    let signStarted: (() => void) | undefined;
    const signGate = new Promise<void>((resolve) => { releaseSign = resolve; });
    const signStartedGate = new Promise<void>((resolve) => { signStarted = resolve; });
    const signedBytes = Buffer.from("domain-signed-transaction", "utf8");
    const txId = sha256(signedBytes);
    let signCount = 0;
    let submitCount = 0;
    const sdk = createSdk({
      async prepareSignedTransaction(request) {
        const planned = planDomainContractOperation(request);
        expect(planned).toEqual({
          contractAddress: "multi-token-contract",
          methodName: "Approve",
          params: { symbol: "SEED-1", spender: "collection-contract", amount: "1" }
        });
        signCount += 1;
        signStarted?.();
        await signGate;
        return { txId, signedTransaction: Buffer.from(signedBytes) };
      },
      async submitSignedTransaction(input) {
        submitCount += 1;
        expect(input.txId).toBe(txId);
        expect(input.signedTransaction).toEqual(signedBytes);
        return { txId };
      }
    });
    const worker = new EoaWorkerProvider({ journal, sdk, now: () => now });
    const router = createProviderWorkerRpcRouter(worker);
    const rpc = toRpc(router);
    const dispatcher = new DispatchService(
      {
        unitOfWork: bundle.unitOfWork,
        txIntentRepository: bundle.txIntentRepository,
        walletRepository: bundle.walletRepository,
        txDispatchRepository: bundle.txDispatchRepository,
        worker: rpc
      },
      { now: () => now, retryAfterSeconds: 1 }
    );

    const sends = Array.from({ length: 100 }, async () =>
      await dispatcher.dispatch(owner, prepareId, "NFT_COLLECTION_CREATE_APPROVE")
    );
    await signStartedGate;
    releaseSign?.();
    const results = await Promise.all(sends);

    expect(results.filter((result) => result.status === "SENT")).toHaveLength(1);
    expect(results.filter((result) => result.status === "SEND_IN_PROGRESS")).toHaveLength(99);
    expect(signCount).toBe(1);
    expect(submitCount).toBe(1);
    const persisted = await bundle.txDispatchRepository.getByOwner(owner, prepareId);
    expect(persisted).toMatchObject({
      operation: "NFT_COLLECTION_CREATE_APPROVE",
      state: "SUBMITTED",
      txId,
      signedDigest: sha256(signedBytes)
    });
    await expect(journal.getPublic(persisted?.workerDispatchRef ?? "missing")).resolves.toMatchObject({
      txId,
      signedDigest: sha256(signedBytes),
      state: "SUBMITTED"
    });
  });
});

function createSdk(overrides: Pick<EoaWorkerSdk, "prepareSignedTransaction" | "submitSignedTransaction">): EoaWorkerSdk {
  return {
    createWallet: vi.fn(async () => ({})),
    recoverWallet: vi.fn(async () => undefined),
    getBalance: vi.fn(async () => ({})),
    getTokenList: vi.fn(async () => ({})),
    getNfts: vi.fn(async () => ({})),
    estimateTransferFee: vi.fn(async () => ({})),
    viewContract: vi.fn(async () => ({})),
    ...overrides
  };
}

function toRpc(router: ReturnType<typeof createProviderWorkerRpcRouter>): ProviderWorkerRpc {
  return {
    request: (async <M extends WorkerMethod>(request: WorkerRequestFor<M>) => ({
      version: providerWorkerProtocolVersion,
      requestId: request.requestId,
      ok: true,
      result: await router.handle(request as WorkerRequestFor<WorkerMethod>)
    }) as WorkerResponseFor<M>) as ProviderWorkerRpc["request"]
  };
}

function sha256(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}
