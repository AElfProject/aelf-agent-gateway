import { randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpNyxApprovalClient } from "../src/adapters/nyxid-approval-client.js";
import {
  loadApprovalProviderConfig,
  type ApprovalProviderConfig
} from "../src/config/approval-provider.js";
import {
  nyxIdRequiredOperationIds,
  validateNyxIdCatalogContract
} from "../src/domain/nyxid-catalog-contract.js";

export type DoctorCheckStatus = "pass" | "warn" | "fail";

export interface NyxApprovalDoctorCheck {
  code: string;
  status: DoctorCheckStatus;
  remediation?: string;
}

export interface NyxApprovalDoctorReport {
  traceId: string;
  status: "ready" | "degraded";
  checks: NyxApprovalDoctorCheck[];
}

export interface NyxApprovalDoctorProfile {
  safe: boolean;
  accessToken: string;
  expectedOwner: string;
  baseUrl: string;
  accessTokenExpired: boolean;
}

export interface NyxApprovalDoctorReadClient {
  getCurrentUser(accessToken: string): Promise<Readonly<{ id: string }>>;
  getNotificationSettings(accessToken: string): Promise<Readonly<{
    pushEnabled: boolean;
    pushDeviceCount: number;
  }>>;
}

export interface NyxApprovalDoctorRuntimeSnapshot {
  worker: "ready" | "degraded" | "unknown";
  poller: "ready" | "degraded" | "unknown";
  catalogOperationCount: number;
  catalogOperationIds: readonly string[];
  catalogAttested: boolean;
  ambiguousCount: number;
}

export interface NyxApprovalDoctorDependencies {
  readProfile(config: ApprovalProviderConfig): Promise<NyxApprovalDoctorProfile>;
  createReadClient(baseUrl: string, timeoutMs: number): NyxApprovalDoctorReadClient;
  readRuntime(): Promise<NyxApprovalDoctorRuntimeSnapshot>;
}

export interface RunNyxApprovalDoctorInput {
  traceId: string;
  config: ApprovalProviderConfig;
  dependencies?: NyxApprovalDoctorDependencies;
}

export async function runNyxApprovalDoctor(
  input: RunNyxApprovalDoctorInput
): Promise<{ report: NyxApprovalDoctorReport; exitCode: 0 | 2 }> {
  const dependencies = input.dependencies ?? createDefaultNyxApprovalDoctorDependencies(process.env);
  const checks: NyxApprovalDoctorCheck[] = [{
    code: "CONFIG_PROVIDER",
    status: "pass"
  }];

  if (input.config.provider === "LOCAL") {
    return doctorResult(input.traceId, checks);
  }

  let profile: NyxApprovalDoctorProfile;
  try {
    profile = await dependencies.readProfile(input.config);
  } catch {
    checks.push(check("PROFILE_SAFETY", "fail", "NYX_PROFILE_REPAIR_REQUIRED"));
    appendUnavailableSessionChecks(checks, input.config.requirePush);
    await appendRuntimeChecks(checks, dependencies);
    return doctorResult(input.traceId, checks);
  }

  checks.push(profile.safe
    ? check("PROFILE_SAFETY", "pass")
    : check("PROFILE_SAFETY", "fail", "NYX_PROFILE_REPAIR_REQUIRED"));

  if (!profile.safe || profile.accessTokenExpired) {
    checks.push(check("SESSION_REACHABILITY", "fail", "NYX_LOGIN_REQUIRED"));
    checks.push(check("OWNER_MATCH", "fail", "NYX_LOGIN_REQUIRED"));
    checks.push(check("PUSH_READY", input.config.requirePush ? "fail" : "warn", "NYX_LOGIN_REQUIRED"));
    await appendRuntimeChecks(checks, dependencies);
    return doctorResult(input.traceId, checks);
  }

  try {
    const client = dependencies.createReadClient(profile.baseUrl, input.config.timeoutMs);
    const current = await client.getCurrentUser(profile.accessToken);
    checks.push(check("SESSION_REACHABILITY", "pass"));
    checks.push(current.id === profile.expectedOwner
      ? check("OWNER_MATCH", "pass")
      : check("OWNER_MATCH", "fail", "NYX_OWNER_MISMATCH"));
    const push = await client.getNotificationSettings(profile.accessToken);
    const pushReady = !input.config.requirePush || (push.pushEnabled && push.pushDeviceCount > 0);
    checks.push(pushReady
      ? check("PUSH_READY", "pass")
      : check("PUSH_READY", "fail", "NYX_PUSH_SETUP_REQUIRED"));
  } catch {
    checks.push(check("SESSION_REACHABILITY", "fail", "SESSION_UNREACHABLE"));
    checks.push(check("OWNER_MATCH", "fail", "SESSION_UNREACHABLE"));
    checks.push(check("PUSH_READY", input.config.requirePush ? "fail" : "warn", "SESSION_UNREACHABLE"));
  }

  await appendRuntimeChecks(checks, dependencies);
  return doctorResult(input.traceId, checks);
}

