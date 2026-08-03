import { describe, expect, it, vi } from "vitest";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import type { TxIntent, TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import { loadTxPollerConfig } from "../../src/config/poller.js";
import { TxPollerService } from "../../src/services/tx-poller-service.js";

describe("TxPollerService edge contract", () => {
  it("uses bounded defaults and rejects every invalid limit shape", async () => {
    const repository = repositoryFixture([]);
    const service = new TxPollerService(repository, {} as AelfNodeAdapter);

    await expect(service.runOnce()).resolves.toEqual({
      scanned: 0,
      updated: 0,
      confirmed: 0,
      failed: 0,
      stillPending: 0,
      retriableErrors: 0
    });
    expect(repository.listPollable).toHaveBeenCalledWith({
      statuses: ["SENT", "TX_PENDING"],
      limit: 25
    });

    for (const value of [0, 1.5, 101]) {
      await expect(service.runOnce({ batchSize: value })).rejects.toThrow(/batchSize/u);
      await expect(service.runOnce({ maxAttemptsPerRun: value })).rejects.toThrow(/maxAttemptsPerRun/u);
    }
  });

  it("parses explicit false and blank poller configuration without ambiguous coercion", () => {
    expect(loadTxPollerConfig({
      TX_POLLER_ENABLED: "false",
      TX_POLLER_INTERVAL_MS: " ",
      TX_POLLER_BATCH_SIZE: "",
      TX_POLLER_MAX_ATTEMPTS_PER_RUN: "10"
    })).toEqual({
      enabled: false,
      intervalMs: 30_000,
      batchSize: 25,
      maxAttemptsPerRun: 10
    });
    expect(() => loadTxPollerConfig({ TX_POLLER_ENABLED: "yes" })).toThrow(/true or false/u);
  });

  it("skips tx-less rows, redacts empty failure messages, and contains opaque adapter errors", async () => {
    const intents = [
      intent("intent_without_tx", null),
      intent("intent_failed_undefined", "a".repeat(64)),
      intent("intent_failed_blank", "b".repeat(64)),
      intent("intent_adapter_error", "c".repeat(64))
    ];
    const repository = repositoryFixture(intents);
    const adapter = {
      getTransactionResult: vi.fn(async ({ txId }: { txId: string }) => {
        if (txId === "a".repeat(64)) {
          return { txId, status: "FAILED" as const };
        }
        if (txId === "b".repeat(64)) {
          return { txId, status: "FAILED" as const, errorMessage: "   " };
        }
        throw new Error("opaque node adapter failure");
      })
    };
    const service = new TxPollerService(repository, adapter as unknown as AelfNodeAdapter, {
      now: () => new Date("2030-01-01T00:00:00.000Z")
    });

    await expect(service.runOnce({ traceId: "trace-edge", batchSize: 10, maxAttemptsPerRun: 4 })).resolves.toEqual({
      traceId: "trace-edge",
      scanned: 4,
      updated: 2,
      confirmed: 0,
      failed: 2,
      stillPending: 0,
      retriableErrors: 1
    });
    expect(adapter.getTransactionResult).toHaveBeenCalledTimes(3);
    expect(repository.updateStatus).toHaveBeenCalledTimes(2);
    expect(repository.updateStatus).toHaveBeenNthCalledWith(
      1,
      "nyx_poller_edge",
      "intent_failed_undefined",
      expect.objectContaining({ errorMessage: null })
    );
    expect(repository.updateStatus).toHaveBeenNthCalledWith(
      2,
      "nyx_poller_edge",
      "intent_failed_blank",
      expect.objectContaining({ errorMessage: null })
    );
  });
});

function repositoryFixture(intents: TxIntent[]): TxIntentRepository & {
  listPollable: ReturnType<typeof vi.fn>;
  updateStatus: ReturnType<typeof vi.fn>;
} {
  return {
    create: vi.fn(),
    findByIdempotencyKey: vi.fn(),
    getByOwner: vi.fn(),
    updateStatus: vi.fn(async () => undefined),
    updateStatusIfCurrent: vi.fn(),
    attachApproval: vi.fn(),
    sumRawAmount: vi.fn(),
    listPollable: vi.fn(async () => intents)
  } as unknown as TxIntentRepository & {
    listPollable: ReturnType<typeof vi.fn>;
    updateStatus: ReturnType<typeof vi.fn>;
  };
}

function intent(id: string, txId: string | null): TxIntent {
  return {
    id,
    ownerNyxUserId: "nyx_poller_edge",
    chainId: "AELF",
    status: "SENT",
    txId
  } as TxIntent;
}
