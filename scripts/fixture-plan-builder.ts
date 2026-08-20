import { constants as fsConstants } from "node:fs";
import { link, open, readFile, rm } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_FT_SYMBOL_FALLBACKS,
  FIXTURE_NFT_SYMBOL_FALLBACKS,
  FIXTURE_STEP_CATALOG,
  FIXTURE_TDVV_CAP_RAW,
  createFixturePrepareSpec,
  fixtureReviewedRequestDigest,
  fixtureWorkflowGroup,
  parseReviewedFixturePlan,
  type FixtureExposureInput,
  type FixturePlanStep,
  type FixtureWalletPlan,
  type ReviewedFixturePlan
} from "../src/domain/fixture-closure.js";
import { projectFixturePreflightExposure } from "../src/services/fixture-runner-service.js";
import {
  assertDisabledFixtureCandidateConfig,
  type FixtureCandidateConfig
} from "../src/config/fixture-closure.js";

export interface FixturePlanBuilderInput {
  readonly runId: string;
  readonly revision: string;
  readonly wallets: Readonly<Record<"seller" | "buyer", FixtureWalletPlan>>;
  readonly contractSetHashes: Readonly<Record<"AELF" | "tDVV", string>>;
  readonly descriptorHashes: Readonly<Record<"TOKEN" | "DAO" | "NFT", string>>;
  readonly expiresAt: string;
}

export function buildReviewedFixturePlan(input: FixturePlanBuilderInput): ReviewedFixturePlan {
  assertFixturePlanBuilderInput(input);
  const planBase = {
    schemaVersion: 2 as const,
    runId: input.runId,
    revision: input.revision,
    wallets: input.wallets,
    assets: fixtureAssets,
    contractSetHashes: input.contractSetHashes,
    descriptorHashes: input.descriptorHashes
  };
  const steps = FIXTURE_STEP_CATALOG.map((descriptor) => {
    const step = {
    ...descriptor,
    workflowId: `fixture-workflow-${input.runId}-${fixtureWorkflowGroup(descriptor.stepId)}`,
    idempotencyKey: `fixture-idempotency-${input.runId}-${descriptor.stepId.toLowerCase()}`,
    prepareSpec: createFixturePrepareSpec(descriptor.stepId),
    expiresAt: input.expiresAt
    };
    return { ...step, requestDigest: fixtureReviewedRequestDigest(planBase, step) };
  });
  return parseReviewedFixturePlan({
    schemaVersion: 2,
    runId: input.runId,
    revision: input.revision,
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    wallets: input.wallets,
    symbolFallbacks: {
      ft: FIXTURE_FT_SYMBOL_FALLBACKS,
      nftCollection: FIXTURE_NFT_SYMBOL_FALLBACKS
    },
    assets: fixtureAssets,
    caps: { AELF: FIXTURE_AELF_CAP_RAW, tDVV: FIXTURE_TDVV_CAP_RAW },
    contractSetHashes: input.contractSetHashes,
    descriptorHashes: input.descriptorHashes,
    steps
  });
}

const fixtureAssets = Object.freeze({
  governanceToken: Object.freeze({
    name: "Nyx Governance Test Token" as const,
    decimals: 8 as const,
    displaySupply: "1000000000" as const,
    atomicSupply: "100000000000000000" as const,
    issueDisplayAmount: "1000" as const,
    issueAtomicAmount: "100000000000" as const
  }),
  nft: Object.freeze({
    collectionSupply: "1" as const,
    itemSupply: "10000" as const,
    tradeQuantity: "1" as const,
    decimals: 0 as const,
    priceSymbol: "ELF" as const,
    priceRaw: "100000" as const
  })
});

