import { createHash } from "node:crypto";
import { formatAelfAddress, resolveAelfAddressForChain } from "./address.js";
import { findSecretMaterial } from "./secret-redaction.js";

export const caOperationTypes = ["CA_RECOVER", "CA_GUARDIAN_MUTATION"] as const;
export const caGuardianMutationActions = ["add", "update", "remove"] as const;

export type CaOperationChainId = "AELF" | "tDVV";
export type CaOperationType = (typeof caOperationTypes)[number];
export type CaGuardianMutationAction = (typeof caGuardianMutationActions)[number];
export type CaWalletType = "EOA" | "CA";

export interface CaOperationPolicyGateConfig {
  portkeyCaRecoveryEnabled: boolean;
  portkeyCaGuardianMutationEnabled: boolean;
}

export interface CaOperationPublicTarget {
  type: string;
  identifier: string;
}

export interface CaGuardianPublicTarget extends CaOperationPublicTarget {
  label?: string;
  verifierId?: string;
}

export interface CaRecoverPublicPayload {
  operation: "CA_RECOVER";
  ownerNyxUserId: string;
  walletId: string;
  chainId: CaOperationChainId;
  fromAddress: string;
  caHash: string;
  caAddress: string;
  recoverTarget: CaOperationPublicTarget;
  reason?: string;
}

export interface CaGuardianMutationPublicPayload {
  operation: "CA_GUARDIAN_MUTATION";
  ownerNyxUserId: string;
  walletId: string;
  chainId: CaOperationChainId;
  fromAddress: string;
  caHash: string;
  caAddress: string;
  action: CaGuardianMutationAction;
  guardian: CaGuardianPublicTarget;
  reason?: string;
}

export type CaOperationPublicPayload = CaRecoverPublicPayload | CaGuardianMutationPublicPayload;

export interface CaWalletOperationMetadataInput {
  id: string;
  walletType: CaWalletType;
  baseAddress: string;
  aelfAddress: string | null;
  tdvvAddress: string | null;
  caHash: string | null;
  caAddress: string | null;
}

export interface CaWalletOperationMetadata {
  fromAddress: string;
  caHash: string;
  caAddress: string;
}

export type CaOperationPolicyErrorCode =
  | "CA_RECOVERY_DISABLED"
  | "CA_GUARDIAN_MUTATION_DISABLED"
  | "CA_OPERATION_SECRET_MATERIAL"
  | "CA_OPERATION_INVALID_PAYLOAD"
  | "CA_WALLET_REQUIRED"
  | "CA_WALLET_METADATA_INCOMPLETE";

export class CaOperationPolicyError extends Error {
  constructor(
    readonly code: CaOperationPolicyErrorCode,
    message: string
  ) {
    super(`${code}: ${message}`);
    this.name = "CaOperationPolicyError";
  }
}

export function assertCaOperationEnabled(policy: CaOperationPolicyGateConfig, operation: CaOperationType): void {
  if (operation === "CA_RECOVER" && !policy.portkeyCaRecoveryEnabled) {
    throw new CaOperationPolicyError("CA_RECOVERY_DISABLED", "CA recovery is disabled by policy");
  }

  if (operation === "CA_GUARDIAN_MUTATION" && !policy.portkeyCaGuardianMutationEnabled) {
    throw new CaOperationPolicyError("CA_GUARDIAN_MUTATION_DISABLED", "CA guardian mutation is disabled by policy");
  }
}

export function computeCaOperationPayloadHash(input: CaOperationPublicPayload): string {
  assertCaOperationPublicPayload(input);
  return createHash("sha256").update(stableStringify(toCanonicalCaPayload(input))).digest("hex");
}

export function assertCaOperationPublicPayload(input: unknown): asserts input is CaOperationPublicPayload {
  const secretFindings = findCaOperationSecretMaterial(input);
  if (secretFindings.length > 0) {
    const findings = secretFindings
      .map((finding) => finding.path)
      .join(", ");
    throw new CaOperationPolicyError(
      "CA_OPERATION_SECRET_MATERIAL",
      findings.length > 0 ? `CA operation payload contains secret material at ${findings}` : "CA operation payload contains secret material"
    );
  }

  if (!isRecord(input)) {
    throw invalidPayload("CA operation payload must be an object");
  }

  const operation = input.operation;
  if (operation === "CA_RECOVER") {
    assertAllowedKeys(input, "CA_RECOVER payload", [
      "operation",
      "ownerNyxUserId",
      "walletId",
      "chainId",
      "fromAddress",
      "caHash",
      "caAddress",
      "recoverTarget",
      "reason"
    ]);
    assertCommonPayloadFields(input);
    assertPublicTarget(input.recoverTarget, "recoverTarget", ["type", "identifier"]);
    assertOptionalPublicText(input.reason, "reason", 240);
    return;
  }

  if (operation === "CA_GUARDIAN_MUTATION") {
    assertAllowedKeys(input, "CA_GUARDIAN_MUTATION payload", [
      "operation",
      "ownerNyxUserId",
      "walletId",
      "chainId",
      "fromAddress",
      "caHash",
      "caAddress",
      "action",
      "guardian",
      "reason"
    ]);
    assertCommonPayloadFields(input);
    if (!isGuardianMutationAction(input.action)) {
      throw invalidPayload("guardian mutation action must be add, update, or remove");
    }
    assertPublicTarget(input.guardian, "guardian", [
      "type",
      "identifier",
      "label",
      "verifierId"
    ]);
    if (isRecord(input.guardian)) {
      assertOptionalPublicText(input.guardian.label, "guardian.label", 120);
      assertOptionalPublicText(input.guardian.verifierId, "guardian.verifierId", 128);
      if (input.action === "update" && input.guardian.verifierId === undefined) {
        throw invalidPayload("guardian.verifierId is required for update");
      }
    }
    assertOptionalPublicText(input.reason, "reason", 240);
    return;
  }

  throw invalidPayload("CA operation must be CA_RECOVER or CA_GUARDIAN_MUTATION");
}

