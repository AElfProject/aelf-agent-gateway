import { and, asc, eq, inArray } from "drizzle-orm";
import type { SqliteDatabase } from "../client.js";
import {
  walletProvisions,
  type NewWalletProvisionRow,
  type WalletProvisionRow,
  type WalletProvisionStatus,
  type WalletType
} from "../schema.js";

export type WalletProvision = WalletProvisionRow;
export type RecoverableWalletProvisionStatus = Exclude<WalletProvisionStatus, "ACTIVE">;

export interface CreateWalletProvisionInput {
  id: string;
  ownerNyxUserId: string;
  walletType: WalletType;
  label?: string | null;
  idempotencyKey: string;
  payloadHash: string;
  status?: "PENDING";
  maskedIdentifier?: string | null;
  expiresAt: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface TransitionWalletProvisionInput {
  expectedStatuses: readonly WalletProvisionStatus[];
  status: WalletProvisionStatus;
  walletId?: string | null;
  providerRef?: string | null;
  maskedIdentifier?: string | null;
  errorCode?: string | null;
  expectedProviderRef?: string;
  retriable?: boolean;
  updatedAt?: Date | string;
}

export interface ListRecoverableWalletProvisionsInput {
  statuses: readonly RecoverableWalletProvisionStatus[];
  limit: number;
}

export type WalletProvisionTransitionResult =
  | { outcome: "UPDATED"; provision: WalletProvision }
  | { outcome: "STATE_MISMATCH"; provision: WalletProvision }
  | { outcome: "NOT_FOUND" };

export interface WalletProvisionRepository {
  create(input: CreateWalletProvisionInput): Promise<WalletProvision>;
  createOrIgnore(input: CreateWalletProvisionInput): Promise<WalletProvision | undefined>;
  getByOwner(ownerNyxUserId: string, provisionId: string): Promise<WalletProvision | undefined>;
  getByOwnerForUpdate(ownerNyxUserId: string, provisionId: string): Promise<WalletProvision | undefined>;
  findByIdempotencyKey(ownerNyxUserId: string, idempotencyKey: string): Promise<WalletProvision | undefined>;
  transition(
    ownerNyxUserId: string,
    provisionId: string,
    input: TransitionWalletProvisionInput
  ): Promise<WalletProvisionTransitionResult>;
  listRecoverable(input: ListRecoverableWalletProvisionsInput): Promise<WalletProvision[]>;
}

const allowedTransitions: Readonly<Record<WalletProvisionStatus, readonly WalletProvisionStatus[]>> = {
  PENDING: ["AUTH_REQUIRED", "PROVISIONING", "FAILED"],
  AUTH_REQUIRED: ["PROVISIONING", "FAILED"],
  PROVISIONING: ["AUTH_REQUIRED", "ACTIVE", "FAILED"],
  ACTIVE: [],
  FAILED: ["PROVISIONING"]
};

export function createWalletProvisionRepository(db: SqliteDatabase): WalletProvisionRepository {
  return {
    async create(input) {
      const row = toWalletProvisionRow(input);
      await db.orm.insert(walletProvisions).values(row).run();

      const created = await this.getByOwner(input.ownerNyxUserId, input.id);
      if (created === undefined) {
        throw new Error("Wallet provision insert did not return a persisted row");
      }
      return created;
    },

    async createOrIgnore(input) {
      const row = toWalletProvisionRow(input);
      return await db.orm
        .insert(walletProvisions)
        .values(row)
        .onConflictDoNothing({ target: [walletProvisions.ownerNyxUserId, walletProvisions.idempotencyKey] })
        .returning()
        .get();
    },

    async getByOwner(ownerNyxUserId, provisionId) {
      return await db.orm
        .select()
        .from(walletProvisions)
        .where(
          and(
            eq(walletProvisions.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(walletProvisions.id, normalizeRequiredText("provisionId", provisionId))
          )
        )
        .get();
    },

    async getByOwnerForUpdate(ownerNyxUserId, provisionId) {
      // BEGIN IMMEDIATE already owns SQLite's write reservation for this unit of work.
      return await this.getByOwner(ownerNyxUserId, provisionId);
    },

    async findByIdempotencyKey(ownerNyxUserId, idempotencyKey) {
      return await db.orm
        .select()
        .from(walletProvisions)
        .where(
          and(
            eq(walletProvisions.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(walletProvisions.idempotencyKey, normalizeRequiredText("idempotencyKey", idempotencyKey))
          )
        )
        .get();
    },

    async transition(ownerNyxUserId, provisionId, input) {
      const normalizedOwner = normalizeRequiredText("ownerNyxUserId", ownerNyxUserId);
      const normalizedProvisionId = normalizeRequiredText("provisionId", provisionId);
      const expectedStatuses = normalizeExpectedStatuses(input.expectedStatuses);
      assertWalletProvisionTransition(expectedStatuses, input);
      const { assignments, values } = buildSqliteTransitionAssignments(input);
      const statusPlaceholders = expectedStatuses.map(() => "?").join(", ");
      const predicates = [
        "owner_nyx_user_id = ?",
        "id = ?",
        `status IN (${statusPlaceholders})`
      ];
      values.push(normalizedOwner, normalizedProvisionId, ...expectedStatuses);
      if (input.status === "ACTIVE") {
        predicates.push(`EXISTS (
          SELECT 1
            FROM wallet_profiles AS linked_wallet
           WHERE linked_wallet.id = ?
             AND linked_wallet.owner_nyx_user_id = wallet_provisions.owner_nyx_user_id
             AND linked_wallet.wallet_type = wallet_provisions.wallet_type
        )`);
        values.push(input.walletId);
      }
      if (input.expectedProviderRef !== undefined) {
        predicates.push("provider_ref = ?");
        values.push(input.expectedProviderRef);
      }

      const result = await db.run(
        `UPDATE wallet_provisions SET ${assignments.join(", ")} WHERE ${predicates.join(" AND ")}`,
        values
      );
      const current = await this.getByOwner(normalizedOwner, normalizedProvisionId);
      if (current === undefined) {
        return { outcome: "NOT_FOUND" };
      }
      if ((result.changes ?? 0) === 0) {
        return { outcome: "STATE_MISMATCH", provision: current };
      }
      return { outcome: "UPDATED", provision: current };
    },

    async listRecoverable(input) {
      const statuses = normalizeRecoverableStatuses(input.statuses);
      const limit = normalizeLimit(input.limit);
      if (statuses.length === 0) {
        return [];
      }

      return await db.orm
        .select()
        .from(walletProvisions)
        .where(inArray(walletProvisions.status, statuses))
        .orderBy(asc(walletProvisions.updatedAt), asc(walletProvisions.createdAt), asc(walletProvisions.id))
        .limit(limit)
        .all();
    }
  };
}

export function toWalletProvisionRow(input: CreateWalletProvisionInput): NewWalletProvisionRow {
  const createdAt = toIsoString(input.createdAt ?? new Date());
  const status = input.status ?? "PENDING";
  assertSha256Digest("payloadHash", input.payloadHash);
  assertSafeOptionalMetadata("label", input.label);
  assertMaskedIdentifier("maskedIdentifier", input.maskedIdentifier);

  return {
    id: normalizeRequiredText("id", input.id),
    ownerNyxUserId: normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId),
    walletType: input.walletType,
    label: input.label ?? null,
    idempotencyKey: normalizeRequiredText("idempotencyKey", input.idempotencyKey),
    payloadHash: input.payloadHash.toLowerCase(),
    status,
    walletId: null,
    providerRef: null,
    maskedIdentifier: input.maskedIdentifier ?? null,
    errorCode: null,
    expiresAt: toIsoString(input.expiresAt),
    createdAt,
    updatedAt: toIsoString(input.updatedAt ?? createdAt)
  };
}

export function assertWalletProvisionTransition(
  expectedStatuses: readonly WalletProvisionStatus[],
  input: TransitionWalletProvisionInput
): void {
  for (const expectedStatus of expectedStatuses) {
    if (!allowedTransitions[expectedStatus].includes(input.status)) {
      throw new Error(`Invalid wallet provision transition: ${expectedStatus} -> ${input.status}`);
    }
  }

  if (input.status === "ACTIVE") {
    normalizeRequiredText("walletId", input.walletId ?? "");
  } else if (input.walletId !== undefined && input.walletId !== null) {
    throw new Error("walletId may only be attached when a wallet provision becomes ACTIVE");
  }

  if (expectedStatuses.includes("FAILED") && input.status === "PROVISIONING") {
    if (input.retriable !== true) {
      throw new Error("FAILED wallet provision may retry only when the failure is explicitly retriable");
    }
    const expectedProviderRef = normalizeRequiredText("expectedProviderRef", input.expectedProviderRef ?? "");
    if (input.providerRef !== undefined && input.providerRef !== null && input.providerRef !== expectedProviderRef) {
      throw new Error("FAILED wallet provision retry must retain the same providerRef");
    }
  }

  assertOpaqueProviderReference("providerRef", input.providerRef);
  assertOpaqueProviderReference("expectedProviderRef", input.expectedProviderRef);
  assertMaskedIdentifier("maskedIdentifier", input.maskedIdentifier);
  assertPublicErrorCode("errorCode", input.errorCode);
}

function buildSqliteTransitionAssignments(input: TransitionWalletProvisionInput): {
  assignments: string[];
  values: unknown[];
} {
  const assignments = ["status = ?", "updated_at = ?"];
  const values: unknown[] = [input.status, toIsoString(input.updatedAt ?? new Date())];
  appendAssignment(assignments, values, "wallet_id", input, "walletId");
  appendAssignment(assignments, values, "provider_ref", input, "providerRef");
  appendAssignment(assignments, values, "masked_identifier", input, "maskedIdentifier");
  appendAssignment(assignments, values, "error_code", input, "errorCode");
  return { assignments, values };
}

function appendAssignment<Input extends object, Key extends keyof Input>(
  assignments: string[],
  values: unknown[],
  column: string,
  input: Input,
  key: Key
): void {
  if (key in input) {
    assignments.push(`${column} = ?`);
    values.push(input[key] ?? null);
  }
}

function normalizeExpectedStatuses(statuses: readonly WalletProvisionStatus[]): WalletProvisionStatus[] {
  const normalized = statuses.filter((status, index) => statuses.indexOf(status) === index);
  if (normalized.length === 0) {
    throw new Error("Wallet provision transition requires at least one expected status");
  }
  return normalized;
}

function normalizeRecoverableStatuses(
  statuses: readonly RecoverableWalletProvisionStatus[]
): RecoverableWalletProvisionStatus[] {
  return statuses.filter((status, index) => statuses.indexOf(status) === index);
}

function normalizeLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Wallet provision recovery limit must be an integer between 1 and 100");
  }
  return limit;
}

