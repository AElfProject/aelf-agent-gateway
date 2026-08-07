import path from "node:path";
import type { ApprovalProviderKind } from "../domain/approval-provider.js";

export interface ApprovalProviderConfig {
  readonly provider: ApprovalProviderKind;
  readonly profileDir: string;
  readonly requirePush: boolean;
  readonly baseUrl?: string;
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
  readonly pollBatchSize: number;
  readonly recoveryPageLimit: number;
  readonly circuitFailureThreshold: number;
  readonly circuitOpenMs: number;
  readonly expiryGraceMs?: number;
}

const defaultProfileLeaf = ".nyxid/profiles/aelf-gateway-approval";
const numericSettings = {
  timeoutMs: { env: "NYXID_APPROVAL_TIMEOUT_MS", fallback: 5_000, min: 1_000, max: 15_000 },
  pollIntervalMs: { env: "NYXID_APPROVAL_POLL_INTERVAL_MS", fallback: 5_000, min: 1_000, max: 60_000 },
  pollBatchSize: { env: "NYXID_APPROVAL_POLL_BATCH_SIZE", fallback: 50, min: 1, max: 100 },
  recoveryPageLimit: { env: "NYXID_APPROVAL_RECOVERY_PAGE_LIMIT", fallback: 5, min: 1, max: 20 },
  circuitFailureThreshold: { env: "NYXID_APPROVAL_CIRCUIT_FAILURE_THRESHOLD", fallback: 5, min: 1, max: 50 },
  circuitOpenMs: { env: "NYXID_APPROVAL_CIRCUIT_OPEN_MS", fallback: 30_000, min: 1_000, max: 300_000 },
  expiryGraceMs: { env: "NYXID_APPROVAL_EXPIRY_GRACE_MS", fallback: 120_000, min: 0, max: 300_000 }
} as const;

const forbiddenSecretAliases = [
  "NYXID_APPROVAL_ACCESS_TOKEN",
  "NYXID_APPROVAL_REFRESH_TOKEN",
  "NYXID_APPROVAL_DEVICE_TOKEN",
  "NYXID_APPROVAL_AUTHORIZATION"
] as const;

export function loadApprovalProviderConfig(
  env: Record<string, string | undefined> = process.env
): ApprovalProviderConfig {
  assertNoApprovalSecretAliases(env);
  const config: ApprovalProviderConfig = {
    provider: readProvider(env.GATEWAY_APPROVAL_PROVIDER),
    profileDir: readProfileDir(env.NYXID_APPROVAL_PROFILE_DIR),
    requirePush: readBoolean(env.NYXID_APPROVAL_REQUIRE_PUSH, "NYXID_APPROVAL_REQUIRE_PUSH", true),
    timeoutMs: readBoundedInteger(env, numericSettings.timeoutMs),
    pollIntervalMs: readBoundedInteger(env, numericSettings.pollIntervalMs),
    pollBatchSize: readBoundedInteger(env, numericSettings.pollBatchSize),
    recoveryPageLimit: readBoundedInteger(env, numericSettings.recoveryPageLimit),
    circuitFailureThreshold: readBoundedInteger(env, numericSettings.circuitFailureThreshold),
    circuitOpenMs: readBoundedInteger(env, numericSettings.circuitOpenMs),
    expiryGraceMs: readBoundedInteger(env, numericSettings.expiryGraceMs)
  };
  const baseUrl = readBaseUrl(env.NYXID_APPROVAL_BASE_URL);
  return baseUrl === undefined ? config : { ...config, baseUrl };
}

function readProvider(value: string | undefined): ApprovalProviderKind {
  if (value === undefined) {
    return "NYXID";
  }
  const normalized = value.trim();
  if (normalized === "nyxid") return "NYXID";
  if (normalized === "local") return "LOCAL";
  throw new Error("GATEWAY_APPROVAL_PROVIDER must be nyxid or local");
}

function readProfileDir(value: string | undefined): string {
  const candidate = value === undefined ? path.join(readHomeDirectory(), defaultProfileLeaf) : value.trim();
  if (candidate.length === 0 || candidate.length > 512 || candidate.includes("\0") || !path.isAbsolute(candidate)) {
    throw new Error("NYXID_APPROVAL_PROFILE_DIR must be a non-empty absolute path");
  }
  return path.normalize(candidate);
}

function readHomeDirectory(): string {
  const home = process.env.HOME?.trim();
  if (home === undefined || home.length === 0 || !path.isAbsolute(home)) {
    throw new Error("NYXID_APPROVAL_PROFILE_DIR requires an absolute HOME directory");
  }
  return home;
}

function readBoolean(value: string | undefined, setting: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${setting} must be exactly true or false`);
}

function readBoundedInteger(
  env: Record<string, string | undefined>,
  setting: { readonly env: string; readonly fallback: number; readonly min: number; readonly max: number }
): number {
  const value = env[setting.env];
  if (value === undefined) return setting.fallback;
  if (!/^(?:0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error(`${setting.env} must be an integer from ${setting.min} to ${setting.max}`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < setting.min || parsed > setting.max) {
    throw new Error(`${setting.env} must be an integer from ${setting.min} to ${setting.max}`);
  }
  return parsed;
}

function readBaseUrl(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("NYXID_APPROVAL_BASE_URL must be an absolute HTTPS URL or loopback HTTP URL");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new Error("NYXID_APPROVAL_BASE_URL must not contain credentials, query, or fragment");
  }
  const loopback = url.hostname === "localhost" || url.hostname === "::1" || /^127(?:[.][0-9]{1,3}){3}$/u.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("NYXID_APPROVAL_BASE_URL must use HTTPS or loopback HTTP");
  }
  url.pathname = url.pathname.replace(/\/+$/u, "");
  return url.toString().replace(/\/$/u, "");
}

function assertNoApprovalSecretAliases(env: Record<string, string | undefined>): void {
  for (const alias of forbiddenSecretAliases) {
    if (env[alias] !== undefined) {
      throw new Error(`${alias} is forbidden; use the dedicated NyxID profile`);
    }
  }
}