export function resolveCaWalletOperationMetadata(
  wallet: CaWalletOperationMetadataInput,
  chainId: CaOperationChainId
): CaWalletOperationMetadata {
  if (wallet.walletType !== "CA") {
    throw new CaOperationPolicyError("CA_WALLET_REQUIRED", "CA recover and guardian mutation require a CA wallet");
  }
  if (isBlank(wallet.caHash) || isBlank(wallet.caAddress)) {
    throw new CaOperationPolicyError(
      "CA_WALLET_METADATA_INCOMPLETE",
      "CA wallet metadata must include public caHash and caAddress"
    );
  }

  const fromAddress = chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
  const normalizedFromAddress = resolveAelfAddressForChain(
    isBlank(fromAddress) ? formatAelfAddress(wallet.baseAddress, chainId) : fromAddress,
    chainId
  ).address;

  return {
    fromAddress: normalizedFromAddress,
    caHash: wallet.caHash.trim(),
    caAddress: wallet.caAddress.trim()
  };
}

function assertCommonPayloadFields(input: Record<string, unknown>): void {
  assertPublicText(input.ownerNyxUserId, "ownerNyxUserId", 160);
  assertPublicText(input.walletId, "walletId", 160);
  if (input.chainId !== "AELF" && input.chainId !== "tDVV") {
    throw invalidPayload("chainId must be AELF or tDVV");
  }
  assertPublicText(input.caHash, "caHash", 240);
  assertPublicText(input.caAddress, "caAddress", 240);
  const fromAddress = assertPublicText(input.fromAddress, "fromAddress", 240);
  resolveAelfAddressForChain(fromAddress, input.chainId);
}

function assertPublicTarget(value: unknown, fieldName: string, allowedKeys: readonly string[]): void {
  if (!isRecord(value)) {
    throw invalidPayload(`${fieldName} must be an object`);
  }

  assertAllowedKeys(value, fieldName, allowedKeys);
  assertPublicText(value.type, `${fieldName}.type`, 64);
  assertPublicText(value.identifier, `${fieldName}.identifier`, 240);
}

function assertPublicText(value: unknown, fieldName: string, maxLength: number): string {
  if (typeof value !== "string") {
    throw invalidPayload(`${fieldName} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    throw invalidPayload(`${fieldName} must be between 1 and ${maxLength} characters`);
  }

  return trimmed;
}

function assertOptionalPublicText(value: unknown, fieldName: string, maxLength: number): void {
  if (value === undefined) {
    return;
  }
  assertPublicText(value, fieldName, maxLength);
}

function isGuardianMutationAction(value: unknown): value is CaGuardianMutationAction {
  return typeof value === "string" && caGuardianMutationActions.includes(value as CaGuardianMutationAction);
}

function toCanonicalCaPayload(input: CaOperationPublicPayload): unknown {
  if (input.operation === "CA_RECOVER") {
    return {
      caAddress: input.caAddress.trim(),
      caHash: input.caHash.trim(),
      chainId: input.chainId,
      fromAddress: input.fromAddress.trim(),
      operation: input.operation,
      ownerNyxUserId: input.ownerNyxUserId.trim(),
      reason: input.reason?.trim(),
      recoverTarget: {
        identifier: input.recoverTarget.identifier.trim(),
        type: input.recoverTarget.type.trim()
      },
      walletId: input.walletId.trim()
    };
  }

  return {
    action: input.action,
    caAddress: input.caAddress.trim(),
    caHash: input.caHash.trim(),
    chainId: input.chainId,
    fromAddress: input.fromAddress.trim(),
    guardian: {
      identifier: input.guardian.identifier.trim(),
      label: input.guardian.label?.trim(),
      type: input.guardian.type.trim(),
      verifierId: input.guardian.verifierId?.trim()
    },
    operation: input.operation,
    ownerNyxUserId: input.ownerNyxUserId.trim(),
    reason: input.reason?.trim(),
    walletId: input.walletId.trim()
  };
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortForStableHash(value));
}

function sortForStableHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortForStableHash(item));
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortForStableHash(entry)])
    );
  }

  return value;
}

function invalidPayload(message: string): CaOperationPolicyError {
  return new CaOperationPolicyError("CA_OPERATION_INVALID_PAYLOAD", message);
}

function assertAllowedKeys(record: Record<string, unknown>, fieldName: string, allowedKeys: readonly string[]): void {
  const allowed = new Set(allowedKeys);
  const unsupported = Object.keys(record).filter((key) => !allowed.has(key));
  if (unsupported.length > 0) {
    throw invalidPayload(`${fieldName} contains unsupported field ${unsupported[0]}`);
  }
}

function findCaOperationSecretMaterial(input: unknown): ReturnType<typeof findSecretMaterial> {
  return findSecretMaterial(input).filter((finding) => {
    if (finding.reason !== "secret-looking value") {
      return true;
    }
    return !isAllowedPublicHashPath(finding.path);
  });
}

function isAllowedPublicHashPath(path: string): boolean {
  return (
    path === "ownerNyxUserId" ||
    path === "caHash" ||
    path === "recoverTarget.identifier" ||
    path === "guardian.identifier"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBlank(value: string | null | undefined): value is null | undefined | "" {
  return value === null || value === undefined || value.trim().length === 0;
}
