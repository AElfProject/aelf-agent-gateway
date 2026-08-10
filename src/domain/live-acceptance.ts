import { createHash } from "node:crypto";
import type { DuplicateTransactionOutcome } from "./transaction-effect.js";

export const PUBLIC_EVIDENCE_STATUSES = ["PASS", "BLOCKED_EXTERNAL", "NOT_RUN"] as const;
export type PublicEvidenceStatus = (typeof PUBLIC_EVIDENCE_STATUSES)[number];

export const LIVE_RUN_MODES = ["PREFLIGHT", "EXECUTING", "STOPPED", "COMPLETE"] as const;
export type LiveRunMode = (typeof LIVE_RUN_MODES)[number];

export const DISPATCH_OBSERVATIONS = [
  "NOT_STARTED",
  "PREPARED",
  "APPROVED",
  "PENDING",
  "CONFIRMED",
  "FAILED",
  "UNKNOWN"
] as const;
export type DispatchObservation = (typeof DISPATCH_OBSERVATIONS)[number];

export const LIVE_DOMAINS = ["CORE", "AWAKEN", "DAO", "NFT", "TOKEN"] as const;
export type LiveDomain = (typeof LIVE_DOMAINS)[number];

export type LiveChainId = "AELF" | "tDVV" | "n/a";
export type LiveBudgetClass = "NORMAL" | "TOKEN";
export type LiveCaseClassification = "READ" | "WRITE";

export type LiveAcceptanceErrorCode =
  | "LIVE_AMOUNT_INVALID"
  | "LIVE_AMOUNT_NEGATIVE"
  | "LIVE_AMOUNT_OVERFLOW"
  | "LIVE_BUDGET_CAP_INVALID"
  | "LIVE_BUDGET_EXCEEDED"
  | "LIVE_CASE_UNKNOWN"
  | "LIVE_CONFIRMATION_INVALID"
  | "LIVE_EFFECT_INVALID"
  | "LIVE_IDENTIFIER_INVALID"
  | "LIVE_LEDGER_FORMAT_INVALID"
  | "LIVE_TOKEN_APPROVAL_INVALID"
  | "LIVE_UNIT_MISMATCH";

export class LiveAcceptanceError extends Error {
  readonly code: LiveAcceptanceErrorCode;
  readonly traceId: string;

  constructor(code: LiveAcceptanceErrorCode, message: string, traceId = "live-acceptance") {
    super(message);
    this.name = "LiveAcceptanceError";
    this.code = code;
    this.traceId = traceId;
  }
}

export interface LiveCaseDescriptor {
  readonly caseId: string;
  readonly domain: LiveDomain;
  readonly chainId: LiveChainId;
  readonly classification: LiveCaseClassification;
  readonly budgetClass: LiveBudgetClass;
  readonly scenarioCapRaw?: string;
  readonly quantityCap?: string;
  readonly initialStatus: "NOT_RUN";
}

const normalCaseCapRaw = "1000000"; // 0.01 ELF at eight decimals.
const dynamicTokenCapCeilingRaw = "9223372036854775807";

export const LIVE_CASE_CATALOG = Object.freeze([
  descriptor("CORE-01", "CORE", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw),
  descriptor("CORE-02", "CORE", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw),
  descriptor("AWAKEN-01", "AWAKEN", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw),
  descriptor("DAO-01", "DAO", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw),
  descriptor("DAO-02", "DAO", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw),
  descriptor("NFT-01", "NFT", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw, "1"),
  descriptor("NFT-02", "NFT", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw, "1"),
  descriptor("NFT-03", "NFT", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw, "1"),
  descriptor("NFT-04", "NFT", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw, "1"),
  descriptor("NFT-05", "NFT", "tDVV", "WRITE", "NORMAL", normalCaseCapRaw, "1"),
  descriptor("TOKEN-01", "TOKEN", "AELF", "READ", "TOKEN"),
  descriptor("TOKEN-02", "TOKEN", "AELF", "WRITE", "TOKEN", dynamicTokenCapCeilingRaw, "1"),
  descriptor("TOKEN-03", "TOKEN", "AELF", "WRITE", "TOKEN", dynamicTokenCapCeilingRaw, "1"),
  descriptor("TOKEN-04", "TOKEN", "tDVV", "WRITE", "TOKEN", dynamicTokenCapCeilingRaw)
] satisfies readonly LiveCaseDescriptor[]);

export type LiveCaseId = (typeof LIVE_CASE_CATALOG)[number]["caseId"];

const caseDescriptorById = new Map<string, LiveCaseDescriptor>(
  LIVE_CASE_CATALOG.map((entry) => [entry.caseId, entry])
);

function descriptor<const CaseId extends string>(
  caseId: CaseId,
  domain: LiveDomain,
  chainId: LiveChainId,
  classification: LiveCaseClassification,
  budgetClass: LiveBudgetClass,
  scenarioCapRaw?: string,
  quantityCap?: string
): LiveCaseDescriptor & { readonly caseId: CaseId } {
  return {
    caseId,
    domain,
    chainId,
    classification,
    budgetClass,
    ...(scenarioCapRaw === undefined ? {} : { scenarioCapRaw }),
    ...(quantityCap === undefined ? {} : { quantityCap }),
    initialStatus: "NOT_RUN"
  };
}

export interface ExactUnit {
  readonly symbol: string;
  readonly decimals: number;
}

export interface NormalBudgetState extends ExactUnit {
  readonly capRaw: string;
  readonly reservations: readonly NormalBudgetReservation[];
  readonly confirmations: readonly NormalBudgetConfirmation[];
}

export interface NormalBudgetReservation extends ExactUnit {
  readonly reservationId: string;
  readonly caseId: string;
  readonly operatorCaseCapRaw: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeRaw: string;
  readonly exposureRaw: string;
}

export interface NormalBudgetConfirmation extends ExactUnit {
  readonly reservationId: string;
  readonly confirmationId: string;
  readonly caseId: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeRaw: string;
  readonly exposureRaw: string;
}

export interface NormalBudgetSnapshot {
  readonly capRaw: string;
  readonly confirmedRaw: string;
  readonly remainingRaw: string;
  readonly reservedRaw: string;
}

interface NormalBudgetInput extends ExactUnit {
  readonly capRaw: unknown;
}

interface NormalReservationInput extends ExactUnit {
  readonly reservationId: string;
  readonly caseId: string;
  readonly operatorCaseCapRaw: unknown;
  readonly valueRaw: unknown;
  readonly allowanceRaw: unknown;
  readonly feeRaw: unknown;
}

interface NormalConfirmationInput extends ExactUnit {
  readonly reservationId: string;
  readonly confirmationId: string;
  readonly valueRaw: unknown;
  readonly allowanceRaw: unknown;
  readonly feeRaw?: unknown;
  readonly effectKind?: unknown;
}

const maxSignedRaw = 9_223_372_036_854_775_807n;
const maxNormalElfRaw = 200_000_000n;

export function createNormalBudget(input: NormalBudgetInput): NormalBudgetState {
  assertElfUnit(input);
  const cap = parseRaw(input.capRaw, "normal cap", false);
  if (cap > maxNormalElfRaw) {
    throw new LiveAcceptanceError(
      "LIVE_BUDGET_CAP_INVALID",
      "Normal budget cap must be no greater than 2 ELF"
    );
  }

  return {
    symbol: input.symbol,
    decimals: input.decimals,
    capRaw: cap.toString(),
    reservations: [],
    confirmations: []
  };
}

export function reserveNormalBudget(
  state: NormalBudgetState,
  input: NormalReservationInput
): NormalBudgetState {
  assertBudgetState(state);
  assertSameUnit(state, input);
  assertBoundedIdentifier(input.reservationId, "reservation ID");
  if (
    state.reservations.some(({ reservationId }) => reservationId === input.reservationId) ||
    state.confirmations.some(({ reservationId }) => reservationId === input.reservationId)
  ) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Reservation ID must be unique");
  }

  const caseDescriptor = requireCaseDescriptor(input.caseId);
  if (caseDescriptor.budgetClass !== "NORMAL" || caseDescriptor.classification !== "WRITE") {
    throw new LiveAcceptanceError("LIVE_CASE_UNKNOWN", "Case does not use the normal write budget");
  }

  const operatorCap = parseRaw(input.operatorCaseCapRaw, "operator case cap", false);
  const scenarioCap = parseRaw(caseDescriptor.scenarioCapRaw, "scenario cap", false);
  const value = parseRaw(input.valueRaw, "value", true);
  const allowance = parseRaw(input.allowanceRaw, "allowance", true);
  const fee = parseRaw(input.feeRaw, "fee", true);
  const exposure = checkedAdd(value, allowance, fee);

  if (exposure > scenarioCap) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Reservation exceeds the scenario cap");
  }
  if (exposure > operatorCap) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Reservation exceeds the operator cap");
  }

  const snapshot = normalBudgetSnapshot(state);
  if (exposure > BigInt(snapshot.remainingRaw)) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Reservation exceeds aggregate remaining budget");
  }

  const reservation: NormalBudgetReservation = {
    reservationId: input.reservationId,
    caseId: input.caseId,
    operatorCaseCapRaw: operatorCap.toString(),
    valueRaw: value.toString(),
    allowanceRaw: allowance.toString(),
    feeRaw: fee.toString(),
    exposureRaw: exposure.toString(),
    symbol: state.symbol,
    decimals: state.decimals
  };

  return { ...state, reservations: [...state.reservations, reservation] };
}

export function confirmNormalReservation(
  state: NormalBudgetState,
  input: NormalConfirmationInput
): NormalBudgetState {
  assertBudgetState(state);
  assertSameUnit(state, input);
  assertBoundedIdentifier(input.confirmationId, "confirmation ID");
  if (input.effectKind !== undefined && input.effectKind !== "CONFIRMED") {
    throw new LiveAcceptanceError("LIVE_EFFECT_INVALID", "Unknown confirmed effect kind");
  }
  if (input.feeRaw === undefined) {
    throw new LiveAcceptanceError("LIVE_CONFIRMATION_INVALID", "Confirmed fee is required");
  }

  const value = parseRaw(input.valueRaw, "confirmed value", true);
  const allowance = parseRaw(input.allowanceRaw, "confirmed allowance", true);
  const fee = parseRaw(input.feeRaw, "confirmed fee", true);
  const exposure = checkedAdd(value, allowance, fee);
  const existing = state.confirmations.find(({ confirmationId }) => confirmationId === input.confirmationId);
  if (existing !== undefined) {
    if (
      existing.reservationId !== input.reservationId ||
      existing.valueRaw !== value.toString() ||
      existing.allowanceRaw !== allowance.toString() ||
      existing.feeRaw !== fee.toString()
    ) {
      throw new LiveAcceptanceError(
        "LIVE_CONFIRMATION_INVALID",
        "Duplicate confirmation does not match the recorded confirmation"
      );
    }
    return state;
  }

  const reservation = state.reservations.find(({ reservationId }) => reservationId === input.reservationId);
  if (reservation === undefined) {
    throw new LiveAcceptanceError("LIVE_CONFIRMATION_INVALID", "Confirmation has no matching reservation");
  }
  if (exposure > BigInt(reservation.exposureRaw)) {
    throw new LiveAcceptanceError(
      "LIVE_CONFIRMATION_INVALID",
      "Confirmed spend exceeds the worst-case reservation"
    );
  }

  const remainingReservations = state.reservations.filter(
    ({ reservationId }) => reservationId !== input.reservationId
  );
  const confirmation: NormalBudgetConfirmation = {
    reservationId: input.reservationId,
    confirmationId: input.confirmationId,
    caseId: reservation.caseId,
    valueRaw: value.toString(),
    allowanceRaw: allowance.toString(),
    feeRaw: fee.toString(),
    exposureRaw: exposure.toString(),
    symbol: state.symbol,
    decimals: state.decimals
  };
  const next = {
    ...state,
    reservations: remainingReservations,
    confirmations: [...state.confirmations, confirmation]
  };
  assertBudgetState(next);
  return next;
}

