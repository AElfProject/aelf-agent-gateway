import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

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

export const releaseGates: readonly ReleaseGate[] = [
  gate("build", "build"),
  gate("lint", "lint"),
  gate("worker-build", "worker:build"),
  gate("full-test", "test"),
  gate("contract-test", "test:contract"),
  gate("provider-contract", "test:provider"),
  gate("provider-runtime", "test:provider-runtime"),
  gate("security-test", "test:security"),
  gate("ops-test", "test:ops"),
  gate("approval-coverage", "test:approval-coverage"),
  gate("approval-coverage-thresholds", "verify:approval-coverage"),
  gate("exact-catalog", "verify:catalog"),
  gate("architecture-security", "test:approval-architecture"),
  gate("approval-postgres", "test:postgres:release"),
  gate("approval-load-smoke", "smoke:approval-load"),
  gate("domain-provider-doctor", "doctor:domain-providers"),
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
  "src/domain/secret-redaction.ts"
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
    await runner(releaseGate, {
      env: environmentForGate(releaseGate, env),
      timeoutMs,
      ...(options.signal === undefined ? {} : { signal: options.signal })
    });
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
  if (["approval-postgres", "approval-load-smoke", "postgres"].includes(releaseGate.id)) {
    return env;
  }
  const scoped = { ...env };
  delete scoped.GATEWAY_POSTGRES_TEST_DSN;
  delete scoped.GATEWAY_REQUIRE_POSTGRES_TESTS;
  return scoped;
}

async function runChildGate(
  releaseGate: ReleaseGate,
  context: ReleaseGateRunContext
): Promise<void> {
  if (context.signal?.aborted === true) {
    throw new Error(`Release gate ${releaseGate.id} aborted`);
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
      finish(() => reject(new Error(`Release gate ${releaseGate.id} aborted`)));
    };
    const timer = setTimeout(() => {
      terminate();
      finish(() => reject(new Error(`Release gate ${releaseGate.id} timed out`)));
    }, context.timeoutMs);
    timer.unref();
    context.signal?.addEventListener("abort", onAbort, { once: true });
    child.once("error", (error) => finish(() => reject(error)));
    child.once("exit", (code, signal) => finish(() => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(
        `Release gate ${releaseGate.id} failed ${signal === null ? `with exit code ${String(code)}` : `from signal ${signal}`}`
      ));
    }));
  });
}

function assertReleasePrerequisites(gates: readonly ReleaseGate[], env: NodeJS.ProcessEnv): void {
  if (gates.some((entry) => ["approval-postgres", "approval-load-smoke", "postgres"].includes(entry.id))) {
    const dsn = env.GATEWAY_POSTGRES_TEST_DSN?.trim();
    if (dsn === undefined || !/^postgres(?:ql)?:\/\//u.test(dsn)) {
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
  global: { lines: number; branches: number };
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
  if (total.lines < 85 || total.branches < 80) {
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

function readCoverageEntry(value: unknown): { lines: number; branches: number } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("coverage summary is invalid");
  }
  const entry = value as { lines?: { pct?: unknown }; branches?: { pct?: unknown } };
  const lines = entry.lines?.pct;
  const branches = entry.branches?.pct;
  if (typeof lines !== "number" || !Number.isFinite(lines) || typeof branches !== "number" || !Number.isFinite(branches)) {
    throw new Error("coverage summary is invalid");
  }
  return { lines, branches };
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
    const result = await runReleaseGates();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Release gate failed");
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
