import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  LiveAcceptanceError,
  assertPublicArtifactText,
  assertPublicEvidenceBoundary,
  sanitizeLiveEvidence,
  type PublicLiveEvidence,
  type PublicVerifiedTokenRead
} from "../src/domain/live-acceptance.js";
import {
  LiveLedgerError,
  createPrivateLedgerRepository
} from "./live-acceptance.js";

export class PublicEvidencePublishError extends Error {
  readonly code: "LIVE_EVIDENCE_ARGUMENT_INVALID" | "LIVE_EVIDENCE_OUTPUT_INVALID" | "LIVE_EVIDENCE_WRITE_FAILED";
  readonly traceId: string;

  constructor(
    code: PublicEvidencePublishError["code"],
    message: string,
    traceId = `live-evidence-${randomUUID()}`
  ) {
    super(message);
    this.name = "PublicEvidencePublishError";
    this.code = code;
    this.traceId = traceId;
  }
}

export interface PublishLiveEvidenceArguments {
  readonly ledgerPath: string;
  readonly jsonOutputPath: string;
  readonly markdownOutputPath: string;
}

export interface PublishLiveEvidenceOptions extends PublishLiveEvidenceArguments {
  readonly repositoryRoot: string;
}

export interface PublishLiveEvidenceResult {
  readonly revision: string;
  readonly caseCount: number;
  readonly jsonBytes: number;
  readonly markdownBytes: number;
}

export const LIVE_EVIDENCE_HELP = "Usage: pnpm live:evidence:publish --ledger <ledger-path> --json-output <json-path> --markdown-output <markdown-path>";

export type ArtifactPairRenamePhase =
  | "BACKUP_JSON"
  | "BACKUP_MARKDOWN"
  | "INSTALL_JSON"
  | "INSTALL_MARKDOWN"
  | "RESTORE_JSON"
  | "RESTORE_MARKDOWN";

export interface ArtifactPairWriteHooks {
  beforeRename?(input: {
    readonly phase: ArtifactPairRenamePhase;
    readonly source: string;
    readonly target: string;
  }): void | Promise<void>;
}

export function parsePublishLiveEvidenceArgs(args: readonly string[]): PublishLiveEvidenceArguments {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (key === undefined || value === undefined || !key.startsWith("--") || value.startsWith("--")) {
      throw new PublicEvidencePublishError(
        "LIVE_EVIDENCE_ARGUMENT_INVALID",
        "Explicit ledger, JSON output, and Markdown output paths are required"
      );
    }
    values.set(key, value);
  }
  const allowed = new Set(["--ledger", "--json-output", "--markdown-output"]);
  if ([...values.keys()].some((key) => !allowed.has(key))) {
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_ARGUMENT_INVALID",
      "Only ledger, JSON output, and Markdown output paths are accepted"
    );
  }
  const ledgerPath = values.get("--ledger");
  const jsonOutputPath = values.get("--json-output");
  const markdownOutputPath = values.get("--markdown-output");
  if (ledgerPath === undefined || jsonOutputPath === undefined || markdownOutputPath === undefined) {
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_ARGUMENT_INVALID",
      "Explicit ledger, JSON output, and Markdown output paths are required"
    );
  }
  return { ledgerPath, jsonOutputPath, markdownOutputPath };
}

export function renderEvidenceJson(evidence: PublicLiveEvidence): string {
  assertPublicEvidenceBoundary(evidence);
  const rendered = `${JSON.stringify(evidence, null, 2)}\n`;
  const roundTrip = JSON.parse(rendered) as unknown;
  assertPublicEvidenceBoundary(roundTrip);
  assertPublicArtifactText(rendered);
  return rendered;
}

