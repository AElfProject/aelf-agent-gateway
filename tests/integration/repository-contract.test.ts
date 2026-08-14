import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataType, newDb } from "pg-mem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeDatabaseClient,
  createDatabaseClient,
  type RepositoryBundle,
  type StorageBackendConfig
} from "../../src/db/client.js";
import { bootstrapRepositoryBundle, migrateDatabase, migratePostgresDatabase } from "../../src/db/migrate.js";
import {
  createPostgresClient,
  createPostgresRepositoryBundle,
  type PostgresQueryClient
} from "../../src/db/postgres-client.js";
import {
  assertNoForbiddenSecretColumnDefinitions,
  databaseColumnDefinitions,
  postgresSchemaMigrationStatements
} from "../../src/db/schema.js";
import { AtomicPersistenceError } from "../../src/db/unit-of-work.js";
import type { WalletProfile } from "../../src/db/repositories/wallet-profile-repository.js";
import {
  computeCaOperationPayloadHash,
  type CaGuardianMutationPublicPayload,
  type CaRecoverPublicPayload
} from "../../src/domain/ca-operation.js";
import {
  buildDomainIntentMetadata,
  createProviderSnapshot,
  type BuildDomainIntentMetadataInput
} from "../../src/domain/domain-intent.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";

describe("repository bundle contract", () => {
  let tempDir: string;
  let bundle: RepositoryBundle;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-repository-contract-"));
    const storageConfig: StorageBackendConfig = {
      backend: "sqlite",
      sqlite: {
        filename: join(tempDir, "gateway.sqlite"),
        busyTimeoutMs: 1_000,
        readonly: false
      }
    };
    bundle = await bootstrapRepositoryBundle({ storageConfig });
  });

  afterEach(async () => {
    await bundle.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("keeps core repository semantics behind the selected backend bundle", async () => {
    await expectCoreRepositorySemantics(bundle, "sqlite");

    expect(bundle.backend).toBe("sqlite");
    expect(bundle.diagnostics).toEqual({
      backend: "sqlite",
      sqlite: {
        readonly: false,
        busyTimeoutMs: 1_000
      }
    });
  });
});

describe("SQLite concurrent atomic persistence contract", () => {
  let tempDir: string;
  let dbPath: string;
  let bundles: RepositoryBundle[];

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-repository-race-"));
    dbPath = join(tempDir, "gateway.sqlite");
    const storageConfig: StorageBackendConfig = {
      backend: "sqlite",
      sqlite: {
        filename: dbPath,
        busyTimeoutMs: 5_000,
        readonly: false
      }
    };
    bundles = [
      await bootstrapRepositoryBundle({ storageConfig }),
      await bootstrapRepositoryBundle({ storageConfig })
    ];
  });

  afterEach(async () => {
    await Promise.all(bundles.map(async (bundle) => await bundle.close()));
    await rm(tempDir, { recursive: true, force: true });
  });

  it("returns one provision and one dispatch claim across independent connections", async () => {
    const firstBundle = bundles[0];
    const secondBundle = bundles[1];
    if (firstBundle === undefined || secondBundle === undefined) {
      throw new Error("SQLite race bundles were not initialized");
    }
    const wallet = await firstBundle.walletRepository.create(walletInput("wlt_sqlite_race", "nyx_sqlite_race", false));
    const intent = {
      ...intentInput("prep_sqlite_race", wallet),
      idempotencyKey: "idem_sqlite_race",
      expiresAt: "2030-01-01T01:00:00.000Z"
    };
    await firstBundle.unitOfWork.createIntentWithApproval({
      intent,
      approval: {
        id: "appr_sqlite_race",
        txIntentId: intent.id,
        approverNyxUserId: intent.ownerNyxUserId,
        channel: "LOCAL",
        status: "PENDING",
        expiresAt: intent.expiresAt
      }
    });
    await firstBundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: intent.ownerNyxUserId,
      approvalId: "appr_sqlite_race",
      decision: "APPROVE",
      decidedAt: "2030-01-01T00:01:00.000Z"
    });

    const claimInput = {
      prepareId: intent.id,
      ownerNyxUserId: intent.ownerNyxUserId,
      walletId: intent.walletId,
      walletType: "EOA" as const,
      operation: "TRANSFER" as const,
      chainId: intent.chainId,
      payloadHash: intent.payloadHash,
      workerDispatchRef: "dispatch-ref-sqlite-race",
      claimedAt: "2030-01-01T00:02:00.000Z"
    };
    const claims = await Promise.all([
      firstBundle.unitOfWork.claimDispatch(claimInput),
      secondBundle.unitOfWork.claimDispatch(claimInput)
    ]);
    expect(claims.map((claim) => claim.outcome).sort()).toEqual(["CLAIMED", "EXISTING"]);
    expect(new Set(claims.map((claim) => claim.dispatch.prepareId))).toEqual(new Set([intent.id]));

    const provisionInput = {
      id: "prov_sqlite_race_a",
      ownerNyxUserId: intent.ownerNyxUserId,
      walletType: "EOA" as const,
      idempotencyKey: "provision-key-sqlite-race",
      payloadHash: sha256("sqlite-race-provision"),
      expiresAt: "2030-01-01T01:00:00.000Z"
    };
    const provisions = await Promise.all([
      firstBundle.unitOfWork.createOrGetWalletProvision(provisionInput),
      secondBundle.unitOfWork.createOrGetWalletProvision({ ...provisionInput, id: "prov_sqlite_race_b" })
    ]);
    expect(new Set(provisions.map((provision) => provision.id)).size).toBe(1);

    const verifier = await createDatabaseClient({ filename: dbPath, busyTimeoutMs: 5_000, readonly: false });
    try {
      await expect(
        verifier.get<{ count: number }>("SELECT COUNT(*) AS count FROM tx_dispatches WHERE prepare_id = ?", intent.id)
      ).resolves.toEqual({ count: 1 });
      await expect(
        verifier.get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM wallet_provisions WHERE owner_nyx_user_id = ? AND idempotency_key = ?",
          [intent.ownerNyxUserId, provisionInput.idempotencyKey]
        )
      ).resolves.toEqual({ count: 1 });
    } finally {
      await closeDatabaseClient(verifier);
    }
  });
});

describe("in-memory Postgres repository contract", () => {
  let bundle: RepositoryBundle | undefined;

  beforeEach(async () => {
    const client = createInMemoryPostgresClient();
    await migratePostgresDatabase(client);
    bundle = createPostgresRepositoryBundle(client, {
      backend: "postgres",
      sqlite: {
        filename: ":memory:",
        busyTimeoutMs: 1_000,
        readonly: false
      },
      postgres: {
        connectionString: "postgres://gateway_user:TEST_ONLY_DSN_PASSWORD@memory.local/gateway",
        sslMode: "disable",
        maxPoolSize: 1,
        statementTimeoutMs: 1_000
      }
    });
  });

  afterEach(async () => {
    await bundle?.close();
  });

  it("runs the same repository semantics through the Postgres SQL implementation without external infrastructure", async () => {
    expect(bundle).toBeDefined();
    if (bundle === undefined) {
      throw new Error("Postgres repository bundle was not initialized");
    }

    await expectCoreRepositorySemantics(bundle, "postgres_mem");

    expect(bundle.backend).toBe("postgres");
    expect(JSON.stringify(bundle.diagnostics)).not.toContain("TEST_ONLY_DSN_PASSWORD");
  });

});

describe("Postgres migration ledger contract", () => {
  it("does not execute application DDL after the current migration marker is durable", async () => {
    const executedSql: string[] = [];
    const client = createInMemoryPostgresClient(executedSql);

    try {
      await migratePostgresDatabase(client);
      executedSql.length = 0;

      await migratePostgresDatabase(client);

      expect(executedSql.some((statement) => statement.includes("SELECT id FROM schema_migrations"))).toBe(true);
      expect(executedSql.filter(isApplicationDdlStatement)).toEqual([]);
    } finally {
      await client.close();
    }
  });
});

