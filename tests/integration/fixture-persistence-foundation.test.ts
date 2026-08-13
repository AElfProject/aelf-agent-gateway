import { afterEach, describe, expect, it } from "vitest";
import {
  closeDatabaseClient,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase, migrateDatabase } from "../../src/db/migrate.js";
import { createTxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import * as schema from "../../src/db/schema.js";
import { isPublicJsonObject } from "../../src/domain/awaken-swap.js";

const fixtureOperations = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE"
] as const;

type FixtureOperation = (typeof fixtureOperations)[number];

const placementByOperation = {
  DAO_CREATE: { chainId: "tDVV", workflowStage: "TARGET" },
  NFT_SEED_PAYMENT_APPROVE: { chainId: "AELF", workflowStage: "PREREQUISITE" }
} as const satisfies Record<FixtureOperation, {
  chainId: "AELF" | "tDVV";
  workflowStage: "PREREQUISITE" | "TARGET";
}>;

const fixtureLedgerId = "0009_m18_fixture_operation_inventory";
const observedAt = "2030-01-01T00:00:00.000Z";
const expiresAt = "2030-01-01T01:00:00.000Z";

describe("Mission 18 fixture persistence foundation", () => {
  const databases: SqliteDatabase[] = [];

  afterEach(async () => {
    await Promise.all(databases.splice(0).map(async (database) => {
      await closeDatabaseClient(database);
    }));
  });

  it("installs the new closed intent and dispatch values in a fresh SQLite schema", async () => {
    const database = await openDatabase(databases);
    await seedWallet(database);

    const intentTableSql = await readTableSql(database, "tx_intents");
    const dispatchTableSql = await readTableSql(database, "tx_dispatches");
    for (const operation of fixtureOperations) {
      expect(intentTableSql, operation).toContain(`'${operation}'`);
      expect(dispatchTableSql, operation).toContain(`'${operation}'`);
    }

    for (const [index, operation] of fixtureOperations.entries()) {
      const intentId = `prep_fixture_fresh_${index}`;
      await insertDomainIntent(database, {
        id: intentId,
        operation,
        workflowId: `fixture_workflow_fresh_${index}`
      });
      await insertDispatch(database, {
        prepareId: intentId,
        operation,
        dispatchRef: `fixture-dispatch-fresh-${index}`
      });
    }

    await expect(
      database.run(
        domainIntentInsertSql,
        domainIntentValues({
          id: "prep_fixture_unknown",
          operation: "NFT_SEED_RAW_WRITE",
          workflowId: "fixture_workflow_unknown",
          chainId: "AELF",
          workflowStage: "TARGET"
        })
      )
    ).rejects.toThrow(/constraint/iu);
    await expect(
      database.run(
        dispatchInsertSql,
        dispatchValues({
          prepareId: "prep_fixture_fresh_0",
          operation: "NFT_SEED_RAW_WRITE",
          dispatchRef: "fixture-dispatch-unknown"
        })
      )
    ).rejects.toThrow(/constraint/iu);

    await expect(
      database.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM tx_intents WHERE operation IN (?, ?)",
        [...fixtureOperations]
      )
    ).resolves.toEqual({ count: 2 });
    await expect(
      database.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM tx_dispatches WHERE operation IN (?, ?)",
        [...fixtureOperations]
      )
    ).resolves.toEqual({ count: 2 });

    await insertDomainIntent(database, {
      id: "prep_fixture_legacy_ft_seed_purchase",
      operation: "TOKEN_SEED_PURCHASE",
      workflowId: "fixture_workflow_legacy_ft_seed_purchase",
      assetType: "FT",
      providerTokenType: "FT"
    });
    await insertDomainIntent(database, {
      id: "prep_fixture_nft_seed_purchase",
      operation: "TOKEN_SEED_PURCHASE",
      workflowId: "fixture_workflow_nft_seed_purchase",
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT"
    });
    await expect(readAssetBinding(database, "prep_fixture_legacy_ft_seed_purchase")).resolves.toEqual({
      assetType: "FT",
      providerTokenType: "FT"
    });
    await expect(readAssetBinding(database, "prep_fixture_nft_seed_purchase")).resolves.toEqual({
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT"
    });
  });

  it("upgrades the previous operation inventory without rewriting legacy intent facts", async () => {
    const database = await openDatabase(databases);
    await seedWallet(database);
    await insertDomainIntent(database, {
      id: "prep_fixture_legacy_token_create",
      operation: "TOKEN_CREATE",
      workflowId: "fixture_workflow_legacy_token",
      chainId: "AELF",
      workflowStage: "TARGET",
      rawAmount: "100000000000000000"
    });
    const legacyBefore = await readIntent(database, "prep_fixture_legacy_token_create");

    await downgradeFixtureOperationInventory(database);
    expect(await readTableSql(database, "tx_intents")).not.toContain("DAO_CREATE");
    expect(await readTableSql(database, "tx_dispatches")).not.toContain("NFT_SEED_PAYMENT_APPROVE");

    await migrateDatabase(database);
    const firstLedger = await readFixtureLedger(database);
    await migrateDatabase(database);
    const secondLedger = await readFixtureLedger(database);

    expect(await readIntent(database, "prep_fixture_legacy_token_create")).toEqual(legacyBefore);
    expect(secondLedger).toEqual(firstLedger);
    expect(firstLedger?.id).toBe(fixtureLedgerId);
    await expect(
      database.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?",
        [fixtureLedgerId]
      )
    ).resolves.toEqual({ count: 1 });

    for (const [index, operation] of fixtureOperations.entries()) {
      await insertDomainIntent(database, {
        id: `prep_fixture_upgraded_${index}`,
        operation,
        workflowId: `fixture_workflow_upgraded_${index}`
      });
    }
    await expect(database.all("PRAGMA foreign_key_check")).resolves.toEqual([]);
  });

  it("rejects duplicate workflow operations and duplicate owner idempotency identities", async () => {
    const database = await openDatabase(databases);
    await seedWallet(database);

    await insertDomainIntent(database, {
      id: "prep_fixture_allowance",
      operation: "NFT_SEED_PAYMENT_APPROVE",
      workflowId: "fixture_workflow_nft_seed",
      idempotencyKey: "fixture_idempotency_allowance"
    });
    await insertDomainIntent(database, {
      id: "prep_fixture_purchase",
      operation: "TOKEN_SEED_PURCHASE",
      workflowId: "fixture_workflow_nft_seed",
      idempotencyKey: "fixture_idempotency_purchase",
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT"
    });

    await expect(
      insertDomainIntent(database, {
        id: "prep_fixture_purchase_replay",
        operation: "TOKEN_SEED_PURCHASE",
        workflowId: "fixture_workflow_nft_seed",
        idempotencyKey: "fixture_idempotency_purchase_replay",
        assetType: "NFT_COLLECTION",
        providerTokenType: "NFT"
      })
    ).rejects.toThrow(/unique/iu);
    await expect(
      insertDomainIntent(database, {
        id: "prep_fixture_allowance_replay",
        operation: "NFT_SEED_PAYMENT_APPROVE",
        workflowId: "fixture_workflow_nft_seed",
        idempotencyKey: "fixture_idempotency_allowance_replay"
      })
    ).rejects.toThrow(/unique/iu);
    await expect(
      insertDomainIntent(database, {
        id: "prep_fixture_idempotency_replay",
        operation: "DAO_CREATE",
        workflowId: "fixture_workflow_different",
        idempotencyKey: "fixture_idempotency_purchase"
      })
    ).rejects.toThrow(/unique/iu);

    const workflowIndexes = await database.all<Array<{ sql: string | null }>>(
      `SELECT sql FROM sqlite_master
        WHERE type = 'index' AND tbl_name = 'tx_intents' AND sql IS NOT NULL`
    );
    expect(workflowIndexes.some(({ sql }) => {
      const normalized = sql?.replaceAll(/\s+/gu, " ").toLowerCase() ?? "";
      return normalized.includes("unique index") &&
        normalized.includes("owner_nyx_user_id, workflow_id, operation") &&
        normalized.includes("workflow_id is not null");
    })).toBe(true);
  });

  it("makes foundation intents available to the governed runtime and poller", async () => {
    const database = await openDatabase(databases);
    await seedWallet(database);
    const repository = createTxIntentRepository(database);

    for (const [index, operation] of fixtureOperations.entries()) {
      const id = `prep_fixture_runtime_hidden_${index}`;
      await insertDomainIntent(database, {
        id,
        operation,
        workflowId: `fixture_workflow_runtime_hidden_${index}`
      });
      await database.run(
        "UPDATE tx_intents SET status = 'SENT', tx_id = ? WHERE id = ?",
        [`tx_fixture_runtime_hidden_${index}`, id]
      );

      await expect(repository.getByOwner("nyx_fixture", id)).resolves.toMatchObject({
        id,
        operation,
        domainKind: operation
      });
      await expect(repository.getPersistedByOwner("nyx_fixture", id)).resolves.toMatchObject({
        id,
        operation,
        domainKind: operation
      });
    }

    const legacyId = "prep_fixture_runtime_legacy_purchase";
    await insertDomainIntent(database, {
      id: legacyId,
      operation: "TOKEN_SEED_PURCHASE",
      workflowId: "fixture_workflow_runtime_legacy_purchase",
      assetType: "FT",
      providerTokenType: "FT"
    });
    await database.run(
      "UPDATE tx_intents SET status = 'SENT', tx_id = ? WHERE id = ?",
      ["tx_fixture_runtime_legacy_purchase", legacyId]
    );

    const runtimeIntent = await repository.getByOwner("nyx_fixture", legacyId);
    expect(runtimeIntent?.operation).toBe("TOKEN_SEED_PURCHASE");
    const pollable = await repository.listPollable({ statuses: ["SENT"], limit: 10 });
    expect(pollable.map(({ operation }) => operation)).toEqual([
      "DAO_CREATE",
      "NFT_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE"
    ]);
  });

  it("keeps PostgreSQL V034 immutable and adds a matching transactional V035 inventory", () => {
    const v034Sql = schema.postgresV034TokenOperationMigrationStatements.join("\n");
    const fixtureSchema = schema as typeof schema & {
      postgresV035FixtureOperationMigrationStatements?: readonly string[];
    };
    const v035Statements = fixtureSchema.postgresV035FixtureOperationMigrationStatements;
    const v035Sql = v035Statements?.join("\n") ?? "";
    const currentSql = schema.postgresSchemaMigrationStatements.join("\n");

    expect(v035Statements).toBeDefined();
    for (const operation of fixtureOperations) {
      expect(v034Sql, `${operation} must not rewrite applied V034`).not.toContain(`'${operation}'`);
      expect(v035Sql, operation).toContain(`'${operation}'`);
      expect(currentSql, operation).toContain(`'${operation}'`);
    }
    expect(v035Sql).toMatch(/ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_operation_check/iu);
    expect(v035Sql).toMatch(/ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_domain_metadata_check/iu);
    expect(v035Sql).toMatch(/ALTER TABLE tx_dispatches ADD CONSTRAINT tx_dispatches_operation_check/iu);
    expect(v035Sql.replaceAll(/\s+/gu, " ")).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS \S+ ON tx_intents\s*\(owner_nyx_user_id, workflow_id, operation\)/iu
    );
    expect(v035Sql).not.toMatch(/(?:DROP TABLE|TRUNCATE|DELETE FROM tx_intents)/iu);
    expect(currentSql.match(new RegExp(fixtureLedgerId, "gu"))).toHaveLength(1);
  });

  it("rolls back a failed forward migration and leaves fixture writes shut down", async () => {
    const database = await openDatabase(databases);
    await seedWallet(database);
    await insertDomainIntent(database, {
      id: "prep_fixture_rollback_legacy",
      operation: "TOKEN_CREATE",
      workflowId: "fixture_workflow_rollback_legacy",
      chainId: "AELF",
      workflowStage: "TARGET"
    });
    await downgradeFixtureOperationInventory(database);

    await database.exec("PRAGMA foreign_keys = OFF");
    await database.run(
      domainIntentInsertSql,
      domainIntentValues({
        id: "prep_fixture_rollback_orphan",
        operation: "TOKEN_CREATE",
        workflowId: "fixture_workflow_rollback_orphan",
        walletId: "wlt_fixture_missing",
        chainId: "AELF",
        workflowStage: "TARGET"
      })
    );
    await database.exec("PRAGMA foreign_keys = ON");

    await expect(migrateDatabase(database)).rejects.toThrow(/foreign-key integrity/iu);
    expect(await readTableSql(database, "tx_intents")).not.toContain("DAO_CREATE");
    await expect(
      insertDomainIntent(database, {
        id: "prep_fixture_write_after_failed_migration",
        operation: "DAO_CREATE",
        workflowId: "fixture_workflow_write_after_failed_migration"
      })
    ).rejects.toThrow(/constraint/iu);
    await expect(
      database.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM tx_intents WHERE id IN (?, ?)",
        ["prep_fixture_rollback_legacy", "prep_fixture_rollback_orphan"]
      )
    ).resolves.toEqual({ count: 2 });
    await expect(readFixtureLedger(database)).resolves.toBeUndefined();
    await expect(
      database.get<{ enabled: number }>("SELECT foreign_keys AS enabled FROM pragma_foreign_keys()")
    ).resolves.toEqual({ enabled: 1 });
  });
});

