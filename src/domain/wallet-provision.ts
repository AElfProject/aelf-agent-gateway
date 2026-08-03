import { createHash } from "node:crypto";
import type { WalletProvision } from "../db/repositories/wallet-provision-repository.js";
import type { WalletProvisionPublic } from "../services/production-closure-types.js";

export interface WalletLoginIdentifierInput {
  type: "EMAIL";
  value: string;
}

export interface CreateWalletProvisionRequest {
  walletType?: "EOA" | "CA";
  label?: string;
  idempotencyKey: string;
  chainId?: "AELF" | "tDVV";
  loginIdentifier?: WalletLoginIdentifierInput;
}

export interface NormalizedWalletProvisionRequest {
  walletType: "EOA" | "CA";
  label?: string;
  idempotencyKey: string;
  chainId?: "AELF" | "tDVV";
  loginIdentifier?: WalletLoginIdentifierInput;
}

export interface WorkerWalletProvisionResult {
  provisioningId: string;
  walletType: "EOA" | "CA";
  status: "AUTH_REQUIRED" | "PROVISIONING" | "ACTIVE";
  providerRef?: string;
  baseAddress?: string;
  aelfAddress?: string;
  tdvvAddress?: string;
  caHash?: string;
  caAddress?: string;
  maskedIdentifier?: string;
  expiresAt: string;
}

const visibleIdempotencyKeyPattern = /^[\x21-\x7e]{8,128}$/u;
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const publicTextPattern = /^[^\u0000\r\n]{1,512}$/u;

export function normalizeWalletProvisionRequest(
  input: CreateWalletProvisionRequest
): NormalizedWalletProvisionRequest {
  const walletType = input.walletType ?? "EOA";
  const idempotencyKey = input.idempotencyKey?.trim();
  if (idempotencyKey === undefined || !visibleIdempotencyKeyPattern.test(idempotencyKey)) {
    throw new Error("idempotencyKey must contain 8-128 visible ASCII characters");
  }

  const label = normalizeOptionalText(input.label, 120, "label");
  if (walletType === "EOA") {
    if (input.chainId !== undefined || input.loginIdentifier !== undefined) {
      throw new Error("EOA wallet provisioning does not accept CA login fields");
    }
    return {
      walletType,
      idempotencyKey,
      ...(label === undefined ? {} : { label })
    };
  }

  if (input.chainId !== "tDVV") {
    throw new Error("CA wallet provisioning currently requires chainId tDVV");
  }
  if (input.loginIdentifier?.type !== "EMAIL") {
    throw new Error("CA wallet provisioning requires an EMAIL loginIdentifier");
  }
  const email = normalizeEmail(input.loginIdentifier.value);
  return {
    walletType,
    idempotencyKey,
    chainId: input.chainId,
    loginIdentifier: { type: "EMAIL", value: email },
    ...(label === undefined ? {} : { label })
  };
}

export function computeWalletProvisionPayloadHash(
  input: NormalizedWalletProvisionRequest
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        chainId: input.chainId ?? null,
        label: input.label ?? null,
        loginIdentifier:
          input.loginIdentifier === undefined
            ? null
            : {
                type: input.loginIdentifier.type,
                value: input.loginIdentifier.value
              },
        walletType: input.walletType
      })
    )
    .digest("hex");
}

export function maskLoginIdentifier(
  value: WalletLoginIdentifierInput | undefined
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const [local = "", domain = ""] = value.value.split("@", 2);
  const first = local.slice(0, 1);
  return `${first}***@${domain}`;
}

