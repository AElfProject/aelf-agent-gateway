import type { TxPollerConfig } from "../config/poller.js";
import type { TxPollerRunInput, TxPollerRunSummary, TxPollerService } from "../services/tx-poller-service.js";

export interface TxPollerWorker {
  enabled: boolean;
  runOnce(traceId?: string): Promise<TxPollerRunSummary>;
  stop(): void;
}

export interface TxPollerWorkerOptions {
  traceIdFactory?: () => string;
}

export function startTxPollerWorker(
  service: TxPollerService,
  config: TxPollerConfig,
  options: TxPollerWorkerOptions = {}
): TxPollerWorker {
  let inFlight: Promise<TxPollerRunSummary> | undefined;
  const runOnce = async (traceId = options.traceIdFactory?.()): Promise<TxPollerRunSummary> => {
    if (inFlight !== undefined) {
      return await inFlight;
    }

    const input: TxPollerRunInput = {
      batchSize: config.batchSize,
      maxAttemptsPerRun: config.maxAttemptsPerRun
    };
    if (traceId !== undefined) {
      input.traceId = traceId;
    }

    inFlight = service
      .runOnce(input)
      .finally(() => {
        inFlight = undefined;
      });

    return await inFlight;
  };

  if (!config.enabled) {
    return {
      enabled: false,
      runOnce,
      stop() {
        inFlight = undefined;
      }
    };
  }

  const timer = setInterval(() => {
    void runOnce();
  }, config.intervalMs);
  timer.unref();

  return {
    enabled: true,
    runOnce,
    stop() {
      clearInterval(timer);
      inFlight = undefined;
    }
  };
}
