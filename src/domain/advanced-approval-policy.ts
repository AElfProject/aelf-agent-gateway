import type { ChainId } from "../schemas/common.js";

export type AdvancedApprovalOperation = "TRANSFER" | "CONTRACT_WRITE";

export type AdvancedApprovalPolicyReason =
  | "ADDRESS_BOOK_DENIED"
  | "ADDRESS_BOOK_NOT_ALLOWED"
  | "DAILY_SPEND_CAP_EXCEEDED"
  | "WEEKLY_SPEND_CAP_EXCEEDED"
  | "OPERATION_CAP_EXCEEDED";

export type AdvancedApprovalPolicyErrorCode = "ADVANCED_POLICY_INVALID";

export interface AdvancedApprovalPolicyConfig {
  addressBook?: {
    allow?: readonly string[];
    deny?: readonly string[];
  };
  spendCaps?: {
    dailyRaw?: string;
    weeklyRaw?: string;
    symbol?: string;
  };
  operationCaps?: readonly AdvancedApprovalOperationCap[];
}

export interface AdvancedApprovalOperationCap {
  operation: AdvancedApprovalOperation;
  chainId: ChainId;
  symbol?: string;
  contractAddress?: string;
  methodName?: string;
  maxRaw: string;
}

export interface AdvancedApprovalPolicyInput {
  ownerNyxUserId: string;
  operation: AdvancedApprovalOperation;
  chainId: ChainId;
  targetAddress: string;
  rawAmount?: string;
  symbol?: string;
  contractAddress?: string;
  methodName?: string;
  now: Date;
}

export interface AdvancedApprovalSpendSnapshot {
  dailyRaw: bigint;
  weeklyRaw: bigint;
}

export interface AdvancedApprovalPolicyDecision {
  allowed: boolean;
  reasons: readonly AdvancedApprovalPolicyReason[];
}

export class AdvancedApprovalPolicyConfigError extends Error {
  readonly code: AdvancedApprovalPolicyErrorCode = "ADVANCED_POLICY_INVALID";

  constructor(message: string) {
    super(message);
    this.name = "AdvancedApprovalPolicyConfigError";
  }
}

const integerStringPattern = /^(0|[1-9][0-9]*)$/u;
const wildcardValues = new Set(["*", "all", "any"]);

export class AdvancedApprovalPolicy {
  static disabled(): AdvancedApprovalPolicy {
    return new AdvancedApprovalPolicy();
  }

  constructor(private readonly config?: AdvancedApprovalPolicyConfig) {}

  get enabled(): boolean {
    return this.config !== undefined;
  }

  requiresSpendHistory(input: AdvancedApprovalPolicyInput): boolean {
    if (this.config?.spendCaps === undefined || input.rawAmount === undefined) {
      return false;
    }

    return appliesToSymbol(this.config.spendCaps.symbol, input.symbol);
  }

  evaluate(
    input: AdvancedApprovalPolicyInput,
    spendSnapshot: AdvancedApprovalSpendSnapshot = { dailyRaw: 0n, weeklyRaw: 0n }
  ): AdvancedApprovalPolicyDecision {
    if (this.config === undefined) {
      return { allowed: true, reasons: [] };
    }

    const reasons: AdvancedApprovalPolicyReason[] = [];
    this.evaluateAddressBook(input, reasons);
    this.evaluateSpendCaps(input, spendSnapshot, reasons);
    this.evaluateOperationCaps(input, reasons);

    return {
      allowed: reasons.length === 0,
      reasons
    };
  }

  private evaluateAddressBook(input: AdvancedApprovalPolicyInput, reasons: AdvancedApprovalPolicyReason[]): void {
    const addressBook = this.config?.addressBook;
    if (addressBook === undefined) {
      return;
    }

    const targetAddress = input.targetAddress.trim();
    const deny = new Set(addressBook.deny ?? []);
    if (deny.has(targetAddress)) {
      reasons.push("ADDRESS_BOOK_DENIED");
      return;
    }

    if (addressBook.allow !== undefined) {
      const allow = new Set(addressBook.allow);
      if (!allow.has(targetAddress)) {
        reasons.push("ADDRESS_BOOK_NOT_ALLOWED");
      }
    }
  }

  private evaluateSpendCaps(
    input: AdvancedApprovalPolicyInput,
    spendSnapshot: AdvancedApprovalSpendSnapshot,
    reasons: AdvancedApprovalPolicyReason[]
  ): void {
    const spendCaps = this.config?.spendCaps;
    if (spendCaps === undefined || !appliesToSymbol(spendCaps.symbol, input.symbol)) {
      return;
    }

    if (input.rawAmount === undefined) {
      addSpendCapAmountMissingReasons(spendCaps, reasons);
      return;
    }

    const rawAmount = BigInt(input.rawAmount);
    if (spendCaps.dailyRaw !== undefined && spendSnapshot.dailyRaw + rawAmount > BigInt(spendCaps.dailyRaw)) {
      reasons.push("DAILY_SPEND_CAP_EXCEEDED");
    }
    if (spendCaps.weeklyRaw !== undefined && spendSnapshot.weeklyRaw + rawAmount > BigInt(spendCaps.weeklyRaw)) {
      reasons.push("WEEKLY_SPEND_CAP_EXCEEDED");
    }
  }

