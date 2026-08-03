export interface TxPollerConfig {
  enabled: boolean;
  intervalMs: number;
  batchSize: number;
  maxAttemptsPerRun: number;
}

export const defaultTxPollerConfig: TxPollerConfig = {
  enabled: false,
  intervalMs: 30_000,
  batchSize: 25,
  maxAttemptsPerRun: 25
};

export function loadTxPollerConfig(env: NodeJS.ProcessEnv = process.env): TxPollerConfig {
  return {
    enabled: parseBoolean(env.TX_POLLER_ENABLED, defaultTxPollerConfig.enabled, "TX_POLLER_ENABLED"),
    intervalMs: parseBoundedInteger(
      env.TX_POLLER_INTERVAL_MS,
      defaultTxPollerConfig.intervalMs,
      "TX_POLLER_INTERVAL_MS",
      1_000,
      3_600_000
    ),
    batchSize: parseBoundedInteger(
      env.TX_POLLER_BATCH_SIZE,
      defaultTxPollerConfig.batchSize,
      "TX_POLLER_BATCH_SIZE",
      1,
      100
    ),
    maxAttemptsPerRun: parseBoundedInteger(
      env.TX_POLLER_MAX_ATTEMPTS_PER_RUN,
      defaultTxPollerConfig.maxAttemptsPerRun,
      "TX_POLLER_MAX_ATTEMPTS_PER_RUN",
      1,
      100
    )
  };
}

function parseBoolean(value: string | undefined, defaultValue: boolean, fieldName: string): boolean {
  if (value === undefined || value.trim().length === 0) {
    return defaultValue;
  }

  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }

  throw new Error(`${fieldName} must be either true or false`);
}

function parseBoundedInteger(
  value: string | undefined,
  defaultValue: number,
  fieldName: string,
  minimum: number,
  maximum: number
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