function assertFixturePlanBuilderInput(value: unknown): asserts value is FixturePlanBuilderInput {
  const source = plainRecord(value, "fixture plan builder input");
  exactInputKeys(source, [
    "runId", "revision", "wallets", "contractSetHashes", "descriptorHashes", "expiresAt"
  ]);
  const wallets = plainRecord(source.wallets, "fixture wallets");
  exactInputKeys(wallets, ["seller", "buyer"]);
  for (const role of ["seller", "buyer"] as const) {
    exactInputKeys(plainRecord(wallets[role], `${role} wallet`), [
      "walletId", "ownerNyxUserId", "address"
    ]);
  }
  exactInputKeys(plainRecord(source.contractSetHashes, "contract hashes"), ["AELF", "tDVV"]);
  exactInputKeys(plainRecord(source.descriptorHashes, "descriptor hashes"), ["TOKEN", "DAO", "NFT"]);
  const serialized = JSON.stringify(source);
  if (/\b(?:credential|password|private[_-]?key|mnemonic|keystore|signed[_-]?bytes|bearer|raw[_-]?provider)\b/iu.test(serialized)) {
    throw new Error("Fixture plan builder input contains forbidden private material");
  }
}

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactInputKeys(value: Record<string, unknown>, keys: readonly string[]): void {
  const allowed = new Set(keys);
  if (keys.some((key) => !Object.hasOwn(value, key)) || Object.keys(value).some((key) => !allowed.has(key))) {
    throw new Error("Fixture plan builder input contains missing or unknown fields");
  }
}

export interface FixtureCandidatePreflightBoundary {
  readPosture(): Promise<{
    readonly writeMode: "enabled" | "disabled";
    readonly enabledDomains: readonly string[];
    readonly approvalProvider: "LOCAL" | "NYXID";
    readonly mobileDeliveryCount: number;
  }>;
  readStepReadiness(step: FixturePlanStep): Promise<
    | { readonly status: "READY" }
    | {
        readonly status: "DEFERRED";
        readonly reason: "PREDECESSOR_UNCONFIRMED";
        readonly predecessorStepIds: readonly string[];
      }
    | { readonly status: "BLOCKED"; readonly blockerCode: string }
  >;
  readStepExposureForecast(step: FixturePlanStep): Promise<
    | ({
        readonly status: "FORECAST";
        readonly stepId: string;
        readonly chainId: "AELF" | "tDVV";
        readonly checkedAt: string;
        readonly expiresAt: string;
      } & FixtureExposureInput)
    | { readonly status: "BLOCKED"; readonly blockerCode: string }
  >;
}

export interface FixturePreflightChainExposure {
  readonly valueRaw: string;
  readonly newAllowanceRaw: string;
  readonly feeReserveRaw: string;
  readonly projectedRaw: string;
  readonly capRaw: string;
  readonly remainingRaw: string;
}

export type FixturePreflightExposureReport = Readonly<{
  readonly AELF: FixturePreflightChainExposure;
  readonly tDVV: FixturePreflightChainExposure;
}>;

export interface FixtureCandidatePreflightReport {
  readonly mode: "PREFLIGHT_ONLY";
  readonly status: "READY_FOR_OPERATOR_REVIEW" | "BLOCKED";
  readonly approvalProvider: "LOCAL";
  readonly mobileDeliveryCount: 0;
  readonly checkedStepCount: number;
  readonly forecastStepCount: number;
  readonly blockerCodes: readonly string[];
  readonly projectedExposure: FixturePreflightExposureReport;
  readonly sideEffectCounters: {
    readonly prepare: 0;
    readonly sign: 0;
    readonly send: 0;
    readonly broadcast: 0;
  };
}

export async function runFixtureCandidatePreflight(input: {
  readonly plan: ReviewedFixturePlan;
  readonly config: FixtureCandidateConfig;
  readonly boundary: FixtureCandidatePreflightBoundary;
}): Promise<FixtureCandidatePreflightReport> {
  assertDisabledFixtureCandidateConfig(input.config);
  const plan = parseReviewedFixturePlan(input.plan);
  const posture = await input.boundary.readPosture();
  if (
    posture.writeMode !== "disabled" || posture.enabledDomains.length !== 0 ||
    posture.approvalProvider !== "LOCAL" || posture.mobileDeliveryCount !== 0
  ) {
    throw new Error("Fixture candidate runtime posture is not disabled LOCAL/no-Mobile");
  }
  const evaluations = await Promise.all(
    plan.steps.map(async (step) => {
      const [readiness, exposureForecast] = await Promise.all([
        input.boundary.readStepReadiness(step),
        input.boundary.readStepExposureForecast(step)
      ]);
      return { step, readiness, exposureForecast };
    })
  );
  const blockerCodes = evaluations.flatMap(({ step, readiness, exposureForecast }) => {
    const blockers: string[] = [];
    if (readiness.status === "BLOCKED") {
      blockers.push(readiness.blockerCode);
    } else if (readiness.status === "DEFERRED" && !validPredecessorDeferral(step, readiness)) {
      blockers.push("PREDECESSOR_DRIFT");
    }
    if (exposureForecast.status === "BLOCKED") blockers.push(exposureForecast.blockerCode);
    return blockers;
  });
  const projectedExposure = aggregateFixturePreflightExposure(plan, evaluations, blockerCodes);
  for (const chainId of ["AELF", "tDVV"] as const) {
    if (
      BigInt(projectedExposure[chainId].projectedRaw) > BigInt(projectedExposure[chainId].capRaw) &&
      !blockerCodes.includes("CAP_EXCEEDED")
    ) {
      blockerCodes.push("CAP_EXCEEDED");
    }
  }
  const frozenBlockerCodes = Object.freeze([...blockerCodes]);
  return Object.freeze({
    mode: "PREFLIGHT_ONLY",
    status: frozenBlockerCodes.length === 0 ? "READY_FOR_OPERATOR_REVIEW" : "BLOCKED",
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    checkedStepCount: evaluations.length,
    forecastStepCount: evaluations.length,
    blockerCodes: frozenBlockerCodes,
    projectedExposure,
    sideEffectCounters: Object.freeze({ prepare: 0, sign: 0, send: 0, broadcast: 0 })
  });
}

