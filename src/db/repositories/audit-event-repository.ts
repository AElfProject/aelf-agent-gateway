import { and, desc, eq } from "drizzle-orm";
import type { SqliteDatabase } from "../client.js";
import { auditEvents, type AuditEventRow, type ChainId, type NewAuditEventRow, type RiskLevel } from "../schema.js";

export type AuditEvent = AuditEventRow;

export interface CreateAuditEventInput {
  id: string;
  traceId: string;
  nyxUserId?: string | null;
  agentId?: string | null;
  operationId: string;
  requestHash?: string | null;
  responseHash?: string | null;
  walletId?: string | null;
  chainId?: ChainId | null;
  approvalId?: string | null;
  txId?: string | null;
  riskLevel?: RiskLevel | null;
  status: string;
  errorCode?: string | null;
  createdAt?: Date | string;
}

export interface AuditEventAdminListOptions {
  limit?: number;
  offset?: number;
  status?: "SUCCESS" | "FAILURE";
  operationId?: string;
  walletId?: string;
}

export type AuditEventAdminRecord = Pick<
  AuditEvent,
  | "id"
  | "traceId"
  | "nyxUserId"
  | "agentId"
  | "operationId"
  | "requestHash"
  | "responseHash"
  | "walletId"
  | "chainId"
  | "approvalId"
  | "txId"
  | "riskLevel"
  | "status"
  | "errorCode"
  | "createdAt"
>;

export interface AuditEventRepository {
  create(input: CreateAuditEventInput): Promise<AuditEvent>;
  listForAdmin(options?: AuditEventAdminListOptions): Promise<AuditEventAdminRecord[]>;
}

export function createAuditEventRepository(db: SqliteDatabase): AuditEventRepository {
  return {
    async create(input) {
      const row = toAuditEventRow(input);
      await db.orm.insert(auditEvents).values(row).run();

      const created = await db.orm.select().from(auditEvents).where(eq(auditEvents.id, input.id)).get();
      if (created === undefined) {
        throw new Error("Audit event insert did not return a persisted row");
      }

      return created;
    },

    async listForAdmin(options = {}) {
      const limit = normalizeLimit(options.limit);
      const offset = normalizeOffset(options.offset);
      const conditions = buildAuditEventFilters(options);

      const query = db.orm
        .select({
          id: auditEvents.id,
          traceId: auditEvents.traceId,
          nyxUserId: auditEvents.nyxUserId,
          agentId: auditEvents.agentId,
          operationId: auditEvents.operationId,
          requestHash: auditEvents.requestHash,
          responseHash: auditEvents.responseHash,
          walletId: auditEvents.walletId,
          chainId: auditEvents.chainId,
          approvalId: auditEvents.approvalId,
          txId: auditEvents.txId,
          riskLevel: auditEvents.riskLevel,
          status: auditEvents.status,
          errorCode: auditEvents.errorCode,
          createdAt: auditEvents.createdAt
        })
        .from(auditEvents);

      const filtered = conditions === undefined ? query : query.where(conditions);

      return await filtered.orderBy(desc(auditEvents.createdAt), desc(auditEvents.id)).limit(limit).offset(offset).all();
    }
  };
}

function buildAuditEventFilters(options: AuditEventAdminListOptions) {
  const conditions = [];

  if (options.status !== undefined) {
    conditions.push(eq(auditEvents.status, options.status));
  }
  if (options.operationId !== undefined) {
    conditions.push(eq(auditEvents.operationId, options.operationId));
  }
  if (options.walletId !== undefined) {
    conditions.push(eq(auditEvents.walletId, options.walletId));
  }

  if (conditions.length === 0) {
    return undefined;
  }

  return conditions.length === 1 ? conditions[0] : and(...conditions);
}

function toAuditEventRow(input: CreateAuditEventInput): NewAuditEventRow {
  if (input.status.trim().length === 0) {
    throw new Error("Audit event status must not be empty");
  }
  if (input.requestHash !== undefined && input.requestHash !== null) {
    assertSha256Hash("request_hash", input.requestHash);
  }
  if (input.responseHash !== undefined && input.responseHash !== null) {
    assertSha256Hash("response_hash", input.responseHash);
  }

  return {
    id: input.id,
    traceId: input.traceId,
    nyxUserId: input.nyxUserId ?? null,
    agentId: input.agentId ?? null,
    operationId: input.operationId,
    requestHash: input.requestHash ?? null,
    responseHash: input.responseHash ?? null,
    walletId: input.walletId ?? null,
    chainId: input.chainId ?? null,
    approvalId: input.approvalId ?? null,
    txId: input.txId ?? null,
    riskLevel: input.riskLevel ?? null,
    status: input.status,
    errorCode: input.errorCode ?? null,
    createdAt: toIsoString(input.createdAt ?? new Date())
  };
}

function assertSha256Hash(fieldName: string, value: string): void {
  if (!/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${fieldName} must be a SHA-256 hex digest, not raw payload material`);
  }
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) {
    return 100;
  }

  if (!Number.isInteger(value) || value < 1 || value > 500) {
    throw new Error("Audit admin list limit must be an integer between 1 and 500");
  }

  return value;
}

function normalizeOffset(value: number | undefined): number {
  if (value === undefined) {
    return 0;
  }

  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Audit admin list offset must be a non-negative integer");
  }

  return value;
}

function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Number.isNaN(Date.parse(value))) {
    throw new Error("Timestamp value must be an ISO-compatible date string");
  }

  return new Date(value).toISOString();
}
