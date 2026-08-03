import { randomUUID } from "node:crypto";
import { spawn, type SpawnOptions } from "node:child_process";
import {
  providerWorkerProtocolVersion,
  workerDispatchOperationValues,
  type ProviderWorkerRpc,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../adapters/provider-worker-contract.js";
import type { ProviderWorkerConfig } from "../config/provider-worker.js";

export interface WorkerProcessHandle {
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill(signal: NodeJS.Signals): boolean;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  once(event: "error", listener: (error: Error) => void): this;
  off(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  off(event: "error", listener: (error: Error) => void): this;
}

export type WorkerProcessSpawner = (
  command: string,
  args: readonly string[],
  options: SpawnOptions
) => WorkerProcessHandle;

export interface ProviderWorkerSupervisorOptions {
  spawn?: WorkerProcessSpawner;
  retryIntervalMs?: number;
  shutdownTimeoutMs?: number;
  environment?: NodeJS.ProcessEnv;
}

export interface ProviderWorkerSupervisorSnapshot {
  mode: ProviderWorkerConfig["mode"];
  running: boolean;
  healthy: boolean;
}

const defaultRetryIntervalMs = 50;
const defaultShutdownTimeoutMs = 5_000;

export class ProviderWorkerSupervisor {
  private readonly spawnWorker: WorkerProcessSpawner;
  private readonly retryIntervalMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly environment: NodeJS.ProcessEnv;
  private child: WorkerProcessHandle | undefined;
  private childExitListener:
    | ((code: number | null, signal: NodeJS.Signals | null) => void)
    | undefined;
  private childErrorListener: ((error: Error) => void) | undefined;
  private childSpawnFailed = false;
  private healthy = false;
  private starting: Promise<ProviderWorkerSupervisorSnapshot> | undefined;
  private stopping: Promise<void> | undefined;

  constructor(
    private readonly config: ProviderWorkerConfig,
    private readonly client: ProviderWorkerRpc | undefined,
    options: ProviderWorkerSupervisorOptions = {}
  ) {
    this.spawnWorker = options.spawn ?? defaultSpawner;
    this.retryIntervalMs = options.retryIntervalMs ?? defaultRetryIntervalMs;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? defaultShutdownTimeoutMs;
    this.environment = options.environment ?? process.env;
    assertPositiveBounded(this.retryIntervalMs, "retry interval", 60_000);
    assertPositiveBounded(this.shutdownTimeoutMs, "shutdown timeout", 120_000);
  }

  async start(): Promise<ProviderWorkerSupervisorSnapshot> {
    if (this.starting !== undefined) {
      return await this.starting;
    }
    if (this.config.mode === "disabled") {
      return this.snapshot();
    }
    this.starting = this.startOnce();
    try {
      return await this.starting;
    } finally {
      this.starting = undefined;
    }
  }

  snapshot(): ProviderWorkerSupervisorSnapshot {
    return {
      mode: this.config.mode,
      running:
        this.config.mode === "managed" &&
        this.child !== undefined &&
        !this.childSpawnFailed &&
        !hasExited(this.child),
      healthy: this.healthy
    };
  }

  async stop(): Promise<void> {
    if (this.stopping !== undefined) {
      return await this.stopping;
    }
    this.stopping = this.stopOnce();
    try {
      await this.stopping;
    } finally {
      this.stopping = undefined;
    }
  }

  private async startOnce(): Promise<ProviderWorkerSupervisorSnapshot> {
    if (this.client === undefined) {
      return this.snapshot();
    }
    if (this.config.mode === "managed" && this.child === undefined) {
      try {
        this.childSpawnFailed = false;
        this.child = this.spawnWorker(this.config.command, this.config.args, {
          cwd: this.config.workingDirectory,
          env: buildWorkerEnvironment(this.environment, this.config),
          stdio: "ignore",
          shell: false
        });
        this.childExitListener = () => {
          this.healthy = false;
        };
        this.childErrorListener = () => {
          this.childSpawnFailed = true;
          this.healthy = false;
        };
        this.child.once("exit", this.childExitListener);
        this.child.once("error", this.childErrorListener);
      } catch {
        this.child = undefined;
        this.healthy = false;
        return this.snapshot();
      }
    }

    this.healthy = await this.waitForHealth();
    if (!this.healthy && this.config.mode === "managed") {
      await this.stopChild();
    }
    return this.snapshot();
  }

  private async waitForHealth(): Promise<boolean> {
    if (this.client === undefined) {
      return false;
    }
    const deadline = Date.now() + this.config.startupTimeoutMs;
    while (Date.now() <= deadline) {
      if (
        this.config.mode === "managed" &&
        (this.child === undefined || this.childSpawnFailed || hasExited(this.child))
      ) {
        return false;
      }
      const remainingBeforeRequest = deadline - Date.now();
      if (remainingBeforeRequest <= 0) {
        break;
      }
      try {
        const healthRequest: WorkerRequestFor<"health"> = {
          version: providerWorkerProtocolVersion,
          requestId: `health_${randomUUID()}`,
          traceId: `worker_start_${randomUUID()}`,
          method: "health",
          payload: {
            requiredDispatchOperations: [...workerDispatchOperationValues]
          }
        };
        const boundedClient = this.client as ProviderWorkerRpc & {
          requestWithin?(
            request: WorkerRequestFor<"health">,
            timeoutMs: number
          ): Promise<WorkerResponseFor<"health">>;
        };
        const response = await (boundedClient.requestWithin === undefined
          ? withWallClockDeadline(this.client.request(healthRequest), remainingBeforeRequest)
          : boundedClient.requestWithin(healthRequest, remainingBeforeRequest));
        const baseHealthy =
          response.ok &&
          response.result.healthy === true &&
          response.result.protocolVersion === providerWorkerProtocolVersion &&
          response.result.journalReady === true;
        if (baseHealthy) {
          return hasCompatibleDispatchCapabilities(
            response.result.dispatchOperations,
            boundedClient.requestWithin !== undefined
          );
        }
      } catch {
        // Unavailable is an expected bounded startup state.
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        break;
      }
      await delay(Math.min(this.retryIntervalMs, remaining));
    }
    return false;
  }

  private async stopOnce(): Promise<void> {
    this.healthy = false;
    await this.stopChild();
  }

  private async stopChild(): Promise<void> {
    const child = this.child;
    if (child === undefined) {
      return;
    }
    if (this.childSpawnFailed) {
      this.clearConfirmedChild(child);
      return;
    }
    let exitConfirmed = hasExited(child);
    if (!exitConfirmed) {
      if (!child.kill("SIGTERM") && !hasExited(child)) {
        throw new Error("Provider worker did not accept SIGTERM");
      }
      exitConfirmed = await waitForExit(child, this.shutdownTimeoutMs);
      if (!exitConfirmed && !hasExited(child)) {
        if (!child.kill("SIGKILL") && !hasExited(child)) {
          throw new Error("Provider worker did not accept SIGKILL");
        }
        exitConfirmed = await waitForExit(child, this.shutdownTimeoutMs);
        if (!exitConfirmed && !hasExited(child)) {
          throw new Error("Provider worker did not exit after SIGKILL");
        }
      }
    }
    if (!exitConfirmed && !hasExited(child)) {
      throw new Error("Provider worker exit was not confirmed");
    }
    this.clearConfirmedChild(child);
  }

  private clearConfirmedChild(child: WorkerProcessHandle): void {
    if (this.childExitListener !== undefined) {
      child.off("exit", this.childExitListener);
      this.childExitListener = undefined;
    }
    if (this.childErrorListener !== undefined) {
      child.off("error", this.childErrorListener);
      this.childErrorListener = undefined;
    }
    if (this.child === child) {
      this.child = undefined;
    }
    this.childSpawnFailed = false;
  }
}

function hasCompatibleDispatchCapabilities(value: unknown, exactResponseRequired: boolean): boolean {
  // The capability challenge in the health request is mandatory for the real
  // codec. A pre-domain worker rejects that request before it can report ready.
  // The echoed list is additive so compatible injected RPC seams stay usable.
  return (!exactResponseRequired && value === undefined) || Array.isArray(value) &&
    value.length === workerDispatchOperationValues.length &&
    workerDispatchOperationValues.every((operation, index) => value[index] === operation);
}

const defaultSpawner: WorkerProcessSpawner = (command, args, options) =>
  spawn(command, [...args], options);

function hasExited(child: WorkerProcessHandle): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForExit(child: WorkerProcessHandle, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) {
    return true;
  }
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (exited: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = (): void => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once("exit", onExit);
  });
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function withWallClockDeadline<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Provider worker startup deadline exceeded")), timeoutMs);
    timer.unref();
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function assertPositiveBounded(value: number, name: string, maximum: number): void {
  if (!Number.isInteger(value) || value <= 0 || value > maximum) {
    throw new Error(`Provider worker supervisor ${name} is invalid`);
  }
}

function buildWorkerEnvironment(
  source: NodeJS.ProcessEnv,
  config: ProviderWorkerConfig
): NodeJS.ProcessEnv {
  const allowedNames = [
    "PATH",
    "HOME",
    "TMPDIR",
    "NODE_ENV",
    "NODE_EXTRA_CA_CERTS",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "PORTKEY_EOA_NETWORK",
    "PORTKEY_EOA_WALLET_DIR",
    "PORTKEY_EOA_WALLET_CONTEXT_PATH",
    "PORTKEY_EOA_WALLET_PASSWORD_SOURCE",
    "PORTKEY_CA_ENABLED",
    "PORTKEY_API_URL",
    "AELF_NODE_AELF_RPC_URL",
    "AELF_NODE_TDVV_RPC_URL"
  ];
  const environment: NodeJS.ProcessEnv = {};
  for (const name of allowedNames) {
    assignEnvironmentValue(environment, name, source[name]);
  }
  copyReferencedSecret(environment, source, config.journalKeySource);
  copyReferencedSecret(environment, source, source.PORTKEY_EOA_WALLET_PASSWORD_SOURCE);
  if (isEnabled(source.PORTKEY_CA_ENABLED)) {
    assignEnvironmentValue(
      environment,
      "PORTKEY_CA_WALLET_PASSWORD_SOURCE",
      source.PORTKEY_CA_WALLET_PASSWORD_SOURCE
    );
    assignEnvironmentValue(environment, "PORTKEY_CA_HOME_DIR", source.PORTKEY_CA_HOME_DIR);
    copyReferencedSecret(environment, source, source.PORTKEY_CA_WALLET_PASSWORD_SOURCE);
  }
  environment.PORTKEY_WORKER_SOCKET_PATH = config.socketPath;
  environment.PORTKEY_WORKER_DATA_DIR = config.dataDir;
  environment.PORTKEY_WORKER_JOURNAL_KEY_SOURCE = config.journalKeySource;
  return environment;
}

function isEnabled(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

function copyReferencedSecret(
  target: NodeJS.ProcessEnv,
  source: NodeJS.ProcessEnv,
  reference: string | undefined
): void {
  const name = /^env:(?<name>[A-Z_][A-Z0-9_]*)$/u.exec(reference ?? "")?.groups?.name;
  if (name !== undefined) {
    assignEnvironmentValue(target, name, source[name]);
  }
}

function assignEnvironmentValue(
  target: NodeJS.ProcessEnv,
  name: string,
  value: string | undefined
): void {
  if (value !== undefined) {
    target[name] = value;
  }
}