export function assertSha256Digest(fieldName: string, value: string): void {
  if (!/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${fieldName} must be a SHA-256 hex digest`);
  }
}

export function assertSafeOptionalMetadata(fieldName: string, value: string | null | undefined): void {
  if (value === undefined || value === null) {
    return;
  }
  const forbidden =
    /private.?key|mnemonic|wallet.?password|raw.?keystore|keystore.?path|authorization|bearer\s+|delegation.?token|provider.?secret|verification.?code|guardian.?proof|manager.?key|raw.?signed|journal.?key|provider.?payload|"crypto"\s*:|\b(?:0x)?[a-f0-9]{64}\b/iu;
  if (forbidden.test(value)) {
    throw new Error(`${fieldName} must contain sanitized public metadata only`);
  }
}

export function assertOpaqueProviderReference(fieldName: string, value: string | null | undefined): void {
  assertSafeOptionalMetadata(fieldName, value);
  if (value === undefined || value === null) {
    return;
  }
  if (
    value.length > 256 ||
    looksLikeCredentialToken(value) ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/u.test(value)
  ) {
    throw new Error(`${fieldName} must be a bounded opaque reference token`);
  }
}

export function assertMaskedIdentifier(fieldName: string, value: string | null | undefined): void {
  assertSafeOptionalMetadata(fieldName, value);
  if (value === undefined || value === null) {
    return;
  }
  if (value.length > 256) {
    throw new Error(`${fieldName} must be at most 256 characters`);
  }

  const containsEmailSeparator = value.includes("@");
  if (containsEmailSeparator) {
    const emailParts = value.split("@");
    const localPart = emailParts[0] ?? "";
    const domainPart = emailParts[1] ?? "";
    const semanticallyMaskedLocalPart = /^(?:\*{2,}|[^*@\s]{1,2}\*{2,}[^*@\s]{0,2})$/u.test(localPart);
    if (emailParts.length !== 2 || domainPart.length === 0 || !semanticallyMaskedLocalPart) {
      throw new Error(`${fieldName} must mask personal identifiers`);
    }
  }

  const digitCount = value.replace(/\D/gu, "").length;
  if (!containsEmailSeparator && digitCount >= 6) {
    const mask = /\*{2,}/u.exec(value);
    const firstDigitIndex = value.search(/\d/u);
    const lastDigitIndex = Math.max(...Array.from(value.matchAll(/\d/gu), (match) => match.index));
    const maskSeparatesVisibleDigits =
      mask !== null &&
      firstDigitIndex >= 0 &&
      firstDigitIndex < mask.index &&
      lastDigitIndex >= mask.index + mask[0].length;
    if (digitCount > 7 || !maskSeparatesVisibleDigits) {
      throw new Error(`${fieldName} must mask personal identifiers`);
    }
  }
}

function looksLikeCredentialToken(value: string): boolean {
  if (looksLikeCompactJwt(value)) {
    return true;
  }
  return (
    /(?:^|[._-])(?:(?:api|provider|access|auth)[_-]?)?(?:key|token|secret)(?:[._-]|$)/iu.test(value) ||
    /^(?:(?:bearer|npm)[_-]|(?:sk|pk|rk)[_-]|gh[pousr]_|github_pat_|xox[baprs]-|SG\.|pypi-|AKIA[0-9A-Z]{12,}|AIza[0-9A-Za-z_-]{16,})/u.test(
      value
    )
  );
}

function looksLikeCompactJwt(value: string): boolean {
  const segments = value.split(".");
  if (segments.length !== 3 || segments.some((segment) => !/^[A-Za-z0-9_-]+$/u.test(segment))) {
    return false;
  }
  return segments.slice(0, 2).every((segment) => isBase64UrlJsonObject(segment));
}

function isBase64UrlJsonObject(segment: string): boolean {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

export function assertPublicErrorCode(fieldName: string, value: string | null | undefined): void {
  if (value === undefined || value === null) {
    return;
  }
  assertSafeOptionalMetadata(fieldName, value);
  if (!/^[A-Z][A-Z0-9_]{0,127}$/u.test(value)) {
    throw new Error(`${fieldName} must be a sanitized public error-code token`);
  }
}

export function normalizeRequiredText(fieldName: string, value: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new Error(`${fieldName} must not be empty`);
  }
  return normalized;
}

export function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Number.isNaN(Date.parse(value))) {
    throw new Error("Timestamp value must be an ISO-compatible date string");
  }
  return new Date(value).toISOString();
}
