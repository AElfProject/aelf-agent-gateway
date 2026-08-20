import {
  assertFixtureFeeFactsOutsideRepository,
  type FixtureFeeFactsConfig
} from "../config/fixture-fee-facts.js";
import {
  FIXTURE_STEP_CATALOG,
  type FixtureChainId,
  type FixturePlanStep,
  type FixtureStepId,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import {
  readOwnerOnlyExternalFile,
  type OwnerOnlyExternalFileFailure
} from "./owner-only-external-file.js";

export type FixtureFeeFactsUnavailableCode =
  | "FIXTURE_FEE_FILE_UNAVAILABLE"
  | "FIXTURE_FEE_FILE_UNSAFE"
  | "FIXTURE_FEE_FILE_PERMISSIONS"
  | "FIXTURE_FEE_FILE_TOO_LARGE"
  | "FIXTURE_FEE_FILE_INVALID";

export type FixtureFeeProofKind = "BOUNDED_RESERVE" | "ZERO_FEE";

export interface FixtureFeeFact {
  readonly runId: string;
  readonly stepId: FixtureStepId;
  readonly chainId: FixtureChainId;
  readonly requestDigest: string;
  readonly contractSetHash: string;
  readonly feeReserveRaw: string;
  readonly proofKind: FixtureFeeProofKind;
  readonly observedAt: string;
  readonly expiresAt: string;
}

export interface FixtureFeeFactReader {
  read(input: {
    readonly plan: ReviewedFixturePlan;
    readonly step: FixturePlanStep;
    readonly checkedAt: string;
  }): Promise<FixtureFeeFact>;
}

export class FixtureFeeFactsUnavailableError extends Error {
  constructor(readonly code: FixtureFeeFactsUnavailableCode) {
    super("External fixture fee facts are unavailable");
    this.name = "FixtureFeeFactsUnavailableError";
  }
}

interface FixtureFeeFactsDocument {
  readonly schemaVersion: 1;
  readonly facts: readonly FixtureFeeFact[];
}

const documentFields = new Set(["schemaVersion", "facts"]);
const factFields = new Set([
  "runId",
  "stepId",
  "chainId",
  "requestDigest",
  "contractSetHash",
  "feeReserveRaw",
  "proofKind",
  "observedAt",
  "expiresAt"
]);
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const digestPattern = /^[a-f0-9]{64}$/u;
const rawPattern = /^(?:0|[1-9][0-9]{0,19})$/u;
const signedInt64Maximum = 9_223_372_036_854_775_807n;
const stepIds = new Set<string>(FIXTURE_STEP_CATALOG.map(({ stepId }) => stepId));

export class FileFixtureFeeFactAdapter implements FixtureFeeFactReader {
  constructor(private readonly config: FixtureFeeFactsConfig) {}

  async read(input: {
    readonly plan: ReviewedFixturePlan;
    readonly step: FixturePlanStep;
    readonly checkedAt: string;
  }): Promise<FixtureFeeFact> {
    const document = await this.readDocument();
    const fact = document.facts.find(({ stepId }) => stepId === input.step.stepId);
    if (
      fact === undefined ||
      fact.runId !== input.plan.runId ||
      fact.chainId !== input.step.chainId ||
      fact.requestDigest !== input.step.requestDigest ||
      fact.contractSetHash !== input.plan.contractSetHashes[input.step.chainId] ||
      !isCanonicalTimestamp(input.checkedAt) ||
      Date.parse(fact.observedAt) > Date.parse(input.checkedAt) ||
      Date.parse(input.checkedAt) >= Date.parse(fact.expiresAt) ||
      Date.parse(fact.expiresAt) > Date.parse(input.step.expiresAt)
    ) {
      throw unavailable("FIXTURE_FEE_FILE_INVALID");
    }
    return fact;
  }

  private async readDocument(): Promise<FixtureFeeFactsDocument> {
    const filePath = this.config.filePath;
    if (filePath === undefined) throw unavailable("FIXTURE_FEE_FILE_UNAVAILABLE");
    const contents = await readOwnerOnlyExternalFile({
      filePath,
      maxFileBytes: this.config.maxFileBytes,
      assertOutsideRepository: assertFixtureFeeFactsOutsideRepository,
      unavailable: fixtureFeeFileUnavailable,
      isUnavailable: (error) => error instanceof FixtureFeeFactsUnavailableError
    });
    return parseDocument(contents);
  }
}

function parseDocument(contents: string): FixtureFeeFactsDocument {
  let value: unknown;
  try {
    value = JSON.parse(contents) as unknown;
  } catch {
    throw unavailable("FIXTURE_FEE_FILE_INVALID");
  }
  if (
    !isRecord(value) ||
    !hasExactFields(value, documentFields) ||
    value.schemaVersion !== 1 ||
    !Array.isArray(value.facts) ||
    value.facts.length !== FIXTURE_STEP_CATALOG.length
  ) {
    throw unavailable("FIXTURE_FEE_FILE_INVALID");
  }
  const facts = value.facts.map(parseFact);
  const actualStepIds = new Set(facts.map(({ stepId }) => stepId));
  if (actualStepIds.size !== stepIds.size || [...stepIds].some((stepId) => !actualStepIds.has(stepId as FixtureStepId))) {
    throw unavailable("FIXTURE_FEE_FILE_INVALID");
  }
  return Object.freeze({ schemaVersion: 1, facts: Object.freeze(facts) });
}

function parseFact(value: unknown): FixtureFeeFact {
  if (!isRecord(value) || !hasExactFields(value, factFields)) {
    throw unavailable("FIXTURE_FEE_FILE_INVALID");
  }
  if (
    typeof value.runId !== "string" || !identifierPattern.test(value.runId) ||
    typeof value.stepId !== "string" || !stepIds.has(value.stepId) ||
    (value.chainId !== "AELF" && value.chainId !== "tDVV") ||
    typeof value.requestDigest !== "string" || !digestPattern.test(value.requestDigest) ||
    typeof value.contractSetHash !== "string" || !digestPattern.test(value.contractSetHash) ||
    typeof value.feeReserveRaw !== "string" || !rawPattern.test(value.feeReserveRaw) ||
    BigInt(value.feeReserveRaw) > signedInt64Maximum ||
    (value.proofKind !== "BOUNDED_RESERVE" && value.proofKind !== "ZERO_FEE") ||
    !isCanonicalTimestamp(value.observedAt) ||
    !isCanonicalTimestamp(value.expiresAt) ||
    Date.parse(value.expiresAt) <= Date.parse(value.observedAt) ||
    (value.feeReserveRaw === "0" && value.proofKind !== "ZERO_FEE") ||
    (value.feeReserveRaw !== "0" && value.proofKind !== "BOUNDED_RESERVE")
  ) {
    throw unavailable("FIXTURE_FEE_FILE_INVALID");
  }
  return Object.freeze({
    runId: value.runId,
    stepId: value.stepId as FixtureStepId,
    chainId: value.chainId,
    requestDigest: value.requestDigest,
    contractSetHash: value.contractSetHash,
    feeReserveRaw: value.feeReserveRaw,
    proofKind: value.proofKind,
    observedAt: value.observedAt,
    expiresAt: value.expiresAt
  });
}

function fixtureFeeFileUnavailable(failure: OwnerOnlyExternalFileFailure): FixtureFeeFactsUnavailableError {
  const codes = {
    UNAVAILABLE: "FIXTURE_FEE_FILE_UNAVAILABLE",
    UNSAFE: "FIXTURE_FEE_FILE_UNSAFE",
    PERMISSIONS: "FIXTURE_FEE_FILE_PERMISSIONS",
    TOO_LARGE: "FIXTURE_FEE_FILE_TOO_LARGE"
  } as const;
  return unavailable(codes[failure]);
}

function unavailable(code: FixtureFeeFactsUnavailableCode): FixtureFeeFactsUnavailableError {
  return new FixtureFeeFactsUnavailableError(code);
}

function hasExactFields(value: Record<string, unknown>, expected: ReadonlySet<string>): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.size && keys.every((key) => expected.has(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCanonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}