export function normalBudgetSnapshot(state: NormalBudgetState): NormalBudgetSnapshot {
  assertBudgetState(state);
  const cap = BigInt(state.capRaw);
  const reserved = sumRaw(state.reservations.map(({ exposureRaw }) => exposureRaw));
  const confirmed = sumRaw(state.confirmations.map(({ exposureRaw }) => exposureRaw));
  const remaining = cap - reserved - confirmed;
  if (remaining < 0n) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Normal budget accounting exceeds its cap");
  }
  return {
    capRaw: cap.toString(),
    confirmedRaw: confirmed.toString(),
    remainingRaw: remaining.toString(),
    reservedRaw: reserved.toString()
  };
}

function assertBudgetState(state: NormalBudgetState): void {
  assertElfUnit(state);
  const cap = parseRaw(state.capRaw, "normal cap", false);
  if (cap > maxNormalElfRaw) {
    throw new LiveAcceptanceError("LIVE_BUDGET_CAP_INVALID", "Normal budget cap exceeds 2 ELF");
  }
  for (const entry of [...state.reservations, ...state.confirmations]) {
    assertSameUnit(state, entry);
    if (checkedAdd(parseRaw(entry.valueRaw, "value", true), parseRaw(entry.allowanceRaw, "allowance", true), parseRaw(entry.feeRaw, "fee", true)).toString() !== entry.exposureRaw) {
      throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Budget accounting is inconsistent");
    }
  }
}

export interface UnapprovedTokenBudget {
  readonly status: "UNAPPROVED";
  readonly runId: string;
  readonly quoteObservation?: TokenQuoteObservation;
}

export interface ApprovedTokenBudget extends ExactUnit {
  readonly status: "APPROVED";
  readonly runId: string;
  readonly quoteDigest: string;
  readonly contractSetHash: string;
  readonly chainId: "AELF";
  readonly quoteSymbol: string;
  readonly quoteObservedAt: string;
  readonly quoteExpiresAt: string;
  readonly priceRaw: string;
  readonly feeEstimateRaw: string;
  readonly reserveRaw: string;
  readonly prerequisiteCount: number;
  readonly approvedCapRaw: string;
  readonly approvedAt: string;
  readonly reservations: readonly NormalBudgetReservation[];
  readonly confirmations: readonly NormalBudgetConfirmation[];
}

export type TokenBudgetState = UnapprovedTokenBudget | ApprovedTokenBudget;

interface TokenQuoteBinding extends ExactUnit {
  readonly runId: string;
  readonly quoteDigest: string;
  readonly contractSetHash: string;
  readonly chainId: LiveChainId;
  readonly quoteStatus: "AVAILABLE" | "AUCTION" | "REGISTERED" | "UNKNOWN";
  readonly quoteSymbol: string;
  readonly quoteObservedAt: string;
  readonly quoteExpiresAt: string;
  readonly priceRaw: unknown;
  readonly feeEstimateRaw: unknown;
  readonly reserveRaw: unknown;
  readonly prerequisiteCount: number;
}

export interface TokenQuoteObservation extends ExactUnit {
  readonly runId: string;
  readonly quoteDigest: string;
  readonly contractSetHash: string;
  readonly chainId: "AELF";
  readonly quoteStatus: "AVAILABLE" | "AUCTION" | "REGISTERED" | "UNKNOWN";
  readonly quoteSymbol: string;
  readonly quoteObservedAt: string;
  readonly quoteExpiresAt: string;
  readonly priceRaw: string;
  readonly feeEstimateRaw: string;
  readonly reserveRaw: string;
  readonly prerequisiteCount: number;
}

interface TokenApprovalInput extends TokenQuoteBinding {
  readonly approvedCapRaw?: unknown;
  readonly approvedAt: string;
}

export type TokenRevalidationInput = TokenQuoteBinding;

export function createUnapprovedTokenBudget(runId: string): UnapprovedTokenBudget {
  assertBoundedIdentifier(runId, "run ID");
  return { status: "UNAPPROVED", runId };
}

export function recordTokenQuoteObservation(
  state: UnapprovedTokenBudget,
  input: TokenQuoteBinding
): UnapprovedTokenBudget {
  validateTokenBinding(input);
  if (state.runId !== input.runId) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token quote must bind the current run");
  }
  return {
    status: "UNAPPROVED",
    runId: state.runId,
    quoteObservation: normalizeTokenQuoteObservation(input)
  };
}

export function approveTokenBudget(
  state: UnapprovedTokenBudget,
  input: TokenApprovalInput
): ApprovedTokenBudget {
  if (input.approvedCapRaw === undefined) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token approval requires an explicit cap");
  }
  validateTokenBinding(input);
  if (state.status !== "UNAPPROVED" || state.runId !== input.runId) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token approval must bind the current run");
  }
  if (input.quoteStatus !== "AVAILABLE") {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token quote must be available");
  }
  if (state.quoteObservation === undefined || !tokenQuoteMatches(state.quoteObservation, input)) {
    throw new LiveAcceptanceError(
      "LIVE_TOKEN_APPROVAL_INVALID",
      "Token approval must match the privately observed quote"
    );
  }
  const approvedAt = parseUtc(input.approvedAt, "Token approval timestamp");
  const expiresAt = parseUtc(input.quoteExpiresAt, "Token quote expiry");
  if (approvedAt.getTime() >= expiresAt.getTime()) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token quote is expired");
  }
  const price = parseRaw(input.priceRaw, "Token price", false);
  const fees = parseRaw(input.feeEstimateRaw, "Token fee estimate", true);
  const reserve = parseRaw(input.reserveRaw, "Token reserve", true);
  const completeCap = checkedAdd(price, fees, reserve);
  const approvedCap = parseRaw(input.approvedCapRaw, "approved Token cap", false);
  if (approvedCap < completeCap) {
    throw new LiveAcceptanceError(
      "LIVE_TOKEN_APPROVAL_INVALID",
      "Approved amount does not cover the complete Token cap"
    );
  }

  return {
    status: "APPROVED",
    runId: input.runId,
    quoteDigest: input.quoteDigest,
    contractSetHash: input.contractSetHash,
    chainId: "AELF",
    quoteSymbol: input.quoteSymbol,
    quoteObservedAt: input.quoteObservedAt,
    quoteExpiresAt: input.quoteExpiresAt,
    priceRaw: price.toString(),
    feeEstimateRaw: fees.toString(),
    reserveRaw: reserve.toString(),
    prerequisiteCount: input.prerequisiteCount,
    approvedCapRaw: approvedCap.toString(),
    approvedAt: input.approvedAt,
    symbol: input.symbol,
    decimals: input.decimals,
    reservations: [],
    confirmations: []
  };
}

export function reserveTokenBudget(
  state: ApprovedTokenBudget,
  input: NormalReservationInput
): ApprovedTokenBudget {
  tokenBudgetSnapshot(state);
  assertSameUnit(state, input);
  assertBoundedIdentifier(input.reservationId, "Token reservation ID");
  if (
    state.reservations.some(({ reservationId }) => reservationId === input.reservationId) ||
    state.confirmations.some(({ reservationId }) => reservationId === input.reservationId)
  ) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Token reservation ID must be unique");
  }
  const descriptor = requireCaseDescriptor(input.caseId);
  if (descriptor.budgetClass !== "TOKEN" || descriptor.classification !== "WRITE") {
    throw new LiveAcceptanceError("LIVE_CASE_UNKNOWN", "Case does not use the Token write budget");
  }
  const operatorCap = parseRaw(input.operatorCaseCapRaw, "operator Token case cap", false);
  const value = parseRaw(input.valueRaw, "Token value", true);
  const allowance = parseRaw(input.allowanceRaw, "Token allowance", true);
  const fee = parseRaw(input.feeRaw, "Token fee", true);
  const exposure = checkedAdd(value, allowance, fee);
  if (exposure > operatorCap) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Reservation exceeds the operator Token cap");
  }
  if (exposure > BigInt(tokenBudgetSnapshot(state).remainingRaw)) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Reservation exceeds remaining Token budget");
  }
  return {
    ...state,
    reservations: [...state.reservations, {
      reservationId: input.reservationId,
      caseId: input.caseId,
      operatorCaseCapRaw: operatorCap.toString(),
      valueRaw: value.toString(),
      allowanceRaw: allowance.toString(),
      feeRaw: fee.toString(),
      exposureRaw: exposure.toString(),
      symbol: state.symbol,
      decimals: state.decimals
    }]
  };
}

export function confirmTokenReservation(
  state: ApprovedTokenBudget,
  input: NormalConfirmationInput
): ApprovedTokenBudget {
  tokenBudgetSnapshot(state);
  assertSameUnit(state, input);
  if (input.feeRaw === undefined) {
    throw new LiveAcceptanceError("LIVE_CONFIRMATION_INVALID", "Confirmed Token fee is required");
  }
  const value = parseRaw(input.valueRaw, "confirmed Token value", true);
  const allowance = parseRaw(input.allowanceRaw, "confirmed Token allowance", true);
  const fee = parseRaw(input.feeRaw, "confirmed Token fee", true);
  const exposure = checkedAdd(value, allowance, fee);
  const existing = state.confirmations.find(({ confirmationId }) => confirmationId === input.confirmationId);
  if (existing !== undefined) {
    if (
      existing.reservationId !== input.reservationId ||
      existing.valueRaw !== value.toString() ||
      existing.allowanceRaw !== allowance.toString() ||
      existing.feeRaw !== fee.toString()
    ) {
      throw new LiveAcceptanceError("LIVE_CONFIRMATION_INVALID", "Token confirmation does not match the ledger");
    }
    return state;
  }
  const reservation = state.reservations.find(({ reservationId }) => reservationId === input.reservationId);
  if (reservation === undefined || exposure > BigInt(reservation.exposureRaw)) {
    throw new LiveAcceptanceError("LIVE_CONFIRMATION_INVALID", "Token confirmation exceeds its reservation");
  }
  const next: ApprovedTokenBudget = {
    ...state,
    reservations: state.reservations.filter(({ reservationId }) => reservationId !== input.reservationId),
    confirmations: [...state.confirmations, {
      reservationId: input.reservationId,
      confirmationId: input.confirmationId,
      caseId: reservation.caseId,
      valueRaw: value.toString(),
      allowanceRaw: allowance.toString(),
      feeRaw: fee.toString(),
      exposureRaw: exposure.toString(),
      symbol: state.symbol,
      decimals: state.decimals
    }]
  };
  tokenBudgetSnapshot(next);
  return next;
}

