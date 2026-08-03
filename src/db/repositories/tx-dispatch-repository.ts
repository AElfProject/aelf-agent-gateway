import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { SqliteDatabase } from "../client.js";
import {
  txDispatches,
  type ChainId,
  type NewTxDispatchRow,
  type TxDispatchOperation,
  type TxDispatchRow,
  type TxDispatchState,
  type WalletType
} from "../schema.js";
import {
  assertOpaqueProviderReference,
  assertPublicErrorCode,
  assertSha256Digest,
  normalizeRequiredText,
  toIsoString
} from "./wallet-provision-repository.js";

export type TxDispatch = TxDispatchRow;
export type RecoverableTxDispatchState = Extract<TxDispatchState, "CLAIMED" | "SIGNED">;

export interface CreateTxDispatchInput {
  prepareId: string;
  ownerNyxUserId: string;
  walletId: string;
  walletType: WalletType;
  operation: TxDispatchOperation;
  chainId: ChainId;
  payloadHash: string;
  workerDispatchRef: string;
  attemptCount?: number;
  claimedAt?: Date | string;
  updatedAt?: Date | string;
}

export interface TransitionTxDispatchInput {
  expectedStates: readonly TxDispatchState[];
  state: TxDispatchState;
  txId?: string | null;
  signedDigest?: string | null;
  attemptCount?: number;
  lastErrorCode?: string | null;
  signedAt?: Date | string | null;
  submittedAt?: Date | string | null;
  updatedAt?: Date | string;
}

export interface ListRecoverableTxDispatchesInput {
  states: readonly RecoverableTxDispatchState[];
  limit: number;
}

export type TxDispatchTransitionResult =
  | { outcome: "UPDATED"; dispatch: TxDispatch }
  | { outcome: "STATE_MISMATCH"; dispatch: TxDispatch }
  | { outcome: "NOT_FOUND" };

export interface TxDispatchRepository {
  create(input: CreateTxDispatchInput): Promise<TxDispatch>;
  createOrIgnore(input: CreateTxDispatchInput): Promise<TxDispatch | undefined>;
  getByOwner(ownerNyxUserId: string, prepareId: string): Promise<TxDispatch | undefined>;
  getByWorkerDispatchRef(ownerNyxUserId: string, workerDispatchRef: string): Promise<TxDispatch | undefined>;
  transition(
    ownerNyxUserId: string,
    prepareId: string,
    input: TransitionTxDispatchInput
  ): Promise<TxDispatchTransitionResult>;
  listRecoverable(input: ListRecoverableTxDispatchesInput): Promise<TxDispatch[]>;
  countByState(state: TxDispatchState): Promise<number>;
}

const allowedTransitions: Readonly<Record<TxDispatchState, readonly TxDispatchState[]>> = {
  CLAIMED: ["SIGNED", "FAILED", "UNKNOWN"],
  SIGNED: ["SUBMITTED", "FAILED", "UNKNOWN"],
  SUBMITTED: [],
  FAILED: [],
  UNKNOWN: []
};

