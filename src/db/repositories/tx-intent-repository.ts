import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  assertCaOperationPublicPayload,
  caOperationTypes,
  computeCaOperationPayloadHash,
  resolveCaWalletOperationMetadata,
  type CaWalletOperationMetadataInput,
  type CaOperationPublicPayload,
  type CaOperationType
} from "../../domain/ca-operation.js";
import {
  assertPersistedDomainIntentMetadata,
  isAllDomainIntentKind,
  type AllDomainIntentKind,
  type DomainWorkflowStage
} from "../../domain/domain-intent.js";
import type { SqliteDatabase } from "../client.js";
import {
  persistedTxIntents,
  txIntents,
  walletProfiles,
  type ChainId,
  type NewPersistedTxIntentRow,
  type PersistedTxIntentRow,
  type PersistedTxOperation,
  type RiskLevel,
  type TxIntentRow,
  type TxIntentStatus
} from "../schema.js";

type DomainIntentColumn =
  | "domainKind"
  | "workflowId"
  | "workflowStage"
  | "domainPayloadJson"
  | "providerSnapshotJson"
  | "summaryJson";

export type TxIntent = Omit<PersistedTxIntentRow, DomainIntentColumn> &
  Partial<Pick<PersistedTxIntentRow, DomainIntentColumn>>;
export type RuntimeTxIntent = Omit<TxIntentRow, DomainIntentColumn> &
  Partial<Pick<TxIntentRow, DomainIntentColumn>>;
export type TxPollableStatus = Extract<TxIntentStatus, "SENT" | "TX_PENDING">;
export type TxIntentWalletMetadata = CaWalletOperationMetadataInput;

