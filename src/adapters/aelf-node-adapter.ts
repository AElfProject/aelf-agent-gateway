import { redactSecrets } from "../domain/secret-redaction.js";
import {
  assertAelfTransactionResultEvidence,
  projectAelfConfirmedTransactionEffect,
  type ConfirmedTransactionEffect
} from "../domain/transaction-effect.js";
import type { ChainId } from "../schemas/common.js";
import {
  createAelfNodeRoutingConfig,
  loadReadProviderEndpointConfig,
  resolveAelfNodeRpcUrl,
  toSanitizedChainReadiness,
  type AelfNodeRoutingConfig,
  type SanitizedChainReadiness
} from "../config/provider-endpoints.js";
import {
  ProviderCircuitBreaker,
  providerCircuitKey
} from "./provider-circuit-breaker.js";
import {
  compatibilityHttpRuntimeReadiness,
  getOfficialSkillRuntimeReadiness,
  injectedRuntimeReadiness,
  loadOfficialSkillBundle,
  runOfficialSkillWithSignal,
  type ReadProviderRuntimeReadiness
} from "./official-skill-runtime.js";

export type AelfTransactionResultStatus = "PENDING" | "CONFIRMED" | "FAILED";

export interface AelfTransactionResultInput {
  chainId: ChainId;
  txId: string;
}

export interface AelfTransactionResult {
  chainId: ChainId;
  txId: string;
  status: AelfTransactionResultStatus;
  blockHeight?: number;
  blockHash?: string;
  from?: string;
  to?: string;
  errorMessage?: string;
  transactionEffect?: ConfirmedTransactionEffect;
  rawDetails: Record<string, unknown>;
}

export interface AelfNodeAdapter {
  getTransactionResult(input: AelfTransactionResultInput): Promise<AelfTransactionResult>;
  checkReadiness?(): Promise<AelfNodeReadiness>;
  dispose?(): void;
}

export type AelfNodeReadiness = SanitizedChainReadiness & { runtime: ReadProviderRuntimeReadiness };

export class AelfNodeProviderUnavailableError extends Error {
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AelfNodeProviderUnavailableError";
    if (details !== undefined) {
      this.details = details;
    }
  }
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

interface AelfNodeSkillResponse {
  ok: boolean;
  data?: unknown;
  error?: { code?: string; httpStatus?: number };
  traceId: string;
}

export interface AelfNodeReadSdk {
  getTransactionResult(input: {
    chainId: ChainId;
    rpcUrl: string;
    transactionId: string;
  }): Promise<AelfNodeSkillResponse>;
  getChainStatus(input: { chainId: ChainId; rpcUrl: string }): Promise<AelfNodeSkillResponse>;
}

export interface HttpAelfNodeAdapterOptions {
  baseUrl?: string;
  aelfRpcUrl?: string;
  tdvvRpcUrl?: string;
  legacyMultiChainProxyMode?: boolean;
  routingConfig?: AelfNodeRoutingConfig;
  timeoutMs?: number;
  fetchFn?: FetchLike;
  sdk?: AelfNodeReadSdk;
  circuitBreaker?: ProviderCircuitBreaker;
  circuitFailureThreshold?: number;
  circuitOpenDurationMs?: number;
}

let officialAelfNodeReadSdkPromise: Promise<AelfNodeReadSdk> | undefined;

const officialAelfNodeReadSdk: AelfNodeReadSdk = {
  async getTransactionResult(input) {
    return await (await loadOfficialAelfNodeReadSdk()).getTransactionResult(input);
  },
  async getChainStatus(input) {
    return await (await loadOfficialAelfNodeReadSdk()).getChainStatus(input);
  }
};

async function loadOfficialAelfNodeReadSdk(): Promise<AelfNodeReadSdk> {
  officialAelfNodeReadSdkPromise ??= loadOfficialSkillBundle("aelf-node").then((module) => {
    if (typeof module.getTransactionResult !== "function" || typeof module.getChainStatus !== "function") {
      throw new Error("Official aelf node SDK is missing read methods");
    }
    return {
      getTransactionResult: module.getTransactionResult as AelfNodeReadSdk["getTransactionResult"],
      getChainStatus: module.getChainStatus as AelfNodeReadSdk["getChainStatus"]
    };
  });
  return await officialAelfNodeReadSdkPromise;
}

export class HttpAelfNodeAdapter implements AelfNodeAdapter {
  private readonly routingConfig: AelfNodeRoutingConfig;
  private readonly fetchFn: FetchLike | undefined;
  private readonly sdk: AelfNodeReadSdk | undefined;
  private readonly runtimeReadiness: ReadProviderRuntimeReadiness;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly ownsCircuitBreaker: boolean;

