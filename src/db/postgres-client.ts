import pg from "pg";
import {
  toSafeStorageBackendDiagnostics,
  type PostgresDatabaseConfig,
  type RepositoryBundle,
  type StorageBackendConfig
} from "./client.js";
import {
  type ApprovalEvent,
  type ApprovalEventRepository,
  type ApprovalTerminalStatus,
  resolveApprovalProvider
} from "./repositories/approval-event-repository.js";
import {
  type AuditEvent,
  type AuditEventAdminListOptions,
  type AuditEventAdminRecord,
  type AuditEventRepository
} from "./repositories/audit-event-repository.js";
import {
  assertCaAuthSessionTransition,
  assertReadyCaAuthProofCompletion,
  toCaAuthSessionRow,
  type CaAuthSession,
  type CaAuthSessionRepository,
  type CaAuthSessionTransitionResult,
  type CreateCaAuthSessionInput
} from "./repositories/ca-auth-session-repository.js";
import {
  assertTxDispatchTransition,
  toTxDispatchRow,
  type CreateTxDispatchInput,
  type TxDispatch,
  type TxDispatchRepository,
  type TxDispatchTransitionResult
} from "./repositories/tx-dispatch-repository.js";
import {
  assertCreateTxIntentInput,
  normalizeSpendStatuses,
  sumRawAmountRows,
  type CreateTxIntentInput,
  type ListPollableTxIntentsInput,
  type SumTxIntentRawAmountInput,
  type RuntimeTxIntent,
  type TxIntent,
  type TxIntentRepository,
  type TxIntentTransitionResult,
  type TxIntentWalletMetadata,
  type TxPollableStatus,
  type UpdateTxIntentStatusIfCurrentInput,
  type UpdateTxIntentStatusInput
} from "./repositories/tx-intent-repository.js";
import { type WalletProfile, type WalletProfileRepository } from "./repositories/wallet-profile-repository.js";
import {
  assertExternalApprovalCreateInput,
  assertExternalApprovalDelivery,
  assertExternalApprovalTransition,
  type ApplyExternalApprovalDecisionInput,
  type ClaimExternalApprovalDeliveryInput,
  type CreateExternalApprovalDeliveryInput,
  type ExternalApprovalDelivery,
  type ExternalApprovalLeaseInput,
  type MarkExternalApprovalDeliveredInput,
  type MarkExternalApprovalRetryInput
} from "../domain/external-approval.js";
import type {
  ExternalApprovalDeliveryReadinessSnapshot,
  ExternalApprovalDeliveryRepository,
  ExternalApprovalDeliveryRepositoryResult
} from "./repositories/external-approval-delivery-repository.js";
import {
  assertWalletProvisionTransition,
  normalizeRequiredText,
  toWalletProvisionRow,
  type WalletProvision,
  type WalletProvisionRepository,
  type WalletProvisionTransitionResult
} from "./repositories/wallet-provision-repository.js";
import {
  createGatewayUnitOfWork,
  type AtomicTransactionRepositories,
  type GatewayUnitOfWork,
  type GatewayUnitOfWorkOptions
} from "./unit-of-work.js";

const { Pool } = pg;

export interface PostgresQueryResult<Row> {
  rows: Row[];
  rowCount?: number | null;
}

export interface PostgresQueryClient {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<PostgresQueryResult<Row>>;
  transaction<Result>(callback: (client: PostgresQueryClient) => Promise<Result>): Promise<Result>;
  close(): Promise<void>;
}

