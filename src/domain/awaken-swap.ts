import type { PublicJsonObject } from "./domain-intent.js";

export const awakenSwapOperationKinds = ["AWAKEN_SWAP_APPROVE", "AWAKEN_SWAP"] as const;
export const awakenSwapChannel = "";
export const awakenSwapLabsFeeRate = 15;
export const awakenSignedInt64Max = 9_223_372_036_854_775_807n;

export type AwakenSwapOperationKind = (typeof awakenSwapOperationKinds)[number];

export interface AwakenProtobufTimestamp extends PublicJsonObject {
  seconds: number;
  nanos: number;
}

export interface AwakenApproveContractInput extends PublicJsonObject {
  symbol: string;
  spender: string;
  amount: string;
}

export interface AwakenSwapTokenContractInput extends PublicJsonObject {
  amountIn: string;
  amountOutMin: string;
  path: string[];
  to: string;
  deadline: AwakenProtobufTimestamp;
  channel: string;
  feeRates: number[];
}

export interface AwakenSwapContractInput extends PublicJsonObject {
  swapTokens: AwakenSwapTokenContractInput[];
  labsFeeRate: number;
}

export interface AwakenSwapApprovePayload extends PublicJsonObject {
  symbol: string;
  amount: string;
  inputDecimals: number;
  rawAmount: string;
  spender: string;
  tokenContract: string;
  contractMethod: "Approve";
  contractInput: AwakenApproveContractInput;
}

export interface AwakenSwapRouteHop extends PublicJsonObject {
  pairAddress: string;
  symbolIn: string;
  symbolOut: string;
  feeRateBps: number;
}

export interface AwakenSwapPayload extends PublicJsonObject {
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  rawAmountIn: string;
  inputDecimals: number;
  outputDecimals: number;
  quotedAmountOut: string;
  rawQuotedAmountOut: string;
  slippageBps: number;
  minAmountOut: string;
  rawMinAmountOut: string;
  deadline: string;
  recipient: string;
  route: AwakenSwapRouteHop[];
  tokenContract: string;
  swapContract: string;
  contractMethod: "SwapExactTokensForTokens";
  contractInput: AwakenSwapContractInput;
}

export type AwakenOperationPayload = AwakenSwapApprovePayload | AwakenSwapPayload;

export function assertAwakenOperationPayload(
  kind: AwakenSwapOperationKind,
  value: PublicJsonObject
): void {
  // Expand-only migrations keep old metadata readable; current prepare/send paths require the exact ABI shape below.
  if (!("contractInput" in value)) {
    assertLegacyAwakenPayload(kind, value);
    return;
  }
  if (kind === "AWAKEN_SWAP_APPROVE") {
    assertApprovePayload(value);
    return;
  }
  assertSwapPayload(value);
}

function assertLegacyAwakenPayload(kind: AwakenSwapOperationKind, value: PublicJsonObject): void {
  if (kind === "AWAKEN_SWAP_APPROVE") {
    assertExactKeys(value, ["amount", "spender", "symbol", "tokenContract"]);
    assertTokenSymbol("symbol", value.symbol);
    assertPositiveDecimalString("amount", value.amount);
    assertRequiredText("spender", value.spender);
    assertRequiredText("tokenContract", value.tokenContract);
    return;
  }
  assertExactKeys(value, [
    "amountIn",
    "deadline",
    "minAmountOut",
    "route",
    "slippageBps",
    "swapContract",
    "swapHook",
    "symbolIn",
    "symbolOut"
  ]);
  assertTokenSymbol("symbolIn", value.symbolIn);
  assertTokenSymbol("symbolOut", value.symbolOut);
  assertPositiveDecimalString("amountIn", value.amountIn);
  assertUnsignedDecimalString("minAmountOut", value.minAmountOut);
  assertIntegerInRange("slippageBps", value.slippageBps, 1, 5_000);
  assertFutureCompatibleTimestamp("deadline", value.deadline);
  assertRequiredText("swapContract", value.swapContract);
  if (value.swapHook !== undefined) {
    assertRequiredText("swapHook", value.swapHook);
  }
  assertRoute(value.route);
}

function assertApprovePayload(value: PublicJsonObject): asserts value is AwakenSwapApprovePayload {
  assertExactKeys(value, [
    "amount",
    "contractInput",
    "contractMethod",
    "inputDecimals",
    "rawAmount",
    "spender",
    "symbol",
    "tokenContract"
  ]);
  assertTokenSymbol("symbol", value.symbol);
  assertPositiveDecimalString("amount", value.amount);
  assertIntegerInRange("inputDecimals", value.inputDecimals, 0, 32);
  assertPositiveInt64("rawAmount", value.rawAmount);
  assertRequiredText("spender", value.spender);
  assertRequiredText("tokenContract", value.tokenContract);
  if (value.contractMethod !== "Approve" || !isPublicJsonObject(value.contractInput)) {
    throw new Error("Awaken approval must persist an exact Approve contract input");
  }
  assertExactKeys(value.contractInput, ["amount", "spender", "symbol"]);
  if (
    value.contractInput.symbol !== value.symbol ||
    value.contractInput.spender !== value.spender ||
    value.contractInput.amount !== value.rawAmount ||
    decimalToAtomic(value.amount, value.inputDecimals, "amount") !== value.rawAmount
  ) {
    throw new Error("Awaken approval contract input does not match its approved amount and spender");
  }
}

