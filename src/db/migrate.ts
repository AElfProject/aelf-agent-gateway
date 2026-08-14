import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeDatabaseClient,
  createDatabaseClient,
  createSqliteRepositoryBundle,
  loadStorageBackendConfig,
  type CreateDatabaseClientOptions,
  type RepositoryBundle,
  type SqliteDatabase,
  type StorageBackendConfig
} from "./client.js";
import {
  assertNoForbiddenSecretColumnDefinitions,
  databaseTableNames,
  postgresMigrationLedgerStatement,
  postgresV030SchemaMigrationStatements,
  postgresV031ExternalApprovalMigrationStatements,
  postgresV032ExternalApprovalFencingMigrationStatements,
  postgresV033ApprovalProviderMigrationStatements,
  postgresV034TokenOperationMigrationStatements,
  postgresV035FixtureOperationMigrationStatements,
  persistedTxDispatchOperations,
  persistedTxOperations,
  schemaMigrationStatements,
  sqliteExternalApprovalDeliveriesTableSql,
  sqliteExternalApprovalDeliveryIndexStatements,
  type DatabaseColumnDefinition
} from "./schema.js";
import {
  createPostgresClient,
  createPostgresRepositoryBundle,
  type PostgresQueryClient
} from "./postgres-client.js";

const sqliteMigrationIds = [
  "0001_wp03_persistence_repositories",
  "0002_wp02_atomic_persistence_unit_of_work",
  "0003_v030_domain_intent_metadata",
  "0004_m11_external_approval_delivery",
  "0005_m11_external_approval_poll_fencing",
  "0006_m11_approval_provider_convergence",
  "0007_m11_external_approval_constraint_convergence",
  "0008_m12_token_operation_inventory",
  "0009_m18_fixture_operation_inventory"
] as const;

const postgresMigrationAdvisoryLockKey = [1095063108, 1463898704] as const;

interface PostgresSchemaMigration {
  id: string;
  prerequisiteLedgerIds: readonly string[];
  statements: readonly string[];
}

const postgresSchemaMigrationPlan = [
  {
    id: "0003_v030_domain_intent_metadata",
    // The historical baseline markers shipped together; backfill them only after full v0.3 convergence succeeds.
    prerequisiteLedgerIds: ["0001_wp03_persistence_repositories", "0002_wp02_atomic_persistence_unit_of_work"],
    statements: postgresV030SchemaMigrationStatements
  },
  {
    id: "0004_m11_external_approval_delivery",
    prerequisiteLedgerIds: [],
    statements: postgresV031ExternalApprovalMigrationStatements
  },
  {
    id: "0005_m11_external_approval_poll_fencing",
    prerequisiteLedgerIds: ["0004_m11_external_approval_delivery"],
    statements: postgresV032ExternalApprovalFencingMigrationStatements
  },
  {
    id: "0006_m11_approval_provider_convergence",
    prerequisiteLedgerIds: ["0005_m11_external_approval_poll_fencing"],
    statements: postgresV033ApprovalProviderMigrationStatements
  },
  {
    id: "0007_m11_external_approval_constraint_convergence",
    prerequisiteLedgerIds: ["0006_m11_approval_provider_convergence"],
    statements: postgresV032ExternalApprovalFencingMigrationStatements
  },
  {
    id: "0008_m12_token_operation_inventory",
    prerequisiteLedgerIds: ["0007_m11_external_approval_constraint_convergence"],
    statements: postgresV034TokenOperationMigrationStatements
  },
  {
    id: "0009_m18_fixture_operation_inventory",
    prerequisiteLedgerIds: ["0008_m12_token_operation_inventory"],
    statements: postgresV035FixtureOperationMigrationStatements
  }
] as const satisfies readonly PostgresSchemaMigration[];

export interface BootstrapRepositoryBundleOptions {
  env?: NodeJS.ProcessEnv;
  storageConfig?: StorageBackendConfig;
  sqlite?: CreateDatabaseClientOptions;
}