export function createTxDispatchRepository(db: SqliteDatabase): TxDispatchRepository {
  return {
    async create(input) {
      await assertSqliteDispatchTarget(db, input);
      const row = toTxDispatchRow(input);
      await db.orm.insert(txDispatches).values(row).run();
      const created = await this.getByOwner(input.ownerNyxUserId, input.prepareId);
      if (created === undefined) {
        throw new Error("Transaction dispatch insert did not return a persisted row");
      }
      return created;
    },

    async createOrIgnore(input) {
      await assertSqliteDispatchTarget(db, input);
      return await db.orm.insert(txDispatches).values(toTxDispatchRow(input)).onConflictDoNothing().returning().get();
    },

    async getByOwner(ownerNyxUserId, prepareId) {
      return await db.orm
        .select()
        .from(txDispatches)
        .where(
          and(
            eq(txDispatches.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(txDispatches.prepareId, normalizeRequiredText("prepareId", prepareId))
          )
        )
        .get();
    },

    async getByWorkerDispatchRef(ownerNyxUserId, workerDispatchRef) {
      return await db.orm
        .select()
        .from(txDispatches)
        .where(
          and(
            eq(txDispatches.ownerNyxUserId, normalizeRequiredText("ownerNyxUserId", ownerNyxUserId)),
            eq(
              txDispatches.workerDispatchRef,
              normalizeRequiredText("workerDispatchRef", workerDispatchRef)
            )
          )
        )
        .get();
    },

    async transition(ownerNyxUserId, prepareId, input) {
      const owner = normalizeRequiredText("ownerNyxUserId", ownerNyxUserId);
      const id = normalizeRequiredText("prepareId", prepareId);
      const expectedStates = normalizeExpectedStates(input.expectedStates);
      assertTxDispatchTransition(expectedStates, input);
      const { assignments, values } = buildSqliteTransitionAssignments(input);
      values.push(owner, id, ...expectedStates);
      const placeholders = expectedStates.map(() => "?").join(", ");
      const result = await db.run(
        `UPDATE tx_dispatches
            SET ${assignments.join(", ")}
          WHERE owner_nyx_user_id = ? AND prepare_id = ? AND state IN (${placeholders})`,
        values
      );
      const current = await this.getByOwner(owner, id);
      if (current === undefined) {
        return { outcome: "NOT_FOUND" };
      }
      if ((result.changes ?? 0) === 0) {
        return { outcome: "STATE_MISMATCH", dispatch: current };
      }
      return { outcome: "UPDATED", dispatch: current };
    },

    async listRecoverable(input) {
      const states = input.states.filter((state, index) => input.states.indexOf(state) === index);
      const limit = normalizeLimit(input.limit);
      if (states.length === 0) {
        return [];
      }
      return await db.orm
        .select()
        .from(txDispatches)
        .where(inArray(txDispatches.state, states))
        .orderBy(asc(txDispatches.updatedAt), asc(txDispatches.claimedAt), asc(txDispatches.prepareId))
        .limit(limit)
        .all();
    },

    async countByState(state) {
      const row = await db.orm
        .select({ value: count() })
        .from(txDispatches)
        .where(eq(txDispatches.state, state))
        .get();
      return row?.value ?? 0;
    }
  };
}

export function toTxDispatchRow(input: CreateTxDispatchInput): NewTxDispatchRow {
  assertSha256Digest("payloadHash", input.payloadHash);
  assertOpaqueProviderReference("workerDispatchRef", input.workerDispatchRef);
  const attemptCount = input.attemptCount ?? 1;
  assertAttemptCount(attemptCount);
  const claimedAt = toIsoString(input.claimedAt ?? new Date());

  return {
    prepareId: normalizeRequiredText("prepareId", input.prepareId),
    ownerNyxUserId: normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId),
    walletId: normalizeRequiredText("walletId", input.walletId),
    walletType: input.walletType,
    operation: input.operation,
    chainId: input.chainId,
    payloadHash: input.payloadHash.toLowerCase(),
    state: "CLAIMED",
    workerDispatchRef: normalizeRequiredText("workerDispatchRef", input.workerDispatchRef),
    txId: null,
    signedDigest: null,
    attemptCount,
    lastErrorCode: null,
    claimedAt,
    signedAt: null,
    submittedAt: null,
    updatedAt: toIsoString(input.updatedAt ?? claimedAt)
  };
}

export function assertTxDispatchTransition(
  expectedStates: readonly TxDispatchState[],
  input: TransitionTxDispatchInput
): void {
  for (const expectedState of expectedStates) {
    if (!allowedTransitions[expectedState].includes(input.state)) {
      throw new Error(`Invalid transaction dispatch transition: ${expectedState} -> ${input.state}`);
    }
  }
  if (input.txId !== undefined && input.txId !== null) {
    normalizeRequiredText("txId", input.txId);
  }
  if (input.signedDigest !== undefined && input.signedDigest !== null) {
    assertSha256Digest("signedDigest", input.signedDigest);
  }
  if (input.attemptCount !== undefined) {
    assertAttemptCount(input.attemptCount);
  }
  if (input.state !== "SIGNED" && ("txId" in input || "signedDigest" in input)) {
    throw new Error("Transaction signature metadata is immutable after the SIGNED transition");
  }
  if (input.state === "SIGNED") {
    normalizeRequiredText("txId", input.txId ?? "");
    assertSha256Digest("signedDigest", input.signedDigest ?? "");
    if (input.signedAt === undefined || input.signedAt === null) {
      throw new Error("SIGNED transaction dispatch requires signedAt");
    }
  }
  if (input.state === "SUBMITTED" && (input.submittedAt === undefined || input.submittedAt === null)) {
    throw new Error("SUBMITTED transaction dispatch requires submittedAt");
  }
  if ((input.state === "FAILED" || input.state === "UNKNOWN") && !hasNonEmptyText(input.lastErrorCode)) {
    throw new Error(`${input.state} transaction dispatch requires lastErrorCode`);
  }
  assertPublicErrorCode("lastErrorCode", input.lastErrorCode);
}

