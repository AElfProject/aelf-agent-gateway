import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { SqliteDatabase } from "../client.js";
import {
  caAuthSessions,
  type CaAuthPurpose,
  type CaAuthSessionRow,
  type CaAuthSessionStatus,
  type ChainId,
  type NewCaAuthSessionRow
} from "../schema.js";
import {
  assertMaskedIdentifier,
  assertOpaqueProviderReference,
  assertPublicErrorCode,
  assertSha256Digest,
  normalizeRequiredText,
  toIsoString
} from "./wallet-provision-repository.js";

export type CaAuthSession = CaAuthSessionRow;
export type RecoverableCaAuthSessionStatus = Extract<
  CaAuthSessionStatus,
  "CHALLENGE_REQUIRED" | "PROOF_PENDING" | "READY"
>;

export interface CreateCaAuthSessionInput {
  id: string;
  ownerNyxUserId: string;
  purpose: CaAuthPurpose;
  targetId: string;
  walletId?: string | null;
  chainId: ChainId;
  payloadHash: string;
  idempotencyKey: string;
  providerSessionRef: string;
  status?: "CHALLENGE_REQUIRED";
  requiredProofs: number;
  acceptedProofs?: number;
  maskedGuardiansJson: string;
  expiresAt: Date | string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface TransitionCaAuthSessionInput {
  expectedStatuses: readonly CaAuthSessionStatus[];
  status: CaAuthSessionStatus;
  requiredProofs?: number;
  acceptedProofs?: number;
  maskedGuardiansJson?: string;
  consumedAt?: Date | string | null;
  errorCode?: string | null;
  updatedAt?: Date | string;
}

export interface ListRecoverableCaAuthSessionsInput {
  statuses: readonly RecoverableCaAuthSessionStatus[];
  limit: number;
}

export type CaAuthSessionTransitionResult =
  | { outcome: "UPDATED"; session: CaAuthSession }
  | { outcome: "STATE_MISMATCH"; session: CaAuthSession }
  | { outcome: "NOT_FOUND" };

export interface CaAuthSessionRepository {
  create(input: CreateCaAuthSessionInput): Promise<CaAuthSession>;
  getByOwner(ownerNyxUserId: string, sessionId: string): Promise<CaAuthSession | undefined>;
  findByIdempotencyKey(ownerNyxUserId: string, idempotencyKey: string): Promise<CaAuthSession | undefined>;
  findByTarget(
    ownerNyxUserId: string,
    purpose: CaAuthPurpose,
    targetId: string
  ): Promise<CaAuthSession | undefined>;
  transition(
    ownerNyxUserId: string,
    sessionId: string,
    input: TransitionCaAuthSessionInput
  ): Promise<CaAuthSessionTransitionResult>;
  listRecoverable(input: ListRecoverableCaAuthSessionsInput): Promise<CaAuthSession[]>;
}

const allowedTransitions: Readonly<Record<CaAuthSessionStatus, readonly CaAuthSessionStatus[]>> = {
  CHALLENGE_REQUIRED: ["PROOF_PENDING", "EXPIRED", "FAILED"],
  PROOF_PENDING: ["PROOF_PENDING", "READY", "EXPIRED", "FAILED"],
  READY: ["CONSUMED", "EXPIRED", "FAILED"],
  CONSUMED: [],
  EXPIRED: [],
  FAILED: []
};

export function createCaAuthSessionRepository(db: SqliteDatabase): CaAuthSessionRepository {
  return {
    async create(input) {
      await assertSqliteCaAuthTarget(db, input);
      const row = toCaAuthSessionRow(input);
      await db.orm.insert(caAuthSessions).values(row).run();
      const created = await this.getByOwner(input.ownerNyxUserId, input.id);
      if (created === undefined) {
        throw new Error("CA auth session insert did not return a persisted row");
      }
      return created;
    },

    async getByOwner(ownerNyxUserId, sessionId) {
      return await db.orm
        .select()
        .from(caAuthSessions)
        .where(
          and(
            eq(caAuthSessions.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(caAuthSessions.id, normalizeRequiredText("sessionId", sessionId))
          )
        )
        .get();
    },

    async findByIdempotencyKey(ownerNyxUserId, idempotencyKey) {
      return await db.orm
        .select()
        .from(caAuthSessions)
        .where(
          and(
            eq(caAuthSessions.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(caAuthSessions.idempotencyKey, normalizeRequiredText("idempotencyKey", idempotencyKey))
          )
        )
        .get();
    },

    async findByTarget(ownerNyxUserId, purpose, targetId) {
      return await db.orm
        .select()
        .from(caAuthSessions)
        .where(
          and(
            eq(caAuthSessions.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(caAuthSessions.purpose, purpose),
            eq(caAuthSessions.targetId, normalizeRequiredText("targetId", targetId))
          )
        )
        .orderBy(desc(caAuthSessions.updatedAt), desc(caAuthSessions.createdAt))
        .get();
    },

    async transition(ownerNyxUserId, sessionId, input) {
      const owner = normalizeRequiredText("ownerNyxUserId", ownerNyxUserId);
      const id = normalizeRequiredText("sessionId", sessionId);
      const expectedStatuses = normalizeExpectedStatuses(input.expectedStatuses);
      assertCaAuthSessionTransition(expectedStatuses, input);
      const before = await this.getByOwner(owner, id);
      assertReadyCaAuthProofCompletion(before, input);
      const { assignments, values } = buildSqliteTransitionAssignments(input);
      values.push(owner, id, ...expectedStatuses);
      const placeholders = expectedStatuses.map(() => "?").join(", ");
      const result = await db.run(
        `UPDATE ca_auth_sessions
            SET ${assignments.join(", ")}
          WHERE owner_nyx_user_id = ? AND id = ? AND status IN (${placeholders})`,
        values
      );
      const current = await this.getByOwner(owner, id);
      if (current === undefined) {
        return { outcome: "NOT_FOUND" };
      }
      if ((result.changes ?? 0) === 0) {
        return { outcome: "STATE_MISMATCH", session: current };
      }
      return { outcome: "UPDATED", session: current };
    },

    async listRecoverable(input) {
      const statuses = input.statuses.filter((status, index) => input.statuses.indexOf(status) === index);
      const limit = normalizeLimit(input.limit);
      if (statuses.length === 0) {
        return [];
      }
      return await db.orm
        .select()
        .from(caAuthSessions)
        .where(inArray(caAuthSessions.status, statuses))
        .orderBy(asc(caAuthSessions.updatedAt), asc(caAuthSessions.createdAt), asc(caAuthSessions.id))
        .limit(limit)
        .all();
    }
  };
}

export function toCaAuthSessionRow(input: CreateCaAuthSessionInput): NewCaAuthSessionRow {
  const createdAt = toIsoString(input.createdAt ?? new Date());
  const acceptedProofs = input.acceptedProofs ?? 0;
  assertProofCounts(input.requiredProofs, acceptedProofs);
  assertSha256Digest("payloadHash", input.payloadHash);
  assertOpaqueProviderReference("providerSessionRef", input.providerSessionRef);
  assertMaskedGuardiansJson(input.maskedGuardiansJson);

  return {
    id: normalizeRequiredText("id", input.id),
    ownerNyxUserId: normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId),
    purpose: input.purpose,
    targetId: normalizeRequiredText("targetId", input.targetId),
    walletId: input.walletId ?? null,
    chainId: input.chainId,
    payloadHash: input.payloadHash.toLowerCase(),
    idempotencyKey: normalizeRequiredText("idempotencyKey", input.idempotencyKey),
    providerSessionRef: normalizeRequiredText("providerSessionRef", input.providerSessionRef),
    status: input.status ?? "CHALLENGE_REQUIRED",
    requiredProofs: input.requiredProofs,
    acceptedProofs,
    maskedGuardiansJson: input.maskedGuardiansJson,
    expiresAt: toIsoString(input.expiresAt),
    consumedAt: null,
    errorCode: null,
    createdAt,
    updatedAt: toIsoString(input.updatedAt ?? createdAt)
  };
}

export function assertCaAuthSessionTransition(
  expectedStatuses: readonly CaAuthSessionStatus[],
  input: TransitionCaAuthSessionInput
): void {
  for (const expectedStatus of expectedStatuses) {
    if (!allowedTransitions[expectedStatus].includes(input.status)) {
      throw new Error(`Invalid CA auth session transition: ${expectedStatus} -> ${input.status}`);
    }
  }
  if (input.requiredProofs !== undefined || input.acceptedProofs !== undefined) {
    if (input.requiredProofs === undefined || input.acceptedProofs === undefined) {
      throw new Error("CA auth proof counts must be updated together");
    }
    assertProofCounts(input.requiredProofs, input.acceptedProofs);
    if (input.status === "READY" && input.acceptedProofs !== input.requiredProofs) {
      throw new Error("READY CA auth session must have all required proofs accepted");
    }
  }
  if (input.status === "CONSUMED" && (input.consumedAt === undefined || input.consumedAt === null)) {
    throw new Error("CONSUMED CA auth session requires consumedAt");
  }
  if (input.status !== "CONSUMED" && input.consumedAt !== undefined && input.consumedAt !== null) {
    throw new Error("consumedAt may only be set when a CA auth session becomes CONSUMED");
  }
  if (input.maskedGuardiansJson !== undefined) {
    assertMaskedGuardiansJson(input.maskedGuardiansJson);
  }
  assertPublicErrorCode("errorCode", input.errorCode);
}

export function assertReadyCaAuthProofCompletion(
  current: CaAuthSession | undefined,
  input: TransitionCaAuthSessionInput
): void {
  if (input.status !== "READY" || current === undefined) {
    return;
  }
  const requiredProofs = input.requiredProofs ?? current.requiredProofs;
  const acceptedProofs = input.acceptedProofs ?? current.acceptedProofs;
  if (acceptedProofs !== requiredProofs) {
    throw new Error("READY CA auth session must have all required proofs accepted");
  }
}

export function assertMaskedGuardiansJson(value: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("maskedGuardiansJson must contain valid JSON");
  }
  if (!Array.isArray(parsed) || parsed.length > 32) {
    throw new Error("maskedGuardiansJson must be an array with at most 32 guardians");
  }
  for (const guardian of parsed) {
    assertExactRecord(guardian, ["guardianRef", "type", "display", "verifierOptions"], "guardian");
    const guardianRef = readBoundedString(guardian, "guardianRef", 256);
    assertOpaqueProviderReference("guardianRef", guardianRef);
    const display = readBoundedString(guardian, "display", 256);
    assertMaskedIdentifier("Guardian display", display);
    if (!/\*{2,}/u.test(display)) {
      throw new Error("Guardian display must contain a mask");
    }
    readBoundedString(guardian, "type", 64);
    const options = guardian.verifierOptions;
    if (!Array.isArray(options) || options.length > 32) {
      throw new Error("Guardian verifierOptions must be an array with at most 32 entries");
    }
    for (const option of options) {
      assertExactRecord(option, ["verifierId", "name"], "verifier option");
      assertOpaqueProviderReference("verifierId", readBoundedString(option, "verifierId", 256));
      readBoundedString(option, "name", 128);
    }
  }
  const serialized = JSON.stringify(parsed);
  if (
    /verification.?code|verification.?document|guardian.?proof|manager.?key|private.?key|mnemonic|keystore|password|authorization|bearer\s+|provider.?payload/iu.test(
      serialized
    )
  ) {
    throw new Error("maskedGuardiansJson contains prohibited secret material");
  }
}

async function assertSqliteCaAuthTarget(db: SqliteDatabase, input: CreateCaAuthSessionInput): Promise<void> {
  if (input.purpose === "WALLET_CREATE") {
    const provision = await db.get<{ walletType: string; payloadHash: string }>(
      `SELECT wallet_type AS walletType, payload_hash AS payloadHash
         FROM wallet_provisions
        WHERE owner_nyx_user_id = ? AND id = ?`,
      [input.ownerNyxUserId, input.targetId]
    );
    if (provision === undefined || provision.walletType !== "CA") {
      throw new Error("CA wallet provision target was not found for owner");
    }
    if (provision.payloadHash !== input.payloadHash) {
      throw new Error("CA auth session payloadHash must match its wallet provision target");
    }
    if (input.walletId !== undefined && input.walletId !== null) {
      throw new Error("WALLET_CREATE CA auth session must not reference an active wallet profile");
    }
    return;
  }

  const intent = await db.get<{ walletId: string; walletType: string; chainId: string; payloadHash: string }>(
    `SELECT i.wallet_id AS walletId, w.wallet_type AS walletType, i.chain_id AS chainId, i.payload_hash AS payloadHash
       FROM tx_intents i
       JOIN wallet_profiles w ON w.id = i.wallet_id AND w.owner_nyx_user_id = i.owner_nyx_user_id
      WHERE i.owner_nyx_user_id = ? AND i.id = ?`,
    [input.ownerNyxUserId, input.targetId]
  );
  if (intent === undefined || intent.walletType !== "CA") {
    throw new Error("CA wallet intent target was not found for owner");
  }
  if (
    input.walletId !== intent.walletId ||
    input.chainId !== intent.chainId ||
    input.payloadHash !== intent.payloadHash
  ) {
    throw new Error("CA auth session must match its intent wallet, chain, and payloadHash");
  }
}

function buildSqliteTransitionAssignments(input: TransitionCaAuthSessionInput): {
  assignments: string[];
  values: unknown[];
} {
  const assignments = ["status = ?", "updated_at = ?"];
  const values: unknown[] = [input.status, toIsoString(input.updatedAt ?? new Date())];
  append("required_proofs", input, "requiredProofs", assignments, values);
  append("accepted_proofs", input, "acceptedProofs", assignments, values);
  append("masked_guardians_json", input, "maskedGuardiansJson", assignments, values);
  if ("consumedAt" in input) {
    assignments.push("consumed_at = ?");
    values.push(input.consumedAt === null || input.consumedAt === undefined ? null : toIsoString(input.consumedAt));
  }
  append("error_code", input, "errorCode", assignments, values);
  return { assignments, values };
}

function append<Input extends object, Key extends keyof Input>(
  column: string,
  input: Input,
  key: Key,
  assignments: string[],
  values: unknown[]
): void {
  if (key in input) {
    assignments.push(`${column} = ?`);
    values.push(input[key] ?? null);
  }
}

function normalizeExpectedStatuses(statuses: readonly CaAuthSessionStatus[]): CaAuthSessionStatus[] {
  const normalized = statuses.filter((status, index) => statuses.indexOf(status) === index);
  if (normalized.length === 0) {
    throw new Error("CA auth session transition requires at least one expected status");
  }
  return normalized;
}

function normalizeLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("CA auth recovery limit must be an integer between 1 and 100");
  }
  return limit;
}

function assertProofCounts(requiredProofs: number, acceptedProofs: number): void {
  if (
    !Number.isInteger(requiredProofs) ||
    !Number.isInteger(acceptedProofs) ||
    requiredProofs < 0 ||
    acceptedProofs < 0 ||
    acceptedProofs > requiredProofs ||
    requiredProofs > 100
  ) {
    throw new Error("CA auth proof counts must be integers with 0 <= accepted <= required <= 100");
  }
}

function assertExactRecord(
  value: unknown,
  allowedFields: readonly string[],
  context: string
): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Masked ${context} must be an object`);
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set(allowedFields);
  const forbiddenFields = Object.keys(record).filter((field) => !allowed.has(field));
  if (forbiddenFields.length > 0) {
    throw new Error(`Masked ${context} contains prohibited fields: ${forbiddenFields.join(", ")}`);
  }
}

function readBoundedString(record: Record<string, unknown>, key: string, maximumLength: number): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maximumLength) {
    throw new Error(`${key} must be a non-empty string of at most ${maximumLength} characters`);
  }
  return value;
}