export function renderNyxApprovalDoctorReport(
  report: NyxApprovalDoctorReport,
  format: "human" | "json"
): string {
  if (format === "json") {
    return JSON.stringify(report, null, 2);
  }
  return [
    `NyxID approval doctor: ${report.status}`,
    `Trace ID: ${report.traceId}`,
    ...report.checks.map((entry) =>
      `${entry.status.toUpperCase()} ${entry.code}${entry.remediation === undefined ? "" : ` ${entry.remediation}`}`
    )
  ].join("\n");
}

async function appendRuntimeChecks(
  checks: NyxApprovalDoctorCheck[],
  dependencies: NyxApprovalDoctorDependencies
): Promise<void> {
  try {
    const runtime = await dependencies.readRuntime();
    checks.push(runtime.worker === "ready"
      ? check("RUNTIME_WORKER", "pass")
      : check("RUNTIME_WORKER", "fail", "APPROVAL_WORKER_RESTART_REQUIRED"));
    checks.push(runtime.poller === "ready"
      ? check("RUNTIME_POLLER", "pass")
      : check("RUNTIME_POLLER", "fail", "APPROVAL_POLLER_RESTART_REQUIRED"));
    checks.push(hasExactCatalogAttestation(runtime)
      ? check("CATALOG_COVERAGE", "pass")
      : check("CATALOG_COVERAGE", "fail", "CATALOG_SYNC_REQUIRED"));
    checks.push(runtime.ambiguousCount === 0
      ? check("AMBIGUITY", "pass")
      : check("AMBIGUITY", "fail", "APPROVAL_AMBIGUITY_REVIEW_REQUIRED"));
  } catch {
    checks.push(check("RUNTIME_WORKER", "fail", "RUNTIME_READINESS_UNAVAILABLE"));
    checks.push(check("RUNTIME_POLLER", "fail", "RUNTIME_READINESS_UNAVAILABLE"));
    checks.push(check("CATALOG_COVERAGE", "fail", "RUNTIME_READINESS_UNAVAILABLE"));
    checks.push(check("AMBIGUITY", "fail", "RUNTIME_READINESS_UNAVAILABLE"));
  }
}

function hasExactCatalogAttestation(runtime: NyxApprovalDoctorRuntimeSnapshot): boolean {
  const expected = new Set<string>(nyxIdRequiredOperationIds);
  const actual = new Set(runtime.catalogOperationIds);
  return (
    runtime.catalogOperationCount === nyxIdRequiredOperationIds.length &&
    runtime.catalogAttested &&
    runtime.catalogOperationIds.length === nyxIdRequiredOperationIds.length &&
    actual.size === nyxIdRequiredOperationIds.length &&
    [...actual].every((operationId) => expected.has(operationId))
  );
}

function appendUnavailableSessionChecks(
  checks: NyxApprovalDoctorCheck[],
  requirePush: boolean
): void {
  checks.push(check("SESSION_REACHABILITY", "fail", "NYX_PROFILE_REPAIR_REQUIRED"));
  checks.push(check("OWNER_MATCH", "fail", "NYX_PROFILE_REPAIR_REQUIRED"));
  checks.push(check("PUSH_READY", requirePush ? "fail" : "warn", "NYX_PROFILE_REPAIR_REQUIRED"));
}

function doctorResult(
  traceId: string,
  checks: NyxApprovalDoctorCheck[]
): { report: NyxApprovalDoctorReport; exitCode: 0 | 2 } {
  const status = checks.some((entry) => entry.status !== "pass") ? "degraded" : "ready";
  return {
    report: { traceId, status, checks },
    exitCode: status === "ready" ? 0 : 2
  };
}

function check(
  code: string,
  status: DoctorCheckStatus,
  remediation?: string
): NyxApprovalDoctorCheck {
  return remediation === undefined ? { code, status } : { code, status, remediation };
}

const runtimeReadinessRelativePath = "admin/operator-readiness";
const runtimeReadinessPathSuffix = `/${runtimeReadinessRelativePath}`;
const maxRuntimeResponseBytes = 64 * 1024;
const maxCatalogResponseBytes = 2 * 1024 * 1024;
const controlCharacterPattern = /[\u0000-\u001f\u007f]/u;
const encodedControlCharacterPattern = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/iu;