export interface CreateTxIntentInput {
  id: string;
  ownerNyxUserId: string;
  walletId: string;
  operation: PersistedTxOperation;
  chainId: ChainId;
  fromAddress: string;
  toAddress?: string | null;
  symbol?: string | null;
  humanAmount?: string | null;
  rawAmount?: string | null;
  memo?: string | null;
  payloadHash: string;
  idempotencyKey?: string | null;
  status: TxIntentStatus;
  riskLevel: RiskLevel;
  estimatedFeeJson?: string | null;
  domainKind?: AllDomainIntentKind | null;
  workflowId?: string | null;
  workflowStage?: DomainWorkflowStage | null;
  domainPayloadJson?: string | null;
  providerSnapshotJson?: string | null;
  summaryJson?: string | null;
  approvalId?: string | null;
  expiresAt: Date | string;
  txId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface UpdateTxIntentStatusInput {
  status: TxIntentStatus;
  txId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  updatedAt?: Date | string;
}

export interface UpdateTxIntentStatusIfCurrentInput extends UpdateTxIntentStatusInput {
  expectedStatuses: readonly TxIntentStatus[];
}

export type TxIntentTransitionResult =
  | { outcome: "UPDATED"; intent: TxIntent }
  | { outcome: "STATE_MISMATCH"; intent: TxIntent }
  | { outcome: "NOT_FOUND" };

export interface ListPollableTxIntentsInput {
  statuses: TxPollableStatus[];
  limit: number;
}

export interface SumTxIntentRawAmountInput {
  ownerNyxUserId: string;
  chainId?: ChainId;
  operation?: PersistedTxOperation;
  symbol?: string;
  toAddress?: string;
  methodName?: string;
  createdAtFromInclusive: Date | string;
  createdAtToExclusive: Date | string;
  statuses?: readonly TxIntentStatus[];
}

export interface TxIntentRepository {
  create(input: CreateTxIntentInput): Promise<TxIntent>;
  createOrIgnore(input: CreateTxIntentInput): Promise<TxIntent | undefined>;
  getByOwner(ownerNyxUserId: string, intentId: string): Promise<RuntimeTxIntent | undefined>;
  getPersistedByOwner(ownerNyxUserId: string, intentId: string): Promise<TxIntent | undefined>;
  findByIdempotencyKey(ownerNyxUserId: string, idempotencyKey: string): Promise<TxIntent | undefined>;
  findNftCollectionTargetByWorkflow?(
    ownerNyxUserId: string,
    workflowId: string
  ): Promise<TxIntent | undefined>;
  listPollable(input: ListPollableTxIntentsInput): Promise<RuntimeTxIntent[]>;
  attachApproval(ownerNyxUserId: string, intentId: string, approvalId: string, updatedAt?: Date | string): Promise<TxIntent | undefined>;
  updateStatus(ownerNyxUserId: string, intentId: string, input: UpdateTxIntentStatusInput): Promise<TxIntent | undefined>;
  updateStatusIfCurrent(
    ownerNyxUserId: string,
    intentId: string,
    input: UpdateTxIntentStatusIfCurrentInput
  ): Promise<TxIntentTransitionResult>;
  sumRawAmount(input: SumTxIntentRawAmountInput): Promise<bigint>;
}

export const defaultSpendCountedStatuses: readonly TxIntentStatus[] = [
  "PENDING_APPROVAL",
  "APPROVED",
  "SENT",
  "TX_PENDING",
  "CONFIRMED"
] as const;

export function createTxIntentRepository(db: SqliteDatabase): TxIntentRepository {
  return {
    async create(input) {
      const wallet = await assertWalletBelongsToOwner(db, input.ownerNyxUserId, input.walletId);
      assertCreateTxIntentInput(input, wallet);
      const row = toTxIntentRow(input);
      await db.orm.insert(persistedTxIntents).values(row).run();

      const created = await this.getPersistedByOwner(input.ownerNyxUserId, input.id);
      if (created === undefined) {
        throw new Error("Tx intent insert did not return a persisted row");
      }

      return created;
    },

    async createOrIgnore(input) {
      const wallet = await assertWalletBelongsToOwner(db, input.ownerNyxUserId, input.walletId);
      assertCreateTxIntentInput(input, wallet);
      return await db.orm
        .insert(persistedTxIntents)
        .values(toTxIntentRow(input))
        .onConflictDoNothing()
        .returning()
        .get();
    },

    async getByOwner(ownerNyxUserId, intentId) {
      return await db.orm
        .select()
        .from(txIntents)
        .where(and(
          eq(txIntents.ownerNyxUserId, ownerNyxUserId),
          eq(txIntents.id, intentId),
          sql`${txIntents.operation} NOT IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE')`
        ))
        .get();
    },

    async getPersistedByOwner(ownerNyxUserId, intentId) {
      return await db.orm
        .select()
        .from(persistedTxIntents)
        .where(and(
          eq(persistedTxIntents.ownerNyxUserId, ownerNyxUserId),
          eq(persistedTxIntents.id, intentId)
        ))
        .get();
    },

    async findByIdempotencyKey(ownerNyxUserId, idempotencyKey) {
      return await db.orm
        .select()
        .from(persistedTxIntents)
        .where(and(
          eq(persistedTxIntents.ownerNyxUserId, ownerNyxUserId),
          eq(persistedTxIntents.idempotencyKey, idempotencyKey)
        ))
        .get();
    },

    async findNftCollectionTargetByWorkflow(ownerNyxUserId, workflowId) {
      return await db.orm
        .select()
        .from(persistedTxIntents)
        .where(and(
          eq(persistedTxIntents.ownerNyxUserId, ownerNyxUserId),
          eq(persistedTxIntents.workflowId, workflowId),
          eq(persistedTxIntents.operation, "NFT_COLLECTION_CREATE"),
          eq(persistedTxIntents.workflowStage, "TARGET")
        ))
        .get();
    },

    async listPollable(input) {
      const limit = normalizePollerLimit(input.limit);
      const statuses = normalizePollableStatuses(input.statuses);

      if (statuses.length === 0) {
        return [];
      }

      return await db.orm
        .select()
        .from(txIntents)
        .where(and(
          inArray(txIntents.status, statuses),
          isNotNull(txIntents.txId),
          sql`${txIntents.operation} NOT IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE')`
        ))
        .orderBy(
          asc(txIntents.updatedAt),
          asc(txIntents.createdAt),
          asc(txIntents.id)
        )
        .limit(limit)
        .all();
    },

    async attachApproval(ownerNyxUserId, intentId, approvalId, updatedAt = new Date()) {
      await db.orm
        .update(persistedTxIntents)
        .set({ approvalId, updatedAt: toIsoString(updatedAt) })
        .where(and(
          eq(persistedTxIntents.ownerNyxUserId, ownerNyxUserId),
          eq(persistedTxIntents.id, intentId)
        ))
        .run();

      return await this.getPersistedByOwner(ownerNyxUserId, intentId);
    },

    async updateStatus(ownerNyxUserId, intentId, input) {
      const update: Partial<Pick<NewPersistedTxIntentRow, "status" | "txId" | "errorCode" | "errorMessage" | "updatedAt">> = {
        status: input.status,
        updatedAt: toIsoString(input.updatedAt ?? new Date())
      };

      if ("txId" in input) {
        update.txId = input.txId ?? null;
      }
      if ("errorCode" in input) {
        update.errorCode = input.errorCode ?? null;
      }
      if ("errorMessage" in input) {
        update.errorMessage = input.errorMessage ?? null;
      }

      await db.orm
        .update(persistedTxIntents)
        .set(update)
        .where(and(
          eq(persistedTxIntents.ownerNyxUserId, ownerNyxUserId),
          eq(persistedTxIntents.id, intentId)
        ))
        .run();

      return await this.getPersistedByOwner(ownerNyxUserId, intentId);
    },

    async updateStatusIfCurrent(ownerNyxUserId, intentId, input) {
      const expectedStatuses = normalizeExpectedStatuses(input.expectedStatuses);
      const assignments = ["status = ?", "updated_at = ?"];
      const values: unknown[] = [input.status, toIsoString(input.updatedAt ?? new Date())];
      appendOptionalAssignment(assignments, values, "tx_id", input, "txId");
      appendOptionalAssignment(assignments, values, "error_code", input, "errorCode");
      appendOptionalAssignment(assignments, values, "error_message", input, "errorMessage");
      values.push(ownerNyxUserId, intentId, ...expectedStatuses);
      const placeholders = expectedStatuses.map(() => "?").join(", ");
      const result = await db.run(
        `UPDATE tx_intents
            SET ${assignments.join(", ")}
          WHERE owner_nyx_user_id = ? AND id = ? AND status IN (${placeholders})`,
        values
      );
      const current = await this.getPersistedByOwner(ownerNyxUserId, intentId);
      if (current === undefined) {
        return { outcome: "NOT_FOUND" };
      }
      if ((result.changes ?? 0) === 0) {
        return { outcome: "STATE_MISMATCH", intent: current };
      }
      return { outcome: "UPDATED", intent: current };
    },

    async sumRawAmount(input) {
      const { text, values } = buildSqliteSumRawAmountQuery(input);
      const rows = await db.all<Array<{ rawAmount: string | null }>>(text, values);
      return sumRawAmountRows(rows);
    }
  };
}

export function assertCreateTxIntentInput(input: CreateTxIntentInput, wallet?: TxIntentWalletMetadata): void {
  assertSha256Hash("payload_hash", input.payloadHash);
  if (isCaOperation(input.operation)) {
    assertCaTxIntentInput(input, wallet);
  }
  if (isDomainOperation(input.operation)) {
    assertDomainTxIntentInput(input);
  } else {
    assertNoDomainMetadata(input);
  }
}

function normalizePollableStatuses(statuses: readonly TxPollableStatus[]): TxPollableStatus[] {
  return statuses.filter((status, index) => statuses.indexOf(status) === index);
}

function normalizeExpectedStatuses(statuses: readonly TxIntentStatus[]): TxIntentStatus[] {
  const normalized = statuses.filter((status, index) => statuses.indexOf(status) === index);
  if (normalized.length === 0) {
    throw new Error("Tx intent transition requires at least one expected status");
  }
  return normalized;
}

function appendOptionalAssignment<Input extends object, Key extends keyof Input>(
  assignments: string[],
  values: unknown[],
  columnName: string,
  input: Input,
  key: Key
): void {
  if (key in input) {
    assignments.push(`${columnName} = ?`);
    values.push(input[key] ?? null);
  }
}

function normalizePollerLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Poller list limit must be an integer between 1 and 100");
  }

  return limit;
}

