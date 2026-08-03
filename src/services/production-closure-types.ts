import { chainIdValues, type ChainId } from "../schemas/common.js";

export { chainIdValues };
export type ProductionChainId = ChainId;

export const walletProvisionStatusValues = [
  "PENDING",
  "AUTH_REQUIRED",
  "PROVISIONING",
  "ACTIVE",
  "FAILED"
] as const;
export type WalletProvisionStatus = (typeof walletProvisionStatusValues)[number];

export interface WalletProvisionPublic {
  provisioningId: string;
  walletType: "EOA" | "CA";
  status: WalletProvisionStatus;
  walletId?: string;
  authSessionId?: string;
  maskedIdentifier?: string;
  expiresAt: string;
}

export const caAuthPurposeValues = ["WALLET_CREATE", "INTENT_SEND"] as const;
export type CaAuthPurpose = (typeof caAuthPurposeValues)[number];

export const caAuthSessionStatusValues = [
  "CHALLENGE_REQUIRED",
  "PROOF_PENDING",
  "READY",
  "CONSUMED",
  "EXPIRED",
  "FAILED"
] as const;
export type CaAuthSessionStatus = (typeof caAuthSessionStatusValues)[number];

export interface CaVerifierOptionPublic {
  verifierId: string;
  name: string;
}

export interface CaGuardianPublic {
  guardianRef: string;
  type: string;
  display: string;
  verifierOptions: readonly CaVerifierOptionPublic[];
}

export interface CaAuthSessionPublic {
  sessionId: string;
  purpose: CaAuthPurpose;
  targetId: string;
  chainId: ProductionChainId;
  status: CaAuthSessionStatus;
  requiredProofs: number;
  acceptedProofs: number;
  ready: boolean;
  guardians: readonly CaGuardianPublic[];
  expiresAt: string;
}

export interface SendInProgressPublic {
  prepareId: string;
  chainId: ProductionChainId;
  status: "SEND_IN_PROGRESS";
  retryAfterSeconds: number;
}

export interface ProductionClosurePublicMapper {
  mapWalletProvision(value: unknown): WalletProvisionPublic;
  mapCaAuthSession(value: unknown): CaAuthSessionPublic;
  mapSendInProgress(value: unknown): SendInProgressPublic;
}

export class ProductionClosurePublicCodec implements ProductionClosurePublicMapper {
  mapWalletProvision(value: unknown): WalletProvisionPublic {
    return parseWalletProvisionPublic(value);
  }

  mapCaAuthSession(value: unknown): CaAuthSessionPublic {
    return parseCaAuthSessionPublic(value);
  }

  mapSendInProgress(value: unknown): SendInProgressPublic {
    return parseSendInProgressPublic(value);
  }
}

const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const walletProvisionStatusSet = new Set<string>(walletProvisionStatusValues);
const caAuthPurposeSet = new Set<string>(caAuthPurposeValues);
const caAuthSessionStatusSet = new Set<string>(caAuthSessionStatusValues);
const chainIdSet = new Set<string>(chainIdValues);

function parseWalletProvisionPublic(value: unknown): WalletProvisionPublic {
  const record = readRecord(value, "WalletProvisionPublic");
  assertExactFields(record, "WalletProvisionPublic", [
    "provisioningId",
    "walletType",
    "status",
    "walletId",
    "authSessionId",
    "maskedIdentifier",
    "expiresAt"
  ]);

  const walletType = readString(record, "walletType", "WalletProvisionPublic");
  if (walletType !== "EOA" && walletType !== "CA") {
    throw new Error("Invalid WalletProvisionPublic: walletType must be EOA or CA");
  }

  const status = readString(record, "status", "WalletProvisionPublic");
  if (!walletProvisionStatusSet.has(status)) {
    throw new Error("Invalid WalletProvisionPublic: status is not a supported wallet provision state");
  }

  const result: WalletProvisionPublic = {
    provisioningId: readIdentifier(record, "provisioningId", "WalletProvisionPublic"),
    walletType,
    status: status as WalletProvisionStatus,
    expiresAt: readIsoTimestamp(record, "expiresAt", "WalletProvisionPublic")
  };
  assignOptionalIdentifier(result, record, "walletId", "WalletProvisionPublic");
  assignOptionalIdentifier(result, record, "authSessionId", "WalletProvisionPublic");

  if (Object.hasOwn(record, "maskedIdentifier")) {
    result.maskedIdentifier = readBoundedText(
      record,
      "maskedIdentifier",
      "WalletProvisionPublic",
      256
    );
  }

  return result;
}

