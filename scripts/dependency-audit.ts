import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type AuditSeverity = "info" | "low" | "moderate" | "high" | "critical";

export interface DependencyAuditFinding {
  advisoryId: string;
  package: string;
  version: string;
  severity: AuditSeverity;
  title: string;
}

export interface DependencyAuditException {
  advisoryId: string;
  package: string;
  version: string;
  severity: AuditSeverity;
  rationale: string;
  owner: string;
  expiresOn: string;
}

export interface DependencyAuditAllowlist {
  schemaVersion: 1;
  exceptions: DependencyAuditException[];
}

export interface DependencyAuditViolation extends DependencyAuditFinding {
  reason: "HIGH_OR_CRITICAL" | "UNAPPROVED" | "EXPIRED_EXCEPTION";
}

export interface DependencyAuditResult {
  approved: DependencyAuditFinding[];
  violations: DependencyAuditViolation[];
}

const severityValues = new Set<AuditSeverity>(["info", "low", "moderate", "high", "critical"]);
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const defaultAllowlistPath = resolve(
  fileURLToPath(new URL("..", import.meta.url)),
  ".github/dependency-audit-allowlist.json"
);

export function parsePnpmAuditReport(input: unknown): DependencyAuditFinding[] {
  const report = requireRecord(input, "pnpm audit report");
  const advisories = requireRecord(report.advisories, "pnpm audit report advisories");
  const findings: DependencyAuditFinding[] = [];

  for (const advisoryValue of Object.values(advisories)) {
    const advisory = requireRecord(advisoryValue, "pnpm audit advisory");
    const advisoryId = requireText(advisory.github_advisory_id, "github_advisory_id");
    const packageName = requireText(advisory.module_name, "module_name");
    const severity = requireSeverity(advisory.severity);
    const title = requireText(advisory.title, "title");
    if (!Array.isArray(advisory.findings) || advisory.findings.length === 0) {
      throw new Error(`pnpm audit advisory ${advisoryId} has no findings`);
    }

    const versions = new Set(
      advisory.findings.map((finding) => requireText(requireRecord(finding, "audit finding").version, "version"))
    );
    for (const version of versions) {
      findings.push({ advisoryId, package: packageName, version, severity, title });
    }
  }

  return findings.sort((left, right) => findingKey(left).localeCompare(findingKey(right)));
}

export function evaluateDependencyAudit(
  findings: readonly DependencyAuditFinding[],
  allowlist: DependencyAuditAllowlist,
  now = new Date()
): DependencyAuditResult {
  validateAllowlist(allowlist);
  const approved: DependencyAuditFinding[] = [];
  const violations: DependencyAuditViolation[] = [];

  for (const finding of findings) {
    if (finding.severity === "high" || finding.severity === "critical") {
      violations.push({ ...finding, reason: "HIGH_OR_CRITICAL" });
      continue;
    }
    const exception = allowlist.exceptions.find((candidate) => exceptionMatches(candidate, finding));
    if (exception === undefined) {
      violations.push({ ...finding, reason: "UNAPPROVED" });
      continue;
    }
    if (now.getTime() > exceptionExpiry(exception.expiresOn).getTime()) {
      violations.push({ ...finding, reason: "EXPIRED_EXCEPTION" });
      continue;
    }
    approved.push(finding);
  }

  return { approved, violations };
}

async function runPnpmAudit(): Promise<unknown> {
  const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const { exitCode, stdout, stderr } = await new Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
  }>((resolvePromise, reject) => {
    const child = spawn(command, ["audit", "--prod", "--json"], {
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("exit", (exitCode) => resolvePromise({ exitCode, stdout, stderr }));
  });

  if (exitCode !== 0 && exitCode !== 1) {
    throw new Error(`pnpm audit failed with exit code ${String(exitCode)}: ${stderr.trim()}`);
  }
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    throw new Error("pnpm audit did not return valid JSON");
  }
}

async function loadAllowlist(path = defaultAllowlistPath): Promise<DependencyAuditAllowlist> {
  const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
  const record = requireRecord(parsed, "dependency audit allowlist");
  if (record.schemaVersion !== 1 || !Array.isArray(record.exceptions)) {
    throw new Error("Dependency audit allowlist must use schemaVersion 1 with an exceptions array");
  }
  return record as unknown as DependencyAuditAllowlist;
}

function validateAllowlist(allowlist: DependencyAuditAllowlist): void {
  if (allowlist.schemaVersion !== 1 || !Array.isArray(allowlist.exceptions)) {
    throw new Error("Dependency audit allowlist must use schemaVersion 1 with an exceptions array");
  }
  const keys = new Set<string>();
  for (const exception of allowlist.exceptions) {
    requireText(exception.advisoryId, "allowlist advisoryId");
    requireText(exception.package, "allowlist package");
    requireText(exception.version, "allowlist version");
    requireSeverity(exception.severity);
    requireText(exception.rationale, "allowlist rationale");
    requireText(exception.owner, "allowlist owner");
    if (!datePattern.test(exception.expiresOn) || Number.isNaN(Date.parse(`${exception.expiresOn}T00:00:00.000Z`))) {
      throw new Error(`Dependency audit exception has invalid expiry: ${exception.expiresOn}`);
    }
    const key = findingKey(exception);
    if (keys.has(key)) {
      throw new Error(`Dependency audit exception is duplicated: ${key}`);
    }
    keys.add(key);
  }
}

function exceptionMatches(exception: DependencyAuditException, finding: DependencyAuditFinding): boolean {
  return findingKey(exception) === findingKey(finding);
}

function findingKey(finding: Pick<DependencyAuditFinding, "advisoryId" | "package" | "version" | "severity">): string {
  return [finding.advisoryId, finding.package, finding.version, finding.severity].join("\0");
}

function exceptionExpiry(expiresOn: string): Date {
  return new Date(`${expiresOn}T23:59:59.999Z`);
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function requireSeverity(value: unknown): AuditSeverity {
  if (typeof value !== "string" || !severityValues.has(value as AuditSeverity)) {
    throw new Error(`Unsupported dependency audit severity: ${String(value)}`);
  }
  return value as AuditSeverity;
}

async function main(): Promise<void> {
  try {
    const allowlist = await loadAllowlist();
    const findings = parsePnpmAuditReport(await runPnpmAudit());
    const result = evaluateDependencyAudit(findings, allowlist);
    for (const finding of result.approved) {
      console.log(
        `dependency-audit: approved ${finding.severity} ${finding.advisoryId} ${finding.package}@${finding.version}`
      );
    }
    if (result.violations.length > 0) {
      for (const violation of result.violations) {
        console.error(
          `dependency-audit: ${violation.reason} ${violation.severity} ${violation.advisoryId} ${violation.package}@${violation.version}`
        );
      }
      process.exitCode = 1;
      return;
    }
    console.log(`dependency-audit: ${findings.length} finding(s), all policy-compliant`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Dependency audit failed");
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