export async function migrateDatabase(db: SqliteDatabase): Promise<void> {
  await db.exec("PRAGMA foreign_keys = OFF");
  await db.exec("PRAGMA legacy_alter_table = ON");
  await db.exec("BEGIN");

  try {
    await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`);

    for (const statement of schemaMigrationStatements) {
      await db.exec(statement);
    }
    await migrateSqliteDomainIntentTable(db);
    await migrateSqliteDomainDispatchTable(db);
    await ensureNftCollectionTargetWorkflowIndex(db);
    await ensureTokenTargetWorkflowIndex(db);
    await ensureFixtureWorkflowOperationIndex(db);
    await ensureSqliteColumn(db, "audit_events", "approval_id", "TEXT");
    await db.exec("CREATE INDEX IF NOT EXISTS audit_events_approval_idx ON audit_events(approval_id)");
    await migrateSqliteExternalApprovalDelivery(db);

    const appliedAt = new Date().toISOString();
    for (const migrationId of sqliteMigrationIds) {
      await db.run("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)", [migrationId, appliedAt]);
    }
    await assertSqliteForeignKeyIntegrity(db);
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  } finally {
    await db.exec("PRAGMA legacy_alter_table = OFF");
    await db.exec("PRAGMA foreign_keys = ON");
  }

  await assertSqliteForeignKeyIntegrity(db);
  await assertNoForbiddenSecretColumns(db);
}

async function migrateSqliteExternalApprovalDelivery(db: SqliteDatabase): Promise<void> {
  await ensureSqliteColumn(db, "approval_events", "provider", "TEXT NOT NULL DEFAULT 'LOCAL' CHECK (provider IN ('LOCAL', 'NYXID'))");
  await db.exec("UPDATE approval_events SET provider = 'LOCAL' WHERE provider IS NULL OR provider = ''");
  const table = await db.get<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'external_approval_deliveries'"
  );
  if (table === undefined) {
    await db.exec(sqliteExternalApprovalDeliveriesTableSql);
  } else if (!isCurrentSqliteExternalApprovalTable(table.sql)) {
    await rebuildSqliteExternalApprovalDeliveryTable(db);
  }
  await ensureSqliteExternalApprovalDeliveryIndexes(db);
}

const sqliteExternalApprovalDeliveryColumns = [
  "id",
  "approval_id",
  "tx_intent_id",
  "owner_nyx_user_id",
  "provider",
  "subject_type",
  "subject_id",
  "authorization_hash",
  "operation",
  "payload_hash",
  "projection_version",
  "projection_json",
  "projection_hash",
  "tool_name",
  "tool_call_id",
  "status",
  "nyx_request_id",
  "external_expires_at",
  "external_decision",
  "external_decision_channel",
  "external_decided_at",
  "lease_owner",
  "lease_expires_at",
  "lease_version",
  "attempt_count",
  "next_attempt_at",
  "last_error_code",
  "last_http_status",
  "last_checked_at",
  "local_expires_at",
  "created_at",
  "updated_at"
] as const;

const sqliteExternalApprovalDeliveryIndexNames = [
  "external_approval_deliveries_tx_intent_idx",
  "external_approval_deliveries_nyx_request_idx",
  "external_approval_deliveries_work_idx",
  "external_approval_deliveries_owner_status_idx",
  "external_approval_deliveries_poll_work_idx",
  "external_approval_deliveries_owner_decision_idx"
] as const;

function isCurrentSqliteExternalApprovalTable(tableSql: string | null): boolean {
  if (tableSql === null) {
    return false;
  }
  const normalized = tableSql.replaceAll(/\s+/gu, " ").toLowerCase();
  return [
    "tx_intent_id text not null unique",
    "authorization_hash not glob '*[^0-9a-f]*'",
    "payload_hash not glob '*[^0-9a-f]*'",
    "projection_hash not glob '*[^0-9a-f]*'",
    "length(cast(projection_json as blob)) between 2 and 8192",
    "lease_version integer not null default 0 check (lease_version >= 0)",
    "external_decision = 'pending' and external_decided_at is null",
    "external_decision = 'pending' or status = 'delivered'",
    "last_http_status is null or last_http_status between 100 and 599"
  ].every((marker) => normalized.includes(marker));
}

async function rebuildSqliteExternalApprovalDeliveryTable(db: SqliteDatabase): Promise<void> {
  const legacyColumns = await db.all<Array<{ name: string }>>("PRAGMA table_info(external_approval_deliveries)");
  const availableColumns = new Set(legacyColumns.map((column) => column.name));
  const missingColumn = sqliteExternalApprovalDeliveryColumns.find(
    (column) => column !== "lease_version" && !availableColumns.has(column)
  );
  if (missingColumn !== undefined) {
    throw new Error(`Legacy external approval delivery table is missing required column: ${missingColumn}`);
  }

  for (const indexName of sqliteExternalApprovalDeliveryIndexNames) {
    await db.exec(`DROP INDEX IF EXISTS ${indexName}`);
  }
  await db.exec("ALTER TABLE external_approval_deliveries RENAME TO external_approval_deliveries_v031");
  await db.exec(sqliteExternalApprovalDeliveriesTableSql);
  const selectColumns = sqliteExternalApprovalDeliveryColumns.map((column) =>
    column === "lease_version" && !availableColumns.has(column) ? "0 AS lease_version" : column
  );
  await db.exec(
    `INSERT INTO external_approval_deliveries (${sqliteExternalApprovalDeliveryColumns.join(", ")})
     SELECT ${selectColumns.join(", ")} FROM external_approval_deliveries_v031`
  );
  await db.exec("DROP TABLE external_approval_deliveries_v031");
}

async function ensureSqliteExternalApprovalDeliveryIndexes(db: SqliteDatabase): Promise<void> {
  const ownerDecisionColumns = await db.all<Array<{ name: string }>>(
    "PRAGMA index_info(external_approval_deliveries_owner_decision_idx)"
  );
  const expectedOwnerDecisionColumns = ["owner_nyx_user_id", "external_decision", "updated_at"];
  if (
    ownerDecisionColumns.length > 0 &&
    (ownerDecisionColumns.length !== expectedOwnerDecisionColumns.length ||
      ownerDecisionColumns.some((column, index) => column.name !== expectedOwnerDecisionColumns[index]))
  ) {
    await db.exec("DROP INDEX external_approval_deliveries_owner_decision_idx");
  }
  for (const statement of sqliteExternalApprovalDeliveryIndexStatements) {
    await db.exec(statement);
  }
}

async function migrateSqliteDomainDispatchTable(db: SqliteDatabase): Promise<void> {
  const table = await db.get<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_dispatches'"
  );
  if (hasCompleteOperationInventory(table?.sql, persistedTxDispatchOperations)) {
    return;
  }

  await db.exec("ALTER TABLE tx_dispatches RENAME TO tx_dispatches_v020");
  await db.exec(createSqliteDomainTxDispatchesTableSql);
  const columns = [
    "prepare_id",
    "owner_nyx_user_id",
    "wallet_id",
    "wallet_type",
    "operation",
    "chain_id",
    "payload_hash",
    "state",
    "worker_dispatch_ref",
    "tx_id",
    "signed_digest",
    "attempt_count",
    "last_error_code",
    "claimed_at",
    "signed_at",
    "submitted_at",
    "updated_at"
  ] as const;
  await db.exec(
    `INSERT INTO tx_dispatches (${columns.join(", ")}) SELECT ${columns.join(", ")} FROM tx_dispatches_v020`
  );
  await db.exec("DROP TABLE tx_dispatches_v020");
  await db.exec("CREATE INDEX IF NOT EXISTS tx_dispatches_state_updated_idx ON tx_dispatches(state, updated_at)");
}

async function migrateSqliteDomainIntentTable(db: SqliteDatabase): Promise<void> {
  const table = await db.get<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
  );
  if (hasCompleteOperationInventory(table?.sql, persistedTxOperations)) {
    for (const [column, definition] of sqliteDomainIntentColumns) {
      await ensureSqliteColumn(db, "tx_intents", column, definition);
    }
    return;
  }

  const legacyColumns = await db.all<Array<{ name: string }>>("PRAGMA table_info(tx_intents)");
  const available = new Set(legacyColumns.map((column) => column.name));
  await db.exec("ALTER TABLE tx_intents RENAME TO tx_intents_v020");
  await db.exec(createSqliteDomainTxIntentsTableSql);

  const targetColumns = [
    "id",
    "owner_nyx_user_id",
    "wallet_id",
    "operation",
    "chain_id",
    "from_address",
    "to_address",
    "symbol",
    "human_amount",
    "raw_amount",
    "memo",
    "payload_hash",
    "idempotency_key",
    "status",
    "risk_level",
    "estimated_fee_json",
    "domain_kind",
    "workflow_id",
    "workflow_stage",
    "domain_payload_json",
    "provider_snapshot_json",
    "summary_json",
    "approval_id",
    "expires_at",
    "tx_id",
    "error_code",
    "error_message",
    "created_at",
    "updated_at"
  ] as const;
  const selectColumns = targetColumns.map((column) => (available.has(column) ? column : `NULL AS ${column}`));
  await db.exec(
    `INSERT INTO tx_intents (${targetColumns.join(", ")}) SELECT ${selectColumns.join(", ")} FROM tx_intents_v020`
  );
  await db.exec("DROP TABLE tx_intents_v020");
  await db.exec("CREATE INDEX IF NOT EXISTS tx_intents_owner_idx ON tx_intents(owner_nyx_user_id)");
  await db.exec("CREATE INDEX IF NOT EXISTS tx_intents_wallet_idx ON tx_intents(wallet_id)");
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_owner_idempotency_key_idx
    ON tx_intents(owner_nyx_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL`);
}