  constructor(options: HttpAelfNodeAdapterOptions = {}) {
    this.routingConfig =
      options.routingConfig ??
      createAelfNodeRoutingConfig({
        ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
        ...(options.aelfRpcUrl === undefined ? {} : { aelfRpcUrl: options.aelfRpcUrl }),
        ...(options.tdvvRpcUrl === undefined ? {} : { tdvvRpcUrl: options.tdvvRpcUrl }),
        ...(options.legacyMultiChainProxyMode === undefined
          ? {}
          : { legacyMultiChainProxyMode: options.legacyMultiChainProxyMode })
      });
    this.fetchFn = options.fetchFn;
    if (options.sdk !== undefined) {
      this.sdk = options.sdk;
      this.runtimeReadiness = injectedRuntimeReadiness();
    } else if (options.fetchFn !== undefined) {
      this.sdk = undefined;
      this.runtimeReadiness = compatibilityHttpRuntimeReadiness(true);
    } else {
      this.sdk = officialAelfNodeReadSdk;
      this.runtimeReadiness = getOfficialSkillRuntimeReadiness("aelf-node");
    }
    this.ownsCircuitBreaker = options.circuitBreaker === undefined;
    this.circuitBreaker =
      options.circuitBreaker ??
      new ProviderCircuitBreaker({
        timeoutMs: options.timeoutMs ?? 5_000,
        failureThreshold: options.circuitFailureThreshold ?? 3,
        openDurationMs: options.circuitOpenDurationMs ?? 30_000
      });
  }

  async getTransactionResult(input: AelfTransactionResultInput): Promise<AelfTransactionResult> {
    try {
      return await this.circuitBreaker.execute(
        providerCircuitKey("aelf-node", "transaction-result", input.chainId),
        async (signal) => {
          const rpcUrl = this.requireRpcUrl(input.chainId);
          const sdk = this.sdk;
          if (sdk !== undefined) {
            const response = await runOfficialSkillWithSignal(
              signal,
              async () =>
                await sdk.getTransactionResult({
                  chainId: input.chainId,
                  rpcUrl,
                  transactionId: input.txId
                })
            );
            if (response.ok !== true || response.data === undefined) {
              throw new AelfNodeProviderUnavailableError("aelf node provider unavailable", {
                providerCode: response.error?.code ?? "GET_TRANSACTION_RESULT_FAILED"
              });
            }
            return mapTransactionResult(input, response.data);
          }
          const payload = await this.fetchJson(
            input.chainId,
            "/api/blockChain/transactionResult",
            { transactionId: input.txId },
            signal
          );
          return mapTransactionResult(input, payload);
        }
      );
    } catch (error) {
      if (error instanceof AelfNodeProviderUnavailableError) {
        throw error;
      }
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable", safeErrorDetails(error));
    }
  }

  getReadiness(): AelfNodeReadiness {
    const readiness = toSanitizedChainReadiness(this.routingConfig);
    if (this.runtimeReadiness.status === "unavailable") {
      for (const chain of Object.values(readiness.chains)) {
        if (chain.configured) {
          chain.status = "degraded";
        }
      }
    }
    return {
      ...readiness,
      runtime: this.runtimeReadiness
    };
  }

  async checkReadiness(): Promise<AelfNodeReadiness> {
    const readiness = this.getReadiness();
    await Promise.all(
      (["AELF", "tDVV"] as const).map(async (chainId) => {
        if (!readiness.chains[chainId].configured) {
          return;
        }
        try {
          await this.circuitBreaker.execute(
            providerCircuitKey("aelf-node", "chain-status", chainId),
            async (signal) => {
              const rpcUrl = this.requireRpcUrl(chainId);
              const payload =
                this.sdk === undefined
                  ? await this.fetchJson(chainId, "/api/blockChain/chainStatus", {}, signal)
                  : await this.readOfficialChainStatus(chainId, rpcUrl, signal);
              const providerChainId = readString(toProviderRecord(payload), "chainId", "ChainId");
              if (providerChainId !== undefined && providerChainId !== chainId) {
                throw new AelfNodeProviderUnavailableError("aelf node provider chain mismatch");
              }
            }
          );
        } catch {
          readiness.chains[chainId].status = "degraded";
        }
      })
    );
    return readiness;
  }

  dispose(): void {
    if (this.ownsCircuitBreaker) {
      this.circuitBreaker.dispose();
    }
  }