export function renderEvidenceMarkdown(evidence: PublicLiveEvidence): string {
  assertPublicEvidenceBoundary(evidence);
  const lines = [
    "# Live Transaction Evidence / Live 交易证据",
    "",
    `Revision / 修订：\`${escapeMarkdown(evidence.revision)}\``,
    "",
    `Generated at / 生成时间：\`${escapeMarkdown(evidence.generatedAt)}\``,
    "",
    "## Status Contract / 状态契约",
    "",
    "- PASS / 通过：write cases require a confirmed public-chain result; read-only cases require a verified observation. / write case 必须有公链确认结果；只读 case 必须有已验证观察。",
    "- BLOCKED_EXTERNAL / 外部阻塞：a required endpoint, asset, authority, balance, fixture, liquidity, stable quote, or current Token approval is unavailable. / 缺少必要的外部前置条件。",
    "- NOT_RUN / 未执行：no live-chain success is claimed. Automated, dry-run, mock, and provider submission results are not PASS. / 不声称 live-chain 成功；自动化、dry-run、mock 与 provider submitted 均不属于 PASS。",
    "",
    "| Case | Revision | UTC | Chain | Bounded value / quantity | Status | Effect count | Transaction reference | Verified read | Observation / 观察 | Prerequisite / 前置条件 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...evidence.cases.map((entry) => [
      entry.caseId,
      evidence.revision,
      entry.executedAt,
      entry.chainId,
      entry.boundedValue ?? "—",
      entry.status,
      entry.effectCount?.toString() ?? "—",
      entry.transactionReference ?? "—",
      renderVerifiedRead(entry.verifiedRead),
      entry.observation,
      entry.prerequisite ?? "—"
    ].map(escapeMarkdown).join(" | ")).map((row) => `| ${row} |`),
    ""
  ];
  const rendered = lines.join("\n");
  assertPublicArtifactText(rendered);
  return rendered;
}

function renderVerifiedRead(read: PublicVerifiedTokenRead | undefined): string {
  return read === undefined
    ? "—"
    : `${read.kind}: ${read.symbol} ${read.status} at ${read.priceAmount} ${read.priceSymbol}`;
}

export async function publishLiveEvidence(
  options: PublishLiveEvidenceOptions
): Promise<PublishLiveEvidenceResult> {
  const ledgerPath = resolve(options.ledgerPath);
  const repositoryRoot = await canonicalRepositoryRoot(options.repositoryRoot);
  const [jsonOutputPath, markdownOutputPath] = await Promise.all([
    canonicalPublicOutput(repositoryRoot, options.jsonOutputPath),
    canonicalPublicOutput(repositoryRoot, options.markdownOutputPath)
  ]);
  if (
    jsonOutputPath === markdownOutputPath ||
    ledgerPath === jsonOutputPath ||
    ledgerPath === markdownOutputPath
  ) {
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_OUTPUT_INVALID",
      "Private and public evidence paths must be distinct"
    );
  }
  const ledger = await createPrivateLedgerRepository({
    ledgerPath,
    repositoryRoot
  }).load();
  const evidence = sanitizeLiveEvidence(ledger);
  const json = renderEvidenceJson(evidence);
  const markdown = renderEvidenceMarkdown(evidence);
  assertPublicArtifactText(`${json}\n${markdown}`);
  await writeArtifactPair({ jsonOutputPath, markdownOutputPath, json, markdown });
  return {
    revision: evidence.revision,
    caseCount: evidence.cases.length,
    jsonBytes: Buffer.byteLength(json, "utf8"),
    markdownBytes: Buffer.byteLength(markdown, "utf8")
  };
}

async function canonicalRepositoryRoot(path: string): Promise<string> {
  try {
    return await realpath(resolve(path));
  } catch {
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_OUTPUT_INVALID",
      "Repository root must be an available canonical directory"
    );
  }
}

