import { readdir, readFile, stat } from "node:fs/promises";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface SecretScanFinding {
  file: string;
  line: number;
  reason: string;
}

export interface SecretScanOptions {
  rootDir?: string;
  includePaths?: readonly string[];
}

const defaultIncludePaths = [
  ".env.example",
  "docs",
  "kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/contracts",
  "kitty-specs/2-portkey-sdk-keystore-hardening-01KX18R7/contracts",
  "kitty-specs/3-credential-node-live-integration-01KX1E8S/contracts",
  "kitty-specs/3-credential-node-live-integration-01KX1E8S/quickstart.md",
  "kitty-specs/3-credential-node-live-integration-01KX1E8S/research.md",
  "kitty-specs/3-credential-node-live-integration-01KX1E8S/data-model.md",
  "kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/contracts",
  "kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/spec.md",
  "kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/plan.md",
  "kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/quickstart.md",
  "kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/research.md",
  "kitty-specs/4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3/data-model.md",
  "kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/contracts",
  "kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/spec.md",
  "kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/plan.md",
  "kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/quickstart.md",
  "kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/research.md",
  "kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/data-model.md",
  "kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/contracts",
  "kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/spec.md",
  "kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/plan.md",
  "kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/quickstart.md",
  "kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/research.md",
  "kitty-specs/6-local-approval-audit-dashboard-01KX2MXG/data-model.md",
  "tests/e2e-write-small-amount",
  "tests/fixtures"
] as const;

const privacyIncludePaths = ["kitty-specs"] as const;

const allowedNegativeFixtures = new Set(["tests/fixtures/db/raw-secret-payload.json"]);

const textExtensions = new Set([".env", ".example", ".json", ".yaml", ".yml", ".md", ".txt", ".log"]);

const forbiddenLinePatterns: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bprivate[_-]?key\b["']?\s*[:=]/iu, reason: "private key field" },
  { pattern: /\bmnemonic\b["']?\s*[:=]/iu, reason: "mnemonic field" },
  { pattern: /\bmanager[_-]?key\b["']?\s*[:=]/iu, reason: "manager key field" },
  { pattern: /\bmanager[_-]?private\b["']?\s*[:=]/iu, reason: "manager private field" },
  { pattern: /\bguardian[_-]?secret\b["']?\s*[:=]/iu, reason: "guardian secret field" },
  { pattern: /\bguardian[_-]?recovery[_-]?secret\b["']?\s*[:=]/iu, reason: "guardian recovery secret field" },
  { pattern: /\bverification[_-]?code\b["']?\s*[:=]/iu, reason: "verification code field" },
  { pattern: /\bwallet[_-]?password\b["']?\s*[:=]/iu, reason: "wallet password field" },
  { pattern: /\braw[_-]?keystore\b["']?\s*[:=]/iu, reason: "raw keystore field" },
  { pattern: /\braw[_-]?signed[_-]?tx\b["']?\s*[:=]/iu, reason: "raw signed tx field" },
  { pattern: /\bauthorization\b\s*[:=]\s*["']?Bearer\s+[A-Za-z0-9._~+/=-]{8,}/iu, reason: "bearer credential" },
  { pattern: /\bx[-_]?nyxid[-_]?delegation[-_]?token\b["']?\s*[:=]/iu, reason: "NyxID delegation token field" },
  { pattern: /(?:^|[^A-Za-z0-9])provider[_-]?secret\b["']?\s*[:=]/iu, reason: "provider secret field" },
  { pattern: /\bGATEWAY_POSTGRES_PASSWORD\b["']?\s*[:=]\s*\S+/iu, reason: "Postgres password field" },
  { pattern: /\bpostgres(?:ql)?:\/\/[^\s:/?#]+:(?!REDACTED@)[^@\s]+@/iu, reason: "Postgres DSN credential" },
  { pattern: /\bnyx_nreg_[A-Za-z0-9._-]{8,}\b/u, reason: "NyxID node registration token" },
  { pattern: /\bnyx_node_[A-Za-z0-9._-]{8,}\b/u, reason: "NyxID node auth token" },
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/u, reason: "PEM private key" },
  { pattern: /\b(?:0x)?[a-f0-9]{64}\b/iu, reason: "raw 32-byte hex secret candidate" }
];

const forbiddenPrivacyPatterns: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\/Users\/(?!project-owner\/|username\/|example\/|operator\/)[^/\s"'`]+\/[^\s"'`]*/u,
    reason: "personal filesystem path"
  }
];

export async function scanSecretLeaks(options: SecretScanOptions = {}): Promise<SecretScanFinding[]> {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const includePaths = options.includePaths ?? defaultIncludePaths;
  const files = await collectFiles(rootDir, includePaths);
  const findings: SecretScanFinding[] = [];
  const scannedFiles = new Set<string>();

  for (const file of files) {
    const relativeFile = normalizePath(relative(rootDir, file));
    scannedFiles.add(relativeFile);
    if (allowedNegativeFixtures.has(relativeFile)) {
      continue;
    }

    const content = await readFile(file, "utf8");
    findings.push(...scanText(relativeFile, content));
  }

  if (options.includePaths === undefined) {
    const privacyFiles = await collectFiles(rootDir, privacyIncludePaths);
    for (const file of privacyFiles) {
      const relativeFile = normalizePath(relative(rootDir, file));
      if (scannedFiles.has(relativeFile)) continue;
      const content = await readFile(file, "utf8");
      findings.push(...scanText(relativeFile, content, forbiddenPrivacyPatterns));
    }
  }

  return findings;
}

async function collectFiles(rootDir: string, includePaths: readonly string[]): Promise<string[]> {
  const files: string[] = [];

  for (const includePath of includePaths) {
    const path = resolve(rootDir, includePath);
    await collectPath(path, files);
  }

  return files;
}

async function collectPath(path: string, files: string[]): Promise<void> {
  let entries;

  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    try {
      const pathStat = await stat(path);
      if (pathStat.isFile() && isTextFile(path)) files.push(path);
    } catch {
      return;
    }
    return;
  }

  for (const entry of entries) {
    const child = resolve(path, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", ".git", "dist", "data"].includes(entry.name)) {
        await collectPath(child, files);
      }
      continue;
    }

    if (entry.isFile() && isTextFile(child)) {
      files.push(child);
    }
  }
}

function scanText(
  file: string,
  content: string,
  patterns: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
    ...forbiddenLinePatterns,
    ...forbiddenPrivacyPatterns
  ]
): SecretScanFinding[] {
  const findings: SecretScanFinding[] = [];
  const lines = content.split(/\r?\n/u);

  lines.forEach((line, index) => {
    for (const { pattern, reason } of patterns) {
      if (pattern.test(line)) {
        findings.push({ file, line: index + 1, reason });
      }
    }
  });

  return findings;
}

function isTextFile(path: string): boolean {
  if (path.endsWith(".env.example")) {
    return true;
  }

  return textExtensions.has(extname(path));
}

function normalizePath(path: string): string {
  return path.split("\\").join("/");
}

async function main(): Promise<void> {
  const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const findings = await scanSecretLeaks({ rootDir });

  if (findings.length === 0) {
    console.log("secret-scan: no forbidden fields or secret-looking values found");
    return;
  }

  for (const finding of findings) {
    console.error(`${finding.file}:${finding.line}: ${finding.reason}`);
  }
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