async function openDatabase(databases: SqliteDatabase[]): Promise<SqliteDatabase> {
  const database = await bootstrapDatabase({ filename: ":memory:" });
  databases.push(database);
  return database;
}

async function seedWallet(database: SqliteDatabase): Promise<void> {
  await database.run(
    `INSERT INTO wallet_profiles (
       id, owner_nyx_user_id, wallet_type, base_address, aelf_address, tdvv_address,
       storage_ref, active, created_at, updated_at
     ) VALUES (?, ?, 'EOA', ?, ?, ?, ?, 1, ?, ?)`,
    [
      "wlt_fixture",
      "nyx_fixture",
      "FIXTURE",
      "ELF_FIXTURE_AELF",
      "ELF_FIXTURE_tDVV",
      "wallet-store://nyx_fixture/wlt_fixture",
      observedAt,
      observedAt
    ]
  );
}

interface DomainIntentFixture {
  id: string;
  operation: string;
  workflowId: string;
  ownerNyxUserId?: string;
  walletId?: string;
  idempotencyKey?: string;
  chainId?: "AELF" | "tDVV";
  workflowStage?: "PREREQUISITE" | "TARGET";
  rawAmount?: string;
  assetType?: "FT" | "NFT_COLLECTION";
  providerTokenType?: "FT" | "NFT";
}

