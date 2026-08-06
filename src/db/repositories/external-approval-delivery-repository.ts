import type { SqliteDatabase } from "../client.js";
import {
  assertExternalApprovalCreateInput,
  assertExternalApprovalDelivery,
  assertExternalApprovalTransition,
  type ApplyExternalApprovalDecisionInput,
  type ClaimExternalApprovalDeliveryInput,
  type CreateExternalApprovalDeliveryInput,
  type ExternalApprovalDelivery,
  type ExternalApprovalLeaseInput,
  type MarkExternalApprovalDecisionRetryInput,
  type MarkExternalApprovalDeliveredInput,
  type MarkExternalApprovalRetryInput
} from "../../domain/external-approval.js";

export type ExternalApprovalDeliveryRepositoryResult =
  | { outcome: "CLAIMED"; delivery: ExternalApprovalDelivery }
  | { outcome: "CONTENDED"; delivery?: ExternalApprovalDelivery }
  | { outcome: "NOT_FOUND"; delivery?: ExternalApprovalDelivery };

export interface ExternalApprovalDeliveryReadinessSnapshot {
  /** All QUEUED and CLAIMED rows, independent of lease age. */
  queued: number;
  /** All RETRY_WAIT rows, including retries scheduled for the future. */
  retry: number;
  /** All quarantined AMBIGUOUS rows. */
  ambiguous: number;
}

export interface ExternalApprovalDeliveryRepository {
  create(input: CreateExternalApprovalDeliveryInput): Promise<ExternalApprovalDelivery>;
  createOrResolve(input: CreateExternalApprovalDeliveryInput): Promise<ExternalApprovalDelivery>;
  getByOwner(ownerNyxUserId: string, deliveryId: string): Promise<ExternalApprovalDelivery | undefined>;
  getByApproval(ownerNyxUserId: string, approvalId: string): Promise<ExternalApprovalDelivery | undefined>;
  existsForApproval(approvalId: string): Promise<boolean>;
  getReadinessSnapshot(): Promise<ExternalApprovalDeliveryReadinessSnapshot>;
  listWork(input: { now?: string; limit: number }): Promise<ExternalApprovalDelivery[]>;
  claim(input: ClaimExternalApprovalDeliveryInput): Promise<ExternalApprovalDeliveryRepositoryResult>;
  listDecisionWork(input: { now?: string; limit: number }): Promise<ExternalApprovalDelivery[]>;
  claimDecision(input: ClaimExternalApprovalDeliveryInput): Promise<ExternalApprovalDeliveryRepositoryResult>;
  claimDecisionForSend(input: ClaimExternalApprovalDeliveryInput): Promise<ExternalApprovalDeliveryRepositoryResult>;
  markDelivered(input: MarkExternalApprovalDeliveredInput): Promise<ExternalApprovalDelivery>;
  markRetry(input: MarkExternalApprovalRetryInput): Promise<ExternalApprovalDelivery>;
  markDecisionRetry(input: MarkExternalApprovalDecisionRetryInput): Promise<ExternalApprovalDelivery>;
  markAmbiguous(input: ExternalApprovalLeaseInput & { errorCode: string; httpStatus?: number | null }): Promise<ExternalApprovalDelivery>;
  markFailed(input: ExternalApprovalLeaseInput & { errorCode: string; httpStatus?: number | null }): Promise<ExternalApprovalDelivery>;
  applyDecision(input: ApplyExternalApprovalDecisionInput): Promise<ExternalApprovalDelivery>;
}

const returningColumnsSql = `
  id, approval_id AS approvalId, tx_intent_id AS txIntentId, owner_nyx_user_id AS ownerNyxUserId,
  provider, subject_type AS subjectType, subject_id AS subjectId, authorization_hash AS authorizationHash,
  operation, payload_hash AS payloadHash, projection_version AS projectionVersion,
  projection_json AS projectionJson, projection_hash AS projectionHash, tool_name AS toolName,
  tool_call_id AS toolCallId, status, nyx_request_id AS nyxRequestId,
  external_expires_at AS externalExpiresAt, external_decision AS externalDecision,
  external_decision_channel AS externalDecisionChannel, external_decided_at AS externalDecidedAt,
  lease_owner AS leaseOwner, lease_expires_at AS leaseExpiresAt, lease_version AS leaseVersion,
  attempt_count AS attemptCount,
  next_attempt_at AS nextAttemptAt, last_error_code AS lastErrorCode, last_http_status AS lastHttpStatus,
  last_checked_at AS lastCheckedAt, local_expires_at AS localExpiresAt, created_at AS createdAt, updated_at AS updatedAt`;
