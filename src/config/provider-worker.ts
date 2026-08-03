import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse as parsePath, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const providerWorkerModeValues = ["disabled", "managed", "external"] as const;
export type ProviderWorkerMode = (typeof providerWorkerModeValues)[number];
export type EnvironmentSecretSource = `env:${string}`;

export interface ProviderWorkerConfig {
  mode: ProviderWorkerMode;
  command: string;
  args: readonly string[];
  workingDirectory: string;
  socketPath: string;
  dataDir: string;
  journalKeySource: EnvironmentSecretSource;
  startupTimeoutMs: number;
  requestTimeoutMs: number;
}

type RuntimeEnvironment = "development" | "test" | "production";

const defaultWorkerSocketPath = join(tmpdir(), "aelf-wallet-gateway", "provider-worker.sock");
const defaultWorkerDataDir = join(tmpdir(), "aelf-wallet-gateway", "provider-worker");
const defaultJournalKeySource = "env:PORTKEY_WORKER_JOURNAL_KEY" as const;
const environmentSecretSourcePattern = /^env:[A-Z_][A-Z0-9_]*$/u;
const providerWorkerModeSet = new Set<string>(providerWorkerModeValues);

export function loadProviderWorkerConfig(
  input: Record<string, string | undefined> = process.env
): ProviderWorkerConfig {
  const nodeEnv = readRuntimeEnvironment(input.NODE_ENV);
  const mode = readWorkerMode(input.PORTKEY_WORKER_MODE);
  const errors: string[] = [];

  const command = readCommand(input.PORTKEY_WORKER_COMMAND, errors);
  const workerEntrypoint = resolveDefaultWorkerEntrypoint();
  const explicitSocketPath = readOptionalText(input.PORTKEY_WORKER_SOCKET_PATH);
  const explicitDataDir = readOptionalText(input.PORTKEY_WORKER_DATA_DIR);
  const explicitJournalKeySource = readOptionalText(input.PORTKEY_WORKER_JOURNAL_KEY_SOURCE);

  if (nodeEnv === "production" && mode !== "disabled") {
    if (explicitSocketPath === undefined) {
      errors.push(
        `PORTKEY_WORKER_SOCKET_PATH is required in production when PORTKEY_WORKER_MODE=${mode}`
      );
    }
    if (explicitDataDir === undefined) {
      errors.push(
        `PORTKEY_WORKER_DATA_DIR is required in production when PORTKEY_WORKER_MODE=${mode}`
      );
    }
    if (explicitJournalKeySource === undefined) {
      errors.push(
        `PORTKEY_WORKER_JOURNAL_KEY_SOURCE is required in production when PORTKEY_WORKER_MODE=${mode}`
      );
    }
  }

  const socketPath = explicitSocketPath ?? defaultWorkerSocketPath;
  const dataDir = explicitDataDir ?? defaultWorkerDataDir;
  const journalKeySource = explicitJournalKeySource ?? defaultJournalKeySource;

  validateAbsoluteLocalPath("PORTKEY_WORKER_SOCKET_PATH", socketPath, errors);
  validateAbsoluteLocalPath("PORTKEY_WORKER_DATA_DIR", dataDir, errors);
  validateEnvironmentSecretSource(journalKeySource, errors);

  const startupTimeoutMs = parseBoundedInteger(
    input.PORTKEY_WORKER_STARTUP_TIMEOUT_MS,
    10_000,
    "PORTKEY_WORKER_STARTUP_TIMEOUT_MS",
    100,
    120_000,
    errors
  );
  const requestTimeoutMs = parseBoundedInteger(
    input.PORTKEY_WORKER_REQUEST_TIMEOUT_MS,
    30_000,
    "PORTKEY_WORKER_REQUEST_TIMEOUT_MS",
    100,
    300_000,
    errors
  );

  if (errors.length > 0) {
    throw new Error(`Invalid provider worker configuration: ${errors.join("; ")}`);
  }

  return {
    mode,
    command,
    args: ["run", workerEntrypoint],
    workingDirectory: dirname(workerEntrypoint),
    socketPath,
    dataDir,
    journalKeySource: journalKeySource as EnvironmentSecretSource,
    startupTimeoutMs,
    requestTimeoutMs
  };
}

function resolveDefaultWorkerEntrypoint(): string {
  const modulePath = fileURLToPath(import.meta.url);
  const moduleDirectory = dirname(modulePath);
  const sourceEntrypoint = resolve(moduleDirectory, "../../provider-worker/index.ts");
  const sourceBuiltEntrypoint = resolve(moduleDirectory, "../../dist/provider-worker/index.js");
  const compiledEntrypoint = resolve(moduleDirectory, "../../provider-worker/index.js");
  const candidates = modulePath.endsWith(".ts")
    ? [sourceEntrypoint, sourceBuiltEntrypoint]
    : [compiledEntrypoint, sourceEntrypoint];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0] as string;
}

function readRuntimeEnvironment(value: string | undefined): RuntimeEnvironment {
  const normalized = value?.trim() ?? "development";
  if (normalized === "development" || normalized === "test" || normalized === "production") {
    return normalized;
  }

  throw new Error("Invalid provider worker configuration: NODE_ENV must be development, test, or production");
}

function readWorkerMode(value: string | undefined): ProviderWorkerMode {
  const normalized = value?.trim() ?? "disabled";
  if (providerWorkerModeSet.has(normalized)) {
    return normalized as ProviderWorkerMode;
  }

  throw new Error(
    "Invalid provider worker configuration: PORTKEY_WORKER_MODE must be disabled, managed, or external"
  );
}

function readCommand(value: string | undefined, errors: string[]): string {
  const command = value?.trim() ?? "bun";
  if (command.length === 0 || command.length > 1_024 || /[\u0000\r\n]/u.test(command)) {
    errors.push("PORTKEY_WORKER_COMMAND must be a non-empty executable name or path");
  }
  return command;
}

function readOptionalText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
}

function validateAbsoluteLocalPath(name: string, value: string, errors: string[]): void {
  if (value.includes("\0")) {
    errors.push(`${name} must not contain null bytes`);
    return;
  }
  if (!isAbsolute(value)) {
    errors.push(`${name} must be an absolute path`);
    return;
  }
  if (value === parsePath(value).root) {
    errors.push(`${name} must not point at the filesystem root`);
  }
}

function validateEnvironmentSecretSource(value: string, errors: string[]): void {
  if (!environmentSecretSourcePattern.test(value)) {
    errors.push("PORTKEY_WORKER_JOURNAL_KEY_SOURCE must use env:<ENV_VAR_NAME>");
  }
}

function parseBoundedInteger(
  value: string | undefined,
  defaultValue: number,
  name: string,
  minimum: number,
  maximum: number,
  errors: string[]
): number {
  if (value === undefined || value.trim().length === 0) {
    return defaultValue;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    errors.push(`${name} must be an integer between ${minimum} and ${maximum}`);
    return defaultValue;
  }

  return parsed;
}
