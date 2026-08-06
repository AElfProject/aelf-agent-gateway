import { constants as fsConstants } from "node:fs";
import { lstat, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.js";
import { loadRuntimeConfig, type RuntimeConfig } from "../src/config/env.js";
import { bootstrapRepositoryBundle } from "../src/db/migrate.js";
import type { RepositoryBundle } from "../src/db/client.js";
import type { RiskLevel } from "../src/db/schema.js";
import { findSecretMaterial } from "../src/domain/secret-redaction.js";
import {
  LIVE_CASE_CATALOG,
  LIVE_DOMAINS,
  LiveAcceptanceError,
  assertCanonicalPublicTransactionReference,
  computeLiveConfigurationDigest,
  computeRollbackBindingDigest,
  confirmNormalReservation,
  confirmTokenReservation,
  createInitialLiveLedger,
  parsePrivateLiveLedger,
  recordTokenQuoteObservation,
  reserveNormalBudget,
  reserveTokenBudget,
  revalidateTokenBudget,
  type ExternalPrerequisiteCode,
  type LiveChainId,
  type LiveDomain,
  type LiveConfigurationSnapshot,
  type LiveStopReason,
  type PrivateLiveCase,
  type PrivateLiveLedger,
  type RollbackSnapshot,
  type TokenRevalidationInput
} from "../src/domain/live-acceptance.js";

const privateLedgerMode = 0o600;
const maxPrivateLedgerBytes = 1_048_576;
const maxPrivateLedgerDepth = 24;

export type LiveLedgerErrorCode =
  | "LIVE_LEDGER_PATH_INVALID"
  | "LIVE_LEDGER_PERMISSION_INVALID"
  | "LIVE_LEDGER_TYPE_INVALID"
  | "LIVE_LEDGER_FORMAT_INVALID"
  | "LIVE_LEDGER_IO";

export class LiveLedgerError extends Error {
  readonly code: LiveLedgerErrorCode;
  readonly traceId: string;

  constructor(code: LiveLedgerErrorCode, message: string, traceId: string) {
    super(message);
    this.name = "LiveLedgerError";
    this.code = code;
    this.traceId = traceId;
  }
}

export interface PrivateLedgerRepository {
  create(ledger: PrivateLiveLedger): Promise<void>;
  load(): Promise<PrivateLiveLedger>;
  save(ledger: PrivateLiveLedger): Promise<void>;
}

export interface LiveExecutionCase {
  readonly caseId: string;
  readonly chainId: LiveChainId;
  readonly domain: LiveDomain;
  readonly contract: string;
  readonly method: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeCapRaw: string;
  readonly operatorCaseCapRaw: string;
  readonly publicValueCapRaw?: string | undefined;
  readonly publicValueSymbol?: string | undefined;
  readonly publicValueDecimals?: number | undefined;
  readonly expiresAt: string;
  readonly risk: RiskLevel;
  readonly payloadHash: string;
  readonly verifyDuplicateSend?: boolean | undefined;
  readonly preparePath?: string | undefined;
  readonly sendPath?: string | undefined;
  readonly prepareBody?: Readonly<Record<string, unknown>> | undefined;
}

export interface ReviewedLiveCasePlan {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly revision: string;
  readonly targetChain: "tDVV";
  readonly normalCapRaw: string;
  readonly approvalProvider: "LOCAL";
  readonly decisionOwner: string;
  readonly intentOwner: string;
  readonly cases: readonly LiveExecutionCase[];
}

export interface LiveAcceptanceRequest {
  readonly execute: boolean;
  readonly runId?: string | undefined;
  readonly revision?: string | undefined;
  readonly targetChain?: "tDVV" | undefined;
  readonly rollbackSnapshot?: RollbackSnapshot | undefined;
  readonly normalCapRaw?: string | undefined;
  readonly localHumanAcknowledged?: boolean | undefined;
  readonly mobileDeliveryUnusedAcknowledged?: boolean | undefined;
  readonly approvalProvider?: "LOCAL" | "NYXID" | undefined;
  readonly decisionOwner?: string | undefined;
  readonly intentOwner?: string | undefined;
  readonly cases?: readonly LiveExecutionCase[] | undefined;
  readonly abortSignal?: AbortSignal | undefined;
}

export interface LiveImmutablePreview {
  readonly caseId: string;
  readonly chainId: LiveChainId;
  readonly domain: LiveDomain;
  readonly contract: string;
  readonly method: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeCapRaw: string;
  readonly expiresAt: string;
  readonly risk: RiskLevel;
  readonly payloadHash: string;
  readonly publicValueCapRaw?: string | undefined;
  readonly publicValueSymbol?: string | undefined;
  readonly publicValueDecimals?: number | undefined;
}

export interface LiveRuntimeBoundary {
  readPreflight(): Promise<{
    readonly readiness: "READY" | "DEGRADED";
    readonly unknownDispatchCount: number;
    readonly secretFindings: number;
  }>;
  readConfiguration(): Promise<{
    readonly gatewayWriteMode: "disabled" | "enabled";
    readonly enabledDomains: readonly LiveDomain[];
    readonly approvalProvider: "LOCAL" | "NYXID";
  }>;
  readCaseGate(caseId: string): Promise<
    | { readonly status: "READY" }
    | { readonly status: "BLOCKED_EXTERNAL"; readonly prerequisiteCode: ExternalPrerequisiteCode }
  >;
  readTokenQuote(caseId: string): Promise<TokenRevalidationInput | undefined>;
  setDomain(domain: LiveDomain, enabled: boolean): Promise<void>;
  prepare(input: LiveImmutablePreview): Promise<{
    readonly prepareId: string;
    readonly preview: LiveImmutablePreview;
  }>;
  requestLocalApproval(input: {
    readonly prepareId: string;
    readonly preview: LiveImmutablePreview;
    readonly intentOwner: string;
    readonly abortSignal?: AbortSignal | undefined;
  }): Promise<{
    readonly approved: boolean;
    readonly decisionOwner: string;
    readonly provider: "LOCAL";
  }>;
  sendPrepared(body: { readonly prepareId: string }): Promise<{
    readonly prepareId: string;
    readonly status: "IN_PROGRESS" | "CONFIRMED";
  }>;
  reconcile(input: { readonly prepareId: string; readonly caseId: string }): Promise<
    | {
        readonly status: "CONFIRMED";
        readonly confirmationId: string;
        readonly transactionReference: string;
        readonly valueRaw: string;
        readonly allowanceRaw: string;
        readonly feeRaw: string;
        readonly effectCount: number;
        readonly publicValueRaw?: string | undefined;
        readonly publicValueSymbol?: string | undefined;
        readonly publicValueDecimals?: number | undefined;
      }
    | { readonly status: "FAILED" | "UNKNOWN" | "PENDING" }
  >;
  rollbackToSafeDefaults(): Promise<void>;
}

export interface LiveClock {
  now(): Date;
  sleep(milliseconds: number): Promise<void>;
}

export interface LiveRuntimeSession {
  readonly runtime: LiveRuntimeBoundary;
  close(): Promise<void>;
}

export interface LiveCliComposition {
  readonly repositoryRoot: string;
  readonly clock: LiveClock;
  loadCasePlan(path: string): Promise<ReviewedLiveCasePlan>;
  composeRuntime(plan: ReviewedLiveCasePlan): Promise<LiveRuntimeSession>;
}

export interface GatewayLiveCompositionDependencies {
  loadConfig(input: NodeJS.ProcessEnv): RuntimeConfig;
  openRepositoryBundle(): Promise<RepositoryBundle>;
  buildGatewayApp(input: {
    readonly runtimeConfig: RuntimeConfig;
    readonly repositoryBundle: RepositoryBundle;
  }): ReturnType<typeof buildApp>;
}

export interface LiveRunnerResult {
  readonly mode: "PREFLIGHT" | "STOPPED" | "COMPLETE";
  readonly exitCode: 0 | 1;
  readonly rollbackVerified: boolean;
}

interface PrivateLedgerRepositoryOptions {
  readonly ledgerPath: string;
  readonly repositoryRoot: string;
  readonly traceId?: string;
}

export function createPrivateLedgerRepository(
  options: PrivateLedgerRepositoryOptions
): PrivateLedgerRepository {
  const traceId = options.traceId ?? `live-ledger-${randomUUID()}`;
  if (!isAbsolute(options.ledgerPath) || !isAbsolute(options.repositoryRoot)) {
    throw ledgerError("LIVE_LEDGER_PATH_INVALID", "Private ledger requires absolute paths", traceId);
  }
  const ledgerPath = resolve(options.ledgerPath);
  const repositoryRoot = resolve(options.repositoryRoot);
  if (isWithin(repositoryRoot, ledgerPath)) {
    throw ledgerError(
      "LIVE_LEDGER_PATH_INVALID",
      "Private ledger must be outside the repository",
      traceId
    );
  }

  return {
    async create(ledger) {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      try {
        await lstat(ledgerPath);
        throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger target already exists", traceId);
      } catch (error) {
        if (error instanceof LiveLedgerError) throw error;
        if (!isNodeError(error) || error.code !== "ENOENT") throw ioError(error, traceId);
      }
      await atomicPersist(ledgerPath, parsePrivateLiveLedger(ledger), traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
    },

    async load() {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      return readPrivateLedger(ledgerPath, traceId);
    },

    async save(ledger) {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
      const validated = parsePrivateLiveLedger(ledger);
      await atomicPersist(ledgerPath, validated, traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
    }
  };
}

export interface LiveAcceptanceCliArguments {
  readonly execute: boolean;
  readonly ledgerPath?: string | undefined;
  readonly casePlanPath?: string | undefined;
  readonly localHumanAcknowledged: boolean;
  readonly mobileDeliveryUnusedAcknowledged: boolean;
}

export function parseLiveAcceptanceArgs(args: readonly string[]): LiveAcceptanceCliArguments {
  if (args.length === 0) {
    return { execute: false, localHumanAcknowledged: false, mobileDeliveryUnusedAcknowledged: false };
  }
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--") continue;
    if (argument === "--execute" || argument === "--ack-local-owner" || argument === "--ack-no-mobile") {
      switches.add(argument);
      continue;
    }
    if (argument === undefined || !argument.startsWith("--")) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Live runner arguments are invalid", "live-cli");
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Live runner argument value is missing", "live-cli");
    }
    values.set(argument, value);
    index += 1;
  }
  const allowed = new Set(["--ledger", "--case-plan"]);
  if ([...values.keys()].some((key) => !allowed.has(key))) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Live runner contains an unknown argument", "live-cli");
  }
  return {
    execute: switches.has("--execute"),
    ...(values.get("--ledger") === undefined ? {} : { ledgerPath: values.get("--ledger") }),
    ...(values.get("--case-plan") === undefined ? {} : { casePlanPath: values.get("--case-plan") }),
    localHumanAcknowledged: switches.has("--ack-local-owner"),
    mobileDeliveryUnusedAcknowledged: switches.has("--ack-no-mobile")
  };
}

export const LIVE_ACCEPTANCE_HELP = [
  "Live acceptance runner",
  "Read-only preflight is the default; it performs zero prepare/send/broadcast calls.",
  "--execute is an explicit write opt-in and still requires all current run acknowledgements/caps.",
  "Execution requires --ledger ABSOLUTE_OUTSIDE_REPO and --case-plan REVIEWED_CLOSED_JSON.",
  "The private ledger must use an absolute path outside the repository with exact Unix mode 0600.",
  "Mobile delivery remains unused; approval must be LOCAL and made by the same intent owner.",
  "Library execution additionally requires a reviewed closed case plan and injected Gateway runtime boundary."
].join("\n");

