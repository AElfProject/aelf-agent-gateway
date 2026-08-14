import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPrivateLedgerRepository } from "./live-acceptance.js";
import {
  sanitizeLiveEvidence,
  type PrivateLiveLedger
} from "../src/domain/live-acceptance.js";

export interface ReleaseGate {
  id: string;
  command: string;
  args: readonly string[];
}

export interface ReleaseGateRunContext {
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal?: AbortSignal;
}

export type ReleaseGateRunner = (
  gate: ReleaseGate,
  context: ReleaseGateRunContext
) => Promise<void>;

export interface ReleaseGateRunOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}

export interface ReleaseGateSummary {
  status: "passed";
  completed: string[];
  stages: Array<{ id: string; status: "passed"; durationMs: number }>;
}

export type ReleaseGateErrorCode =
  | "RELEASE_GATE_ABORTED"
  | "RELEASE_GATE_FAILED"
  | "RELEASE_GATE_SIGNALED"
  | "RELEASE_GATE_SPAWN_FAILED"
  | "RELEASE_GATE_TIMED_OUT";

export class ReleaseGateError extends Error {
  constructor(
    readonly code: ReleaseGateErrorCode,
    readonly gateId: string
  ) {
    super(`Release gate ${gateId} did not pass`);
    this.name = "ReleaseGateError";
  }
}

export class FinalEvidenceError extends Error {
  readonly code = "FINAL_EVIDENCE_INVALID" as const;

  constructor() {
    super("Final evidence did not pass the release contract");
    this.name = "FinalEvidenceError";
  }
}

export interface FinalEvidenceValidationOptions {
  ledgerPath: string;
  repositoryRoot: string;
}

export interface FinalEvidenceSummary {
  status: "passed";
  revision: string;
  caseCount: number;
  passCount: number;
  blockedExternalCount: number;
  notRunCount: number;
}

export const releaseGates: readonly ReleaseGate[] = [
  gate("build", "build"),
  gate("lint", "lint"),
  gate("typecheck", "typecheck"),
  gate("worker-build", "worker:build"),
  gate("full-test", "test"),
  gate("contract-test", "test:contract"),
  gate("provider-contract", "test:provider"),
  gate("provider-runtime", "test:provider-runtime"),
  gate("security-test", "test:security"),
  gate("ops-test", "test:ops"),
  gate("exact-catalog", "verify:catalog"),
  gate("architecture-security", "test:approval-architecture"),
  gate("coverage", "test:approval-coverage"),
  gate("coverage-thresholds", "verify:approval-coverage"),
  gate("postgres", "test:postgres:release"),
  gate("load-smoke", "smoke:approval-load"),
  gate("domain-provider-doctor", "doctor:domain-providers"),
  gate("nyxid-approval-doctor", "doctor:nyxid-approval"),
  gate("api-docs-sync", "docs:api:check"),
  gate("completion-audit", "verify:completion"),
  gate("dependency-audit", "audit:dependencies"),
  gate("secret-scan", "secret:scan")
];

const defaultTimeoutMs = 15 * 60 * 1_000;
const sensitiveCoverageModules = [
  "src/domain/approval-provider.ts",
  "src/adapters/nyxid-approval-session.ts",
  "src/services/approval-delivery-service.ts",
  "src/workers/approval-delivery-worker.ts",
  "src/domain/secret-redaction.ts",
  "src/domain/live-acceptance.ts",
  "src/services/operator-readiness-service.ts",
  "src/services/dispatch-service.ts",
  "src/plugins/auth.ts"
] as const;

export async function runReleaseGates(
  gates: readonly ReleaseGate[] = releaseGates,
  runner: ReleaseGateRunner = runChildGate,
  options: ReleaseGateRunOptions = {}
): Promise<ReleaseGateSummary> {
  const env = options.env ?? process.env;
  const timeoutMs = normalizeTimeout(options.timeoutMs ?? defaultTimeoutMs);
  const now = options.now ?? Date.now;
  assertReleasePrerequisites(gates, env);
  const completed: string[] = [];
  const stages: ReleaseGateSummary["stages"] = [];

  for (const releaseGate of gates) {
    const startedAt = now();
    try {
      await runner(releaseGate, {
        env: environmentForGate(releaseGate, env),
        timeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal })
      });
    } catch (error) {
      if (error instanceof ReleaseGateError) throw error;
      throw new ReleaseGateError("RELEASE_GATE_FAILED", releaseGate.id);
    }
    completed.push(releaseGate.id);
    stages.push({
      id: releaseGate.id,
      status: "passed",
      durationMs: Math.max(0, Math.round(now() - startedAt))
    });
  }

  return { status: "passed", completed, stages };
}