export function sumRawAmountRows(rows: readonly { rawAmount: string | null }[]): bigint {
  return rows.reduce((total, row) => total + parseRawAmount(row.rawAmount), 0n);
}

export function normalizeSpendStatuses(statuses: readonly TxIntentStatus[] | undefined): readonly TxIntentStatus[] {
  return statuses ?? defaultSpendCountedStatuses;
}

function buildSqliteSumRawAmountQuery(input: SumTxIntentRawAmountInput): {
  text: string;
  values: readonly unknown[];
} {
  const statuses = normalizeSpendStatuses(input.statuses);
  if (statuses.length === 0) {
    return { text: "SELECT NULL AS rawAmount WHERE 1 = 0", values: [] };
  }

  const where: string[] = [
    "owner_nyx_user_id = ?",
    "created_at >= ?",
    "created_at < ?",
    "raw_amount IS NOT NULL"
  ];
  const values: unknown[] = [
    input.ownerNyxUserId,
    toIsoString(input.createdAtFromInclusive),
    toIsoString(input.createdAtToExclusive)
  ];

  appendOptionalWhere(where, values, "chain_id", input.chainId);
  appendOptionalWhere(where, values, "operation", input.operation);
  appendOptionalWhere(where, values, "symbol", input.symbol);
  appendOptionalWhere(where, values, "to_address", input.toAddress);
  appendOptionalWhere(where, values, "symbol", input.methodName);

  where.push(`status IN (${statuses.map(() => "?").join(", ")})`);
  values.push(...statuses);

  return {
    text: `SELECT raw_amount AS rawAmount FROM tx_intents WHERE ${where.join(" AND ")}`,
    values
  };
}