export function tokenBudgetSnapshot(state: ApprovedTokenBudget): NormalBudgetSnapshot {
  assertElfUnit(state);
  const cap = parseRaw(state.approvedCapRaw, "approved Token cap", false);
  for (const entry of [...state.reservations, ...state.confirmations]) {
    assertSameUnit(state, entry);
    if (checkedAdd(
      parseRaw(entry.valueRaw, "Token value", true),
      parseRaw(entry.allowanceRaw, "Token allowance", true),
      parseRaw(entry.feeRaw, "Token fee", true)
    ).toString() !== entry.exposureRaw) {
      throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Token budget accounting is inconsistent");
    }
  }
  const reserved = sumRaw(state.reservations.map(({ exposureRaw }) => exposureRaw));
  const confirmed = sumRaw(state.confirmations.map(({ exposureRaw }) => exposureRaw));
  const remaining = cap - reserved - confirmed;
  if (remaining < 0n) {
    throw new LiveAcceptanceError("LIVE_BUDGET_EXCEEDED", "Token budget accounting exceeds its cap");
  }
  return {
    capRaw: cap.toString(),
    confirmedRaw: confirmed.toString(),
    remainingRaw: remaining.toString(),
    reservedRaw: reserved.toString()
  };
}

export function revalidateTokenBudget(
  state: TokenBudgetState,
  input: TokenRevalidationInput,
  checkedAt: string
): TokenBudgetState {
  if (input.chainId !== "AELF") {
    return createUnapprovedTokenBudget(input.runId);
  }
  validateTokenBinding(input);
  parseUtc(checkedAt, "Token quote check timestamp");
  if (state.status === "UNAPPROVED") return state;

  const matches =
    input.quoteStatus === "AVAILABLE" &&
    state.runId === input.runId &&
    state.quoteDigest === input.quoteDigest &&
    state.contractSetHash === input.contractSetHash &&
    state.chainId === input.chainId &&
    state.quoteSymbol === input.quoteSymbol &&
    state.quoteObservedAt === input.quoteObservedAt &&
    state.quoteExpiresAt === input.quoteExpiresAt &&
    state.priceRaw === parseRaw(input.priceRaw, "Token price", false).toString() &&
    state.feeEstimateRaw === parseRaw(input.feeEstimateRaw, "Token fee estimate", true).toString() &&
    state.reserveRaw === parseRaw(input.reserveRaw, "Token reserve", true).toString() &&
    state.prerequisiteCount === input.prerequisiteCount &&
    state.symbol === input.symbol &&
    state.decimals === input.decimals &&
    parseUtc(checkedAt, "Token quote check timestamp").getTime() <
      parseUtc(input.quoteExpiresAt, "Token quote expiry").getTime();

  return matches ? state : createUnapprovedTokenBudget(input.runId);
}

function validateTokenBinding(input: TokenQuoteBinding): void {
  assertBoundedIdentifier(input.runId, "run ID");
  assertDigest(input.quoteDigest, "quote digest");
  assertDigest(input.contractSetHash, "contract-set hash");
  if (input.chainId !== "AELF") {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", "Token prerequisite chain must be AELF");
  }
  if (!Number.isInteger(input.prerequisiteCount) || input.prerequisiteCount < 0 || input.prerequisiteCount > 16) {
    throw new LiveAcceptanceError(
      "LIVE_TOKEN_APPROVAL_INVALID",
      "Token prerequisite count must be an integer between zero and sixteen"
    );
  }
  assertElfUnit(input);
  if (!/^[A-Z]{1,10}$/u.test(input.quoteSymbol)) {
    throw new LiveAcceptanceError(
      "LIVE_TOKEN_APPROVAL_INVALID",
      "Token quote symbol must contain one to ten uppercase letters"
    );
  }
  const observedAt = parseUtc(input.quoteObservedAt, "Token quote observation timestamp");
  const expiresAt = parseUtc(input.quoteExpiresAt, "Token quote expiry");
  if (observedAt.getTime() >= expiresAt.getTime()) {
    throw new LiveAcceptanceError(
      "LIVE_TOKEN_APPROVAL_INVALID",
      "Token quote observation must precede expiry"
    );
  }
  parseRaw(input.priceRaw, "Token price", false);
  parseRaw(input.feeEstimateRaw, "Token fee estimate", true);
  parseRaw(input.reserveRaw, "Token reserve", true);
}

function normalizeTokenQuoteObservation(input: TokenQuoteBinding): TokenQuoteObservation {
  return {
    runId: input.runId,
    quoteDigest: input.quoteDigest,
    contractSetHash: input.contractSetHash,
    chainId: "AELF",
    quoteStatus: input.quoteStatus,
    quoteSymbol: input.quoteSymbol,
    quoteObservedAt: input.quoteObservedAt,
    quoteExpiresAt: input.quoteExpiresAt,
    priceRaw: parseRaw(input.priceRaw, "Token price", false).toString(),
    feeEstimateRaw: parseRaw(input.feeEstimateRaw, "Token fee estimate", true).toString(),
    reserveRaw: parseRaw(input.reserveRaw, "Token reserve", true).toString(),
    prerequisiteCount: input.prerequisiteCount,
    symbol: input.symbol,
    decimals: input.decimals
  };
}

function tokenQuoteMatches(observed: TokenQuoteObservation, input: TokenQuoteBinding): boolean {
  const current = normalizeTokenQuoteObservation(input);
  return Object.keys(current).every((key) =>
    observed[key as keyof TokenQuoteObservation] === current[key as keyof TokenQuoteObservation]
  );
}

function assertElfUnit(unit: ExactUnit): void {
  if (unit.symbol !== "ELF" || unit.decimals !== 8) {
    throw new LiveAcceptanceError("LIVE_UNIT_MISMATCH", "Normal and Token budgets require the ELF raw unit");
  }
}

function assertSameUnit(expected: ExactUnit, actual: ExactUnit): void {
  if (expected.symbol !== actual.symbol || expected.decimals !== actual.decimals) {
    throw new LiveAcceptanceError("LIVE_UNIT_MISMATCH", "Budget unit does not match the ledger unit");
  }
}

function requireCaseDescriptor(caseId: string): LiveCaseDescriptor {
  const found = caseDescriptorById.get(caseId);
  if (found === undefined) {
    throw new LiveAcceptanceError("LIVE_CASE_UNKNOWN", "Live acceptance case is not in the closed catalog");
  }
  return found;
}

function parseRaw(value: unknown, label: string, allowZero: boolean): bigint {
  if (typeof value !== "string") {
    throw new LiveAcceptanceError("LIVE_AMOUNT_INVALID", `${label} must be a canonical raw integer string`);
  }
  if (value.startsWith("-")) {
    throw new LiveAcceptanceError("LIVE_AMOUNT_NEGATIVE", `${label} must not be negative`);
  }
  if (!/^(0|[1-9][0-9]*)$/u.test(value)) {
    throw new LiveAcceptanceError("LIVE_AMOUNT_INVALID", `${label} must be a canonical raw integer string`);
  }
  const parsed = BigInt(value);
  if (!allowZero && parsed === 0n) {
    throw new LiveAcceptanceError("LIVE_AMOUNT_INVALID", `${label} must be greater than zero`);
  }
  if (parsed > maxSignedRaw) {
    throw new LiveAcceptanceError("LIVE_AMOUNT_OVERFLOW", `${label} causes raw-unit overflow`);
  }
  return parsed;
}

function checkedAdd(...values: readonly bigint[]): bigint {
  const total = values.reduce((sum, value) => sum + value, 0n);
  if (total > maxSignedRaw) {
    throw new LiveAcceptanceError("LIVE_AMOUNT_OVERFLOW", "Raw-unit sum overflow");
  }
  return total;
}

function sumRaw(values: readonly string[]): bigint {
  return checkedAdd(...values.map((value) => parseRaw(value, "ledger amount", true)));
}

function assertBoundedIdentifier(value: string, label: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(value)) {
    throw new LiveAcceptanceError("LIVE_IDENTIFIER_INVALID", `${label} is invalid`);
  }
}

function assertDigest(value: string, label: string): void {
  if (!/^[0-9a-f]{64}$/u.test(value)) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", `${label} must be a lowercase SHA-256 digest`);
  }
}

function parseUtc(value: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(value)) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", `${label} must be an exact UTC timestamp`);
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new LiveAcceptanceError("LIVE_TOKEN_APPROVAL_INVALID", `${label} must be a valid UTC timestamp`);
  }
  return parsed;
}

export const LIVE_STOP_REASONS = [
  "OPERATOR_STOP",
  "UNKNOWN_DISPATCH",
  "READINESS_DEGRADED",
  "BUDGET_MISMATCH",
  "PROVIDER_DRIFT",
  "CONTRACT_DRIFT",
  "ALLOWANCE_DRIFT",
  "SECRET_FINDING",
  "ROLLBACK_FAILED",
  "EXCEPTION",
  "SIGNAL"
] as const;
export type LiveStopReason = (typeof LIVE_STOP_REASONS)[number];

export const LIVE_OBSERVATION_CODES = [
  "NOT_EXECUTED",
  "READ_ONLY_CONFIRMED",
  "CONFIRMED_ON_CHAIN",
  "BLOCKED_BY_PREREQUISITE",
  "STOPPED_PENDING_RECONCILIATION",
  "FAILED_ON_CHAIN"
] as const;
export type LiveObservationCode = (typeof LIVE_OBSERVATION_CODES)[number];

export const EXTERNAL_PREREQUISITE_CODES = [
  "ENDPOINT",
  "ASSET",
  "AUTHORITY",
  "BALANCE",
  "FIXTURE",
  "LIQUIDITY",
  "STABLE_QUOTE",
  "TOKEN_APPROVAL",
  "CONTRACT_SET",
  "CASE_IDENTITY",
  "FRESHNESS",
  "ALREADY_CONFIRMED",
  "OWNER_WALLET",
  "RECIPIENT",
  "ALLOWANCE",
  "HARMLESS_CONTRACT",
  "PROPOSER_AUTHORITY",
  "ACTIVE_PROPOSAL",
  "VOTER_AUTHORITY",
  "DISPOSABLE_SYMBOL",
  "CREATOR_AUTHORITY",
  "OWNED_COLLECTION",
  "OWNED_ITEM",
  "ACTIVE_LISTING",
  "MAINCHAIN_FUNDING",
  "TOKEN_CREATE_SYNC",
  "ISSUE_AUTHORITY"
] as const;
export type ExternalPrerequisiteCode = (typeof EXTERNAL_PREREQUISITE_CODES)[number];