const gatewayRoutesByCaseId: Readonly<Record<string, { readonly prepare: string; readonly send: string }>> = Object.freeze({
  "CORE-01": { prepare: "/transfers/prepare", send: "/transfers/send" },
  "CORE-02": { prepare: "/contracts/write/prepare", send: "/contracts/write/send" },
  "AWAKEN-01": { prepare: "/defi/awaken/swaps/prepare", send: "/defi/awaken/swaps/send" },
  "DAO-01": { prepare: "/dao/proposals/prepare", send: "/dao/proposals/send" },
  "DAO-02": { prepare: "/dao/votes/prepare", send: "/dao/votes/send" },
  "NFT-01": { prepare: "/nfts/collections/prepare", send: "/nfts/collections/send" },
  "NFT-02": { prepare: "/nfts/items/prepare", send: "/nfts/items/send" },
  "NFT-03": { prepare: "/nfts/listings/prepare", send: "/nfts/listings/send" },
  "NFT-04": { prepare: "/nfts/purchases/prepare", send: "/nfts/purchases/send" },
  "NFT-05": { prepare: "/nfts/transfers/prepare", send: "/nfts/transfers/send" }
});

const productionGatewayCompositionDependencies: GatewayLiveCompositionDependencies = {
  loadConfig: (input) => loadRuntimeConfig(input),
  openRepositoryBundle: () => bootstrapRepositoryBundle(),
  buildGatewayApp: (input) => buildApp(input)
};

export function createDefaultLiveCliComposition(
  dependencies: GatewayLiveCompositionDependencies = productionGatewayCompositionDependencies
): LiveCliComposition {
  const clock = systemLiveClock;
  return {
    repositoryRoot: process.cwd(),
    clock,
    loadCasePlan: loadReviewedCasePlan,
    composeRuntime: (plan) => composeGatewayLiveRuntime(plan, clock, dependencies)
  };
}

export async function loadReviewedCasePlan(path: string): Promise<ReviewedLiveCasePlan> {
  if (!isAbsolute(path)) {
    throw ledgerError("LIVE_LEDGER_PATH_INVALID", "Reviewed case plan path must be absolute", "live-case-plan");
  }
  const metadata = await lstat(path).catch(() => undefined);
  if (metadata === undefined || !metadata.isFile() || metadata.isSymbolicLink() || metadata.size > maxPrivateLedgerBytes) {
    throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Reviewed case plan must be a bounded regular file", "live-case-plan");
  }
  let source: unknown;
  try {
    source = JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan JSON is invalid", "live-case-plan");
  }
  return parseReviewedCasePlan(source);
}

export function parseReviewedCasePlan(source: unknown): ReviewedLiveCasePlan {
  const root = planRecord(source, "case plan");
  assertPlanKeys(root, [
    "schemaVersion", "runId", "revision", "targetChain", "normalCapRaw",
    "approvalProvider", "decisionOwner", "intentOwner", "cases"
  ]);
  if (root.schemaVersion !== 1 || root.targetChain !== "tDVV" || root.approvalProvider !== "LOCAL") {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan has unsupported control values", "live-case-plan");
  }
  const casesValue = root.cases;
  if (!Array.isArray(casesValue) || casesValue.length === 0 || casesValue.length > LIVE_CASE_CATALOG.length) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan requires a bounded case list", "live-case-plan");
  }
  const cases = casesValue.map(parseReviewedExecutionCase);
  if (new Set(cases.map(({ caseId }) => caseId)).size !== cases.length) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan case IDs must be unique", "live-case-plan");
  }
  const plan: ReviewedLiveCasePlan = {
    schemaVersion: 1,
    runId: planIdentifier(root.runId, "run ID"),
    revision: planString(root.revision, "revision"),
    targetChain: "tDVV",
    normalCapRaw: planRaw(root.normalCapRaw, "normal cap"),
    approvalProvider: "LOCAL",
    decisionOwner: planIdentifier(root.decisionOwner, "decision owner"),
    intentOwner: planIdentifier(root.intentOwner, "intent owner"),
    cases
  };
  if (
    !/^[0-9a-f]{7,40}$/u.test(plan.revision) ||
    BigInt(plan.normalCapRaw) <= 0n ||
    BigInt(plan.normalCapRaw) > 200_000_000n ||
    plan.decisionOwner !== plan.intentOwner
  ) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan control bounds are invalid", "live-case-plan");
  }
  return plan;
}

function parseReviewedExecutionCase(value: unknown): LiveExecutionCase {
  const record = planRecord(value, "execution case");
  const caseId = planString(record.caseId, "case ID");
  const descriptor = LIVE_CASE_CATALOG.find((entry) => entry.caseId === caseId);
  if (descriptor?.classification === "READ") {
    assertPlanKeys(record, [
      "caseId", "chainId", "domain", "contract", "method", "expiresAt", "risk", "payloadHash"
    ]);
    const readCase: LiveExecutionCase = {
      caseId,
      chainId: record.chainId === "AELF" ? "AELF" : record.chainId === "tDVV" ? "tDVV" : "n/a",
      domain: LIVE_DOMAINS.includes(record.domain as LiveDomain) ? record.domain as LiveDomain : "CORE",
      contract: planString(record.contract, "contract"),
      method: planString(record.method, "method"),
      valueRaw: "0",
      allowanceRaw: "0",
      feeCapRaw: "0",
      operatorCaseCapRaw: "0",
      expiresAt: planString(record.expiresAt, "expiry"),
      risk: planRisk(record.risk),
      payloadHash: planString(record.payloadHash, "payload hash")
    };
    if (readCase.chainId !== descriptor.chainId || readCase.domain !== descriptor.domain) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed read case metadata drifted from the catalog", "live-case-plan");
    }
    return readCase;
  }
  assertPlanKeys(record, [
    "caseId", "chainId", "domain", "contract", "method", "valueRaw", "allowanceRaw",
    "feeCapRaw", "operatorCaseCapRaw", "expiresAt", "risk", "payloadHash",
    "preparePath", "sendPath", "prepareBody"
  ], ["publicValueCapRaw", "publicValueSymbol", "publicValueDecimals", "verifyDuplicateSend"]);
  const routes = gatewayRoutesByCaseId[caseId];
  if (descriptor === undefined || descriptor.classification !== "WRITE" || routes === undefined) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan contains an unsupported case", "live-case-plan");
  }
  const preparePath = planString(record.preparePath, "prepare path");
  const sendPath = planString(record.sendPath, "send path");
  if (preparePath !== routes.prepare || sendPath !== routes.send) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan route does not match the closed case catalog", "live-case-plan");
  }
  const prepareBody = planRecord(record.prepareBody, "prepare body");
  if (Buffer.byteLength(JSON.stringify(prepareBody), "utf8") > 65_536) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed prepare body exceeds its private bound", "live-case-plan");
  }
  const result: LiveExecutionCase = {
    caseId,
    chainId: record.chainId === "AELF" ? "AELF" : record.chainId === "tDVV" ? "tDVV" : "n/a",
    domain: LIVE_DOMAINS.includes(record.domain as LiveDomain) ? record.domain as LiveDomain : "CORE",
    contract: planString(record.contract, "contract"),
    method: planString(record.method, "method"),
    valueRaw: planRaw(record.valueRaw, "value"),
    allowanceRaw: planRaw(record.allowanceRaw, "allowance"),
    feeCapRaw: planRaw(record.feeCapRaw, "fee cap"),
    operatorCaseCapRaw: planRaw(record.operatorCaseCapRaw, "operator case cap"),
    expiresAt: planString(record.expiresAt, "expiry"),
    risk: planRisk(record.risk),
    payloadHash: planString(record.payloadHash, "payload hash"),
    preparePath,
    sendPath,
    prepareBody,
    ...(record.verifyDuplicateSend === undefined ? {} : { verifyDuplicateSend: record.verifyDuplicateSend === true }),
    ...(record.publicValueCapRaw === undefined ? {} : {
      publicValueCapRaw: planRaw(record.publicValueCapRaw, "public value cap"),
      publicValueSymbol: planString(record.publicValueSymbol, "public value symbol"),
      publicValueDecimals: planInteger(record.publicValueDecimals, "public value decimals")
    })
  };
  if (result.chainId !== descriptor.chainId || result.domain !== descriptor.domain) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan case metadata drifted from the catalog", "live-case-plan");
  }
  return result;
}

function planRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", `${label} must be an object`, "live-case-plan");
  }
  return value as Record<string, unknown>;
}

function assertPlanKeys(record: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void {
  const allowed = new Set([...required, ...optional]);
  if (required.some((key) => !(key in record)) || Object.keys(record).some((key) => !allowed.has(key))) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed case plan contains missing or unknown fields", "live-case-plan");
  }
}

function planString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", `Reviewed ${label} is invalid`, "live-case-plan");
  }
  return value;
}

function planIdentifier(value: unknown, label: string): string {
  const result = planString(value, label);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(result)) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", `Reviewed ${label} is invalid`, "live-case-plan");
  }
  return result;
}

function planRaw(value: unknown, label: string): string {
  const result = planString(value, label);
  if (!/^(0|[1-9][0-9]*)$/u.test(result) || BigInt(result) > 9_223_372_036_854_775_807n) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", `Reviewed ${label} is invalid`, "live-case-plan");
  }
  return result;
}

function planInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", `Reviewed ${label} is invalid`, "live-case-plan");
  }
  return value as number;
}

function planRisk(value: unknown): RiskLevel {
  if (value !== "LOW" && value !== "MEDIUM" && value !== "HIGH" && value !== "CRITICAL" && value !== "FORBIDDEN") {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed risk is invalid", "live-case-plan");
  }
  return value;
}

