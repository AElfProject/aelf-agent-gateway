import { chainIdValues, type ChainId } from "../schemas/common.js";

export const contractMethodTypes = ["view", "write", "approve"] as const;
export type ContractMethodType = (typeof contractMethodTypes)[number];

export const contractAllowlistRiskLevels = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type ContractAllowlistRiskLevel = (typeof contractAllowlistRiskLevels)[number];

export type ContractAllowlistPolicyErrorCode =
  | "CONTRACT_ALLOWLIST_AMBIGUOUS"
  | "CONTRACT_ALLOWLIST_INVALID"
  | "CONTRACT_ALLOWLIST_JSON_MALFORMED"
  | "CONTRACT_ALLOWLIST_WILDCARD"
  | "CONTRACT_PARAMS_INVALID"
  | "CONTRACT_NOT_ALLOWED"
  | "APPROVE_CAP_AMOUNT_REQUIRED"
  | "APPROVE_CAP_EXCEEDED"
  | "APPROVE_CAP_REQUIRED";

export interface ContractAllowlistEntry {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  methodType: ContractMethodType;
  riskLevel: ContractAllowlistRiskLevel;
  paramsSchema?: Record<string, unknown>;
  approveCapHuman?: string;
  approveCapRaw?: string;
  description?: string;
}

export interface ContractAllowlistRequest {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  methodType: ContractMethodType;
  params?: Record<string, unknown>;
  approveAmountHuman?: string;
  approveAmountRaw?: string;
}

export class ContractAllowlistPolicyError extends Error {
  readonly code: ContractAllowlistPolicyErrorCode;

  constructor(code: ContractAllowlistPolicyErrorCode, message: string) {
    super(message);
    this.name = "ContractAllowlistPolicyError";
    this.code = code;
  }
}

const integerStringPattern = /^(0|[1-9][0-9]*)$/u;
const decimalStringPattern = /^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/u;
const wildcardValues = new Set(["*", "all", "any"]);

export function parseContractAllowlistJson(value: string | undefined): readonly ContractAllowlistEntry[] {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length === 0) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new ContractAllowlistPolicyError("CONTRACT_ALLOWLIST_JSON_MALFORMED", "malformed JSON");
  }

  if (!Array.isArray(parsed)) {
    throw new ContractAllowlistPolicyError("CONTRACT_ALLOWLIST_INVALID", "contract allowlist must be a JSON array");
  }

  const entries = parsed.map((entry, index) => parseContractAllowlistEntry(entry, index));
  assertNoAmbiguousEntries(entries);
  return entries;
}

export function findContractAllowlistEntry(
  entries: readonly ContractAllowlistEntry[],
  input: Pick<ContractAllowlistRequest, "chainId" | "contractAddress" | "methodName" | "methodType">
): ContractAllowlistEntry | undefined {
  const lookup = normalizeContractAllowlistLookup(input);

  return entries.find(
    (entry) =>
      entry.chainId === lookup.chainId &&
      entry.contractAddress === lookup.contractAddress &&
      entry.methodName === lookup.methodName &&
      entry.methodType === lookup.methodType
  );
}

export function assertContractAllowlistRequest(
  entries: readonly ContractAllowlistEntry[],
  input: ContractAllowlistRequest
): ContractAllowlistEntry {
  const entry = findContractAllowlistEntry(entries, input);
  if (entry === undefined) {
    throw new ContractAllowlistPolicyError("CONTRACT_NOT_ALLOWED", "Contract method is not allowlisted");
  }

  assertApproveCap(entry, input);
  assertParamsSchema(entry, input);
  return entry;
}

export function isApproveLikeMethod(methodName: string): boolean {
  const compact = methodName.replace(/[\s_-]+/gu, "").toLowerCase();
  return (
    compact.includes("approve") ||
    compact.includes("allowance") ||
    compact.includes("authorize") ||
    compact.includes("authorization") ||
    compact.includes("permit")
  );
}