export interface RollbackDomainFlag {
  readonly domain: LiveDomain;
  readonly enabled: boolean;
}

export interface RollbackSnapshot {
  readonly gatewayWriteMode: "disabled" | "enabled";
  readonly approvalProvider: "LOCAL" | "NYXID";
  readonly domainWriteFlags: readonly RollbackDomainFlag[];
}

export interface LiveConfigurationSnapshot {
  readonly gatewayWriteMode: "disabled" | "enabled";
  readonly enabledDomains: readonly LiveDomain[];
  readonly approvalProvider: "LOCAL" | "NYXID";
}

export interface RollbackAudit {
  readonly bindingDigest: string;
  readonly attemptedAt: string;
  readonly verifiedAt: string;
  readonly outcome: "VERIFIED" | "FAILED";
  readonly observedSafeConfigDigest: string;
}

export interface ConfirmedCaseEffects extends ExactUnit {
  readonly confirmationId: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeRaw: string;
  readonly effectCount: number;
  readonly duplicateOutcome?: DuplicateTransactionOutcome | undefined;
  readonly publicValueRaw?: string | undefined;
  readonly publicSymbol?: string | undefined;
  readonly publicDecimals?: number | undefined;
}

export interface VerifiedReadObservation {
  readonly verificationId: string;
  readonly observedAt: string;
  readonly observationDigest: string;
}

export interface PrivateLiveCase {
  readonly caseId: string;
  readonly executedAt: string;
  readonly chainId: LiveChainId;
  readonly status: PublicEvidenceStatus;
  readonly dispatchState: DispatchObservation;
  readonly observationCode: LiveObservationCode;
  readonly prerequisiteCode?: ExternalPrerequisiteCode | undefined;
  readonly prepareId?: string | undefined;
  readonly transactionReference?: string | undefined;
  readonly traceId?: string | undefined;
  readonly confirmedEffects?: ConfirmedCaseEffects | undefined;
  readonly verifiedRead?: VerifiedReadObservation | undefined;
}

export interface PrivateLiveLedger {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly revision: string;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly mode: LiveRunMode;
  readonly activeDomain: LiveDomain | null;
  readonly normalBudget: NormalBudgetState;
  readonly tokenBudget: TokenBudgetState;
  readonly openingConfiguration: LiveConfigurationSnapshot;
  readonly rollbackSnapshot: RollbackSnapshot;
  readonly rollbackBindingDigest: string;
  readonly rollbackAudit: RollbackAudit | null;
  readonly cases: readonly PrivateLiveCase[];
  readonly degraded: boolean;
  readonly rollbackVerified: boolean;
  readonly stopReason?: LiveStopReason;
}

interface InitialLiveLedgerInput {
  readonly runId: string;
  readonly revision: string;
  readonly timestamp: string;
  readonly normalCapRaw: string;
  readonly rollbackSnapshot: RollbackSnapshot;
  readonly openingConfiguration?: LiveConfigurationSnapshot | undefined;
}

export function createInitialLiveLedger(input: InitialLiveLedgerInput): PrivateLiveLedger {
  assertBoundedIdentifier(input.runId, "run ID");
  assertRevision(input.revision);
  parseLedgerUtc(input.timestamp, "ledger timestamp");
  assertRollbackSnapshot(input.rollbackSnapshot);
  const openingConfiguration = input.openingConfiguration ?? configurationFromRollback(input.rollbackSnapshot);
  assertLiveConfigurationSnapshot(openingConfiguration);
  return {
    schemaVersion: 1,
    runId: input.runId,
    revision: input.revision,
    startedAt: input.timestamp,
    updatedAt: input.timestamp,
    mode: "PREFLIGHT",
    activeDomain: null,
    normalBudget: createNormalBudget({ symbol: "ELF", decimals: 8, capRaw: input.normalCapRaw }),
    tokenBudget: createUnapprovedTokenBudget(input.runId),
    openingConfiguration,
    rollbackSnapshot: input.rollbackSnapshot,
    rollbackBindingDigest: computeRollbackBindingDigest(openingConfiguration, input.rollbackSnapshot),
    rollbackAudit: null,
    cases: LIVE_CASE_CATALOG.map((entry) => ({
      caseId: entry.caseId,
      executedAt: input.timestamp,
      chainId: entry.chainId,
      status: entry.initialStatus,
      dispatchState: "NOT_STARTED",
      observationCode: "NOT_EXECUTED"
    })),
    degraded: false,
    rollbackVerified: false
  };
}

export function parsePrivateLiveLedger(value: unknown): PrivateLiveLedger {
  const root = requireRecord(value, "private ledger");
  assertExactKeys(root, [
    "schemaVersion",
    "runId",
    "revision",
    "startedAt",
    "updatedAt",
    "mode",
    "activeDomain",
    "normalBudget",
    "tokenBudget",
    "openingConfiguration",
    "rollbackSnapshot",
    "rollbackBindingDigest",
    "rollbackAudit",
    "cases",
    "degraded",
    "rollbackVerified"
  ], ["stopReason"]);
  if (root.schemaVersion !== 1) ledgerFormatError("Private ledger schema version is unsupported");
  const runId = requireString(root.runId, "run ID");
  assertBoundedIdentifier(runId, "run ID");
  const revision = requireString(root.revision, "revision");
  assertRevision(revision);
  const startedAt = requireString(root.startedAt, "startedAt");
  const updatedAt = requireString(root.updatedAt, "updatedAt");
  parseLedgerUtc(startedAt, "startedAt");
  parseLedgerUtc(updatedAt, "updatedAt");
  if (Date.parse(updatedAt) < Date.parse(startedAt)) ledgerFormatError("Ledger timestamps are inconsistent");
  const mode = requireEnum(root.mode, LIVE_RUN_MODES, "run mode");
  const activeDomain = root.activeDomain === null ? null : requireEnum(root.activeDomain, LIVE_DOMAINS, "active domain");
  const degraded = requireBoolean(root.degraded, "degraded");
  const rollbackVerified = requireBoolean(root.rollbackVerified, "rollback verification");
  const stopReason = root.stopReason === undefined
    ? undefined
    : requireEnum(root.stopReason, LIVE_STOP_REASONS, "stop reason");
  if (mode === "STOPPED" && stopReason === undefined) ledgerFormatError("Stopped ledger requires a stop reason");
  if (mode === "COMPLETE" && !rollbackVerified) ledgerFormatError("Complete ledger requires verified rollback");

  const normalBudget = parseNormalBudget(root.normalBudget);
  const tokenBudget = parseTokenBudget(root.tokenBudget, runId);
  const openingConfiguration = parseLiveConfigurationSnapshot(root.openingConfiguration);
  const rollbackSnapshot = parseRollbackSnapshot(root.rollbackSnapshot);
  const rollbackBindingDigest = requireString(root.rollbackBindingDigest, "rollback binding digest");
  assertDigest(rollbackBindingDigest, "rollback binding digest");
  if (computeRollbackBindingDigest(openingConfiguration, rollbackSnapshot) !== rollbackBindingDigest) {
    ledgerFormatError("Rollback binding digest does not match the opening configuration and snapshot");
  }
  const rollbackAudit = root.rollbackAudit === null ? null : parseRollbackAudit(root.rollbackAudit);
  if (rollbackAudit !== null && rollbackAudit.bindingDigest !== rollbackBindingDigest) {
    ledgerFormatError("Rollback audit does not match the opening configuration binding");
  }
  if (rollbackVerified !== (rollbackAudit?.outcome === "VERIFIED")) {
    ledgerFormatError("Rollback verification flag requires one matching verified recovery audit");
  }
  if (
    rollbackAudit?.outcome === "VERIFIED" &&
    rollbackAudit.observedSafeConfigDigest !== computeLiveConfigurationDigest({
      gatewayWriteMode: "disabled",
      enabledDomains: [],
      approvalProvider: "NYXID"
    })
  ) {
    ledgerFormatError("Verified rollback audit does not prove safe defaults");
  }
  if (mode === "COMPLETE" && rollbackAudit?.outcome !== "VERIFIED") {
    ledgerFormatError("Complete ledger requires a verified recovery audit");
  }
  const cases = parsePrivateCases(root.cases);
  assertCaseBudgetCoherence(cases, normalBudget, tokenBudget);

  return {
    schemaVersion: 1,
    runId,
    revision,
    startedAt,
    updatedAt,
    mode,
    activeDomain,
    normalBudget,
    tokenBudget,
    openingConfiguration,
    rollbackSnapshot,
    rollbackBindingDigest,
    rollbackAudit,
    cases,
    degraded,
    rollbackVerified,
    ...(stopReason === undefined ? {} : { stopReason })
  };
}

function parseNormalBudget(value: unknown): NormalBudgetState {
  const record = requireRecord(value, "normal budget");
  assertExactKeys(record, ["symbol", "decimals", "capRaw", "reservations", "confirmations"]);
  const state: NormalBudgetState = {
    symbol: requireString(record.symbol, "budget symbol"),
    decimals: requireInteger(record.decimals, "budget decimals"),
    capRaw: requireString(record.capRaw, "budget cap"),
    reservations: requireArray(record.reservations, "reservations").map(parseReservation),
    confirmations: requireArray(record.confirmations, "confirmations").map(parseConfirmation)
  };
  normalBudgetSnapshot(state);
  const reservationIds = new Set(state.reservations.map(({ reservationId }) => reservationId));
  const confirmationIds = new Set(state.confirmations.map(({ confirmationId }) => confirmationId));
  if (reservationIds.size !== state.reservations.length || confirmationIds.size !== state.confirmations.length) {
    ledgerFormatError("Budget entries must be unique");
  }
  if (state.confirmations.some(({ reservationId }) => reservationIds.has(reservationId))) {
    ledgerFormatError("Confirmed reservation cannot remain active");
  }
  return state;
}

function parseReservation(value: unknown): NormalBudgetReservation {
  const record = requireRecord(value, "normal reservation");
  assertExactKeys(record, [
    "reservationId", "caseId", "operatorCaseCapRaw", "valueRaw", "allowanceRaw", "feeRaw",
    "exposureRaw", "symbol", "decimals"
  ]);
  return {
    reservationId: requireString(record.reservationId, "reservation ID"),
    caseId: requireString(record.caseId, "case ID"),
    operatorCaseCapRaw: requireString(record.operatorCaseCapRaw, "operator case cap"),
    valueRaw: requireString(record.valueRaw, "reserved value"),
    allowanceRaw: requireString(record.allowanceRaw, "reserved allowance"),
    feeRaw: requireString(record.feeRaw, "reserved fee"),
    exposureRaw: requireString(record.exposureRaw, "reserved exposure"),
    symbol: requireString(record.symbol, "reservation symbol"),
    decimals: requireInteger(record.decimals, "reservation decimals")
  };
}

