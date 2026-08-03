import {
  ProviderCircuitBreaker,
  ProviderCircuitOpenError,
  ProviderTimeoutError,
  providerCircuitKey
} from "./provider-circuit-breaker.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import type { ChainId } from "../schemas/common.js";

export type DomainReadProviderErrorCode =
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "CIRCUIT_OPEN"
  | "MALFORMED_RESPONSE"
  | "SECRET_RESPONSE"
  | "RESPONSE_TOO_LARGE";

export class DomainReadProviderError extends Error {
  constructor(
    readonly provider: "awaken" | "tomorrowdao" | "eforest",
    readonly code: DomainReadProviderErrorCode,
    message: string,
    options: { cause?: unknown } = {}
  ) {
    super(message, options);
    this.name = "DomainReadProviderError";
  }
}

export interface DomainProviderExecutorOptions {
  timeoutMs?: number;
  circuitFailureThreshold?: number;
  circuitOpenMs?: number;
  circuitBreaker?: ProviderCircuitBreaker;
}

export class DomainProviderExecutor {
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly ownsCircuitBreaker: boolean;

  constructor(
    private readonly provider: DomainReadProviderError["provider"],
    options: DomainProviderExecutorOptions = {}
  ) {
    this.ownsCircuitBreaker = options.circuitBreaker === undefined;
    this.circuitBreaker =
      options.circuitBreaker ??
      new ProviderCircuitBreaker({
        timeoutMs: options.timeoutMs ?? 5_000,
        failureThreshold: options.circuitFailureThreshold ?? 3,
        openDurationMs: options.circuitOpenMs ?? 30_000
      });
  }

  async execute<Result>(capability: string, chainId: ChainId, operation: (signal: AbortSignal) => Promise<Result>): Promise<Result> {
    try {
      return await this.circuitBreaker.execute(providerCircuitKey(this.provider, capability, chainId), operation);
    } catch (error) {
      if (error instanceof DomainReadProviderError) {
        throw error;
      }
      if (error instanceof ProviderTimeoutError) {
        throw new DomainReadProviderError(this.provider, "TIMEOUT", `${this.provider} read timed out`, { cause: error });
      }
      if (error instanceof ProviderCircuitOpenError) {
        throw new DomainReadProviderError(this.provider, "CIRCUIT_OPEN", `${this.provider} read circuit is open`, {
          cause: error
        });
      }
      throw new DomainReadProviderError(this.provider, "UNAVAILABLE", `${this.provider} read provider is unavailable`, {
        cause: error
      });
    }
  }

  dispose(): void {
    if (this.ownsCircuitBreaker) {
      this.circuitBreaker.dispose();
    }
  }
}

const maxProviderResponseBytes = 131_072;
const secretKeyFragments = [
  "apikey",
  "authorization",
  "cookie",
  "guardianproof",
  "keystore",
  "managerkey",
  "mnemonic",
  "password",
  "privatekey",
  "providersecret",
  "rawsignedtransaction",
  "refreshtoken",
  "signedtransaction",
  "verificationcode"
] as const;
const suspiciousProviderValuePatterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/u,
  /\bnyx[_-]?[A-Za-z0-9._-]{8,}/iu
] as const;

export function assertSafeProviderPayload(
  provider: DomainReadProviderError["provider"],
  value: unknown
): void {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch (error) {
    throw malformed(provider, "Provider response is not JSON-compatible", error);
  }
  if (typeof serialized !== "string") {
    throw malformed(provider, "Provider response is not a JSON value");
  }
  if (Buffer.byteLength(serialized, "utf8") > maxProviderResponseBytes) {
    throw new DomainReadProviderError(provider, "RESPONSE_TOO_LARGE", "Provider response exceeds the public size limit");
  }
  scanProviderValue(provider, value, "$", 0, { nodes: 0 });
}