function hasCompleteOperationInventory(
  tableSql: string | null | undefined,
  operations: readonly string[]
): boolean {
  if (tableSql === null || tableSql === undefined) {
    return false;
  }
  const operationCheck = tableSql.match(
    /operation\s+text\s+not\s+null\s+check\s*\(\s*operation\s+in\s*\(([^)]*)\)\s*\)/iu
  );
  if (operationCheck?.[1] === undefined) {
    return false;
  }
  const installedOperations = [...operationCheck[1].matchAll(/'([^']+)'/gu)].map((match) => match[1]);
  return installedOperations.length === operations.length &&
    operations.every((operation) => installedOperations.includes(operation));
}

async function ensureNftCollectionTargetWorkflowIndex(db: SqliteDatabase): Promise<void> {
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_nft_collection_target_workflow_idx
    ON tx_intents(owner_nyx_user_id, workflow_id)
    WHERE operation = 'NFT_COLLECTION_CREATE' AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`);
}

async function ensureTokenTargetWorkflowIndex(db: SqliteDatabase): Promise<void> {
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_token_target_workflow_idx
    ON tx_intents(owner_nyx_user_id, workflow_id, operation)
    WHERE operation IN ('TOKEN_SEED_PURCHASE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`);
}

async function ensureFixtureWorkflowOperationIndex(db: SqliteDatabase): Promise<void> {
  await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_fixture_workflow_operation_idx
    ON tx_intents(owner_nyx_user_id, workflow_id, operation)
    WHERE operation IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE') AND workflow_id IS NOT NULL`);
}