export function parseCaAuthSessionPublic(value: unknown): CaAuthSessionPublic {
  const record = readRecord(value, "CaAuthSessionPublic");
  assertExactFields(record, "CaAuthSessionPublic", [
    "sessionId",
    "purpose",
    "targetId",
    "chainId",
    "status",
    "requiredProofs",
    "acceptedProofs",
    "ready",
    "guardians",
    "expiresAt"
  ]);

  const purpose = readString(record, "purpose", "CaAuthSessionPublic");
  if (!caAuthPurposeSet.has(purpose)) {
    throw new Error("Invalid CaAuthSessionPublic: purpose is not supported");
  }

  const chainId = readString(record, "chainId", "CaAuthSessionPublic");
  if (!chainIdSet.has(chainId)) {
    throw new Error("Invalid CaAuthSessionPublic: chainId must be AELF or tDVV");
  }

  const status = readString(record, "status", "CaAuthSessionPublic");
  if (!caAuthSessionStatusSet.has(status)) {
    throw new Error("Invalid CaAuthSessionPublic: status is not supported");
  }

  const requiredProofs = readBoundedInteger(record, "requiredProofs", "CaAuthSessionPublic", 0, 100);
  const acceptedProofs = readBoundedInteger(record, "acceptedProofs", "CaAuthSessionPublic", 0, 100);
  if (acceptedProofs > requiredProofs) {
    throw new Error("Invalid CaAuthSessionPublic: acceptedProofs cannot exceed requiredProofs");
  }

  const ready = readBoolean(record, "ready", "CaAuthSessionPublic");
  if (ready !== (status === "READY")) {
    throw new Error("Invalid CaAuthSessionPublic: ready must correlate with READY status");
  }

  const guardiansValue = record.guardians;
  if (!Array.isArray(guardiansValue) || guardiansValue.length > 32) {
    throw new Error("Invalid CaAuthSessionPublic: guardians must be an array with at most 32 entries");
  }

  return {
    sessionId: readIdentifier(record, "sessionId", "CaAuthSessionPublic"),
    purpose: purpose as CaAuthPurpose,
    targetId: readIdentifier(record, "targetId", "CaAuthSessionPublic"),
    chainId: chainId as ProductionChainId,
    status: status as CaAuthSessionStatus,
    requiredProofs,
    acceptedProofs,
    ready,
    guardians: guardiansValue.map((guardian) => parseGuardian(guardian)),
    expiresAt: readIsoTimestamp(record, "expiresAt", "CaAuthSessionPublic")
  };
}

function parseSendInProgressPublic(value: unknown): SendInProgressPublic {
  const record = readRecord(value, "SendInProgressPublic");
  assertExactFields(record, "SendInProgressPublic", [
    "prepareId",
    "chainId",
    "status",
    "retryAfterSeconds"
  ]);

  const chainId = readString(record, "chainId", "SendInProgressPublic");
  if (!chainIdSet.has(chainId)) {
    throw new Error("Invalid SendInProgressPublic: chainId must be AELF or tDVV");
  }
  if (record.status !== "SEND_IN_PROGRESS") {
    throw new Error("Invalid SendInProgressPublic: status must be SEND_IN_PROGRESS");
  }

  return {
    prepareId: readIdentifier(record, "prepareId", "SendInProgressPublic"),
    chainId: chainId as ProductionChainId,
    status: "SEND_IN_PROGRESS",
    retryAfterSeconds: readBoundedInteger(
      record,
      "retryAfterSeconds",
      "SendInProgressPublic",
      1,
      3_600
    )
  };
}