async function canonicalPublicOutput(repositoryRoot: string, path: string): Promise<string> {
  const resolvedPath = resolve(path);
  let canonicalParent: string;
  try {
    canonicalParent = await realpath(dirname(resolvedPath));
  } catch {
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_OUTPUT_INVALID",
      "Public evidence output parent is unavailable"
    );
  }
  const canonicalTarget = join(canonicalParent, basename(resolvedPath));
  const relativeTarget = relative(repositoryRoot, canonicalTarget);
  if (
    relativeTarget === "" ||
    relativeTarget === ".." ||
    relativeTarget.startsWith(`..${sep}`) ||
    isAbsolute(relativeTarget)
  ) {
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_OUTPUT_INVALID",
      "Public evidence outputs must remain inside the repository root"
    );
  }
  return canonicalTarget;
}

export async function runPublishLiveEvidenceCli(
  args: readonly string[],
  io: {
    readonly repositoryRoot: string;
    readonly stdout: (message: string) => void;
    readonly stderr: (message: string) => void;
  }
): Promise<0 | 1> {
  try {
    if (args.length === 1 && args[0] === "--help") {
      io.stdout(LIVE_EVIDENCE_HELP);
      return 0;
    }
    const parsed = parsePublishLiveEvidenceArgs(args);
    const result = await publishLiveEvidence({ ...parsed, repositoryRoot: io.repositoryRoot });
    io.stdout(`live-evidence: published revision=${result.revision} cases=${result.caseCount}`);
    return 0;
  } catch (error) {
    const diagnostic = publicDiagnostic(error);
    io.stderr(`live-evidence: failed code=${diagnostic.code} traceId=${diagnostic.traceId}`);
    return 1;
  }
}

export async function writeArtifactPair(input: {
  readonly jsonOutputPath: string;
  readonly markdownOutputPath: string;
  readonly json: string;
  readonly markdown: string;
}, hooks: ArtifactPairWriteHooks = {}): Promise<void> {
  await Promise.all([
    assertReplaceableOutput(input.jsonOutputPath),
    assertReplaceableOutput(input.markdownOutputPath)
  ]);
  const jsonStage = `${input.jsonOutputPath}.tmp-${randomUUID()}`;
  const markdownStage = `${input.markdownOutputPath}.tmp-${randomUUID()}`;
  const jsonBackup = `${input.jsonOutputPath}.bak-${randomUUID()}`;
  const markdownBackup = `${input.markdownOutputPath}.bak-${randomUUID()}`;
  let jsonBackedUp = false;
  let markdownBackedUp = false;
  let jsonInstalled = false;
  let markdownInstalled = false;
  let jsonRestored = false;
  let markdownRestored = false;
  let replacementComplete = false;
  try {
    await Promise.all([
      writeStagedArtifact(jsonStage, input.json),
      writeStagedArtifact(markdownStage, input.markdown)
    ]);
    jsonBackedUp = await backupIfPresent(input.jsonOutputPath, jsonBackup, "BACKUP_JSON", hooks);
    markdownBackedUp = await backupIfPresent(
      input.markdownOutputPath,
      markdownBackup,
      "BACKUP_MARKDOWN",
      hooks
    );
    await renameArtifact(jsonStage, input.jsonOutputPath, "INSTALL_JSON", hooks);
    jsonInstalled = true;
    await renameArtifact(markdownStage, input.markdownOutputPath, "INSTALL_MARKDOWN", hooks);
    markdownInstalled = true;
    await syncDirectories([dirname(input.jsonOutputPath), dirname(input.markdownOutputPath)]);
    replacementComplete = true;
  } catch {
    if (jsonInstalled) await rm(input.jsonOutputPath, { force: true }).catch(() => undefined);
    if (markdownInstalled) await rm(input.markdownOutputPath, { force: true }).catch(() => undefined);
    if (jsonBackedUp) {
      jsonRestored = await restoreBackup(jsonBackup, input.jsonOutputPath, "RESTORE_JSON", hooks);
    }
    if (markdownBackedUp) {
      markdownRestored = await restoreBackup(
        markdownBackup,
        input.markdownOutputPath,
        "RESTORE_MARKDOWN",
        hooks
      );
    }
    throw new PublicEvidencePublishError(
      "LIVE_EVIDENCE_WRITE_FAILED",
      (jsonBackedUp && !jsonRestored) || (markdownBackedUp && !markdownRestored)
        ? "Public evidence restore failed; recoverable backups were retained"
        : "Public evidence artifacts were not replaced"
    );
  } finally {
    const cleanup = [
      rm(jsonStage, { force: true }).catch(() => undefined),
      rm(markdownStage, { force: true }).catch(() => undefined)
    ];
    if (replacementComplete || !jsonBackedUp || jsonRestored) {
      cleanup.push(rm(jsonBackup, { force: true }).catch(() => undefined));
    }
    if (replacementComplete || !markdownBackedUp || markdownRestored) {
      cleanup.push(rm(markdownBackup, { force: true }).catch(() => undefined));
    }
    await Promise.all(cleanup);
  }
}