function scanProviderValue(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  path: string,
  depth: number,
  counter: { nodes: number }
): void {
  counter.nodes += 1;
  if (counter.nodes > 8_192 || depth > 20) {
    throw new DomainReadProviderError(provider, "RESPONSE_TOO_LARGE", "Provider response exceeds structural limits");
  }
  if (typeof value === "string") {
    if (suspiciousProviderValuePatterns.some((pattern) => pattern.test(value))) {
      throw new DomainReadProviderError(provider, "SECRET_RESPONSE", "Provider response contains forbidden secret material");
    }
    return;
  }
  if (value === null || typeof value === "boolean") {
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw malformed(provider, `${path} contains a non-finite number`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      scanProviderValue(provider, entry, `${path}[${index}]`, depth + 1, counter);
    }
    return;
  }
  if (!isRecord(value)) {
    throw malformed(provider, `${path} contains unsupported provider data`);
  }
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.replace(/[^a-z0-9]/giu, "").toLowerCase();
    if (secretKeyFragments.some((fragment) => normalized.includes(fragment))) {
      throw new DomainReadProviderError(provider, "SECRET_RESPONSE", "Provider response contains forbidden secret material");
    }
    scanProviderValue(provider, entry, `${path}.${key}`, depth + 1, counter);
  }
}

export function providerRecord(provider: DomainReadProviderError["provider"], value: unknown, field = "response"): Record<string, unknown> {
  if (!isRecord(value)) {
    throw malformed(provider, `${field} must be an object`);
  }
  return value;
}

export function providerArray(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  maximum = 100
): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw malformed(provider, `${field} must be an array with at most ${maximum} items`);
  }
  return value;
}

export function requiredProviderText(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  maximum = 1_024
): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maximum) {
    throw malformed(provider, `${field} must be non-empty text`);
  }
  return value.trim();
}

export function optionalProviderText(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  maximum = 4_096
): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return requiredProviderText(provider, value, field, maximum);
}

export function providerDecimal(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  options: { optional?: boolean } = {}
): string | undefined {
  if ((value === undefined || value === null || value === "") && options.optional === true) {
    return undefined;
  }
  const normalized = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  if (
    typeof normalized !== "string" ||
    normalized.length > 80 ||
    !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(normalized)
  ) {
    throw malformed(provider, `${field} must be a decimal value`);
  }
  return normalized;
}

export function providerInteger(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  options: { minimum?: number; maximum?: number; optional?: boolean } = {}
): number | undefined {
  if ((value === undefined || value === null || value === "") && options.optional === true) {
    return undefined;
  }
  const parsed = typeof value === "string" && /^(?:0|[1-9][0-9]*)$/u.test(value) ? Number(value) : value;
  const minimum = options.minimum ?? 0;
  const maximum = options.maximum ?? Number.MAX_SAFE_INTEGER;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw malformed(provider, `${field} must be a bounded integer`);
  }
  return parsed;
}

export function providerBoolean(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  options: { optional?: boolean } = {}
): boolean | undefined {
  if ((value === undefined || value === null) && options.optional === true) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw malformed(provider, `${field} must be boolean`);
  }
  return value;
}

export function providerAddress(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  chainId: ChainId
): string {
  const address = requiredProviderText(provider, value, field, 160);
  try {
    return resolveAelfAddressForChain(address, chainId).address;
  } catch (error) {
    throw malformed(provider, `${field} must be a valid ${chainId} address`, error);
  }
}

export function optionalProviderAddress(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field: string,
  chainId: ChainId
): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return providerAddress(provider, value, field, chainId);
}

export function unwrapTomorrowDaoResult(value: unknown): unknown {
  const record = providerRecord("tomorrowdao", value);
  if (record.success !== true) {
    throw new DomainReadProviderError("tomorrowdao", "UNAVAILABLE", "TomorrowDAO returned a failed read result");
  }
  if (!("data" in record)) {
    throw malformed("tomorrowdao", "TomorrowDAO response is missing data");
  }
  return record.data;
}

export function copyBoundedMetadata(
  provider: DomainReadProviderError["provider"],
  value: unknown,
  field = "metadata"
): Record<string, string> | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const record = providerRecord(provider, value, field);
  const entries = Object.entries(record);
  if (entries.length > 32) {
    throw malformed(provider, `${field} has too many entries`);
  }
  return Object.fromEntries(
    entries.map(([key, entry]) => [
      requiredProviderText(provider, key, `${field} key`, 128),
      requiredProviderText(provider, entry, `${field}.${key}`, 1_024)
    ])
  );
}

export function assignDefined<T extends object, Key extends string, Value>(
  target: T,
  key: Key,
  value: Value | undefined
): asserts target is T & Record<Key, Value> {
  if (value !== undefined) {
    Object.assign(target, { [key]: value });
  }
}

export function malformed(
  provider: DomainReadProviderError["provider"],
  message: string,
  cause?: unknown
): DomainReadProviderError {
  return new DomainReadProviderError(provider, "MALFORMED_RESPONSE", message, { cause });
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
