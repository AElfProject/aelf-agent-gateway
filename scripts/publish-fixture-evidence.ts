import { readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  FIXTURE_STEP_CATALOG,
  parseFixturePublicObservation,
  projectPublicFixtureEvidence,
  type PublicFixtureEvidence,
  type PublicFixtureStepEvidence
} from "../src/domain/fixture-closure.js";
import {
  LIVE_CASE_CATALOG,
  assertPublicEvidenceBoundary,
  type PublicLiveEvidence
} from "../src/domain/live-acceptance.js";
import {
  parseReviewedCasePlan,
  type ReviewedLiveCasePlan
} from "./live-acceptance.js";
import {
  writeArtifactPair,
  type ArtifactPairWriteHooks
} from "./publish-live-evidence.js";
import { createFixtureLedgerRepository } from "./fixture-closure.js";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));

export type FixtureEvidencePublishErrorCode =
  | "FIXTURE_EVIDENCE_INVALID"
  | "FIXTURE_EVIDENCE_OUTPUT_INVALID"
  | "FIXTURE_EVIDENCE_HISTORY_CONFLICT"
  | "FIXTURE_EVIDENCE_WRITE_FAILED";

export class FixtureEvidencePublishError extends Error {
  constructor(
    readonly code: FixtureEvidencePublishErrorCode,
    message: string,
    readonly traceId = `fixture-evidence-${randomUUID()}`
  ) {
    super(message);
    this.name = "FixtureEvidencePublishError";
  }
}

export function parsePublicFixtureEvidence(value: unknown): PublicFixtureEvidence {
  assertNoForbiddenFixtureContent(value);
  const root = record(value, "fixture evidence");
  exactKeys(root, ["schemaVersion", "runId", "revision", "generatedAt", "terminalStatus", "steps"]);
  if (root.schemaVersion !== 1) invalid("Fixture evidence schema version is invalid");
  const runId = identifier(root.runId, "run ID");
  const revision = text(root.revision, "revision", 40);
  if (!/^[0-9a-f]{7,40}$/u.test(revision)) invalid("Fixture evidence revision is invalid");
  const generatedAt = utc(root.generatedAt, "generatedAt");
  if (!["PREFLIGHT", "STOPPED", "COMPLETE"].includes(String(root.terminalStatus))) {
    invalid("Fixture evidence terminal status is invalid");
  }
  if (!Array.isArray(root.steps) || root.steps.length > FIXTURE_STEP_CATALOG.length) {
    invalid("Fixture evidence step inventory exceeds the closed catalog");
  }
  const steps = Object.freeze(root.steps.map(parsePublicStep));
  if (
    new Set(steps.map(({ stepId }) => stepId)).size !== steps.length ||
    new Set(steps.map(({ transactionId }) => transactionId)).size !== steps.length ||
    new Set(steps.map(({ effect }) => effect.digest)).size !== steps.length
  ) {
    invalid("Fixture evidence transaction and effect identities must be unique");
  }
  return Object.freeze({
    schemaVersion: 1,
    runId,
    revision,
    generatedAt,
    terminalStatus: root.terminalStatus as PublicFixtureEvidence["terminalStatus"],
    steps
  });
}