function parseContractAllowlistEntry(rawEntry: unknown, index: number): ContractAllowlistEntry {
  if (!isRecord(rawEntry)) {
    throw invalidEntry(index, "entry must be an object");
  }

  const chainId = readChainId(rawEntry, index);
  const contractAddress = readRequiredString(rawEntry, "contractAddress", index);
  const methodName = readRequiredString(rawEntry, "methodName", index);
  const methodType = readMethodType(rawEntry, index);
  const riskLevel = readRiskLevel(rawEntry, index);
  const entry: ContractAllowlistEntry = {
    chainId,
    contractAddress,
    methodName,
    methodType,
    riskLevel
  };

  assertNoWildcard("chainId", chainId, index);
  assertNoWildcard("contractAddress", contractAddress, index);
  assertNoWildcard("methodName", methodName, index);

  const paramsSchema = readOptionalRecord(rawEntry, "paramsSchema", index);
  if (paramsSchema !== undefined) {
    entry.paramsSchema = paramsSchema;
  }

  const approveCapRaw = readOptionalString(rawEntry, "approveCapRaw", index);
  if (approveCapRaw !== undefined) {
    assertPositiveIntegerString(approveCapRaw, "approveCapRaw", index);
    entry.approveCapRaw = approveCapRaw;
  }

  const approveCapHuman = readOptionalString(rawEntry, "approveCapHuman", index);
  if (approveCapHuman !== undefined) {
    assertPositiveDecimalString(approveCapHuman, "approveCapHuman", index);
    entry.approveCapHuman = approveCapHuman;
  }

  const description = readOptionalString(rawEntry, "description", index);
  if (description !== undefined) {
    entry.description = description;
  }

  if (requiresApproveCap(entry) && entry.approveCapRaw === undefined && entry.approveCapHuman === undefined) {
    throw new ContractAllowlistPolicyError(
      "APPROVE_CAP_REQUIRED",
      `approve-like contract method requires approve cap at entry ${index}`
    );
  }

  return entry;
}

function normalizeContractAllowlistLookup(
  input: Pick<ContractAllowlistRequest, "chainId" | "contractAddress" | "methodName" | "methodType">
): Pick<ContractAllowlistRequest, "chainId" | "contractAddress" | "methodName" | "methodType"> {
  return {
    chainId: input.chainId,
    contractAddress: input.contractAddress.trim(),
    methodName: input.methodName.trim(),
    methodType: input.methodType
  };
}

function assertApproveCap(entry: ContractAllowlistEntry, input: ContractAllowlistRequest): void {
  if (!requiresApproveCap(entry)) {
    return;
  }

  let checked = false;

  if (entry.approveCapRaw !== undefined) {
    const rawAmount = resolveRawApproveAmount(input);
    if (rawAmount !== undefined) {
      checked = true;
      if (BigInt(rawAmount) > BigInt(entry.approveCapRaw)) {
        throw new ContractAllowlistPolicyError("APPROVE_CAP_EXCEEDED", "Approve cap exceeded");
      }
    }
  }

  if (entry.approveCapHuman !== undefined) {
    const humanAmount = resolveHumanApproveAmount(input);
    if (humanAmount !== undefined) {
      checked = true;
      if (compareDecimalStrings(humanAmount, entry.approveCapHuman) > 0) {
        throw new ContractAllowlistPolicyError("APPROVE_CAP_EXCEEDED", "Approve cap exceeded");
      }
    }
  }

  if (!checked) {
    throw new ContractAllowlistPolicyError(
      "APPROVE_CAP_AMOUNT_REQUIRED",
      "Approve amount is required for cap validation"
    );
  }
}

function assertParamsSchema(entry: ContractAllowlistEntry, input: ContractAllowlistRequest): void {
  if (entry.paramsSchema === undefined) {
    return;
  }

  const params = input.params ?? {};
  if (!matchesParamsSchema(params, entry.paramsSchema)) {
    throw new ContractAllowlistPolicyError("CONTRACT_PARAMS_INVALID", "Contract params do not match allowlist schema");
  }
}