function environmentForGate(releaseGate: ReleaseGate, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const scoped = { ...env };
  if (!["postgres", "load-smoke"].includes(releaseGate.id)) {
    delete scoped.GATEWAY_POSTGRES_TEST_DSN;
    delete scoped.GATEWAY_REQUIRE_POSTGRES_TESTS;
  }
  if (releaseGate.id !== "domain-provider-doctor") {
    delete scoped.DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN;
    delete scoped.DOMAIN_PROVIDER_DOCTOR_BASE_URL;
  }
  if (releaseGate.id !== "nyxid-approval-doctor") {
    delete scoped.NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN;
    delete scoped.NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL;
    delete scoped.NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL;
    delete scoped.GATEWAY_APPROVAL_PROVIDER;
  }
  delete scoped.GATEWAY_BEARER_TOKEN;
  return scoped;
}

async function runChildGate(
  releaseGate: ReleaseGate,
  context: ReleaseGateRunContext
): Promise<void> {
  if (context.signal?.aborted === true) {
    throw new ReleaseGateError("RELEASE_GATE_ABORTED", releaseGate.id);
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(releaseGate.command, [...releaseGate.args], {
      env: context.env,
      stdio: "ignore",
      shell: false
    });
    let settled = false;
    const finish = (operation: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      context.signal?.removeEventListener("abort", onAbort);
      operation();
    };
    const terminate = () => {
      if (!child.killed) child.kill("SIGTERM");
    };
    const onAbort = () => {
      terminate();
      finish(() => reject(new ReleaseGateError("RELEASE_GATE_ABORTED", releaseGate.id)));
    };
    const timer = setTimeout(() => {
      terminate();
      finish(() => reject(new ReleaseGateError("RELEASE_GATE_TIMED_OUT", releaseGate.id)));
    }, context.timeoutMs);
    timer.unref();
    context.signal?.addEventListener("abort", onAbort, { once: true });
    child.once("error", () => finish(() => reject(
      new ReleaseGateError("RELEASE_GATE_SPAWN_FAILED", releaseGate.id)
    )));
    child.once("exit", (code, signal) => finish(() => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new ReleaseGateError(
        signal === null ? "RELEASE_GATE_FAILED" : "RELEASE_GATE_SIGNALED",
        releaseGate.id
      ));
    }));
  });
}

function assertReleasePrerequisites(gates: readonly ReleaseGate[], env: NodeJS.ProcessEnv): void {
  if (gates.some((entry) => ["postgres", "load-smoke"].includes(entry.id))) {
    const dsn = env.GATEWAY_POSTGRES_TEST_DSN?.trim();
    if (dsn === undefined || !isValidPostgresDsn(dsn)) {
      throw new Error("GATEWAY_POSTGRES_TEST_DSN is required for the real Postgres release gate");
    }
  }
}

function normalizeTimeout(value: number): number {
  if (!Number.isSafeInteger(value) || value < 10 || value > 60 * 60 * 1_000) {
    throw new Error("Release gate timeout must be between 10ms and 1 hour");
  }
  return value;
}

export async function verifyApprovalCoverage(summaryPath = "coverage/coverage-summary.json"): Promise<{
  global: { lines: number; functions: number; statements: number; branches: number };
  sensitiveModules: number;
}> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(summaryPath, "utf8"));
  } catch {
    throw new Error("coverage summary is required");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("coverage summary is invalid");
  }
  const report = parsed as Record<string, unknown>;
  const total = readCoverageEntry(report.total);
  if (
    total.lines < 85 ||
    total.functions < 85 ||
    total.statements < 85 ||
    total.branches < 80
  ) {
    throw new Error("global coverage threshold was not met");
  }
  for (const modulePath of sensitiveCoverageModules) {
    const key = Object.keys(report).find((candidate) => candidate.replaceAll("\\", "/").endsWith(modulePath));
    if (key === undefined) {
      throw new Error("sensitive coverage module is missing");
    }
    const coverage = readCoverageEntry(report[key]);
    if (coverage.lines < 95 || coverage.branches < 90) {
      throw new Error("sensitive coverage threshold was not met");
    }
  }
  return {
    global: total,
    sensitiveModules: sensitiveCoverageModules.length
  };
}