export function parseWorkerWalletProvisionResult(
  value: unknown,
  expectedProvisioningId: string,
  expectedWalletType: "EOA" | "CA"
): WorkerWalletProvisionResult {
  const record = requireRecord(value);
  assertExactFields(record, [
    "provisioningId",
    "walletType",
    "status",
    "providerRef",
    "baseAddress",
    "aelfAddress",
    "tdvvAddress",
    "caHash",
    "caAddress",
    "maskedIdentifier",
    "expiresAt"
  ]);
  if (
    record.provisioningId !== expectedProvisioningId ||
    record.walletType !== expectedWalletType ||
    (record.status !== "AUTH_REQUIRED" &&
      record.status !== "PROVISIONING" &&
      record.status !== "ACTIVE") ||
    typeof record.expiresAt !== "string" ||
    Number.isNaN(Date.parse(record.expiresAt))
  ) {
    throw new Error("Worker wallet provision result does not match its request");
  }

  const result: WorkerWalletProvisionResult = {
    provisioningId: record.provisioningId,
    walletType: expectedWalletType,
    status: record.status,
    expiresAt: record.expiresAt
  };
  assignOptionalIdentifier(result, record, "providerRef");
  assignOptionalPublicText(result, record, "baseAddress");
  assignOptionalPublicText(result, record, "aelfAddress");
  assignOptionalPublicText(result, record, "tdvvAddress");
  assignOptionalPublicText(result, record, "caHash");
  assignOptionalPublicText(result, record, "caAddress");
  assignOptionalPublicText(result, record, "maskedIdentifier");

  if (result.status === "ACTIVE") {
    for (const field of ["providerRef", "baseAddress", "aelfAddress", "tdvvAddress"] as const) {
      if (result[field] === undefined) {
        throw new Error(`ACTIVE worker wallet provision result is missing ${field}`);
      }
    }
    if (
      expectedWalletType === "CA" &&
      (result.caHash === undefined || result.caAddress === undefined)
    ) {
      throw new Error("ACTIVE CA wallet provision result is missing CA metadata");
    }
  }
  if (result.status === "AUTH_REQUIRED" && expectedWalletType !== "CA") {
    throw new Error("Only CA wallet provisioning may require authorization");
  }
  return result;
}

export function toWalletProvisionPublic(
  provision: WalletProvision,
  authSessionId?: string
): WalletProvisionPublic {
  const result: WalletProvisionPublic = {
    provisioningId: provision.id,
    walletType: provision.walletType,
    status: provision.status,
    expiresAt: provision.expiresAt
  };
  if (provision.walletId !== null) {
    result.walletId = provision.walletId;
  }
  if (provision.maskedIdentifier !== null) {
    result.maskedIdentifier = provision.maskedIdentifier;
  }
  if (authSessionId !== undefined) {
    result.authSessionId = authSessionId;
  }
  return result;
}

export function createDeterministicWalletId(provisioningId: string): string {
  return `wlt_${createHash("sha256").update(provisioningId).digest("hex").slice(0, 32)}`;
}

export function toWorkerStorageRef(
  walletType: "EOA" | "CA",
  providerRef: string
): string {
  if (!identifierPattern.test(providerRef)) {
    throw new Error("Worker provider reference is not an opaque identifier");
  }
  return `${walletType === "EOA" ? "portkey-eoa" : "portkey-ca"}://wallets/${providerRef}`;
}

function normalizeOptionalText(
  value: string | undefined,
  maximum: number,
  field: string
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const normalized = value.trim();
  if (normalized.length < 1 || normalized.length > maximum || /[\u0000\r\n]/u.test(normalized)) {
    throw new Error(`${field} is invalid`);
  }
  return normalized;
}

function normalizeEmail(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (
    normalized.length < 3 ||
    normalized.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(normalized)
  ) {
    throw new Error("loginIdentifier.value must be a valid email address");
  }
  return normalized;
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Worker wallet provision result must be an object");
  }
  return value as Record<string, unknown>;
}

function assertExactFields(record: Record<string, unknown>, allowedFields: readonly string[]): void {
  const allowed = new Set(allowedFields);
  if (Object.keys(record).some((field) => !allowed.has(field))) {
    throw new Error("Worker wallet provision result contains unsupported fields");
  }
}

function assignOptionalIdentifier(
  target: WorkerWalletProvisionResult,
  record: Record<string, unknown>,
  key: "providerRef"
): void {
  if (!Object.hasOwn(record, key)) {
    return;
  }
  const value = record[key];
  if (typeof value !== "string" || !identifierPattern.test(value)) {
    throw new Error(`Worker wallet provision result ${key} is invalid`);
  }
  target[key] = value;
}

function assignOptionalPublicText(
  target: WorkerWalletProvisionResult,
  record: Record<string, unknown>,
  key:
    | "baseAddress"
    | "aelfAddress"
    | "tdvvAddress"
    | "caHash"
    | "caAddress"
    | "maskedIdentifier"
): void {
  if (!Object.hasOwn(record, key)) {
    return;
  }
  const value = record[key];
  if (typeof value !== "string" || !publicTextPattern.test(value)) {
    throw new Error(`Worker wallet provision result ${key} is invalid`);
  }
  target[key] = value;
}
