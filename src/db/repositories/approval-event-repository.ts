import { and, eq } from "drizzle-orm";
import type { SqliteDatabase } from "../client.js";
import {
  approvalEvents,
  type ApprovalChannel,
  type ApprovalEventRow,
  type ApprovalStatus,
  type NewApprovalEventRow
} from "../schema.js";

export type ApprovalEvent = ApprovalEventRow;
export type ApprovalTerminalStatus = Exclude<ApprovalStatus, "PENDING">;

export interface ApprovalReadinessSnapshot {
  pendingCount: number;
  expiredCount: number;
  terminalCount: number;
}

export interface CreateApprovalEventInput {
  id: string;
  txIntentId: string;
  approverNyxUserId: string;
  channel: ApprovalChannel;
  provider?: "LOCAL" | "NYXID";
  status?: "PENDING";
  expiresAt: Date | string;
  createdAt?: Date | string;
}

export function resolveApprovalProvider(
  input: Pick<CreateApprovalEventInput, "provider" | "channel">
): "LOCAL" | "NYXID" {
  return input.provider ?? (input.channel === "NYXID" ? "NYXID" : "LOCAL");
}

export type ApprovalTransitionResult =
  | { outcome: "UPDATED"; approval: ApprovalEvent }
  | { outcome: "STATE_MISMATCH"; approval: ApprovalEvent }
  | { outcome: "NOT_FOUND" };

export interface ApprovalEventRepository {
  create(input: CreateApprovalEventInput): Promise<ApprovalEvent>;
  getById(id: string): Promise<ApprovalEvent | undefined>;
  getByTxIntentId(txIntentId: string): Promise<ApprovalEvent | undefined>;
  transitionStatus(id: string, status: ApprovalTerminalStatus, decidedAt?: Date | string): Promise<ApprovalEvent | undefined>;
  transitionStatusIfPending(
    id: string,
    status: ApprovalTerminalStatus,
    decidedAt?: Date | string
  ): Promise<ApprovalTransitionResult>;
  getReadinessSnapshot(now?: Date | string): Promise<ApprovalReadinessSnapshot>;
}

export function createApprovalEventRepository(db: SqliteDatabase): ApprovalEventRepository {
  return {
    async create(input) {
      const row = toApprovalEventRow(input);
      await db.orm.insert(approvalEvents).values(row).run();

      const created = await this.getById(input.id);
      if (created === undefined) {
        throw new Error("Approval event insert did not return a persisted row");
      }

      return created;
    },

    async getById(id) {
      return await db.orm.select().from(approvalEvents).where(eq(approvalEvents.id, id)).get();
    },

    async getByTxIntentId(txIntentId) {
      return await db.orm.select().from(approvalEvents).where(eq(approvalEvents.txIntentId, txIntentId)).get();
    },

    async transitionStatus(id, status, decidedAt = new Date()) {
      return await db.orm.transaction(async (tx) => {
        const existing = await tx.select().from(approvalEvents).where(eq(approvalEvents.id, id)).get();
        if (existing === undefined) {
          return undefined;
        }

        if (existing.status !== "PENDING") {
          throw new Error("Approval event is immutable after terminal status");
        }

        const decidedAtIso = toIsoString(decidedAt);
        await tx
          .update(approvalEvents)
          .set({
            status,
            approvedAt: status === "APPROVED" ? decidedAtIso : null,
            deniedAt: status === "DENIED" ? decidedAtIso : null
          })
          .where(and(eq(approvalEvents.id, id), eq(approvalEvents.status, "PENDING")))
          .run();

        return await tx.select().from(approvalEvents).where(eq(approvalEvents.id, id)).get();
      });
    },

    async transitionStatusIfPending(id, status, decidedAt = new Date()) {
      const decidedAtIso = toIsoString(decidedAt);
      const result = await db.run(
        `UPDATE approval_events
            SET status = ?, approved_at = ?, denied_at = ?
          WHERE id = ? AND status = 'PENDING'`,
        [
          status,
          status === "APPROVED" ? decidedAtIso : null,
          status === "DENIED" ? decidedAtIso : null,
          id
        ]
      );
      const current = await this.getById(id);
      if (current === undefined) {
        return { outcome: "NOT_FOUND" };
      }
      if ((result.changes ?? 0) === 0) {
        return { outcome: "STATE_MISMATCH", approval: current };
      }
      return { outcome: "UPDATED", approval: current };
    },

    async getReadinessSnapshot(now = new Date()) {
      const nowIso = toIsoString(now);
      const row = await db.get<{
        pendingCount: number | null;
        expiredCount: number | null;
        terminalCount: number | null;
      }>(
        `SELECT
          COALESCE(SUM(CASE WHEN status = 'PENDING' AND expires_at > ? THEN 1 ELSE 0 END), 0) AS pendingCount,
          COALESCE(SUM(CASE WHEN status = 'EXPIRED' OR (status = 'PENDING' AND expires_at <= ?) THEN 1 ELSE 0 END), 0) AS expiredCount,
          COALESCE(SUM(CASE WHEN status IN ('APPROVED', 'DENIED', 'EXPIRED') THEN 1 ELSE 0 END), 0) AS terminalCount
        FROM approval_events`,
        [nowIso, nowIso]
      );

      return {
        pendingCount: normalizeCount(row?.pendingCount),
        expiredCount: normalizeCount(row?.expiredCount),
        terminalCount: normalizeCount(row?.terminalCount)
      };
    }
  };
}

function toApprovalEventRow(input: CreateApprovalEventInput): NewApprovalEventRow {
  return {
    id: input.id,
    txIntentId: input.txIntentId,
    approverNyxUserId: input.approverNyxUserId,
    provider: resolveApprovalProvider(input),
    channel: input.channel,
    status: input.status ?? "PENDING",
    approvedAt: null,
    deniedAt: null,
    expiresAt: toIsoString(input.expiresAt),
    createdAt: toIsoString(input.createdAt ?? new Date())
  };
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

function normalizeCount(value: number | string | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }

  return typeof value === "number" ? value : Number.parseInt(value, 10);
}