function parseGuardian(value: unknown): CaGuardianPublic {
  const record = readRecord(value, "CaGuardianPublic");
  assertExactFields(record, "CaGuardianPublic", [
    "guardianRef",
    "type",
    "display",
    "verifierOptions"
  ]);

  const options = record.verifierOptions;
  if (!Array.isArray(options) || options.length > 32) {
    throw new Error("Invalid CaGuardianPublic: verifierOptions must have at most 32 entries");
  }

  return {
    guardianRef: readIdentifier(record, "guardianRef", "CaGuardianPublic"),
    type: readBoundedText(record, "type", "CaGuardianPublic", 64),
    display: readBoundedText(record, "display", "CaGuardianPublic", 256),
    verifierOptions: options.map((option) => parseVerifierOption(option))
  };
}

function parseVerifierOption(value: unknown): CaVerifierOptionPublic {
  const record = readRecord(value, "CaVerifierOptionPublic");
  assertExactFields(record, "CaVerifierOptionPublic", ["verifierId", "name"]);
  return {
    verifierId: readIdentifier(record, "verifierId", "CaVerifierOptionPublic"),
    name: readBoundedText(record, "name", "CaVerifierOptionPublic", 128)
  };
}

function readRecord(value: unknown, context: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Invalid ${context}: expected an object`);
  }
  return value as Record<string, unknown>;
}

function assertExactFields(
  record: Record<string, unknown>,
  context: string,
  allowedFields: readonly string[]
): void {
  const allowed = new Set(allowedFields);
  const additionalFields = Object.keys(record).filter((field) => !allowed.has(field));
  if (additionalFields.length > 0) {
    throw new Error(`Invalid ${context}: additional field(s): ${additionalFields.join(", ")}`);
  }
}

function readString(record: Record<string, unknown>, key: string, context: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`Invalid ${context}: ${key} must be a string`);
  }
  return value;
}

function readIdentifier(record: Record<string, unknown>, key: string, context: string): string {
  const value = readString(record, key, context);
  if (!identifierPattern.test(value)) {
    throw new Error(`Invalid ${context}: ${key} must be a sanitized identifier`);
  }
  return value;
}

function readBoundedText(
  record: Record<string, unknown>,
  key: string,
  context: string,
  maximumLength: number
): string {
  const value = readString(record, key, context);
  if (
    value.length === 0 ||
    value.length > maximumLength ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new Error(`Invalid ${context}: ${key} must be bounded printable text`);
  }
  return value;
}

function readBoolean(record: Record<string, unknown>, key: string, context: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") {
    throw new Error(`Invalid ${context}: ${key} must be a boolean`);
  }
  return value;
}

function readBoundedInteger(
  record: Record<string, unknown>,
  key: string,
  context: string,
  minimum: number,
  maximum: number
): number {
  const value = record[key];
  if (!Number.isInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new Error(
      `Invalid ${context}: ${key} must be an integer between ${minimum} and ${maximum}`
    );
  }
  return value as number;
}

function readIsoTimestamp(record: Record<string, unknown>, key: string, context: string): string {
  const value = readString(record, key, context);
  if (!value.includes("T") || Number.isNaN(Date.parse(value))) {
    throw new Error(`Invalid ${context}: ${key} must be an ISO timestamp`);
  }
  return value;
}

function assignOptionalIdentifier(
  target: WalletProvisionPublic,
  record: Record<string, unknown>,
  key: "walletId" | "authSessionId",
  context: string
): void {
  if (Object.hasOwn(record, key)) {
    target[key] = readIdentifier(record, key, context);
  }
}
