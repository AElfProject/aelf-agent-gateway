import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { open, type Database } from "sqlite";
import sqlite3 from "sqlite3";
import {
  createApprovalEventRepository,
  type ApprovalEventRepository
} from "./repositories/approval-event-repository.js";
import { createExternalApprovalDeliveryRepository, type ExternalApprovalDeliveryRepository } from "./repositories/external-approval-delivery-repository.js";
import { createAuditEventRepository, type AuditEventRepository } from "./repositories/audit-event-repository.js";
import {
  createCaAuthSessionRepository,
  type CaAuthSessionRepository
} from "./repositories/ca-auth-session-repository.js";
import {
  createTxDispatchRepository,
  type TxDispatchRepository
} from "./repositories/tx-dispatch-repository.js";
import { createTxIntentRepository, type TxIntentRepository } from "./repositories/tx-intent-repository.js";
import {
  createWalletProfileRepository,
  type WalletProfileRepository
} from "./repositories/wallet-profile-repository.js";
import {
  createWalletProvisionRepository,
  type WalletProvisionRepository
} from "./repositories/wallet-provision-repository.js";
import { databaseSchema } from "./schema.js";
import {
  createSqliteGatewayUnitOfWork,
  runWithSqliteConnectionGate,
  type GatewayUnitOfWork
} from "./unit-of-work.js";

export type StorageBackend = "sqlite" | "postgres";
export type PostgresSslMode = "disable" | "prefer" | "require";

export interface DatabaseConfig {
  filename: string;
  busyTimeoutMs: number;
  readonly: boolean;
}

export interface PostgresDatabaseConfig {
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  sslMode: PostgresSslMode;
  maxPoolSize: number;
  statementTimeoutMs: number;
}

export interface StorageBackendConfig {
  backend: StorageBackend;
  sqlite: DatabaseConfig;
  postgres?: PostgresDatabaseConfig;
}

export interface StorageBackendDiagnostics {
  backend: StorageBackend;
  sqlite?: {
    readonly: boolean;
    busyTimeoutMs: number;
  };
  postgres?: {
    configured: boolean;
    connection: "connectionString" | "host";
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    sslMode: PostgresSslMode;
    maxPoolSize: number;
    statementTimeoutMs: number;
  };
}

export interface CreateDatabaseClientOptions extends Partial<DatabaseConfig> {
  env?: NodeJS.ProcessEnv;
}

export interface RepositoryBundle {
  backend: StorageBackend;
  walletRepository: WalletProfileRepository;
  txIntentRepository: TxIntentRepository;
  approvalEventRepository: ApprovalEventRepository;
  externalApprovalDeliveryRepository: ExternalApprovalDeliveryRepository;
  auditEventRepository: AuditEventRepository;
  walletProvisionRepository: WalletProvisionRepository;
  caAuthSessionRepository: CaAuthSessionRepository;
  txDispatchRepository: TxDispatchRepository;
  unitOfWork: GatewayUnitOfWork;
  diagnostics: StorageBackendDiagnostics;
  close(): Promise<void>;
}

export interface CreateSqliteRepositoryBundleOptions {
  closeClient?: boolean;
  storageConfig?: StorageBackendConfig;
}

export type SqliteConnection = Database<sqlite3.Database, sqlite3.Statement>;
export type DrizzleDatabase = SqliteRemoteDatabase<typeof databaseSchema>;

export interface SqliteDatabase {
  raw: SqliteConnection;
  orm: DrizzleDatabase;
  exec: SqliteConnection["exec"];
  run: SqliteConnection["run"];
  get: SqliteConnection["get"];
  all: SqliteConnection["all"];
}

const defaultDatabasePath = "data/aelf-agent-gateway.sqlite";

export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  return {
    filename: normalizeFilename(env.GATEWAY_DB_PATH ?? defaultDatabasePath),
    busyTimeoutMs: parseBusyTimeout(env.GATEWAY_DB_BUSY_TIMEOUT_MS),
    readonly: env.GATEWAY_DB_READONLY === "true"
  };
}

export function loadStorageBackendConfig(env: NodeJS.ProcessEnv = process.env): StorageBackendConfig {
  const backend = parseStorageBackend(env.GATEWAY_STORAGE_BACKEND);
  const sqlite = loadDatabaseConfig(env);

  if (backend === "sqlite") {
    return {
      backend,
      sqlite
    };
  }

  return {
    backend,
    sqlite,
    postgres: loadPostgresDatabaseConfig(env)
  };
}