function parsePublicStep(value: unknown): PublicFixtureStepEvidence {
  const source = record(value, "fixture evidence step");
  exactKeys(source, [
    "stepId", "operation", "chainId", "walletRole", "address", "transactionId",
    "aelfScanUrl", "effect", "observedStateDigest", "terminalStatus"
  ], ["symbol", "publicId", "amountRaw", "quantity"]);
  const descriptor = FIXTURE_STEP_CATALOG.find(({ stepId }) => stepId === source.stepId);
  if (
    descriptor === undefined || source.operation !== descriptor.operation ||
    source.chainId !== descriptor.chainId || source.walletRole !== descriptor.walletRole
  ) {
    invalid("Fixture evidence step drifted from the closed catalog");
  }
  if (source.terminalStatus !== "CONFIRMED") {
    invalid("Fixture evidence step terminal status must be CONFIRMED");
  }
  const address = text(source.address, "public wallet address", 60);
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,60}$/u.test(address)) invalid("Public wallet address is invalid");
  const effect = record(source.effect, "fixture effect");
  exactKeys(effect, ["kind", "digest"]);
  let observation;
  try {
    observation = parseFixturePublicObservation({
      transactionId: source.transactionId,
      aelfScanUrl: source.aelfScanUrl,
      effectKind: effect.kind,
      effectDigest: effect.digest,
      observedStateDigest: stripSha256Prefix(source.observedStateDigest),
      ...(source.symbol === undefined ? {} : { symbol: source.symbol }),
      ...(source.publicId === undefined ? {} : { publicId: source.publicId }),
      ...(source.amountRaw === undefined ? {} : { amountRaw: source.amountRaw }),
      ...(source.quantity === undefined ? {} : { quantity: source.quantity })
    }, descriptor.chainId);
  } catch {
    invalid("Fixture evidence public observation is invalid");
  }
  if (observation.effectKind !== descriptor.expectedEffectKind) {
    invalid("Fixture evidence effect kind does not match the reviewed step");
  }
  return Object.freeze({
    stepId: descriptor.stepId,
    operation: descriptor.operation,
    chainId: descriptor.chainId,
    walletRole: descriptor.walletRole,
    address,
    ...(observation.symbol === undefined ? {} : { symbol: observation.symbol }),
    ...(observation.publicId === undefined ? {} : { publicId: observation.publicId }),
    ...(observation.amountRaw === undefined ? {} : { amountRaw: observation.amountRaw }),
    ...(observation.quantity === undefined ? {} : { quantity: observation.quantity }),
    transactionId: `tx:${observation.transactionId}`,
    aelfScanUrl: observation.aelfScanUrl,
    effect: Object.freeze({ kind: observation.effectKind, digest: `sha256:${observation.effectDigest}` }),
    observedStateDigest: `sha256:${observation.observedStateDigest}`,
    terminalStatus: "CONFIRMED"
  });
}

function stripSha256Prefix(value: unknown): unknown {
  return typeof value === "string" && value.startsWith("sha256:") ? value.slice(7) : value;
}

export function renderFixtureEvidenceJson(evidence: PublicFixtureEvidence): string {
  return renderFixtureEvidenceJsonBoundary(evidence, parsePublicFixtureEvidence);
}

function renderFixtureEvidenceJsonBoundary(
  evidence: PublicFixtureEvidence,
  normalize: (value: unknown) => PublicFixtureEvidence
): string {
  const normalized = normalize(evidence);
  const rendered = `${JSON.stringify(normalized, null, 2)}\n`;
  assertNoForbiddenFixtureContent(rendered);
  return rendered;
}

export function renderFixtureEvidenceMarkdown(evidence: PublicFixtureEvidence): string {
  return renderFixtureEvidenceMarkdownBoundary(evidence, parsePublicFixtureEvidence);
}