function readCoverageEntry(value: unknown): {
  lines: number;
  functions: number;
  statements: number;
  branches: number;
} {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("coverage summary is invalid");
  }
  const entry = value as {
    lines?: { pct?: unknown };
    functions?: { pct?: unknown };
    statements?: { pct?: unknown };
    branches?: { pct?: unknown };
  };
  const lines = entry.lines?.pct;
  const functions = entry.functions?.pct;
  const statements = entry.statements?.pct;
  const branches = entry.branches?.pct;
  if (
    typeof lines !== "number" ||
    !Number.isFinite(lines) ||
    typeof functions !== "number" ||
    !Number.isFinite(functions) ||
    typeof statements !== "number" ||
    !Number.isFinite(statements) ||
    typeof branches !== "number" ||
    !Number.isFinite(branches)
  ) {
    throw new Error("coverage summary is invalid");
  }
  return { lines, functions, statements, branches };
}

export async function verifyFinalEvidence(
  options: FinalEvidenceValidationOptions
): Promise<FinalEvidenceSummary> {
  try {
    const ledger = await createPrivateLedgerRepository({
      ledgerPath: resolve(options.ledgerPath),
      repositoryRoot: resolve(options.repositoryRoot)
    }).load();
    assertSafeFinalLedger(ledger);
    const evidence = sanitizeLiveEvidence(ledger);
    const passCount = evidence.cases.filter(({ status }) => status === "PASS").length;
    const blockedExternalCount = evidence.cases.filter(
      ({ status }) => status === "BLOCKED_EXTERNAL"
    ).length;
    const notRunCount = evidence.cases.filter(({ status }) => status === "NOT_RUN").length;
    if (passCount + blockedExternalCount + notRunCount !== evidence.cases.length) {
      throw new FinalEvidenceError();
    }
    return {
      status: "passed",
      revision: evidence.revision,
      caseCount: evidence.cases.length,
      passCount,
      blockedExternalCount,
      notRunCount
    };
  } catch {
    throw new FinalEvidenceError();
  }
}

function assertSafeFinalLedger(ledger: PrivateLiveLedger): void {
  if (
    ledger.mode !== "COMPLETE" ||
    ledger.activeDomain !== null ||
    ledger.degraded ||
    !ledger.rollbackVerified ||
    ledger.rollbackAudit?.outcome !== "VERIFIED" ||
    ledger.stopReason !== undefined ||
    ledger.cases.some(({ dispatchState }) => dispatchState === "UNKNOWN")
  ) {
    throw new FinalEvidenceError();
  }
}

function isValidPostgresDsn(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "postgres:" || url.protocol === "postgresql:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function gate(id: string, script: string): ReleaseGate {
  return {
    id,
    command: process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    args: [script]
  };
}

async function main(): Promise<void> {
  try {
    if (process.argv.includes("--verify-coverage")) {
      console.log(JSON.stringify(await verifyApprovalCoverage()));
      return;
    }
    if (process.argv.includes("--verify-final-evidence")) {
      const ledgerPath = readCliOption(process.argv.slice(2), "--ledger");
      if (ledgerPath === undefined) throw new FinalEvidenceError();
      console.log(JSON.stringify(await verifyFinalEvidence({
        ledgerPath,
        repositoryRoot: process.cwd()
      })));
      return;
    }
    const result = await runReleaseGates();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(publicReleaseFailure(error));
    process.exitCode = 1;
  }
}

function readCliOption(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  const value = index < 0 ? undefined : args[index + 1];
  return value === undefined || value.startsWith("--") ? undefined : value;
}

function publicReleaseFailure(error: unknown): string {
  if (error instanceof ReleaseGateError) {
    return `release-gate: failed code=${error.code} gate=${error.gateId}`;
  }
  if (error instanceof FinalEvidenceError) {
    return `release-gate: failed code=${error.code}`;
  }
  return "release-gate: failed code=RELEASE_VALIDATION_FAILED";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
