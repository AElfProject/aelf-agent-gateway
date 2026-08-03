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
  postgresSchemaMigrationStatements,
  schemaMigrationStatements,
  type DatabaseColumnDefinition
} from "./schema.js";
import {
  createPostgresClient,
  createPostgresRepositoryBundle,
  type PostgresQueryClient
} from "./postgres-client.js";

const sqliteMigrationIds = [
  "0001_wp03_persistence_repositories",
  "0002_wp02_atomic_persistence_unit_of_work"
] as const;

export interface BootstrapRepositoryBundleOptions {
  env?: NodeJS.ProcessEnv;
  storageConfig?: StorageBackendConfig;
  sqlite?: CreateDatabaseClientOptions;
}

export async function migrateDatabase(db: SqliteDatabase): Promise<void> {
  await db.exec("PRAGMA foreign_keys = ON");
  await db.exec("BEGIN");

  try {
    await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`);

    for (const statement of schemaMigrationStatements) {
      await db.exec(statement);
    }
    await ensureSqliteColumn(db, "audit_events", "approval_id", "TEXT");
    await db.exec("CREATE INDEX IF NOT EXISTS audit_events_approval_idx ON audit_events(approval_id)");

    const appliedAt = new Date().toISOString();
    for (const migrationId of sqliteMigrationIds) {
      await db.run("INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)", [migrationId, appliedAt]);
    }
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }

  await assertNoForbiddenSecretColumns(db);
}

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
    for (const statement of postgresSchemaMigrationStatements) {
      await tx.query(statement);
    }
  });

  await assertNoForbiddenSecretColumnsPostgres(client);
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