  private async fetchJson(
    chainId: ChainId,
    path: string,
    query: Record<string, string | undefined>,
    signal: AbortSignal
  ): Promise<unknown> {
    const rpcUrl = this.requireRpcUrl(chainId);
    const fetchFn = this.fetchFn;
    if (fetchFn === undefined) {
      throw new AelfNodeProviderUnavailableError("aelf node compatibility provider unavailable");
    }

    const url = new URL(`${rpcUrl.replace(/\/+$/u, "")}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, value);
      }
    }
    if (this.routingConfig.mode === "legacy-multi-chain-proxy") {
      url.searchParams.set("chainId", chainId);
    }

    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "GET",
        headers: { accept: "application/json" },
        signal
      });
    } catch (error) {
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable", safeErrorDetails(error));
    }

    if (!response.ok) {
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable", {
        statusCode: response.status
      });
    }

    try {
      return await response.json();
    } catch (error) {
      throw new AelfNodeProviderUnavailableError("aelf node provider returned invalid JSON", safeErrorDetails(error));
    }
  }

  private requireRpcUrl(chainId: ChainId): string {
    const rpcUrl = resolveAelfNodeRpcUrl(this.routingConfig, chainId);
    if (rpcUrl === undefined) {
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable");
    }
    return rpcUrl;
  }

  private async readOfficialChainStatus(
    chainId: ChainId,
    rpcUrl: string,
    signal: AbortSignal
  ): Promise<unknown> {
    const sdk = this.sdk;
    if (sdk === undefined) {
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable");
    }
    const response = await runOfficialSkillWithSignal(
      signal,
      async () => await sdk.getChainStatus({ chainId, rpcUrl })
    );
    if (response.ok !== true || response.data === undefined) {
      throw new AelfNodeProviderUnavailableError("aelf node provider unavailable", {
        providerCode: response.error?.code ?? "GET_CHAIN_STATUS_FAILED"
      });
    }
    return response.data;
  }
}

export function createHttpAelfNodeAdapterFromEnv(
  env: Record<string, string | undefined> = process.env
): HttpAelfNodeAdapter {
  const config = loadReadProviderEndpointConfig(env);
  return new HttpAelfNodeAdapter({
    routingConfig: config.node,
    timeoutMs: config.circuit.timeoutMs,
    circuitFailureThreshold: config.circuit.failureThreshold,
    circuitOpenDurationMs: config.circuit.openDurationMs
  });
}

function mapTransactionResult(input: AelfTransactionResultInput, payload: unknown): AelfTransactionResult {
  const record = assertAelfTransactionResultEvidence(input.txId, payload);
  const transaction = readRecord(record, "Transaction", "transaction");
  const txId = readString(record, "txId", "transactionId", "TransactionId") ?? input.txId;
  const status = normalizeTransactionResultStatus(readString(record, "status", "Status"));
  const result: AelfTransactionResult = {
    chainId: input.chainId,
    txId,
    status,
    rawDetails: toRedactedRecord(payload)
  };

  assignIfPresent(result, "blockHeight", readNumber(record, "blockHeight", "BlockHeight", "blockNumber", "BlockNumber"));
  assignIfPresent(result, "blockHash", readString(record, "blockHash", "BlockHash"));
  assignIfPresent(result, "from", readString(record, "from", "From") ?? readString(transaction, "from", "From"));
  assignIfPresent(result, "to", readString(record, "to", "To") ?? readString(transaction, "to", "To"));
  assignIfPresent(result, "errorMessage", readString(record, "error", "Error", "errorMessage", "ErrorMessage"));
  if (status === "CONFIRMED") {
    const methodName = readString(transaction, "methodName", "MethodName");
    if (methodName === undefined) {
      throw new Error("Confirmed transaction method is unavailable");
    }
    if (methodName === "Transfer") {
      assignIfPresent(result, "transactionEffect", projectAelfConfirmedTransactionEffect(txId, payload));
    }
  }

  return result;
}

function normalizeTransactionResultStatus(value: string | undefined): AelfTransactionResultStatus {
  const normalized = value?.trim().toUpperCase();

  if (normalized === undefined || normalized.length === 0) {
    return "PENDING";
  }
  if (["MINED", "CONFIRMED", "SUCCESS", "SUCCESSFUL"].includes(normalized)) {
    return "CONFIRMED";
  }
  if (["FAILED", "FAIL", "ERROR", "NODE_VALIDATION_FAILED", "NODEVALIDATIONFAILED"].includes(normalized)) {
    return "FAILED";
  }

  return "PENDING";
}

function toProviderRecord(payload: unknown): Record<string, unknown> {
  if (isRecord(payload)) {
    const data = payload.data ?? payload.Data ?? payload.result ?? payload.Result;
    return isRecord(data) ? data : payload;
  }

  return {};
}

function readRecord(record: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  for (const key of keys) {
    const value = record[key];
    if (isRecord(value)) {
      return value;
    }
  }

  return {};
}

function readString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
}

function readNumber(record: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toRedactedRecord(value: unknown): Record<string, unknown> {
  const redacted = redactSecrets(value);

  if (isRecord(redacted)) {
    return redacted;
  }

  if (Array.isArray(redacted)) {
    return { items: redacted };
  }

  return { value: redacted };
}

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

function safeErrorDetails(error: unknown): Record<string, unknown> | undefined {
  if (error instanceof Error) {
    return { cause: error.name };
  }

  return undefined;
}