function assertSwapPayload(value: PublicJsonObject): asserts value is AwakenSwapPayload {
  assertExactKeys(value, [
    "amountIn",
    "contractInput",
    "contractMethod",
    "deadline",
    "inputDecimals",
    "minAmountOut",
    "outputDecimals",
    "quotedAmountOut",
    "rawAmountIn",
    "rawMinAmountOut",
    "rawQuotedAmountOut",
    "recipient",
    "route",
    "slippageBps",
    "swapContract",
    "symbolIn",
    "symbolOut",
    "tokenContract"
  ]);
  assertTokenSymbol("symbolIn", value.symbolIn);
  assertTokenSymbol("symbolOut", value.symbolOut);
  if (value.symbolIn === value.symbolOut) {
    throw new Error("Awaken swap symbols must be different");
  }
  assertPositiveDecimalString("amountIn", value.amountIn);
  assertPositiveDecimalString("quotedAmountOut", value.quotedAmountOut);
  assertPositiveDecimalString("minAmountOut", value.minAmountOut);
  assertIntegerInRange("inputDecimals", value.inputDecimals, 0, 32);
  assertIntegerInRange("outputDecimals", value.outputDecimals, 0, 32);
  assertPositiveInt64("rawAmountIn", value.rawAmountIn);
  assertPositiveInt64("rawQuotedAmountOut", value.rawQuotedAmountOut);
  assertPositiveInt64("rawMinAmountOut", value.rawMinAmountOut);
  assertIntegerInRange("slippageBps", value.slippageBps, 1, 5_000);
  assertSecondAlignedTimestamp("deadline", value.deadline);
  assertRequiredText("recipient", value.recipient);
  assertRequiredText("tokenContract", value.tokenContract);
  assertRequiredText("swapContract", value.swapContract);
  if (value.contractMethod !== "SwapExactTokensForTokens") {
    throw new Error("Awaken swap must persist the exact SwapExactTokensForTokens method");
  }
  assertRoute(value.route);
  if (!isPublicJsonObject(value.contractInput)) {
    throw new Error("Awaken swap contractInput must be an object");
  }
  assertExactKeys(value.contractInput, ["labsFeeRate", "swapTokens"]);
  if (value.contractInput.labsFeeRate !== awakenSwapLabsFeeRate) {
    throw new Error(`Awaken swap labsFeeRate must be ${awakenSwapLabsFeeRate}`);
  }
  if (!Array.isArray(value.contractInput.swapTokens) || value.contractInput.swapTokens.length !== 1) {
    throw new Error("Awaken swap contractInput must contain exactly one swap token distribution");
  }
  const swapToken = value.contractInput.swapTokens[0];
  if (!isPublicJsonObject(swapToken)) {
    throw new Error("Awaken swap token contract input must be an object");
  }
  assertExactKeys(swapToken, ["amountIn", "amountOutMin", "channel", "deadline", "feeRates", "path", "to"]);
  assertPositiveInt64("contractInput.swapTokens[0].amountIn", swapToken.amountIn);
  assertPositiveInt64("contractInput.swapTokens[0].amountOutMin", swapToken.amountOutMin);
  if (!Array.isArray(swapToken.path) || !swapToken.path.every((entry) => typeof entry === "string")) {
    throw new Error("Awaken swap path must be an array of token symbols");
  }
  swapToken.path.forEach((symbol, index) => assertTokenSymbol(`path[${index}]`, symbol));
  if (!Array.isArray(swapToken.feeRates)) {
    throw new Error("Awaken swap feeRates must be an array");
  }
  swapToken.feeRates.forEach((feeRate, index) => assertIntegerInRange(`feeRates[${index}]`, feeRate, 1, 10_000));
  if (!isPublicJsonObject(swapToken.deadline)) {
    throw new Error("Awaken swap deadline must be a protobuf timestamp");
  }
  assertExactKeys(swapToken.deadline, ["nanos", "seconds"]);
  assertIntegerInRange("deadline.seconds", swapToken.deadline.seconds, 1, Number.MAX_SAFE_INTEGER);
  if (swapToken.deadline.nanos !== 0 || swapToken.channel !== awakenSwapChannel) {
    throw new Error("Awaken swap protobuf deadline and channel are invalid");
  }

  const path = value.route.map((hop) => hop.symbolIn).concat(value.route.at(-1)?.symbolOut ?? "");
  const feeRates = value.route.map((hop) => hop.feeRateBps);
  const deadlineSeconds = Date.parse(value.deadline) / 1_000;
  if (
    value.route[0]?.symbolIn !== value.symbolIn ||
    value.route.at(-1)?.symbolOut !== value.symbolOut ||
    JSON.stringify(swapToken.path) !== JSON.stringify(path) ||
    JSON.stringify(swapToken.feeRates) !== JSON.stringify(feeRates) ||
    swapToken.amountIn !== value.rawAmountIn ||
    swapToken.amountOutMin !== value.rawMinAmountOut ||
    swapToken.to !== value.recipient ||
    swapToken.deadline.seconds !== deadlineSeconds ||
    decimalToAtomic(value.amountIn, value.inputDecimals, "amountIn") !== value.rawAmountIn ||
    decimalToAtomic(value.quotedAmountOut, value.outputDecimals, "quotedAmountOut") !== value.rawQuotedAmountOut ||
    decimalToAtomic(value.minAmountOut, value.outputDecimals, "minAmountOut") !== value.rawMinAmountOut
  ) {
    throw new Error("Awaken exact swap input does not match its approved route, amounts, recipient, or deadline");
  }
}