const selectSql = `SELECT ${returningColumnsSql} FROM external_approval_deliveries`;

export function createExternalApprovalDeliveryRepository(db: SqliteDatabase): ExternalApprovalDeliveryRepository {
  const getById = async (ownerNyxUserId: string, deliveryId: string) =>
    await db.get<ExternalApprovalDelivery>(`${selectSql} WHERE owner_nyx_user_id = ? AND id = ?`, [ownerNyxUserId, deliveryId]);

  return {
    async create(input) {
      assertExternalApprovalCreateInput(input);
      const row = normalizeCreate(input);
      assertExternalApprovalDelivery(row);
      await assertPersistedApprovalBinding(row);
      await db.run(`INSERT INTO external_approval_deliveries (
        id, approval_id, tx_intent_id, owner_nyx_user_id, provider, subject_type, subject_id, authorization_hash,
        operation, payload_hash, projection_version, projection_json, projection_hash, tool_name, tool_call_id,
        status, nyx_request_id, external_expires_at, external_decision, external_decision_channel, external_decided_at,
        lease_owner, lease_expires_at, lease_version, attempt_count, next_attempt_at, last_error_code, last_http_status, last_checked_at,
        local_expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, toValues(row));
      const created = await getById(row.ownerNyxUserId, row.id);
      if (!created) throw new Error("External approval delivery insert did not return a persisted row");
      return created;
    },

    async createOrResolve(input) {
      try {
        return await this.create(input);
      } catch (error) {
        if (!isConstraint(error)) throw error;
        const existing = await getById(input.ownerNyxUserId, input.id);
        if (!existing || !sameImmutableIdentity(existing, input)) throw new Error("External approval delivery identity conflict");
        return existing;
      }
    },

    async getByOwner(ownerNyxUserId, deliveryId) {
      return await getById(ownerNyxUserId, deliveryId);
    },

    async getByApproval(ownerNyxUserId, approvalId) {
      return await db.get<ExternalApprovalDelivery>(`${selectSql} WHERE owner_nyx_user_id = ? AND approval_id = ?`, [ownerNyxUserId, approvalId]);
    },

    async existsForApproval(approvalId) {
      const row = await db.get<{ present: number }>(
        "SELECT 1 AS present FROM external_approval_deliveries WHERE approval_id = ? LIMIT 1",
        [approvalId]
      );
      return row !== undefined;
    },

    async getReadinessSnapshot() {
      const row = await db.get<ExternalApprovalDeliveryReadinessSnapshot>(
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('QUEUED', 'CLAIMED') THEN 1 ELSE 0 END), 0) AS queued,
           COALESCE(SUM(CASE WHEN status = 'RETRY_WAIT' THEN 1 ELSE 0 END), 0) AS retry,
           COALESCE(SUM(CASE WHEN status = 'AMBIGUOUS' THEN 1 ELSE 0 END), 0) AS ambiguous
         FROM external_approval_deliveries`
      );
      return row ?? { queued: 0, retry: 0, ambiguous: 0 };
    },

    async listWork(input) {
      const now = toIso(input.now ?? new Date());
      const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
      return await db.all<ExternalApprovalDelivery[]>(`${selectSql}
        WHERE (status = 'QUEUED' OR (status = 'RETRY_WAIT' AND COALESCE(next_attempt_at, ?) <= ?) OR (status = 'CLAIMED' AND lease_expires_at <= ?))
        ORDER BY COALESCE(next_attempt_at, created_at) ASC, created_at ASC, id ASC LIMIT ?`, [now, now, now, limit]);
    },

    async claim(input) {
      const now = toIso(input.now ?? new Date());
      const leaseExpiresAt = toIso(input.leaseExpiresAt);
      assertClaimInput(input, now, leaseExpiresAt);
      const result = await db.run(`UPDATE external_approval_deliveries
        SET status = 'CLAIMED', lease_owner = ?, lease_expires_at = ?, lease_version = lease_version + 1, attempt_count = attempt_count + 1, updated_at = ?
        WHERE id = ? AND owner_nyx_user_id = ? AND (
          status = 'QUEUED' OR (status = 'RETRY_WAIT' AND COALESCE(next_attempt_at, ?) <= ?) OR (status = 'CLAIMED' AND lease_expires_at <= ?)
        )`, [input.leaseOwner, leaseExpiresAt, now, input.deliveryId, input.ownerNyxUserId, now, now, now]);
      const delivery = await getById(input.ownerNyxUserId, input.deliveryId);
      if (!delivery) return { outcome: "NOT_FOUND" };
      if ((result.changes ?? 0) === 0) return { outcome: "CONTENDED", delivery };
      return { outcome: "CLAIMED", delivery };
    },

    async listDecisionWork(input) {
      const now = toIso(input.now ?? new Date());
      const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)));
      return await db.all<ExternalApprovalDelivery[]>(`${selectSql}
        WHERE status = 'DELIVERED' AND external_decision = 'PENDING'
          AND COALESCE(next_attempt_at, ?) <= ?
          AND (lease_owner IS NULL OR lease_expires_at <= ?)
        ORDER BY COALESCE(next_attempt_at, updated_at) ASC, updated_at ASC, id ASC LIMIT ?`, [now, now, now, limit]);
    },

    async claimDecision(input) {
      const now = toIso(input.now ?? new Date());
      const leaseExpiresAt = toIso(input.leaseExpiresAt);
      assertClaimInput(input, now, leaseExpiresAt);
      const result = await db.run(`UPDATE external_approval_deliveries
        SET lease_owner = ?, lease_expires_at = ?, lease_version = lease_version + 1,
            attempt_count = attempt_count + 1, updated_at = ?
        WHERE id = ? AND owner_nyx_user_id = ? AND status = 'DELIVERED' AND external_decision = 'PENDING'
          AND COALESCE(next_attempt_at, ?) <= ?
          AND (lease_owner IS NULL OR lease_expires_at <= ?)`,
      [input.leaseOwner, leaseExpiresAt, now, input.deliveryId, input.ownerNyxUserId, now, now, now]);
      const delivery = await getById(input.ownerNyxUserId, input.deliveryId);
      if (!delivery) return { outcome: "NOT_FOUND" };
      if ((result.changes ?? 0) === 0) return { outcome: "CONTENDED", delivery };
      return { outcome: "CLAIMED", delivery };
    },

    async claimDecisionForSend(input) {
      const now = toIso(input.now ?? new Date());
      const leaseExpiresAt = toIso(input.leaseExpiresAt);
      assertClaimInput(input, now, leaseExpiresAt);
      const claimed = await db.get<ExternalApprovalDelivery>(`UPDATE external_approval_deliveries
        SET lease_owner = ?, lease_expires_at = ?, lease_version = lease_version + 1,
            attempt_count = attempt_count + 1, updated_at = ?
        WHERE id = ? AND owner_nyx_user_id = ? AND status = 'DELIVERED' AND external_decision = 'PENDING'
          AND (lease_owner IS NULL OR lease_expires_at <= ?)
        RETURNING ${returningColumnsSql}`,
      [input.leaseOwner, leaseExpiresAt, now, input.deliveryId, input.ownerNyxUserId, now]);
      if (claimed !== undefined) return { outcome: "CLAIMED", delivery: claimed };
      const current = await getById(input.ownerNyxUserId, input.deliveryId);
      return current === undefined
        ? { outcome: "NOT_FOUND" }
        : { outcome: "CONTENDED", delivery: current };
    },

    async markDelivered(input) {
      return await mutateLease(input, "DELIVERED", { nyx_request_id: input.nyxRequestId, external_expires_at: toIso(input.externalExpiresAt), external_decision: "PENDING", external_decision_channel: "unknown", next_attempt_at: null, last_error_code: null, last_http_status: null, lease_owner: null, lease_expires_at: null });
    },

    async markRetry(input) {
      return await mutateLease(input, "RETRY_WAIT", { next_attempt_at: toIso(input.nextAttemptAt), last_error_code: normalizeErrorCode(input.errorCode), last_http_status: boundedStatus(input.httpStatus), lease_owner: null, lease_expires_at: null });
    },

    async markDecisionRetry(input) {
      return await mutateDecisionLease(input, {
        next_attempt_at: toIso(input.nextAttemptAt),
        last_error_code: normalizeErrorCode(input.errorCode),
        last_http_status: boundedStatus(input.httpStatus),
        lease_owner: null,
        lease_expires_at: null
      });
    },

    async markAmbiguous(input) {
      return await mutateLease(input, "AMBIGUOUS", { last_error_code: normalizeErrorCode(input.errorCode), last_http_status: boundedStatus(input.httpStatus), lease_owner: null, lease_expires_at: null });
    },

    async markFailed(input) {
      return await mutateLease(input, "FAILED_TERMINAL", { last_error_code: normalizeErrorCode(input.errorCode), last_http_status: boundedStatus(input.httpStatus), lease_owner: null, lease_expires_at: null });
    },

    async applyDecision(input) {
      const current = await getById(input.ownerNyxUserId, input.deliveryId);
      if (!current || current.status !== "DELIVERED" || current.externalDecision !== "PENDING") throw new Error("External approval evidence is not pending");
      if (input.nyxRequestId !== current.nyxRequestId || input.subjectId !== current.subjectId || input.authorizationHash !== current.authorizationHash || input.toolName !== current.toolName || input.toolCallId !== current.toolCallId) throw new Error("External approval decision correlation mismatch");
      return await mutateDecisionLease(input, {
        external_decision: input.decision,
        external_decision_channel: input.channel ?? "unknown",
        external_decided_at: toIso(input.decidedAt),
        next_attempt_at: null,
        last_error_code: null,
        last_http_status: null,
        lease_owner: null,
        lease_expires_at: null
      });
    }
  };

  async function mutateLease(input: ExternalApprovalLeaseInput, target: ExternalApprovalDelivery["status"], values: Record<string, unknown>): Promise<ExternalApprovalDelivery> {
    const current = await getById(input.ownerNyxUserId, input.deliveryId);
    const now = toIso(input.checkedAt ?? new Date());
    if (!hasCurrentLease(current, input, now) || current.status !== "CLAIMED") throw new Error("External approval lease is not current");
    assertExternalApprovalTransition(current.status, target);
    const entries = Object.entries({ ...values, status: target, last_checked_at: values.last_checked_at ?? now, updated_at: now });
    const assignments = entries.map(([field]) => `${field} = ?`).join(", ");
    const result = await db.run(`UPDATE external_approval_deliveries SET ${assignments} WHERE id = ? AND owner_nyx_user_id = ? AND status = 'CLAIMED' AND lease_owner = ? AND lease_version = ? AND lease_expires_at > ?`, [...entries.map(([, value]) => value), input.deliveryId, input.ownerNyxUserId, input.leaseOwner, input.leaseVersion, now]);
    if ((result.changes ?? 0) !== 1) throw new Error("External approval lease transition lost");
    const updated = await getById(input.ownerNyxUserId, input.deliveryId);
    if (!updated) throw new Error("External approval delivery disappeared after transition");
    return updated;
  }

  async function mutateDecisionLease(input: ExternalApprovalLeaseInput, values: Record<string, unknown>): Promise<ExternalApprovalDelivery> {
    const now = toIso(input.checkedAt ?? new Date());
    const current = await getById(input.ownerNyxUserId, input.deliveryId);
    if (!hasCurrentLease(current, input, now) || current.status !== "DELIVERED" || current.externalDecision !== "PENDING") throw new Error("External approval decision lease is not current");
    const entries = Object.entries({ ...values, last_checked_at: values.last_checked_at ?? now, updated_at: now });
    const assignments = entries.map(([field]) => `${field} = ?`).join(", ");
    const result = await db.run(`UPDATE external_approval_deliveries SET ${assignments} WHERE id = ? AND owner_nyx_user_id = ? AND status = 'DELIVERED' AND external_decision = 'PENDING' AND lease_owner = ? AND lease_version = ? AND lease_expires_at > ?`, [...entries.map(([, value]) => value), input.deliveryId, input.ownerNyxUserId, input.leaseOwner, input.leaseVersion, now]);
    if ((result.changes ?? 0) !== 1) throw new Error("External approval decision lease transition lost");
    const updated = await getById(input.ownerNyxUserId, input.deliveryId);
    if (!updated) throw new Error("External approval delivery disappeared after decision transition");
    return updated;
  }

  async function assertPersistedApprovalBinding(row: ExternalApprovalDelivery): Promise<void> {
    const intent = await db.get<{
      ownerNyxUserId: string;
      payloadHash: string;
      operation: string;
      chainId: string;
      riskLevel: string;
      status: string;
      expiresAt: string;
    }>(`SELECT owner_nyx_user_id AS ownerNyxUserId, payload_hash AS payloadHash, operation,
              chain_id AS chainId, risk_level AS riskLevel, status, expires_at AS expiresAt
         FROM tx_intents WHERE id = ?`, [row.txIntentId]);
    const approval = await db.get<{
      ownerNyxUserId: string;
      txIntentId: string;
      provider: string;
      status: string;
      expiresAt: string;
    }>(`SELECT approver_nyx_user_id AS ownerNyxUserId, tx_intent_id AS txIntentId,
              provider, status, expires_at AS expiresAt
         FROM approval_events WHERE id = ?`, [row.approvalId]);
    const projection = JSON.parse(row.projectionJson) as { chainId?: unknown; riskLevel?: unknown };
    if (
      !intent ||
      !approval ||
      intent.ownerNyxUserId !== row.ownerNyxUserId ||
      approval.ownerNyxUserId !== row.ownerNyxUserId ||
      approval.txIntentId !== row.txIntentId ||
      approval.provider !== "NYXID" ||
      approval.status !== "PENDING" ||
      intent.status !== "PENDING_APPROVAL" ||
      intent.payloadHash !== row.payloadHash ||
      intent.operation !== row.operation ||
      intent.chainId !== projection.chainId ||
      intent.riskLevel !== projection.riskLevel ||
      row.localExpiresAt !== intent.expiresAt ||
      row.localExpiresAt !== approval.expiresAt
    ) {
      throw new Error("External approval persisted binding is inconsistent");
    }
  }
}