function parseConfirmation(value: unknown): NormalBudgetConfirmation {
  const record = requireRecord(value, "normal confirmation");
  assertExactKeys(record, [
    "reservationId", "confirmationId", "caseId", "valueRaw", "allowanceRaw", "feeRaw",
    "exposureRaw", "symbol", "decimals"
  ]);
  return {
    reservationId: requireString(record.reservationId, "reservation ID"),
    confirmationId: requireString(record.confirmationId, "confirmation ID"),
    caseId: requireString(record.caseId, "case ID"),
    valueRaw: requireString(record.valueRaw, "confirmed value"),
    allowanceRaw: requireString(record.allowanceRaw, "confirmed allowance"),
    feeRaw: requireString(record.feeRaw, "confirmed fee"),
    exposureRaw: requireString(record.exposureRaw, "confirmed exposure"),
    symbol: requireString(record.symbol, "confirmation symbol"),
    decimals: requireInteger(record.decimals, "confirmation decimals")
  };
}

function parseTokenBudget(value: unknown, runId: string): TokenBudgetState {
  const record = requireRecord(value, "Token budget");
  const status = requireEnum(record.status, ["UNAPPROVED", "APPROVED"] as const, "Token budget status");
  if (status === "UNAPPROVED") {
    assertExactKeys(record, ["status", "runId"], ["quoteObservation"]);
    const unapproved = createUnapprovedTokenBudget(requireString(record.runId, "Token run ID"));
    if (unapproved.runId !== runId) ledgerFormatError("Token budget run does not match ledger run");
    if (record.quoteObservation === undefined) return unapproved;
    const quoteObservation = parseTokenQuoteObservation(record.quoteObservation);
    if (quoteObservation.runId !== runId) ledgerFormatError("Token quote run does not match ledger run");
    return {
      ...unapproved,
      quoteObservation
    };
  }
  assertExactKeys(record, [
    "status", "runId", "quoteDigest", "contractSetHash", "chainId", "quoteSymbol", "quoteObservedAt",
    "quoteExpiresAt", "priceRaw",
    "feeEstimateRaw", "reserveRaw", "prerequisiteCount", "approvedCapRaw", "approvedAt", "symbol", "decimals",
    "reservations", "confirmations"
  ]);
  const binding = {
    runId: requireString(record.runId, "Token run ID"),
    quoteDigest: requireString(record.quoteDigest, "quote digest"),
    contractSetHash: requireString(record.contractSetHash, "contract-set hash"),
    chainId: requireEnum(record.chainId, ["AELF"] as const, "Token chain"),
    quoteStatus: "AVAILABLE",
    quoteSymbol: requireString(record.quoteSymbol, "quote symbol"),
    quoteObservedAt: requireString(record.quoteObservedAt, "quote observation timestamp"),
    quoteExpiresAt: requireString(record.quoteExpiresAt, "quote expiry"),
    priceRaw: requireString(record.priceRaw, "Token price"),
    feeEstimateRaw: requireString(record.feeEstimateRaw, "Token fees"),
    reserveRaw: requireString(record.reserveRaw, "Token reserve"),
    prerequisiteCount: requireInteger(record.prerequisiteCount, "Token prerequisite count"),
    symbol: requireString(record.symbol, "Token budget symbol"),
    decimals: requireInteger(record.decimals, "Token budget decimals")
  } as const;
  const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(runId), binding);
  const approved = approveTokenBudget(observed, {
    ...binding,
    approvedCapRaw: requireString(record.approvedCapRaw, "approved Token cap"),
    approvedAt: requireString(record.approvedAt, "Token approval timestamp")
  });
  const parsed: ApprovedTokenBudget = {
    ...approved,
    reservations: requireArray(record.reservations, "Token reservations").map(parseReservation),
    confirmations: requireArray(record.confirmations, "Token confirmations").map(parseConfirmation)
  };
  tokenBudgetSnapshot(parsed);
  return parsed;
}

function parseTokenQuoteObservation(value: unknown): TokenQuoteObservation {
  const record = requireRecord(value, "Token quote observation");
  assertExactKeys(record, [
    "runId", "quoteDigest", "contractSetHash", "chainId", "quoteStatus", "quoteSymbol",
    "quoteObservedAt", "quoteExpiresAt", "priceRaw", "feeEstimateRaw", "reserveRaw",
    "prerequisiteCount", "symbol", "decimals"
  ]);
  const runId = requireString(record.runId, "Token quote run ID");
  const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(runId), {
    runId,
    quoteDigest: requireString(record.quoteDigest, "quote digest"),
    contractSetHash: requireString(record.contractSetHash, "contract-set hash"),
    chainId: requireEnum(record.chainId, ["AELF"] as const, "Token quote chain"),
    quoteStatus: requireEnum(
      record.quoteStatus,
      ["AVAILABLE", "AUCTION", "REGISTERED", "UNKNOWN"] as const,
      "Token quote status"
    ),
    quoteSymbol: requireString(record.quoteSymbol, "quote symbol"),
    quoteObservedAt: requireString(record.quoteObservedAt, "quote observation timestamp"),
    quoteExpiresAt: requireString(record.quoteExpiresAt, "quote expiry"),
    priceRaw: requireString(record.priceRaw, "Token price"),
    feeEstimateRaw: requireString(record.feeEstimateRaw, "Token fees"),
    reserveRaw: requireString(record.reserveRaw, "Token reserve"),
    prerequisiteCount: requireInteger(record.prerequisiteCount, "Token prerequisite count"),
    symbol: requireString(record.symbol, "Token quote price symbol"),
    decimals: requireInteger(record.decimals, "Token quote price decimals")
  }).quoteObservation;
  if (observed === undefined) return ledgerFormatError("Token quote observation is missing");
  return observed;
}

function parseRollbackSnapshot(value: unknown): RollbackSnapshot {
  const record = requireRecord(value, "rollback snapshot");
  assertExactKeys(record, ["gatewayWriteMode", "approvalProvider", "domainWriteFlags"]);
  const snapshot: RollbackSnapshot = {
    gatewayWriteMode: requireEnum(record.gatewayWriteMode, ["disabled", "enabled"] as const, "write mode"),
    approvalProvider: requireEnum(record.approvalProvider, ["LOCAL", "NYXID"] as const, "approval provider"),
    domainWriteFlags: requireArray(record.domainWriteFlags, "domain write flags").map((entry) => {
      const flag = requireRecord(entry, "domain write flag");
      assertExactKeys(flag, ["domain", "enabled"]);
      return {
        domain: requireEnum(flag.domain, LIVE_DOMAINS, "domain flag"),
        enabled: requireBoolean(flag.enabled, "domain enabled flag")
      };
    })
  };
  assertRollbackSnapshot(snapshot);
  return snapshot;
}

function assertRollbackSnapshot(snapshot: RollbackSnapshot): void {
  const domains = snapshot.domainWriteFlags.map(({ domain }) => domain);
  if (domains.length !== LIVE_DOMAINS.length || new Set(domains).size !== LIVE_DOMAINS.length) {
    ledgerFormatError("Rollback snapshot must contain every domain exactly once");
  }
  if (LIVE_DOMAINS.some((domain) => !domains.includes(domain))) {
    ledgerFormatError("Rollback snapshot is missing a domain");
  }
}

export function computeRollbackBindingDigest(
  openingConfiguration: LiveConfigurationSnapshot,
  rollbackSnapshot: RollbackSnapshot
): string {
  assertLiveConfigurationSnapshot(openingConfiguration);
  assertRollbackSnapshot(rollbackSnapshot);
  return canonicalDigest({
    openingConfiguration: normalizeConfiguration(openingConfiguration),
    rollbackSnapshot: {
      gatewayWriteMode: rollbackSnapshot.gatewayWriteMode,
      approvalProvider: rollbackSnapshot.approvalProvider,
      domainWriteFlags: [...rollbackSnapshot.domainWriteFlags]
        .sort((left, right) => left.domain.localeCompare(right.domain))
        .map(({ domain, enabled }) => ({ domain, enabled }))
    }
  });
}

export function computeLiveConfigurationDigest(configuration: LiveConfigurationSnapshot): string {
  assertLiveConfigurationSnapshot(configuration);
  return canonicalDigest(normalizeConfiguration(configuration));
}

function configurationFromRollback(snapshot: RollbackSnapshot): LiveConfigurationSnapshot {
  return {
    gatewayWriteMode: snapshot.gatewayWriteMode,
    enabledDomains: snapshot.domainWriteFlags.filter(({ enabled }) => enabled).map(({ domain }) => domain),
    approvalProvider: snapshot.approvalProvider
  };
}

function normalizeConfiguration(configuration: LiveConfigurationSnapshot) {
  return {
    gatewayWriteMode: configuration.gatewayWriteMode,
    enabledDomains: [...configuration.enabledDomains].sort(),
    approvalProvider: configuration.approvalProvider
  } as const;
}

function assertLiveConfigurationSnapshot(configuration: LiveConfigurationSnapshot): void {
  if (
    !["disabled", "enabled"].includes(configuration.gatewayWriteMode) ||
    !["LOCAL", "NYXID"].includes(configuration.approvalProvider) ||
    !Array.isArray(configuration.enabledDomains) ||
    configuration.enabledDomains.some((domain) => !LIVE_DOMAINS.includes(domain)) ||
    new Set(configuration.enabledDomains).size !== configuration.enabledDomains.length
  ) {
    ledgerFormatError("Live configuration snapshot is invalid");
  }
}

function parseLiveConfigurationSnapshot(value: unknown): LiveConfigurationSnapshot {
  const record = requireRecord(value, "opening live configuration");
  assertExactKeys(record, ["gatewayWriteMode", "enabledDomains", "approvalProvider"]);
  const configuration: LiveConfigurationSnapshot = {
    gatewayWriteMode: requireEnum(record.gatewayWriteMode, ["disabled", "enabled"] as const, "opening write mode"),
    enabledDomains: requireArray(record.enabledDomains, "opening enabled domains").map((domain) =>
      requireEnum(domain, LIVE_DOMAINS, "opening enabled domain")
    ),
    approvalProvider: requireEnum(record.approvalProvider, ["LOCAL", "NYXID"] as const, "opening approval provider")
  };
  assertLiveConfigurationSnapshot(configuration);
  return configuration;
}