const domainIntentInsertSql = `INSERT INTO tx_intents (
  id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, symbol,
  raw_amount, payload_hash, idempotency_key, status, risk_level, domain_kind,
  workflow_id, workflow_stage, domain_payload_json, provider_snapshot_json,
  summary_json, expires_at, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', 'MEDIUM', ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function domainIntentValues(input: DomainIntentFixture): unknown[] {
  const placement = isFixtureOperation(input.operation)
    ? placementByOperation[input.operation]
    : undefined;
  const chainId = input.chainId ?? placement?.chainId ?? "AELF";
  const workflowStage = input.workflowStage ?? placement?.workflowStage ?? "TARGET";
  return [
    input.id,
    input.ownerNyxUserId ?? "nyx_fixture",
    input.walletId ?? "wlt_fixture",
    input.operation,
    chainId,
    chainId === "AELF" ? "ELF_FIXTURE_AELF" : "ELF_FIXTURE_tDVV",
    input.operation.startsWith("NFT_") ? "NYXART-0" : "NYXGOV",
    input.rawAmount ?? "1",
    "a".repeat(64),
    input.idempotencyKey ?? `idempotency_${input.id}`,
    input.operation,
    input.workflowId,
    workflowStage,
    JSON.stringify({
      fixture: input.id,
      atomicAmount: input.rawAmount ?? "1",
      ...(input.assetType === undefined ? {} : { assetType: input.assetType }),
      ...(input.providerTokenType === undefined ? {} : { providerTokenType: input.providerTokenType })
    }),
    JSON.stringify({ provider: "synthetic", observedAt }),
    JSON.stringify({ action: input.operation }),
    expiresAt,
    observedAt,
    observedAt
  ];
}

async function insertDomainIntent(
  database: SqliteDatabase,
  input: DomainIntentFixture
): Promise<void> {
  await database.run(domainIntentInsertSql, domainIntentValues(input));
}

interface DispatchFixture {
  prepareId: string;
  operation: string;
  dispatchRef: string;
}

const dispatchInsertSql = `INSERT INTO tx_dispatches (
  prepare_id, owner_nyx_user_id, wallet_id, wallet_type, operation, chain_id,
  payload_hash, state, worker_dispatch_ref, attempt_count, claimed_at, updated_at
) VALUES (?, 'nyx_fixture', 'wlt_fixture', 'EOA', ?, ?, ?, 'CLAIMED', ?, 1, ?, ?)`;

function dispatchValues(input: DispatchFixture): unknown[] {
  const chainId = isFixtureOperation(input.operation)
    ? placementByOperation[input.operation].chainId
    : "AELF";
  return [
    input.prepareId,
    input.operation,
    chainId,
    "a".repeat(64),
    input.dispatchRef,
    observedAt,
    observedAt
  ];
}

async function insertDispatch(database: SqliteDatabase, input: DispatchFixture): Promise<void> {
  await database.run(dispatchInsertSql, dispatchValues(input));
}

function isFixtureOperation(operation: string): operation is FixtureOperation {
  return (fixtureOperations as readonly string[]).includes(operation);
}

interface PersistedIntentFacts {
  id: string;
  ownerNyxUserId: string;
  walletId: string;
  operation: string;
  chainId: string;
  rawAmount: string | null;
  payloadHash: string;
  idempotencyKey: string | null;
  status: string;
  riskLevel: string;
  domainKind: string | null;
  workflowId: string | null;
  workflowStage: string | null;
  domainPayloadJson: string | null;
  providerSnapshotJson: string | null;
  summaryJson: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

async function readIntent(database: SqliteDatabase, id: string): Promise<PersistedIntentFacts | undefined> {
  return await database.get<PersistedIntentFacts>(
    `SELECT id, owner_nyx_user_id AS ownerNyxUserId, wallet_id AS walletId,
            operation, chain_id AS chainId, raw_amount AS rawAmount,
            payload_hash AS payloadHash, idempotency_key AS idempotencyKey,
            status, risk_level AS riskLevel, domain_kind AS domainKind,
            workflow_id AS workflowId, workflow_stage AS workflowStage,
            domain_payload_json AS domainPayloadJson,
            provider_snapshot_json AS providerSnapshotJson, summary_json AS summaryJson,
            expires_at AS expiresAt, created_at AS createdAt, updated_at AS updatedAt
       FROM tx_intents WHERE id = ?`,
    [id]
  );
}

async function readAssetBinding(
  database: SqliteDatabase,
  id: string
): Promise<{ assetType: string; providerTokenType: string }> {
  const row = await database.get<{ domainPayloadJson: string }>(
    "SELECT domain_payload_json AS domainPayloadJson FROM tx_intents WHERE id = ?",
    [id]
  );
  if (row === undefined) {
    throw new Error(`Expected persisted fixture intent ${id}`);
  }
  const payload = parseJsonRecord(row.domainPayloadJson);
  if (typeof payload.assetType !== "string" || typeof payload.providerTokenType !== "string") {
    throw new Error(`Expected persisted asset binding for fixture intent ${id}`);
  }
  return {
    assetType: payload.assetType,
    providerTokenType: payload.providerTokenType
  };
}

function parseJsonRecord(value: string): Readonly<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(value);
  if (!isPublicJsonObject(parsed)) {
    throw new Error("Expected persisted JSON object");
  }
  return parsed;
}

async function readTableSql(database: SqliteDatabase, tableName: string): Promise<string> {
  const table = await database.get<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
    [tableName]
  );
  return table?.sql ?? "";
}

async function readFixtureLedger(
  database: SqliteDatabase
): Promise<{ id: string; appliedAt: string } | undefined> {
  return await database.get<{ id: string; appliedAt: string }>(
    "SELECT id, applied_at AS appliedAt FROM schema_migrations WHERE id = ?",
    [fixtureLedgerId]
  );
}

async function downgradeFixtureOperationInventory(database: SqliteDatabase): Promise<void> {
  const intentSql = stripFixtureOperationValues(await readTableSql(database, "tx_intents"));
  const dispatchSql = stripFixtureOperationValues(await readTableSql(database, "tx_dispatches"));
  if (intentSql === "" || dispatchSql === "") {
    throw new Error("Expected current fixture operation tables before downgrade fixture setup");
  }

  const intentColumns = [
    "id", "owner_nyx_user_id", "wallet_id", "operation", "chain_id", "from_address",
    "to_address", "symbol", "human_amount", "raw_amount", "memo", "payload_hash",
    "idempotency_key", "status", "risk_level", "estimated_fee_json", "domain_kind",
    "workflow_id", "workflow_stage", "domain_payload_json", "provider_snapshot_json",
    "summary_json", "approval_id", "expires_at", "tx_id", "error_code", "error_message",
    "created_at", "updated_at"
  ] as const;
  const dispatchColumns = [
    "prepare_id", "owner_nyx_user_id", "wallet_id", "wallet_type", "operation", "chain_id",
    "payload_hash", "state", "worker_dispatch_ref", "tx_id", "signed_digest", "attempt_count",
    "last_error_code", "claimed_at", "signed_at", "submitted_at", "updated_at"
  ] as const;

  await database.exec("PRAGMA foreign_keys = OFF");
  await database.exec("PRAGMA legacy_alter_table = ON");
  await database.exec("BEGIN");
  try {
    await database.exec("DROP INDEX IF EXISTS tx_intents_fixture_workflow_operation_idx");
    await database.exec("ALTER TABLE tx_dispatches RENAME TO tx_dispatches_m18_fixture");
    await database.exec(dispatchSql);
    await database.exec(
      `INSERT INTO tx_dispatches (${dispatchColumns.join(", ")})
       SELECT ${dispatchColumns.join(", ")} FROM tx_dispatches_m18_fixture`
    );
    await database.exec("DROP TABLE tx_dispatches_m18_fixture");
    await database.exec("CREATE INDEX tx_dispatches_state_updated_idx ON tx_dispatches(state, updated_at)");

    await database.exec("ALTER TABLE tx_intents RENAME TO tx_intents_m18_fixture");
    await database.exec(intentSql);
    await database.exec(
      `INSERT INTO tx_intents (${intentColumns.join(", ")})
       SELECT ${intentColumns.join(", ")} FROM tx_intents_m18_fixture`
    );
    await database.exec("DROP TABLE tx_intents_m18_fixture");
    await database.exec("CREATE INDEX tx_intents_owner_idx ON tx_intents(owner_nyx_user_id)");
    await database.exec("CREATE INDEX tx_intents_wallet_idx ON tx_intents(wallet_id)");
    await database.exec(`CREATE UNIQUE INDEX tx_intents_owner_idempotency_key_idx
      ON tx_intents(owner_nyx_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`);
    await database.exec(`CREATE UNIQUE INDEX tx_intents_nft_collection_target_workflow_idx
      ON tx_intents(owner_nyx_user_id, workflow_id)
      WHERE operation = 'NFT_COLLECTION_CREATE' AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`);
    await database.exec(`CREATE UNIQUE INDEX tx_intents_token_target_workflow_idx
      ON tx_intents(owner_nyx_user_id, workflow_id, operation)
      WHERE operation IN ('TOKEN_SEED_PURCHASE', 'TOKEN_CREATE', 'TOKEN_ISSUE')
        AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`);
    await database.run("DELETE FROM schema_migrations WHERE id = ?", [fixtureLedgerId]);
    await database.exec("COMMIT");
  } catch (error) {
    await database.exec("ROLLBACK");
    throw error;
  } finally {
    await database.exec("PRAGMA legacy_alter_table = OFF");
    await database.exec("PRAGMA foreign_keys = ON");
  }
}

function stripFixtureOperationValues(tableSql: string): string {
  return fixtureOperations.reduce(
    (sql, operation) => sql.replaceAll(`, '${operation}'`, "").replaceAll(`'${operation}', `, ""),
    tableSql
  );
}