export function dispatchMatchesClaim(dispatch: TxDispatch, input: CreateTxDispatchInput): boolean {
  return (
    dispatch.prepareId === input.prepareId &&
    dispatch.ownerNyxUserId === input.ownerNyxUserId &&
    dispatch.walletId === input.walletId &&
    dispatch.walletType === input.walletType &&
    dispatch.operation === input.operation &&
    dispatch.chainId === input.chainId &&
    dispatch.payloadHash === input.payloadHash.toLowerCase() &&
    dispatch.workerDispatchRef === input.workerDispatchRef
  );
}

async function assertSqliteDispatchTarget(db: SqliteDatabase, input: CreateTxDispatchInput): Promise<void> {
  const target = await db.get<{
    ownerNyxUserId: string;
    walletId: string;
    walletType: string;
    operation: string;
    chainId: string;
    payloadHash: string;
    status: string;
  }>(
    `SELECT i.owner_nyx_user_id AS ownerNyxUserId,
            i.wallet_id AS walletId,
            w.wallet_type AS walletType,
            i.operation AS operation,
            i.chain_id AS chainId,
            i.payload_hash AS payloadHash,
            i.status AS status
       FROM tx_intents i
       JOIN wallet_profiles w ON w.id = i.wallet_id AND w.owner_nyx_user_id = i.owner_nyx_user_id
      WHERE i.owner_nyx_user_id = ? AND i.id = ?`,
    [input.ownerNyxUserId, input.prepareId]
  );
  if (target === undefined) {
    throw new Error("Approved transaction intent was not found for owner");
  }
  if (
    target.status !== "APPROVED" ||
    target.walletId !== input.walletId ||
    target.walletType !== input.walletType ||
    target.operation !== input.operation ||
    target.chainId !== input.chainId ||
    target.payloadHash !== input.payloadHash
  ) {
    throw new Error("Dispatch claim must match an approved immutable transaction intent");
  }
}

function buildSqliteTransitionAssignments(input: TransitionTxDispatchInput): {
  assignments: string[];
  values: unknown[];
} {
  const assignments = ["state = ?", "updated_at = ?"];
  const values: unknown[] = [input.state, toIsoString(input.updatedAt ?? new Date())];
  append("tx_id", input, "txId", assignments, values);
  if ("signedDigest" in input) {
    assignments.push("signed_digest = ?");
    values.push(input.signedDigest === null || input.signedDigest === undefined ? null : input.signedDigest.toLowerCase());
  }
  append("attempt_count", input, "attemptCount", assignments, values);
  append("last_error_code", input, "lastErrorCode", assignments, values);
  appendTimestamp("signed_at", input, "signedAt", assignments, values);
  appendTimestamp("submitted_at", input, "submittedAt", assignments, values);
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

function appendTimestamp(
  column: string,
  input: TransitionTxDispatchInput,
  key: "signedAt" | "submittedAt",
  assignments: string[],
  values: unknown[]
): void {
  if (key in input) {
    assignments.push(`${column} = ?`);
    const value = input[key];
    values.push(value === null || value === undefined ? null : toIsoString(value));
  }
}

function normalizeExpectedStates(states: readonly TxDispatchState[]): TxDispatchState[] {
  const normalized = states.filter((state, index) => states.indexOf(state) === index);
  if (normalized.length === 0) {
    throw new Error("Transaction dispatch transition requires at least one expected state");
  }
  return normalized;
}

function normalizeLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Transaction dispatch recovery limit must be an integer between 1 and 100");
  }
  return limit;
}

function assertAttemptCount(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > 1_000_000) {
    throw new Error("Transaction dispatch attemptCount must be an integer between 1 and 1000000");
  }
}

function hasNonEmptyText(value: string | null | undefined): value is string {
  return value !== undefined && value !== null && value.trim().length > 0;
}