export async function createDatabaseClient(options: CreateDatabaseClientOptions = {}): Promise<SqliteDatabase> {
  const envConfig = loadDatabaseConfig(options.env ?? process.env);
  const config: DatabaseConfig = {
    filename: normalizeFilename(options.filename ?? envConfig.filename),
    busyTimeoutMs: options.busyTimeoutMs ?? envConfig.busyTimeoutMs,
    readonly: options.readonly ?? envConfig.readonly
  };

  validateDatabaseConfig(config);
  await ensureDatabaseDirectory(config.filename);

  const raw = await open({
    filename: config.filename,
    driver: sqlite3.Database,
    mode: config.readonly ? sqlite3.OPEN_READONLY : sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE
  });

  await raw.exec("PRAGMA foreign_keys = ON");
  await raw.exec(`PRAGMA busy_timeout = ${config.busyTimeoutMs}`);
  if (!isInMemoryDatabase(config.filename) && !config.readonly) {
    await raw.exec("PRAGMA journal_mode = WAL");
  }

  const orm = drizzle(
    async (query, params, method) => {
      if (method === "run") {
        await raw.run(query, params);
        return { rows: [] };
      }

      if (method === "get") {
        const row = await raw.get<Record<string, unknown>>(query, params);
        return { rows: row === undefined ? (undefined as unknown as unknown[]) : Object.values(row) };
      }

      const rows = await raw.all<Record<string, unknown>[]>(query, params);
      return { rows: rows.map((row) => Object.values(row)) };
    },
    { schema: databaseSchema }
  );

  return {
    raw,
    orm,
    exec: raw.exec.bind(raw),
    run: raw.run.bind(raw),
    get: raw.get.bind(raw),
    all: raw.all.bind(raw)
  };
}

export async function closeDatabaseClient(db: SqliteDatabase | undefined): Promise<void> {
  await db?.raw.close();
}

export function createSqliteRepositoryBundle(
  db: SqliteDatabase,
  options: CreateSqliteRepositoryBundleOptions = {}
): RepositoryBundle {
  const connectionGate = <Repository extends object>(repository: Repository): Repository =>
    createSqliteConnectionGatedRepository(db.raw, repository);
  return {
    backend: "sqlite",
    walletRepository: connectionGate(createWalletProfileRepository(db)),
    txIntentRepository: connectionGate(createTxIntentRepository(db)),
    approvalEventRepository: connectionGate(createApprovalEventRepository(db)),
    externalApprovalDeliveryRepository: connectionGate(createExternalApprovalDeliveryRepository(db)),
    auditEventRepository: connectionGate(createAuditEventRepository(db)),
    walletProvisionRepository: connectionGate(createWalletProvisionRepository(db)),
    caAuthSessionRepository: connectionGate(createCaAuthSessionRepository(db)),
    txDispatchRepository: connectionGate(createTxDispatchRepository(db)),
    unitOfWork: createSqliteGatewayUnitOfWork(db),
    diagnostics: toSafeStorageBackendDiagnostics(
      options.storageConfig ?? { backend: "sqlite", sqlite: loadDatabaseConfig({}) }
    ),
    async close() {
      if (options.closeClient === true) {
        await runWithSqliteConnectionGate(db.raw, async () => await closeDatabaseClient(db));
      }
    }
  };
}

function createSqliteConnectionGatedRepository<Repository extends object>(
  key: object,
  repository: Repository
): Repository {
  return new Proxy(repository, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") {
        return value;
      }
      return (...args: unknown[]) =>
        runWithSqliteConnectionGate(key, async () => await Reflect.apply(value, target, args));
    }
  });
}

export function toSafeStorageBackendDiagnostics(config: StorageBackendConfig): StorageBackendDiagnostics {
  if (config.backend === "sqlite") {
    return {
      backend: "sqlite",
      sqlite: {
        readonly: config.sqlite.readonly,
        busyTimeoutMs: config.sqlite.busyTimeoutMs
      }
    };
  }

  const postgres = requirePostgresConfig(config);
  const postgresDiagnostics: NonNullable<StorageBackendDiagnostics["postgres"]> = {
    configured: true,
    connection: postgres.connectionString === undefined ? "host" : "connectionString",
    sslMode: postgres.sslMode,
    maxPoolSize: postgres.maxPoolSize,
    statementTimeoutMs: postgres.statementTimeoutMs
  };

  assignIfDefined(postgresDiagnostics, "host", postgres.host);
  assignIfDefined(postgresDiagnostics, "port", postgres.port);
  assignIfDefined(postgresDiagnostics, "database", postgres.database);
  assignIfDefined(postgresDiagnostics, "user", postgres.user);

  return {
    backend: "postgres",
    postgres: postgresDiagnostics
  };
}