async function composeGatewayLiveRuntime(
  plan: ReviewedLiveCasePlan,
  clock: LiveClock,
  dependencies: GatewayLiveCompositionDependencies
): Promise<LiveRuntimeSession> {
  const baseConfig = dependencies.loadConfig(process.env);
  assertCompositionIdentity(baseConfig, plan.intentOwner);
  const repositoryBundle = await dependencies.openRepositoryBundle();
  let currentConfig = baseConfig;
  let activeDomain = enabledDomainsFromConfig(currentConfig)[0] ?? null;
  let initialApp: Awaited<ReturnType<typeof buildApp>> | undefined;
  try {
    initialApp = await dependencies.buildGatewayApp({ runtimeConfig: currentConfig, repositoryBundle });
    await initialApp.ready();
  } catch (error) {
    await Promise.allSettled([
      ...(initialApp === undefined ? [] : [initialApp.close()]),
      repositoryBundle.close()
    ]);
    throw error;
  }
  if (initialApp === undefined) {
    await repositoryBundle.close().catch(() => undefined);
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Gateway composition did not return an application");
  }
  let app = initialApp;
  const preparedCases = new Map<string, {
    readonly executionCase: LiveExecutionCase;
    readonly approvalId: string;
    readonly preview: LiveImmutablePreview;
  }>();
  const headers = compositionHeaders(baseConfig, plan.intentOwner);

  const injectGateway = async (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>
  ): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> => {
    const response = await app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    const body = planRecord(response.json() as unknown, "Gateway response");
    return { statusCode: response.statusCode, body };
  };

  const injectJson = async (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>
  ): Promise<Record<string, unknown>> => {
    const response = await injectGateway(method, url, payload);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new LiveAcceptanceError(
        "LIVE_LEDGER_FORMAT_INVALID",
        `Gateway service boundary rejected ${method} ${url} with status ${response.statusCode}`
      );
    }
    return response.body;
  };

  const rebuild = async (domain: LiveDomain | null): Promise<void> => {
    await app.close();
    currentConfig = runtimeConfigForDomain(baseConfig, domain, plan);
    app = await dependencies.buildGatewayApp({ runtimeConfig: currentConfig, repositoryBundle });
    await app.ready();
    activeDomain = domain;
  };

  const runtime: LiveRuntimeBoundary = {
    async readPreflight() {
      const readiness = await injectJson("GET", "/admin/operator-readiness");
      return projectOperationalPreflight(readiness);
    },
    async readConfiguration() {
      return configurationFromRuntime(currentConfig);
    },
    async readCaseGate(caseId) {
      const executionCase = plan.cases.find((entry) => entry.caseId === caseId);
      if (executionCase === undefined) {
        return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "FIXTURE" };
      }
      const readiness = await injectJson("GET", "/admin/operator-readiness");
      const providerGap = caseProviderGap(readiness, executionCase);
      if (providerGap !== undefined) {
        return { status: "BLOCKED_EXTERNAL", prerequisiteCode: providerGap };
      }
      if (executionCase.caseId !== "CORE-01") {
        return {
          status: "BLOCKED_EXTERNAL",
          prerequisiteCode: unavailableTypedCaseFact(executionCase)
        };
      }
      return await readCoreTransferGate({ executionCase, injectGateway });
    },
    async readTokenQuote() {
      // No raw provider payload is interpreted here. Token execution remains blocked until
      // an existing typed Gateway quote service supplies a current observation.
      return undefined;
    },
    async setDomain(domain, enabled) {
      if (enabled && activeDomain !== null && activeDomain !== domain) {
        throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Only one live domain may be enabled");
      }
      await rebuild(enabled ? domain : null);
    },
    async prepare(input) {
      const executionCase = plan.cases.find(({ caseId }) => caseId === input.caseId);
      if (
        executionCase?.preparePath === undefined ||
        executionCase.prepareBody === undefined ||
        activeDomain !== executionCase.domain
      ) {
        throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed prepare route is unavailable");
      }
      const response = await injectJson("POST", executionCase.preparePath, executionCase.prepareBody);
      const prepareId = planIdentifier(response.prepareId, "Gateway prepare ID");
      const approvalId = planIdentifier(response.approvalId, "Gateway approval ID");
      const preview = projectGatewayImmutablePreview(response.preview, executionCase);
      if (!reviewedPreviewAccepts(preview, input)) {
        throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Gateway immutable preview drifted from reviewed plan");
      }
      preparedCases.set(prepareId, { executionCase, approvalId, preview });
      return { prepareId, preview };
    },
    async requestLocalApproval(input) {
      const prepared = preparedCases.get(input.prepareId);
      if (
        prepared === undefined ||
        input.intentOwner !== plan.intentOwner ||
        !samePreview(input.preview, prepared.preview)
      ) {
        return { approved: false, decisionOwner: plan.intentOwner, provider: "LOCAL" };
      }
      const pollIntervalMs = Math.max(250, Math.min(baseConfig.approval.pollIntervalMs, 5_000));
      for (let attempt = 0; attempt < 300; attempt += 1) {
        if (isAborted(input.abortSignal) || activeDomain === null) {
          return { approved: false, decisionOwner: plan.intentOwner, provider: "LOCAL" };
        }
        const approval = await injectJson("GET", `/approvals/${encodeURIComponent(prepared.approvalId)}`);
        if (isAborted(input.abortSignal)) {
          return { approved: false, decisionOwner: plan.intentOwner, provider: "LOCAL" };
        }
        if (approval.status === "APPROVED" && approval.provider === "LOCAL") {
          return { approved: true, decisionOwner: plan.intentOwner, provider: "LOCAL" };
        }
        if (approval.status === "DENIED" || approval.status === "EXPIRED") {
          return { approved: false, decisionOwner: plan.intentOwner, provider: "LOCAL" };
        }
        await clock.sleep(pollIntervalMs);
        if (isAborted(input.abortSignal)) {
          return { approved: false, decisionOwner: plan.intentOwner, provider: "LOCAL" };
        }
      }
      return { approved: false, decisionOwner: plan.intentOwner, provider: "LOCAL" };
    },
    async sendPrepared(body) {
      const prepared = preparedCases.get(body.prepareId);
      if (prepared?.executionCase.sendPath === undefined) {
        throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Reviewed send route is unavailable");
      }
      const response = await injectJson("POST", prepared.executionCase.sendPath, { prepareId: body.prepareId });
      if (response.prepareId !== body.prepareId || typeof response.status !== "string") {
        throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Gateway send response is invalid");
      }
      return {
        prepareId: body.prepareId,
        status: response.status === "CONFIRMED" ? "CONFIRMED" : "IN_PROGRESS"
      };
    },
    async reconcile({ prepareId, caseId }) {
      return await reconcileDurableGatewayObservation({
        prepareId,
        caseId,
        owner: plan.intentOwner,
        plan,
        repositoryBundle,
        injectJson
      });
    },
    async rollbackToSafeDefaults() {
      await rebuild(null);
    }
  };

  return {
    runtime,
    async close() {
      const results = await Promise.allSettled([app.close(), repositoryBundle.close()]);
      const failures = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failures.length === 1) throw failures[0]?.reason;
      if (failures.length > 1) throw new AggregateError(failures.map(({ reason }) => reason), "Live runtime shutdown failed");
    }
  };
}

function projectOperationalPreflight(readiness: Record<string, unknown>): Awaited<ReturnType<LiveRuntimeBoundary["readPreflight"]>> {
  const dispatch = optionalRecord(readiness.dispatch);
  const unknownDispatchCount = typeof dispatch?.unknownCount === "number" &&
    Number.isSafeInteger(dispatch.unknownCount) && dispatch.unknownCount >= 0
    ? dispatch.unknownCount
    : 1;
  const operationalComponents = ["storage", "audit", "identity"]
    .map((key) => optionalRecord(readiness[key]));
  const operationalReady = operationalComponents.every((component) => component?.status === "ready");
  return {
    readiness: operationalReady ? "READY" : "DEGRADED",
    unknownDispatchCount,
    secretFindings: findSecretMaterial(readiness).length
  };
}

function caseProviderGap(
  readiness: Record<string, unknown>,
  executionCase: LiveExecutionCase
): ExternalPrerequisiteCode | undefined {
  const nodes = optionalRecord(readiness.nodes);
  const chains = optionalRecord(nodes?.chains);
  const chain = optionalRecord(chains?.[executionCase.chainId]);
  if (executionCase.chainId !== "n/a" && (
    nodes?.status !== "ready" ||
    chain?.configured !== true ||
    chain.status !== "ready"
  )) {
    return "ENDPOINT";
  }
  const catalog = optionalRecord(readiness.catalog);
  if (catalog?.status !== "ready" || catalog.forbiddenOperationIdsPresent !== 0) {
    return "FIXTURE";
  }
  if (executionCase.domain === "CORE") {
    const eoa = optionalRecord(readiness.eoa);
    const worker = optionalRecord(readiness.worker);
    return eoa?.configured === true && eoa.providerMode === "real" && eoa.status === "ready" &&
      worker?.configured === true && worker.healthy === true && worker.status === "ready"
      ? undefined
      : "ENDPOINT";
  }
  const domainProviders = optionalRecord(readiness.domainProviders);
  const providerName = executionCase.domain === "AWAKEN"
    ? "awaken"
    : executionCase.domain === "DAO"
      ? "tomorrowDao"
      : executionCase.domain === "NFT" || executionCase.domain === "TOKEN"
        ? "eforest"
        : undefined;
  if (providerName === undefined) return "ENDPOINT";
  const provider = optionalRecord(domainProviders?.[providerName]);
  const read = optionalRecord(provider?.read);
  const prepare = optionalRecord(provider?.prepare);
  const send = optionalRecord(provider?.send);
  return provider?.enabled === true &&
    read?.configured === true && read.status === "ready" &&
    prepare?.configured === true && prepare.status === "ready" &&
    send?.configured === true && send.status === "ready"
    ? undefined
    : "ENDPOINT";
}

function unavailableTypedCaseFact(executionCase: LiveExecutionCase): ExternalPrerequisiteCode {
  if (executionCase.caseId.startsWith("TOKEN-")) return "STABLE_QUOTE";
  if (executionCase.domain === "AWAKEN") return "LIQUIDITY";
  if (executionCase.domain === "DAO") return "AUTHORITY";
  if (executionCase.domain === "NFT") return "FIXTURE";
  return "FIXTURE";
}

async function readCoreTransferGate(input: {
  readonly executionCase: LiveExecutionCase;
  readonly injectGateway: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>
  ) => Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }>;
}): Promise<Awaited<ReturnType<LiveRuntimeBoundary["readCaseGate"]>>> {
  const executionCase = input.executionCase;
  if (
    executionCase.chainId !== "tDVV" ||
    executionCase.domain !== "CORE" ||
    executionCase.contract !== "AElf.ContractNames.Token" ||
    executionCase.method !== "Transfer" ||
    executionCase.allowanceRaw !== "0" ||
    executionCase.preparePath !== "/transfers/prepare"
  ) {
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "FIXTURE" };
  }
  const body = optionalRecord(executionCase.prepareBody);
  if (body === undefined || body.chainId !== "tDVV") {
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "FIXTURE" };
  }
  if (body.symbol !== "ELF") {
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "ASSET" };
  }
  if (typeof body.fromWalletId !== "string" || body.fromWalletId.length === 0 || body.fromWalletId.length > 128) {
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "AUTHORITY" };
  }
  if (typeof body.amount !== "string" || decimalElfToRaw(body.amount) !== executionCase.valueRaw) {
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "FIXTURE" };
  }
  const query = new URLSearchParams({
    walletId: body.fromWalletId,
    symbol: "ELF",
    chainId: "tDVV"
  });
  const balance = await input.injectGateway("GET", `/balances?${query.toString()}`);
  if (balance.statusCode < 200 || balance.statusCode >= 300) {
    if (balance.statusCode === 404 || balance.statusCode === 403) {
      return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "AUTHORITY" };
    }
    if (balance.statusCode === 409) {
      return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "BALANCE" };
    }
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "ENDPOINT" };
  }
  if (
    findSecretMaterial(balance.body).length !== 0 ||
    balance.body.chainId !== "tDVV" ||
    balance.body.symbol !== "ELF" ||
    balance.body.decimals !== 8 ||
    typeof balance.body.rawAmount !== "string" ||
    !isRawAmount(balance.body.rawAmount)
  ) {
    return { status: "BLOCKED_EXTERNAL", prerequisiteCode: "ASSET" };
  }
  const required = BigInt(executionCase.valueRaw) + BigInt(executionCase.allowanceRaw) + BigInt(executionCase.feeCapRaw);
  return BigInt(balance.body.rawAmount) >= required
    ? { status: "READY" }
    : { status: "BLOCKED_EXTERNAL", prerequisiteCode: "BALANCE" };
}