export function createPostgresClient(config: PostgresDatabaseConfig): PostgresQueryClient {
  const pool = new Pool(toPoolConfig(config));

  return {
    async query<Row>(text: string, values: readonly unknown[] = []) {
      const result = await pool.query(text, [...values]);
      return { rows: result.rows as Row[], rowCount: result.rowCount };
    },

    async transaction<Result>(callback: (client: PostgresQueryClient) => Promise<Result>) {
      const client = await pool.connect();
      const txClient: PostgresQueryClient = {
        async query<Row>(text: string, values: readonly unknown[] = []) {
          const result = await client.query(text, [...values]);
          return { rows: result.rows as Row[], rowCount: result.rowCount };
        },
        async transaction<NestedResult>(nestedCallback: (client: PostgresQueryClient) => Promise<NestedResult>) {
          return await nestedCallback(txClient);
        },
        async close() {
          client.release();
        }
      };

      try {
        await client.query("BEGIN");
        const result = await callback(txClient);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async close() {
      await pool.end();
    }
  };
}

export function createPostgresRepositoryBundle(
  client: PostgresQueryClient,
  storageConfig: StorageBackendConfig
): RepositoryBundle {
  const repositories = createPostgresAtomicRepositories(client);
  return {
    backend: "postgres",
    walletRepository: repositories.walletRepository,
    txIntentRepository: repositories.txIntentRepository,
    approvalEventRepository: repositories.approvalEventRepository,
    externalApprovalDeliveryRepository: repositories.externalApprovalDeliveryRepository,
    auditEventRepository: createPostgresAuditEventRepository(client),
    walletProvisionRepository: repositories.walletProvisionRepository,
    caAuthSessionRepository: repositories.caAuthSessionRepository,
    txDispatchRepository: repositories.txDispatchRepository,
    unitOfWork: createPostgresGatewayUnitOfWork(client),
    diagnostics: toSafeStorageBackendDiagnostics(storageConfig),
    async close() {
      await client.close();
    }
  };
}

export function createPostgresGatewayUnitOfWork(
  client: PostgresQueryClient,
  options: GatewayUnitOfWorkOptions = {}
): GatewayUnitOfWork {
  return createGatewayUnitOfWork(
    async (callback) =>
      await client.transaction(async (transactionClient) =>
        await callback(createPostgresAtomicRepositories(transactionClient))
      ),
    options
  );
}

function createPostgresAtomicRepositories(client: PostgresQueryClient): AtomicTransactionRepositories {
  return {
    async currentTimestamp() {
      const result = await client.query<{ currentTimestamp: Date | string }>(
        'SELECT CURRENT_TIMESTAMP AS "currentTimestamp"'
      );
      const currentTimestamp = result.rows[0]?.currentTimestamp;
      if (currentTimestamp === undefined) {
        throw new Error("Database transaction timestamp is unavailable");
      }
      return toIsoString(currentTimestamp);
    },
    walletRepository: createPostgresWalletProfileRepository(client),
    txIntentRepository: createPostgresTxIntentRepository(client),
    approvalEventRepository: createPostgresApprovalEventRepository(client),
    externalApprovalDeliveryRepository: createPostgresExternalApprovalDeliveryRepository(client),
    walletProvisionRepository: createPostgresWalletProvisionRepository(client),
    caAuthSessionRepository: createPostgresCaAuthSessionRepository(client),
    txDispatchRepository: createPostgresTxDispatchRepository(client)
  };
}

function createPostgresWalletProfileRepository(client: PostgresQueryClient): WalletProfileRepository {
  return {
    async create(input) {
      assertSafeStorageRef(input.storageRef);
      await client.query(
        `INSERT INTO wallet_profiles (
          id, owner_nyx_user_id, wallet_type, label, base_address, aelf_address, tdvv_address,
          ca_hash, ca_address, storage_ref, active, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          input.id,
          input.ownerNyxUserId,
          input.walletType,
          input.label ?? null,
          input.baseAddress,
          input.aelfAddress ?? null,
          input.tdvvAddress ?? null,
          input.caHash ?? null,
          input.caAddress ?? null,
          input.storageRef,
          input.active ?? false,
          toIsoString(input.createdAt ?? new Date()),
          toIsoString(input.updatedAt ?? input.createdAt ?? new Date())
        ]
      );

      const created = await this.getByOwner(input.ownerNyxUserId, input.id);
      if (created === undefined) {
        throw new Error("Wallet profile insert did not return a persisted row");
      }

      return created;
    },

    async listByOwner(ownerNyxUserId) {
      const result = await client.query<WalletProfile>(
        `${walletSelectSql()} WHERE owner_nyx_user_id = $1 ORDER BY created_at ASC, id ASC`,
        [ownerNyxUserId]
      );
      return result.rows;
    },

    async getByOwner(ownerNyxUserId, walletId) {
      return await queryOne<WalletProfile>(
        client,
        `${walletSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`,
        [ownerNyxUserId, walletId]
      );
    },

    async setActive(ownerNyxUserId, walletId, updatedAt = new Date()) {
      return await client.transaction(async (tx) => {
        const existing = await queryOne<Pick<WalletProfile, "id">>(
          tx,
          `SELECT id FROM wallet_profiles WHERE owner_nyx_user_id = $1 AND id = $2`,
          [ownerNyxUserId, walletId]
        );

        if (existing === undefined) {
          return undefined;
        }

        const updatedAtIso = toIsoString(updatedAt);
        await tx.query(`UPDATE wallet_profiles SET active = FALSE, updated_at = $2 WHERE owner_nyx_user_id = $1`, [
          ownerNyxUserId,
          updatedAtIso
        ]);
        await tx.query(`UPDATE wallet_profiles SET active = TRUE, updated_at = $3 WHERE owner_nyx_user_id = $1 AND id = $2`, [
          ownerNyxUserId,
          walletId,
          updatedAtIso
        ]);

        return await queryOne<WalletProfile>(
          tx,
          `${walletSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`,
          [ownerNyxUserId, walletId]
        );
      });
    }
  };
}

function createPostgresTxIntentRepository(client: PostgresQueryClient): TxIntentRepository {
  return {
    async create(input) {
      const wallet = await assertWalletBelongsToOwner(client, input.ownerNyxUserId, input.walletId);
      assertCreateTxIntentInput(input, wallet);
      await insertPostgresTxIntent(client, input);

      const created = await this.getPersistedByOwner(input.ownerNyxUserId, input.id);
      if (created === undefined) {
        throw new Error("Tx intent insert did not return a persisted row");
      }

      return created;
    },

    async createOrIgnore(input) {
      const wallet = await assertWalletBelongsToOwner(client, input.ownerNyxUserId, input.walletId);
      assertCreateTxIntentInput(input, wallet);
      const result = await insertPostgresTxIntent(client, input, true);
      if ((result.rowCount ?? result.rows.length) === 0) {
        return undefined;
      }
      return await this.getPersistedByOwner(input.ownerNyxUserId, input.id);
    },

    async getByOwner(ownerNyxUserId, intentId) {
      return await queryOne<RuntimeTxIntent>(
        client,
        `${txIntentSelectSql()}
          WHERE owner_nyx_user_id = $1
            AND id = $2
            AND operation NOT IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE')`,
        [ownerNyxUserId, intentId]
      );
    },

    async getPersistedByOwner(ownerNyxUserId, intentId) {
      return await queryOne<TxIntent>(
        client,
        `${txIntentSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`,
        [ownerNyxUserId, intentId]
      );
    },

    async findByIdempotencyKey(ownerNyxUserId, idempotencyKey) {
      return await queryOne<TxIntent>(
        client,
        `${txIntentSelectSql()} WHERE owner_nyx_user_id = $1 AND idempotency_key = $2`,
        [ownerNyxUserId, idempotencyKey]
      );
    },

    async listPollable(input) {
      const limit = normalizePollerLimit(input.limit);
      const statuses = normalizePollableStatuses(input.statuses);

      if (statuses.length === 0) {
        return [];
      }

      const result = await client.query<RuntimeTxIntent>(
        `${txIntentSelectSql()}
          WHERE status = ANY($1::text[])
            AND tx_id IS NOT NULL
            AND operation NOT IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE')
          ORDER BY updated_at ASC, created_at ASC, id ASC
          LIMIT $2`,
        [statuses, limit]
      );

      return result.rows;
    },

    async attachApproval(ownerNyxUserId, intentId, approvalId, updatedAt = new Date()) {
      await client.query(
        `UPDATE tx_intents
            SET approval_id = $3, updated_at = $4
          WHERE owner_nyx_user_id = $1 AND id = $2`,
        [ownerNyxUserId, intentId, approvalId, toIsoString(updatedAt)]
      );

      return await this.getPersistedByOwner(ownerNyxUserId, intentId);
    },

    async updateStatus(ownerNyxUserId, intentId, input) {
      await updateTxIntentStatus(client, ownerNyxUserId, intentId, input);
      return await this.getPersistedByOwner(ownerNyxUserId, intentId);
    },

    async updateStatusIfCurrent(ownerNyxUserId, intentId, input) {
      return await updateTxIntentStatusIfCurrent(client, ownerNyxUserId, intentId, input);
    },

    async sumRawAmount(input) {
      const { text, values } = buildPostgresSumRawAmountQuery(input);
      const result = await client.query<{ rawAmount: string | null }>(text, values);
      return sumRawAmountRows(result.rows);
    }
  };
}

function normalizePollableStatuses(statuses: readonly TxPollableStatus[]): TxPollableStatus[] {
  return statuses.filter((status, index) => statuses.indexOf(status) === index);
}

function normalizePollerLimit(limit: ListPollableTxIntentsInput["limit"]): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Poller list limit must be an integer between 1 and 100");
  }

  return limit;
}

function buildPostgresSumRawAmountQuery(input: SumTxIntentRawAmountInput): {
  text: string;
  values: readonly unknown[];
} {
  const statuses = normalizeSpendStatuses(input.statuses);
  if (statuses.length === 0) {
    return { text: "SELECT NULL AS \"rawAmount\" WHERE 1 = 0", values: [] };
  }

  const where: string[] = [
    "owner_nyx_user_id = $1",
    "created_at >= $2",
    "created_at < $3",
    "raw_amount IS NOT NULL"
  ];
  const values: unknown[] = [
    input.ownerNyxUserId,
    toIsoString(input.createdAtFromInclusive),
    toIsoString(input.createdAtToExclusive)
  ];

  appendOptionalPostgresWhere(where, values, "chain_id", input.chainId);
  appendOptionalPostgresWhere(where, values, "operation", input.operation);
  appendOptionalPostgresWhere(where, values, "symbol", input.symbol);
  appendOptionalPostgresWhere(where, values, "to_address", input.toAddress);
  appendOptionalPostgresWhere(where, values, "symbol", input.methodName);

  const statusPlaceholders = statuses.map((status) => {
    values.push(status);
    return `$${values.length}`;
  });
  where.push(`status IN (${statusPlaceholders.join(", ")})`);

  return {
    text: `SELECT raw_amount AS "rawAmount" FROM tx_intents WHERE ${where.join(" AND ")}`,
    values
  };
}

function appendOptionalPostgresWhere(
  where: string[],
  values: unknown[],
  columnName: string,
  value: string | undefined
): void {
  if (value === undefined) {
    return;
  }

  values.push(value);
  where.push(`${columnName} = $${values.length}`);
}

function createPostgresApprovalEventRepository(client: PostgresQueryClient): ApprovalEventRepository {
  return {
    async create(input) {
      await client.query(
        `INSERT INTO approval_events (
          id, tx_intent_id, approver_nyx_user_id, provider, channel, status,
          approved_at, denied_at, expires_at, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, NULL, NULL, $7, $8)`,
        [
          input.id,
          input.txIntentId,
          input.approverNyxUserId,
          resolveApprovalProvider(input),
          input.channel,
          input.status ?? "PENDING",
          toIsoString(input.expiresAt),
          toIsoString(input.createdAt ?? new Date())
        ]
      );

      const created = await this.getById(input.id);
      if (created === undefined) {
        throw new Error("Approval event insert did not return a persisted row");
      }

      return created;
    },

    async getById(id) {
      return await queryOne<ApprovalEvent>(client, `${approvalEventSelectSql()} WHERE id = $1`, [id]);
    },

    async getByTxIntentId(txIntentId) {
      return await queryOne<ApprovalEvent>(client, `${approvalEventSelectSql()} WHERE tx_intent_id = $1`, [
        txIntentId
      ]);
    },

    async transitionStatus(id, status, decidedAt = new Date()) {
      return await client.transaction(async (tx) => {
        const existing = await queryOne<ApprovalEvent>(tx, `${approvalEventSelectSql()} WHERE id = $1`, [id]);
        if (existing === undefined) {
          return undefined;
        }

        if (existing.status !== "PENDING") {
          throw new Error("Approval event is immutable after terminal status");
        }

        await updateApprovalStatus(tx, id, status, decidedAt);
        return await queryOne<ApprovalEvent>(tx, `${approvalEventSelectSql()} WHERE id = $1`, [id]);
      });
    },

    async transitionStatusIfPending(id, status, decidedAt = new Date()) {
      const result = await client.query<{ id: string }>(
        `UPDATE approval_events
            SET status = $2,
                approved_at = $3,
                denied_at = $4
          WHERE id = $1 AND status = 'PENDING'
          RETURNING id`,
        [
          id,
          status,
          status === "APPROVED" ? toIsoString(decidedAt) : null,
          status === "DENIED" ? toIsoString(decidedAt) : null
        ]
      );
      const current = await this.getById(id);
      if (current === undefined) {
        return { outcome: "NOT_FOUND" };
      }
      if ((result.rowCount ?? result.rows.length) === 0) {
        return { outcome: "STATE_MISMATCH", approval: current };
      }
      return { outcome: "UPDATED", approval: current };
    },

    async getReadinessSnapshot(now = new Date()) {
      const nowIso = toIsoString(now);
      const row = await queryOne<{
        pendingCount: number | string | null;
        expiredCount: number | string | null;
        terminalCount: number | string | null;
      }>(
        client,
        `SELECT
          COALESCE(SUM(CASE WHEN status = 'PENDING' AND expires_at > $1 THEN 1 ELSE 0 END), 0) AS "pendingCount",
          COALESCE(SUM(CASE WHEN status = 'EXPIRED' OR (status = 'PENDING' AND expires_at <= $1) THEN 1 ELSE 0 END), 0) AS "expiredCount",
          COALESCE(SUM(CASE WHEN status IN ('APPROVED', 'DENIED', 'EXPIRED') THEN 1 ELSE 0 END), 0) AS "terminalCount"
        FROM approval_events`,
        [nowIso]
      );

      return {
        pendingCount: normalizeCount(row?.pendingCount),
        expiredCount: normalizeCount(row?.expiredCount),
        terminalCount: normalizeCount(row?.terminalCount)
      };
    }
  };
}

function createPostgresExternalApprovalDeliveryRepository(client: PostgresQueryClient): ExternalApprovalDeliveryRepository {
  const getByOwner = async (owner: string, id: string) => queryOne<ExternalApprovalDelivery>(client, `${postgresExternalApprovalSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`, [owner, id]);
  const mutate = async (input: ExternalApprovalLeaseInput, target: ExternalApprovalDelivery["status"], fields: Record<string, unknown>) => {
    const now = toIsoString(input.checkedAt ?? new Date());
    const current = await getByOwner(input.ownerNyxUserId, input.deliveryId);
    if (!hasPostgresCurrentLease(current, input, now) || current.status !== "CLAIMED") throw new Error("External approval lease is not current");
    assertExternalApprovalTransition(current.status, target);
    const entries = Object.entries({ ...fields, status: target, last_checked_at: fields.last_checked_at ?? now, updated_at: now });
    const values = entries.map(([, value]) => value);
    const assignments = entries.map(([key], index) => `${key} = $${index + 1}`).join(", ");
    values.push(input.deliveryId, input.ownerNyxUserId, input.leaseOwner, input.leaseVersion, now);
    const result = await client.query<{ id: string }>(`UPDATE external_approval_deliveries SET ${assignments} WHERE id = $${values.length - 4} AND owner_nyx_user_id = $${values.length - 3} AND status = 'CLAIMED' AND lease_owner = $${values.length - 2} AND lease_version = $${values.length - 1} AND lease_expires_at > $${values.length} RETURNING id`, values);
    if ((result.rowCount ?? result.rows.length) !== 1) throw new Error("External approval lease transition lost");
    const updated = await getByOwner(input.ownerNyxUserId, input.deliveryId);
    if (!updated) throw new Error("External approval delivery disappeared after transition");
    return updated;
  };
  return {
    async create(input) {
      assertExternalApprovalCreateInput(input);
      const row = normalizePostgresExternalApprovalInput(input);
      assertExternalApprovalDelivery(row);
      await assertPostgresPersistedApprovalBinding(client, row);
      await client.query(`INSERT INTO external_approval_deliveries (
        id, approval_id, tx_intent_id, owner_nyx_user_id, provider, subject_type, subject_id, authorization_hash,
        operation, payload_hash, projection_version, projection_json, projection_hash, tool_name, tool_call_id, status,
        nyx_request_id, external_expires_at, external_decision, external_decision_channel, external_decided_at,
        lease_owner, lease_expires_at, lease_version, attempt_count, next_attempt_at, last_error_code, last_http_status, last_checked_at,
        local_expires_at, created_at, updated_at
      ) VALUES (${Array.from({ length: 32 }, (_, index) => `$${index + 1}`).join(", ")})`, toExternalValues(row));
      const created = await getByOwner(row.ownerNyxUserId, row.id);
      if (!created) throw new Error("External approval delivery insert did not return a persisted row");
      return created;
    },
    async createOrResolve(input) {
      try { return await this.create(input); } catch (error) {
        if (!isUniquePostgresError(error)) throw error;
        const existing = await getByOwner(input.ownerNyxUserId, input.id);
        if (!existing || existing.approvalId !== input.approvalId || existing.txIntentId !== input.txIntentId || existing.ownerNyxUserId !== input.ownerNyxUserId || existing.authorizationHash !== input.authorizationHash || existing.projectionHash !== input.projectionHash || existing.toolCallId !== input.toolCallId) throw new Error("External approval delivery identity conflict");
        return existing;
      }
    },
    async getByOwner(owner, id) { return await getByOwner(owner, id); },
    async getByApproval(owner, approvalId) { return await queryOne<ExternalApprovalDelivery>(client, `${postgresExternalApprovalSelectSql()} WHERE owner_nyx_user_id = $1 AND approval_id = $2`, [owner, approvalId]); },
    async existsForApproval(approvalId) {
      return await queryOne<{ present: number }>(
        client,
        "SELECT 1 AS present FROM external_approval_deliveries WHERE approval_id = $1 LIMIT 1",
        [approvalId]
      ) !== undefined;
    },
    async getReadinessSnapshot() {
      const row = await queryOne<{
        queued: number | string;
        retry: number | string;
        ambiguous: number | string;
      }>(
        client,
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('QUEUED', 'CLAIMED') THEN 1 ELSE 0 END), 0) AS queued,
           COALESCE(SUM(CASE WHEN status = 'RETRY_WAIT' THEN 1 ELSE 0 END), 0) AS retry,
           COALESCE(SUM(CASE WHEN status = 'AMBIGUOUS' THEN 1 ELSE 0 END), 0) AS ambiguous
         FROM external_approval_deliveries`,
        []
      );
      return {
        queued: normalizeCount(row?.queued),
        retry: normalizeCount(row?.retry),
        ambiguous: normalizeCount(row?.ambiguous)
      } satisfies ExternalApprovalDeliveryReadinessSnapshot;
    },
    async listWork(input) {
      const now = toIsoString(input.now ?? new Date());
      const result = await client.query<ExternalApprovalDelivery>(`${postgresExternalApprovalSelectSql()} WHERE status = 'QUEUED' OR (status = 'RETRY_WAIT' AND COALESCE(next_attempt_at, $1) <= $1) OR (status = 'CLAIMED' AND lease_expires_at <= $1) ORDER BY COALESCE(next_attempt_at, created_at), created_at, id LIMIT $2`, [now, Math.max(1, Math.min(100, Math.trunc(input.limit)))]);
      return result.rows;
    },
    async claim(input: ClaimExternalApprovalDeliveryInput): Promise<ExternalApprovalDeliveryRepositoryResult> {
      const now = toIsoString(input.now ?? new Date());
      const leaseExpiresAt = toIsoString(input.leaseExpiresAt);
      assertPostgresClaimInput(input, now, leaseExpiresAt);
      const result = await client.query<{ id: string }>(`UPDATE external_approval_deliveries SET status = 'CLAIMED', lease_owner = $1, lease_expires_at = $2, lease_version = lease_version + 1, attempt_count = attempt_count + 1, updated_at = $3 WHERE id = $4 AND owner_nyx_user_id = $5 AND (status = 'QUEUED' OR (status = 'RETRY_WAIT' AND COALESCE(next_attempt_at, $3) <= $3) OR (status = 'CLAIMED' AND lease_expires_at <= $3)) RETURNING id`, [input.leaseOwner, leaseExpiresAt, now, input.deliveryId, input.ownerNyxUserId]);
      const delivery = await getByOwner(input.ownerNyxUserId, input.deliveryId);
      if (!delivery) return { outcome: "NOT_FOUND" };
      return (result.rowCount ?? result.rows.length) === 1 ? { outcome: "CLAIMED", delivery } : { outcome: "CONTENDED", delivery };
    },
    async listDecisionWork(input) {
      const now = toIsoString(input.now ?? new Date());
      const result = await client.query<ExternalApprovalDelivery>(`${postgresExternalApprovalSelectSql()} WHERE status = 'DELIVERED' AND external_decision = 'PENDING' AND COALESCE(next_attempt_at, $1) <= $1 AND (lease_owner IS NULL OR lease_expires_at <= $1) ORDER BY COALESCE(next_attempt_at, updated_at), updated_at, id LIMIT $2`, [now, Math.max(1, Math.min(100, Math.trunc(input.limit)))]);
      return result.rows;
    },
    async claimDecision(input: ClaimExternalApprovalDeliveryInput): Promise<ExternalApprovalDeliveryRepositoryResult> {
      const now = toIsoString(input.now ?? new Date());
      const leaseExpiresAt = toIsoString(input.leaseExpiresAt);
      assertPostgresClaimInput(input, now, leaseExpiresAt);
      const result = await client.query<{ id: string }>(`UPDATE external_approval_deliveries SET lease_owner = $1, lease_expires_at = $2, lease_version = lease_version + 1, attempt_count = attempt_count + 1, updated_at = $3 WHERE id = $4 AND owner_nyx_user_id = $5 AND status = 'DELIVERED' AND external_decision = 'PENDING' AND COALESCE(next_attempt_at, $3) <= $3 AND (lease_owner IS NULL OR lease_expires_at <= $3) RETURNING id`, [input.leaseOwner, leaseExpiresAt, now, input.deliveryId, input.ownerNyxUserId]);
      const delivery = await getByOwner(input.ownerNyxUserId, input.deliveryId);
      if (!delivery) return { outcome: "NOT_FOUND" };
      return (result.rowCount ?? result.rows.length) === 1 ? { outcome: "CLAIMED", delivery } : { outcome: "CONTENDED", delivery };
    },
    async claimDecisionForSend(input: ClaimExternalApprovalDeliveryInput): Promise<ExternalApprovalDeliveryRepositoryResult> {
      const now = toIsoString(input.now ?? new Date());
      const leaseExpiresAt = toIsoString(input.leaseExpiresAt);
      assertPostgresClaimInput(input, now, leaseExpiresAt);
      const result = await client.query<ExternalApprovalDelivery>(`UPDATE external_approval_deliveries SET lease_owner = $1, lease_expires_at = $2, lease_version = lease_version + 1, attempt_count = attempt_count + 1, updated_at = $3 WHERE id = $4 AND owner_nyx_user_id = $5 AND status = 'DELIVERED' AND external_decision = 'PENDING' AND (lease_owner IS NULL OR lease_expires_at <= $3) RETURNING ${postgresExternalApprovalColumnsSql()}`, [input.leaseOwner, leaseExpiresAt, now, input.deliveryId, input.ownerNyxUserId]);
      const claimed = result.rows[0];
      if (claimed !== undefined) return { outcome: "CLAIMED", delivery: claimed };
      const current = await getByOwner(input.ownerNyxUserId, input.deliveryId);
      return current === undefined
        ? { outcome: "NOT_FOUND" }
        : { outcome: "CONTENDED", delivery: current };
    },
    async markDelivered(input: MarkExternalApprovalDeliveredInput) { return await mutate(input, "DELIVERED", { nyx_request_id: input.nyxRequestId, external_expires_at: toIsoString(input.externalExpiresAt), external_decision: "PENDING", external_decision_channel: "unknown", next_attempt_at: null, last_error_code: null, last_http_status: null, lease_owner: null, lease_expires_at: null }); },
    async markRetry(input: MarkExternalApprovalRetryInput) { return await mutate(input, "RETRY_WAIT", { next_attempt_at: toIsoString(input.nextAttemptAt), last_error_code: normalizeExternalErrorCode(input.errorCode), last_http_status: normalizeExternalHttpStatus(input.httpStatus), lease_owner: null, lease_expires_at: null }); },
    async markDecisionRetry(input) { return await mutatePostgresDecisionLease(client, getByOwner, input, { next_attempt_at: toIsoString(input.nextAttemptAt), last_error_code: normalizeExternalErrorCode(input.errorCode), last_http_status: normalizeExternalHttpStatus(input.httpStatus), lease_owner: null, lease_expires_at: null }); },
    async markAmbiguous(input) { return await mutate(input, "AMBIGUOUS", { last_error_code: normalizeExternalErrorCode(input.errorCode), last_http_status: normalizeExternalHttpStatus(input.httpStatus), lease_owner: null, lease_expires_at: null }); },
    async markFailed(input) { return await mutate(input, "FAILED_TERMINAL", { last_error_code: normalizeExternalErrorCode(input.errorCode), last_http_status: normalizeExternalHttpStatus(input.httpStatus), lease_owner: null, lease_expires_at: null }); },
    async applyDecision(input: ApplyExternalApprovalDecisionInput) {
      const current = await getByOwner(input.ownerNyxUserId, input.deliveryId);
      if (!current || current.status !== "DELIVERED" || current.externalDecision !== "PENDING") throw new Error("External approval evidence is not pending");
      if (input.nyxRequestId !== current.nyxRequestId || input.subjectId !== current.subjectId || input.authorizationHash !== current.authorizationHash || input.toolName !== current.toolName || input.toolCallId !== current.toolCallId) throw new Error("External approval decision correlation mismatch");
      return await mutatePostgresDecisionLease(client, getByOwner, input, { external_decision: input.decision, external_decision_channel: input.channel ?? "unknown", external_decided_at: toIsoString(input.decidedAt), next_attempt_at: null, last_error_code: null, last_http_status: null, lease_owner: null, lease_expires_at: null });
    }
  };
}

function postgresExternalApprovalSelectSql(): string {
  return `SELECT ${postgresExternalApprovalColumnsSql()} FROM external_approval_deliveries`;
}

function postgresExternalApprovalColumnsSql(): string {
  return `id, approval_id AS "approvalId", tx_intent_id AS "txIntentId", owner_nyx_user_id AS "ownerNyxUserId", provider, subject_type AS "subjectType", subject_id AS "subjectId", authorization_hash AS "authorizationHash", operation, payload_hash AS "payloadHash", projection_version AS "projectionVersion", projection_json AS "projectionJson", projection_hash AS "projectionHash", tool_name AS "toolName", tool_call_id AS "toolCallId", status, nyx_request_id AS "nyxRequestId", external_expires_at AS "externalExpiresAt", external_decision AS "externalDecision", external_decision_channel AS "externalDecisionChannel", external_decided_at AS "externalDecidedAt", lease_owner AS "leaseOwner", lease_expires_at AS "leaseExpiresAt", lease_version AS "leaseVersion", attempt_count AS "attemptCount", next_attempt_at AS "nextAttemptAt", last_error_code AS "lastErrorCode", last_http_status AS "lastHttpStatus", last_checked_at AS "lastCheckedAt", local_expires_at AS "localExpiresAt", created_at AS "createdAt", updated_at AS "updatedAt"`;
}

function normalizePostgresExternalApprovalInput(input: CreateExternalApprovalDeliveryInput): ExternalApprovalDelivery {
  const now = toIsoString(input.updatedAt);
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
    createdAt: toIsoString(input.createdAt),
    updatedAt: now
  };
}

function toExternalValues(row: ExternalApprovalDelivery): unknown[] {
  return [row.id, row.approvalId, row.txIntentId, row.ownerNyxUserId, row.provider, row.subjectType, row.subjectId, row.authorizationHash, row.operation, row.payloadHash, row.projectionVersion, row.projectionJson, row.projectionHash, row.toolName, row.toolCallId, row.status, row.nyxRequestId, row.externalExpiresAt, row.externalDecision, row.externalDecisionChannel, row.externalDecidedAt, row.leaseOwner, row.leaseExpiresAt, row.leaseVersion, row.attemptCount, row.nextAttemptAt, row.lastErrorCode, row.lastHttpStatus, row.lastCheckedAt, row.localExpiresAt, row.createdAt, row.updatedAt];
}

async function assertPostgresPersistedApprovalBinding(
  client: PostgresQueryClient,
  row: ExternalApprovalDelivery
): Promise<void> {
  const intent = await queryOne<{
    ownerNyxUserId: string;
    payloadHash: string;
    operation: string;
    chainId: string;
    riskLevel: string;
    status: string;
    expiresAt: string;
  }>(
    client,
    `SELECT owner_nyx_user_id AS "ownerNyxUserId", payload_hash AS "payloadHash", operation,
            chain_id AS "chainId", risk_level AS "riskLevel", status, expires_at AS "expiresAt"
       FROM tx_intents WHERE id = $1`,
    [row.txIntentId]
  );
  const approval = await queryOne<{
    ownerNyxUserId: string;
    txIntentId: string;
    provider: string;
    status: string;
    expiresAt: string;
  }>(
    client,
    `SELECT approver_nyx_user_id AS "ownerNyxUserId", tx_intent_id AS "txIntentId",
            provider, status, expires_at AS "expiresAt"
       FROM approval_events WHERE id = $1`,
    [row.approvalId]
  );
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

async function mutatePostgresDecisionLease(
  client: PostgresQueryClient,
  getByOwner: (owner: string, id: string) => Promise<ExternalApprovalDelivery | undefined>,
  input: ExternalApprovalLeaseInput,
  fields: Record<string, unknown>
): Promise<ExternalApprovalDelivery> {
  const now = toIsoString(input.checkedAt ?? new Date());
  const current = await getByOwner(input.ownerNyxUserId, input.deliveryId);
  if (!hasPostgresCurrentLease(current, input, now) || current.status !== "DELIVERED" || current.externalDecision !== "PENDING") {
    throw new Error("External approval decision lease is not current");
  }
  const entries = Object.entries({ ...fields, last_checked_at: fields.last_checked_at ?? now, updated_at: now });
  const values = entries.map(([, value]) => value);
  const assignments = entries.map(([key], index) => `${key} = $${index + 1}`).join(", ");
  values.push(input.deliveryId, input.ownerNyxUserId, input.leaseOwner, input.leaseVersion, now);
  const result = await client.query<{ id: string }>(`UPDATE external_approval_deliveries SET ${assignments} WHERE id = $${values.length - 4} AND owner_nyx_user_id = $${values.length - 3} AND status = 'DELIVERED' AND external_decision = 'PENDING' AND lease_owner = $${values.length - 2} AND lease_version = $${values.length - 1} AND lease_expires_at > $${values.length} RETURNING id`, values);
  if ((result.rowCount ?? result.rows.length) !== 1) throw new Error("External approval decision lease transition lost");
  const updated = await getByOwner(input.ownerNyxUserId, input.deliveryId);
  if (!updated) throw new Error("External approval delivery disappeared after decision transition");
  return updated;
}

function assertPostgresClaimInput(
  input: ClaimExternalApprovalDeliveryInput,
  now: string,
  leaseExpiresAt: string
): void {
  if (!input.leaseOwner || !input.ownerNyxUserId || new Date(leaseExpiresAt).getTime() <= new Date(now).getTime()) {
    throw new Error("External approval lease is invalid");
  }
}

function hasPostgresCurrentLease(
  current: ExternalApprovalDelivery | undefined,
  input: ExternalApprovalLeaseInput,
  now: string
): current is ExternalApprovalDelivery {
  return current !== undefined && current.leaseOwner === input.leaseOwner && current.leaseVersion === input.leaseVersion && current.leaseExpiresAt !== null && new Date(current.leaseExpiresAt).getTime() > new Date(now).getTime();
}

function normalizeExternalErrorCode(value: string): string {
  if (!/^[A-Z0-9_.:-]{1,96}$/u.test(value)) throw new Error("External approval error code is invalid");
  return value;
}

function normalizeExternalHttpStatus(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value < 100 || value > 599) throw new Error("External approval HTTP status is invalid");
  return value;
}

function isUniquePostgresError(error: unknown): boolean { return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "23505"; }

export function createPostgresWalletProvisionRepository(
  client: PostgresQueryClient
): WalletProvisionRepository {
  return {
    async create(input) {
      const row = toWalletProvisionRow(input);
      await insertPostgresWalletProvision(client, row);
      const created = await this.getByOwner(row.ownerNyxUserId, row.id);
      if (created === undefined) {
        throw new Error("Wallet provision insert did not return a persisted row");
      }
      return created;
    },

    async createOrIgnore(input) {
      const row = toWalletProvisionRow(input);
      const result = await insertPostgresWalletProvision(client, row, true);
      if ((result.rowCount ?? result.rows.length) === 0) {
        return undefined;
      }
      return await this.getByOwner(row.ownerNyxUserId, row.id);
    },

    async getByOwner(ownerNyxUserId, provisionId) {
      return await queryOne<WalletProvision>(
        client,
        `${walletProvisionSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`,
        [normalizeRequiredText("ownerNyxUserId", ownerNyxUserId), normalizeRequiredText("provisionId", provisionId)]
      );
    },

    async getByOwnerForUpdate(ownerNyxUserId, provisionId) {
      return await queryOne<WalletProvision>(
        client,
        `${walletProvisionSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2 FOR UPDATE`,
        [normalizeRequiredText("ownerNyxUserId", ownerNyxUserId), normalizeRequiredText("provisionId", provisionId)]
      );
    },

    async findByIdempotencyKey(ownerNyxUserId, idempotencyKey) {
      return await queryOne<WalletProvision>(
        client,
        `${walletProvisionSelectSql()} WHERE owner_nyx_user_id = $1 AND idempotency_key = $2`,
        [
          normalizeRequiredText("ownerNyxUserId", ownerNyxUserId),
          normalizeRequiredText("idempotencyKey", idempotencyKey)
        ]
      );
    },

    async transition(ownerNyxUserId, provisionId, input) {
      ownerNyxUserId = normalizeRequiredText("ownerNyxUserId", ownerNyxUserId);
      provisionId = normalizeRequiredText("provisionId", provisionId);
      const expectedStatuses = uniqueRequiredValues(input.expectedStatuses, "Wallet provision expected statuses");
      assertWalletProvisionTransition(expectedStatuses, input);
      const values: unknown[] = [input.status, toIsoString(input.updatedAt ?? new Date())];
      const assignments = ["status = $1", "updated_at = $2"];
      appendPostgresAssignment(assignments, values, "wallet_id", input, "walletId");
      appendPostgresAssignment(assignments, values, "provider_ref", input, "providerRef");
      appendPostgresAssignment(assignments, values, "masked_identifier", input, "maskedIdentifier");
      appendPostgresAssignment(assignments, values, "error_code", input, "errorCode");
      values.push(ownerNyxUserId, provisionId, expectedStatuses);
      const ownerIndex = values.length - 2;
      const idIndex = values.length - 1;
      const statusesIndex = values.length;
      const predicates = [
        `owner_nyx_user_id = $${ownerIndex}`,
        `id = $${idIndex}`,
        `status = ANY($${statusesIndex}::text[])`
      ];
      if (input.status === "ACTIVE") {
        values.push(input.walletId);
        predicates.push(`EXISTS (
          SELECT 1
            FROM wallet_profiles AS linked_wallet
            JOIN wallet_provisions AS target_provision
              ON target_provision.owner_nyx_user_id = $${ownerIndex}
             AND target_provision.id = $${idIndex}
             AND target_provision.wallet_type = linked_wallet.wallet_type
           WHERE linked_wallet.id = $${values.length}
             AND linked_wallet.owner_nyx_user_id = $${ownerIndex}
        )`);
      }
      if (input.expectedProviderRef !== undefined) {
        values.push(input.expectedProviderRef);
        predicates.push(`provider_ref = $${values.length}`);
      }
      const result = await client.query<{ id: string }>(
        `UPDATE wallet_provisions
            SET ${assignments.join(", ")}
          WHERE ${predicates.join(" AND ")}
          RETURNING id`,
        values
      );
      const current = await this.getByOwner(ownerNyxUserId, provisionId);
      return transitionResult("provision", result, current);
    },

    async listRecoverable(input) {
      const statuses = uniqueValues(input.statuses);
      const limit = normalizeRecoveryLimit("Wallet provision", input.limit);
      if (statuses.length === 0) {
        return [];
      }
      const result = await client.query<WalletProvision>(
        `${walletProvisionSelectSql()}
          WHERE status = ANY($1::text[])
          ORDER BY updated_at ASC, created_at ASC, id ASC
          LIMIT $2`,
        [statuses, limit]
      );
      return result.rows;
    }
  };
}

export function createPostgresCaAuthSessionRepository(
  client: PostgresQueryClient
): CaAuthSessionRepository {
  return {
    async create(input) {
      await assertPostgresCaAuthTarget(client, input);
      const row = toCaAuthSessionRow(input);
      await client.query(
        `INSERT INTO ca_auth_sessions (
          id, owner_nyx_user_id, purpose, target_id, wallet_id, chain_id, payload_hash,
          idempotency_key, provider_session_ref, status, required_proofs, accepted_proofs,
          masked_guardians_json, expires_at, consumed_at, error_code, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
        )`,
        [
          row.id,
          row.ownerNyxUserId,
          row.purpose,
          row.targetId,
          row.walletId,
          row.chainId,
          row.payloadHash,
          row.idempotencyKey,
          row.providerSessionRef,
          row.status,
          row.requiredProofs,
          row.acceptedProofs,
          row.maskedGuardiansJson,
          row.expiresAt,
          row.consumedAt,
          row.errorCode,
          row.createdAt,
          row.updatedAt
        ]
      );
      const created = await this.getByOwner(row.ownerNyxUserId, row.id);
      if (created === undefined) {
        throw new Error("CA auth session insert did not return a persisted row");
      }
      return created;
    },

    async getByOwner(ownerNyxUserId, sessionId) {
      return await queryOne<CaAuthSession>(
        client,
        `${caAuthSessionSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`,
        [normalizeRequiredText("ownerNyxUserId", ownerNyxUserId), normalizeRequiredText("sessionId", sessionId)]
      );
    },

    async findByIdempotencyKey(ownerNyxUserId, idempotencyKey) {
      return await queryOne<CaAuthSession>(
        client,
        `${caAuthSessionSelectSql()} WHERE owner_nyx_user_id = $1 AND idempotency_key = $2`,
        [
          normalizeRequiredText("ownerNyxUserId", ownerNyxUserId),
          normalizeRequiredText("idempotencyKey", idempotencyKey)
        ]
      );
    },

    async findByTarget(ownerNyxUserId, purpose, targetId) {
      return await queryOne<CaAuthSession>(
        client,
        `${caAuthSessionSelectSql()}
          WHERE owner_nyx_user_id = $1 AND purpose = $2 AND target_id = $3
          ORDER BY updated_at DESC, created_at DESC
          LIMIT 1`,
        [
          normalizeRequiredText("ownerNyxUserId", ownerNyxUserId),
          purpose,
          normalizeRequiredText("targetId", targetId)
        ]
      );
    },

    async transition(ownerNyxUserId, sessionId, input) {
      ownerNyxUserId = normalizeRequiredText("ownerNyxUserId", ownerNyxUserId);
      sessionId = normalizeRequiredText("sessionId", sessionId);
      const expectedStatuses = uniqueRequiredValues(input.expectedStatuses, "CA auth expected statuses");
      assertCaAuthSessionTransition(expectedStatuses, input);
      const before = await this.getByOwner(ownerNyxUserId, sessionId);
      assertReadyCaAuthProofCompletion(before, input);
      const values: unknown[] = [input.status, toIsoString(input.updatedAt ?? new Date())];
      const assignments = ["status = $1", "updated_at = $2"];
      appendPostgresAssignment(assignments, values, "required_proofs", input, "requiredProofs");
      appendPostgresAssignment(assignments, values, "accepted_proofs", input, "acceptedProofs");
      appendPostgresAssignment(assignments, values, "masked_guardians_json", input, "maskedGuardiansJson");
      if ("consumedAt" in input) {
        const consumedAt = input.consumedAt;
        values.push(consumedAt === undefined || consumedAt === null ? null : toIsoString(consumedAt));
        assignments.push(`consumed_at = $${values.length}`);
      }
      appendPostgresAssignment(assignments, values, "error_code", input, "errorCode");
      values.push(ownerNyxUserId, sessionId, expectedStatuses);
      const result = await client.query<{ id: string }>(
        `UPDATE ca_auth_sessions
            SET ${assignments.join(", ")}
          WHERE owner_nyx_user_id = $${values.length - 2}
            AND id = $${values.length - 1}
            AND status = ANY($${values.length}::text[])
          RETURNING id`,
        values
      );
      const current = await this.getByOwner(ownerNyxUserId, sessionId);
      return transitionResult("session", result, current);
    },

    async listRecoverable(input) {
      const statuses = uniqueValues(input.statuses);
      const limit = normalizeRecoveryLimit("CA auth", input.limit);
      if (statuses.length === 0) {
        return [];
      }
      const result = await client.query<CaAuthSession>(
        `${caAuthSessionSelectSql()}
          WHERE status = ANY($1::text[])
          ORDER BY updated_at ASC, created_at ASC, id ASC
          LIMIT $2`,
        [statuses, limit]
      );
      return result.rows;
    }
  };
}

export function createPostgresTxDispatchRepository(client: PostgresQueryClient): TxDispatchRepository {
  return {
    async create(input) {
      await assertPostgresDispatchTarget(client, input);
      const row = toTxDispatchRow(input);
      await insertPostgresTxDispatch(client, row);
      const created = await this.getByOwner(row.ownerNyxUserId, row.prepareId);
      if (created === undefined) {
        throw new Error("Transaction dispatch insert did not return a persisted row");
      }
      return created;
    },

    async createOrIgnore(input) {
      await assertPostgresDispatchTarget(client, input);
      const row = toTxDispatchRow(input);
      const result = await insertPostgresTxDispatch(client, row, true);
      if ((result.rowCount ?? result.rows.length) === 0) {
        return undefined;
      }
      return await this.getByOwner(row.ownerNyxUserId, row.prepareId);
    },

    async getByOwner(ownerNyxUserId, prepareId) {
      return await queryOne<TxDispatch>(
        client,
        `${txDispatchSelectSql()} WHERE owner_nyx_user_id = $1 AND prepare_id = $2`,
        [normalizeRequiredText("ownerNyxUserId", ownerNyxUserId), normalizeRequiredText("prepareId", prepareId)]
      );
    },

    async getByWorkerDispatchRef(ownerNyxUserId, workerDispatchRef) {
      return await queryOne<TxDispatch>(
        client,
        `${txDispatchSelectSql()} WHERE owner_nyx_user_id = $1 AND worker_dispatch_ref = $2`,
        [
          normalizeRequiredText("ownerNyxUserId", ownerNyxUserId),
          normalizeRequiredText("workerDispatchRef", workerDispatchRef)
        ]
      );
    },

    async transition(ownerNyxUserId, prepareId, input) {
      ownerNyxUserId = normalizeRequiredText("ownerNyxUserId", ownerNyxUserId);
      prepareId = normalizeRequiredText("prepareId", prepareId);
      const expectedStates = uniqueRequiredValues(input.expectedStates, "Transaction dispatch expected states");
      assertTxDispatchTransition(expectedStates, input);
      const values: unknown[] = [input.state, toIsoString(input.updatedAt ?? new Date())];
      const assignments = ["state = $1", "updated_at = $2"];
      appendPostgresAssignment(assignments, values, "tx_id", input, "txId");
      if ("signedDigest" in input) {
        values.push(input.signedDigest === null || input.signedDigest === undefined ? null : input.signedDigest.toLowerCase());
        assignments.push(`signed_digest = $${values.length}`);
      }
      appendPostgresAssignment(assignments, values, "attempt_count", input, "attemptCount");
      appendPostgresAssignment(assignments, values, "last_error_code", input, "lastErrorCode");
      appendPostgresTimestampAssignment(assignments, values, "signed_at", input.signedAt, "signedAt" in input);
      appendPostgresTimestampAssignment(
        assignments,
        values,
        "submitted_at",
        input.submittedAt,
        "submittedAt" in input
      );
      values.push(ownerNyxUserId, prepareId, expectedStates);
      const result = await client.query<{ prepareId: string }>(
        `UPDATE tx_dispatches
            SET ${assignments.join(", ")}
          WHERE owner_nyx_user_id = $${values.length - 2}
            AND prepare_id = $${values.length - 1}
            AND state = ANY($${values.length}::text[])
          RETURNING prepare_id AS "prepareId"`,
        values
      );
      const current = await this.getByOwner(ownerNyxUserId, prepareId);
      return transitionResult("dispatch", result, current);
    },

    async listRecoverable(input) {
      const states = uniqueValues(input.states);
      const limit = normalizeRecoveryLimit("Transaction dispatch", input.limit);
      if (states.length === 0) {
        return [];
      }
      const result = await client.query<TxDispatch>(
        `${txDispatchSelectSql()}
          WHERE state = ANY($1::text[])
          ORDER BY updated_at ASC, claimed_at ASC, prepare_id ASC
          LIMIT $2`,
        [states, limit]
      );
      return result.rows;
    },

    async countByState(state) {
      const result = await client.query<{ count: number }>(
        "SELECT COUNT(*)::integer AS count FROM tx_dispatches WHERE state = $1",
        [state]
      );
      return result.rows[0]?.count ?? 0;
    }
  };
}

function createPostgresAuditEventRepository(client: PostgresQueryClient): AuditEventRepository {
  return {
    async create(input) {
      if (input.status.trim().length === 0) {
        throw new Error("Audit event status must not be empty");
      }
      if (input.requestHash !== undefined && input.requestHash !== null) {
        assertSha256Hash("request_hash", input.requestHash);
      }
      if (input.responseHash !== undefined && input.responseHash !== null) {
        assertSha256Hash("response_hash", input.responseHash);
      }

      await client.query(
        `INSERT INTO audit_events (
          id, trace_id, nyx_user_id, agent_id, operation_id, request_hash, response_hash,
          wallet_id, chain_id, approval_id, tx_id, risk_level, status, error_code, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          input.id,
          input.traceId,
          input.nyxUserId ?? null,
          input.agentId ?? null,
          input.operationId,
          input.requestHash ?? null,
          input.responseHash ?? null,
          input.walletId ?? null,
          input.chainId ?? null,
          input.approvalId ?? null,
          input.txId ?? null,
          input.riskLevel ?? null,
          input.status,
          input.errorCode ?? null,
          toIsoString(input.createdAt ?? new Date())
        ]
      );

      const created = await queryOne<AuditEvent>(client, `${auditEventSelectSql()} WHERE id = $1`, [input.id]);
      if (created === undefined) {
        throw new Error("Audit event insert did not return a persisted row");
      }

      return created;
    },

    async listForAdmin(options = {}) {
      const limit = normalizeLimit(options.limit);
      const offset = normalizeOffset(options.offset);
      const { sql, values } = buildAuditEventFilterSql(options);
      const result = await client.query<AuditEventAdminRecord>(
        `${auditEventSelectSql()}${sql} ORDER BY created_at DESC, id DESC LIMIT $${values.length + 1} OFFSET $${
          values.length + 2
        }`,
        [...values, limit, offset]
      );
      return result.rows;
    }
  };
}

function buildAuditEventFilterSql(options: AuditEventAdminListOptions): { sql: string; values: unknown[] } {
  const clauses: string[] = [];
  const values: unknown[] = [];

  if (options.status !== undefined) {
    values.push(options.status);
    clauses.push(`status = $${values.length}`);
  }
  if (options.operationId !== undefined) {
    values.push(options.operationId);
    clauses.push(`operation_id = $${values.length}`);
  }
  if (options.walletId !== undefined) {
    values.push(options.walletId);
    clauses.push(`wallet_id = $${values.length}`);
  }

  return {
    sql: clauses.length === 0 ? " " : ` WHERE ${clauses.join(" AND ")} `,
    values
  };
}

function toPoolConfig(config: PostgresDatabaseConfig): pg.PoolConfig {
  const poolConfig: pg.PoolConfig = {
    max: config.maxPoolSize,
    statement_timeout: config.statementTimeoutMs
  };

  if (config.connectionString !== undefined) {
    poolConfig.connectionString = config.connectionString;
  } else {
    poolConfig.host = config.host;
    poolConfig.port = config.port ?? 5432;
    poolConfig.database = config.database;
    poolConfig.user = config.user;
    if (config.password !== undefined) {
      poolConfig.password = config.password;
    }
  }

  if (config.sslMode === "disable") {
    poolConfig.ssl = false;
  } else if (config.sslMode === "require") {
    poolConfig.ssl = { rejectUnauthorized: true };
  }

  return poolConfig;
}

async function updateTxIntentStatus(
  client: PostgresQueryClient,
  ownerNyxUserId: string,
  intentId: string,
  input: UpdateTxIntentStatusInput
): Promise<void> {
  const assignments = ["status = $3", "updated_at = $4"];
  const values: unknown[] = [ownerNyxUserId, intentId, input.status, toIsoString(input.updatedAt ?? new Date())];

  if ("txId" in input) {
    values.push(input.txId ?? null);
    assignments.push(`tx_id = $${values.length}`);
  }
  if ("errorCode" in input) {
    values.push(input.errorCode ?? null);
    assignments.push(`error_code = $${values.length}`);
  }
  if ("errorMessage" in input) {
    values.push(input.errorMessage ?? null);
    assignments.push(`error_message = $${values.length}`);
  }

  await client.query(
    `UPDATE tx_intents
        SET ${assignments.join(", ")}
      WHERE owner_nyx_user_id = $1 AND id = $2`,
    values
  );
}

async function updateTxIntentStatusIfCurrent(
  client: PostgresQueryClient,
  ownerNyxUserId: string,
  intentId: string,
  input: UpdateTxIntentStatusIfCurrentInput
): Promise<TxIntentTransitionResult> {
  const expectedStatuses = input.expectedStatuses.filter(
    (status, index) => input.expectedStatuses.indexOf(status) === index
  );
  if (expectedStatuses.length === 0) {
    throw new Error("Tx intent transition requires at least one expected status");
  }
  const assignments = ["status = $3", "updated_at = $4"];
  const values: unknown[] = [ownerNyxUserId, intentId, input.status, toIsoString(input.updatedAt ?? new Date())];
  if ("txId" in input) {
    values.push(input.txId ?? null);
    assignments.push(`tx_id = $${values.length}`);
  }
  if ("errorCode" in input) {
    values.push(input.errorCode ?? null);
    assignments.push(`error_code = $${values.length}`);
  }
  if ("errorMessage" in input) {
    values.push(input.errorMessage ?? null);
    assignments.push(`error_message = $${values.length}`);
  }
  values.push(expectedStatuses);
  const result = await client.query<{ id: string }>(
    `UPDATE tx_intents
        SET ${assignments.join(", ")}
      WHERE owner_nyx_user_id = $1
        AND id = $2
        AND status = ANY($${values.length}::text[])
      RETURNING id`,
    values
  );
  const current = await queryOne<TxIntent>(
    client,
    `${txIntentSelectSql()} WHERE owner_nyx_user_id = $1 AND id = $2`,
    [ownerNyxUserId, intentId]
  );
  if (current === undefined) {
    return { outcome: "NOT_FOUND" };
  }
  if ((result.rowCount ?? result.rows.length) === 0) {
    return { outcome: "STATE_MISMATCH", intent: current };
  }
  return { outcome: "UPDATED", intent: current };
}

async function updateApprovalStatus(
  client: PostgresQueryClient,
  id: string,
  status: ApprovalTerminalStatus,
  decidedAt: Date | string
): Promise<void> {
  const decidedAtIso = toIsoString(decidedAt);
  await client.query(
    `UPDATE approval_events
        SET status = $2,
            approved_at = $3,
            denied_at = $4
      WHERE id = $1 AND status = 'PENDING'`,
    [id, status, status === "APPROVED" ? decidedAtIso : null, status === "DENIED" ? decidedAtIso : null]
  );
}

async function assertWalletBelongsToOwner(
  client: PostgresQueryClient,
  ownerNyxUserId: string,
  walletId: string
): Promise<TxIntentWalletMetadata> {
  const wallet = await queryOne<TxIntentWalletMetadata>(
    client,
    `SELECT
      id,
      wallet_type AS "walletType",
      base_address AS "baseAddress",
      aelf_address AS "aelfAddress",
      tdvv_address AS "tdvvAddress",
      ca_hash AS "caHash",
      ca_address AS "caAddress"
    FROM wallet_profiles
    WHERE owner_nyx_user_id = $1 AND id = $2`,
    [ownerNyxUserId, walletId]
  );

  if (wallet === undefined) {
    throw new Error("Wallet profile not found for owner");
  }

  return wallet;
}

async function queryOne<Row>(
  client: PostgresQueryClient,
  text: string,
  values: readonly unknown[]
): Promise<Row | undefined> {
  const result = await client.query<Row>(text, values);
  return result.rows[0];
}

async function insertPostgresTxIntent(
  client: PostgresQueryClient,
  input: CreateTxIntentInput,
  ignoreUniqueConflict = false
): Promise<PostgresQueryResult<{ id: string }>> {
  const createdAt = toIsoString(input.createdAt ?? new Date());
  return await client.query<{ id: string }>(
    `INSERT INTO tx_intents (
      id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, to_address,
      symbol, human_amount, raw_amount, memo, payload_hash, idempotency_key, status,
      risk_level, estimated_fee_json, domain_kind, workflow_id, workflow_stage,
      domain_payload_json, provider_snapshot_json, summary_json, approval_id, expires_at,
      tx_id, error_code, error_message, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
      $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24,
      $25, $26, $27, $28, $29
    )
    ${ignoreUniqueConflict ? "ON CONFLICT DO NOTHING" : ""}
    RETURNING id`,
    [
      input.id,
      input.ownerNyxUserId,
      input.walletId,
      input.operation,
      input.chainId,
      input.fromAddress,
      input.toAddress ?? null,
      input.symbol ?? null,
      input.humanAmount ?? null,
      input.rawAmount ?? null,
      input.memo ?? null,
      input.payloadHash,
      input.idempotencyKey ?? null,
      input.status,
      input.riskLevel,
      input.estimatedFeeJson ?? null,
      input.domainKind ?? null,
      input.workflowId ?? null,
      input.workflowStage ?? null,
      input.domainPayloadJson ?? null,
      input.providerSnapshotJson ?? null,
      input.summaryJson ?? null,
      input.approvalId ?? null,
      toIsoString(input.expiresAt),
      input.txId ?? null,
      input.errorCode ?? null,
      input.errorMessage ?? null,
      createdAt,
      toIsoString(input.updatedAt ?? createdAt)
    ]
  );
}

async function insertPostgresWalletProvision(
  client: PostgresQueryClient,
  row: ReturnType<typeof toWalletProvisionRow>,
  ignoreOwnerIdempotencyConflict = false
): Promise<PostgresQueryResult<{ id: string }>> {
  return await client.query<{ id: string }>(
    `INSERT INTO wallet_provisions (
      id, owner_nyx_user_id, wallet_type, label, idempotency_key, payload_hash, status,
      wallet_id, provider_ref, masked_identifier, error_code, expires_at, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
    ${ignoreOwnerIdempotencyConflict ? "ON CONFLICT (owner_nyx_user_id, idempotency_key) DO NOTHING" : ""}
    RETURNING id`,
    [
      row.id,
      row.ownerNyxUserId,
      row.walletType,
      row.label,
      row.idempotencyKey,
      row.payloadHash,
      row.status,
      row.walletId,
      row.providerRef,
      row.maskedIdentifier,
      row.errorCode,
      row.expiresAt,
      row.createdAt,
      row.updatedAt
    ]
  );
}

async function insertPostgresTxDispatch(
  client: PostgresQueryClient,
  row: ReturnType<typeof toTxDispatchRow>,
  ignoreUniqueConflict = false
): Promise<PostgresQueryResult<{ prepareId: string }>> {
  return await client.query<{ prepareId: string }>(
    `INSERT INTO tx_dispatches (
      prepare_id, owner_nyx_user_id, wallet_id, wallet_type, operation, chain_id, payload_hash,
      state, worker_dispatch_ref, tx_id, signed_digest, attempt_count, last_error_code,
      claimed_at, signed_at, submitted_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
    )
    ${ignoreUniqueConflict ? "ON CONFLICT DO NOTHING" : ""}
    RETURNING prepare_id AS "prepareId"`,
    [
      row.prepareId,
      row.ownerNyxUserId,
      row.walletId,
      row.walletType,
      row.operation,
      row.chainId,
      row.payloadHash,
      row.state,
      row.workerDispatchRef,
      row.txId,
      row.signedDigest,
      row.attemptCount,
      row.lastErrorCode,
      row.claimedAt,
      row.signedAt,
      row.submittedAt,
      row.updatedAt
    ]
  );
}

async function assertPostgresCaAuthTarget(
  client: PostgresQueryClient,
  input: CreateCaAuthSessionInput
): Promise<void> {
  if (input.purpose === "WALLET_CREATE") {
    const provision = await queryOne<{ walletType: string; payloadHash: string }>(
      client,
      `SELECT wallet_type AS "walletType", payload_hash AS "payloadHash"
         FROM wallet_provisions
        WHERE owner_nyx_user_id = $1 AND id = $2`,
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

  const intent = await queryOne<{ walletId: string; walletType: string; chainId: string; payloadHash: string }>(
    client,
    `SELECT i.wallet_id AS "walletId", w.wallet_type AS "walletType",
            i.chain_id AS "chainId", i.payload_hash AS "payloadHash"
       FROM tx_intents i
       JOIN wallet_profiles w ON w.id = i.wallet_id AND w.owner_nyx_user_id = i.owner_nyx_user_id
      WHERE i.owner_nyx_user_id = $1 AND i.id = $2`,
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

async function assertPostgresDispatchTarget(
  client: PostgresQueryClient,
  input: CreateTxDispatchInput
): Promise<void> {
  const target = await queryOne<{
    walletId: string;
    walletType: string;
    operation: string;
    chainId: string;
    payloadHash: string;
    status: string;
  }>(
    client,
    `SELECT i.wallet_id AS "walletId", w.wallet_type AS "walletType", i.operation,
            i.chain_id AS "chainId", i.payload_hash AS "payloadHash", i.status
       FROM tx_intents i
       JOIN wallet_profiles w ON w.id = i.wallet_id AND w.owner_nyx_user_id = i.owner_nyx_user_id
      WHERE i.owner_nyx_user_id = $1 AND i.id = $2`,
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

function appendPostgresAssignment<Input extends object, Key extends keyof Input>(
  assignments: string[],
  values: unknown[],
  columnName: string,
  input: Input,
  key: Key
): void {
  if (key in input) {
    values.push(input[key] ?? null);
    assignments.push(`${columnName} = $${values.length}`);
  }
}

function appendPostgresTimestampAssignment(
  assignments: string[],
  values: unknown[],
  columnName: string,
  value: Date | string | null | undefined,
  present: boolean
): void {
  if (!present) {
    return;
  }
  values.push(value === undefined || value === null ? null : toIsoString(value));
  assignments.push(`${columnName} = $${values.length}`);
}

function uniqueValues<Value>(values: readonly Value[]): Value[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

function uniqueRequiredValues<Value>(values: readonly Value[], context: string): Value[] {
  const normalized = uniqueValues(values);
  if (normalized.length === 0) {
    throw new Error(`${context} must not be empty`);
  }
  return normalized;
}

function normalizeRecoveryLimit(context: string, value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error(`${context} recovery limit must be an integer between 1 and 100`);
  }
  return value;
}

function transitionResult(
  kind: "provision",
  result: PostgresQueryResult<unknown>,
  current: WalletProvision | undefined
): WalletProvisionTransitionResult;
function transitionResult(
  kind: "session",
  result: PostgresQueryResult<unknown>,
  current: CaAuthSession | undefined
): CaAuthSessionTransitionResult;
function transitionResult(
  kind: "dispatch",
  result: PostgresQueryResult<unknown>,
  current: TxDispatch | undefined
): TxDispatchTransitionResult;
function transitionResult(
  kind: "provision" | "session" | "dispatch",
  result: PostgresQueryResult<unknown>,
  current: WalletProvision | CaAuthSession | TxDispatch | undefined
): WalletProvisionTransitionResult | CaAuthSessionTransitionResult | TxDispatchTransitionResult {
  if (current === undefined) {
    return { outcome: "NOT_FOUND" };
  }
  const updated = (result.rowCount ?? result.rows.length) > 0;
  if (kind === "provision") {
    const provision = current as WalletProvision;
    return updated ? { outcome: "UPDATED", provision } : { outcome: "STATE_MISMATCH", provision };
  }
  if (kind === "session") {
    const session = current as CaAuthSession;
    return updated ? { outcome: "UPDATED", session } : { outcome: "STATE_MISMATCH", session };
  }
  const dispatch = current as TxDispatch;
  return updated ? { outcome: "UPDATED", dispatch } : { outcome: "STATE_MISMATCH", dispatch };
}

function walletProvisionSelectSql(): string {
  return `SELECT
    id,
    owner_nyx_user_id AS "ownerNyxUserId",
    wallet_type AS "walletType",
    label,
    idempotency_key AS "idempotencyKey",
    payload_hash AS "payloadHash",
    status,
    wallet_id AS "walletId",
    provider_ref AS "providerRef",
    masked_identifier AS "maskedIdentifier",
    error_code AS "errorCode",
    expires_at AS "expiresAt",
    created_at AS "createdAt",
    updated_at AS "updatedAt"
  FROM wallet_provisions`;
}

function caAuthSessionSelectSql(): string {
  return `SELECT
    id,
    owner_nyx_user_id AS "ownerNyxUserId",
    purpose,
    target_id AS "targetId",
    wallet_id AS "walletId",
    chain_id AS "chainId",
    payload_hash AS "payloadHash",
    idempotency_key AS "idempotencyKey",
    provider_session_ref AS "providerSessionRef",
    status,
    required_proofs AS "requiredProofs",
    accepted_proofs AS "acceptedProofs",
    masked_guardians_json AS "maskedGuardiansJson",
    expires_at AS "expiresAt",
    consumed_at AS "consumedAt",
    error_code AS "errorCode",
    created_at AS "createdAt",
    updated_at AS "updatedAt"
  FROM ca_auth_sessions`;
}

function txDispatchSelectSql(): string {
  return `SELECT
    prepare_id AS "prepareId",
    owner_nyx_user_id AS "ownerNyxUserId",
    wallet_id AS "walletId",
    wallet_type AS "walletType",
    operation,
    chain_id AS "chainId",
    payload_hash AS "payloadHash",
    state,
    worker_dispatch_ref AS "workerDispatchRef",
    tx_id AS "txId",
    signed_digest AS "signedDigest",
    attempt_count AS "attemptCount",
    last_error_code AS "lastErrorCode",
    claimed_at AS "claimedAt",
    signed_at AS "signedAt",
    submitted_at AS "submittedAt",
    updated_at AS "updatedAt"
  FROM tx_dispatches`;
}

function walletSelectSql(): string {
  return `SELECT
    id,
    owner_nyx_user_id AS "ownerNyxUserId",
    wallet_type AS "walletType",
    label,
    base_address AS "baseAddress",
    aelf_address AS "aelfAddress",
    tdvv_address AS "tdvvAddress",
    ca_hash AS "caHash",
    ca_address AS "caAddress",
    storage_ref AS "storageRef",
    active,
    created_at AS "createdAt",
    updated_at AS "updatedAt"
  FROM wallet_profiles`;
}

function txIntentSelectSql(): string {
  return `SELECT
    id,
    owner_nyx_user_id AS "ownerNyxUserId",
    wallet_id AS "walletId",
    operation,
    chain_id AS "chainId",
    from_address AS "fromAddress",
    to_address AS "toAddress",
    symbol,
    human_amount AS "humanAmount",
    raw_amount AS "rawAmount",
    memo,
    payload_hash AS "payloadHash",
    idempotency_key AS "idempotencyKey",
    status,
    risk_level AS "riskLevel",
    estimated_fee_json AS "estimatedFeeJson",
    domain_kind AS "domainKind",
    workflow_id AS "workflowId",
    workflow_stage AS "workflowStage",
    domain_payload_json AS "domainPayloadJson",
    provider_snapshot_json AS "providerSnapshotJson",
    summary_json AS "summaryJson",
    approval_id AS "approvalId",
    expires_at AS "expiresAt",
    tx_id AS "txId",
    error_code AS "errorCode",
    error_message AS "errorMessage",
    created_at AS "createdAt",
    updated_at AS "updatedAt"
  FROM tx_intents`;
}

function approvalEventSelectSql(): string {
  return `SELECT
    id,
    tx_intent_id AS "txIntentId",
    approver_nyx_user_id AS "approverNyxUserId",
    provider,
    channel,
    status,
    approved_at AS "approvedAt",
    denied_at AS "deniedAt",
    expires_at AS "expiresAt",
    created_at AS "createdAt"
  FROM approval_events`;
}

function auditEventSelectSql(): string {
  return `SELECT
    id,
    trace_id AS "traceId",
    nyx_user_id AS "nyxUserId",
    agent_id AS "agentId",
    operation_id AS "operationId",
    request_hash AS "requestHash",
    response_hash AS "responseHash",
    wallet_id AS "walletId",
    chain_id AS "chainId",
    approval_id AS "approvalId",
    tx_id AS "txId",
    risk_level AS "riskLevel",
    status,
    error_code AS "errorCode",
    created_at AS "createdAt"
  FROM audit_events`;
}

function assertSafeStorageRef(storageRef: string): void {
  assertSafeMetadataString("storage_ref", storageRef);
}

function assertSafeMetadataString(fieldName: string, value: string): void {
  const forbiddenPatterns = [
    /private[_-]?key/iu,
    /mnemonic/iu,
    /wallet[_-]?password/iu,
    /raw[_-]?keystore/iu,
    /authorization/iu,
    /delegation[_-]?token/iu,
    /provider[_-]?secret/iu,
    /"crypto"\s*:/iu,
    /\b(?:0x)?[a-f0-9]{64}\b/iu
  ];

  if (forbiddenPatterns.some((pattern) => pattern.test(value))) {
    throw new Error(`${fieldName} must reference metadata only and must not contain raw secret material`);
  }
}

function assertSha256Hash(fieldName: string, value: string): void {
  if (!/^[a-f0-9]{64}$/iu.test(value)) {
    throw new Error(`${fieldName} must be a SHA-256 hex digest, not raw payload material`);
  }
}

function normalizeLimit(value: AuditEventAdminListOptions["limit"]): number {
  if (value === undefined) {
    return 100;
  }

  if (!Number.isInteger(value) || value < 1 || value > 500) {
    throw new Error("Audit admin list limit must be an integer between 1 and 500");
  }

  return value;
}

function normalizeOffset(value: AuditEventAdminListOptions["offset"]): number {
  if (value === undefined) {
    return 0;
  }

  if (!Number.isInteger(value) || value < 0) {
    throw new Error("Audit admin list offset must be a non-negative integer");
  }

  return value;
}

function normalizeCount(value: number | string | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }

  return typeof value === "number" ? value : Number.parseInt(value, 10);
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