describe("Postgres schema contract", () => {
  it("defines migration SQL for every persisted repository table without secret-looking columns", () => {
    const sql = postgresSchemaMigrationStatements.join("\n");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS wallet_profiles");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS tx_intents");
    expect(sql).toContain("CA_RECOVER");
    expect(sql).toContain("CA_GUARDIAN_MUTATION");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS approval_events");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS audit_events");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS wallet_provisions");
    expect(sql).toContain("wallet_provisions_status_updated_idx");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS ca_auth_sessions");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS tx_dispatches");
    expect(sql).toContain("0002_wp02_atomic_persistence_unit_of_work");
    expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
    expect(() => assertNoForbiddenSecretColumnDefinitions(databaseColumnDefinitions)).not.toThrow();
  });

  it("rejects forbidden secret-like column names for every backend guard", () => {
    expect(() =>
      assertNoForbiddenSecretColumnDefinitions([
        ...databaseColumnDefinitions,
        { tableName: "wallet_profiles", columnName: "private_key_material" }
      ])
    ).toThrow(/Forbidden raw secret column detected in wallet_profiles: private_key_material/u);

    for (const prohibited of [
      "verification_code",
      "verification_document",
      "guardian_proof",
      "manager_key",
      "keystore_path",
      "raw_signed_transaction",
      "encrypted_signed_transaction",
      "journal_encryption_key",
      "provider_payload",
      "signed_transaction_nonce"
    ]) {
      expect(() =>
        assertNoForbiddenSecretColumnDefinitions([
          ...databaseColumnDefinitions,
          { tableName: "ca_auth_sessions", columnName: prohibited }
        ])
      ).toThrow(new RegExp(prohibited, "u"));
    }
  });
});