function assertRoute(route: unknown): asserts route is AwakenSwapRouteHop[] {
  if (!Array.isArray(route) || route.length < 1 || route.length > 8) {
    throw new Error("route must contain between 1 and 8 hops");
  }
  for (const [index, hop] of route.entries()) {
    if (!isPublicJsonObject(hop)) {
      throw new Error(`route[${index}] must be an object`);
    }
    assertExactKeys(hop, ["feeRateBps", "pairAddress", "symbolIn", "symbolOut"]);
    assertRequiredText(`route[${index}].pairAddress`, hop.pairAddress);
    assertTokenSymbol(`route[${index}].symbolIn`, hop.symbolIn);
    assertTokenSymbol(`route[${index}].symbolOut`, hop.symbolOut);
    assertIntegerInRange(`route[${index}].feeRateBps`, hop.feeRateBps, 1, 10_000);
    if (index > 0 && route[index - 1]?.symbolOut !== hop.symbolIn) {
      throw new Error("Awaken swap route hops must form one continuous path");
    }
  }
}

export function decimalToAtomic(value: string, decimals: number, field: string): string {
  assertUnsignedDecimalString(field, value);
  assertIntegerInRange(`${field} decimals`, decimals, 0, 32);
  const [whole = "0", fraction = ""] = value.split(".");
  if (fraction.length > decimals) {
    throw new Error(`${field} precision exceeds token decimals`);
  }
  const atomic = BigInt(`${whole}${fraction.padEnd(decimals, "0")}`);
  if (atomic > awakenSignedInt64Max) {
    throw new Error(`${field} exceeds signed int64 range`);
  }
  return atomic.toString();
}

export function assertPositiveDecimalString(field: string, value: unknown): asserts value is string {
  assertUnsignedDecimalString(field, value);
  if (/^0(?:\.0+)?$/u.test(value)) {
    throw new Error(`${field} must be greater than zero`);
  }
}

export function assertUnsignedDecimalString(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value)) {
    throw new Error(`${field} must be an unsigned decimal string`);
  }
}

export function assertUnsignedIntegerString(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error(`${field} must be an unsigned integer string`);
  }
}

export function assertPositiveIntegerString(field: string, value: unknown): asserts value is string {
  assertUnsignedIntegerString(field, value);
  if (value === "0") {
    throw new Error(`${field} must be greater than zero`);
  }
}

function assertPositiveInt64(field: string, value: unknown): asserts value is string {
  assertPositiveIntegerString(field, value);
  if (BigInt(value) > awakenSignedInt64Max) {
    throw new Error(`${field} exceeds signed int64 range`);
  }
}

export function assertRequiredText(field: string, value: unknown, maxLength = 512): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    throw new Error(`${field} must be non-empty text no longer than ${maxLength} characters`);
  }
}

export function assertTokenSymbol(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Z][A-Z0-9-]{0,31}$/u.test(value)) {
    throw new Error(`${field} must be an uppercase token symbol`);
  }
}

export function assertIntegerInRange(field: string, value: unknown, min: number, max: number): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${field} must be an integer between ${min} and ${max}`);
  }
}

export function assertFutureCompatibleTimestamp(field: string, value: unknown): asserts value is string {
  assertRequiredText(field, value);
  if (Number.isNaN(Date.parse(value))) {
    throw new Error(`${field} must be an ISO-compatible timestamp`);
  }
}

function assertSecondAlignedTimestamp(field: string, value: unknown): asserts value is string {
  assertFutureCompatibleTimestamp(field, value);
  if (new Date(value).toISOString() !== value || Date.parse(value) % 1_000 !== 0) {
    throw new Error(`${field} must be a canonical second-aligned ISO timestamp`);
  }
}

export function assertExactKeys(value: PublicJsonObject, allowedKeys: readonly string[]): void {
  const allowed = new Set(allowedKeys);
  const unexpected = Object.keys(value).find((key) => !allowed.has(key));
  if (unexpected !== undefined) {
    throw new Error(`Unexpected public payload field: ${unexpected}`);
  }
}

export function isPublicJsonObject(value: unknown): value is PublicJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