function appendOptionalWhere(where: string[], values: unknown[], columnName: string, value: string | undefined): void {
  if (value === undefined) {
    return;
  }

  where.push(`${columnName} = ?`);
  values.push(value);
}

async function assertWalletBelongsToOwner(
  db: SqliteDatabase,
  ownerNyxUserId: string,
  walletId: string
): Promise<TxIntentWalletMetadata> {
  const wallet = await db.orm
    .select({
      id: walletProfiles.id,
      walletType: walletProfiles.walletType,
      baseAddress: walletProfiles.baseAddress,
      aelfAddress: walletProfiles.aelfAddress,
      tdvvAddress: walletProfiles.tdvvAddress,
      caHash: walletProfiles.caHash,
      caAddress: walletProfiles.caAddress
    })
    .from(walletProfiles)
    .where(and(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId), eq(walletProfiles.id, walletId)))
    .get();

  if (wallet === undefined) {
    throw new Error("Wallet profile not found for owner");
  }

  return wallet;
}

function assertSha256Hash(fieldName: string, value: string): void {
  if (!/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${fieldName} must be a SHA-256 hex digest, not raw payload material`);
  }
}

function assertCaTxIntentInput(input: CreateTxIntentInput, wallet: TxIntentWalletMetadata | undefined): void {
  if (wallet === undefined) {
    throw new Error("CA operation wallet metadata is required");
  }

  const payload = parseCaOperationMemo(input.memo);
  assertCaOperationPublicPayload(payload);
  const walletMetadata = resolveCaWalletOperationMetadata(wallet, input.chainId);

  if (payload.operation !== input.operation) {
    throw new Error("CA operation memo operation must match tx_intents.operation");
  }
  if (
    payload.ownerNyxUserId !== input.ownerNyxUserId ||
    payload.walletId !== input.walletId ||
    payload.chainId !== input.chainId ||
    payload.fromAddress.trim() !== input.fromAddress.trim()
  ) {
    throw new Error("CA operation memo must match tx intent owner, wallet, chain, and sender");
  }
  if (input.toAddress !== payload.caAddress) {
    throw new Error("CA operation tx intent to_address must match public caAddress");
  }
  if (
    walletMetadata.fromAddress !== input.fromAddress.trim() ||
    walletMetadata.caHash !== payload.caHash.trim() ||
    walletMetadata.caAddress !== payload.caAddress.trim()
  ) {
    throw new Error("CA operation memo must match CA wallet metadata");
  }
  if (input.humanAmount !== undefined && input.humanAmount !== null) {
    throw new Error("CA operation tx intent must not persist humanAmount");
  }
  if (input.rawAmount !== undefined && input.rawAmount !== null) {
    throw new Error("CA operation tx intent must not persist rawAmount");
  }

  const expectedPayloadHash = computeCaOperationPayloadHash(payload);
  if (input.payloadHash.toLowerCase() !== expectedPayloadHash) {
    throw new Error("payload_hash must match CA operation public payload hash");
  }
}

function parseCaOperationMemo(memo: string | null | undefined): CaOperationPublicPayload {
  if (memo === undefined || memo === null || memo.trim().length === 0) {
    throw new Error("CA operation memo must contain public payload JSON");
  }

  try {
    const parsed: unknown = JSON.parse(memo);
    assertCaOperationPublicPayload(parsed);
    return parsed;
  } catch (error) {
    if (error instanceof Error && error.message.includes("CA_OPERATION_")) {
      throw error;
    }
    throw new Error("CA operation memo must contain public payload JSON");
  }
}

function isCaOperation(operation: PersistedTxOperation): operation is CaOperationType {
  return caOperationTypes.includes(operation as CaOperationType);
}

function isDomainOperation(operation: PersistedTxOperation): operation is AllDomainIntentKind {
  return isAllDomainIntentKind(operation);
}

function assertDomainTxIntentInput(input: CreateTxIntentInput): void {
  if (
    input.domainKind === undefined ||
    input.domainKind === null ||
    input.workflowStage === undefined ||
    input.workflowStage === null ||
    input.domainPayloadJson === undefined ||
    input.domainPayloadJson === null ||
    input.providerSnapshotJson === undefined ||
    input.providerSnapshotJson === null ||
    input.summaryJson === undefined ||
    input.summaryJson === null
  ) {
    throw new Error("Domain tx intent requires complete canonical domain metadata");
  }
  if (input.domainKind !== input.operation) {
    throw new Error("Domain tx intent operation must match domainKind");
  }
  if (input.humanAmount !== undefined && input.humanAmount !== null) {
    throw new Error("Domain tx intent must not persist humanAmount");
  }
  if (input.rawAmount !== undefined && input.rawAmount !== null) {
    throw new Error("Domain tx intent must not persist rawAmount");
  }
  if (input.memo !== undefined && input.memo !== null) {
    throw new Error("Domain tx intent must not persist public payload in memo");
  }
  assertPersistedDomainIntentMetadata({
    domainKind: input.domainKind,
    chainId: input.chainId,
    workflowId: input.workflowId ?? null,
    workflowStage: input.workflowStage,
    domainPayloadJson: input.domainPayloadJson,
    providerSnapshotJson: input.providerSnapshotJson,
    summaryJson: input.summaryJson,
    payloadHash: input.payloadHash
  });
}

function assertNoDomainMetadata(input: CreateTxIntentInput): void {
  const fields = [
    input.domainKind,
    input.workflowId,
    input.workflowStage,
    input.domainPayloadJson,
    input.providerSnapshotJson,
    input.summaryJson
  ];
  if (fields.some((value) => value !== undefined && value !== null)) {
    throw new Error("Legacy tx intent operations must not persist domain metadata");
  }
}

function toTxIntentRow(input: CreateTxIntentInput): NewPersistedTxIntentRow {
  const createdAt = toIsoString(input.createdAt ?? new Date());

  return {
    id: input.id,
    ownerNyxUserId: input.ownerNyxUserId,
    walletId: input.walletId,
    operation: input.operation,
    chainId: input.chainId,
    fromAddress: input.fromAddress,
    toAddress: input.toAddress ?? null,
    symbol: input.symbol ?? null,
    humanAmount: input.humanAmount ?? null,
    rawAmount: input.rawAmount ?? null,
    memo: input.memo ?? null,
    payloadHash: input.payloadHash,
    idempotencyKey: input.idempotencyKey ?? null,
    status: input.status,
    riskLevel: input.riskLevel,
    estimatedFeeJson: input.estimatedFeeJson ?? null,
    domainKind: input.domainKind ?? null,
    workflowId: input.workflowId ?? null,
    workflowStage: input.workflowStage ?? null,
    domainPayloadJson: input.domainPayloadJson ?? null,
    providerSnapshotJson: input.providerSnapshotJson ?? null,
    summaryJson: input.summaryJson ?? null,
    approvalId: input.approvalId ?? null,
    expiresAt: toIsoString(input.expiresAt),
    txId: input.txId ?? null,
    errorCode: input.errorCode ?? null,
    errorMessage: input.errorMessage ?? null,
    createdAt,
    updatedAt: toIsoString(input.updatedAt ?? createdAt)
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

function parseRawAmount(value: string | null): bigint {
  if (value === null) {
    return 0n;
  }
  if (!/^(0|[1-9][0-9]*)$/u.test(value)) {
    throw new Error("tx_intents.raw_amount must be an unsigned integer string for spend policy queries");
  }

  return BigInt(value);
}