export function redactPostgresConnectionString(value: string): string {
  try {
    const url = new URL(value);
    if (url.password.length > 0) {
      url.password = "[REDACTED]";
    }
    if (url.username.length > 0) {
      url.username = "[USER]";
    }

    return url.toString();
  } catch {
    return "[REDACTED_POSTGRES_DSN]";
  }
}

function normalizeFilename(filename: string): string {
  const trimmed = filename.trim();
  if (trimmed.length === 0) {
    throw new Error("Database filename must not be empty");
  }

  return isInMemoryDatabase(trimmed) || trimmed.startsWith("file:") ? trimmed : resolve(trimmed);
}

function parseStorageBackend(value: string | undefined): StorageBackend {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (normalized.length === 0) {
    return "sqlite";
  }
  if (normalized === "sqlite" || normalized === "postgres") {
    return normalized;
  }

  throw new Error("GATEWAY_STORAGE_BACKEND must be sqlite or postgres");
}

function loadPostgresDatabaseConfig(env: NodeJS.ProcessEnv): PostgresDatabaseConfig {
  const connectionString = readOptionalString(env.GATEWAY_POSTGRES_CONNECTION_STRING);
  const host = readOptionalString(env.GATEWAY_POSTGRES_HOST);
  const database = readOptionalString(env.GATEWAY_POSTGRES_DATABASE);
  const user = readOptionalString(env.GATEWAY_POSTGRES_USER);
  const password = readOptionalString(env.GATEWAY_POSTGRES_PASSWORD);
  const errors: string[] = [];

  if (connectionString === undefined) {
    requirePostgresTupleValue("GATEWAY_POSTGRES_HOST", host, errors);
    requirePostgresTupleValue("GATEWAY_POSTGRES_DATABASE", database, errors);
    requirePostgresTupleValue("GATEWAY_POSTGRES_USER", user, errors);
  } else {
    validatePostgresConnectionString(connectionString, errors);
  }

  const config: PostgresDatabaseConfig = {
    sslMode: parsePostgresSslMode(env.GATEWAY_POSTGRES_SSL_MODE),
    maxPoolSize: parseBoundedInteger("GATEWAY_POSTGRES_MAX_POOL_SIZE", env.GATEWAY_POSTGRES_MAX_POOL_SIZE, {
      defaultValue: 10,
      min: 1,
      max: 100
    }),
    statementTimeoutMs: parseBoundedInteger(
      "GATEWAY_POSTGRES_STATEMENT_TIMEOUT_MS",
      env.GATEWAY_POSTGRES_STATEMENT_TIMEOUT_MS,
      {
        defaultValue: 15_000,
        min: 100,
        max: 300_000
      }
    )
  };

  assignIfDefined(config, "connectionString", connectionString);
  assignIfDefined(config, "host", host);
  assignIfDefined(config, "port", parseOptionalPort(env.GATEWAY_POSTGRES_PORT));
  assignIfDefined(config, "database", database);
  assignIfDefined(config, "user", user);
  assignIfDefined(config, "password", password);

  if (errors.length > 0) {
    throw new Error(`Invalid Postgres storage configuration: ${errors.join("; ")}`);
  }

  return config;
}

function requirePostgresConfig(config: StorageBackendConfig): PostgresDatabaseConfig {
  if (config.postgres === undefined) {
    throw new Error("Postgres storage configuration is required when GATEWAY_STORAGE_BACKEND=postgres");
  }

  return config.postgres;
}

function parseBusyTimeout(value: string | undefined): number {
  if (value === undefined || value.trim() === "") {
    return 5_000;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 60_000) {
    throw new Error("GATEWAY_DB_BUSY_TIMEOUT_MS must be an integer between 0 and 60000");
  }

  return parsed;
}

function parsePostgresSslMode(value: string | undefined): PostgresSslMode {
  const normalized = value?.trim().toLowerCase() ?? "";
  if (normalized.length === 0) {
    return "prefer";
  }
  if (normalized === "disable" || normalized === "prefer" || normalized === "require") {
    return normalized;
  }

  throw new Error("GATEWAY_POSTGRES_SSL_MODE must be disable, prefer, or require");
}