type FixturePreflightReadiness = Awaited<ReturnType<FixtureCandidatePreflightBoundary["readStepReadiness"]>>;
type FixturePreflightForecast = Awaited<ReturnType<FixtureCandidatePreflightBoundary["readStepExposureForecast"]>>;
type ReadyFixturePreflightForecast = Extract<FixturePreflightForecast, { readonly status: "FORECAST" }>;
type FixturePreflightEvaluation = {
  readonly step: FixturePlanStep;
  readonly readiness: FixturePreflightReadiness;
  readonly exposureForecast: FixturePreflightForecast;
};

function aggregateFixturePreflightExposure(
  plan: ReviewedFixturePlan,
  evaluations: readonly FixturePreflightEvaluation[],
  blockerCodes: string[]
): FixturePreflightExposureReport {
  const totals: Record<"AELF" | "tDVV", FixtureExposureInput> = {
    AELF: { valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "0" },
    tDVV: { valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "0" }
  };
  const forecastByStep = new Map<string, FixtureExposureInput>();
  const consumedApprovalStepIds = new Set<string>();
  for (const [stepIndex, evaluation] of evaluations.entries()) {
    const { step, exposureForecast } = evaluation;
    if (exposureForecast.status !== "FORECAST") continue;
    if (!validPreflightExposureForecast(step, exposureForecast)) {
      if (!blockerCodes.includes("EXPOSURE_INVALID")) blockerCodes.push("EXPOSURE_INVALID");
      continue;
    }
    const adjacentApprovalStep = plan.steps[stepIndex - 1];
    const projection = projectFixturePreflightExposure({
      adjacentApprovalStep,
      adjacentApprovalReadiness: adjacentApprovalStep === undefined
        ? undefined
        : forecastByStep.get(adjacentApprovalStep.stepId),
      consumerStep: step,
      consumerReadiness: exposureForecast,
      approvalAlreadyConsumed: adjacentApprovalStep === undefined
        ? false
        : consumedApprovalStepIds.has(adjacentApprovalStep.stepId)
    });
    totals[step.chainId] = addFixtureExposure(totals[step.chainId], projection.exposure);
    if (projection.consumedApprovalStepId !== undefined) {
      consumedApprovalStepIds.add(projection.consumedApprovalStepId);
    }
    forecastByStep.set(step.stepId, exposureForecast);
  }
  return Object.freeze({
    AELF: finalizeFixtureChainExposure(totals.AELF, plan.caps.AELF),
    tDVV: finalizeFixtureChainExposure(totals.tDVV, plan.caps.tDVV)
  });
}

function addFixtureExposure(left: FixtureExposureInput, right: FixtureExposureInput): FixtureExposureInput {
  return Object.freeze({
    valueRaw: (BigInt(left.valueRaw) + BigInt(right.valueRaw)).toString(),
    newAllowanceRaw: (BigInt(left.newAllowanceRaw) + BigInt(right.newAllowanceRaw)).toString(),
    feeReserveRaw: (BigInt(left.feeReserveRaw) + BigInt(right.feeReserveRaw)).toString()
  });
}

