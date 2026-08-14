import { afterEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import {
  domainTxOperations,
  fixtureFoundationTxOperations,
  postgresSchemaMigrationStatements,
  txDispatchOperations
} from "../../src/db/schema.js";

describe("v0.3.0 domain dispatch schema", () => {
  let database: SqliteDatabase | undefined;

  afterEach(async () => {
    if (database !== undefined) await closeDatabaseClient(database);
  });

  it("keeps one closed dispatch union containing legacy and fixture operations", () => {
    expect(domainTxOperations).toHaveLength(17);
    expect(txDispatchOperations).toEqual([
      "TRANSFER",
      "CONTRACT_WRITE",
      "CA_RECOVER",
      "CA_GUARDIAN_MUTATION",
      ...domainTxOperations,
      ...fixtureFoundationTxOperations
    ]);
  });

  it("installs matching SQLite and Postgres operation constraints", async () => {
    database = await bootstrapDatabase({ filename: ":memory:" });
    const row = await database.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_dispatches'"
    );
    const sqliteConstraint = row?.sql ?? "";
    const postgresConstraint = postgresSchemaMigrationStatements.join("\n");

    for (const operation of txDispatchOperations) {
      expect(sqliteConstraint).toContain(`'${operation}'`);
      expect(postgresConstraint).toContain(`'${operation}'`);
    }
    expect(sqliteConstraint).not.toContain("RAW_SIGN");
    expect(postgresConstraint).not.toContain("RAW_SIGN");
    expect(postgresConstraint).toContain("ALTER TABLE tx_dispatches ADD CONSTRAINT");
  });
});