function parseOptionalPort(value: string | undefined): number | undefined {
  if (value === undefined || value.trim().length === 0) {
    return undefined;
  }

  return parseBoundedInteger("GATEWAY_POSTGRES_PORT", value, { defaultValue: 5432, min: 1, max: 65_535 });
}

function parseBoundedInteger(
  name: string,
  value: string | undefined,
  bounds: { defaultValue: number; min: number; max: number }
): number {
  if (value === undefined || value.trim() === "") {
    return bounds.defaultValue;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < bounds.min || parsed > bounds.max) {
    throw new Error(`${name} must be an integer between ${bounds.min} and ${bounds.max}`);
  }

  return parsed;
}

function validateDatabaseConfig(config: DatabaseConfig): void {
  if (!Number.isInteger(config.busyTimeoutMs) || config.busyTimeoutMs < 0 || config.busyTimeoutMs > 60_000) {
    throw new Error("Database busyTimeoutMs must be an integer between 0 and 60000");
  }
}

function validatePostgresConnectionString(value: string, errors: string[]): void {
  const parsed = parsePostgresConnectionStringForValidation(value);
  if (parsed === undefined) {
    errors.push("GATEWAY_POSTGRES_CONNECTION_STRING must be a valid URL");
    return;
  }

  if (parsed.url.protocol !== "postgres:" && parsed.url.protocol !== "postgresql:") {
    errors.push("GATEWAY_POSTGRES_CONNECTION_STRING must use postgres:// or postgresql://");
  }
  if (parsed.emptyHostname && !hasAbsoluteUnixSocketHostQuery(parsed.url)) {
    errors.push("GATEWAY_POSTGRES_CONNECTION_STRING must include a host or an absolute Unix socket host query");
  }
  if (!parsed.emptyHostname && parsed.url.hostname.trim().length === 0) {
    errors.push("GATEWAY_POSTGRES_CONNECTION_STRING must include a host");
  }
  if (parsed.url.pathname.replaceAll("/", "").trim().length === 0) {
    errors.push("GATEWAY_POSTGRES_CONNECTION_STRING must include a database name");
  }
}

interface ParsedPostgresConnectionString {
  url: URL;
  emptyHostname: boolean;
}

function parsePostgresConnectionStringForValidation(value: string): ParsedPostgresConnectionString | undefined {
  try {
    const url = new URL(value);
    return { url, emptyHostname: url.hostname.trim().length === 0 };
  } catch {
    const normalized = normalizeEmptyHostnameConnectionString(value);
    if (normalized === undefined) {
      return undefined;
    }

    try {
      return { url: new URL(normalized), emptyHostname: true };
    } catch {
      return undefined;
    }
  }
}

function normalizeEmptyHostnameConnectionString(value: string): string | undefined {
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(\/[^?#]*)(\?[^#]*)?(#.*)?$/iu.exec(value);
  if (match === null) {
    return undefined;
  }

  const [, scheme, authority, pathname, search = "", hash = ""] = match;
  if (scheme === undefined || authority === undefined || pathname === undefined) {
    return undefined;
  }
  if (authority.length > 0 && !authority.endsWith("@")) {
    return undefined;
  }

  return `${scheme}${authority}postgres-socket.invalid${pathname}${search}${hash}`;
}

function hasAbsoluteUnixSocketHostQuery(url: URL): boolean {
  const socketHosts = url.searchParams.getAll("host");
  return socketHosts.length === 1 && socketHosts[0] !== undefined && isAbsolute(socketHosts[0]);
}

function requirePostgresTupleValue(name: string, value: string | undefined, errors: string[]): void {
  if (value === undefined) {
    errors.push(`${name} is required when GATEWAY_STORAGE_BACKEND=postgres without a connection string`);
  }
}

function readOptionalString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
}

async function ensureDatabaseDirectory(filename: string): Promise<void> {
  if (isInMemoryDatabase(filename) || filename.startsWith("file:")) {
    return;
  }

  await mkdir(dirname(filename), { recursive: true });
}

function isInMemoryDatabase(filename: string): boolean {
  return filename === ":memory:";
}

function assignIfDefined<ObjectType extends object, Key extends keyof ObjectType>(
  target: ObjectType,
  key: Key,
  value: ObjectType[Key] | undefined
): void {
  if (value !== undefined) {
    target[key] = value;
  }
}