describe("SQLite additive migration contract", () => {
  it("preserves legacy rows and records the domain-intent ledger across idempotent reruns", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-legacy-migration-"));
    const db = await createDatabaseClient({
      filename: join(tempDir, "legacy.sqlite"),
      busyTimeoutMs: 1_000,
      readonly: false
    });
    try {
      await db.exec(`CREATE TABLE wallet_profiles (
        id TEXT PRIMARY KEY,
        owner_nyx_user_id TEXT NOT NULL,
        wallet_type TEXT NOT NULL,
        label TEXT,
        base_address TEXT NOT NULL,
        aelf_address TEXT,
        tdvv_address TEXT,
        ca_hash TEXT,
        ca_address TEXT,
        storage_ref TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.run(
        `INSERT INTO wallet_profiles (
          id, owner_nyx_user_id, wallet_type, label, base_address, aelf_address, tdvv_address,
          ca_hash, ca_address, storage_ref, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          "wlt_legacy",
          "nyx_legacy",
          "EOA",
          "Legacy wallet",
          "BASE_LEGACY",
          "ELF_BASE_LEGACY_AELF",
          "ELF_BASE_LEGACY_tDVV",
          null,
          null,
          "wallet-store://nyx_legacy/wlt_legacy",
          1,
          "2029-01-01T00:00:00.000Z",
          "2029-01-01T00:00:00.000Z"
        ]
      );
      await db.exec(`CREATE TABLE tx_intents (
        id TEXT PRIMARY KEY,
        owner_nyx_user_id TEXT NOT NULL,
        wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
        operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'APPROVE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION')),
        chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
        from_address TEXT NOT NULL,
        to_address TEXT,
        symbol TEXT,
        human_amount TEXT,
        raw_amount TEXT,
        memo TEXT,
        payload_hash TEXT NOT NULL,
        idempotency_key TEXT,
        status TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        estimated_fee_json TEXT,
        approval_id TEXT,
        expires_at TEXT NOT NULL,
        tx_id TEXT,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await db.run(
        `INSERT INTO tx_intents (
          id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, to_address,
          symbol, human_amount, raw_amount, memo, payload_hash, idempotency_key, status,
          risk_level, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          "prep_legacy",
          "nyx_legacy",
          "wlt_legacy",
          "TRANSFER",
          "AELF",
          "ELF_BASE_LEGACY_AELF",
          "ELF_DESTINATION_AELF",
          "ELF",
          "1",
          "100000000",
          "legacy",
          sha256("legacy-payload"),
          "idem_legacy",
          "PENDING_APPROVAL",
          "LOW",
          "2030-01-01T01:00:00.000Z",
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:00.000Z"
        ]
      );

      await migrateDatabase(db);
      await migrateDatabase(db);

      await expect(
        db.get<{ id: string; ownerNyxUserId: string }>(
          `SELECT id, owner_nyx_user_id AS ownerNyxUserId FROM wallet_profiles WHERE id = ?`,
          "wlt_legacy"
        )
      ).resolves.toEqual({ id: "wlt_legacy", ownerNyxUserId: "nyx_legacy" });
      await expect(
        db.get<{
          id: string;
          operation: string;
          domainKind: string | null;
          domainPayloadJson: string | null;
        }>(
          `SELECT id, operation, domain_kind AS domainKind, domain_payload_json AS domainPayloadJson
             FROM tx_intents WHERE id = ?`,
          "prep_legacy"
        )
      ).resolves.toEqual({
        id: "prep_legacy",
        operation: "TRANSFER",
        domainKind: null,
        domainPayloadJson: null
      });
      const tables = await db.all<Array<{ name: string }>>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?, ?) ORDER BY name`,
        ["wallet_provisions", "ca_auth_sessions", "tx_dispatches"]
      );
      expect(tables.map((table) => table.name)).toEqual([
        "ca_auth_sessions",
        "tx_dispatches",
        "wallet_provisions"
      ]);
      const ledgers = await db.all<Array<{ id: string }>>(
        "SELECT id FROM schema_migrations ORDER BY id"
      );
      expect(ledgers.map((ledger) => ledger.id)).toEqual([
        "0001_wp03_persistence_repositories",
        "0002_wp02_atomic_persistence_unit_of_work",
        "0003_v030_domain_intent_metadata",
        "0004_m11_external_approval_delivery",
        "0005_m11_external_approval_poll_fencing",
        "0006_m11_approval_provider_convergence",
        "0007_m11_external_approval_constraint_convergence",
        "0008_m12_token_operation_inventory",
        "0009_m18_fixture_operation_inventory"
      ]);
    } finally {
      await closeDatabaseClient(db);
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

const livePostgresDsn = process.env.GATEWAY_POSTGRES_TEST_DSN;
const describeLivePostgres = livePostgresDsn === undefined || livePostgresDsn.trim() === "" ? describe.skip : describe;

describeLivePostgres("live Postgres repository contract", () => {
  let bundle: RepositoryBundle | undefined;
  let seed: string;

  beforeEach(async () => {
    bundle = undefined;
    seed = `postgres_${Date.now()}`;
    bundle = await bootstrapRepositoryBundle({
      env: {
        GATEWAY_STORAGE_BACKEND: "postgres",
        GATEWAY_POSTGRES_CONNECTION_STRING: livePostgresDsn,
        GATEWAY_POSTGRES_SSL_MODE: "prefer"
      }
    });
  });

  afterEach(async () => {
    const initializedBundle = bundle;
    bundle = undefined;
    if (initializedBundle === undefined) {
      return;
    }

    await initializedBundle.close();
    const client = createPostgresClient({
      connectionString: livePostgresDsn as string,
      sslMode: "prefer",
      maxPoolSize: 1,
      statementTimeoutMs: 15_000
    });
    const ownerIds = [`nyx_${seed}`, `nyx_${seed}_other`];
    try {
      await client.transaction(async (tx) => {
        await tx.query("DELETE FROM audit_events WHERE nyx_user_id = ANY($1::text[])", [ownerIds]);
        await tx.query("DELETE FROM tx_dispatches WHERE owner_nyx_user_id = ANY($1::text[])", [ownerIds]);
        await tx.query("DELETE FROM ca_auth_sessions WHERE owner_nyx_user_id = ANY($1::text[])", [ownerIds]);
        await tx.query("DELETE FROM approval_events WHERE approver_nyx_user_id = ANY($1::text[])", [ownerIds]);
        await tx.query("DELETE FROM tx_intents WHERE owner_nyx_user_id = ANY($1::text[])", [ownerIds]);
        await tx.query("DELETE FROM wallet_provisions WHERE owner_nyx_user_id = ANY($1::text[])", [ownerIds]);
        await tx.query("DELETE FROM wallet_profiles WHERE owner_nyx_user_id = ANY($1::text[])", [ownerIds]);
      });
    } finally {
      await client.close();
    }
  });

  it("passes the same repository contract when an operator supplies a test DSN", async () => {
    expect(bundle).toBeDefined();
    if (bundle === undefined) {
      throw new Error("Live Postgres repository bundle was not initialized");
    }

    await expectCoreRepositorySemantics(bundle, seed);
    expect(bundle.backend).toBe("postgres");
    expect(JSON.stringify(bundle.diagnostics)).not.toContain(livePostgresDsn as string);
  });
});

async function expectCoreRepositorySemantics(bundle: RepositoryBundle, seed: string): Promise<void> {
  const wallet = await bundle.walletRepository.create(walletInput(`wlt_${seed}_primary`, `nyx_${seed}`, true));
  const secondaryWallet = await bundle.walletRepository.create(
    walletInput(`wlt_${seed}_secondary`, `nyx_${seed}`, false)
  );
  const otherOwnerWallet = await bundle.walletRepository.create(
    walletInput(`wlt_${seed}_other`, `nyx_${seed}_other`, true)
  );

  await expect(bundle.walletRepository.listByOwner(`nyx_${seed}`)).resolves.toEqual([wallet, secondaryWallet]);
  await expect(bundle.walletRepository.setActive(`nyx_${seed}`, secondaryWallet.id)).resolves.toMatchObject({
    id: secondaryWallet.id,
    active: true
  });
  await expect(bundle.walletRepository.getByOwner(`nyx_${seed}`, wallet.id)).resolves.toMatchObject({
    active: false
  });

  const atomicIntent = {
    ...intentInput(`prep_${seed}_atomic_winner`, secondaryWallet),
    idempotencyKey: `idem_${seed}_atomic_winner`,
    humanAmount: null,
    rawAmount: null,
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  };
  const atomicWinner = await bundle.unitOfWork.createIntentWithApproval({
    intent: atomicIntent,
    approval: {
      id: `appr_${seed}_atomic_winner`,
      txIntentId: atomicIntent.id,
      approverNyxUserId: atomicIntent.ownerNyxUserId,
      channel: "LOCAL",
      status: "PENDING",
      expiresAt: atomicIntent.expiresAt,
      createdAt: atomicIntent.createdAt
    }
  });
  const losingIntentId = `prep_${seed}_atomic_loser`;
  const losingApprovalId = `appr_${seed}_atomic_loser`;
  await expect(
    bundle.unitOfWork.createIntentWithApproval({
      intent: { ...atomicIntent, id: losingIntentId },
      approval: {
        id: losingApprovalId,
        txIntentId: losingIntentId,
        approverNyxUserId: atomicIntent.ownerNyxUserId,
        channel: "LOCAL",
        status: "PENDING",
        expiresAt: atomicIntent.expiresAt,
        createdAt: atomicIntent.createdAt
      }
    })
  ).resolves.toEqual(atomicWinner);
  await expect(bundle.txIntentRepository.getByOwner(atomicIntent.ownerNyxUserId, losingIntentId)).resolves.toBeUndefined();
  await expect(bundle.approvalEventRepository.getById(losingApprovalId)).resolves.toBeUndefined();
  await expect(
    bundle.unitOfWork.createIntentWithApproval({
      intent: { ...atomicIntent, id: losingIntentId, payloadHash: sha256(`${seed}:different-atomic-payload`) },
      approval: {
        id: losingApprovalId,
        txIntentId: losingIntentId,
        approverNyxUserId: atomicIntent.ownerNyxUserId,
        channel: "LOCAL",
        status: "PENDING",
        expiresAt: atomicIntent.expiresAt,
        createdAt: atomicIntent.createdAt
      }
    })
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } satisfies Partial<AtomicPersistenceError>);
  await expect(
    bundle.unitOfWork.createIntentWithApproval({
      intent: {
        ...atomicIntent,
        id: `${losingIntentId}_wallet_mismatch`,
        walletId: wallet.id,
        fromAddress: wallet.aelfAddress ?? `ELF_${wallet.baseAddress}_AELF`
      },
      approval: {
        id: `${losingApprovalId}_wallet_mismatch`,
        txIntentId: `${losingIntentId}_wallet_mismatch`,
        approverNyxUserId: atomicIntent.ownerNyxUserId,
        channel: "LOCAL",
        status: "PENDING",
        expiresAt: atomicIntent.expiresAt,
        createdAt: atomicIntent.createdAt
      }
    })
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } satisfies Partial<AtomicPersistenceError>);

  const domainFixture = domainIntentFixture(seed);
  const domainIds = [`prep_${seed}_domain`, `appr_${seed}_domain`, `prep_${seed}_domain_retry`, `appr_${seed}_domain_retry`];
  const domainService = new DomainIntentService(bundle.unitOfWork, {
    createId: () => domainIds.shift() ?? "unexpected-domain-id"
  });
  const domainPrepareInput = {
    ownerNyxUserId: secondaryWallet.ownerNyxUserId,
    walletId: secondaryWallet.id,
    chainId: domainFixture.input.chainId,
    fromAddress: secondaryWallet.aelfAddress ?? `ELF_${secondaryWallet.baseAddress}_AELF`,
    toAddress: "ELF_DAO_AELF",
    kind: domainFixture.input.kind,
    idempotencyKey: `idem_${seed}_domain`,
    workflowId: domainFixture.input.workflowId,
    workflowStage: domainFixture.input.workflowStage,
    payload: domainFixture.input.payload,
    summary: domainFixture.input.summary,
    providerSnapshot: domainFixture.input.providerSnapshot,
    riskLevel: "MEDIUM" as const,
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z"
  };
  const domainWinner = await domainService.prepare(domainPrepareInput);
  expect(domainWinner.intent).toMatchObject(domainFixture.metadata);
  await expect(
    bundle.txIntentRepository.getByOwner(domainPrepareInput.ownerNyxUserId, domainWinner.intent.id)
  ).resolves.toEqual(domainWinner.intent);
  await expect(domainService.prepare(domainPrepareInput)).resolves.toEqual(domainWinner);

  const intent = await bundle.txIntentRepository.create({
    ...intentInput(`prep_${seed}_1`, secondaryWallet),
    createdAt: new Date("2030-01-01T00:01:00.000Z"),
    updatedAt: new Date("2030-01-01T00:01:00.000Z")
  });
  await expect(bundle.txIntentRepository.findByIdempotencyKey(`nyx_${seed}`, `idem_${seed}`)).resolves.toEqual(
    intent
  );
  await expect(
    bundle.txIntentRepository.updateStatus(`nyx_${seed}`, intent.id, {
      status: "SENT",
      txId: `tx_${seed}`,
      updatedAt: new Date("2030-01-01T00:02:00.000Z")
    })
  ).resolves.toMatchObject({
    id: intent.id,
    status: "SENT",
    txId: `tx_${seed}`
  });
  await bundle.txIntentRepository.create({
    ...intentInput(`prep_${seed}_denied`, secondaryWallet),
    idempotencyKey: `idem_${seed}_denied`,
    rawAmount: "999",
    status: "DENIED",
    createdAt: new Date("2030-01-01T00:03:00.000Z"),
    updatedAt: new Date("2030-01-01T00:03:00.000Z")
  });
  await bundle.txIntentRepository.create({
    ...intentInput(`prep_${seed}_failed`, secondaryWallet),
    idempotencyKey: `idem_${seed}_failed`,
    rawAmount: "777",
    status: "FAILED",
    createdAt: new Date("2030-01-01T00:04:00.000Z"),
    updatedAt: new Date("2030-01-01T00:04:00.000Z")
  });
  await expect(
    bundle.txIntentRepository.sumRawAmount({
      ownerNyxUserId: `nyx_${seed}`,
      chainId: "AELF",
      symbol: "ELF",
      createdAtFromInclusive: new Date("2030-01-01T00:00:00.000Z"),
      createdAtToExclusive: new Date("2030-01-02T00:00:00.000Z")
    })
  ).resolves.toBe(125000000n);
  await expect(
    bundle.txIntentRepository.sumRawAmount({
      ownerNyxUserId: `nyx_${seed}`,
      chainId: "AELF",
      symbol: "ELF",
      statuses: ["DENIED"],
      createdAtFromInclusive: new Date("2030-01-01T00:00:00.000Z"),
      createdAtToExclusive: new Date("2030-01-02T00:00:00.000Z")
    })
  ).resolves.toBe(999n);

  const caWallet = await bundle.walletRepository.create(caWalletInput(`wlt_${seed}_ca`, `nyx_${seed}`));
  const recoverPayload = caRecoverPayload(caWallet);
  const guardianPayload = caGuardianPayload(caWallet);
  const caIntent = await bundle.txIntentRepository.create({
    ...caOperationIntentInput(`prep_${seed}_ca_recover`, caWallet, recoverPayload),
    idempotencyKey: `idem_${seed}_ca_recover`,
    createdAt: new Date("2030-01-01T00:04:30.000Z"),
    updatedAt: new Date("2030-01-01T00:04:30.000Z")
  });
  const guardianIntent = await bundle.txIntentRepository.create({
    ...caOperationIntentInput(`prep_${seed}_ca_guardian`, caWallet, guardianPayload),
    idempotencyKey: `idem_${seed}_ca_guardian`,
    createdAt: new Date("2030-01-01T00:04:45.000Z"),
    updatedAt: new Date("2030-01-01T00:04:45.000Z")
  });
  await expect(
    bundle.txIntentRepository.create({
      ...caOperationIntentInput(`prep_${seed}_ca_mismatch`, caWallet, recoverPayload),
      idempotencyKey: `idem_${seed}_ca_mismatch`,
      payloadHash: sha256("mismatched-ca-payload")
    })
  ).rejects.toThrow(/payload_hash must match CA operation public payload hash/u);
  await expect(
    bundle.txIntentRepository.create({
      ...caOperationIntentInput(`prep_${seed}_ca_secret`, caWallet, recoverPayload),
      idempotencyKey: `idem_${seed}_ca_secret`,
      memo: JSON.stringify({
        ...recoverPayload,
        providerToken: "Bearer local-provider-token"
      })
    })
  ).rejects.toThrow(/CA_OPERATION_SECRET_MATERIAL/u);
  await expect(
    bundle.txIntentRepository.create({
      ...caOperationIntentInput(`prep_${seed}_ca_eoa`, secondaryWallet, {
        ...recoverPayload,
        walletId: secondaryWallet.id,
        fromAddress: "ELF_EOAPUBLIC_AELF",
        caHash: "ca_hash_public_eoa_attempt",
        caAddress: "ELF_PUBLICCA_AELF"
      }),
      idempotencyKey: `idem_${seed}_ca_eoa`
    })
  ).rejects.toThrow(/CA_WALLET_REQUIRED/u);

  await expect(bundle.txIntentRepository.getByOwner(`nyx_${seed}`, caIntent.id)).resolves.toMatchObject({
    operation: "CA_RECOVER",
    riskLevel: "CRITICAL",
    rawAmount: null
  });
  await expect(bundle.txIntentRepository.getByOwner(`nyx_${seed}`, guardianIntent.id)).resolves.toMatchObject({
    operation: "CA_GUARDIAN_MUTATION",
    riskLevel: "CRITICAL",
    rawAmount: null
  });

  const approval = await bundle.approvalEventRepository.create({
    id: `appr_${seed}_1`,
    txIntentId: intent.id,
    approverNyxUserId: `nyx_${seed}`,
    channel: "LOCAL",
    expiresAt: new Date("2030-01-01T00:05:00.000Z")
  });
  await expect(
    bundle.txIntentRepository.attachApproval(`nyx_${seed}`, intent.id, approval.id, "2030-01-01T00:03:00.000Z")
  ).resolves.toMatchObject({ approvalId: approval.id });
  await expect(
    bundle.approvalEventRepository.transitionStatus(approval.id, "APPROVED", "2030-01-01T00:04:00.000Z")
  ).resolves.toMatchObject({
    id: approval.id,
    status: "APPROVED",
    approvedAt: "2030-01-01T00:04:00.000Z"
  });
  await expect(bundle.approvalEventRepository.transitionStatus(approval.id, "DENIED")).rejects.toThrow(/terminal/u);

  await bundle.auditEventRepository.create({
    id: `aud_${seed}_1`,
    traceId: `trace_${seed}_1`,
    nyxUserId: `nyx_${seed}`,
    agentId: `agent_${seed}`,
    operationId: "prepareAelfTransfer",
    requestHash: sha256(`${seed}:request`),
    responseHash: sha256(`${seed}:response`),
    walletId: secondaryWallet.id,
    chainId: "AELF",
    txId: `tx_${seed}`,
    riskLevel: "LOW",
    status: "SUCCESS",
    createdAt: new Date("2030-01-01T00:06:00.000Z")
  });

  await expect(
    bundle.auditEventRepository.listForAdmin({
      limit: 5,
      operationId: "prepareAelfTransfer",
      walletId: secondaryWallet.id
    })
  ).resolves.toMatchObject([
    {
      id: `aud_${seed}_1`,
      traceId: `trace_${seed}_1`,
      operationId: "prepareAelfTransfer",
      walletId: secondaryWallet.id,
      status: "SUCCESS"
    }
  ]);

  await expectAtomicPersistenceSemantics(bundle, seed, secondaryWallet, caWallet, otherOwnerWallet);
}

async function expectAtomicPersistenceSemantics(
  bundle: RepositoryBundle,
  seed: string,
  eoaWallet: WalletProfile,
  caWallet: WalletProfile,
  otherOwnerWallet: WalletProfile
): Promise<void> {
  const provisionInput = {
    id: `prov_${seed}`,
    ownerNyxUserId: `nyx_${seed}`,
    walletType: "EOA" as const,
    label: "Repository contract provision",
    idempotencyKey: `provision-key-${seed}`,
    payloadHash: sha256(`${seed}:provision`),
    status: "PENDING" as const,
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:10:00.000Z",
    updatedAt: "2030-01-01T00:10:00.000Z"
  };
  const provision = await bundle.unitOfWork.createOrGetWalletProvision(provisionInput);
  await expect(
    bundle.unitOfWork.createOrGetWalletProvision({ ...provisionInput, id: `prov_${seed}_retry` })
  ).resolves.toEqual(provision);
  await expect(
    bundle.unitOfWork.createOrGetWalletProvision({
      ...provisionInput,
      id: `prov_${seed}_mismatch`,
      payloadHash: sha256(`${seed}:different-provision`)
    })
  ).rejects.toMatchObject({ code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } satisfies Partial<AtomicPersistenceError>);
  await expect(
    bundle.walletProvisionRepository.getByOwner(`nyx_${seed}_other`, provision.id)
  ).resolves.toBeUndefined();
  await expect(bundle.walletProvisionRepository.getByOwner("   ", provision.id)).rejects.toThrow(/must not be empty/u);
  await expect(
    bundle.unitOfWork.createOrGetWalletProvision({
      ...provisionInput,
      id: `prov_${seed}_other_owner`,
      ownerNyxUserId: `nyx_${seed}_other`
    })
  ).resolves.toMatchObject({
    id: `prov_${seed}_other_owner`,
    ownerNyxUserId: `nyx_${seed}_other`,
    idempotencyKey: provisionInput.idempotencyKey
  });
  await expect(
    bundle.unitOfWork.createOrGetWalletProvision({
      ...provisionInput,
      ownerNyxUserId: `nyx_${seed}_other`,
      idempotencyKey: `provision-key-${seed}-other-owner`
    })
  ).rejects.toMatchObject({ code: "WALLET_PROVISION_CONFLICT" } satisfies Partial<AtomicPersistenceError>);
  const createReadyProvision = async (suffix: string) => {
    const candidate = await bundle.unitOfWork.createOrGetWalletProvision({
      ...provisionInput,
      id: `prov_${seed}_${suffix}`,
      idempotencyKey: `provision-key-${seed}-${suffix}`,
      payloadHash: sha256(`${seed}:${suffix}:provision`)
    });
    await expect(
      bundle.walletProvisionRepository.transition(candidate.ownerNyxUserId, candidate.id, {
        expectedStatuses: ["PENDING"],
        status: "PROVISIONING",
        providerRef: `provider-ref-${seed}-${suffix}`,
        updatedAt: "2030-01-01T00:10:30.000Z"
      })
    ).resolves.toMatchObject({ outcome: "UPDATED", provision: { status: "PROVISIONING" } });
    return candidate;
  };
  for (const [suffix, walletId] of [
    ["cross-owner", otherOwnerWallet.id],
    ["wrong-type", caWallet.id],
    ["missing-wallet", `wlt_${seed}_missing`]
  ] as const) {
    const candidate = await createReadyProvision(suffix);
    await expect(
      bundle.walletProvisionRepository.transition(candidate.ownerNyxUserId, candidate.id, {
        expectedStatuses: ["PROVISIONING"],
        status: "ACTIVE",
        walletId,
        updatedAt: "2030-01-01T00:10:40.000Z"
      })
    ).resolves.toMatchObject({
      outcome: "STATE_MISMATCH",
      provision: { status: "PROVISIONING", walletId: null }
    });
    await expect(
      bundle.walletProvisionRepository.getByOwner(candidate.ownerNyxUserId, candidate.id)
    ).resolves.toMatchObject({ status: "PROVISIONING", walletId: null });
  }
  const directlyActivatedProvision = await createReadyProvision("valid-link");
  await expect(
    bundle.walletProvisionRepository.transition(
      directlyActivatedProvision.ownerNyxUserId,
      directlyActivatedProvision.id,
      {
        expectedStatuses: ["PROVISIONING"],
        status: "ACTIVE",
        walletId: eoaWallet.id,
        updatedAt: "2030-01-01T00:10:40.000Z"
      }
    )
  ).resolves.toMatchObject({
    outcome: "UPDATED",
    provision: { status: "ACTIVE", walletId: eoaWallet.id }
  });
  for (const providerRef of opaqueReferenceAttacks) {
    await expect(
      bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
        expectedStatuses: ["PENDING"],
        status: "PROVISIONING",
        providerRef,
        updatedAt: "2030-01-01T00:11:00.000Z"
      })
    ).rejects.toThrow(/providerRef/u);
  }
  for (const maskedIdentifier of ["owner@example.invalid*", "13800138000*", "5551234**"]) {
    await expect(
      bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
        expectedStatuses: ["PENDING"],
        status: "PROVISIONING",
        maskedIdentifier,
        updatedAt: "2030-01-01T00:11:00.000Z"
      })
    ).rejects.toThrow(/mask/u);
  }
  await expect(
    bundle.walletProvisionRepository.getByOwner(provision.ownerNyxUserId, provision.id)
  ).resolves.toMatchObject({
    status: "PENDING",
    walletId: null,
    providerRef: null,
    maskedIdentifier: null
  });
  await expect(
    bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
      expectedStatuses: ["PENDING"],
      status: "PROVISIONING",
      providerRef: "owner@example.invalid",
      updatedAt: "2030-01-01T00:11:00.000Z"
    })
  ).rejects.toThrow(/providerRef/u);
  await expect(
    bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
      expectedStatuses: ["PENDING"],
      status: "FAILED",
      errorCode: "Bearer raw-provider-token",
      updatedAt: "2030-01-01T00:11:00.000Z"
    })
  ).rejects.toThrow(/errorCode/u);
  await expect(
    bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
      expectedStatuses: ["PENDING"],
      status: "PROVISIONING",
      providerRef: `provider.ref-${seed}`,
      maskedIdentifier: "o***@example.invalid",
      updatedAt: "2030-01-01T00:11:00.000Z"
    })
  ).resolves.toMatchObject({ outcome: "UPDATED", provision: { status: "PROVISIONING" } });
  await expect(
    bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
      expectedStatuses: ["PENDING"],
      status: "FAILED",
      errorCode: "PROVIDER_FAILED",
      updatedAt: "2030-01-01T00:12:00.000Z"
    })
  ).resolves.toMatchObject({ outcome: "STATE_MISMATCH", provision: { status: "PROVISIONING" } });
  await expect(
    bundle.walletProvisionRepository.listRecoverable({ statuses: ["PROVISIONING"], limit: 100 })
  ).resolves.toContainEqual(expect.objectContaining({ id: provision.id }));
  await expect(
    bundle.walletProvisionRepository.listRecoverable({ statuses: ["PROVISIONING"], limit: 0 })
  ).rejects.toThrow(/between 1 and 100/u);
  const provisionWalletInput = walletInput(`wlt_${seed}_provisioned`, provision.ownerNyxUserId, false);
  const finalized = await bundle.unitOfWork.finalizeWalletProvision({
    ownerNyxUserId: provision.ownerNyxUserId,
    provisionId: provision.id,
    wallet: provisionWalletInput,
    updatedAt: "2030-01-01T00:12:30.000Z"
  });
  expect(finalized).toMatchObject({
    provision: { status: "ACTIVE", walletId: provisionWalletInput.id },
    wallet: { id: provisionWalletInput.id, ownerNyxUserId: provision.ownerNyxUserId }
  });
  await expect(
    bundle.unitOfWork.finalizeWalletProvision({
      ownerNyxUserId: provision.ownerNyxUserId,
      provisionId: provision.id,
      wallet: provisionWalletInput,
      updatedAt: "2030-01-01T00:12:30.000Z"
    })
  ).resolves.toEqual(finalized);
  const retryProvision = await bundle.unitOfWork.createOrGetWalletProvision({
    ...provisionInput,
    id: `prov_${seed}_retryable`,
    idempotencyKey: `provision-key-${seed}-retryable`,
    payloadHash: sha256(`${seed}:retryable-provision`)
  });
  await bundle.walletProvisionRepository.transition(retryProvision.ownerNyxUserId, retryProvision.id, {
    expectedStatuses: ["PENDING"],
    status: "FAILED",
    providerRef: `provider-ref-${seed}-retryable`,
    errorCode: "PROVIDER_TEMPORARILY_UNAVAILABLE",
    updatedAt: "2030-01-01T00:12:40.000Z"
  });
  await expect(
    bundle.walletProvisionRepository.transition(retryProvision.ownerNyxUserId, retryProvision.id, {
      expectedStatuses: ["FAILED"],
      status: "PROVISIONING",
      expectedProviderRef: `provider-ref-${seed}-retryable`,
      updatedAt: "2030-01-01T00:12:50.000Z"
    })
  ).rejects.toThrow(/explicitly retriable/u);
  await expect(
    bundle.walletProvisionRepository.transition(retryProvision.ownerNyxUserId, retryProvision.id, {
      expectedStatuses: ["FAILED"],
      status: "PROVISIONING",
      expectedProviderRef: `provider-ref-${seed}-retryable`,
      retriable: true,
      errorCode: null,
      updatedAt: "2030-01-01T00:12:50.000Z"
    })
  ).resolves.toMatchObject({ outcome: "UPDATED", provision: { status: "PROVISIONING" } });

  const caIntent = {
    ...intentInput(`prep_${seed}_ca_session`, caWallet),
    idempotencyKey: `idem_${seed}_ca_session`,
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:13:00.000Z",
    updatedAt: "2030-01-01T00:13:00.000Z"
  };
  const caApproval = {
    id: `appr_${seed}_ca_session`,
    txIntentId: caIntent.id,
    approverNyxUserId: caIntent.ownerNyxUserId,
    channel: "LOCAL" as const,
    status: "PENDING" as const,
    expiresAt: caIntent.expiresAt,
    createdAt: "2030-01-01T00:13:00.000Z"
  };
  await bundle.unitOfWork.createIntentWithApproval({ intent: caIntent, approval: caApproval });
  await bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId: caIntent.ownerNyxUserId,
    approvalId: caApproval.id,
    decision: "APPROVE",
    decidedAt: "2030-01-01T00:14:00.000Z"
  });
  await expect(
    bundle.caAuthSessionRepository.create({
      id: `cas_${seed}_raw_guardian`,
      ownerNyxUserId: caIntent.ownerNyxUserId,
      purpose: "INTENT_SEND",
      targetId: caIntent.id,
      walletId: caIntent.walletId,
      chainId: caIntent.chainId,
      payloadHash: caIntent.payloadHash,
      idempotencyKey: `ca-session-key-${seed}-raw-guardian`,
      providerSessionRef: `ca-session-ref-${seed}-raw-guardian`,
      requiredProofs: 1,
      maskedGuardiansJson: JSON.stringify([
        {
          guardianRef: "owner@example.invalid",
          type: "EMAIL",
          display: "owner@example.invalid",
          verifierOptions: [{ verifierId: "public-verifier", name: "Public verifier" }]
        }
      ]),
      expiresAt: "2030-01-01T01:00:00.000Z"
    })
  ).rejects.toThrow(/guardianRef|mask/u);
  for (const [index, display] of ["owner@example.invalid*", "13800138000*", "5551234**"].entries()) {
    const sessionId = `cas_${seed}_decorative_mask_${index}`;
    await expect(
      bundle.caAuthSessionRepository.create({
        id: sessionId,
        ownerNyxUserId: caIntent.ownerNyxUserId,
        purpose: "INTENT_SEND",
        targetId: caIntent.id,
        walletId: caIntent.walletId,
        chainId: caIntent.chainId,
        payloadHash: caIntent.payloadHash,
        idempotencyKey: `ca-session-key-${seed}-decorative-mask-${index}`,
        providerSessionRef: `ca-session-ref-${seed}-decorative-mask-${index}`,
        requiredProofs: 1,
        maskedGuardiansJson: JSON.stringify([
          {
            guardianRef: `guardian-${seed}-${index}`,
            type: index === 0 ? "EMAIL" : "PHONE",
            display,
            verifierOptions: [{ verifierId: "public-verifier", name: "Public verifier" }]
          }
        ]),
        expiresAt: "2030-01-01T01:00:00.000Z"
      })
    ).rejects.toThrow(/mask/u);
    await expect(bundle.caAuthSessionRepository.getByOwner(caIntent.ownerNyxUserId, sessionId)).resolves.toBeUndefined();
  }
  for (const [index, providerSessionRef] of opaqueReferenceAttacks.entries()) {
    const sessionId = `cas_${seed}_unsafe_ref_${index}`;
    await expect(
      bundle.caAuthSessionRepository.create({
        id: sessionId,
        ownerNyxUserId: caIntent.ownerNyxUserId,
        purpose: "INTENT_SEND",
        targetId: caIntent.id,
        walletId: caIntent.walletId,
        chainId: caIntent.chainId,
        payloadHash: caIntent.payloadHash,
        idempotencyKey: `ca-session-key-${seed}-unsafe-ref-${index}`,
        providerSessionRef,
        requiredProofs: 1,
        maskedGuardiansJson: "[]",
        expiresAt: "2030-01-01T01:00:00.000Z"
      })
    ).rejects.toThrow(/providerSessionRef/u);
    await expect(bundle.caAuthSessionRepository.getByOwner(caIntent.ownerNyxUserId, sessionId)).resolves.toBeUndefined();
  }
  const unsafeVerifierSessionId = `cas_${seed}_unsafe_verifier_ref`;
  await expect(
    bundle.caAuthSessionRepository.create({
      id: unsafeVerifierSessionId,
      ownerNyxUserId: caIntent.ownerNyxUserId,
      purpose: "INTENT_SEND",
      targetId: caIntent.id,
      walletId: caIntent.walletId,
      chainId: caIntent.chainId,
      payloadHash: caIntent.payloadHash,
      idempotencyKey: `ca-session-key-${seed}-unsafe-verifier-ref`,
      providerSessionRef: `ca-session-ref-${seed}-unsafe-verifier-ref`,
      requiredProofs: 1,
      maskedGuardiansJson: JSON.stringify([
        {
          guardianRef: `guardian-${seed}-unsafe-verifier-ref`,
          type: "EMAIL",
          display: "o***@example.invalid",
          verifierOptions: [{ verifierId: "../wallet/verifier.json", name: "Public verifier" }]
        }
      ]),
      expiresAt: "2030-01-01T01:00:00.000Z"
    })
  ).rejects.toThrow(/verifierId/u);
  await expect(
    bundle.caAuthSessionRepository.getByOwner(caIntent.ownerNyxUserId, unsafeVerifierSessionId)
  ).resolves.toBeUndefined();
  const session = await bundle.caAuthSessionRepository.create({
    id: `cas_${seed}`,
    ownerNyxUserId: caIntent.ownerNyxUserId,
    purpose: "INTENT_SEND",
    targetId: caIntent.id,
    walletId: caIntent.walletId,
    chainId: caIntent.chainId,
    payloadHash: caIntent.payloadHash,
    idempotencyKey: `ca-session-key-${seed}`,
    providerSessionRef: `ca-session-ref-${seed}`,
    requiredProofs: 1,
    acceptedProofs: 0,
    maskedGuardiansJson: JSON.stringify([
      {
        guardianRef: `guardian-${seed}`,
        type: "EMAIL",
        display: "o***@example.invalid",
        verifierOptions: [{ verifierId: "public-verifier", name: "Public verifier" }]
      },
      {
        guardianRef: `guardian-phone-${seed}`,
        type: "PHONE",
        display: "138****8000",
        verifierOptions: [{ verifierId: "public-phone-verifier", name: "Public phone verifier" }]
      }
    ]),
    expiresAt: "2030-01-01T01:00:00.000Z",
    createdAt: "2030-01-01T00:13:00.000Z",
    updatedAt: "2030-01-01T00:13:00.000Z"
  });
  await expect(bundle.caAuthSessionRepository.getByOwner(`nyx_${seed}_other`, session.id)).resolves.toBeUndefined();
  await expect(
    bundle.caAuthSessionRepository.transition(session.ownerNyxUserId, session.id, {
      expectedStatuses: ["CHALLENGE_REQUIRED"],
      status: "PROOF_PENDING",
      updatedAt: "2030-01-01T00:13:30.000Z"
    })
  ).resolves.toMatchObject({ outcome: "UPDATED", session: { status: "PROOF_PENDING" } });
  await expect(
    bundle.caAuthSessionRepository.transition(session.ownerNyxUserId, session.id, {
      expectedStatuses: ["PROOF_PENDING"],
      status: "READY",
      updatedAt: "2030-01-01T00:14:00.000Z"
    })
  ).rejects.toThrow(/all required proofs/u);
  await expect(
    bundle.caAuthSessionRepository.transition(session.ownerNyxUserId, session.id, {
      expectedStatuses: ["PROOF_PENDING"],
      status: "READY",
      requiredProofs: 1,
      acceptedProofs: 1,
      updatedAt: "2030-01-01T00:14:00.000Z"
    })
  ).resolves.toMatchObject({ outcome: "UPDATED", session: { status: "READY", acceptedProofs: 1 } });
  await expect(
    bundle.caAuthSessionRepository.listRecoverable({ statuses: ["READY"], limit: 1 })
  ).resolves.toMatchObject([{ id: session.id, status: "READY" }]);
  await expect(
    bundle.caAuthSessionRepository.listRecoverable({ statuses: ["READY"], limit: 101 })
  ).rejects.toThrow(/between 1 and 100/u);

  const claimInput = {
    caSessionId: session.id,
    prepareId: caIntent.id,
    ownerNyxUserId: caIntent.ownerNyxUserId,
    walletId: caIntent.walletId,
    walletType: "CA" as const,
    operation: "TRANSFER" as const,
    chainId: caIntent.chainId,
    payloadHash: caIntent.payloadHash,
    workerDispatchRef: `dispatch-ref-${seed}`,
    claimedAt: "2030-01-01T00:15:00.000Z"
  };
  await expect(bundle.unitOfWork.claimDispatch(claimInput)).rejects.toMatchObject({
    code: "CA_AUTH_REQUIRED"
  } satisfies Partial<AtomicPersistenceError>);
  await expect(bundle.txDispatchRepository.getByOwner(caIntent.ownerNyxUserId, caIntent.id)).resolves.toBeUndefined();
  const claimed = await bundle.unitOfWork.consumeCaSessionAndClaimDispatch(claimInput);
  await expect(
    bundle.txDispatchRepository.listRecoverable({ states: ["CLAIMED"], limit: 100 })
  ).resolves.toContainEqual(expect.objectContaining({ prepareId: caIntent.id, state: "CLAIMED" }));
  await expect(bundle.unitOfWork.consumeCaSessionAndClaimDispatch(claimInput)).resolves.toEqual({
    ...claimed,
    outcome: "EXISTING"
  });
  await expect(bundle.txDispatchRepository.getByOwner(`nyx_${seed}_other`, caIntent.id)).resolves.toBeUndefined();
  await expect(
    bundle.unitOfWork.claimDispatch({ ...claimInput, workerDispatchRef: `different-ref-${seed}` })
  ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" } satisfies Partial<AtomicPersistenceError>);

  const signedDigest = sha256(`${seed}:signed`).toUpperCase();
  const signed = await bundle.unitOfWork.markDispatchSigned({
    ownerNyxUserId: caIntent.ownerNyxUserId,
    prepareId: caIntent.id,
    txId: `tx_atomic_${seed}`,
    signedDigest,
    signedAt: "2030-01-01T00:16:00.000Z"
  });
  expect(signed.signedDigest).toBe(signedDigest.toLowerCase());
  await expect(
    bundle.unitOfWork.markDispatchSigned({
      ownerNyxUserId: caIntent.ownerNyxUserId,
      prepareId: caIntent.id,
      txId: signed.txId ?? "",
      signedDigest,
      signedAt: "2030-01-01T00:16:00.000Z"
    })
  ).resolves.toEqual(signed);
  await expect(
    bundle.txDispatchRepository.transition(caIntent.ownerNyxUserId, caIntent.id, {
      expectedStates: ["SIGNED"],
      state: "UNKNOWN",
      txId: `tx_atomic_${seed}_rewritten`,
      signedDigest: sha256(`${seed}:rewritten`),
      lastErrorCode: "WORKER_JOURNAL_AMBIGUOUS",
      updatedAt: "2030-01-01T00:16:30.000Z"
    })
  ).rejects.toThrow(/immutable/u);
  await expect(
    bundle.unitOfWork.markDispatchSubmitted({
      ownerNyxUserId: caIntent.ownerNyxUserId,
      prepareId: caIntent.id,
      txId: `tx_atomic_${seed}`,
      signedDigest,
      submittedAt: "2030-01-01T00:17:00.000Z"
    })
  ).resolves.toMatchObject({
    dispatch: { state: "SUBMITTED", txId: `tx_atomic_${seed}` },
    intent: { status: "SENT", txId: `tx_atomic_${seed}` }
  });
  await expect(bundle.unitOfWork.claimDispatch(claimInput)).resolves.toMatchObject({
    outcome: "EXISTING",
    dispatch: { state: "SUBMITTED", txId: `tx_atomic_${seed}` }
  });
  await expect(
    bundle.txDispatchRepository.listRecoverable({ states: ["CLAIMED", "SIGNED"], limit: 10 })
  ).resolves.not.toContainEqual(expect.objectContaining({ prepareId: caIntent.id }));

  for (const recoveryState of ["CLAIMED", "SIGNED"] as const) {
    const suffix = recoveryState.toLowerCase();
    const recoveryIntent = {
      ...intentInput(`prep_${seed}_recover_submitted_${suffix}`, eoaWallet),
      idempotencyKey: `idem_${seed}_recover_submitted_${suffix}`,
      expiresAt: "2030-01-01T01:00:00.000Z"
    };
    const approvalId = `appr_${seed}_recover_submitted_${suffix}`;
    await bundle.unitOfWork.createIntentWithApproval({
      intent: recoveryIntent,
      approval: {
        id: approvalId,
        txIntentId: recoveryIntent.id,
        approverNyxUserId: recoveryIntent.ownerNyxUserId,
        channel: "LOCAL",
        status: "PENDING",
        expiresAt: recoveryIntent.expiresAt
      }
    });
    await bundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: recoveryIntent.ownerNyxUserId,
      approvalId,
      decision: "APPROVE",
      decidedAt: "2029-01-01T00:00:00.000Z"
    });
    const workerDispatchRef = `dispatch-recovery-${seed}-${suffix}`;
    await bundle.unitOfWork.claimDispatch({
      prepareId: recoveryIntent.id,
      ownerNyxUserId: recoveryIntent.ownerNyxUserId,
      walletId: recoveryIntent.walletId,
      walletType: "EOA",
      operation: recoveryIntent.operation,
      chainId: recoveryIntent.chainId,
      payloadHash: recoveryIntent.payloadHash,
      workerDispatchRef
    });
    const recoveryTxId = sha256(`${seed}:${suffix}:submitted-tx`);
    const recoverySignedDigest = sha256(`${seed}:${suffix}:signed-payload`);
    if (recoveryState === "SIGNED") {
      await bundle.unitOfWork.markDispatchSigned({
        ownerNyxUserId: recoveryIntent.ownerNyxUserId,
        prepareId: recoveryIntent.id,
        txId: recoveryTxId,
        signedDigest: recoverySignedDigest
      });
    }
    const recoveryInput = {
      ownerNyxUserId: recoveryIntent.ownerNyxUserId,
      prepareId: recoveryIntent.id,
      operation: recoveryIntent.operation,
      chainId: recoveryIntent.chainId,
      payloadHash: recoveryIntent.payloadHash,
      workerDispatchRef,
      txId: recoveryTxId,
      signedDigest: recoverySignedDigest,
      intentStatus: "SENT" as const
    };
    const recovered = await bundle.unitOfWork.recoverSubmittedDispatch(recoveryInput);
    expect(recovered).toMatchObject({
      dispatch: {
        state: "SUBMITTED",
        txId: recoveryTxId,
        signedDigest: recoverySignedDigest,
        signedAt: expect.any(String),
        submittedAt: expect.any(String)
      },
      intent: { status: "SENT", txId: recoveryTxId }
    });
    await expect(bundle.unitOfWork.recoverSubmittedDispatch(recoveryInput)).resolves.toEqual(recovered);
    await expect(
      bundle.unitOfWork.recoverSubmittedDispatch({
        ...recoveryInput,
        chainId: recoveryIntent.chainId === "AELF" ? "tDVV" : "AELF"
      })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" } satisfies Partial<AtomicPersistenceError>);
  }

  const unknownIntent = {
    ...intentInput(`prep_${seed}_unknown`, eoaWallet),
    idempotencyKey: `idem_${seed}_unknown`,
    expiresAt: "2030-01-01T01:00:00.000Z"
  };
  const unknownApprovalId = `appr_${seed}_unknown`;
  await bundle.unitOfWork.createIntentWithApproval({
    intent: unknownIntent,
    approval: {
      id: unknownApprovalId,
      txIntentId: unknownIntent.id,
      approverNyxUserId: unknownIntent.ownerNyxUserId,
      channel: "LOCAL",
      status: "PENDING",
      expiresAt: unknownIntent.expiresAt
    }
  });
  await bundle.unitOfWork.decideApprovalAndIntent({
    ownerNyxUserId: unknownIntent.ownerNyxUserId,
    approvalId: unknownApprovalId,
    decision: "APPROVE",
    decidedAt: "2030-01-01T00:18:00.000Z"
  });
  for (const workerDispatchRef of opaqueReferenceAttacks) {
    await expect(
      bundle.unitOfWork.claimDispatch({
        prepareId: unknownIntent.id,
        ownerNyxUserId: unknownIntent.ownerNyxUserId,
        walletId: unknownIntent.walletId,
        walletType: "EOA",
        operation: "TRANSFER",
        chainId: unknownIntent.chainId,
        payloadHash: unknownIntent.payloadHash,
        workerDispatchRef,
        claimedAt: "2030-01-01T00:19:00.000Z"
      })
    ).rejects.toThrow(/workerDispatchRef/u);
  }
  await expect(
    bundle.txDispatchRepository.getByOwner(unknownIntent.ownerNyxUserId, unknownIntent.id)
  ).resolves.toBeUndefined();
  await bundle.unitOfWork.claimDispatch({
    prepareId: unknownIntent.id,
    ownerNyxUserId: unknownIntent.ownerNyxUserId,
    walletId: unknownIntent.walletId,
    walletType: "EOA",
    operation: "TRANSFER",
    chainId: unknownIntent.chainId,
    payloadHash: unknownIntent.payloadHash,
    workerDispatchRef: `dispatch-ref-${seed}-unknown`,
    claimedAt: "2030-01-01T00:19:00.000Z"
  });
  await expect(
    bundle.txDispatchRepository.transition(unknownIntent.ownerNyxUserId, unknownIntent.id, {
      expectedStates: ["CLAIMED"],
      state: "UNKNOWN",
      lastErrorCode: "WORKER_JOURNAL_AMBIGUOUS",
      updatedAt: "2030-01-01T00:20:00.000Z"
    })
  ).resolves.toMatchObject({ outcome: "UPDATED", dispatch: { state: "UNKNOWN" } });
  await expect(
    bundle.txDispatchRepository.listRecoverable({ states: ["CLAIMED", "SIGNED"], limit: 10 })
  ).resolves.not.toContainEqual(expect.objectContaining({ prepareId: unknownIntent.id }));
}

const opaqueReferenceAttacks = [
  "file:///Users/operator/.wallet/keystore.json",
  "/Users/operator/.wallet/keystore.json",
  "../wallet/keystore.json",
  "relative/wallet.ref",
  '{"ref":"opaque"}',
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJvd25lciJ9.signature",
  "api-token-TEST_ONLY_REDACTED",
  "provider_token_TEST_ONLY_REDACTED",
  "sk_live_TEST_ONLY_REDACTED",
  "sk-proj-TEST_ONLY_REDACTED",
  "bearer_TEST_ONLY_REDACTED",
  "SG.TEST_ONLY_REDACTED.signature"
] as const;

function walletInput(id: string, ownerNyxUserId: string, active: boolean) {
  const baseAddress = `BASE_${id}`;

  return {
    id,
    ownerNyxUserId,
    walletType: "EOA" as const,
    label: `${ownerNyxUserId} ${id}`,
    baseAddress,
    aelfAddress: `ELF_${baseAddress}_AELF`,
    tdvvAddress: `ELF_${baseAddress}_tDVV`,
    storageRef: `wallet-store://${ownerNyxUserId}/${id}`,
    active,
    createdAt: new Date("2030-01-01T00:00:00.000Z"),
    updatedAt: new Date("2030-01-01T00:00:00.000Z")
  };
}

function caWalletInput(id: string, ownerNyxUserId: string) {
  const baseAddress = `BASE${id.replace(/[^A-Za-z0-9]/gu, "")}`;

  return {
    id,
    ownerNyxUserId,
    walletType: "CA" as const,
    label: `${ownerNyxUserId} ${id}`,
    baseAddress,
    aelfAddress: `ELF_${baseAddress}_AELF`,
    tdvvAddress: `ELF_${baseAddress}_tDVV`,
    caHash: `ca_hash_public_${id}`,
    caAddress: `ELF_${baseAddress}_AELF`,
    storageRef: `wallet-store://${ownerNyxUserId}/${id}/ca-public`,
    active: false,
    createdAt: new Date("2030-01-01T00:00:30.000Z"),
    updatedAt: new Date("2030-01-01T00:00:30.000Z")
  };
}

function caRecoverPayload(wallet: WalletProfile): CaRecoverPublicPayload {
  return {
    operation: "CA_RECOVER",
    ownerNyxUserId: wallet.ownerNyxUserId,
    walletId: wallet.id,
    chainId: "AELF",
    fromAddress: wallet.aelfAddress ?? `ELF_${wallet.baseAddress}_AELF`,
    caHash: wallet.caHash ?? "",
    caAddress: wallet.caAddress ?? "",
    recoverTarget: {
      type: "manager",
      identifier: "ELF_PUBLIC_MANAGER_AELF"
    },
    reason: "Owner-approved repository contract recovery"
  };
}

function caGuardianPayload(wallet: WalletProfile): CaGuardianMutationPublicPayload {
  return {
    operation: "CA_GUARDIAN_MUTATION",
    ownerNyxUserId: wallet.ownerNyxUserId,
    walletId: wallet.id,
    chainId: "AELF",
    fromAddress: wallet.aelfAddress ?? `ELF_${wallet.baseAddress}_AELF`,
    caHash: wallet.caHash ?? "",
    caAddress: wallet.caAddress ?? "",
    action: "add",
    guardian: {
      type: "email",
      identifier: "guardian-public-hash",
      label: "Repository contract guardian"
    },
    reason: "Owner-approved repository contract guardian update"
  };
}

function caOperationIntentInput(
  id: string,
  wallet: WalletProfile,
  payload: CaRecoverPublicPayload | CaGuardianMutationPublicPayload
) {
  return {
    ...intentInput(id, wallet),
    operation: payload.operation,
    chainId: payload.chainId,
    fromAddress: payload.fromAddress,
    toAddress: payload.caAddress,
    symbol: payload.operation === "CA_RECOVER" ? "CA_RECOVER" : `guardian:${payload.action}`,
    humanAmount: null,
    rawAmount: null,
    memo: JSON.stringify(payload),
    payloadHash: computeCaOperationPayloadHash(payload),
    riskLevel: "CRITICAL" as const,
    estimatedFeeJson: null
  };
}

function intentInput(id: string, wallet: WalletProfile) {
  return {
    id,
    ownerNyxUserId: wallet.ownerNyxUserId,
    walletId: wallet.id,
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    fromAddress: wallet.aelfAddress ?? `ELF_${wallet.baseAddress}_AELF`,
    toAddress: "ELF_DESTINATION_AELF",
    symbol: "ELF",
    humanAmount: "1.25",
    rawAmount: "125000000",
    memo: "nyxid:test-transfer",
    payloadHash: sha256(`${id}:payload`),
    idempotencyKey: `idem_${wallet.ownerNyxUserId.replace(/^nyx_/u, "")}`,
    status: "PENDING_APPROVAL" as const,
    riskLevel: "LOW" as const,
    estimatedFeeJson: JSON.stringify({ symbol: "ELF", rawAmount: "100000" }),
    expiresAt: new Date("2030-01-01T00:05:00.000Z")
  };
}

function domainIntentFixture(seed: string) {
  const input = {
    kind: "DAO_VOTE",
    chainId: "AELF",
    workflowId: `workflow_${seed}_dao_vote`,
    workflowStage: "TARGET",
    payload: {
      daoId: `dao_${seed}`,
      proposalId: `proposal_${seed}`,
      votingItemId: `voting_item_${seed}`,
      option: "APPROVE",
      voteAmount: "9007199254740993",
      voteContract: "ELF_VOTE_AELF",
      votingToken: "ELF",
      expiry: "2030-01-01T00:30:00.000Z"
    },
    summary: {
      action: "Vote APPROVE",
      amount: "9007199254740993 ELF"
    },
    providerSnapshot: createProviderSnapshot({
      provider: "tomorrowdao",
      packageVersion: "0.2.0",
      chainId: "AELF",
      contracts: {
        dao: "ELF_DAO_AELF",
        vote: "ELF_VOTE_AELF"
      },
      observedAt: "2030-01-01T00:00:00.000Z",
      expiresAt: "2030-01-01T00:10:00.000Z",
      simulation: { succeeded: true }
    })
  } satisfies BuildDomainIntentMetadataInput;
  return { input, metadata: buildDomainIntentMetadata(input) };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

interface MemoryPoolResult {
  rows: unknown[];
  rowCount?: number | null;
}

interface MemoryPoolClient {
  query(text: string, values?: readonly unknown[]): Promise<MemoryPoolResult>;
  release(): void;
}

interface MemoryPool {
  query(text: string, values?: readonly unknown[]): Promise<MemoryPoolResult>;
  connect(): Promise<MemoryPoolClient>;
  end(): Promise<void>;
}

function createInMemoryPostgresClient(executedSql: string[] = []): PostgresQueryClient {
  const memoryDb = newDb({ autoCreateForeignKeyIndices: true });
  memoryDb.public.registerFunction({
    name: "length",
    args: [DataType.text],
    returns: DataType.integer,
    implementation: (value: string) => value.length
  });
  memoryDb.public.registerFunction({
    name: "pg_advisory_xact_lock",
    args: [DataType.integer, DataType.integer],
    returns: DataType.integer,
    implementation: () => 1
  });
  const adapters = memoryDb.adapters.createPg();
  const pool = new adapters.Pool() as MemoryPool;
  const successfulIdempotentDdl = new Set<string>();

  return {
    async query<Row>(text: string, values: readonly unknown[] = []) {
      executedSql.push(text.trim());
      const result = await pool.query(text, values);
      return { rows: result.rows as Row[], rowCount: result.rowCount ?? null };
    },

    async transaction<Result>(callback: (client: PostgresQueryClient) => Promise<Result>) {
      const client = await pool.connect();
      const txClient: PostgresQueryClient = {
        async query<Row>(text: string, values: readonly unknown[] = []) {
          const normalizedSql = text.trim();
          executedSql.push(normalizedSql);
          if (isRepeatPgMemIdempotentDdl(normalizedSql, successfulIdempotentDdl)) {
            return { rows: [], rowCount: 0 };
          }
          const result = await client.query(text, values);
          rememberPgMemIdempotentDdl(normalizedSql, successfulIdempotentDdl);
          return { rows: result.rows as Row[], rowCount: result.rowCount ?? null };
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

function isApplicationDdlStatement(statement: string): boolean {
  return (
    /^\s*(?:(?:ALTER|DROP)\s+TABLE|CREATE\s+(?:UNIQUE\s+)?(?:INDEX|TABLE))\b/iu.test(statement) &&
    !statement.includes("schema_migrations")
  );
}

function isRepeatPgMemIdempotentDdl(statement: string, successfulStatements: ReadonlySet<string>): boolean {
  return isPgMemIdempotentDdl(statement) && successfulStatements.has(statement);
}

function rememberPgMemIdempotentDdl(statement: string, successfulStatements: Set<string>): void {
  if (isPgMemIdempotentDdl(statement)) {
    successfulStatements.add(statement);
  }
}

function isPgMemIdempotentDdl(statement: string): boolean {
  return /^\s*CREATE\s+(?:INDEX|TABLE)\s+IF\s+NOT\s+EXISTS\b/iu.test(statement);
}
