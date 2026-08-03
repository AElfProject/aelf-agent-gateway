import type { TxDispatchRepository } from "../db/repositories/tx-dispatch-repository.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { DispatchService, type DispatchPublicResult } from "../services/dispatch-service.js";

export interface DispatchReconciliationOutcome {
  prepareId: string;
  outcome: "COMPLETED" | "IN_PROGRESS" | "RETRYABLE_ERROR" | "BLOCKED";
  result?: DispatchPublicResult;
  errorCode?: string;
}

export interface DispatchReconcilerConfig {
  enabled: boolean;
  intervalMs: number;
  batchSize: number;
}

export interface DispatchReconcilerWorker {
  enabled: boolean;
  runOnce(): Promise<DispatchReconciliationOutcome[]>;
  stop(): Promise<void>;
}

export interface DispatchReconcilerWorkerOptions {
  onError?(): void;
}

export const defaultDispatchReconcilerConfig: DispatchReconcilerConfig = {
  enabled: true,
  intervalMs: 5_000,
  batchSize: 25
};

export class DispatchReconciler {
  constructor(
    private readonly repository: TxDispatchRepository,
    private readonly dispatchService: DispatchService
  ) {}

  async reconcileOnce(limit = 25): Promise<DispatchReconciliationOutcome[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("Dispatch reconciliation limit must be an integer between 1 and 100");
    }
    const rows = await this.repository.listRecoverable({
      states: ["CLAIMED", "SIGNED"],
      limit
    });
    const outcomes: DispatchReconciliationOutcome[] = [];
    for (const row of rows) {
      try {
        const result = await this.dispatchService.reconcile(row);
        outcomes.push({
          prepareId: row.prepareId,
          outcome: result.status === "SEND_IN_PROGRESS" ? "IN_PROGRESS" : "COMPLETED",
          result
        });
      } catch (error) {
        if (error instanceof GatewayHttpError) {
          outcomes.push({
            prepareId: row.prepareId,
            outcome: error.retriable ? "RETRYABLE_ERROR" : "BLOCKED",
            errorCode: error.code
          });
          continue;
        }
        throw error;
      }
    }
    return outcomes;
  }
}

export function startDispatchReconcilerWorker(
  reconciler: DispatchReconciler,
  config: DispatchReconcilerConfig,
  options: DispatchReconcilerWorkerOptions = {}
): DispatchReconcilerWorker {
  assertWorkerConfig(config);
  let inFlight: Promise<DispatchReconciliationOutcome[]> | undefined;
  let stopped = false;
  const runOnce = async (): Promise<DispatchReconciliationOutcome[]> => {
    if (stopped) {
      return [];
    }
    if (inFlight !== undefined) {
      return await inFlight;
    }
    const current = reconciler.reconcileOnce(config.batchSize);
    inFlight = current;
    try {
      return await current;
    } finally {
      if (inFlight === current) {
        inFlight = undefined;
      }
    }
  };

  const timer = config.enabled
    ? setInterval(() => {
        void runOnce().catch(() => {
          options.onError?.();
        });
      }, config.intervalMs)
    : undefined;
  timer?.unref();

  return {
    enabled: config.enabled,
    runOnce,
    async stop() {
      stopped = true;
      if (timer !== undefined) {
        clearInterval(timer);
      }
      await inFlight;
    }
  };
}

export function loadDispatchReconcilerConfig(
  env: NodeJS.ProcessEnv = process.env,
  enabledByDefault = defaultDispatchReconcilerConfig.enabled
): DispatchReconcilerConfig {
  return {
    enabled: parseBoolean(env.DISPATCH_RECONCILER_ENABLED, enabledByDefault),
    intervalMs: parseBoundedInteger(
      env.DISPATCH_RECONCILER_INTERVAL_MS,
      defaultDispatchReconcilerConfig.intervalMs,
      1_000,
      3_600_000,
      "DISPATCH_RECONCILER_INTERVAL_MS"
    ),
    batchSize: parseBoundedInteger(
      env.DISPATCH_RECONCILER_BATCH_SIZE,
      defaultDispatchReconcilerConfig.batchSize,
      1,
      100,
      "DISPATCH_RECONCILER_BATCH_SIZE"
    )
  };
}

function assertWorkerConfig(config: DispatchReconcilerConfig): void {
  if (!Number.isInteger(config.intervalMs) || config.intervalMs < 1_000 || config.intervalMs > 3_600_000) {
    throw new Error("Dispatch reconciler intervalMs must be an integer between 1000 and 3600000");
  }
  if (!Number.isInteger(config.batchSize) || config.batchSize < 1 || config.batchSize > 100) {
    throw new Error("Dispatch reconciler batchSize must be an integer between 1 and 100");
  }
}

function parseBoolean(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim().length === 0) {
    return defaultValue;
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throw new Error("DISPATCH_RECONCILER_ENABLED must be either true or false");
}

function parseBoundedInteger(
  value: string | undefined,
  defaultValue: number,
  minimum: number,
  maximum: number,
  fieldName: string
): number {
  if (value === undefined || value.trim().length === 0) {
    return defaultValue;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${fieldName} must be an integer between ${minimum} and ${maximum}`);
  }
  return parsed;
}