export function createDefaultNyxApprovalDoctorDependencies(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch
): NyxApprovalDoctorDependencies {
  const runtimeConfig = readDoctorRuntimeConfig(env);
  return {
    readProfile: readProfileMetadata,
    createReadClient(baseUrl, timeoutMs) {
      return new HttpNyxApprovalClient({ baseUrl, timeoutMs });
    },
    async readRuntime() {
      if (runtimeConfig === undefined) {
        throw new Error("Runtime readiness source is unavailable");
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), runtimeConfig.timeoutMs);
      timer.unref();
      try {
        const headers = new Headers({
          accept: "application/json",
          authorization: `Bearer ${runtimeConfig.edgeToken}`
        });
        const readinessText = await readDoctorResponse(fetchImpl, runtimeConfig.endpointUrl, {
          method: "GET",
          headers,
          redirect: "error",
          signal: controller.signal
        }, maxRuntimeResponseBytes);
        const catalogText = await readDoctorResponse(fetchImpl, runtimeConfig.catalogUrl, {
          method: "GET",
          headers,
          redirect: "error",
          signal: controller.signal
        }, maxCatalogResponseBytes);
        return parseRuntimeReadiness(readinessText, parseRuntimeCatalog(catalogText));
      } catch {
        throw new Error("Runtime readiness source is unavailable");
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

function readDoctorRuntimeConfig(env: NodeJS.ProcessEnv): Readonly<{
  endpointUrl: URL;
  catalogUrl: URL;
  edgeToken: string;
  timeoutMs: number;
}> | undefined {
  const rawExactUrl = env.NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL;
  const rawBaseUrl = env.NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL;
  const rawEdgeToken = env.NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN;
  const exactUrl = rawExactUrl?.trim();
  const baseUrl = rawBaseUrl?.trim();
  const edgeToken = rawEdgeToken?.trim();
  const hasExactUrl = exactUrl !== undefined && exactUrl.length > 0;
  const hasBaseUrl = baseUrl !== undefined && baseUrl.length > 0;
  const hasEdgeToken = edgeToken !== undefined && edgeToken.length > 0;
  if (!hasExactUrl && !hasBaseUrl && !hasEdgeToken) {
    return undefined;
  }
  if (
    hasExactUrl === hasBaseUrl ||
    !hasEdgeToken ||
    rawEdgeToken === undefined ||
    controlCharacterPattern.test(rawEdgeToken) ||
    edgeToken.length < 8 ||
    edgeToken.length > 4_096
  ) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  const endpointUrl = hasExactUrl
    ? parseDoctorRuntimeUrl(rawExactUrl ?? "", "exact")
    : new URL(runtimeReadinessRelativePath, parseDoctorRuntimeUrl(rawBaseUrl ?? "", "root"));
  const timeoutMs = readDoctorTimeout(env.NYXID_APPROVAL_DOCTOR_TIMEOUT_MS);
  return { endpointUrl, catalogUrl: catalogUrlFor(endpointUrl), edgeToken, timeoutMs };
}

function catalogUrlFor(endpointUrl: URL): URL {
  const catalogUrl = new URL(endpointUrl);
  const prefix = catalogUrl.pathname.slice(0, -runtimeReadinessPathSuffix.length);
  catalogUrl.pathname = `${prefix}/openapi.json`;
  return catalogUrl;
}

async function readDoctorResponse(
  fetchImpl: typeof fetch,
  url: URL,
  init: RequestInit,
  maxResponseBytes: number
): Promise<string> {
  const response = await fetchImpl(url, init);
  if (response.status >= 300 && response.status < 400) {
    throw new Error("Runtime readiness redirect rejected");
  }
  if (!response.ok) throw new Error("Runtime readiness request failed");
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) {
    throw new Error("Runtime readiness response is too large");
  }
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxResponseBytes) {
    throw new Error("Runtime readiness response is too large");
  }
  return text;
}

function parseDoctorRuntimeUrl(raw: string, kind: "exact" | "root"): URL {
  if (
    controlCharacterPattern.test(raw) ||
    encodedControlCharacterPattern.test(raw) ||
    /%7[bd]/iu.test(raw) ||
    raw.includes("?") ||
    raw.includes("#") ||
    raw.includes("\\") ||
    raw.includes("{") ||
    raw.includes("}")
  ) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Doctor runtime configuration is invalid");
  }
  const loopbackHttp = url.protocol === "http:" && ["127.0.0.1", "localhost", "::1", "[::1]"]
    .includes(url.hostname);
  if (
    (url.protocol !== "https:" && !loopbackHttp) ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  if (kind === "exact" && !url.pathname.endsWith(runtimeReadinessPathSuffix)) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  if (kind === "root" && !["", "/"].includes(url.pathname)) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  return url;
}

function readDoctorTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0) return 5_000;
  if (controlCharacterPattern.test(raw)) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1_000 || value > 10_000) {
    throw new Error("Doctor runtime configuration is invalid");
  }
  return value;
}

