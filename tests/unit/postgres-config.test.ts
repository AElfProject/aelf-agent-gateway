import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "../../src/config/env.js";
import { pinoRedactionPaths } from "../../src/config/policy.js";
import {
  loadStorageBackendConfig,
  redactPostgresConnectionString,
  toSafeStorageBackendDiagnostics
} from "../../src/db/client.js";

describe("storage backend configuration", () => {
  it("keeps SQLite as the default storage backend", () => {
    const config = loadStorageBackendConfig({});

    expect(config).toMatchObject({
      backend: "sqlite",
      sqlite: {
        busyTimeoutMs: 5_000,
        readonly: false
      }
    });
    expect(config.sqlite.filename).toContain("data/aelf-agent-gateway.sqlite");
    expect(toSafeStorageBackendDiagnostics(config)).toEqual({
      backend: "sqlite",
      sqlite: {
        readonly: false,
        busyTimeoutMs: 5_000
      }
    });
  });

  it("accepts Postgres connection string mode with redacted diagnostics", () => {
    const connectionString = "postgres://gateway_user:TEST_ONLY_DSN_PASSWORD@db.internal:5432/gateway";
    const config = loadStorageBackendConfig({
      GATEWAY_STORAGE_BACKEND: "postgres",
      GATEWAY_POSTGRES_CONNECTION_STRING: connectionString,
      GATEWAY_POSTGRES_SSL_MODE: "require",
      GATEWAY_POSTGRES_MAX_POOL_SIZE: "8",
      GATEWAY_POSTGRES_STATEMENT_TIMEOUT_MS: "20000"
    });

    expect(config.backend).toBe("postgres");
    expect(config.postgres).toMatchObject({
      connectionString,
      sslMode: "require",
      maxPoolSize: 8,
      statementTimeoutMs: 20_000
    });

    const diagnostics = toSafeStorageBackendDiagnostics(config);
    const serialized = JSON.stringify(diagnostics);

    expect(diagnostics).toEqual({
      backend: "postgres",
      postgres: {
        configured: true,
        connection: "connectionString",
        sslMode: "require",
        maxPoolSize: 8,
        statementTimeoutMs: 20_000
      }
    });
    expect(serialized).not.toContain(connectionString);
    expect(serialized).not.toContain("TEST_ONLY_DSN_PASSWORD");
    expect(redactPostgresConnectionString(connectionString)).not.toContain("TEST_ONLY_DSN_PASSWORD");
  });

  it("accepts an empty-host Postgres URI when its query selects an absolute Unix socket directory", () => {
    const connectionString =
      "postgresql://GENERIC_USER@/GENERIC_DATABASE?host=%2FGENERIC_SOCKET_DIRECTORY&port=64321";
    const config = loadStorageBackendConfig({
      GATEWAY_STORAGE_BACKEND: "postgres",
      GATEWAY_POSTGRES_CONNECTION_STRING: connectionString
    });

    expect(config.postgres).toMatchObject({
      connectionString,
      sslMode: "prefer"
    });
    expect(JSON.stringify(toSafeStorageBackendDiagnostics(config))).not.toContain("GENERIC_USER");
  });

  it.each([
    {
      connectionString: "postgresql://GENERIC_USER@/GENERIC_DATABASE",
      expectedError: "must include a host or an absolute Unix socket host query"
    },
    {
      connectionString: "postgresql://GENERIC_USER@/GENERIC_DATABASE?host=GENERIC_SOCKET_DIRECTORY",
      expectedError: "must include a host or an absolute Unix socket host query"
    },
    {
      connectionString: "postgresql://GENERIC_USER@/?host=%2FGENERIC_SOCKET_DIRECTORY",
      expectedError: "must include a database name"
    },
    {
      connectionString: "https://GENERIC_USER@/GENERIC_DATABASE?host=%2FGENERIC_SOCKET_DIRECTORY",
      expectedError: "must use postgres:// or postgresql://"
    }
  ])("rejects invalid Unix-socket connection form without echoing it: $expectedError", ({
    connectionString,
    expectedError
  }) => {
    expect(() =>
      loadStorageBackendConfig({
        GATEWAY_STORAGE_BACKEND: "postgres",
        GATEWAY_POSTGRES_CONNECTION_STRING: connectionString
      })
    ).toThrow(expectedError);

    try {
      loadStorageBackendConfig({
        GATEWAY_STORAGE_BACKEND: "postgres",
        GATEWAY_POSTGRES_CONNECTION_STRING: connectionString
      });
    } catch (error) {
      expect((error as Error).message).not.toContain(connectionString);
      expect((error as Error).message).not.toContain("GENERIC_USER");
    }
  });

  it("accepts Postgres host tuple mode without requiring DSN exposure", () => {
    const config = loadStorageBackendConfig({
      GATEWAY_STORAGE_BACKEND: "postgres",
      GATEWAY_POSTGRES_HOST: "db.internal",
      GATEWAY_POSTGRES_PORT: "6543",
      GATEWAY_POSTGRES_DATABASE: "gateway",
      GATEWAY_POSTGRES_USER: "gateway_user",
      GATEWAY_POSTGRES_PASSWORD: "TEST_ONLY_TUPLE_PASSWORD"
    });

    expect(config.postgres).toMatchObject({
      host: "db.internal",
      port: 6543,
      database: "gateway",
      user: "gateway_user",
      password: "TEST_ONLY_TUPLE_PASSWORD",
      sslMode: "prefer"
    });
    expect(JSON.stringify(toSafeStorageBackendDiagnostics(config))).not.toContain("TEST_ONLY_TUPLE_PASSWORD");
  });

  it("fails closed for missing or invalid Postgres config without echoing secret values", () => {
    expect(() =>
      loadStorageBackendConfig({
        GATEWAY_STORAGE_BACKEND: "postgres"
      })
    ).toThrow(/GATEWAY_POSTGRES_HOST is required.*GATEWAY_POSTGRES_DATABASE is required.*GATEWAY_POSTGRES_USER is required/su);

    const invalidDsn = "postgres://gateway_user:TEST_ONLY_DSN_PASSWORD@";
    try {
      loadStorageBackendConfig({
        GATEWAY_STORAGE_BACKEND: "postgres",
        GATEWAY_POSTGRES_CONNECTION_STRING: invalidDsn
      });
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("GATEWAY_POSTGRES_CONNECTION_STRING");
      expect((error as Error).message).not.toContain(invalidDsn);
      expect((error as Error).message).not.toContain("TEST_ONLY_DSN_PASSWORD");
    }
  });

  it("rejects unknown storage backend values before runtime wiring", () => {
    expect(() =>
      loadStorageBackendConfig({
        GATEWAY_STORAGE_BACKEND: "mysql"
      })
    ).toThrow(/GATEWAY_STORAGE_BACKEND must be sqlite or postgres/u);
  });

  it("allows composed runtime config to carry Postgres selection while DB config owns DSN validation", () => {
    const runtime = loadRuntimeConfig({
      NODE_ENV: "development",
      GATEWAY_STORAGE_BACKEND: "postgres"
    });

    expect(runtime.policy.storageBackend).toBe("postgres");
  });

  it("redacts Postgres credential-shaped fields from structured logs", () => {
    expect(pinoRedactionPaths).toEqual(
      expect.arrayContaining([
        "connectionString",
        "postgres.connectionString",
        "postgres.password",
        "GATEWAY_POSTGRES_CONNECTION_STRING",
        "GATEWAY_POSTGRES_PASSWORD"
      ])
    );
  });
});
