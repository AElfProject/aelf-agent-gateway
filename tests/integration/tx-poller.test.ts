import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AelfNodeAdapter, AelfTransactionResult } from "../../src/adapters/aelf-node-adapter.js";
import { AelfNodeProviderUnavailableError } from "../../src/adapters/aelf-node-adapter.js";
import { defaultTxPollerConfig, loadTxPollerConfig } from "../../src/config/poller.js";
import { closeDatabaseClient, createSqliteRepositoryBundle, type RepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { TxPollerService } from "../../src/services/tx-poller-service.js";
import { startTxPollerWorker } from "../../src/workers/tx-poller.js";

const payloadHash = "b".repeat(64);
const ownerNyxUserId = "nyx_poller_owner";
const walletId = "wallet_poller";
const confirmedTxId = "a".repeat(64);
const failedTxId = "b".repeat(64);
const pendingTxId = "c".repeat(64);
const unavailableTxId = "d".repeat(64);

describe("Transaction poller worker", () => {
  let db: SqliteDatabase;
  let repositories: RepositoryBundle;

  beforeEach(async () => {
    db = await bootstrapDatabase({ filename: ":memory:" });
    repositories = createSqliteRepositoryBundle(db);
    await seedWallet(repositories);
  });

  afterEach(async () => {
    await closeDatabaseClient(db);
  });

  it("keeps poller config disabled by default and bounded when enabled", () => {
    expect(defaultTxPollerConfig).toMatchObject({
      enabled: false,
      intervalMs: 30_000,
      batchSize: 25,
      maxAttemptsPerRun: 25
    });
    expect(loadTxPollerConfig({ TX_POLLER_ENABLED: "true", TX_POLLER_BATCH_SIZE: "2" })).toMatchObject({
      enabled: true,
      batchSize: 2
    });
    expect(() => loadTxPollerConfig({ TX_POLLER_BATCH_SIZE: "0" })).toThrow(
      "TX_POLLER_BATCH_SIZE must be an integer between 1 and 100"
    );
  });

  it("reconciles confirmed, failed, pending, and provider-unavailable tx results", async () => {
    await seedTxIntent(repositories, "tx_confirmed", confirmedTxId, "SENT");
    await seedTxIntent(repositories, "tx_failed", failedTxId, "SENT");
    await seedTxIntent(repositories, "tx_pending", pendingTxId, "SENT");
    await seedTxIntent(repositories, "tx_unavailable", unavailableTxId, "SENT");
    const adapter = createAdapter({
      [confirmedTxId]: { status: "CONFIRMED" },
      [failedTxId]: { status: "FAILED", errorMessage: "contract failed with provider-token-value" },
      [pendingTxId]: { status: "PENDING" },
      [unavailableTxId]: "unavailable"
    });
    const service = new TxPollerService(repositories.txIntentRepository, adapter, {
      now: () => new Date("2030-01-01T00:00:00.000Z")
    });

    const summary = await service.runOnce({
      traceId: "trace-poller-run",
      batchSize: 10,
      maxAttemptsPerRun: 10
    });

    expect(summary).toEqual({
      traceId: "trace-poller-run",
      scanned: 4,
      updated: 3,
      confirmed: 1,
      failed: 1,
      stillPending: 1,
      retriableErrors: 1
    });
    await expectTxStatus("tx_confirmed", "CONFIRMED");
    const failed = await expectTxStatus("tx_failed", "FAILED");
    expect(failed.errorCode).toBe("AELF_TX_FAILED");
    expect(failed.errorMessage).not.toContain("provider-token-value");
    await expectTxStatus("tx_pending", "TX_PENDING");
    await expectTxStatus("tx_unavailable", "SENT");
  });

  it("is idempotent across repeated cycles and ignores terminal or tx-less intents", async () => {
    await seedTxIntent(repositories, "tx_confirmed_once", confirmedTxId, "SENT");
    await seedTxIntent(repositories, "tx_pending_once", pendingTxId, "TX_PENDING");
    await seedTxIntent(repositories, "tx_terminal", failedTxId, "CONFIRMED");
    await seedTxIntent(repositories, "tx_without_id", null, "SENT");
    const adapter = createAdapter({
      [confirmedTxId]: { status: "CONFIRMED" },
      [pendingTxId]: { status: "PENDING" },
      [failedTxId]: { status: "FAILED" }
    });
    const service = new TxPollerService(repositories.txIntentRepository, adapter);

    const first = await service.runOnce({ batchSize: 10, maxAttemptsPerRun: 10 });
    const pendingAfterFirst = await repositories.txIntentRepository.getByOwner(ownerNyxUserId, "tx_pending_once");
    const second = await service.runOnce({ batchSize: 10, maxAttemptsPerRun: 10 });
    const pendingAfterSecond = await repositories.txIntentRepository.getByOwner(ownerNyxUserId, "tx_pending_once");

    expect(first).toMatchObject({
      scanned: 2,
      updated: 1,
      confirmed: 1,
      stillPending: 1
    });
    expect(second).toMatchObject({
      scanned: 1,
      updated: 0,
      stillPending: 1
    });
    expect(adapter.getTransactionResult).toHaveBeenCalledTimes(3);
    expect(pendingAfterSecond?.updatedAt).toBe(pendingAfterFirst?.updatedAt);
  });

  it("does not create intents, create approvals, sign, or broadcast", async () => {
    await seedTxIntent(repositories, "tx_no_write", confirmedTxId, "SENT");
    const adapter = createAdapter({
      [confirmedTxId]: { status: "CONFIRMED" }
    });
    const countsBefore = await tableCounts();
    const service = new TxPollerService(repositories.txIntentRepository, adapter);
    const worker = startTxPollerWorker(service, {
      enabled: false,
      intervalMs: 1_000,
      batchSize: 10,
      maxAttemptsPerRun: 10
    });

    expect(worker.enabled).toBe(false);
    await worker.runOnce("trace-disabled-worker-manual-run");
    worker.stop();

    const countsAfter = await tableCounts();
    expect(countsAfter.txIntents).toBe(countsBefore.txIntents);
    expect(countsAfter.approvals).toBe(countsBefore.approvals);
    expect(adapter.signAndBroadcastTransfer).not.toHaveBeenCalled();
    expect(adapter.broadcastTransaction).not.toHaveBeenCalled();
  });

  async function expectTxStatus(intentId: string, status: string) {
    const intent = await repositories.txIntentRepository.getByOwner(ownerNyxUserId, intentId);
    expect(intent?.status).toBe(status);
    return expectDefined(intent);
  }

  async function tableCounts(): Promise<{ txIntents: number; approvals: number }> {
    const txIntents = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM tx_intents");
    const approvals = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM approval_events");

    return {
      txIntents: txIntents?.count ?? 0,
      approvals: approvals?.count ?? 0
    };
  }
});

async function seedWallet(repositories: RepositoryBundle): Promise<void> {
  await repositories.walletRepository.create({
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    baseAddress: "POLLERBASEADDRESS",
    aelfAddress: "ELF_POLLERBASEADDRESS_AELF",
    tdvvAddress: "ELF_POLLERBASEADDRESS_tDVV",
    storageRef: "portkey-eoa://wallets/poller",
    active: true,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  });
}

async function seedTxIntent(
  repositories: RepositoryBundle,
  id: string,
  txId: string | null,
  status: "SENT" | "TX_PENDING" | "CONFIRMED"
): Promise<void> {
  await repositories.txIntentRepository.create({
    id,
    ownerNyxUserId,
    walletId,
    operation: "TRANSFER",
    chainId: "AELF",
    fromAddress: "ELF_POLLERBASEADDRESS_AELF",
    toAddress: "ELF_POLLERDESTINATION_AELF",
    symbol: "ELF",
    humanAmount: "1",
    rawAmount: "100000000",
    payloadHash,
    status,
    riskLevel: "LOW",
    expiresAt: "2030-01-01T00:05:00.000Z",
    txId,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  });
}

function createAdapter(
  results: Record<string, { status: AelfTransactionResult["status"]; errorMessage?: string } | "unavailable">
): AelfNodeAdapter & {
  getTransactionResult: ReturnType<typeof vi.fn>;
  signAndBroadcastTransfer: ReturnType<typeof vi.fn>;
  broadcastTransaction: ReturnType<typeof vi.fn>;
} {
  const getTransactionResult = vi.fn(async ({ chainId, txId }): Promise<AelfTransactionResult> => {
    const result = results[txId];

    if (result === "unavailable") {
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable");
    }

    if (result === undefined) {
      return {
        chainId,
        txId,
        status: "PENDING",
        rawDetails: {}
      };
    }

    const response: AelfTransactionResult = {
      chainId,
      txId,
      status: result.status,
      rawDetails: {}
    };
    if (result.errorMessage !== undefined) {
      response.errorMessage = result.errorMessage;
    }

    return response;
  });

  return {
    getTransactionResult,
    signAndBroadcastTransfer: vi.fn(),
    broadcastTransaction: vi.fn()
  };
}

function expectDefined<Value>(value: Value | undefined): Value {
  expect(value).toBeDefined();
  return value as Value;
}