const sqliteDomainIntentColumns = [
  ["domain_kind", "TEXT"],
  ["workflow_id", "TEXT"],
  ["workflow_stage", "TEXT"],
  ["domain_payload_json", "TEXT"],
  ["provider_snapshot_json", "TEXT"],
  ["summary_json", "TEXT"]
] as const;

const createSqliteDomainTxIntentsTableSql = `CREATE TABLE tx_intents (
  id TEXT PRIMARY KEY,
  owner_nyx_user_id TEXT NOT NULL,
  wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
  operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'APPROVE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE')),
  chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
  from_address TEXT NOT NULL,
  to_address TEXT,
  symbol TEXT,
  human_amount TEXT,
  raw_amount TEXT,
  memo TEXT,
  payload_hash TEXT NOT NULL,
  idempotency_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'DENIED', 'EXPIRED', 'SENT', 'TX_PENDING', 'CONFIRMED', 'FAILED')),
  risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')),
  estimated_fee_json TEXT,
  domain_kind TEXT,
  workflow_id TEXT,
  workflow_stage TEXT,
  domain_payload_json TEXT,
  provider_snapshot_json TEXT,
  summary_json TEXT,
  approval_id TEXT REFERENCES approval_events(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  tx_id TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((operation NOT IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL)),
  CHECK (workflow_stage IS NULL OR workflow_stage <> 'PREREQUISITE' OR workflow_id IS NOT NULL)
)`;

const createSqliteDomainTxDispatchesTableSql = `CREATE TABLE tx_dispatches (
  prepare_id TEXT PRIMARY KEY REFERENCES tx_intents(id) ON DELETE RESTRICT,
  owner_nyx_user_id TEXT NOT NULL,
  wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
  wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
  operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE')),
  chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('CLAIMED', 'SIGNED', 'SUBMITTED', 'FAILED', 'UNKNOWN')),
  worker_dispatch_ref TEXT NOT NULL UNIQUE,
  tx_id TEXT,
  signed_digest TEXT,
  attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
  last_error_code TEXT,
  claimed_at TEXT NOT NULL,
  signed_at TEXT,
  submitted_at TEXT,
  updated_at TEXT NOT NULL
)`;

export async function bootstrapDatabase(options: CreateDatabaseClientOptions = {}): Promise<SqliteDatabase> {
  const db = await createDatabaseClient(options);

  try {
    await migrateDatabase(db);
    return db;
  } catch (error) {
    await closeDatabaseClient(db);
    throw error;
  }
}

