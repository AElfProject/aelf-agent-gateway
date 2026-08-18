import {
  fixtureDigest,
  type FixtureChainId,
  type FixtureDomain,
  type FixtureExposureInput,
  type FixturePlanStep,
  type FixtureFreshPrepareFacts,
  type FixtureStepId,
  type FixturePredecessorBinding,
  type FixtureWalletRole,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import { parseFixtureFreshPrepareFacts } from "./fixture-prepare-resolver.js";

const maximumTimeoutMs = 15_000;

export const FIXTURE_BLOCKER_CODES = [
  "ENDPOINT",
  "ROLE_MISMATCH",
  "OWNER_MISMATCH",
  "IDENTITY_DRIFT",
  "CONTRACT_DRIFT",
  "DESCRIPTOR_DRIFT",
  "SYMBOL_DRIFT",
  "QUOTE_DRIFT",
  "FEE_DRIFT",
  "AUTHORITY_DRIFT",
  "SYNC_DRIFT",
  "ALLOWANCE_DRIFT",
  "LISTING_DRIFT",
  "TRANSACTION_UNCERTAIN",
  "ACTIVE_WINDOW_DRIFT",
  "BALANCE_INSUFFICIENT",
  "PREDECESSOR_DRIFT",
  "PUBLIC_NODE_UNCONFIRMED",
  "FRESHNESS_EXPIRED"
] as const;
export type FixtureBlockerCode = (typeof FIXTURE_BLOCKER_CODES)[number];

export interface FixtureReadinessFacts {
  readonly stepId: string;
  readonly chainId: FixtureChainId;
  readonly domain: FixtureDomain;
  readonly walletRole: FixtureWalletRole;
  readonly walletAddress: string;
  readonly ownerNyxUserId: string;
  readonly observedAt: string;
  readonly expiresAt: string;
  readonly contractSetHash: string;
  readonly descriptorHash: string;
  readonly predecessorBindings: readonly FixturePredecessorBinding[];
  readonly valueRaw: string;
  readonly newAllowanceRaw: string;
  readonly feeReserveRaw: string;
  readonly endpointReady: boolean;
  readonly walletAccessible: boolean;
  readonly identityMatches: boolean;
  readonly symbolMatches: boolean;
  readonly quoteCurrent: boolean;
  readonly feeCurrent: boolean;
  readonly authorityMatches: boolean;
  readonly syncConfirmed: boolean;
  readonly allowanceExact: boolean;
  readonly listingMatches: boolean;
  readonly transactionClear: boolean;
  readonly activeWindow: boolean;
  readonly balanceSufficient: boolean;
  readonly publicNodeConfirmed: boolean;
  readonly observedStateDigest: string;
  readonly prepareFacts: FixtureFreshPrepareFacts;
}

export interface FixtureReadinessContext {
  readonly plan: ReviewedFixturePlan;
  readonly step: FixturePlanStep;
  readonly checkedAt: string;
  readonly phase: FixtureReadinessPhase;
  readonly predecessorProjection: readonly FixturePredecessorBinding[];
  readonly predecessorPublicFacts: readonly FixturePredecessorPublicFact[];
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export type FixtureReadinessPhase = "PREFLIGHT" | "PREPARE_FRONTIER";

export interface FixtureReadinessRequest {
  readonly plan: ReviewedFixturePlan;
  readonly step: FixturePlanStep;
  readonly checkedAt: string;
  readonly phase: FixtureReadinessPhase;
  readonly predecessorProjection: readonly FixturePredecessorBinding[];
  readonly predecessorPublicFacts?: readonly FixturePredecessorPublicFact[];
}

export interface FixturePredecessorPublicFact {
  readonly stepId: string;
  readonly transactionId: string;
  readonly effectDigest: string;
  readonly observedStateDigest: string;
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
  readonly listingId?: string;
}

export interface FixtureReadinessReader {
  read(context: FixtureReadinessContext): Promise<FixtureReadinessFacts>;
}

export type FixtureReadinessResult =
  | {
      readonly status: "READY";
      readonly checkedAt: string;
      readonly expiresAt: string;
      readonly walletRole: FixtureWalletRole;
      readonly walletAddress: string;
      readonly ownerNyxUserId: string;
      readonly chainId: FixtureChainId;
      readonly domain: FixtureDomain;
      readonly valueRaw: string;
      readonly newAllowanceRaw: string;
      readonly feeReserveRaw: string;
      readonly contractSetHash: string;
      readonly descriptorHash: string;
      readonly predecessorBindings: readonly FixturePredecessorBinding[];
      readonly observedStateDigest: string;
      readonly prepareFacts: FixtureFreshPrepareFacts;
    }
  | {
      readonly status: "DEFERRED";
      readonly reason: "PREDECESSOR_UNCONFIRMED";
      readonly predecessorStepIds: readonly string[];
    }
  | {
      readonly status: "BLOCKED";
      readonly blockerCode: FixtureBlockerCode;
    };

export interface FixtureReadinessBoundary {
  evaluate(request: FixtureReadinessRequest): Promise<FixtureReadinessResult>;
}

export interface FixtureExposureForecastFacts extends FixtureExposureInput {
  readonly stepId: string;
  readonly chainId: FixtureChainId;
  readonly observedAt: string;
  readonly expiresAt: string;
}

export interface FixtureExposureForecastContext {
  readonly plan: ReviewedFixturePlan;
  readonly step: FixturePlanStep;
  readonly checkedAt: string;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export interface FixtureExposureForecastReader {
  read(context: FixtureExposureForecastContext): Promise<FixtureExposureForecastFacts>;
}

export type FixtureExposureForecastResult =
  | ({
      readonly status: "FORECAST";
      readonly stepId: string;
      readonly chainId: FixtureChainId;
      readonly checkedAt: string;
      readonly expiresAt: string;
    } & FixtureExposureInput)
  | {
      readonly status: "BLOCKED";
      readonly blockerCode: FixtureBlockerCode;
    };

export interface FixtureExposureForecastBoundary {
  forecast(request: {
    readonly plan: ReviewedFixturePlan;
    readonly step: FixturePlanStep;
    readonly checkedAt: string;
  }): Promise<FixtureExposureForecastResult>;
}

export class FixtureReadinessService implements FixtureReadinessBoundary {
  private readonly timeoutMs: number;

  constructor(
    private readonly reader: FixtureReadinessReader,
    options: { readonly timeoutMs?: number } = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? maximumTimeoutMs;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > maximumTimeoutMs) {
      throw new Error("Fixture readiness timeout must be between 1 and 15000 milliseconds");
    }
  }

  async evaluate(request: FixtureReadinessRequest): Promise<FixtureReadinessResult> {
    requireUtc(request.checkedAt, "readiness check");
    if (!projectionCanSatisfy(request.step.predecessorStepIds, request.predecessorProjection)) {
      return blocked("PREDECESSOR_DRIFT");
    }
    if (request.predecessorProjection.length < request.step.predecessorStepIds.length) {
      return request.phase === "PREFLIGHT"
        ? deferred(request.step.predecessorStepIds)
        : blocked("PREDECESSOR_DRIFT");
    }
    const signal = AbortSignal.timeout(this.timeoutMs);
    let facts: FixtureReadinessFacts;
    try {
      facts = await readWithAbort(this.reader.read({
        ...request,
        predecessorPublicFacts: request.predecessorPublicFacts ?? [],
        timeoutMs: this.timeoutMs,
        signal
      }), signal);
    } catch {
      return blocked("ENDPOINT");
    }
    const blockerCode = evaluateBlocker(
      request.plan,
      request.step,
      request.checkedAt,
      request.predecessorProjection,
      facts
    );
    if (blockerCode !== undefined) return blocked(blockerCode);
    let prepareFacts: FixtureFreshPrepareFacts;
    try {
      prepareFacts = parseFixtureFreshPrepareFacts(facts.prepareFacts, request.step.stepId as FixtureStepId);
    } catch {
      return blocked("IDENTITY_DRIFT");
    }
    return Object.freeze({
      status: "READY",
      checkedAt: request.checkedAt,
      expiresAt: facts.expiresAt,
      walletRole: facts.walletRole,
      walletAddress: facts.walletAddress,
      ownerNyxUserId: facts.ownerNyxUserId,
      chainId: facts.chainId,
      domain: facts.domain,
      valueRaw: facts.valueRaw,
      newAllowanceRaw: facts.newAllowanceRaw,
      feeReserveRaw: facts.feeReserveRaw,
      contractSetHash: facts.contractSetHash,
      descriptorHash: facts.descriptorHash,
      predecessorBindings: Object.freeze(facts.predecessorBindings.map((entry) => Object.freeze({ ...entry }))),
      observedStateDigest: facts.observedStateDigest,
      prepareFacts
    });
  }
}

export class FixtureExposureForecastService implements FixtureExposureForecastBoundary {
  private readonly timeoutMs: number;

  constructor(
    private readonly reader: FixtureExposureForecastReader,
    options: { readonly timeoutMs?: number } = {}
  ) {
    this.timeoutMs = options.timeoutMs ?? maximumTimeoutMs;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > maximumTimeoutMs) {
      throw new Error("Fixture exposure forecast timeout must be between 1 and 15000 milliseconds");
    }
  }

  async forecast(request: {
    readonly plan: ReviewedFixturePlan;
    readonly step: FixturePlanStep;
    readonly checkedAt: string;
  }): Promise<FixtureExposureForecastResult> {
    requireUtc(request.checkedAt, "exposure forecast");
    const signal = AbortSignal.timeout(this.timeoutMs);
    let facts: FixtureExposureForecastFacts;
    try {
      facts = await readWithAbort(this.reader.read({
        ...request,
        timeoutMs: this.timeoutMs,
        signal
      }), signal);
    } catch {
      return forecastBlocked("ENDPOINT");
    }
    if (facts.stepId !== request.step.stepId || facts.chainId !== request.step.chainId) {
      return forecastBlocked("IDENTITY_DRIFT");
    }
    if (
      !isFresh(request.checkedAt, facts.observedAt, facts.expiresAt) ||
      !isWithinReviewedExpiry(request.checkedAt, facts.expiresAt, request.step.expiresAt)
    ) {
      return forecastBlocked("FRESHNESS_EXPIRED");
    }
    try {
      return Object.freeze({
        status: "FORECAST",
        stepId: facts.stepId,
        chainId: facts.chainId,
        checkedAt: request.checkedAt,
        expiresAt: facts.expiresAt,
        valueRaw: requireRaw(facts.valueRaw),
        newAllowanceRaw: requireRaw(facts.newAllowanceRaw),
        feeReserveRaw: requireRaw(facts.feeReserveRaw)
      });
    } catch {
      return forecastBlocked("FEE_DRIFT");
    }
  }
}

function evaluateBlocker(
  plan: ReviewedFixturePlan,
  step: FixturePlanStep,
  checkedAt: string,
  predecessorProjection: readonly FixturePredecessorBinding[],
  facts: FixtureReadinessFacts
): FixtureBlockerCode | undefined {
  if (!facts.endpointReady) return "ENDPOINT";
  if (facts.stepId !== step.stepId || facts.chainId !== step.chainId || facts.domain !== step.domain) {
    return "IDENTITY_DRIFT";
  }
  if (facts.walletRole !== step.walletRole) return "ROLE_MISMATCH";
  const wallet = plan.wallets[step.walletRole];
  if (facts.ownerNyxUserId !== wallet.ownerNyxUserId) return "OWNER_MISMATCH";
  if (!facts.walletAccessible || facts.walletAddress !== wallet.address || !facts.identityMatches) {
    return "IDENTITY_DRIFT";
  }
  if (facts.contractSetHash !== plan.contractSetHashes[step.chainId]) return "CONTRACT_DRIFT";
  if (facts.descriptorHash !== plan.descriptorHashes[step.domain]) return "DESCRIPTOR_DRIFT";
  if (!facts.symbolMatches) return "SYMBOL_DRIFT";
  if (!facts.quoteCurrent) return "QUOTE_DRIFT";
  if (!facts.feeCurrent) return "FEE_DRIFT";
  if (!facts.authorityMatches) return "AUTHORITY_DRIFT";
  if (!facts.syncConfirmed) return "SYNC_DRIFT";
  if (!facts.allowanceExact) return "ALLOWANCE_DRIFT";
  if (!facts.listingMatches) return "LISTING_DRIFT";
  if (!facts.transactionClear) return "TRANSACTION_UNCERTAIN";
  if (!facts.activeWindow) return "ACTIVE_WINDOW_DRIFT";
  if (!facts.balanceSufficient) return "BALANCE_INSUFFICIENT";
  if (!facts.publicNodeConfirmed) return "PUBLIC_NODE_UNCONFIRMED";
  if (
    !isFresh(checkedAt, facts.observedAt, facts.expiresAt) ||
    !isWithinReviewedExpiry(checkedAt, facts.expiresAt, step.expiresAt)
  ) return "FRESHNESS_EXPIRED";
  if (
    !samePredecessors(step.predecessorStepIds, facts.predecessorBindings) ||
    !samePredecessorProjection(predecessorProjection, facts.predecessorBindings)
  ) {
    return "PREDECESSOR_DRIFT";
  }
  if (!/^[0-9a-f]{64}$/u.test(facts.observedStateDigest)) return "IDENTITY_DRIFT";
  for (const binding of facts.predecessorBindings) {
    if (
      !/^[0-9a-f]{64}$/u.test(binding.effectDigest) ||
      !/^[0-9a-f]{64}$/u.test(binding.stateDigest)
    ) {
      return "PREDECESSOR_DRIFT";
    }
  }
  try {
    fixtureDigest({
      valueRaw: requireRaw(facts.valueRaw),
      newAllowanceRaw: requireRaw(facts.newAllowanceRaw),
      feeReserveRaw: requireRaw(facts.feeReserveRaw)
    });
  } catch {
    return "FEE_DRIFT";
  }
  return undefined;
}

function samePredecessors(
  expected: readonly string[],
  actual: readonly FixturePredecessorBinding[]
): boolean {
  return actual.length === expected.length && actual.every((entry, index) => entry.stepId === expected[index]);
}

function projectionCanSatisfy(
  expected: readonly string[],
  projection: readonly FixturePredecessorBinding[]
): boolean {
  return projection.length <= expected.length && projection.every((entry, index) =>
    entry.stepId === expected[index] && /^[0-9a-f]{64}$/u.test(entry.effectDigest) &&
    /^[0-9a-f]{64}$/u.test(entry.stateDigest));
}

function samePredecessorProjection(
  expected: readonly FixturePredecessorBinding[],
  actual: readonly FixturePredecessorBinding[]
): boolean {
  return expected.length === actual.length && expected.every((entry, index) => {
    const observed = actual[index];
    return observed !== undefined && entry.stepId === observed.stepId &&
      entry.effectDigest === observed.effectDigest && entry.stateDigest === observed.stateDigest;
  });
}

function isFresh(checkedAt: string, observedAt: string, expiresAt: string): boolean {
  try {
    const checked = requireUtc(checkedAt, "checkedAt");
    const observed = requireUtc(observedAt, "observedAt");
    const expiry = requireUtc(expiresAt, "expiresAt");
    return Date.parse(observed) <= Date.parse(checked) && Date.parse(expiry) > Date.parse(checked);
  } catch {
    return false;
  }
}

function isWithinReviewedExpiry(checkedAt: string, factsExpiry: string, reviewedExpiry: string): boolean {
  try {
    const checked = requireUtc(checkedAt, "checkedAt");
    const facts = requireUtc(factsExpiry, "facts expiresAt");
    const reviewed = requireUtc(reviewedExpiry, "reviewed expiresAt");
    return Date.parse(checked) < Date.parse(reviewed) && Date.parse(facts) <= Date.parse(reviewed);
  } catch {
    return false;
  }
}

function requireRaw(value: string): string {
  if (!/^(0|[1-9][0-9]*)$/u.test(value) || BigInt(value) > 9_223_372_036_854_775_807n) {
    throw new Error("Fixture readiness exposure must be a raw integer");
  }
  return value;
}

function requireUtc(value: string, label: string): string {
  const parsed = new Date(value);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(value) ||
    !Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value
  ) {
    throw new Error(`Fixture ${label} must be an exact UTC timestamp`);
  }
  return value;
}

function blocked(blockerCode: FixtureBlockerCode): FixtureReadinessResult {
  return Object.freeze({ status: "BLOCKED", blockerCode });
}

function deferred(predecessorStepIds: readonly string[]): FixtureReadinessResult {
  return Object.freeze({
    status: "DEFERRED",
    reason: "PREDECESSOR_UNCONFIRMED",
    predecessorStepIds: Object.freeze([...predecessorStepIds])
  });
}

function forecastBlocked(blockerCode: FixtureBlockerCode): FixtureExposureForecastResult {
  return Object.freeze({ status: "BLOCKED", blockerCode });
}

async function readWithAbort<Result>(operation: Promise<Result>, signal: AbortSignal): Promise<Result> {
  if (signal.aborted) throw signal.reason;
  return await new Promise<Result>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