function matchesParamsSchema(params: Record<string, unknown>, schema: Record<string, unknown>): boolean {
  if (schema.type !== undefined && schema.type !== "object") {
    return false;
  }

  const required = readStringArraySchema(schema.required);
  if (required === undefined && schema.required !== undefined) {
    return false;
  }
  for (const key of required ?? []) {
    if (!(key in params)) {
      return false;
    }
  }

  const properties = readPropertiesSchema(schema.properties);
  if (properties === undefined && schema.properties !== undefined) {
    return false;
  }

  if (schema.additionalProperties === false && properties !== undefined) {
    for (const key of Object.keys(params)) {
      if (!(key in properties)) {
        return false;
      }
    }
  }

  if (properties !== undefined) {
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (key in params && !matchesJsonSchemaValue(params[key], propertySchema)) {
        return false;
      }
    }
  }

  return true;
}

function matchesJsonSchemaValue(value: unknown, schema: Record<string, unknown>): boolean {
  const type = schema.type;
  if (type === undefined) {
    return true;
  }
  if (typeof type !== "string") {
    return false;
  }

  switch (type) {
    case "array":
      return Array.isArray(value);
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    case "string":
      return typeof value === "string";
    default:
      return false;
  }
}

function readStringArraySchema(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.trim().length === 0)) {
    return undefined;
  }

  return value;
}

function readPropertiesSchema(value: unknown): Record<string, Record<string, unknown>> | undefined {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    return undefined;
  }

  const properties: Record<string, Record<string, unknown>> = {};
  for (const [key, propertySchema] of Object.entries(value)) {
    if (!isRecord(propertySchema)) {
      return undefined;
    }
    properties[key] = propertySchema;
  }

  return properties;
}

function requiresApproveCap(entry: ContractAllowlistEntry): boolean {
  return entry.methodType === "approve" || (entry.methodType !== "view" && isApproveLikeMethod(entry.methodName));
}

function resolveRawApproveAmount(input: ContractAllowlistRequest): string | undefined {
  const explicit = normalizeIntegerString(input.approveAmountRaw);
  if (explicit !== undefined) {
    return explicit;
  }

  return readFirstIntegerParam(input.params, ["approveAmountRaw", "rawAmount", "amount", "allowance", "value"]);
}

function resolveHumanApproveAmount(input: ContractAllowlistRequest): string | undefined {
  const explicit = normalizeDecimalString(input.approveAmountHuman);
  if (explicit !== undefined) {
    return explicit;
  }

  return readFirstDecimalParam(input.params, ["approveAmountHuman", "humanAmount", "amountHuman"]);
}

function readFirstIntegerParam(params: Record<string, unknown> | undefined, keys: readonly string[]): string | undefined {
  if (params === undefined) {
    return undefined;
  }

  for (const key of keys) {
    const normalized = normalizeIntegerString(params[key]);
    if (normalized !== undefined) {
      return normalized;
    }
  }

  return undefined;
}

function readFirstDecimalParam(params: Record<string, unknown> | undefined, keys: readonly string[]): string | undefined {
  if (params === undefined) {
    return undefined;
  }

  for (const key of keys) {
    const normalized = normalizeDecimalString(params[key]);
    if (normalized !== undefined) {
      return normalized;
    }
  }

  return undefined;
}

function normalizeIntegerString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return integerStringPattern.test(trimmed) ? trimmed : undefined;
}

function normalizeDecimalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return decimalStringPattern.test(trimmed) ? trimmed : undefined;
}

function assertNoAmbiguousEntries(entries: readonly ContractAllowlistEntry[]): void {
  const seen = new Set<string>();

  for (const entry of entries) {
    const key = `${entry.chainId}\0${entry.contractAddress}\0${entry.methodName}`;
    if (seen.has(key)) {
      throw new ContractAllowlistPolicyError(
        "CONTRACT_ALLOWLIST_AMBIGUOUS",
        `duplicate contract allowlist entry for ${entry.chainId}:${entry.contractAddress}.${entry.methodName}`
      );
    }
    seen.add(key);
  }
}