function renderFixtureEvidenceMarkdownBoundary(
  evidence: PublicFixtureEvidence,
  normalize: (value: unknown) => PublicFixtureEvidence
): string {
  const normalized = normalize(evidence);
  const lines = [
    "# Fixture Closure Evidence / Fixture 关闭证据",
    "",
    `Run / 运行：\`${escapeMarkdown(normalized.runId)}\``,
    "",
    `Revision / 修订：\`${escapeMarkdown(normalized.revision)}\``,
    "",
    `Generated at / 生成时间：\`${escapeMarkdown(normalized.generatedAt)}\``,
    "",
    `Terminal status / 终态：\`${normalized.terminalStatus}\``,
    "",
    "| Step | Operation | Chain | Role | Public address | Symbol / ID | Amount / quantity | txId | AElfScan | Effect | Status |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...normalized.steps.map((step) => `| ${[
      step.stepId, step.operation, step.chainId, step.walletRole, step.address,
      [step.symbol, step.publicId].filter(Boolean).join(" / ") || "-",
      [step.amountRaw, step.quantity].filter(Boolean).join(" / ") || "-",
      step.transactionId, step.aelfScanUrl, `${step.effect.kind} ${step.effect.digest}`,
      step.terminalStatus
    ].map(escapeMarkdown).join(" | ")} |`),
    ""
  ];
  const rendered = lines.join("\n");
  assertNoForbiddenFixtureContent(rendered);
  return rendered;
}

export const fixtureEvidenceRendererDeletionTestSeam = Object.freeze({
  renderJson(normalized: PublicFixtureEvidence): string {
    return renderFixtureEvidenceJsonBoundary(normalized, acceptNormalizedFixtureEvidenceForDeletionTest);
  },
  renderMarkdown(normalized: PublicFixtureEvidence): string {
    return renderFixtureEvidenceMarkdownBoundary(normalized, acceptNormalizedFixtureEvidenceForDeletionTest);
  }
});

function acceptNormalizedFixtureEvidenceForDeletionTest(value: unknown): PublicFixtureEvidence {
  return value as PublicFixtureEvidence;
}

export async function writeFixtureEvidenceArtifacts(input: {
  readonly evidence: PublicFixtureEvidence;
  readonly repositoryRoot: string;
  readonly jsonOutputPath: string;
  readonly markdownOutputPath: string;
}, hooks: ArtifactPairWriteHooks = {}): Promise<void> {
  const evidence = parsePublicFixtureEvidence(input.evidence);
  const root = await canonicalDirectory(input.repositoryRoot);
  const jsonOutputPath = await canonicalOutput(root, input.jsonOutputPath);
  const markdownOutputPath = await canonicalOutput(root, input.markdownOutputPath);
  if (jsonOutputPath === markdownOutputPath) outputInvalid("Fixture evidence outputs must be distinct");
  await assertCompatibleHistory(jsonOutputPath, evidence);
  try {
    await writeArtifactPair({
      jsonOutputPath,
      markdownOutputPath,
      json: renderFixtureEvidenceJson(evidence),
      markdown: renderFixtureEvidenceMarkdown(evidence)
    }, hooks);
  } catch (error) {
    if (error instanceof FixtureEvidencePublishError) throw error;
    throw new FixtureEvidencePublishError(
      "FIXTURE_EVIDENCE_WRITE_FAILED",
      "Fixture evidence artifacts were not replaced atomically"
    );
  }
}

export interface PublishFixtureEvidenceArguments {
  readonly ledgerPath: string;
  readonly jsonOutputPath: string;
  readonly markdownOutputPath: string;
}

export const FIXTURE_EVIDENCE_HELP = [
  "Publish sanitized fixture closure evidence.",
  "Requires --ledger ABSOLUTE_PRIVATE_LEDGER --json-output ABSOLUTE_PUBLIC_JSON --markdown-output ABSOLUTE_PUBLIC_MARKDOWN.",
  "Only confirmed public identities/effects are projected; private ledger fields are never copied."
].join("\n");

export function parsePublishFixtureEvidenceArgs(args: readonly string[]): PublishFixtureEvidenceArguments {
  const values = new Map<string, string>();
  const allowed = new Set(["--ledger", "--json-output", "--markdown-output"]);
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (key === undefined || value === undefined || !allowed.has(key) || value.startsWith("--")) {
      throw new FixtureEvidencePublishError(
        "FIXTURE_EVIDENCE_OUTPUT_INVALID",
        "Fixture evidence publisher requires explicit ledger, JSON, and Markdown paths"
      );
    }
    values.set(key, value);
  }
  const ledgerPath = values.get("--ledger");
  const jsonOutputPath = values.get("--json-output");
  const markdownOutputPath = values.get("--markdown-output");
  if (
    ledgerPath === undefined || jsonOutputPath === undefined || markdownOutputPath === undefined ||
    !isAbsolute(ledgerPath) || !isAbsolute(jsonOutputPath) || !isAbsolute(markdownOutputPath)
  ) {
    throw new FixtureEvidencePublishError(
      "FIXTURE_EVIDENCE_OUTPUT_INVALID",
      "Fixture evidence publisher paths must be explicit and absolute"
    );
  }
  return Object.freeze({ ledgerPath, jsonOutputPath, markdownOutputPath });
}

export async function runPublishFixtureEvidenceCli(
  args: readonly string[],
  io: {
    readonly repositoryRoot: string;
    readonly stdout: (message: string) => void;
    readonly stderr: (message: string) => void;
  }
): Promise<0 | 1> {
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args;
  if (normalizedArgs.length === 1 && normalizedArgs[0] === "--help") {
    io.stdout(FIXTURE_EVIDENCE_HELP);
    return 0;
  }
  try {
    const parsed = parsePublishFixtureEvidenceArgs(normalizedArgs);
    const ledger = await createFixtureLedgerRepository({
      ledgerPath: parsed.ledgerPath,
      repositoryRoot: io.repositoryRoot
    }).load();
    if (ledger === undefined) {
      throw new FixtureEvidencePublishError("FIXTURE_EVIDENCE_INVALID", "Fixture ledger does not exist");
    }
    const evidence = projectPublicFixtureEvidence(ledger);
    await writeFixtureEvidenceArtifacts({
      evidence,
      repositoryRoot: io.repositoryRoot,
      jsonOutputPath: parsed.jsonOutputPath,
      markdownOutputPath: parsed.markdownOutputPath
    });
    io.stdout(`fixture-evidence: published run=${evidence.runId} confirmed=${evidence.steps.length}`);
    return 0;
  } catch (error) {
    const diagnostic = error instanceof FixtureEvidencePublishError
      ? error
      : new FixtureEvidencePublishError("FIXTURE_EVIDENCE_INVALID", "Fixture evidence publication failed");
    io.stderr(`fixture-evidence: failed code=${diagnostic.code} traceId=${diagnostic.traceId}`);
    return 1;
  }
}

async function assertCompatibleHistory(path: string, next: PublicFixtureEvidence): Promise<void> {
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") return;
    throw new FixtureEvidencePublishError(
      "FIXTURE_EVIDENCE_OUTPUT_INVALID",
      "Existing fixture evidence could not be read safely"
    );
  }
  let existing: PublicFixtureEvidence;
  try {
    existing = parsePublicFixtureEvidence(JSON.parse(content) as unknown);
  } catch {
    throw new FixtureEvidencePublishError(
      "FIXTURE_EVIDENCE_HISTORY_CONFLICT",
      "Existing fixture evidence is not a compatible public artifact"
    );
  }
  if (existing.runId !== next.runId || existing.revision !== next.revision) {
    throw new FixtureEvidencePublishError(
      "FIXTURE_EVIDENCE_HISTORY_CONFLICT",
      "Existing fixture evidence belongs to a different run or revision"
    );
  }
  for (const previous of existing.steps) {
    const replacement = next.steps.find(({ stepId }) => stepId === previous.stepId);
    if (replacement === undefined || JSON.stringify(replacement) !== JSON.stringify(previous)) {
      throw new FixtureEvidencePublishError(
        "FIXTURE_EVIDENCE_HISTORY_CONFLICT",
        "Existing confirmed fixture evidence cannot be changed or removed"
      );
    }
  }
}

export function bridgeConfirmedFixturesToExact14(input: {
  readonly basePlan: ReviewedLiveCasePlan;
  readonly fixtureEvidence: PublicFixtureEvidence;
  readonly previousEvidence: PublicLiveEvidence;
  readonly runId: string;
  readonly revision: string;
}): {
  readonly plan: ReviewedLiveCasePlan;
  readonly previousEvidence: PublicLiveEvidence;
  readonly fixtureRevision: string;
  readonly mobileDeliveryCount: 0;
} {
  const fixture = parsePublicFixtureEvidence(input.fixtureEvidence);
  const basePlan = input.basePlan;
  const previousEvidence = validatePreviousExact14Evidence(input.previousEvidence, basePlan);
  if (fixture.terminalStatus !== "COMPLETE" || fixture.steps.length !== FIXTURE_STEP_CATALOG.length) {
    invalid("Exact-14 bridge requires COMPLETE confirmed fixture evidence");
  }
  for (const [index, descriptor] of FIXTURE_STEP_CATALOG.entries()) {
    const observed = fixture.steps[index];
    if (observed?.stepId !== descriptor.stepId || observed.terminalStatus !== "CONFIRMED") {
      invalid("Exact-14 bridge requires every reviewed fixture step in closed order");
    }
  }
  if (
    basePlan.cases.length !== LIVE_CASE_CATALOG.length ||
    basePlan.cases.some((entry, index) => entry.caseId !== LIVE_CASE_CATALOG[index]?.caseId)
  ) {
    invalid("Exact-14 bridge requires the unchanged canonical 14-row catalog");
  }
  const byStep = new Map(fixture.steps.map((entry) => [entry.stepId, entry]));
  const required = (stepId: string) => {
    const value = byStep.get(stepId);
    if (value === undefined) invalid(`Exact-14 bridge is missing confirmed ${stepId} evidence`);
    return value;
  };
  const token = required("FT-CREATE");
  const dao = required("DAO-CREATE");
  const proposal = required("DAO-PROPOSAL");
  const collection = required("NFT-COLLECTION-CREATE");
  const item = required("NFT-ITEM-CREATE");
  const listing = required("NFT-LIST");
  if (
    token.symbol === undefined || dao.publicId === undefined || proposal.publicId === undefined ||
    collection.symbol === undefined || item.publicId === undefined || listing.publicId === undefined
  ) {
    invalid("Exact-14 bridge fixture public identities are incomplete");
  }
  const seller = fixture.steps.find(({ walletRole }) => walletRole === "seller")?.address;
  const buyer = fixture.steps.find(({ walletRole }) => walletRole === "buyer")?.address;
  if (seller === undefined || buyer === undefined || seller === buyer) {
    invalid("Exact-14 bridge requires distinct public seller and buyer identities");
  }
  const cases = basePlan.cases.map((entry) => {
    const body = entry.prepareBody === undefined ? undefined : { ...entry.prepareBody };
    const fixtureFacts: Readonly<Record<string, unknown>> = entry.caseId === "DAO-01"
      ? { daoId: dao.publicId, governanceSymbol: token.symbol }
      : entry.caseId === "DAO-02"
        ? { daoId: dao.publicId, proposalId: proposal.publicId, governanceSymbol: token.symbol }
        : entry.caseId === "NFT-01"
          ? { collectionSymbol: collection.symbol, seller }
          : entry.caseId === "NFT-02"
            ? { collectionSymbol: collection.symbol, itemId: item.publicId, seller }
            : entry.caseId === "NFT-03"
              ? { collectionSymbol: collection.symbol, itemId: item.publicId, listingId: listing.publicId, seller }
              : entry.caseId === "NFT-04"
                ? { collectionSymbol: collection.symbol, itemId: item.publicId, listingId: listing.publicId, seller, buyer }
                : entry.caseId === "NFT-05"
                  ? { collectionSymbol: collection.symbol, itemId: item.publicId, seller, buyer }
                  : entry.caseId === "TOKEN-03" || entry.caseId === "TOKEN-04"
                    ? { symbol: token.symbol, seller }
                    : {};
    return entry.caseId === "TOKEN-01"
      ? { ...entry, readInput: { symbol: token.symbol } }
      : body === undefined ? entry : { ...entry, prepareBody: { ...body, ...fixtureFacts } };
  });
  const plan = parseReviewedCasePlan({
    ...basePlan,
    runId: input.runId,
    revision: input.revision,
    approvalProvider: "LOCAL",
    cases: cases.map((entry) => entry.caseId === "TOKEN-01" ? {
      caseId: entry.caseId,
      chainId: entry.chainId,
      domain: entry.domain,
      contract: entry.contract,
      method: entry.method,
      readInput: entry.readInput,
      expiresAt: entry.expiresAt,
      risk: entry.risk,
      payloadHash: entry.payloadHash
    } : entry)
  });
  return Object.freeze({
    plan,
    previousEvidence,
    fixtureRevision: fixture.revision,
    mobileDeliveryCount: 0
  });
}

function validatePreviousExact14Evidence(
  value: unknown,
  basePlan: ReviewedLiveCasePlan
): PublicLiveEvidence {
  try {
    assertPublicEvidenceBoundary(value);
  } catch {
    invalid("Exact-14 bridge requires valid canonical predecessor evidence");
  }
  const evidence = value as PublicLiveEvidence;
  if (evidence.revision !== basePlan.revision) {
    invalid("Exact-14 bridge predecessor revision does not match the reviewed base plan");
  }
  for (const [index, descriptor] of LIVE_CASE_CATALOG.entries()) {
    const entry = evidence.cases[index];
    if (entry?.caseId !== descriptor.caseId || entry.chainId !== descriptor.chainId) {
      invalid("Exact-14 bridge predecessor case mapping drifted from the canonical base plan");
    }
    if (
      entry.status === "PASS" && descriptor.classification === "WRITE" &&
      (entry.effectCount !== 1 || entry.transactionReference === undefined)
    ) {
      invalid("Exact-14 bridge predecessor PASS requires one confirmed write effect");
    }
  }
  const core = evidence.cases[0];
  if (
    core?.caseId !== "CORE-01" || core.status !== "PASS" ||
    core.effectCount !== 1 || core.transactionReference === undefined
  ) {
    invalid("Exact-14 bridge requires preserved confirmed CORE-01 predecessor evidence");
  }
  return evidence;
}

function assertNoForbiddenFixtureContent(value: unknown): void {
  let serialized: string;
  try {
    serialized = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    invalid("Fixture evidence must be serializable public data");
  }
  const forbidden = [
    /(?:^|[\s"'])(?:\/Users\/|\/home\/|file:\/\/|[A-Za-z]:\\)/iu,
    /\bBearer\s+[A-Za-z0-9._~+/=-]+/iu,
    /\b(?:credential|api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|private[_-]?key|mnemonic|keystore)\b/iu,
    /\b(?:provider[ _-]?(?:payload|response)|raw[ _-]?(?:payload|response)|signed[ _-]?(?:bytes|transaction))\b/iu,
    /\b(?:wallet|account|ownerNyxUser|prepare|approval|idempotency)[ _-]?id\b/iu,
    /\bError:\s[^\n]+\n\s+at\s/iu
  ];
  if (forbidden.some((pattern) => pattern.test(serialized))) {
    invalid("Fixture evidence contains content outside the positive public allowlist");
  }
}

async function canonicalDirectory(path: string): Promise<string> {
  try {
    return await realpath(resolve(path));
  } catch {
    return outputInvalid("Fixture evidence repository root is unavailable");
  }
}

async function canonicalOutput(root: string, path: string): Promise<string> {
  if (!isAbsolute(path)) outputInvalid("Fixture evidence output paths must be absolute");
  let parent: string;
  try {
    parent = await realpath(dirname(resolve(path)));
  } catch {
    return outputInvalid("Fixture evidence output parent is unavailable");
  }
  const target = join(parent, basename(path));
  const fromRoot = relative(root, target);
  if (fromRoot === "" || fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    outputInvalid("Fixture evidence output must remain inside the repository root");
  }
  return target;
}

function exactKeys(source: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void {
  const allowed = new Set([...required, ...optional]);
  if (required.some((key) => !Object.hasOwn(source, key)) || Object.keys(source).some((key) => !allowed.has(key))) {
    invalid("Fixture evidence contains missing or unknown fields outside the allowlist");
  }
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, maximum = 128): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) {
    invalid(`Fixture evidence ${label} is invalid`);
  }
  return value;
}

function identifier(value: unknown, label: string): string {
  const result = text(value, label);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(result)) invalid(`Fixture evidence ${label} is invalid`);
  return result;
}

function utc(value: unknown, label: string): string {
  const result = text(value, label, 32);
  const parsed = new Date(result);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(result) || parsed.toISOString() !== result) {
    invalid(`Fixture evidence ${label} is invalid`);
  }
  return result;
}

function escapeMarkdown(value: unknown): string {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function invalid(message: string): never {
  throw new FixtureEvidencePublishError("FIXTURE_EVIDENCE_INVALID", message);
}

function outputInvalid(message: string): never {
  throw new FixtureEvidencePublishError("FIXTURE_EVIDENCE_OUTPUT_INVALID", message);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && fileURLToPath(import.meta.url) === resolve(entry);
}

/* v8 ignore next 8 -- exercised through the exported CLI boundary */
if (isMainModule()) {
  const exitCode = await runPublishFixtureEvidenceCli(process.argv.slice(2), {
    repositoryRoot,
    stdout: (message) => process.stdout.write(`${message}\n`),
    stderr: (message) => process.stderr.write(`${message}\n`)
  });
  process.exitCode = exitCode;
}