function projectGatewayImmutablePreview(value: unknown, executionCase: LiveExecutionCase): LiveImmutablePreview {
  const preview = planRecord(value, "Gateway immutable preview");
  const summary = planRecord(preview.summary, "Gateway immutable preview summary");
  if (executionCase.caseId !== "CORE-01" || preview.operation !== "TRANSFER") {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Gateway preview operation lacks a typed live projection");
  }
  const estimatedFee = planRecord(summary.estimatedFee, "Gateway immutable fee");
  if (summary.symbol !== "ELF" || estimatedFee.symbol !== "ELF" || estimatedFee.decimals !== 8) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Gateway immutable preview asset unit is invalid");
  }
  return {
    caseId: executionCase.caseId,
    chainId: preview.chainId === "tDVV" ? "tDVV" : preview.chainId === "AELF" ? "AELF" : "n/a",
    domain: "CORE",
    contract: "AElf.ContractNames.Token",
    method: "Transfer",
    valueRaw: planRaw(summary.rawAmount, "Gateway immutable value"),
    allowanceRaw: "0",
    feeCapRaw: planRaw(estimatedFee.rawAmount, "Gateway immutable fee"),
    expiresAt: planString(preview.expiresAt, "Gateway immutable expiry"),
    risk: planRisk(preview.riskLevel),
    payloadHash: planString(preview.payloadHash, "Gateway immutable payload hash")
  };
}

function reviewedPreviewAccepts(actual: LiveImmutablePreview, reviewed: LiveImmutablePreview): boolean {
  if (
    actual.caseId !== reviewed.caseId ||
    actual.chainId !== reviewed.chainId ||
    actual.domain !== reviewed.domain ||
    actual.contract !== reviewed.contract ||
    actual.method !== reviewed.method ||
    actual.valueRaw !== reviewed.valueRaw ||
    actual.allowanceRaw !== reviewed.allowanceRaw ||
    actual.expiresAt !== reviewed.expiresAt ||
    actual.risk !== reviewed.risk ||
    actual.payloadHash !== reviewed.payloadHash ||
    actual.publicValueCapRaw !== reviewed.publicValueCapRaw ||
    actual.publicValueSymbol !== reviewed.publicValueSymbol ||
    actual.publicValueDecimals !== reviewed.publicValueDecimals
  ) {
    return false;
  }
  return isRawAmount(actual.feeCapRaw) && isRawAmount(reviewed.feeCapRaw) &&
    BigInt(actual.feeCapRaw) <= BigInt(reviewed.feeCapRaw);
}

async function reconcileDurableGatewayObservation(input: {
  readonly prepareId: string;
  readonly caseId: string;
  readonly owner: string;
  readonly plan: ReviewedLiveCasePlan;
  readonly repositoryBundle: RepositoryBundle;
  readonly injectJson: (method: "GET" | "POST", url: string) => Promise<Record<string, unknown>>;
}): Promise<Awaited<ReturnType<LiveRuntimeBoundary["reconcile"]>>> {
  const executionCase = input.plan.cases.find(({ caseId }) => caseId === input.caseId);
  if (executionCase === undefined || executionCase.caseId !== "CORE-01") return { status: "UNKNOWN" };
  try {
    const [intent, dispatch] = await Promise.all([
      input.repositoryBundle.txIntentRepository.getByOwner(input.owner, input.prepareId),
      input.repositoryBundle.txDispatchRepository.getByOwner(input.owner, input.prepareId)
    ]);
    if (intent === undefined || intent.operation !== "TRANSFER" || intent.chainId !== executionCase.chainId) {
      return { status: "UNKNOWN" };
    }
    if (intent.status === "FAILED") return { status: "FAILED" };
    if (dispatch?.state === "FAILED") return { status: "FAILED" };
    if (dispatch?.state === "UNKNOWN") return { status: "UNKNOWN" };
    if (
      intent.txId === null || intent.txId === undefined ||
      dispatch === undefined || dispatch.state !== "SUBMITTED" ||
      dispatch.txId === null || dispatch.txId === undefined
    ) {
      return { status: "PENDING" };
    }
    if (dispatch.txId !== intent.txId) return { status: "UNKNOWN" };
    const transaction = await input.injectJson(
      "GET",
      `/transactions/${encodeURIComponent(intent.txId)}?chainId=${encodeURIComponent(executionCase.chainId)}`
    );
    if (transaction.status === "FAILED") return { status: "FAILED" };
    if (transaction.status !== "CONFIRMED") return { status: "PENDING" };
    return parseConfirmedCoreTransfer(transaction, executionCase, intent.txId);
  } catch {
    return { status: "UNKNOWN" };
  }
}

function parseConfirmedCoreTransfer(
  transaction: Record<string, unknown>,
  executionCase: LiveExecutionCase,
  txId: string
): Extract<Awaited<ReturnType<LiveRuntimeBoundary["reconcile"]>>, { status: "CONFIRMED" }> {
  if (transaction.chainId !== executionCase.chainId || transaction.txId !== txId) {
    throw new Error("Public transaction binding mismatch");
  }
  const raw = unwrapProviderRecord(planRecord(transaction.rawDetails, "public transaction details"));
  const observedTransaction = variantRecord(raw, "Transaction", "transaction");
  const method = variantString(observedTransaction, "MethodName", "methodName");
  const params = variantString(observedTransaction, "Params", "params");
  if (method !== "Transfer" || params === undefined) throw new Error("Typed transfer observation is unavailable");
  if (requireSingleProtoString(params, 2) !== "ELF") throw new Error("Confirmed transfer asset is unavailable");
  const valueRaw = requireSingleProtoVarint(params, 3).toString();
  const logsValue = raw.Logs ?? raw.logs;
  if (!Array.isArray(logsValue)) throw new Error("Typed transfer logs are unavailable");
  const logs = logsValue.map((entry) => planRecord(entry, "public transaction log"));
  const transferLogs = logs.filter((log) => variantString(log, "Name", "name") === "Transferred");
  if (transferLogs.length === 0) throw new Error("Confirmed transfer effect is unavailable");
  for (const log of transferLogs) {
    const encoded = variantString(log, "NonIndexed", "nonIndexed");
    if (
      encoded === undefined ||
      requireSingleProtoString(encoded, 3) !== "ELF" ||
      requireSingleProtoVarint(encoded, 4).toString() !== valueRaw
    ) {
      throw new Error("Confirmed transfer effect does not match transaction input");
    }
  }
  const allowanceRaw = observedApprovedAllowance(logs).toString();
  const feeLogs = logs.filter((log) => variantString(log, "Name", "name") === "TransactionFeeCharged");
  if (feeLogs.length === 0) throw new Error("Confirmed fee observation is unavailable");
  let fee = 0n;
  for (const log of feeLogs) {
    const encoded = variantString(log, "NonIndexed", "nonIndexed");
    if (encoded === undefined || requireSingleProtoString(encoded, 1) !== "ELF") {
      throw new Error("Confirmed fee unit is unavailable");
    }
    fee = checkedRawAdd(fee, requireSingleProtoVarint(encoded, 2));
  }
  return {
    status: "CONFIRMED",
    confirmationId: txId,
    transactionReference: txId,
    valueRaw,
    allowanceRaw,
    feeRaw: fee.toString(),
    effectCount: transferLogs.length
  };
}

function observedApprovedAllowance(logs: readonly Record<string, unknown>[]): bigint {
  let allowance = 0n;
  for (const log of logs.filter((entry) => variantString(entry, "Name", "name") === "Approved")) {
    const encoded = variantString(log, "NonIndexed", "nonIndexed");
    if (encoded === undefined || requireSingleProtoString(encoded, 3) !== "ELF") {
      throw new Error("Confirmed allowance unit is unavailable");
    }
    allowance = checkedRawAdd(allowance, requireSingleProtoVarint(encoded, 4));
  }
  return allowance;
}

interface ProtoField {
  readonly field: number;
  readonly wire: number;
  readonly value: bigint | Buffer;
}

function parseProtoFields(encoded: string): ProtoField[] {
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded) || encoded.length % 4 !== 0) {
    throw new Error("Observed protobuf is not canonical base64");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded || bytes.length === 0 || bytes.length > 65_536) {
    throw new Error("Observed protobuf is invalid");
  }
  const fields: ProtoField[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const tag = readProtoVarint(bytes, offset);
    offset = tag.offset;
    const field = Number(tag.value >> 3n);
    const wire = Number(tag.value & 7n);
    if (field < 1) throw new Error("Observed protobuf field is invalid");
    if (wire === 0) {
      const scalar = readProtoVarint(bytes, offset);
      offset = scalar.offset;
      fields.push({ field, wire, value: scalar.value });
      continue;
    }
    if (wire === 2) {
      const length = readProtoVarint(bytes, offset);
      offset = length.offset;
      if (length.value > BigInt(bytes.length - offset)) throw new Error("Observed protobuf field is truncated");
      const end = offset + Number(length.value);
      fields.push({ field, wire, value: bytes.subarray(offset, end) });
      offset = end;
      continue;
    }
    throw new Error("Observed protobuf wire type is unsupported");
  }
  return fields;
}

function requireSingleProtoVarint(encoded: string, field: number): bigint {
  const matches = parseProtoFields(encoded).filter((entry) => entry.field === field && entry.wire === 0);
  if (matches.length !== 1 || typeof matches[0]?.value !== "bigint" || matches[0].value > 9_223_372_036_854_775_807n) {
    throw new Error("Observed protobuf integer is unavailable");
  }
  return matches[0].value;
}

function requireSingleProtoString(encoded: string, field: number): string {
  const matches = parseProtoFields(encoded).filter((entry) => entry.field === field && entry.wire === 2);
  if (matches.length !== 1 || !Buffer.isBuffer(matches[0]?.value)) {
    throw new Error("Observed protobuf text is unavailable");
  }
  const value = matches[0].value.toString("utf8");
  if (!/^[A-Z][A-Z0-9]{1,15}$/u.test(value)) throw new Error("Observed protobuf text is invalid");
  return value;
}

function readProtoVarint(bytes: Buffer, start: number): { readonly value: bigint; readonly offset: number } {
  let value = 0n;
  for (let index = 0; index < 10; index += 1) {
    const byte = bytes[start + index];
    if (byte === undefined) throw new Error("Observed protobuf varint is truncated");
    value |= BigInt(byte & 0x7f) << BigInt(index * 7);
    if ((byte & 0x80) === 0) return { value, offset: start + index + 1 };
  }
  throw new Error("Observed protobuf varint is oversized");
}

function unwrapProviderRecord(value: Record<string, unknown>): Record<string, unknown> {
  let current = value;
  for (let depth = 0; depth < 3; depth += 1) {
    const nested = optionalRecord(current.Data ?? current.data ?? current.Result ?? current.result);
    if (nested === undefined) break;
    current = nested;
  }
  return current;
}

function variantRecord(record: Record<string, unknown>, first: string, second: string): Record<string, unknown> {
  const value = optionalRecord(record[first] ?? record[second]);
  if (value === undefined) throw new Error("Observed public record is unavailable");
  return value;
}

function variantString(record: Record<string, unknown>, first: string, second: string): string | undefined {
  const value = record[first] ?? record[second];
  return typeof value === "string" ? value : undefined;
}

function optionalRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function decimalElfToRaw(value: string): string | undefined {
  if (!/^(0|[1-9][0-9]*)(?:[.][0-9]{1,8})?$/u.test(value)) return undefined;
  const [whole = "0", fraction = ""] = value.split(".");
  const raw = `${whole}${fraction.padEnd(8, "0")}`.replace(/^0+(?=[0-9])/u, "");
  return raw.length === 0 ? "0" : raw;
}