function normalizeCreate(input: CreateExternalApprovalDeliveryInput): ExternalApprovalDelivery {
  const now = toIso(input.updatedAt);
  return {
    ...input,
    status: "QUEUED",
    nyxRequestId: null,
    externalExpiresAt: null,
    externalDecision: "PENDING",
    externalDecisionChannel: "unknown",
    externalDecidedAt: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    leaseVersion: 0,
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: null,
    lastHttpStatus: null,
    lastCheckedAt: null,
    createdAt: toIso(input.createdAt),
    updatedAt: now
  };
}

function toValues(row: ExternalApprovalDelivery): unknown[] {
  return [row.id, row.approvalId, row.txIntentId, row.ownerNyxUserId, row.provider, row.subjectType, row.subjectId, row.authorizationHash, row.operation, row.payloadHash, row.projectionVersion, row.projectionJson, row.projectionHash, row.toolName, row.toolCallId, row.status, row.nyxRequestId, row.externalExpiresAt, row.externalDecision, row.externalDecisionChannel, row.externalDecidedAt, row.leaseOwner, row.leaseExpiresAt, row.leaseVersion, row.attemptCount, row.nextAttemptAt, row.lastErrorCode, row.lastHttpStatus, row.lastCheckedAt, row.localExpiresAt, row.createdAt, row.updatedAt];
}