function parseRollbackAudit(value: unknown): RollbackAudit {
  const record = requireRecord(value, "rollback audit");
  assertExactKeys(record, [
    "bindingDigest", "attemptedAt", "verifiedAt", "outcome", "observedSafeConfigDigest"
  ]);
  const audit: RollbackAudit = {
    bindingDigest: requireString(record.bindingDigest, "rollback audit binding digest"),
    attemptedAt: requireString(record.attemptedAt, "rollback attempt timestamp"),
    verifiedAt: requireString(record.verifiedAt, "rollback verification timestamp"),
    outcome: requireEnum(record.outcome, ["VERIFIED", "FAILED"] as const, "rollback audit outcome"),
    observedSafeConfigDigest: requireString(record.observedSafeConfigDigest, "observed safe configuration digest")
  };
  assertDigest(audit.bindingDigest, "rollback audit binding digest");
  assertDigest(audit.observedSafeConfigDigest, "observed safe configuration digest");
  parseLedgerUtc(audit.attemptedAt, "rollback attempt timestamp");
  parseLedgerUtc(audit.verifiedAt, "rollback verification timestamp");
  if (Date.parse(audit.verifiedAt) < Date.parse(audit.attemptedAt)) {
    ledgerFormatError("Rollback audit timestamps are inconsistent");
  }
  return audit;
}

function canonicalDigest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function parsePrivateCases(value: unknown): readonly PrivateLiveCase[] {
  const entries = requireArray(value, "live cases").map((entry) => {
    const record = requireRecord(entry, "live case");
    assertExactKeys(record, [
      "caseId", "executedAt", "chainId", "status", "dispatchState", "observationCode"
    ], ["prerequisiteCode", "prepareId", "transactionReference", "traceId", "confirmedEffects", "verifiedRead"]);
    const caseId = requireString(record.caseId, "case ID");
    const descriptor = requireCaseDescriptor(caseId);
    const chainId = requireEnum(record.chainId, ["AELF", "tDVV", "n/a"] as const, "case chain");
    if (chainId !== descriptor.chainId) ledgerFormatError("Case chain does not match the catalog");
    const executedAt = requireString(record.executedAt, "case timestamp");
    parseLedgerUtc(executedAt, "case timestamp");
    const result: PrivateLiveCase = {
      caseId,
      executedAt,
      chainId,
      status: requireEnum(record.status, PUBLIC_EVIDENCE_STATUSES, "case status"),
      dispatchState: requireEnum(record.dispatchState, DISPATCH_OBSERVATIONS, "dispatch state"),
      observationCode: requireEnum(record.observationCode, LIVE_OBSERVATION_CODES, "observation code"),
      ...(record.prerequisiteCode === undefined ? {} : {
        prerequisiteCode: requireEnum(record.prerequisiteCode, EXTERNAL_PREREQUISITE_CODES, "prerequisite code")
      }),
      ...(record.prepareId === undefined ? {} : { prepareId: requireOpaqueReference(record.prepareId, "prepare ID") }),
      ...(record.transactionReference === undefined ? {} : {
        transactionReference: requireString(record.transactionReference, "transaction reference")
      }),
      ...(record.traceId === undefined ? {} : { traceId: requireOpaqueReference(record.traceId, "trace ID") }),
      ...(record.confirmedEffects === undefined ? {} : { confirmedEffects: parseConfirmedEffects(record.confirmedEffects) }),
      ...(record.verifiedRead === undefined ? {} : { verifiedRead: parseVerifiedRead(record.verifiedRead) })
    };
    return result;
  });
  if (entries.length !== LIVE_CASE_CATALOG.length || new Set(entries.map(({ caseId }) => caseId)).size !== entries.length) {
    ledgerFormatError("Ledger must contain every catalog case exactly once");
  }
  if (LIVE_CASE_CATALOG.some(({ caseId }) => !entries.some((entry) => entry.caseId === caseId))) {
    ledgerFormatError("Ledger case inventory is incomplete");
  }
  return entries;
}

function parseVerifiedRead(value: unknown): VerifiedReadObservation {
  const record = requireRecord(value, "verified read observation");
  assertExactKeys(record, ["verificationId", "observedAt", "observationDigest"]);
  const observation: VerifiedReadObservation = {
    verificationId: requireOpaqueReference(record.verificationId, "read verification ID"),
    observedAt: requireString(record.observedAt, "read observation timestamp"),
    observationDigest: requireString(record.observationDigest, "read observation digest")
  };
  parseLedgerUtc(observation.observedAt, "read observation timestamp");
  assertDigest(observation.observationDigest, "read observation digest");
  return observation;
}

function assertCaseBudgetCoherence(
  cases: readonly PrivateLiveCase[],
  normalBudget: NormalBudgetState,
  tokenBudget: TokenBudgetState
): void {
  const tokenReservations = tokenBudget.status === "APPROVED" ? tokenBudget.reservations : [];
  const tokenConfirmations = tokenBudget.status === "APPROVED" ? tokenBudget.confirmations : [];

  for (const entry of cases) {
    const descriptor = requireCaseDescriptor(entry.caseId);
    const expectedReservations = descriptor.budgetClass === "NORMAL"
      ? normalBudget.reservations.filter(({ caseId }) => caseId === entry.caseId)
      : tokenReservations.filter(({ caseId }) => caseId === entry.caseId);
    const expectedConfirmations = descriptor.budgetClass === "NORMAL"
      ? normalBudget.confirmations.filter(({ caseId }) => caseId === entry.caseId)
      : tokenConfirmations.filter(({ caseId }) => caseId === entry.caseId);
    const wrongConfirmations = descriptor.budgetClass === "NORMAL"
      ? tokenConfirmations.filter(({ caseId }) => caseId === entry.caseId)
      : normalBudget.confirmations.filter(({ caseId }) => caseId === entry.caseId);

    if (descriptor.classification === "READ") {
      if (entry.status === "PASS" && entry.verifiedRead === undefined) {
        ledgerFormatError("Read-only PASS requires a private verified observation");
      }
      if (entry.status !== "PASS" && entry.verifiedRead !== undefined) {
        ledgerFormatError("Private verified observation requires a read PASS");
      }
      if (
        entry.confirmedEffects !== undefined ||
        expectedReservations.length > 0 ||
        expectedConfirmations.length > 0 ||
        wrongConfirmations.length > 0
      ) {
        ledgerFormatError("Read-only case cannot consume a write budget");
      }
      continue;
    }

    if (entry.verifiedRead !== undefined) {
      ledgerFormatError("Write case cannot contain a read observation");
    }
    if (entry.status !== "PASS") {
      if (expectedConfirmations.length > 0 || wrongConfirmations.length > 0) {
        ledgerFormatError("Settled budget confirmation requires exactly one coherent PASS");
      }
      continue;
    }
    if (entry.confirmedEffects === undefined || entry.confirmedEffects.effectCount !== 1) {
      ledgerFormatError("Write PASS requires exactly one confirmed effect");
    }
    if (expectedReservations.length !== 0 || expectedConfirmations.length !== 1 || wrongConfirmations.length !== 0) {
      ledgerFormatError("Write PASS requires exactly one matching settled budget confirmation and no reservation");
    }
    const confirmation = expectedConfirmations[0]!;
    const effects = entry.confirmedEffects;
    if (
      confirmation.confirmationId !== effects.confirmationId ||
      confirmation.valueRaw !== effects.valueRaw ||
      confirmation.allowanceRaw !== effects.allowanceRaw ||
      confirmation.feeRaw !== effects.feeRaw ||
      confirmation.symbol !== effects.symbol ||
      confirmation.decimals !== effects.decimals
    ) {
      ledgerFormatError("Write PASS effects do not match the settled budget confirmation");
    }
    if (
      effects.duplicateOutcome !== undefined &&
      (effects.duplicateOutcome.transactionReference !== entry.transactionReference ||
        effects.duplicateOutcome.transactionReference !== effects.confirmationId)
    ) {
      ledgerFormatError("Duplicate outcome must bind to the confirmed transaction");
    }
  }
}

function parseConfirmedEffects(value: unknown): ConfirmedCaseEffects {
  const record = requireRecord(value, "confirmed effects");
  assertExactKeys(record, [
    "confirmationId", "valueRaw", "allowanceRaw", "feeRaw", "effectCount", "symbol", "decimals"
  ], ["publicValueRaw", "publicSymbol", "publicDecimals", "duplicateOutcome"]);
  const hasPublicValue = record.publicValueRaw !== undefined || record.publicSymbol !== undefined || record.publicDecimals !== undefined;
  if (hasPublicValue && (record.publicValueRaw === undefined || record.publicSymbol === undefined || record.publicDecimals === undefined)) {
    ledgerFormatError("Confirmed public value requires raw amount, symbol, and decimals");
  }
  const effects: ConfirmedCaseEffects = {
    confirmationId: requireOpaqueReference(record.confirmationId, "confirmation ID"),
    valueRaw: requireString(record.valueRaw, "confirmed value"),
    allowanceRaw: requireString(record.allowanceRaw, "confirmed allowance"),
    feeRaw: requireString(record.feeRaw, "confirmed fee"),
    effectCount: requireInteger(record.effectCount, "effect count"),
    symbol: requireString(record.symbol, "effect symbol"),
    decimals: requireInteger(record.decimals, "effect decimals"),
    ...(record.duplicateOutcome === undefined
      ? {}
      : { duplicateOutcome: parseDuplicateTransactionOutcome(record.duplicateOutcome) }),
    ...(hasPublicValue ? {
      publicValueRaw: requireString(record.publicValueRaw, "public confirmed value"),
      publicSymbol: requireString(record.publicSymbol, "public confirmed symbol"),
      publicDecimals: requireInteger(record.publicDecimals, "public confirmed decimals")
    } : {})
  };
  parseRaw(effects.valueRaw, "confirmed value", true);
  parseRaw(effects.allowanceRaw, "confirmed allowance", true);
  parseRaw(effects.feeRaw, "confirmed fee", true);
  if (effects.publicValueRaw !== undefined) parseRaw(effects.publicValueRaw, "public confirmed value", true);
  if (effects.effectCount < 0 || effects.effectCount > 16) ledgerFormatError("Effect count is out of bounds");
  return effects;
}

function parseDuplicateTransactionOutcome(value: unknown): DuplicateTransactionOutcome {
  const record = requireRecord(value, "duplicate transaction outcome");
  assertExactKeys(record, [
    "outcome",
    "transactionReference",
    "observedSendCount",
    "additionalTransactionCount",
    "additionalEffectCount"
  ]);
  if (
    record.outcome !== "ZERO_ADDITIONAL_EFFECT" ||
    record.observedSendCount !== 2 ||
    record.additionalTransactionCount !== 0 ||
    record.additionalEffectCount !== 0
  ) {
    ledgerFormatError("Duplicate transaction outcome is invalid");
  }
  const transactionReference = requireString(record.transactionReference, "duplicate transaction reference");
  assertCanonicalPublicTransactionReference(transactionReference);
  return {
    outcome: "ZERO_ADDITIONAL_EFFECT",
    transactionReference,
    observedSendCount: 2,
    additionalTransactionCount: 0,
    additionalEffectCount: 0
  };
}

function assertRevision(value: string): void {
  if (!/^[0-9a-f]{7,40}$/u.test(value)) ledgerFormatError("Revision is invalid");
}