function isRawAmount(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/u.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
}

function checkedRawAdd(left: bigint, right: bigint): bigint {
  const result = left + right;
  if (result > 9_223_372_036_854_775_807n) throw new Error("Observed raw amount overflowed");
  return result;
}

function assertCompositionIdentity(config: RuntimeConfig, owner: string): void {
  if (config.gateway.gatewayBearerToken === undefined) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Gateway bearer authentication must be configured");
  }
  if (config.identity.mode === "trusted_headers" && !config.identity.adminSubjectIds.has(owner)) {
    throw new LiveAcceptanceError(
      "LIVE_LEDGER_FORMAT_INVALID",
      "LOCAL live owner must be the configured Gateway readiness administrator"
    );
  }
  if (
    config.identity.mode === "jwt" &&
    (process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN === undefined ||
      process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN === undefined)
  ) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Verified live identity credentials are unavailable");
  }
}

function compositionHeaders(config: RuntimeConfig, owner: string): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.gateway.gatewayBearerToken}`,
    accept: "application/json"
  };
  if (config.identity.mode === "trusted_headers") {
    headers["x-nyxid-user-id"] = owner;
    headers["x-nyxid-scopes"] = "gateway:admin";
    headers["x-nyxid-user-roles"] = "admin";
  } else {
    headers["x-nyxid-identity-token"] = process.env.LIVE_ACCEPTANCE_NYXID_IDENTITY_TOKEN!;
    headers["x-nyxid-delegation-token"] = process.env.LIVE_ACCEPTANCE_NYXID_DELEGATION_TOKEN!;
  }
  return headers;
}

function runtimeConfigForDomain(
  base: RuntimeConfig,
  domain: LiveDomain | null,
  plan: ReviewedLiveCasePlan
): RuntimeConfig {
  const next = structuredClone(base);
  next.writeMode = domain === null ? "disabled" : "enabled";
  next.approval = {
    ...next.approval,
    provider: domain === null ? "NYXID" : "LOCAL",
    requirePush: domain === null ? next.approval.requirePush : false
  };
  for (const provider of [next.domainProviders.awaken, next.domainProviders.tomorrowDao, next.domainProviders.eforest]) {
    provider.chains.AELF.writeEnabled = false;
    provider.chains.tDVV.writeEnabled = false;
  }
  const executionCase = domain === null ? undefined : plan.cases.find((entry) => entry.domain === domain);
  if (executionCase !== undefined && executionCase.chainId !== "n/a") {
    if (domain === "AWAKEN") next.domainProviders.awaken.chains[executionCase.chainId].writeEnabled = true;
    if (domain === "DAO") next.domainProviders.tomorrowDao.chains[executionCase.chainId].writeEnabled = true;
    if (domain === "NFT") next.domainProviders.eforest.chains[executionCase.chainId].writeEnabled = true;
  }
  return next;
}

function enabledDomainsFromConfig(config: RuntimeConfig): LiveDomain[] {
  if (config.writeMode !== "enabled") return [];
  const providerDomains: LiveDomain[] = [];
  if (Object.values(config.domainProviders.awaken.chains).some(({ writeEnabled }) => writeEnabled)) providerDomains.push("AWAKEN");
  if (Object.values(config.domainProviders.tomorrowDao.chains).some(({ writeEnabled }) => writeEnabled)) providerDomains.push("DAO");
  if (Object.values(config.domainProviders.eforest.chains).some(({ writeEnabled }) => writeEnabled)) providerDomains.push("NFT");
  return providerDomains.length === 0 ? ["CORE"] : [...new Set(providerDomains)];
}

function configurationFromRuntime(config: RuntimeConfig): LiveConfigurationSnapshot {
  return {
    gatewayWriteMode: config.writeMode,
    enabledDomains: enabledDomainsFromConfig(config),
    approvalProvider: config.approval.provider
  };
}

function safeRollbackSnapshot(): RollbackSnapshot {
  return {
    gatewayWriteMode: "disabled",
    approvalProvider: "NYXID",
    domainWriteFlags: LIVE_DOMAINS.map((domain) => ({ domain, enabled: false }))
  };
}

export async function runLiveAcceptanceCli(
  args: readonly string[],
  io: {
    readonly stdout: (message: string) => void;
    readonly stderr: (message: string) => void;
  },
  composition: LiveCliComposition = createDefaultLiveCliComposition()
): Promise<0 | 1> {
  if (args.length === 0 || args.includes("--help")) {
    io.stdout(LIVE_ACCEPTANCE_HELP);
    return 0;
  }
  try {
    const parsed = parseLiveAcceptanceArgs(args);
    io.stdout(LIVE_ACCEPTANCE_HELP);
    if (
      !parsed.execute ||
      !parsed.localHumanAcknowledged ||
      !parsed.mobileDeliveryUnusedAcknowledged
    ) {
      io.stdout("PREFLIGHT: missing execution acknowledgement; zero prepare/send/config writes performed.");
      return 0;
    }
    if (parsed.ledgerPath === undefined || parsed.casePlanPath === undefined) {
      throw ledgerError(
        "LIVE_LEDGER_FORMAT_INVALID",
        "Execute requires explicit ledger and reviewed case-plan paths",
        "live-cli"
      );
    }
    const plan = await composition.loadCasePlan(parsed.casePlanPath);
    const repository = createPrivateLedgerRepository({
      ledgerPath: parsed.ledgerPath,
      repositoryRoot: composition.repositoryRoot
    });
    const controller = new AbortController();
    const removeSignalHandlers = installLiveSignalHandlers(controller);
    let session: LiveRuntimeSession | undefined;
    try {
      session = await composition.composeRuntime(plan);
      const result = await runLiveAcceptance({
        request: {
          execute: true,
          runId: plan.runId,
          revision: plan.revision,
          targetChain: plan.targetChain,
          rollbackSnapshot: safeRollbackSnapshot(),
          normalCapRaw: plan.normalCapRaw,
          localHumanAcknowledged: true,
          mobileDeliveryUnusedAcknowledged: true,
          approvalProvider: plan.approvalProvider,
          decisionOwner: plan.decisionOwner,
          intentOwner: plan.intentOwner,
          cases: plan.cases,
          abortSignal: controller.signal
        },
        runtime: session.runtime,
        repository,
        clock: composition.clock
      });
      io.stdout(`live-acceptance: mode=${result.mode} rollbackVerified=${String(result.rollbackVerified)}`);
      return result.exitCode;
    } finally {
      removeSignalHandlers();
      await session?.close();
    }
  } catch (error) {
    const code = error instanceof LiveLedgerError ? error.code : "LIVE_LEDGER_FORMAT_INVALID";
    const traceId = error instanceof LiveLedgerError ? error.traceId : "live-cli";
    io.stderr(`live-acceptance: failed code=${code} traceId=${traceId}`);
    return 1;
  }
}

export function installLiveSignalHandlers(
  controller: AbortController,
  target: {
    on(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
    off(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
  } = process
): () => void {
  const abort = () => controller.abort();
  target.on("SIGINT", abort);
  target.on("SIGTERM", abort);
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    target.off("SIGINT", abort);
    target.off("SIGTERM", abort);
  };
}

export async function runLiveAcceptance(input: {
  readonly request: LiveAcceptanceRequest;
  readonly runtime: LiveRuntimeBoundary;
  readonly repository?: PrivateLedgerRepository;
  readonly clock?: LiveClock;
}): Promise<LiveRunnerResult> {
  const { request, runtime, repository } = input;
  const clock = input.clock ?? systemLiveClock;
  const preflight = await runtime.readPreflight();
  const configuration = await runtime.readConfiguration();
  if (!isCompleteExecutionRequest(request) || repository === undefined) {
    return { mode: "PREFLIGHT", exitCode: 0, rollbackVerified: false };
  }

  let ledger: PrivateLiveLedger;
  try {
    ledger = await repository.load();
  } catch (error) {
    if (!(error instanceof LiveLedgerError) || error.code !== "LIVE_LEDGER_IO") throw error;
    ledger = createInitialLiveLedger({
      runId: request.runId,
      revision: request.revision,
      timestamp: trustedTimestamp(clock),
      normalCapRaw: request.normalCapRaw,
      rollbackSnapshot: request.rollbackSnapshot,
      openingConfiguration: configuration
    });
    await repository.create(ledger);
  }

  let stopReason = initialStopReason(preflight, configuration);
  if (computeLiveConfigurationDigest(configuration) !== computeLiveConfigurationDigest(safeConfiguration())) {
    stopReason ??= "CONTRACT_DRIFT";
  }
  if (
    ledger.mode === "COMPLETE" &&
    ledger.rollbackVerified &&
    stopReason === undefined &&
    configuration.gatewayWriteMode === "disabled" &&
    configuration.enabledDomains.length === 0 &&
    configuration.approvalProvider === "NYXID"
  ) {
    return { mode: "COMPLETE", exitCode: 0, rollbackVerified: true };
  }
  if (ledger.cases.some(({ dispatchState }) =>
    dispatchState === "PREPARED" ||
    dispatchState === "APPROVED" ||
    dispatchState === "PENDING" ||
    dispatchState === "UNKNOWN"
  )) {
    ledger = await reconcileOnlyRestart({
      ledger,
      request,
      runtime,
      repository,
      clock
    });
    stopReason = "UNKNOWN_DISPATCH";
  }
  if (
    ledger.runId !== request.runId ||
    ledger.revision !== request.revision ||
    ledger.normalBudget.capRaw !== request.normalCapRaw ||
    computeRollbackBindingDigest(ledger.openingConfiguration, request.rollbackSnapshot) !== ledger.rollbackBindingDigest ||
    ledger.mode === "STOPPED" ||
    ledger.degraded
  ) {
    stopReason ??= "BUDGET_MISMATCH";
  }
  let encounteredException = false;

  if (stopReason === undefined) {
    ledger = await persist(repository, {
      ...ledger,
      mode: "EXECUTING",
      updatedAt: ledgerTimestamp(clock, ledger),
      rollbackVerified: false
    });
    try {
      for (const executionCase of request.cases) {
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        const currentPreflight = await runtime.readPreflight();
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        const currentConfiguration = await runtime.readConfiguration();
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        stopReason = initialStopReason(currentPreflight, currentConfiguration);
        if (stopReason !== undefined) break;

        const descriptor = LIVE_CASE_CATALOG.find(({ caseId }) => caseId === executionCase.caseId);
        if (
          descriptor === undefined ||
          descriptor.domain !== executionCase.domain ||
          descriptor.chainId !== executionCase.chainId ||
          (descriptor.budgetClass === "NORMAL" && executionCase.chainId !== "tDVV")
        ) {
          stopReason = "CONTRACT_DRIFT";
          break;
        }
        if (
          descriptor.classification === "WRITE"
            ? !isSafeExecutionCase(executionCase, trustedTimestamp(clock))
            : !isSafeReadExecutionCase(executionCase, trustedTimestamp(clock))
        ) {
          stopReason = "CONTRACT_DRIFT";
          break;
        }

        const gate = await runtime.readCaseGate(executionCase.caseId);
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        if (gate.status === "BLOCKED_EXTERNAL") {
          ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
            status: "BLOCKED_EXTERNAL",
            dispatchState: "NOT_STARTED",
            observationCode: "BLOCKED_BY_PREREQUISITE",
            prerequisiteCode: gate.prerequisiteCode
          }, clock);
          continue;
        }

        if (descriptor.classification === "READ") {
          const freshQuote = await runtime.readTokenQuote(executionCase.caseId);
          if (isAborted(request.abortSignal)) {
            stopReason = "SIGNAL";
            break;
          }
          const checkedAt = trustedTimestamp(clock);
          if (
            freshQuote === undefined ||
            Date.parse(freshQuote.quoteObservedAt) > Date.parse(checkedAt) ||
            Date.parse(freshQuote.quoteExpiresAt) <= Date.parse(checkedAt)
          ) {
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "STABLE_QUOTE"
            }, clock);
            continue;
          }
          const revalidated = ledger.tokenBudget.status === "APPROVED"
            ? revalidateTokenBudget(ledger.tokenBudget, freshQuote, checkedAt)
            : ledger.tokenBudget;
          const tokenBudget = revalidated.status === "UNAPPROVED"
            ? recordTokenQuoteObservation(revalidated, freshQuote)
            : revalidated;
          const cases = ledger.cases.map((entry) => entry.caseId === executionCase.caseId ? {
            ...entry,
            executedAt: ledgerTimestamp(clock, ledger),
            status: "PASS" as const,
            dispatchState: "CONFIRMED" as const,
            observationCode: "READ_ONLY_CONFIRMED" as const,
            verifiedRead: {
              verificationId: `quote-${executionCase.caseId.toLowerCase()}`,
              observedAt: freshQuote.quoteObservedAt,
              observationDigest: freshQuote.quoteDigest
            }
          } : entry);
          ledger = await persist(repository, {
            ...ledger,
            tokenBudget,
            cases,
            updatedAt: ledgerTimestamp(clock, ledger)
          });
          continue;
        }

        if (descriptor.budgetClass === "TOKEN") {
          const freshQuote = await runtime.readTokenQuote(executionCase.caseId);
          if (isAborted(request.abortSignal)) {
            stopReason = "SIGNAL";
            break;
          }
          if (ledger.tokenBudget.status !== "APPROVED") {
            if (freshQuote !== undefined) {
              ledger = await persist(repository, {
                ...ledger,
                tokenBudget: recordTokenQuoteObservation(ledger.tokenBudget, freshQuote),
                updatedAt: ledgerTimestamp(clock, ledger)
              });
            }
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "TOKEN_APPROVAL"
            }, clock);
            continue;
          }
          if (freshQuote === undefined) {
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "TOKEN_APPROVAL"
            }, clock);
            continue;
          }
          const tokenBudget = revalidateTokenBudget(ledger.tokenBudget, freshQuote, trustedTimestamp(clock));
          if (tokenBudget.status !== "APPROVED") {
            ledger = await persist(repository, {
              ...ledger,
              tokenBudget,
              updatedAt: ledgerTimestamp(clock, ledger)
            });
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "TOKEN_APPROVAL"
            }, clock);
            continue;
          }
          if (BigInt(executionCase.operatorCaseCapRaw) > BigInt(tokenBudget.approvedCapRaw)) {
            stopReason = "BUDGET_MISMATCH";
            break;
          }
        }

        ledger = await switchDomain(
          repository,
          ledger,
          executionCase.domain,
          runtime,
          clock,
          request.abortSignal
        );
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        const reservationId = `reservation-${executionCase.caseId.toLowerCase()}`;
        if (descriptor.budgetClass === "NORMAL") {
          ledger = await persist(repository, {
            ...ledger,
            normalBudget: reserveNormalBudget(ledger.normalBudget, {
              reservationId,
              caseId: executionCase.caseId,
              operatorCaseCapRaw: executionCase.operatorCaseCapRaw,
              valueRaw: executionCase.valueRaw,
              allowanceRaw: executionCase.allowanceRaw,
              feeRaw: executionCase.feeCapRaw,
              symbol: "ELF",
              decimals: 8
            }),
            updatedAt: ledgerTimestamp(clock, ledger)
          });
        } else {
          if (ledger.tokenBudget.status !== "APPROVED") {
            stopReason = "BUDGET_MISMATCH";
            break;
          }
          ledger = await persist(repository, {
            ...ledger,
            tokenBudget: reserveTokenBudget(ledger.tokenBudget, {
              reservationId,
              caseId: executionCase.caseId,
              operatorCaseCapRaw: executionCase.operatorCaseCapRaw,
              valueRaw: executionCase.valueRaw,
              allowanceRaw: executionCase.allowanceRaw,
              feeRaw: executionCase.feeCapRaw,
              symbol: "ELF",
              decimals: 8
            }),
            updatedAt: ledgerTimestamp(clock, ledger)
          });
        }

        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        stopReason = await freshWriteStageStopReason({
          executionCase,
          tokenBudget: ledger.tokenBudget,
          runtime,
          clock,
          abortSignal: request.abortSignal
        });
        if (stopReason !== undefined) break;

        const preview = immutablePreview(executionCase);
        const prepared = await runtime.prepare(preview);
        if (!reviewedPreviewAccepts(prepared.preview, preview) || !isOpaqueRuntimeId(prepared.prepareId)) {
          stopReason = "PROVIDER_DRIFT";
          break;
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "NOT_RUN",
          dispatchState: "PREPARED",
          observationCode: "NOT_EXECUTED",
          prepareId: prepared.prepareId
        }, clock);
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        stopReason = await freshWriteStageStopReason({
          executionCase,
          tokenBudget: ledger.tokenBudget,
          runtime,
          clock,
          abortSignal: request.abortSignal
        });
        if (stopReason !== undefined) break;

        const decision = await runtime.requestLocalApproval({
          prepareId: prepared.prepareId,
          preview: prepared.preview,
          intentOwner: request.intentOwner,
          abortSignal: request.abortSignal
        });
        const validDecision =
          decision.approved &&
          decision.provider === "LOCAL" &&
          decision.decisionOwner === request.decisionOwner &&
          request.decisionOwner === request.intentOwner;
        if (isAborted(request.abortSignal)) {
          if (validDecision) {
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "NOT_RUN",
              dispatchState: "APPROVED",
              observationCode: "NOT_EXECUTED",
              prepareId: prepared.prepareId
            }, clock);
          }
          stopReason = "SIGNAL";
          break;
        }
        if (!validDecision) {
          stopReason = "PROVIDER_DRIFT";
          break;
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "NOT_RUN",
          dispatchState: "APPROVED",
          observationCode: "NOT_EXECUTED",
          prepareId: prepared.prepareId
        }, clock);
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        stopReason = await freshWriteStageStopReason({
          executionCase,
          tokenBudget: ledger.tokenBudget,
          runtime,
          clock,
          abortSignal: request.abortSignal
        });
        if (stopReason !== undefined) break;

        const firstSend = await runtime.sendPrepared({ prepareId: prepared.prepareId });
        if (firstSend.prepareId !== prepared.prepareId) {
          stopReason = isAborted(request.abortSignal) ? "SIGNAL" : "UNKNOWN_DISPATCH";
          break;
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "NOT_RUN",
          dispatchState: "PENDING",
          observationCode: "NOT_EXECUTED",
          prepareId: prepared.prepareId
        }, clock);
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
        if (executionCase.verifyDuplicateSend === true) {
          const duplicate = await runtime.sendPrepared({ prepareId: prepared.prepareId });
          if (duplicate.prepareId !== prepared.prepareId) {
            stopReason = isAborted(request.abortSignal) ? "SIGNAL" : "UNKNOWN_DISPATCH";
            break;
          }
          if (isAborted(request.abortSignal)) {
            stopReason = "SIGNAL";
            break;
          }
        }

        const reconciled = await runtime.reconcile({
          prepareId: prepared.prepareId,
          caseId: executionCase.caseId
        });
        const abortedAfterReconcile = isAborted(request.abortSignal);
        if (reconciled.status !== "CONFIRMED") {
          ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
            status: "NOT_RUN",
            dispatchState: reconciled.status === "FAILED"
              ? "FAILED"
              : reconciled.status === "PENDING" ? "PENDING" : "UNKNOWN",
            observationCode: reconciled.status === "FAILED"
              ? "FAILED_ON_CHAIN"
              : "STOPPED_PENDING_RECONCILIATION",
            prepareId: prepared.prepareId
          }, clock);
          stopReason = abortedAfterReconcile ? "SIGNAL" : "UNKNOWN_DISPATCH";
          break;
        }
        try {
          assertCanonicalPublicTransactionReference(reconciled.transactionReference);
        } catch {
          stopReason = "SECRET_FINDING";
          break;
        }
        if (!isSafeReconciledEffects(reconciled, executionCase)) {
          stopReason = "BUDGET_MISMATCH";
          break;
        }
        ledger = await settleConfirmedCase({
          repository,
          ledger,
          executionCase,
          descriptorBudgetClass: descriptor.budgetClass,
          reservationId,
          prepareId: prepared.prepareId,
          reconciled,
          clock
        });
        if (isAborted(request.abortSignal)) {
          stopReason = "SIGNAL";
          break;
        }
      }
    } catch {
      encounteredException = true;
      stopReason = "EXCEPTION";
    }
  }

  let preRollbackError: unknown;
  if (stopReason !== undefined || encounteredException) {
    try {
      ledger = await persist(repository, {
        ...ledger,
        mode: "STOPPED",
        stopReason: stopReason ?? "EXCEPTION",
        updatedAt: ledgerTimestamp(clock, ledger),
        rollbackVerified: false
      });
    } catch (error) {
      preRollbackError = error;
    }
  }

  const rollbackAttemptedAt = trustedTimestamp(clock);
  let rollbackVerified = false;
  let observedConfiguration: LiveConfigurationSnapshot = {
    gatewayWriteMode: "enabled",
    enabledDomains: [...LIVE_CASE_CATALOG.map(({ domain }) => domain).filter((domain, index, all) => all.indexOf(domain) === index)],
    approvalProvider: "LOCAL"
  };
  try {
    await runtime.rollbackToSafeDefaults();
    const rolledBack = await runtime.readConfiguration();
    observedConfiguration = rolledBack;
    rollbackVerified =
      rolledBack.gatewayWriteMode === "disabled" &&
      rolledBack.enabledDomains.length === 0 &&
      rolledBack.approvalProvider === "NYXID" &&
      computeLiveConfigurationDigest(rolledBack) === computeLiveConfigurationDigest(safeConfiguration());
  } catch {
    rollbackVerified = false;
  }
  if (preRollbackError !== undefined) throw preRollbackError;
  const rollbackAudit = {
    bindingDigest: ledger.rollbackBindingDigest,
    attemptedAt: rollbackAttemptedAt,
    verifiedAt: trustedTimestamp(clock),
    outcome: rollbackVerified ? "VERIFIED" as const : "FAILED" as const,
    observedSafeConfigDigest: computeLiveConfigurationDigest(observedConfiguration)
  };

  if (!rollbackVerified) {
    ledger = await persist(repository, {
      ...ledger,
      mode: "STOPPED",
      stopReason: "ROLLBACK_FAILED",
      activeDomain: null,
      rollbackVerified: false,
      rollbackAudit,
      updatedAt: ledgerTimestamp(clock, ledger)
    });
    return { mode: "STOPPED", exitCode: 1, rollbackVerified: false };
  }

  if (stopReason !== undefined || encounteredException) {
    await persist(repository, {
      ...ledger,
      activeDomain: null,
      rollbackVerified: true,
      rollbackAudit,
      updatedAt: ledgerTimestamp(clock, ledger)
    });
    return { mode: "STOPPED", exitCode: 1, rollbackVerified: true };
  }

  await persist(repository, {
    ...ledger,
    mode: "COMPLETE",
    activeDomain: null,
    rollbackVerified: true,
    rollbackAudit,
    updatedAt: ledgerTimestamp(clock, ledger)
  });
  return { mode: "COMPLETE", exitCode: 0, rollbackVerified: true };
}

async function reconcileOnlyRestart(input: {
  readonly ledger: PrivateLiveLedger;
  readonly request: LiveAcceptanceRequest & { readonly cases: readonly LiveExecutionCase[] };
  readonly runtime: LiveRuntimeBoundary;
  readonly repository: PrivateLedgerRepository;
  readonly clock: LiveClock;
}): Promise<PrivateLiveLedger> {
  let ledger = input.ledger;
  for (const privateCase of ledger.cases) {
    if (!["PREPARED", "APPROVED", "PENDING", "UNKNOWN"].includes(privateCase.dispatchState)) continue;
    if (privateCase.prepareId === undefined) continue;

    const reconciled = await input.runtime.reconcile({
      prepareId: privateCase.prepareId,
      caseId: privateCase.caseId
    });
    const executionCase = input.request.cases.find(({ caseId }) => caseId === privateCase.caseId);
    const descriptor = LIVE_CASE_CATALOG.find(({ caseId }) => caseId === privateCase.caseId);
    const reservationId = descriptor?.budgetClass === "TOKEN"
      ? ledger.tokenBudget.status === "APPROVED"
        ? ledger.tokenBudget.reservations.find(({ caseId }) => caseId === privateCase.caseId)?.reservationId
        : undefined
      : ledger.normalBudget.reservations.find(({ caseId }) => caseId === privateCase.caseId)?.reservationId;

    if (
      reconciled.status === "CONFIRMED" &&
      executionCase !== undefined &&
      descriptor?.classification === "WRITE" &&
      reservationId !== undefined &&
      isSafeReconciledEffects(reconciled, executionCase)
    ) {
      try {
        assertCanonicalPublicTransactionReference(reconciled.transactionReference);
        ledger = await settleConfirmedCase({
          repository: input.repository,
          ledger,
          executionCase,
          descriptorBudgetClass: descriptor.budgetClass,
          reservationId,
          prepareId: privateCase.prepareId,
          reconciled,
          clock: input.clock
        });
        continue;
      } catch {
        // Reconcile-only recovery remains fail-closed and never retries a write.
      }
    }

    ledger = await updateCaseAndPersist(input.repository, ledger, privateCase.caseId, {
      status: "NOT_RUN",
      dispatchState: reconciled.status === "FAILED"
        ? "FAILED"
        : reconciled.status === "PENDING" ? "PENDING" : "UNKNOWN",
      observationCode: reconciled.status === "FAILED"
        ? "FAILED_ON_CHAIN"
        : "STOPPED_PENDING_RECONCILIATION",
      prepareId: privateCase.prepareId
    }, input.clock);
  }
  return ledger;
}

async function settleConfirmedCase(input: {
  readonly repository: PrivateLedgerRepository;
  readonly ledger: PrivateLiveLedger;
  readonly executionCase: LiveExecutionCase;
  readonly descriptorBudgetClass: "NORMAL" | "TOKEN";
  readonly reservationId: string;
  readonly prepareId: string;
  readonly reconciled: Extract<Awaited<ReturnType<LiveRuntimeBoundary["reconcile"]>>, { status: "CONFIRMED" }>;
  readonly clock: LiveClock;
}): Promise<PrivateLiveLedger> {
  if (input.reconciled.effectCount !== 1) {
    throw new LiveAcceptanceError("LIVE_CONFIRMATION_INVALID", "Live PASS requires exactly one confirmed effect");
  }
  const confirmation = {
    reservationId: input.reservationId,
    confirmationId: input.reconciled.confirmationId,
    valueRaw: input.reconciled.valueRaw,
    allowanceRaw: input.reconciled.allowanceRaw,
    feeRaw: input.reconciled.feeRaw,
    symbol: "ELF",
    decimals: 8
  } as const;
  const confirmedEffects = {
    confirmationId: input.reconciled.confirmationId,
    valueRaw: input.reconciled.valueRaw,
    allowanceRaw: input.reconciled.allowanceRaw,
    feeRaw: input.reconciled.feeRaw,
    effectCount: input.reconciled.effectCount,
    symbol: "ELF",
    decimals: 8,
    ...(input.reconciled.publicValueRaw === undefined ? {} : {
      publicValueRaw: input.reconciled.publicValueRaw,
      publicSymbol: input.reconciled.publicValueSymbol,
      publicDecimals: input.reconciled.publicValueDecimals
    })
  } as const;
  const cases = input.ledger.cases.map((entry) => entry.caseId === input.executionCase.caseId
    ? {
        caseId: entry.caseId,
        executedAt: ledgerTimestamp(input.clock, input.ledger),
        chainId: entry.chainId,
        status: "PASS" as const,
        dispatchState: "CONFIRMED" as const,
        observationCode: "CONFIRMED_ON_CHAIN" as const,
        prepareId: input.prepareId,
        transactionReference: input.reconciled.transactionReference,
        confirmedEffects
      }
    : entry);
  const next = input.descriptorBudgetClass === "NORMAL"
    ? {
        ...input.ledger,
        normalBudget: confirmNormalReservation(input.ledger.normalBudget, confirmation),
        cases,
        updatedAt: ledgerTimestamp(input.clock, input.ledger)
      }
    : input.ledger.tokenBudget.status === "APPROVED"
      ? {
          ...input.ledger,
          tokenBudget: confirmTokenReservation(input.ledger.tokenBudget, confirmation),
          cases,
          updatedAt: ledgerTimestamp(input.clock, input.ledger)
        }
      : (() => {
          throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token confirmation requires an approved cap");
        })();
  return persist(input.repository, next);
}

const systemLiveClock: LiveClock = {
  now: () => new Date(),
  sleep: async (milliseconds) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds))
};

function trustedTimestamp(clock: LiveClock): string {
  const value = clock.now();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Trusted live clock returned an invalid timestamp");
  }
  return value.toISOString();
}

function ledgerTimestamp(clock: LiveClock, ledger: PrivateLiveLedger): string {
  const observed = trustedTimestamp(clock);
  return Date.parse(observed) < Date.parse(ledger.updatedAt) ? ledger.updatedAt : observed;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function safeConfiguration(): LiveConfigurationSnapshot {
  return { gatewayWriteMode: "disabled", enabledDomains: [], approvalProvider: "NYXID" };
}

async function freshWriteStageStopReason(input: {
  readonly executionCase: LiveExecutionCase;
  readonly tokenBudget: PrivateLiveLedger["tokenBudget"];
  readonly runtime: LiveRuntimeBoundary;
  readonly clock: LiveClock;
  readonly abortSignal?: AbortSignal | undefined;
}): Promise<LiveStopReason | undefined> {
  if (isAborted(input.abortSignal)) return "SIGNAL";
  const preflight = await input.runtime.readPreflight();
  if (isAborted(input.abortSignal)) return "SIGNAL";
  const configuration = await input.runtime.readConfiguration();
  if (isAborted(input.abortSignal)) return "SIGNAL";
  const stopReason = initialStopReason(preflight, configuration);
  if (stopReason !== undefined) return stopReason;
  if (
    configuration.gatewayWriteMode !== "enabled" ||
    configuration.approvalProvider !== "LOCAL" ||
    configuration.enabledDomains.length !== 1 ||
    configuration.enabledDomains[0] !== input.executionCase.domain
  ) {
    return "CONTRACT_DRIFT";
  }
  const gate = await input.runtime.readCaseGate(input.executionCase.caseId);
  if (isAborted(input.abortSignal)) return "SIGNAL";
  if (gate.status === "BLOCKED_EXTERNAL") return "PROVIDER_DRIFT";
  if (!input.executionCase.caseId.startsWith("TOKEN-")) return undefined;
  if (input.tokenBudget.status !== "APPROVED") return "BUDGET_MISMATCH";
  const freshQuote = await input.runtime.readTokenQuote(input.executionCase.caseId);
  if (isAborted(input.abortSignal)) return "SIGNAL";
  if (freshQuote === undefined) return "PROVIDER_DRIFT";
  return revalidateTokenBudget(input.tokenBudget, freshQuote, trustedTimestamp(input.clock)).status === "APPROVED"
    ? undefined
    : "PROVIDER_DRIFT";
}

function isCompleteExecutionRequest(request: LiveAcceptanceRequest): request is LiveAcceptanceRequest & {
  runId: string;
  revision: string;
  targetChain: "tDVV";
  rollbackSnapshot: RollbackSnapshot;
  normalCapRaw: string;
  decisionOwner: string;
  intentOwner: string;
  cases: readonly LiveExecutionCase[];
} {
  return request.execute &&
    typeof request.runId === "string" &&
    typeof request.revision === "string" &&
    request.targetChain === "tDVV" &&
    request.rollbackSnapshot !== undefined &&
    isSafeRollbackSnapshot(request.rollbackSnapshot) &&
    typeof request.normalCapRaw === "string" &&
    request.localHumanAcknowledged === true &&
    request.mobileDeliveryUnusedAcknowledged === true &&
    request.approvalProvider === "LOCAL" &&
    typeof request.decisionOwner === "string" &&
    request.decisionOwner.length > 0 &&
    request.decisionOwner === request.intentOwner &&
    Array.isArray(request.cases) && request.cases.length > 0 &&
    request.cases.every((entry) => typeof entry.operatorCaseCapRaw === "string");
}

function isSafeRollbackSnapshot(snapshot: RollbackSnapshot): boolean {
  return snapshot.gatewayWriteMode === "disabled" &&
    snapshot.approvalProvider === "NYXID" &&
    snapshot.domainWriteFlags.length === LIVE_DOMAINS.length &&
    LIVE_DOMAINS.every((domain) =>
      snapshot.domainWriteFlags.some((flag) => flag.domain === domain && !flag.enabled)
    );
}

function initialStopReason(
  preflight: Awaited<ReturnType<LiveRuntimeBoundary["readPreflight"]>>,
  configuration: Awaited<ReturnType<LiveRuntimeBoundary["readConfiguration"]>>
): LiveStopReason | undefined {
  if (preflight.readiness !== "READY") return "READINESS_DEGRADED";
  if (preflight.unknownDispatchCount !== 0) return "UNKNOWN_DISPATCH";
  if (configuration.enabledDomains.length > 1) return "CONTRACT_DRIFT";
  if (preflight.secretFindings !== 0) return "SECRET_FINDING";
  return undefined;
}

async function switchDomain(
  repository: PrivateLedgerRepository,
  ledger: PrivateLiveLedger,
  domain: LiveDomain,
  runtime: LiveRuntimeBoundary,
  clock: LiveClock,
  abortSignal?: AbortSignal
): Promise<PrivateLiveLedger> {
  if (ledger.activeDomain === domain) return ledger;
  if (ledger.activeDomain !== null) {
    await runtime.setDomain(ledger.activeDomain, false);
    ledger = await persist(repository, { ...ledger, activeDomain: null, updatedAt: ledgerTimestamp(clock, ledger) });
    if (isAborted(abortSignal)) return ledger;
  }
  const configuration = await runtime.readConfiguration();
  if (isAborted(abortSignal)) return ledger;
  if (configuration.enabledDomains.length > 0) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Runtime domain state does not match the private ledger");
  }
  await runtime.setDomain(domain, true);
  if (isAborted(abortSignal)) return ledger;
  const enabled = await runtime.readConfiguration();
  if (
    enabled.gatewayWriteMode !== "enabled" ||
    enabled.approvalProvider !== "LOCAL" ||
    enabled.enabledDomains.length !== 1 ||
    enabled.enabledDomains[0] !== domain
  ) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Runtime did not enable exactly one live domain");
  }
  return persist(repository, { ...ledger, activeDomain: domain, updatedAt: ledgerTimestamp(clock, ledger) });
}

async function updateCaseAndPersist(
  repository: PrivateLedgerRepository,
  ledger: PrivateLiveLedger,
  caseId: string,
  replacement: Omit<PrivateLiveCase, "caseId" | "executedAt" | "chainId">,
  clock: LiveClock
): Promise<PrivateLiveLedger> {
  const cases = ledger.cases.map((entry) => entry.caseId === caseId
    ? { ...replacement, caseId: entry.caseId, executedAt: ledgerTimestamp(clock, ledger), chainId: entry.chainId }
    : entry);
  return persist(repository, { ...ledger, cases, updatedAt: ledgerTimestamp(clock, ledger) });
}

async function persist(
  repository: PrivateLedgerRepository,
  ledger: PrivateLiveLedger
): Promise<PrivateLiveLedger> {
  await repository.save(ledger);
  return ledger;
}

function immutablePreview(entry: LiveExecutionCase): LiveImmutablePreview {
  return {
    caseId: entry.caseId,
    chainId: entry.chainId,
    domain: entry.domain,
    contract: entry.contract,
    method: entry.method,
    valueRaw: entry.valueRaw,
    allowanceRaw: entry.allowanceRaw,
    feeCapRaw: entry.feeCapRaw,
    expiresAt: entry.expiresAt,
    risk: entry.risk,
    payloadHash: entry.payloadHash,
    ...(entry.publicValueCapRaw === undefined ? {} : {
      publicValueCapRaw: entry.publicValueCapRaw,
      publicValueSymbol: entry.publicValueSymbol,
      publicValueDecimals: entry.publicValueDecimals
    })
  };
}

function samePreview(left: LiveImmutablePreview, right: LiveImmutablePreview): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isOpaqueRuntimeId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(value);
}

function isSafeExecutionCase(entry: LiveExecutionCase, checkedAt: string): boolean {
  if (
    !/^[A-Z]+-[0-9]{2}$/u.test(entry.caseId) ||
    !/^[A-Za-z][A-Za-z0-9._-]{2,127}$/u.test(entry.contract) ||
    !/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(entry.method) ||
    !["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"].includes(entry.risk) ||
    !/^[0-9a-f]{64}$/u.test(entry.payloadHash)
  ) {
    return false;
  }
  const rawValues = [entry.valueRaw, entry.allowanceRaw, entry.feeCapRaw, entry.operatorCaseCapRaw];
  if (rawValues.some((value) => !/^(0|[1-9][0-9]*)$/u.test(value))) return false;
  const publicValueParts = [entry.publicValueCapRaw, entry.publicValueSymbol, entry.publicValueDecimals];
  const hasPublicValue = publicValueParts.some((value) => value !== undefined);
  if (
    (entry.caseId === "TOKEN-04" && !hasPublicValue) ||
    (hasPublicValue && (
      entry.publicValueCapRaw === undefined ||
      !/^(0|[1-9][0-9]*)$/u.test(entry.publicValueCapRaw) ||
      entry.publicValueSymbol === undefined ||
      !/^[A-Z][A-Z0-9]{1,15}$/u.test(entry.publicValueSymbol) ||
      entry.publicValueDecimals === undefined ||
      !Number.isInteger(entry.publicValueDecimals) ||
      entry.publicValueDecimals < 0 ||
      entry.publicValueDecimals > 18
    ))
  ) {
    return false;
  }
  try {
    const [value, allowance, fee, operatorCap] = rawValues.map((value) => BigInt(value));
    if (
      value === undefined || allowance === undefined || fee === undefined || operatorCap === undefined ||
      operatorCap <= 0n ||
      value + allowance + fee > operatorCap ||
      rawValues.some((raw) => BigInt(raw) > 9_223_372_036_854_775_807n)
    ) {
      return false;
    }
    const expiry = new Date(entry.expiresAt);
    const checked = new Date(checkedAt);
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(entry.expiresAt) &&
      expiry.toISOString() === entry.expiresAt &&
      expiry.getTime() > checked.getTime();
  } catch {
    return false;
  }
}

function isSafeReadExecutionCase(entry: LiveExecutionCase, checkedAt: string): boolean {
  return entry.valueRaw === "0" &&
    entry.allowanceRaw === "0" &&
    entry.feeCapRaw === "0" &&
    entry.operatorCaseCapRaw === "0" &&
    entry.preparePath === undefined &&
    entry.sendPath === undefined &&
    entry.prepareBody === undefined &&
    /^[A-Za-z][A-Za-z0-9._-]{2,127}$/u.test(entry.contract) &&
    /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(entry.method) &&
    ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"].includes(entry.risk) &&
    /^[0-9a-f]{64}$/u.test(entry.payloadHash) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(entry.expiresAt) &&
    Date.parse(entry.expiresAt) > Date.parse(checkedAt);
}

function isSafeReconciledEffects(
  result: Extract<Awaited<ReturnType<LiveRuntimeBoundary["reconcile"]>>, { status: "CONFIRMED" }>,
  executionCase: LiveExecutionCase
): boolean {
  if (!isOpaqueRuntimeId(result.confirmationId) || result.effectCount !== 1) {
    return false;
  }
  const values = [result.valueRaw, result.allowanceRaw, result.feeRaw, executionCase.operatorCaseCapRaw];
  if (values.some((value) => !/^(0|[1-9][0-9]*)$/u.test(value))) return false;
  try {
    const [value, allowance, fee, cap] = values.map((value) => BigInt(value));
    const budgetSafe = value !== undefined && allowance !== undefined && fee !== undefined && cap !== undefined &&
      values.every((raw) => BigInt(raw) <= 9_223_372_036_854_775_807n) &&
      value <= BigInt(executionCase.valueRaw) &&
      allowance <= BigInt(executionCase.allowanceRaw) &&
      fee <= BigInt(executionCase.feeCapRaw) &&
      value + allowance + fee <= cap;
    if (!budgetSafe) return false;
    const expectsPublicValue = executionCase.publicValueCapRaw !== undefined;
    const hasPublicValue = result.publicValueRaw !== undefined || result.publicValueSymbol !== undefined || result.publicValueDecimals !== undefined;
    if (!expectsPublicValue) return !hasPublicValue;
    return result.publicValueRaw !== undefined &&
      /^(0|[1-9][0-9]*)$/u.test(result.publicValueRaw) &&
      BigInt(result.publicValueRaw) <= BigInt(executionCase.publicValueCapRaw!) &&
      result.publicValueSymbol === executionCase.publicValueSymbol &&
      result.publicValueDecimals === executionCase.publicValueDecimals;
  } catch {
    return false;
  }
}

async function readPrivateLedger(path: string, traceId: string): Promise<PrivateLiveLedger> {
  const metadata = await assertSecureRegularFile(path, traceId);
  if (metadata.size > maxPrivateLedgerBytes) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger exceeds the size limit", traceId);
  }

  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const opened = await handle.stat();
    assertSecureMetadata(opened, traceId);
    const content = await handle.readFile({ encoding: "utf8" });
    if (Buffer.byteLength(content, "utf8") > maxPrivateLedgerBytes) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger exceeds the size limit", traceId);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content) as unknown;
    } catch {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger JSON is malformed", traceId);
    }
    assertDepth(parsed, 0, new WeakSet<object>(), { remaining: 20_000 }, traceId);
    try {
      return parsePrivateLiveLedger(parsed);
    } catch (error) {
      if (error instanceof LiveAcceptanceError) {
        throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger failed validation", traceId);
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ioError(error, traceId);
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function atomicPersist(
  targetPath: string,
  ledger: PrivateLiveLedger,
  traceId: string
): Promise<void> {
  const temporaryPath = `${targetPath}.tmp-${randomUUID()}`;
  let handle;
  try {
    handle = await open(
      temporaryPath,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
      privateLedgerMode
    );
    await handle.writeFile(`${JSON.stringify(ledger, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await assertSecureRegularFile(temporaryPath, traceId);
    await rename(temporaryPath, targetPath);
    const directory = await open(dirname(targetPath), fsConstants.O_RDONLY);
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ioError(error, traceId);
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function assertCanonicalOutsidePath(
  ledgerPath: string,
  repositoryRoot: string,
  traceId: string
): Promise<void> {
  try {
    const [canonicalParent, canonicalRepository] = await Promise.all([
      realpath(dirname(ledgerPath)),
      realpath(repositoryRoot)
    ]);
    const canonicalTarget = resolve(canonicalParent, basename(ledgerPath));
    if (isWithin(canonicalRepository, canonicalTarget)) {
      throw ledgerError(
        "LIVE_LEDGER_PATH_INVALID",
        "Private ledger must be outside the repository",
        traceId
      );
    }
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ledgerError("LIVE_LEDGER_PATH_INVALID", "Private ledger parent is unavailable", traceId);
  }
}

async function assertSecureRegularFile(path: string, traceId: string) {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger must be a regular file", traceId);
    }
    assertSecureMetadata(metadata, traceId);
    return metadata;
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ioError(error, traceId);
  }
}

