import { execFile } from "node:child_process";
import { lstat, open, readdir, stat } from "node:fs/promises";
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

const maxTrackedManifestBytes = 16 * 1024 * 1024;
const maxScannedFileBytes = 1024 * 1024;
const syntheticPlaceholderRules: ReadonlyArray<{ reason: string; pattern: RegExp }> = [
  {
    reason: "bearer credential",
    pattern: /\bBearer\s+(?:TEST_ONLY_[A-Z0-9_]+|test-gateway-token|provider-token|provider-secret|node-secret|gateway-composition-token|local-secret|secret-token|local-dev-token|abcdefghi|synthetic-token-value|synthetic-csv-token-value)\b/u
  },
  {
    reason: "private key field",
    pattern: /\bprivateKey["']?\s*:\s*["'](?:TEST_ONLY_[A-Z0-9_]+|synthetic-test-placeholder|synthetic-secret|private-material|private-key-sentinel|provider-private-key|node-private-key|\[REDACTED\]|must-never-escape|block-private-key|nft-private-key|not-persisted|private-in-worker|manager-private-key|must-not-leak|priv-key-value|forbidden|must-never-persist|must-not-pass|secret|do-not-return|key)["']/u
  },
  { reason: "private key field", pattern: /\bprivate_key["']?\s*:\s*["']synthetic-leaked-private-material["']/u },
  { reason: "private key field", pattern: /\bprivateKey["']?\s*:\s*(?:containsSecretMaterial|true|false|null|undefined)\b/u },
  {
    reason: "mnemonic field",
    pattern: /\bmnemonic["']?\s*:\s*["'](?:test only mnemonic should not persist|seed words should not leak|nft seed words should not leak|seed words should never escape|manager mnemonic|one two three four|words)["']/u
  },
  { reason: "manager key field", pattern: /\bmanagerKey\s*:\s*(?:containsSecretMaterial|true|false|null|undefined)\b/u },
  { reason: "manager key field", pattern: /\bmanagerKey\s*:\s*["'](?:manager-material|manager-private-material)["']/u },
  { reason: "guardian secret field", pattern: /\bguardianSecret\s*:\s*(?:containsSecretMaterial|true|false|null|undefined)\b/u },
  { reason: "guardian secret field", pattern: /\bguardianSecret\s*:\s*["']guardian-material["']/u },
  {
    reason: "verification code field",
    pattern: /\bverificationCode["']?\s*[:=]\s*["'](?:TEST_ONLY_[A-Z0-9_]+|\[REDACTED\]|000000|123456|654321|918273)["']/u
  },
  {
    reason: "wallet password field",
    pattern: /\bwalletPassword["']?\s*:\s*["'](?:TEST_ONLY_[A-Z0-9_]+|wallet-password|test-wallet-password)["']/u
  },
  {
    reason: "raw keystore field",
    pattern: /\brawKeystore["']?\s*:\s*["'](?:\\?\{.*TEST_ONLY_[A-Z0-9_]+.*\}|provider-keystore|raw-keystore-secret|must-not-leak|should-not-pass|\[REDACTED\])["']/u
  },
  {
    reason: "NyxID delegation token field",
    pattern: /["']?(?:X[-_]NyxID[-_]Delegation[-_]Token|x-nyxid-delegation-token)["']?\s*[:=]\s*["'](?:TEST_ONLY_[A-Z0-9_]+|delegation-should-not-leak|delegation-token-should-not-render|delegation-secret|delegation-token|nyx-delegation)["']/u
  },
  {
    reason: "provider secret field",
    pattern: /\bproviderSecret["']?\s*:\s*["'](?:TEST_ONLY_[A-Z0-9_]+|event-provider-secret|must-not-leak|redact-me|\[REDACTED\])["']/u
  },
  { reason: "Postgres DSN credential", pattern: /postgres(?:ql)?:\/\/gateway_user:TEST_ONLY_DSN_PASSWORD@/u },
  {
    reason: "Postgres DSN credential",
    pattern: /postgres(?:ql)?:\/\/gateway:(?:db-password-value|synthetic-password|synthetic-csv-password|synthetic-jsonl-password)@db[.](?:internal|invalid)\//u
  },
  { reason: "Postgres password field", pattern: /GATEWAY_POSTGRES_PASSWORD\s*:\s*["']TEST_ONLY_[A-Z0-9_]+["']/u },
  { reason: "NyxID node registration token", pattern: /\bnyx_nreg_12345678\b/u },
  { reason: "NyxID node auth token", pattern: /\bnyx_node_12345678\b/u },
  {
    reason: "raw 32-byte hex secret candidate",
    pattern: /(?:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef|9346d1f9f40ecdbd9e8a3e0954ca86e1b30852e3abe21b5d285003e8c4a6d7e7|45171014906803747607169e488392111bae28c6f53f413118078990716979f8)/u
  },
  {
    reason: "personal filesystem path",
    pattern: /\/Users\/(?:local-developer|csv-developer)\/workspace\/aelf-agent-gateway/u
  },
  { reason: "manager key field", pattern: /\bmanager_key["']?\s*:\s*["']manager-private-material["']/u },
  { reason: "manager private field", pattern: /\bmanagerPrivate["']?\s*:\s*["']manager-private-material["']/u }
];

const textExtensions = new Set([
  ".csv",
  ".env",
  ".example",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".md",
  ".txt",
  ".log",
  ".ts",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs"
]);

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

const allowedMissionArtifactFragments: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /^\s*sha256:\s*[a-f0-9]{64}\s*$/iu, reason: "raw 32-byte hex secret candidate" },
  {
    pattern: /^\s*-H\s+["']Authorization:\s*Bearer\s+local-dev-token["']\s*\\?\s*$/iu,
    reason: "bearer credential"
  },
  { pattern: /\bprivateKey:\s*containsSecretMaterial\b/u, reason: "private key field" },
  { pattern: /["']privateKey["']:\s*true\b/u, reason: "private key field" },
  { pattern: /\bprivateKey:\s*["']private-material["']/u, reason: "private key field" },
  { pattern: /\bmanagerKey:\s*containsSecretMaterial\b/u, reason: "manager key field" },
  { pattern: /["']managerKey["']:\s*false\b/u, reason: "manager key field" },
  { pattern: /\bmanagerKey:\s*["']manager-material["']/u, reason: "manager key field" },
  { pattern: /\bguardianSecret:\s*containsSecretMaterial\b/u, reason: "guardian secret field" },
  { pattern: /["']guardianSecret["']:\s*true\b/u, reason: "guardian secret field" },
  { pattern: /\bguardianSecret:\s*["']guardian-material["']/u, reason: "guardian secret field" },
  {
    pattern: /^\s*verificationCode:\s*string\s*\(writeOnly, never echoed or exemplified with a real value\)\s*$/u,
    reason: "verification code field"
  },
  {
    pattern: /^\s*X-NyxID-Delegation-Token:\s*<short-lived signed delegated access token>\s*$/u,
    reason: "NyxID delegation token field"
  }
];

const publicTransactionReferenceFiles = new Set([
  "docs/live-transaction-evidence.json",
  "docs/live-transaction-evidence.md",
  "docs/live-transaction-acceptance-report.md"
]);
const liveEvidenceMarkdownTransactionReferenceCellIndex = 8;

export async function scanSecretLeaks(options: SecretScanOptions = {}): Promise<SecretScanFinding[]> {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const files = options.includePaths === undefined
    ? await collectDefaultFiles(rootDir)
    : await collectFiles(rootDir, options.includePaths);
  const findings: SecretScanFinding[] = [];

  for (const file of files) {
    const relativeFile = normalizePath(relative(rootDir, file));
    const content = await readBoundedText(file);
    if (content === undefined) continue;
    if (content === "oversized") {
      findings.push({ file: relativeFile, line: 1, reason: "tracked text exceeds scan limit" });
      continue;
    }
    findings.push(...scanText(
      relativeFile,
      content,
      isGeneratedCoordinationArtifact(relativeFile)
        ? forbiddenLinePatterns
        : [...forbiddenLinePatterns, ...forbiddenPrivacyPatterns]
    ));
  }

  return findings;
}

async function collectDefaultFiles(rootDir: string): Promise<string[]> {
  const gitMarker = await lstat(resolve(rootDir, ".git")).catch(() => undefined);
  return gitMarker === undefined
    ? await collectFiles(rootDir, ["."])
    : await collectTrackedFiles(rootDir);
}

async function collectTrackedFiles(rootDir: string): Promise<string[]> {
  const output = await new Promise<Buffer>((resolveOutput, reject) => {
    execFile(
      "git",
      ["-C", rootDir, "ls-files", "-z"],
      { encoding: "buffer", maxBuffer: maxTrackedManifestBytes },
      (error, stdout) => {
        if (error !== null) {
          reject(new Error("secret-scan requires a readable git tracked-file manifest"));
          return;
        }
        resolveOutput(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
      }
    );
  });

  return output
    .toString("utf8")
    .split("\0")
    .filter((path) => path.length > 0)
    .map((path) => resolve(rootDir, path));
}

async function readBoundedText(path: string): Promise<string | "oversized" | undefined> {
  const metadata = await lstat(path).catch(() => undefined);
  if (metadata === undefined || !metadata.isFile()) {
    return undefined;
  }
  const bytesToRead = Math.min(metadata.size, maxScannedFileBytes + 1);
  const handle = await open(path, "r");
  const content = Buffer.alloc(bytesToRead);
  try {
    await handle.read(content, 0, bytesToRead, 0);
  } finally {
    await handle.close();
  }
  if (content.includes(0)) return undefined;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(content);
  } catch {
    return undefined;
  }
  if (metadata.size > maxScannedFileBytes) return "oversized";
  return content.toString("utf8");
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
      if (isSourceCode(file) && isStructuralFieldRule(reason) && !containsQuotedAssignedValue(line)) {
        continue;
      }
      const candidateLine = removeSyntheticTestPlaceholderFragments(
        file,
        removeAllowedPublicTransactionReferenceFragments(
          file,
          removeAllowedMissionArtifactFragments(file, line, reason),
          reason
        ),
        reason
      );
      if (isAllowlistedPlaceholder(file, candidateLine, reason)) {
        continue;
      }
      if (pattern.test(candidateLine)) {
        findings.push({ file, line: index + 1, reason });
      }
    }
  });

  return findings;
}

function isAllowlistedPlaceholder(file: string, line: string, reason: string): boolean {
  if (file === ".gitleaks.toml") {
    return true;
  }
  if (file === "scripts/secret-scan.ts") {
    return true;
  }
  if (file.startsWith(".kittify/") && reason === "raw 32-byte hex secret candidate") {
    return /(?:digest|sha256|hash)["']?\s*[:=]\s*["']?[a-f0-9]{64}/iu.test(line);
  }
  if (file === ".github/workflows/ci.yml" && reason === "Postgres DSN credential") {
    return line.includes("postgresql://gateway:gateway@127.0.0.1:");
  }
  if (["README.md", "README_EN.md"].includes(file) && reason === "bearer credential") {
    return line.includes("Bearer local-dev-token");
  }
  return false;
}

function removeSyntheticTestPlaceholderFragments(file: string, line: string, reason: string): string {
  if (!file.startsWith("tests/")) return line;
  return syntheticPlaceholderRules.reduce((candidate, rule) => {
    if (rule.reason !== reason) return candidate;
    let sanitized = candidate;
    let previous: string;
    do {
      previous = sanitized;
      sanitized = sanitized.replace(rule.pattern, "");
    } while (sanitized !== previous);
    return sanitized;
  }, line);
}

function isSourceCode(file: string): boolean {
  return /[.](?:[cm]?[jt]s)$/u.test(file);
}

function isStructuralFieldRule(reason: string): boolean {
  return reason.endsWith(" field");
}

function containsQuotedAssignedValue(line: string): boolean {
  return /[:=]\s*["'][^"'<>]{4,}["']/u.test(line);
}

function removeAllowedMissionArtifactFragments(file: string, line: string, reason: string): string {
  if (!file.startsWith("kitty-specs/")) return line;

  return allowedMissionArtifactFragments.reduce(
    (candidate, allowed) =>
      allowed.reason === reason ? candidate.replace(allowed.pattern, "") : candidate,
    line
  );
}

function removeAllowedPublicTransactionReferenceFragments(
  file: string,
  line: string,
  reason: string
): string {
  if (reason !== "raw 32-byte hex secret candidate" || !publicTransactionReferenceFiles.has(file)) {
    return line;
  }
  if (file.endsWith(".json")) {
    return line.replace(
      /("transactionReference"\s*:\s*")[a-f0-9]{64}(")/iu,
      "$1[PUBLIC_TX_REF]$2"
    );
  }
  if (file.endsWith("live-transaction-evidence.md")) {
    const cells = line.split("|");
    const transactionReference = cells[liveEvidenceMarkdownTransactionReferenceCellIndex] ?? "";
    if (/^\s*[a-f0-9]{64}\s*$/iu.test(transactionReference)) {
      cells[liveEvidenceMarkdownTransactionReferenceCellIndex] = " [PUBLIC_TX_REF] ";
    }
    return cells.join("|");
  }
  return line.replace(
    /https:\/\/explorer[.]aelf[.]io\/(?:AELF|tDVV)\/tx\/[a-f0-9]{64}/iu,
    "https://explorer.aelf.io/[CHAIN]/tx/[PUBLIC_TX_REF]"
  );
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

function isGeneratedCoordinationArtifact(path: string): boolean {
  return path.endsWith("/analysis-report.md") || path.includes("/review-cycle-");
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