function parseLedgerUtc(value: string, label: string): Date {
  try {
    return parseUtc(value, label);
  } catch {
    return ledgerFormatError(`${label} must be a valid UTC timestamp`);
  }
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return ledgerFormatError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) return ledgerFormatError(`${label} must be an array`);
  return value;
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string") return ledgerFormatError(`${label} must be a string`);
  return value;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") return ledgerFormatError(`${label} must be a boolean`);
  return value;
}

function requireInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value)) return ledgerFormatError(`${label} must be a safe integer`);
  return value as number;
}

function requireOpaqueReference(value: unknown, label: string): string {
  const reference = requireString(value, label);
  assertBoundedIdentifier(reference, label);
  return reference;
}

function requireEnum<const T extends readonly string[]>(value: unknown, values: T, label: string): T[number] {
  if (typeof value !== "string" || !values.includes(value)) {
    return ledgerFormatError(`${label} is invalid`);
  }
  return value as T[number];
}

function assertExactKeys(
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = []
): void {
  const allowed = new Set([...required, ...optional]);
  if (required.some((key) => !(key in record)) || Object.keys(record).some((key) => !allowed.has(key))) {
    ledgerFormatError("Private ledger contains missing or unknown fields");
  }
}

function ledgerFormatError(message: string): never {
  throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", message);
}

export interface PublicEvidenceRow {
  readonly caseId: string;
  readonly executedAt: string;
  readonly chainId: LiveChainId;
  readonly status: PublicEvidenceStatus;
  readonly boundedValue?: string;
  readonly effectCount?: number;
  readonly transactionReference?: string;
  readonly observation: string;
  readonly prerequisite?: string;
  readonly verifiedRead?: PublicVerifiedTokenRead;
}

export interface PublicVerifiedTokenRead {
  readonly kind: "TOKEN_SEED_QUOTE";
  readonly symbol: string;
  readonly status: "AVAILABLE";
  readonly priceSymbol: "ELF";
  readonly priceAmount: string;
}

export interface PublicLiveEvidence {
  readonly revision: string;
  readonly generatedAt: string;
  readonly cases: readonly PublicEvidenceRow[];
}

const observationText: Readonly<Record<LiveObservationCode, string>> = Object.freeze({
  NOT_EXECUTED: "Not run. / 未执行。",
  READ_ONLY_CONFIRMED: "Read-only result verified. / 已验证只读结果。",
  CONFIRMED_ON_CHAIN: "Confirmed on public chain. / 已在公链确认。",
  BLOCKED_BY_PREREQUISITE: "Blocked by an external prerequisite. / 受外部前置条件阻塞。",
  STOPPED_PENDING_RECONCILIATION: "Stopped pending reconciliation. / 已停止并等待对账。",
  FAILED_ON_CHAIN: "On-chain result did not confirm success. / 链上结果未确认成功。"
});

function observationFor(code: LiveObservationCode, budgetClass: LiveBudgetClass): string {
  return `${observationText[code]} Budget class: ${budgetClass}. / 预算类别：${budgetClass}。`;
}

const prerequisiteText: Readonly<Record<ExternalPrerequisiteCode, string>> = Object.freeze({
  ENDPOINT: "Restore the required bounded public read endpoint before retrying.",
  ASSET: "Required disposable asset is unavailable. / 缺少所需可丢弃资产。",
  AUTHORITY: "Required live authority is unavailable. / 缺少所需 live authority。",
  BALANCE: "Required bounded balance is unavailable. / 缺少所需有界余额。",
  FIXTURE: "Required live fixture is unavailable. / 缺少所需 live fixture。",
  LIQUIDITY: "Required bounded liquidity is unavailable. / 缺少所需有界流动性。",
  STABLE_QUOTE: "A stable current quote is unavailable. / 缺少当前稳定 quote。",
  TOKEN_APPROVAL: "Approve a separate current run-bound Token cap before retrying.",
  CONTRACT_SET: "Restore the exact reviewed contract set before retrying.",
  CASE_IDENTITY: "Restore the exact reviewed case identity before retrying.",
  FRESHNESS: "Refresh all case-bound facts immediately before retrying.",
  ALREADY_CONFIRMED: "Keep the existing confirmed case effect and do not repeat it.",
  OWNER_WALLET: "Provide the reviewed owner wallet and required caller authority before retrying.",
  RECIPIENT: "Provide one reviewed disposable recipient before retrying.",
  ALLOWANCE: "Provide only the bounded allowance required by the reviewed case before retrying.",
  HARMLESS_CONTRACT: "Configure the reviewed harmless contract and method before retrying.",
  PROPOSER_AUTHORITY: "Provide current proposer authority for the reviewed DAO fixture before retrying.",
  ACTIVE_PROPOSAL: "Provide one exact active reviewed DAO proposal before retrying.",
  VOTER_AUTHORITY: "Provide current voter authority for the reviewed proposal before retrying.",
  DISPOSABLE_SYMBOL: "Provide one unused uppercase disposable symbol before retrying.",
  CREATOR_AUTHORITY: "Provide current creator or issuer authority for the reviewed asset before retrying.",
  OWNED_COLLECTION: "Provide one currently owned reviewed NFT collection before retrying.",
  OWNED_ITEM: "Provide one currently owned reviewed NFT item before retrying.",
  ACTIVE_LISTING: "Provide one exact active reviewed NFT listing before retrying.",
  MAINCHAIN_FUNDING: "Provide a separate current AELF MainChain funding snapshot before retrying.",
  TOKEN_CREATE_SYNC: "Confirm the exact SEED purchase or tDVV create and sync prerequisite before retrying.",
  ISSUE_AUTHORITY: "Provide current issue authority and a bounded recipient amount before retrying."
});

const casePrerequisiteText: Readonly<Record<string, string>> = Object.freeze({
  "AWAKEN-01:ENDPOINT": "Provide one fresh exact tDVV swap route with the reviewed contracts, bounded liquidity, balance, and exact allowance before retrying.",
  "DAO-02:ENDPOINT": "Provide one exact active reviewed DAO proposal and current voter authority before retrying.",
  "NFT-01:ENDPOINT": "Provide one unused uppercase disposable NFT symbol and current creator authority before retrying.",
  "NFT-02:ENDPOINT": "Provide one currently owned reviewed NFT collection and item with current creator authority before retrying.",
  "NFT-03:ENDPOINT": "Provide one currently owned reviewed NFT item, the exact reviewed market, and bounded listing terms before retrying.",
  "NFT-04:ENDPOINT": "Provide one exact active reviewed NFT listing with current buyer funding and the bounded payment allowance before retrying.",
  "NFT-05:ENDPOINT": "Provide one currently owned reviewed NFT item and one reviewed disposable recipient before retrying.",
  "TOKEN-02:MAINCHAIN_FUNDING": "Provide current AELF MainChain funding and a separate current run-bound Token cap approval; do not prepare before both are confirmed.",
  "TOKEN-03:TOKEN_CREATE_SYNC": "Confirm the exact purchased SEED, current creator authority, reviewed Token configuration, and exact contracts; do not prepare before all are confirmed.",
  "TOKEN-04:TOKEN_CREATE_SYNC": "Confirm the exact Token create/sync state on tDVV, current issue authority, reviewed recipient, and bounded issue amount before retrying."
});

export function livePrerequisiteNextAction(code: ExternalPrerequisiteCode): string {
  return prerequisiteText[code];
}

function liveCasePrerequisiteNextAction(caseId: string, code: ExternalPrerequisiteCode): string {
  return casePrerequisiteText[`${caseId}:${code}`] ?? livePrerequisiteNextAction(code);
}