function assertClaimInput(input: ClaimExternalApprovalDeliveryInput, now: string, leaseExpiresAt: string): void {
  if (!input.leaseOwner || !input.ownerNyxUserId || new Date(leaseExpiresAt).getTime() <= new Date(now).getTime()) throw new Error("External approval lease is invalid");
}

function hasCurrentLease(
  current: ExternalApprovalDelivery | undefined,
  input: ExternalApprovalLeaseInput,
  now: string
): current is ExternalApprovalDelivery {
  return current !== undefined && current.leaseOwner === input.leaseOwner && current.leaseVersion === input.leaseVersion && current.leaseExpiresAt !== null && new Date(current.leaseExpiresAt).getTime() > new Date(now).getTime();
}

function sameImmutableIdentity(existing: ExternalApprovalDelivery, input: CreateExternalApprovalDeliveryInput): boolean {
  const immutableFields = [
    "id",
    "approvalId",
    "txIntentId",
    "ownerNyxUserId",
    "provider",
    "subjectType",
    "subjectId",
    "authorizationHash",
    "operation",
    "payloadHash",
    "projectionVersion",
    "projectionJson",
    "projectionHash",
    "toolName",
    "toolCallId",
    "localExpiresAt"
  ] as const satisfies readonly (keyof CreateExternalApprovalDeliveryInput)[];
  return immutableFields.every((field) => existing[field] === input[field]);
}

function toIso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("External approval timestamp is invalid");
  return date.toISOString();
}

function normalizeErrorCode(value: string): string {
  if (!/^[A-Z0-9_.:-]{1,96}$/u.test(value)) throw new Error("External approval error code is invalid");
  return value;
}

function boundedStatus(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value < 100 || value > 599) throw new Error("External approval HTTP status is invalid");
  return value;
}

function isConstraint(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && String((error as { code?: unknown }).code).startsWith("SQLITE_CONSTRAINT");
}