function parseRuntimeReadiness(
  text: string,
  catalogAttestation: Readonly<{ operationIds: readonly string[]; attested: boolean }>
): NyxApprovalDoctorRuntimeSnapshot {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("Runtime readiness response is invalid");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Runtime readiness response is invalid");
  }
  const body = value as Record<string, unknown>;
  const approvalProvider = requireRecord(body.approvalProvider);
  const worker = requireRecord(approvalProvider.worker).status;
  const pollerRecord = requireRecord(approvalProvider.poller);
  const queue = requireRecord(approvalProvider.queue);
  const catalog = requireRecord(body.catalog);
  const freshness = pollerRecord.freshness;
  const pollerStatus = pollerRecord.status;
  const catalogOperationCount = catalog.requiredOperationIds;
  const ambiguousCount = queue.ambiguous;
  if (
    !["ready", "degraded", "unknown"].includes(String(worker)) ||
    !["ready", "degraded", "unknown"].includes(String(pollerStatus)) ||
    !["fresh", "stale", "unknown"].includes(String(freshness)) ||
    !Number.isSafeInteger(catalogOperationCount) ||
    !Number.isSafeInteger(ambiguousCount) ||
    Number(ambiguousCount) < 0
  ) {
    throw new Error("Runtime readiness response is invalid");
  }
  return {
    worker: worker as NyxApprovalDoctorRuntimeSnapshot["worker"],
    poller: pollerStatus === "ready" && freshness === "fresh" ? "ready" : "degraded",
    catalogOperationCount: Number(catalogOperationCount),
    catalogOperationIds: catalogAttestation.operationIds,
    catalogAttested: catalogAttestation.attested,
    ambiguousCount: Number(ambiguousCount)
  };
}

function parseRuntimeCatalog(
  text: string
): Readonly<{ operationIds: readonly string[]; attested: boolean }> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { operationIds: [], attested: false };
  }
  const validation = validateNyxIdCatalogContract(value);
  return {
    operationIds: validation.generatedOperationIds,
    attested: validation.valid
  };
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Runtime readiness response is invalid");
  }
  return value as Record<string, unknown>;
}

async function readProfileMetadata(config: ApprovalProviderConfig): Promise<NyxApprovalDoctorProfile> {
  const directory = await lstat(config.profileDir);
  assertSafeProfileEntry(directory, true);
  const accessPath = join(config.profileDir, "access_token");
  const ownerPath = join(config.profileDir, "user_id");
  const baseUrlPath = join(config.profileDir, "base_url");
  for (const path of [accessPath, ownerPath, baseUrlPath, join(config.profileDir, "refresh_token")]) {
    assertSafeProfileEntry(await lstat(path), false);
  }
  const [accessToken, expectedOwner, profileBaseUrl] = await Promise.all([
    readBoundedFile(accessPath, 16_384),
    readBoundedFile(ownerPath, 512),
    readBoundedFile(baseUrlPath, 2_048)
  ]);
  const baseUrl = config.baseUrl ?? profileBaseUrl;
  return {
    safe: true,
    accessToken,
    expectedOwner,
    baseUrl,
    accessTokenExpired: isAccessTokenExpired(accessToken)
  };
}

function assertSafeProfileEntry(entry: Awaited<ReturnType<typeof lstat>>, directory: boolean): void {
  const expectedUid = process.geteuid?.() ?? process.getuid?.();
  if (
    entry.isSymbolicLink() ||
    (directory ? !entry.isDirectory() : !entry.isFile()) ||
    (Number(entry.mode) & 0o077) !== 0 ||
    (expectedUid !== undefined && Number(entry.uid) !== expectedUid)
  ) {
    throw new Error("Unsafe Nyx profile metadata");
  }
}

async function readBoundedFile(path: string, maxBytes: number): Promise<string> {
  const content = await readFile(path, "utf8");
  const value = content.trim();
  if (value.length === 0 || Buffer.byteLength(value, "utf8") > maxBytes) {
    throw new Error("Invalid Nyx profile metadata");
  }
  return value;
}

function isAccessTokenExpired(token: string): boolean {
  try {
    const segments = token.split(".");
    if (segments.length !== 3 || segments[1] === undefined) return true;
    const payload = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8")) as { exp?: unknown };
    return typeof payload.exp !== "number" || payload.exp * 1_000 <= Date.now();
  } catch {
    return true;
  }
}

async function main(): Promise<void> {
  let config: ApprovalProviderConfig;
  try {
    config = loadApprovalProviderConfig(process.env);
  } catch {
    console.error("NyxID approval doctor: invalid approval configuration");
    process.exitCode = 2;
    return;
  }
  const result = await runNyxApprovalDoctor({
    traceId: `doctor-${randomUUID()}`,
    config
  });
  const format = process.argv.includes("--json") ? "json" : "human";
  console.log(renderNyxApprovalDoctorReport(result.report, format));
  process.exitCode = result.exitCode;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