const publicTransactionReferencePattern = /^(?:[0-9a-f]{64}|tx:[0-9a-f]{64}|https:\/\/(?:aelfscan[.]io|testnet[.]aelfscan[.]io|explorer[.]aelf[.]io)\/tx\/[0-9a-f]{64})$/u;
const forbiddenPublicContentPatterns = [
  /(?:^|[\s"'])(?:\/Users\/|\/home\/|file:\/\/|[A-Za-z]:\\)/iu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/iu,
  /\b(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|password|private[_-]?key|mnemonic|keystore)\b/iu,
  /\b(?:provider[ _-]?payload|raw[ _-]?response|signed[ _-]?(?:bytes|transaction))\b/iu,
  /\b(?:wallet|account)[ _-]?id\b/iu,
  /(?:^|[^A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{45,60}(?:$|[^A-Za-z0-9])/u
] as const;

export function sanitizeLiveEvidence(source: unknown): PublicLiveEvidence {
  const ledger = parsePrivateLiveLedger(source);
  assertNoForbiddenSourceContent(ledger);
  const cases = LIVE_CASE_CATALOG.map((descriptor) => {
    const privateCase = ledger.cases.find(({ caseId }) => caseId === descriptor.caseId);
    if (privateCase === undefined) return ledgerFormatError("Ledger case inventory is incomplete");
    return projectPublicCase(descriptor, privateCase, ledger.tokenBudget);
  });
  const evidence: PublicLiveEvidence = {
    revision: ledger.revision,
    generatedAt: ledger.updatedAt,
    cases
  };
  assertPublicEvidenceBoundary(evidence);
  return evidence;
}

export function assertPublicEvidenceBoundary(value: unknown): asserts value is PublicLiveEvidence {
  const root = requireRecord(value, "public evidence");
  assertExactKeys(root, ["revision", "generatedAt", "cases"]);
  const revision = requireString(root.revision, "revision");
  assertRevision(revision);
  parseLedgerUtc(requireString(root.generatedAt, "generatedAt"), "generatedAt");
  const rows = requireArray(root.cases, "public cases");
  if (rows.length !== LIVE_CASE_CATALOG.length) ledgerFormatError("Public evidence case inventory is incomplete");
  const caseIds = new Set<string>();
  rows.forEach((entry) => {
    const row = requireRecord(entry, "public evidence row");
    assertExactKeys(
      row,
      ["caseId", "executedAt", "chainId", "status", "observation"],
      ["boundedValue", "effectCount", "transactionReference", "prerequisite", "verifiedRead"]
    );
    const caseId = requireString(row.caseId, "case ID");
    if (!/^[A-Z]+-[0-9]{2}$/u.test(caseId)) ledgerFormatError("Public case ID is invalid");
    caseIds.add(caseId);
    parseLedgerUtc(requireString(row.executedAt, "executedAt"), "executedAt");
    requireEnum(row.chainId, ["AELF", "tDVV", "n/a"] as const, "public chain");
    requireEnum(row.status, PUBLIC_EVIDENCE_STATUSES, "public status");
    assertBoundedPublicText(requireString(row.observation, "observation"), "observation", 1, 500);
    if (row.boundedValue !== undefined) {
      assertBoundedPublicText(requireString(row.boundedValue, "bounded value"), "bounded value", 1, 64);
    }
    if (row.effectCount !== undefined) {
      const count = requireInteger(row.effectCount, "effect count");
      if (count < 0 || count > 16) ledgerFormatError("Public effect count is out of bounds");
    }
    if (row.transactionReference !== undefined) {
      assertPublicTransactionReference(requireString(row.transactionReference, "transaction reference"));
    }
    if (row.prerequisite !== undefined) {
      assertBoundedPublicText(requireString(row.prerequisite, "prerequisite"), "prerequisite", 1, 500);
    }
    if (row.verifiedRead !== undefined) {
      assertPublicVerifiedTokenRead(row.verifiedRead, caseId, row.status, row.effectCount);
    } else if (caseId === "TOKEN-01" && row.status === "PASS") {
      ledgerFormatError("TOKEN-01 PASS requires a public verified read");
    }
  });
  if (caseIds.size !== rows.length || LIVE_CASE_CATALOG.some(({ caseId }) => !caseIds.has(caseId))) {
    ledgerFormatError("Public evidence must contain every case exactly once");
  }
  assertNoForbiddenSourceContent(value);
}

export function assertPublicArtifactText(value: string): void {
  if (Buffer.byteLength(value, "utf8") > 1_048_576 || /[\u0000\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    ledgerFormatError("Public artifact text exceeds its bounded content contract");
  }
  const surrounded = ` ${value} `;
  if (forbiddenPublicContentPatterns.some((pattern) => pattern.test(surrounded))) {
    ledgerFormatError("Public artifact contains forbidden private content");
  }
}

function projectPublicCase(
  descriptor: LiveCaseDescriptor,
  entry: PrivateLiveCase,
  tokenBudget: TokenBudgetState
): PublicEvidenceRow {
  if (entry.status === "PASS") {
    if (descriptor.classification === "READ") {
      if (
        entry.dispatchState !== "CONFIRMED" ||
        entry.observationCode !== "READ_ONLY_CONFIRMED" ||
        entry.verifiedRead === undefined
      ) {
        return ledgerFormatError("Read-only PASS requires a verified read observation");
      }
      const verifiedRead = publicVerifiedTokenRead(entry.verifiedRead, tokenBudget);
      return {
        caseId: entry.caseId,
        executedAt: entry.executedAt,
        chainId: entry.chainId,
        status: "PASS",
        effectCount: 0,
        verifiedRead: verifiedRead.value,
        observation: `${observationFor("READ_ONLY_CONFIRMED", descriptor.budgetClass)} ${verifiedRead.observation}`
      };
    }
    if (
      entry.dispatchState !== "CONFIRMED" ||
      entry.observationCode !== "CONFIRMED_ON_CHAIN" ||
      entry.confirmedEffects === undefined ||
      entry.transactionReference === undefined
    ) {
      return ledgerFormatError("Write PASS requires confirmed effects and a public transaction reference");
    }
    assertPublicTransactionReference(entry.transactionReference);
    if (entry.confirmedEffects.effectCount !== 1) {
      return ledgerFormatError("PASS must contain exactly one confirmed effect");
    }
    const boundedValue = formatBoundedValue(entry.confirmedEffects, descriptor, tokenBudget);
    return {
      caseId: entry.caseId,
      executedAt: entry.executedAt,
      chainId: entry.chainId,
      status: "PASS",
      boundedValue,
      effectCount: entry.confirmedEffects.effectCount,
      transactionReference: entry.transactionReference,
      observation: observationFor("CONFIRMED_ON_CHAIN", descriptor.budgetClass)
    };
  }

  if (entry.status === "BLOCKED_EXTERNAL") {
    if (
      entry.prerequisiteCode === undefined ||
      entry.observationCode !== "BLOCKED_BY_PREREQUISITE" ||
      entry.dispatchState !== "NOT_STARTED"
    ) {
      return ledgerFormatError("BLOCKED_EXTERNAL requires a bounded external prerequisite");
    }
    return {
      caseId: entry.caseId,
      executedAt: entry.executedAt,
      chainId: entry.chainId,
      status: "BLOCKED_EXTERNAL",
      observation: observationFor("BLOCKED_BY_PREREQUISITE", descriptor.budgetClass),
      prerequisite: liveCasePrerequisiteNextAction(entry.caseId, entry.prerequisiteCode)
    };
  }

  if (entry.dispatchState === "CONFIRMED" || entry.confirmedEffects !== undefined || entry.transactionReference !== undefined) {
    return ledgerFormatError("NOT_RUN cannot contain confirmed public evidence");
  }
  const observation = entry.dispatchState === "UNKNOWN"
    ? observationFor("STOPPED_PENDING_RECONCILIATION", descriptor.budgetClass)
    : entry.observationCode === "FAILED_ON_CHAIN"
      ? observationFor("FAILED_ON_CHAIN", descriptor.budgetClass)
      : observationFor("NOT_EXECUTED", descriptor.budgetClass);
  return {
    caseId: entry.caseId,
    executedAt: entry.executedAt,
    chainId: entry.chainId,
    status: "NOT_RUN",
    observation
  };
}

function publicVerifiedTokenRead(
  verifiedRead: VerifiedReadObservation,
  tokenBudget: TokenBudgetState
): Readonly<{ value: PublicVerifiedTokenRead; observation: string }> {
  if (
    tokenBudget.status !== "UNAPPROVED" ||
    tokenBudget.quoteObservation === undefined ||
    tokenBudget.quoteObservation.quoteStatus !== "AVAILABLE" ||
    tokenBudget.quoteObservation.quoteDigest !== verifiedRead.observationDigest
  ) {
    return ledgerFormatError("TOKEN-01 PASS requires one matching unapproved available quote observation");
  }
  const quote = tokenBudget.quoteObservation;
  if (!/^[A-Z]{1,10}$/u.test(quote.quoteSymbol) || quote.symbol !== "ELF") {
    return ledgerFormatError("TOKEN-01 PASS quote has an invalid public symbol binding");
  }
  const price = formatRawDecimal(quote.priceRaw, quote.decimals);
  const text = `Verified TOKEN_SEED_QUOTE: ${quote.quoteSymbol} AVAILABLE at ${price} ${quote.symbol}; effect count: 0.`;
  assertBoundedPublicText(text, "verified Token read", 1, 200);
  return {
    value: {
      kind: "TOKEN_SEED_QUOTE",
      symbol: quote.quoteSymbol,
      status: "AVAILABLE",
      priceSymbol: "ELF",
      priceAmount: price
    },
    observation: text
  };
}

function assertPublicVerifiedTokenRead(
  value: unknown,
  caseId: string,
  status: unknown,
  effectCount: unknown
): void {
  if (caseId !== "TOKEN-01" || status !== "PASS" || effectCount !== 0) {
    ledgerFormatError("Public verified read is only valid for a zero-effect TOKEN-01 PASS");
  }
  const read = requireRecord(value, "public verified read");
  assertExactKeys(read, ["kind", "symbol", "status", "priceSymbol", "priceAmount"]);
  requireEnum(read.kind, ["TOKEN_SEED_QUOTE"] as const, "public verified read kind");
  const symbol = requireString(read.symbol, "public verified read symbol");
  if (!/^[A-Z]{1,10}$/u.test(symbol)) ledgerFormatError("Public verified read symbol is invalid");
  requireEnum(read.status, ["AVAILABLE"] as const, "public verified read status");
  requireEnum(read.priceSymbol, ["ELF"] as const, "public verified read price symbol");
  const priceAmount = requireString(read.priceAmount, "public verified read price amount");
  if (
    priceAmount.length > 64 ||
    !/^(?:[1-9]\d*(?:[.]\d*[1-9])?|0[.]\d*[1-9])$/u.test(priceAmount)
  ) {
    ledgerFormatError("Public verified read price amount is invalid");
  }
}

function formatBoundedValue(
  effects: ConfirmedCaseEffects,
  descriptor: LiveCaseDescriptor,
  tokenBudget: TokenBudgetState
): string {
  if (descriptor.budgetClass === "TOKEN") {
    if (tokenBudget.status !== "APPROVED") {
      return ledgerFormatError("Token PASS requires a separately approved Token budget");
    }
    const exposureRaw = checkedAdd(
      parseRaw(effects.valueRaw, "confirmed Token value", true),
      parseRaw(effects.allowanceRaw, "confirmed Token allowance", true),
      parseRaw(effects.feeRaw, "confirmed Token fee", true)
    ).toString();
    const formatted = `Confirmed ${formatRawDecimal(exposureRaw, 8)} ELF <= separately approved ${formatRawDecimal(tokenBudget.approvedCapRaw, 8)} ELF`;
    assertBoundedPublicText(formatted, "bounded value", 1, 64);
    return formatted;
  }
  const raw = parseRaw(effects.valueRaw, "confirmed value", true).toString();
  if (effects.symbol !== "ELF" || effects.decimals !== 8) {
    return ledgerFormatError("Confirmed public budget unit is invalid");
  }
  const amount = formatRawDecimal(raw, 8);
  const quantity = descriptor.quantityCap === undefined ? "" : `; quantity <= ${descriptor.quantityCap}`;
  const formatted = `${amount} ELF${quantity}`;
  assertBoundedPublicText(formatted, "bounded value", 1, 64);
  return formatted;
}

function formatRawDecimal(raw: string, decimals: number): string {
  if (decimals === 0) return raw;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/u, "");
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}

function assertPublicTransactionReference(value: string): void {
  if (value.length > 160 || !publicTransactionReferencePattern.test(value)) {
    ledgerFormatError("Public transaction reference is invalid or forbidden");
  }
}

export function assertCanonicalPublicTransactionReference(value: string): void {
  assertPublicTransactionReference(value);
}

function assertBoundedPublicText(
  value: string,
  label: string,
  minimumLength: number,
  maximumLength: number
): void {
  if (value.length < minimumLength || value.length > maximumLength || /[\u0000-\u001f\u007f]/u.test(value)) {
    ledgerFormatError(`${label} is outside the public content boundary`);
  }
}

function assertNoForbiddenSourceContent(value: unknown): void {
  inspectPublicContent(value, undefined, new WeakSet<object>(), 0);
}

function inspectPublicContent(
  value: unknown,
  key: string | undefined,
  seen: WeakSet<object>,
  depth: number
): void {
  if (depth > 24) ledgerFormatError("Evidence source exceeds the public content boundary");
  if (typeof value === "string") {
    if (key === "transactionReference") {
      assertPublicTransactionReference(value);
      return;
    }
    const surrounded = ` ${value} `;
    if (forbiddenPublicContentPatterns.some((pattern) => pattern.test(surrounded))) {
      ledgerFormatError("Evidence source contains forbidden private content");
    }
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) ledgerFormatError("Evidence source contains a cycle");
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((entry) => inspectPublicContent(entry, key, seen, depth + 1));
  } else {
    Object.entries(value as Record<string, unknown>).forEach(([entryKey, entry]) => {
      inspectPublicContent(entry, entryKey, seen, depth + 1);
    });
  }
  seen.delete(value);
}