  private evaluateOperationCaps(input: AdvancedApprovalPolicyInput, reasons: AdvancedApprovalPolicyReason[]): void {
    for (const cap of this.config?.operationCaps ?? []) {
      if (!matchesOperationCap(cap, input)) {
        continue;
      }

      if (input.rawAmount === undefined || BigInt(input.rawAmount) > BigInt(cap.maxRaw)) {
        reasons.push("OPERATION_CAP_EXCEEDED");
      }
    }
  }
}

export function parseAdvancedApprovalPolicyJson(value: string | undefined): AdvancedApprovalPolicyConfig | undefined {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length === 0) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new AdvancedApprovalPolicyConfigError("malformed JSON");
  }

  if (!isRecord(parsed)) {
    throw new AdvancedApprovalPolicyConfigError("advanced approval policy must be a JSON object");
  }

  const config: AdvancedApprovalPolicyConfig = {};
  const addressBook = parseAddressBook(parsed.addressBook);
  const spendCaps = parseSpendCaps(parsed.spendCaps);
  const operationCaps = parseOperationCaps(parsed.operationCaps);

  if (addressBook !== undefined) {
    config.addressBook = addressBook;
  }
  if (spendCaps !== undefined) {
    config.spendCaps = spendCaps;
  }
  if (operationCaps !== undefined) {
    config.operationCaps = operationCaps;
  }

  return hasAnyAdvancedApprovalRule(config) ? config : undefined;
}

export function resolvePolicyRawAmountFromParams(params: Record<string, unknown>): string | undefined {
  for (const key of ["approveAmountRaw", "rawAmount", "amount", "allowance", "value"]) {
    const rawAmount = normalizeIntegerString(params[key]);
    if (rawAmount !== undefined) {
      return rawAmount;
    }
  }

  return undefined;
}

function parseAddressBook(value: unknown): AdvancedApprovalPolicyConfig["addressBook"] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new AdvancedApprovalPolicyConfigError("addressBook must be an object");
  }

  const allow = parseAddressList(value.allow, "addressBook.allow");
  const deny = parseAddressList(value.deny, "addressBook.deny");
  const addressBook: NonNullable<AdvancedApprovalPolicyConfig["addressBook"]> = {};

  if (allow !== undefined) {
    addressBook.allow = allow;
  }
  if (deny !== undefined) {
    addressBook.deny = deny;
  }

  return allow !== undefined || deny !== undefined ? addressBook : undefined;
}

function parseSpendCaps(value: unknown): AdvancedApprovalPolicyConfig["spendCaps"] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new AdvancedApprovalPolicyConfigError("spendCaps must be an object");
  }

  const dailyRaw = parseOptionalPositiveInteger(value.dailyRaw, "spendCaps.dailyRaw");
  const weeklyRaw = parseOptionalPositiveInteger(value.weeklyRaw, "spendCaps.weeklyRaw");
  const symbol = parseOptionalString(value.symbol, "spendCaps.symbol");

  if (dailyRaw === undefined && weeklyRaw === undefined) {
    throw new AdvancedApprovalPolicyConfigError("spendCaps must define dailyRaw or weeklyRaw");
  }

  const spendCaps: NonNullable<AdvancedApprovalPolicyConfig["spendCaps"]> = {};
  if (dailyRaw !== undefined) {
    spendCaps.dailyRaw = dailyRaw;
  }
  if (weeklyRaw !== undefined) {
    spendCaps.weeklyRaw = weeklyRaw;
  }
  if (symbol !== undefined) {
    spendCaps.symbol = symbol.toUpperCase();
  }

  return spendCaps;
}

function parseOperationCaps(value: unknown): readonly AdvancedApprovalOperationCap[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new AdvancedApprovalPolicyConfigError("operationCaps must be an array");
  }

  return value.map((entry, index) => parseOperationCap(entry, index));
}