function assertSecureMetadata(
  metadata: { mode: number; uid: number; isFile(): boolean },
  traceId: string
): void {
  if (!metadata.isFile()) {
    throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger must be a regular file", traceId);
  }
  if ((metadata.mode & 0o777) !== privateLedgerMode) {
    throw ledgerError(
      "LIVE_LEDGER_PERMISSION_INVALID",
      "Private ledger permissions must be exactly 0600",
      traceId
    );
  }
  const uid = process.getuid?.();
  if (uid !== undefined && metadata.uid !== uid) {
    throw ledgerError(
      "LIVE_LEDGER_PERMISSION_INVALID",
      "Private ledger must be owned by the current user",
      traceId
    );
  }
}

function assertDepth(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  budget: { remaining: number },
  traceId: string
): void {
  if (depth > maxPrivateLedgerDepth || budget.remaining <= 0) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger exceeds structural limits", traceId);
  }
  budget.remaining -= 1;
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger contains a cycle", traceId);
  }
  seen.add(value);
  const entries = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  for (const entry of entries) assertDepth(entry, depth + 1, seen, budget, traceId);
  seen.delete(value);
}

function isWithin(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot === "" || (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== "..");
}

function ledgerError(code: LiveLedgerErrorCode, message: string, traceId: string): LiveLedgerError {
  return new LiveLedgerError(code, message, traceId);
}

function ioError(error: unknown, traceId: string): LiveLedgerError {
  if (isNodeError(error) && error.code === "ELOOP") {
    return ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger must not be a symbolic link", traceId);
  }
  return ledgerError("LIVE_LEDGER_IO", "Private ledger operation failed", traceId);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && fileURLToPath(import.meta.url) === resolve(entry);
}

if (isMainModule()) {
  const exitCode = await runLiveAcceptanceCli(process.argv.slice(2), {
    stdout: (message) => process.stdout.write(`${message}\n`),
    stderr: (message) => process.stderr.write(`${message}\n`)
  });
  process.exitCode = exitCode;
}