function finalizeFixtureChainExposure(
  exposure: FixtureExposureInput,
  capRaw: string
): FixturePreflightChainExposure {
  const projectedRaw = (BigInt(exposure.valueRaw) + BigInt(exposure.newAllowanceRaw) + BigInt(exposure.feeReserveRaw)).toString();
  const remaining = BigInt(capRaw) - BigInt(projectedRaw);
  return Object.freeze({
    ...exposure,
    projectedRaw,
    capRaw,
    remainingRaw: (remaining > 0n ? remaining : 0n).toString()
  });
}

function validPreflightExposureForecast(
  step: FixturePlanStep,
  forecast: ReadyFixturePreflightForecast
): forecast is ReadyFixturePreflightForecast & FixtureExposureInput {
  return forecast.stepId === step.stepId && forecast.chainId === step.chainId &&
    validFixtureRaw(forecast.valueRaw) &&
    validFixtureRaw(forecast.newAllowanceRaw) &&
    validFixtureRaw(forecast.feeReserveRaw);
}

function validFixtureRaw(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9][0-9]*)$/u.test(value) &&
    BigInt(value) <= 9_223_372_036_854_775_807n;
}

function validPredecessorDeferral(
  step: FixturePlanStep,
  result: {
    readonly reason: "PREDECESSOR_UNCONFIRMED";
    readonly predecessorStepIds: readonly string[];
  }
): boolean {
  return result.reason === "PREDECESSOR_UNCONFIRMED" &&
    step.predecessorStepIds.length > 0 &&
    result.predecessorStepIds.length === step.predecessorStepIds.length &&
    result.predecessorStepIds.every((stepId, index) => stepId === step.predecessorStepIds[index]);
}

export const FIXTURE_PLAN_HELP = [
  "Build one closed reviewed fixture plan from public non-secret JSON input.",
  "Requires --input ABSOLUTE_PUBLIC_INPUT --output ABSOLUTE_PRIVATE_PLAN.",
  "The output is created atomically with owner-only mode 0600 and is never overwritten."
].join("\n");

export async function runFixturePlanBuilderCli(
  args: readonly string[],
  io: {
    readonly stdout: (message: string) => void;
    readonly stderr: (message: string) => void;
  }
): Promise<0 | 1> {
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args;
  if (normalizedArgs.length === 1 && normalizedArgs[0] === "--help") {
    io.stdout(FIXTURE_PLAN_HELP);
    return 0;
  }
  try {
    const paths = parseBuilderPaths(normalizedArgs);
    const source = JSON.parse(await readFile(paths.inputPath, "utf8")) as unknown;
    const plan = buildReviewedFixturePlan(source as FixturePlanBuilderInput);
    await writePrivatePlan(paths.outputPath, plan);
    io.stdout(`fixture-plan: created run=${plan.runId} steps=${plan.steps.length}`);
    return 0;
  } catch {
    io.stderr("fixture-plan: failed code=FIXTURE_PLAN_INVALID traceId=fixture-plan");
    return 1;
  }
}

function parseBuilderPaths(args: readonly string[]): { readonly inputPath: string; readonly outputPath: string } {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (
      (key !== "--input" && key !== "--output") || value === undefined || value.startsWith("--")
    ) {
      throw new Error("Fixture plan builder requires explicit input and output paths");
    }
    values.set(key, value);
  }
  const inputPath = values.get("--input");
  const outputPath = values.get("--output");
  if (
    inputPath === undefined || outputPath === undefined ||
    !isAbsolute(inputPath) || !isAbsolute(outputPath) || resolve(inputPath) === resolve(outputPath)
  ) {
    throw new Error("Fixture plan builder paths must be distinct and absolute");
  }
  return { inputPath: resolve(inputPath), outputPath: resolve(outputPath) };
}

async function writePrivatePlan(path: string, plan: ReviewedFixturePlan): Promise<void> {
  const stage = `${path}.tmp-${process.pid}`;
  let handle;
  try {
    handle = await open(
      stage,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
      0o600
    );
    await handle.writeFile(`${JSON.stringify(plan, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await link(stage, path);
    await rm(stage, { force: true });
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(stage, { force: true }).catch(() => undefined);
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && fileURLToPath(import.meta.url) === resolve(entry);
}

/* v8 ignore next 7 -- exercised through the exported CLI boundary */
if (isMainModule()) {
  const exitCode = await runFixturePlanBuilderCli(process.argv.slice(2), {
    stdout: (message) => process.stdout.write(`${message}\n`),
    stderr: (message) => process.stderr.write(`${message}\n`)
  });
  process.exitCode = exitCode;
}