function parseOperationCap(value: unknown, index: number): AdvancedApprovalOperationCap {
  if (!isRecord(value)) {
    throw new AdvancedApprovalPolicyConfigError(`operationCaps[${index}] must be an object`);
  }

  const operation = parseOperation(value.operation, index);
  const chainId = parseChainId(value.chainId, index);
  const maxRaw = parseOptionalPositiveInteger(value.maxRaw, `operationCaps[${index}].maxRaw`);
  if (maxRaw === undefined) {
    throw new AdvancedApprovalPolicyConfigError(`operationCaps[${index}].maxRaw is required`);
  }

  const cap: AdvancedApprovalOperationCap = {
    operation,
    chainId,
    maxRaw
  };
  const symbol = parseOptionalString(value.symbol, `operationCaps[${index}].symbol`);
  const contractAddress = parseOptionalString(value.contractAddress, `operationCaps[${index}].contractAddress`);
  const methodName = parseOptionalString(value.methodName, `operationCaps[${index}].methodName`);

  if (symbol !== undefined) {
    cap.symbol = symbol.toUpperCase();
  }
  if (contractAddress !== undefined) {
    if (operation !== "CONTRACT_WRITE") {
      throw new AdvancedApprovalPolicyConfigError(
        `operationCaps[${index}].contractAddress is only valid for CONTRACT_WRITE`
      );
    }
    cap.contractAddress = contractAddress;
  }
  if (methodName !== undefined) {
    if (operation !== "CONTRACT_WRITE") {
      throw new AdvancedApprovalPolicyConfigError(`operationCaps[${index}].methodName is only valid for CONTRACT_WRITE`);
    }
    cap.methodName = methodName;
  }

  return cap;
}

function parseOperation(value: unknown, index: number): AdvancedApprovalOperation {
  if (value === "TRANSFER" || value === "CONTRACT_WRITE") {
    return value;
  }

  throw new AdvancedApprovalPolicyConfigError(
    `operationCaps[${index}].operation must be TRANSFER or CONTRACT_WRITE`
  );
}

function parseChainId(value: unknown, index: number): ChainId {
  if (value === "AELF" || value === "tDVV") {
    return value;
  }

  throw new AdvancedApprovalPolicyConfigError(`operationCaps[${index}].chainId must be AELF or tDVV`);
}

function parseAddressList(value: unknown, fieldName: string): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new AdvancedApprovalPolicyConfigError(`${fieldName} must be an array`);
  }

  return value.map((entry, index) => {
    const address = parseRequiredString(entry, `${fieldName}[${index}]`);
    assertNoWildcard(fieldName, address);
    return address;
  });
}

function parseOptionalPositiveInteger(value: unknown, fieldName: string): string | undefined {
  const normalized = normalizeIntegerString(value);
  if (normalized === undefined) {
    if (value === undefined) {
      return undefined;
    }
    throw new AdvancedApprovalPolicyConfigError(`${fieldName} must be a positive integer string`);
  }
  if (BigInt(normalized) <= 0n) {
    throw new AdvancedApprovalPolicyConfigError(`${fieldName} must be greater than zero`);
  }

  return normalized;
}

function parseOptionalString(value: unknown, fieldName: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  return parseRequiredString(value, fieldName);
}

function parseRequiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string") {
    throw new AdvancedApprovalPolicyConfigError(`${fieldName} must be a string`);
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new AdvancedApprovalPolicyConfigError(`${fieldName} must not be empty`);
  }

  return trimmed;
}

function assertNoWildcard(fieldName: string, value: string): void {
  const normalized = value.trim().toLowerCase();
  if (wildcardValues.has(normalized) || normalized.includes("*")) {
    throw new AdvancedApprovalPolicyConfigError(`${fieldName} must use exact addresses`);
  }
}

function addSpendCapAmountMissingReasons(
  spendCaps: NonNullable<AdvancedApprovalPolicyConfig["spendCaps"]>,
  reasons: AdvancedApprovalPolicyReason[]
): void {
  if (spendCaps.dailyRaw !== undefined) {
    reasons.push("DAILY_SPEND_CAP_EXCEEDED");
  }
  if (spendCaps.weeklyRaw !== undefined) {
    reasons.push("WEEKLY_SPEND_CAP_EXCEEDED");
  }
}

function matchesOperationCap(cap: AdvancedApprovalOperationCap, input: AdvancedApprovalPolicyInput): boolean {
  return (
    cap.operation === input.operation &&
    cap.chainId === input.chainId &&
    appliesToSymbol(cap.symbol, input.symbol) &&
    matchesOptionalValue(cap.contractAddress, input.contractAddress) &&
    matchesOptionalValue(cap.methodName, input.methodName)
  );
}

function appliesToSymbol(configSymbol: string | undefined, inputSymbol: string | undefined): boolean {
  return configSymbol === undefined || configSymbol === inputSymbol?.trim().toUpperCase();
}

function matchesOptionalValue(configValue: string | undefined, inputValue: string | undefined): boolean {
  return configValue === undefined || configValue === inputValue?.trim();
}

function normalizeIntegerString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return integerStringPattern.test(trimmed) ? trimmed : undefined;
}

function hasAnyAdvancedApprovalRule(config: AdvancedApprovalPolicyConfig): boolean {
  return (
    config.addressBook !== undefined ||
    config.spendCaps !== undefined ||
    (config.operationCaps !== undefined && config.operationCaps.length > 0)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