function readChainId(record: Record<string, unknown>, index: number): ChainId {
  const value = readRequiredString(record, "chainId", index);
  assertNoWildcard("chainId", value, index);

  if (!(chainIdValues as readonly string[]).includes(value)) {
    throw invalidEntry(index, `chainId must be one of ${chainIdValues.join(", ")}`);
  }

  return value as ChainId;
}

function readMethodType(record: Record<string, unknown>, index: number): ContractMethodType {
  const value = readRequiredString(record, "methodType", index);
  if (!(contractMethodTypes as readonly string[]).includes(value)) {
    throw invalidEntry(index, `methodType must be one of ${contractMethodTypes.join(", ")}`);
  }

  return value as ContractMethodType;
}

function readRiskLevel(record: Record<string, unknown>, index: number): ContractAllowlistRiskLevel {
  const value = readRequiredString(record, "riskLevel", index);
  if (!(contractAllowlistRiskLevels as readonly string[]).includes(value)) {
    throw invalidEntry(index, `riskLevel must be one of ${contractAllowlistRiskLevels.join(", ")}`);
  }

  return value as ContractAllowlistRiskLevel;
}

function readRequiredString(record: Record<string, unknown>, fieldName: string, index: number): string {
  const value = record[fieldName];
  if (typeof value !== "string") {
    throw invalidEntry(index, `${fieldName} must be a string`);
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw invalidEntry(index, `${fieldName} must not be empty`);
  }

  return trimmed;
}

function readOptionalString(record: Record<string, unknown>, fieldName: string, index: number): string | undefined {
  const value = record[fieldName];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw invalidEntry(index, `${fieldName} must be a string`);
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw invalidEntry(index, `${fieldName} must not be empty`);
  }

  return trimmed;
}

function readOptionalRecord(
  record: Record<string, unknown>,
  fieldName: string,
  index: number
): Record<string, unknown> | undefined {
  const value = record[fieldName];
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw invalidEntry(index, `${fieldName} must be an object`);
  }

  return value;
}

function assertNoWildcard(fieldName: string, value: string, index: number): void {
  const normalized = value.trim().toLowerCase();
  if (wildcardValues.has(normalized) || normalized.includes("*")) {
    throw new ContractAllowlistPolicyError(
      "CONTRACT_ALLOWLIST_WILDCARD",
      `${fieldName} must be an exact value at entry ${index}`
    );
  }
}

function assertPositiveIntegerString(value: string, fieldName: string, index: number): void {
  if (!integerStringPattern.test(value) || BigInt(value) <= 0n) {
    throw invalidEntry(index, `${fieldName} must be a positive integer string`);
  }
}

function assertPositiveDecimalString(value: string, fieldName: string, index: number): void {
  if (!decimalStringPattern.test(value) || compareDecimalStrings(value, "0") <= 0) {
    throw invalidEntry(index, `${fieldName} must be a positive decimal string`);
  }
}

function compareDecimalStrings(left: string, right: string): number {
  const leftParts = left.split(".");
  const rightParts = right.split(".");
  const leftWhole = leftParts[0] ?? "0";
  const rightWhole = rightParts[0] ?? "0";
  const leftFraction = leftParts[1] ?? "";
  const rightFraction = rightParts[1] ?? "";
  const fractionLength = Math.max(leftFraction.length, rightFraction.length);
  const leftValue = BigInt(`${leftWhole}${leftFraction.padEnd(fractionLength, "0")}`);
  const rightValue = BigInt(`${rightWhole}${rightFraction.padEnd(fractionLength, "0")}`);

  if (leftValue === rightValue) {
    return 0;
  }

  return leftValue > rightValue ? 1 : -1;
}

function invalidEntry(index: number, reason: string): ContractAllowlistPolicyError {
  return new ContractAllowlistPolicyError("CONTRACT_ALLOWLIST_INVALID", `invalid contract allowlist entry ${index}: ${reason}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
