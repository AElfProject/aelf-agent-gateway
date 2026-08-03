import { afterEach, describe, expect, it, vi } from "vitest";
import type { TxPollerService } from "../../src/services/tx-poller-service.js";
import { startTxPollerWorker } from "../../src/workers/tx-poller.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("TxPollerWorker", () => {
  it("coalesces manual runs and injects a generated trace id while disabled", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runOnce = vi.fn(async () => {
      await gate;
      return summary("trace-generated");
    });
    const worker = startTxPollerWorker(
      { runOnce } as unknown as TxPollerService,
      { enabled: false, intervalMs: 1_000, batchSize: 7, maxAttemptsPerRun: 3 },
      { traceIdFactory: () => "trace-generated" }
    );

    const first = worker.runOnce();
    const duplicate = worker.runOnce("trace-ignored-while-running");
    expect(worker.enabled).toBe(false);
    expect(runOnce).toHaveBeenCalledOnce();
    expect(runOnce).toHaveBeenCalledWith({
      batchSize: 7,
      maxAttemptsPerRun: 3,
      traceId: "trace-generated"
    });

    release?.();
    await expect(first).resolves.toEqual(summary("trace-generated"));
    await expect(duplicate).resolves.toEqual(summary("trace-generated"));
    worker.stop();
  });

  it("runs the enabled timer without manufacturing an absent trace and stops cleanly", async () => {
    vi.useFakeTimers();
    const runOnce = vi.fn(async () => summary());
    const worker = startTxPollerWorker(
      { runOnce } as unknown as TxPollerService,
      { enabled: true, intervalMs: 1_000, batchSize: 5, maxAttemptsPerRun: 2 }
    );

    expect(worker.enabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(runOnce).toHaveBeenCalledWith({ batchSize: 5, maxAttemptsPerRun: 2 });
    await expect(worker.runOnce("trace-manual")).resolves.toEqual(summary());
    expect(runOnce).toHaveBeenLastCalledWith({
      batchSize: 5,
      maxAttemptsPerRun: 2,
      traceId: "trace-manual"
    });

    worker.stop();
    const callsAtStop = runOnce.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(runOnce).toHaveBeenCalledTimes(callsAtStop);
  });
});

function summary(traceId?: string) {
  return {
    ...(traceId === undefined ? {} : { traceId }),
    scanned: 0,
    updated: 0,
    confirmed: 0,
    failed: 0,
    stillPending: 0,
    retriableErrors: 0
  };
}