async function assertReplaceableOutput(path: string): Promise<void> {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw new PublicEvidencePublishError(
        "LIVE_EVIDENCE_OUTPUT_INVALID",
        "Public evidence output must be a regular file target"
      );
    }
  } catch (error) {
    if (error instanceof PublicEvidencePublishError) throw error;
    if (!isNodeError(error) || error.code !== "ENOENT") {
      throw new PublicEvidencePublishError(
        "LIVE_EVIDENCE_OUTPUT_INVALID",
        "Public evidence output target is unavailable"
      );
    }
  }
}

async function writeStagedArtifact(path: string, content: string): Promise<void> {
  const handle = await open(
    path,
    fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
    0o644
  );
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function backupIfPresent(
  path: string,
  backupPath: string,
  phase: Extract<ArtifactPairRenamePhase, "BACKUP_JSON" | "BACKUP_MARKDOWN">,
  hooks: ArtifactPairWriteHooks
): Promise<boolean> {
  try {
    await renameArtifact(path, backupPath, phase, hooks);
    return true;
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") return false;
    throw error;
  }
}

async function restoreBackup(
  backupPath: string,
  targetPath: string,
  phase: Extract<ArtifactPairRenamePhase, "RESTORE_JSON" | "RESTORE_MARKDOWN">,
  hooks: ArtifactPairWriteHooks
): Promise<boolean> {
  try {
    await renameArtifact(backupPath, targetPath, phase, hooks);
    return true;
  } catch {
    return false;
  }
}

async function renameArtifact(
  source: string,
  target: string,
  phase: ArtifactPairRenamePhase,
  hooks: ArtifactPairWriteHooks
): Promise<void> {
  await hooks.beforeRename?.({ phase, source, target });
  await rename(source, target);
}

async function syncDirectories(paths: readonly string[]): Promise<void> {
  for (const path of new Set(paths)) {
    const handle = await open(path, fsConstants.O_RDONLY);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}

function escapeMarkdown(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("|", "\\|")
    .replaceAll("`", "\\`")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]");
}

function publicDiagnostic(error: unknown): { code: string; traceId: string } {
  if (
    error instanceof PublicEvidencePublishError ||
    error instanceof LiveLedgerError ||
    error instanceof LiveAcceptanceError
  ) {
    return { code: error.code, traceId: error.traceId };
  }
  return { code: "LIVE_EVIDENCE_WRITE_FAILED", traceId: "live-evidence" };
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && fileURLToPath(import.meta.url) === resolve(entry);
}

/* v8 ignore next 7 -- the process entry delegates to the fully tested CLI boundary */
if (isMainModule()) {
  const exitCode = await runPublishLiveEvidenceCli(process.argv.slice(2), {
    repositoryRoot: process.cwd(),
    stdout: (message) => process.stdout.write(`${message}\n`),
    stderr: (message) => process.stderr.write(`${message}\n`)
  });
  process.exitCode = exitCode;
}