async function ensureSqliteColumn(
  db: SqliteDatabase,
  tableName: string,
  columnName: string,
  definition: string
): Promise<void> {
  const columns = await db.all<{ name: string }[]>(`PRAGMA table_info(${tableName})`);
  if (columns.some((column) => column.name === columnName)) {
    return;
  }

  await db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

async function assertSqliteForeignKeyIntegrity(db: SqliteDatabase): Promise<void> {
  const violations = await db.all<Array<{ table: string }>>("PRAGMA foreign_key_check");
  if (violations.length > 0) {
    throw new Error("SQLite migration failed foreign-key integrity check");
  }
}

export async function bootstrapRepositoryBundle(
  options: BootstrapRepositoryBundleOptions = {}
): Promise<RepositoryBundle> {
  const env = options.env ?? process.env;
  const storageConfig = options.storageConfig ?? loadStorageBackendConfig(env);

  if (storageConfig.backend === "sqlite") {
    const sqliteOptions = {
      env,
      filename: options.sqlite?.filename ?? storageConfig.sqlite.filename,
      busyTimeoutMs: options.sqlite?.busyTimeoutMs ?? storageConfig.sqlite.busyTimeoutMs,
      readonly: options.sqlite?.readonly ?? storageConfig.sqlite.readonly
    };
    const db = await bootstrapDatabase(sqliteOptions);
    return createSqliteRepositoryBundle(db, { closeClient: true, storageConfig });
  }

  if (storageConfig.postgres === undefined) {
    throw new Error("Postgres storage configuration is required when GATEWAY_STORAGE_BACKEND=postgres");
  }

  const client = createPostgresClient(storageConfig.postgres);
  try {
    await migratePostgresDatabase(client);
    return createPostgresRepositoryBundle(client, storageConfig);
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function migratePostgresDatabase(client: PostgresQueryClient): Promise<void> {
  await client.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1::integer, $2::integer)", postgresMigrationAdvisoryLockKey);
    await tx.query(postgresMigrationLedgerStatement);

    const currentMigration = requireCurrentPostgresMigration();
    const currentResult = await tx.query<{ id: string }>("SELECT id FROM schema_migrations WHERE id = $1", [
      currentMigration.id
    ]);
    if (currentResult.rows.length > 0) {
      return;
    }

    const appliedResult = await tx.query<{ id: string }>("SELECT id FROM schema_migrations");
    const appliedMigrationIds = new Set(appliedResult.rows.map((row) => row.id));
    for (const migration of postgresSchemaMigrationPlan) {
      if (appliedMigrationIds.has(migration.id)) {
        continue;
      }

      for (const statement of migration.statements) {
        await tx.query(statement);
      }
      for (const migrationId of [...migration.prerequisiteLedgerIds, migration.id]) {
        await tx.query(
          `INSERT INTO schema_migrations (id, applied_at)
           VALUES ($1, CURRENT_TIMESTAMP)
           ON CONFLICT (id) DO NOTHING`,
          [migrationId]
        );
        appliedMigrationIds.add(migrationId);
      }
    }
  });

  await assertNoForbiddenSecretColumnsPostgres(client);
}

function requireCurrentPostgresMigration(): PostgresSchemaMigration {
  const currentMigration = postgresSchemaMigrationPlan.at(-1);
  if (currentMigration === undefined) {
    throw new Error("Postgres schema migration plan must include a current migration");
  }
  return currentMigration;
}

export async function assertNoForbiddenSecretColumns(db: SqliteDatabase): Promise<void> {
  for (const table of databaseTableNames) {
    const columns = await db.all<{ name: string }[]>(`PRAGMA table_info(${table})`);
    assertNoForbiddenSecretColumnDefinitions(
      columns.map((column) => ({
        tableName: table,
        columnName: column.name
      }))
    );
  }
}

async function assertNoForbiddenSecretColumnsPostgres(client: PostgresQueryClient): Promise<void> {
  const result = await client.query<DatabaseColumnDefinition>(
    `SELECT table_name AS "tableName", column_name AS "columnName"
       FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = ANY($1::text[])`,
    [[...databaseTableNames]]
  );

  assertNoForbiddenSecretColumnDefinitions(result.rows);
}

async function main(): Promise<void> {
  const bundle = await bootstrapRepositoryBundle();
  await bundle.close();
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
