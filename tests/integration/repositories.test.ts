import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase, migrateDatabase } from "../../src/db/migrate.js";
import { createApprovalEventRepository } from "../../src/db/repositories/approval-event-repository.js";
import { createAuditEventRepository } from "../../src/db/repositories/audit-event-repository.js";
import { createTxDispatchRepository } from "../../src/db/repositories/tx-dispatch-repository.js";
import {
  createTxIntentRepository,
  type CreateTxIntentInput
} from "../../src/db/repositories/tx-intent-repository.js";
import { createWalletProfileRepository, type WalletProfile } from "../../src/db/repositories/wallet-profile-repository.js";
import { createSqliteGatewayUnitOfWork } from "../../src/db/unit-of-work.js";
import {
  buildDomainIntentMetadata,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import type { TokenOperationKind } from "../../src/domain/token-operation.js";
import {
  domainTxOperations,
  fixtureFoundationTxOperations,
  postgresV034TokenOperationMigrationStatements,
  txDispatchOperations,
  txOperations
} from "../../src/db/schema.js";

const tables = ["wallet_profiles", "tx_intents", "approval_events", "audit_events"] as const;
const forbiddenColumnFragments = [
  "private_key",
  "privatekey",
  "mnemonic",
  "wallet_password",
  "walletpassword",
  "raw_keystore",
  "rawkeystore",
  "authorization",
  "delegation_token",
  "provider_secret",
  "secret"
];

describe("SQLite repository persistence", () => {
  let tempDir: string;
  let dbPath: string;
  let db: SqliteDatabase;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-db-"));
    dbPath = join(tempDir, "gateway.sqlite");
    db = await bootstrapDatabase({ filename: dbPath, busyTimeoutMs: 1_000, readonly: false });
  });

  afterEach(async () => {
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("creates schema tables without raw secret columns", async () => {
    for (const table of tables) {
      const columns = await db.all<{ name: string }[]>(`PRAGMA table_info(${table})`);
      const columnNames = columns.map((column) => column.name.toLowerCase());

      expect(columnNames.length).toBeGreaterThan(0);
      for (const forbidden of forbiddenColumnFragments) {
        expect(columnNames.some((name) => name.includes(forbidden))).toBe(false);
      }
    }
  });

  it("keeps TypeScript and PostgreSQL Token operation inventories exact", () => {
    const domainOperations = [
      "AWAKEN_SWAP_APPROVE",
      "AWAKEN_SWAP",
      "DAO_PROPOSAL_CREATE",
      "DAO_VOTE",
      "NFT_COLLECTION_CREATE_APPROVE",
      "NFT_COLLECTION_CREATE",
      "NFT_ITEM_CREATE",
      "NFT_LIST_APPROVE",
      "NFT_LIST",
      "NFT_BUY_APPROVE",
      "NFT_BUY",
      "NFT_TRANSFER",
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ] as const;
    expect(domainTxOperations).toEqual(domainOperations);
    expect(txOperations).toEqual([
      "TRANSFER",
      "CONTRACT_WRITE",
      "APPROVE",
      "CA_RECOVER",
      "CA_GUARDIAN_MUTATION",
      ...domainOperations
    ]);
    expect(txDispatchOperations).toEqual([
      "TRANSFER",
      "CONTRACT_WRITE",
      "CA_RECOVER",
      "CA_GUARDIAN_MUTATION",
      ...domainOperations,
      ...fixtureFoundationTxOperations
    ]);
    const postgresSql = postgresV034TokenOperationMigrationStatements.join("\n");
    for (const operation of txOperations) {
      expect(postgresSql).toContain(`'${operation}'`);
    }
    const dispatchSql = postgresV034TokenOperationMigrationStatements
      .filter((statement) => statement.includes("tx_dispatches"))
      .join("\n");
    expect(dispatchSql).not.toContain("'APPROVE'");
  });

  it("isolates wallet profile reads and active wallet changes by owner", async () => {
    const walletRepository = createWalletProfileRepository(db);

    const alicePrimary = await walletRepository.create(walletInput("wlt_alice_primary", "nyx_alice", true));
    const aliceSecondary = await walletRepository.create(walletInput("wlt_alice_secondary", "nyx_alice", false));
    const bobPrimary = await walletRepository.create(walletInput("wlt_bob_primary", "nyx_bob", true));

    await expect(
      walletRepository.create({
        ...walletInput("wlt_secret_ref", "nyx_alice", false),
        storageRef: "TEST_ONLY_PRIVATE_KEY_SHOULD_NOT_PERSIST"
      })
    ).rejects.toThrow(/storage_ref/u);

    await expect(walletRepository.listByOwner("nyx_alice")).resolves.toEqual([alicePrimary, aliceSecondary]);
    await expect(walletRepository.getByOwner("nyx_alice", bobPrimary.id)).resolves.toBeUndefined();

    await expect(walletRepository.setActive("nyx_alice", bobPrimary.id)).resolves.toBeUndefined();
    await expect(walletRepository.getByOwner("nyx_bob", bobPrimary.id)).resolves.toMatchObject({ active: true });

    await expect(walletRepository.setActive("nyx_alice", aliceSecondary.id)).resolves.toMatchObject({
      id: aliceSecondary.id,
      active: true
    });
    await expect(walletRepository.getByOwner("nyx_alice", alicePrimary.id)).resolves.toMatchObject({ active: false });
  });

  it("persists transfer intents with owner-scoped idempotency lookup", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const intentRepository = createTxIntentRepository(db);
    const wallet = await walletRepository.create(walletInput("wlt_alice_intent", "nyx_alice", true));

    const intent = await intentRepository.create(intentInput("prep_alice_1", wallet, "idem-transfer-1"));

    await expect(
      intentRepository.create({
        ...intentInput("prep_alice_raw_payload", wallet, "idem-transfer-raw"),
        payloadHash: "TEST_ONLY_PRIVATE_KEY_SHOULD_NOT_PERSIST"
      })
    ).rejects.toThrow(/payload_hash/u);
    await expect(intentRepository.findByIdempotencyKey("nyx_alice", "idem-transfer-1")).resolves.toEqual(intent);
    await expect(intentRepository.findByIdempotencyKey("nyx_bob", "idem-transfer-1")).resolves.toBeUndefined();
    await expect(
      intentRepository.create({ ...intentInput("prep_alice_duplicate", wallet, "idem-transfer-1") })
    ).rejects.toThrow();
  });

  it("accepts the exact Token operation inventory and rejects invented operations in fresh SQLite", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const wallet = await walletRepository.create(walletInput("wlt_token_inventory", "nyx_token", true));
    const operations = [
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ] as const;

    for (const [index, operation] of operations.entries()) {
      await expect(
        db.run(
          `INSERT INTO tx_intents (
             id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address,
             payload_hash, status, risk_level, domain_kind, workflow_id, workflow_stage,
             domain_payload_json, provider_snapshot_json, summary_json, expires_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `prep_token_inventory_${index}`,
            wallet.ownerNyxUserId,
            wallet.id,
            operation,
            operation === "TOKEN_ISSUE" ? "tDVV" : "AELF",
            wallet.aelfAddress,
            sha256(`${operation}:payload`),
            "PENDING_APPROVAL",
            "LOW",
            operation,
            `workflow-token-${index}`,
            operation === "TOKEN_SEED_PAYMENT_APPROVE" || operation === "TOKEN_SEED_APPROVE"
              ? "PREREQUISITE"
              : "TARGET",
            "{}",
            "{}",
            "{}",
            "2030-01-01T00:05:00.000Z",
            "2030-01-01T00:00:00.000Z",
            "2030-01-01T00:00:00.000Z"
          ]
        )
      ).resolves.toBeDefined();
    }

    await expect(
      db.run(
        `INSERT INTO tx_intents (
           id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address,
           payload_hash, status, risk_level, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          "prep_token_invented",
          wallet.ownerNyxUserId,
          wallet.id,
          "TOKEN_ARBITRARY_CALL",
          "AELF",
          wallet.aelfAddress,
          sha256("invented:payload"),
          "PENDING_APPROVAL",
          "LOW",
          "2030-01-01T00:05:00.000Z",
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:00.000Z"
        ]
      )
    ).rejects.toThrow();

    await expect(
      db.run(
        `INSERT INTO tx_intents (
           id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address,
           payload_hash, status, risk_level, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'TOKEN_CREATE', 'AELF', ?, ?, 'PENDING_APPROVAL', 'LOW', ?, ?, ?)`,
        [
          "prep_token_missing_metadata",
          wallet.ownerNyxUserId,
          wallet.id,
          wallet.aelfAddress,
          sha256("token-missing-metadata"),
          "2030-01-01T00:05:00.000Z",
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:00.000Z"
        ]
      )
    ).rejects.toThrow();
    await expect(
      db.run(
        `INSERT INTO tx_intents (
           id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
           status, risk_level, domain_kind, workflow_id, workflow_stage, domain_payload_json,
           provider_snapshot_json, summary_json, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'TOKEN_CREATE', 'AELF', ?, ?, 'PENDING_APPROVAL', 'LOW',
           'TOKEN_ISSUE', 'workflow-mismatch', 'TARGET', '{}', '{}', '{}', ?, ?, ?)`,
        [
          "prep_token_domain_mismatch",
          wallet.ownerNyxUserId,
          wallet.id,
          wallet.aelfAddress,
          sha256("token-domain-mismatch"),
          "2030-01-01T00:05:00.000Z",
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:00.000Z"
        ]
      )
    ).rejects.toThrow();
    await expect(
      db.run(
        `INSERT INTO tx_intents (
           id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
           status, risk_level, domain_kind, workflow_stage, domain_payload_json,
           provider_snapshot_json, summary_json, expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, 'TOKEN_SEED_APPROVE', 'AELF', ?, ?, 'PENDING_APPROVAL', 'LOW',
           'TOKEN_SEED_APPROVE', 'PREREQUISITE', '{}', '{}', '{}', ?, ?, ?)`,
        [
          "prep_token_prerequisite_without_workflow",
          wallet.ownerNyxUserId,
          wallet.id,
          wallet.aelfAddress,
          sha256("token-prerequisite-without-workflow"),
          "2030-01-01T00:05:00.000Z",
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:00.000Z"
        ]
      )
    ).rejects.toThrow();
  });

  it("round-trips five immutable Token intents with owner isolation and one dispatch identity", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const intentRepository = createTxIntentRepository(db);
    const approvalRepository = createApprovalEventRepository(db);
    const dispatchRepository = createTxDispatchRepository(db);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const wallet = await walletRepository.create(walletInput("wlt_token_roundtrip", "nyx_token", true));
    const inputs = tokenIntentInputs(wallet);
    const persisted = [];

    for (const input of inputs) {
      const created = input.operation === "TOKEN_ISSUE"
        ? (
            await unitOfWork.createIntentWithApproval({
              intent: input,
              approval: {
                id: "appr_token_issue",
                txIntentId: input.id,
                approverNyxUserId: input.ownerNyxUserId,
                provider: "LOCAL",
                channel: "LOCAL",
                status: "PENDING",
                expiresAt: input.expiresAt,
                createdAt: tokenObservedAt
              }
            })
          ).intent
        : await intentRepository.create(input);
      persisted.push(created);
      await expect(intentRepository.getByOwner(wallet.ownerNyxUserId, created.id)).resolves.toEqual(created);
      await expect(
        intentRepository.findByIdempotencyKey(wallet.ownerNyxUserId, input.idempotencyKey ?? "")
      ).resolves.toEqual(created);
      await expect(intentRepository.getByOwner("nyx_other", created.id)).resolves.toBeUndefined();
      expect(created).toMatchObject({
        operation: input.operation,
        domainKind: input.operation,
        workflowId: input.workflowId,
        workflowStage: input.workflowStage,
        domainPayloadJson: input.domainPayloadJson,
        providerSnapshotJson: input.providerSnapshotJson,
        summaryJson: input.summaryJson,
        payloadHash: input.payloadHash
      });
    }

    expect(persisted.map((intent) => intent.id)).toEqual([
      "prep_token_seed_payment_approve",
      "prep_token_seed_purchase",
      "prep_token_seed_approve",
      "prep_token_create",
      "prep_token_issue"
    ]);
    expect(persisted[0]?.id).not.toBe(persisted[1]?.id);
    expect(persisted[2]?.id).not.toBe(persisted[3]?.id);
    const issuePayload = JSON.parse(persisted[4]?.domainPayloadJson ?? "{}") as PublicJsonObject;
    expect(issuePayload.confirmedCreate).toMatchObject({ createPrepareId: "prep_token_create" });
    expect(persisted[4]?.domainPayloadJson).not.toContain("CreateToken");
    expect(persisted[4]?.domainPayloadJson).not.toContain("confirmedSeed");

    await expect(
      intentRepository.create({
        ...inputs[1]!,
        id: "prep_token_seed_purchase_duplicate",
        idempotencyKey: "idem-token-seed-purchase-duplicate"
      })
    ).rejects.toThrow();
    await expect(
      intentRepository.create({
        ...inputs[3]!,
        id: "prep_token_create_idempotency_conflict",
        workflowId: "workflow-token-create-other"
      })
    ).rejects.toThrow();

    const issueIntent = persisted[4]!;
    await expect(
      unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: "nyx_other",
        approvalId: "appr_token_issue",
        decision: "APPROVE",
        decidedAt: "2030-01-01T00:01:00.000Z"
      })
    ).rejects.toMatchObject({ code: "PERSISTED_RESOURCE_NOT_FOUND" });
    await expect(approvalRepository.getById("appr_token_issue")).resolves.toMatchObject({
      status: "PENDING"
    });
    await expect(intentRepository.getByOwner(issueIntent.ownerNyxUserId, issueIntent.id)).resolves.toMatchObject({
      approvalId: "appr_token_issue",
      status: "PENDING_APPROVAL"
    });
    await expect(intentRepository.getByOwner("nyx_other", issueIntent.id)).resolves.toBeUndefined();

    const decided = await unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: issueIntent.ownerNyxUserId,
      approvalId: "appr_token_issue",
      decision: "APPROVE",
      decidedAt: "2030-01-01T00:01:00.000Z"
    });
    expect(decided.approval).toMatchObject({
      id: "appr_token_issue",
      txIntentId: issueIntent.id,
      approverNyxUserId: issueIntent.ownerNyxUserId,
      status: "APPROVED"
    });
    expect(decided.intent).toMatchObject({
      id: issueIntent.id,
      approvalId: "appr_token_issue",
      ownerNyxUserId: issueIntent.ownerNyxUserId,
      status: "APPROVED"
    });
    await expect(approvalRepository.getById("appr_token_issue")).resolves.toMatchObject({
      status: "APPROVED"
    });
    await expect(intentRepository.getByOwner(issueIntent.ownerNyxUserId, issueIntent.id)).resolves.toMatchObject({
      approvalId: "appr_token_issue",
      status: "APPROVED"
    });
    const dispatch = await dispatchRepository.create({
      prepareId: issueIntent.id,
      ownerNyxUserId: issueIntent.ownerNyxUserId,
      walletId: issueIntent.walletId,
      walletType: "EOA",
      operation: "TOKEN_ISSUE",
      chainId: "tDVV",
      payloadHash: issueIntent.payloadHash,
      workerDispatchRef: "dispatch-ref-issue",
      claimedAt: "2030-01-01T00:01:00.000Z"
    });
    expect(dispatch.prepareId).toBe("prep_token_issue");
    await expect(
      dispatchRepository.create({
        prepareId: issueIntent.id,
        ownerNyxUserId: issueIntent.ownerNyxUserId,
        walletId: issueIntent.walletId,
        walletType: "EOA",
        operation: "TOKEN_ISSUE",
        chainId: "tDVV",
        payloadHash: issueIntent.payloadHash,
        workerDispatchRef: "dispatch-ref-issue-duplicate"
      })
    ).rejects.toThrow();
  });

  it("rejects nested credential-shaped Token metadata at the repository boundary", async () => {
    const wallet = await createWalletProfileRepository(db).create(
      walletInput("wlt_token_secret_negative", "nyx_token_secret_negative", true)
    );
    const repository = createTxIntentRepository(db);
    const valid = tokenIntentInputs(wallet)[3]!;
    const payload = JSON.parse(valid.domainPayloadJson ?? "{}") as PublicJsonObject;
    const contractInput = payload.contractInput as PublicJsonObject;
    const externalInfo = contractInput.externalInfo as PublicJsonObject;
    const sensitiveValue = "sensitive-test-fixture-repository-token";
    const maliciousPayload = {
      ...payload,
      contractInput: {
        ...contractInput,
        externalInfo: {
          ...externalInfo,
          value: { website: "https://example.invalid/token", token: sensitiveValue }
        }
      }
    } satisfies PublicJsonObject;
    const domainPayloadJson = canonicalizeUnsafeFixture(maliciousPayload);
    const providerSnapshot = JSON.parse(valid.providerSnapshotJson ?? "{}") as PublicJsonObject;
    const summary = JSON.parse(valid.summaryJson ?? "{}") as PublicJsonObject;
    const payloadHash = sha256(canonicalizeUnsafeFixture({
      kind: valid.operation,
      chainId: valid.chainId,
      workflowId: valid.workflowId ?? null,
      workflowStage: valid.workflowStage,
      payload: maliciousPayload,
      summary,
      providerSnapshot
    }));
    let thrown: unknown;

    try {
      await repository.create({
        ...valid,
        id: "prep_token_secret_negative",
        idempotencyKey: "idem-token-secret-negative",
        domainPayloadJson,
        payloadHash
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).not.toContain(sensitiveValue);
    expect(await db.get("SELECT id FROM tx_intents WHERE id = 'prep_token_secret_negative'")).toBeUndefined();
    const persistedJson = await db.all<Array<{ domainPayloadJson: string | null }>>(
      "SELECT domain_payload_json AS domainPayloadJson FROM tx_intents"
    );
    expect(JSON.stringify(persistedJson)).not.toContain(sensitiveValue);
  });

  it("migrates Mission 11 rows expand-only, records one ledger entry, and reruns as a no-op", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const intentRepository = createTxIntentRepository(db);
    const approvalRepository = createApprovalEventRepository(db);
    const auditRepository = createAuditEventRepository(db);
    const dispatchRepository = createTxDispatchRepository(db);
    const wallet = await walletRepository.create(walletInput("wlt_m11_migration", "nyx_m11", true));
    const intent = await intentRepository.create(intentInput("prep_m11_transfer", wallet, "idem-m11-transfer"));
    const pendingApproval = await approvalRepository.create({
      id: "appr_m11_transfer",
      txIntentId: intent.id,
      approverNyxUserId: wallet.ownerNyxUserId,
      provider: "NYXID",
      channel: "NYXID",
      expiresAt: "2030-01-01T00:05:00.000Z"
    });
    const approval = await approvalRepository.transitionStatus(
      pendingApproval.id,
      "APPROVED",
      "2030-01-01T00:01:00.000Z"
    );
    if (approval === undefined) {
      throw new Error("Expected Mission 11 approval fixture");
    }
    await intentRepository.attachApproval(
      wallet.ownerNyxUserId,
      intent.id,
      approval.id,
      "2030-01-01T00:01:00.000Z"
    );
    await intentRepository.updateStatus(wallet.ownerNyxUserId, intent.id, {
      status: "APPROVED",
      updatedAt: "2030-01-01T00:01:00.000Z"
    });
    await db.run(
      `INSERT INTO external_approval_deliveries (
         id, approval_id, tx_intent_id, owner_nyx_user_id, provider, subject_type, subject_id,
         authorization_hash, operation, payload_hash, projection_version, projection_json,
         projection_hash, tool_name, tool_call_id, status, external_decision,
         external_decision_channel, lease_version, attempt_count, local_expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'NYXID', 'TX_INTENT', ?, ?, 'TRANSFER', ?, 1, '{}', ?, ?, ?,
         'QUEUED', 'PENDING', 'unknown', 0, 0, ?, ?, ?)`,
      [
        "delivery_m11_transfer",
        approval.id,
        intent.id,
        wallet.ownerNyxUserId,
        intent.id,
        sha256("m11-authorization"),
        intent.payloadHash,
        sha256("m11-projection"),
        "sendTransaction",
        intent.id,
        "2030-01-01T00:05:00.000Z",
        "2030-01-01T00:00:00.000Z",
        "2030-01-01T00:00:00.000Z"
      ]
    );
    await dispatchRepository.create({
      prepareId: intent.id,
      ownerNyxUserId: wallet.ownerNyxUserId,
      walletId: wallet.id,
      walletType: "EOA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: intent.payloadHash,
      workerDispatchRef: "dispatch-m11-transfer",
      claimedAt: "2030-01-01T00:01:00.000Z"
    });
    await auditRepository.create({
      id: "audit_m11_transfer",
      traceId: "trace-m11-transfer",
      nyxUserId: wallet.ownerNyxUserId,
      operationId: "sendTransaction",
      requestHash: sha256("m11-request"),
      walletId: wallet.id,
      approvalId: approval.id,
      chainId: "AELF",
      status: "SUCCESS"
    });
    await seedMission11DomainRows(db, wallet, dispatchRepository);

    const before = await readMission11Rows(db);
    await downgradeTokenConstraintsToMission11(db);
    const legacyIntentTable = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
    );
    expect(legacyIntentTable?.sql).not.toContain("TOKEN_ISSUE");

    await migrateDatabase(db);
    const firstLedger = await db.get<{ appliedAt: string }>(
      "SELECT applied_at AS appliedAt FROM schema_migrations WHERE id = ?",
      "0008_m12_token_operation_inventory"
    );
    const afterFirst = await readMission11Rows(db);
    const migratedTokenOperations = [];
    for (const tokenInput of tokenIntentInputs(wallet)) {
      const created = await intentRepository.create(tokenInput);
      migratedTokenOperations.push(created.operation);
    }
    expect(migratedTokenOperations).toEqual([
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ]);
    await migrateDatabase(db);
    const secondLedger = await db.get<{ appliedAt: string }>(
      "SELECT applied_at AS appliedAt FROM schema_migrations WHERE id = ?",
      "0008_m12_token_operation_inventory"
    );
    const afterSecond = await readMission11Rows(db);

    expect(afterFirst).toEqual(before);
    expect(afterSecond).toEqual(before);
    expect(secondLedger).toEqual(firstLedger);
    const exactLedger = await db.all<Array<{ id: string }>>(
      "SELECT id FROM schema_migrations ORDER BY id"
    );
    expect(exactLedger.map(({ id }) => id)).toEqual([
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
    expect(await db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?",
      "0008_m12_token_operation_inventory"
    )).toEqual({ count: 1 });
    const foreignKeyViolations = await db.all("PRAGMA foreign_key_check");
    expect(foreignKeyViolations).toEqual([]);
    const indexes = await db.all<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('tx_intents', 'tx_dispatches')"
    );
    expect(indexes.map((index) => index.name)).toContain("tx_intents_token_target_workflow_idx");
  });

  it("repairs a drifted SQLite schema when a middle Token operation marker is missing", async () => {
    await driftTokenConstraintsMissingMiddleMarker(db);
    const beforeIntent = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
    );
    const beforeDispatch = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_dispatches'"
    );
    for (const sql of [beforeIntent?.sql, beforeDispatch?.sql]) {
      expect(sql).toContain("TOKEN_SEED_PAYMENT_APPROVE");
      expect(sql).toContain("TOKEN_ISSUE");
      expect(sql).not.toContain("TOKEN_CREATE");
    }

    await migrateDatabase(db);

    const afterIntent = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
    );
    const afterDispatch = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_dispatches'"
    );
    for (const operation of [
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE",
      "TOKEN_SEED_APPROVE",
      "TOKEN_CREATE",
      "TOKEN_ISSUE"
    ]) {
      expect(afterIntent?.sql, operation).toContain(operation);
      expect(afterDispatch?.sql, operation).toContain(operation);
    }
  });

  it("rolls back the Token migration when legacy foreign-key integrity is invalid", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const wallet = await walletRepository.create(walletInput("wlt_m11_rollback", "nyx_m11_rollback", true));
    await createTxIntentRepository(db).create(intentInput("prep_m11_rollback", wallet, "idem-m11-rollback"));
    await downgradeTokenConstraintsToMission11(db);
    await db.exec("PRAGMA foreign_keys = OFF");
    await db.run(
      `INSERT INTO tx_intents (
         id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
         status, risk_level, expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, 'TRANSFER', 'AELF', ?, ?, 'PENDING_APPROVAL', 'LOW', ?, ?, ?)`,
      [
        "prep_m11_orphan",
        wallet.ownerNyxUserId,
        "wlt_missing",
        wallet.aelfAddress,
        sha256("m11-orphan"),
        "2030-01-01T00:05:00.000Z",
        tokenObservedAt,
        tokenObservedAt
      ]
    );
    await db.exec("PRAGMA foreign_keys = ON");

    await expect(migrateDatabase(db)).rejects.toThrow(/foreign-key integrity/iu);
    const table = await db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
    );
    expect(table?.sql).not.toContain("TOKEN_ISSUE");
    expect(await db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM tx_intents WHERE id = 'prep_m11_orphan'"
    )).toEqual({ count: 1 });
    expect(await db.get(
      "SELECT id FROM schema_migrations WHERE id = '0008_m12_token_operation_inventory'"
    )).toBeUndefined();
    expect(await db.get<{ enabled: number }>("SELECT foreign_keys AS enabled FROM pragma_foreign_keys()"))
      .toEqual({ enabled: 1 });
  });

  it("keeps the Token foundation free of live execution and Token-specific persistence surfaces", async () => {
    const tokenPolicySource = await readFile(
      new URL("../../src/domain/token-operation.ts", import.meta.url),
      "utf8"
    );
    expect(tokenPolicySource).not.toMatch(/from\s+["'](?:fastify|drizzle-orm|@eforest|aelf-sdk)/u);
    expect(tokenPolicySource).not.toMatch(/\b(?:fetch|broadcast|signTransaction|dispatchTransaction)\s*\(/u);
    expect(tokenPolicySource).not.toContain("2 ELF");
    const tokenTables = await db.all<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'token_%'"
    );
    expect(tokenTables).toEqual([]);
    const dispatchColumns = await db.all<Array<{ name: string }>>("PRAGMA table_info(tx_dispatches)");
    expect(dispatchColumns.map((column) => column.name)).not.toEqual(
      expect.arrayContaining(["raw_signed_transaction", "signed_transaction", "provider_payload"])
    );
  });

  it("stores approval events and prevents terminal status mutation", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const intentRepository = createTxIntentRepository(db);
    const approvalRepository = createApprovalEventRepository(db);
    const wallet = await walletRepository.create(walletInput("wlt_alice_approval", "nyx_alice", true));
    const intent = await intentRepository.create(intentInput("prep_alice_approval", wallet, "idem-approval-1"));

    const approval = await approvalRepository.create({
      id: "appr_alice_1",
      txIntentId: intent.id,
      approverNyxUserId: "nyx_alice",
      channel: "LOCAL",
      status: "PENDING",
      expiresAt: new Date("2030-01-01T00:05:00.000Z")
    });

    await expect(
      approvalRepository.transitionStatus(approval.id, "APPROVED", new Date("2030-01-01T00:01:00.000Z"))
    ).resolves.toMatchObject({
      id: approval.id,
      status: "APPROVED",
      approvedAt: "2030-01-01T00:01:00.000Z",
      deniedAt: null
    });
    await expect(
      approvalRepository.transitionStatus(approval.id, "DENIED", new Date("2030-01-01T00:02:00.000Z"))
    ).rejects.toThrow(/terminal/u);
    await expect(approvalRepository.getById(approval.id)).resolves.toMatchObject({
      status: "APPROVED",
      deniedAt: null
    });
  });

  it("persists redacted audit metadata without raw secret fixture values", async () => {
    const walletRepository = createWalletProfileRepository(db);
    const auditRepository = createAuditEventRepository(db);
    const wallet = await walletRepository.create(walletInput("wlt_alice_audit", "nyx_alice", true));
    const secretFixture = JSON.parse(await readFile(new URL("../fixtures/db/raw-secret-payload.json", import.meta.url), "utf8"));
    const forbiddenValues = collectStringValues(secretFixture);

    await expect(
      auditRepository.create({
        id: "aud_raw_hash_rejected",
        traceId: "trace-audit-raw",
        operationId: "prepareAelfTransfer",
        requestHash: secretFixture.privateKey,
        status: "FAILED"
      })
    ).rejects.toThrow(/request_hash/u);
    await auditRepository.create({
      id: "aud_prepare_1",
      traceId: "trace-audit-1",
      nyxUserId: "nyx_alice",
      agentId: "agent_transfer_1",
      operationId: "prepareAelfTransfer",
      requestHash: sha256("redacted prepare request"),
      responseHash: sha256("redacted prepare response"),
      walletId: wallet.id,
      chainId: "AELF",
      txId: "tx_audit_1",
      riskLevel: "LOW",
      status: "SUCCESS"
    });

    const listing = await auditRepository.listForAdmin({ limit: 10 });
    const rows = await db.all("SELECT * FROM audit_events");
    const persistedJson = JSON.stringify({ listing, rows });

    await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const dbBytes = (await readFile(dbPath)).toString("utf8");

    expect(listing).toHaveLength(1);
    expect(listing[0]).toMatchObject({
      id: "aud_prepare_1",
      traceId: "trace-audit-1",
      operationId: "prepareAelfTransfer",
      walletId: wallet.id
    });
    for (const forbiddenValue of forbiddenValues) {
      expect(persistedJson).not.toContain(forbiddenValue);
      expect(dbBytes).not.toContain(forbiddenValue);
    }
  });
});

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

function intentInput(id: string, wallet: WalletProfile, idempotencyKey: string) {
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
    idempotencyKey,
    status: "PENDING_APPROVAL" as const,
    riskLevel: "LOW" as const,
    estimatedFeeJson: JSON.stringify({ symbol: "ELF", rawAmount: "100000" }),
    expiresAt: new Date("2030-01-01T00:05:00.000Z")
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function collectStringValues(value: unknown): string[] {
  if (typeof value === "string") {
    return value.length > 0 ? [value] : [];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => collectStringValues(item));
  }

  if (value !== null && typeof value === "object") {
    return Object.values(value).flatMap((item) => collectStringValues(item));
  }

  return [];
}

const tokenContractSetHash = "a".repeat(64);
const tokenQuoteId = "b".repeat(64);
const tokenObservedAt = "2030-01-01T00:00:00.000Z";
const tokenExpiresAt = "2030-01-01T00:05:00.000Z";

function tokenIntentInputs(wallet: WalletProfile): CreateTxIntentInput[] {
  const confirmedSeed = {
    chainId: "AELF",
    purchasePrepareId: "prep_token_seed_purchase",
    purchaseTxId: "tx_token_seed_purchase",
    seedSymbol: "SEED-321",
    tokenSymbol: "AGENT"
  };
  const cases: Array<{
    kind: TokenOperationKind;
    chainId: "AELF" | "tDVV";
    workflowId: string;
    workflowStage: "PREREQUISITE" | "TARGET";
    payload: PublicJsonObject;
    snapshot: ReturnType<typeof createProviderSnapshot>;
  }> = [
    {
      kind: "TOKEN_SEED_PAYMENT_APPROVE",
      chainId: "AELF",
      workflowId: "workflow-token-purchase",
      workflowStage: "PREREQUISITE",
      payload: {
        contract: "ELF_MULTI_TOKEN_AELF",
        method: "Approve",
        contractInput: { symbol: "ELF", spender: "ELF_SYMBOL_REGISTER_AELF", amount: "200000000" },
        symbol: "ELF",
        spender: "ELF_SYMBOL_REGISTER_AELF",
        amount: "2",
        decimals: 8,
        rawAmount: "200000000",
        maxPayment: "2",
        quoteId: tokenQuoteId,
        quoteExpiresAt: tokenExpiresAt,
        contractSetHash: tokenContractSetHash
      },
      snapshot: tokenQuoteSnapshot()
    },
    {
      kind: "TOKEN_SEED_PURCHASE",
      chainId: "AELF",
      workflowId: "workflow-token-purchase",
      workflowStage: "TARGET",
      payload: {
        contract: "ELF_SYMBOL_REGISTER_AELF",
        method: "Buy",
        contractInput: { symbol: "AGENT", issueTo: "ELF_ISSUE_TO_AELF" },
        symbol: "AGENT",
        priceSymbol: "ELF",
        paymentAmount: "2",
        paymentDecimals: 8,
        maxPayment: "2",
        issueTo: "ELF_ISSUE_TO_AELF",
        quoteId: tokenQuoteId,
        quotedAt: tokenObservedAt,
        quoteExpiresAt: tokenExpiresAt,
        contractSetHash: tokenContractSetHash,
        paymentApprovalPrepareId: "prep_token_seed_payment_approve"
      },
      snapshot: tokenQuoteSnapshot()
    },
    {
      kind: "TOKEN_SEED_APPROVE",
      chainId: "AELF",
      workflowId: "workflow-token-create",
      workflowStage: "PREREQUISITE",
      payload: {
        contract: "ELF_MULTI_TOKEN_AELF",
        method: "Approve",
        contractInput: { symbol: "SEED-321", spender: "ELF_TOKEN_ADAPTER_AELF", amount: "1" },
        confirmedSeed,
        spender: "ELF_TOKEN_ADAPTER_AELF",
        maxSeedAmount: "1",
        contractSetHash: tokenContractSetHash
      },
      snapshot: tokenCreateSnapshot()
    },
    {
      kind: "TOKEN_CREATE",
      chainId: "AELF",
      workflowId: "workflow-token-create",
      workflowStage: "TARGET",
      payload: {
        contract: "ELF_TOKEN_ADAPTER_AELF",
        method: "CreateToken",
        contractInput: {
          symbol: "AGENT",
          tokenName: "Agent Token",
          seedSymbol: "SEED-321",
          totalSupply: "1000000000000000000",
          decimals: 8,
          owner: "ELF_OWNER_AELF",
          issuer: "ELF_PROXY_ISSUER_AELF",
          isBurnable: true,
          issueChainId: 1_866_392,
          externalInfo: { value: { website: "https://example.invalid/token" } }
        },
        confirmedSeed,
        issueChain: "tDVV",
        contractSetHash: tokenContractSetHash
      },
      snapshot: tokenCreateSnapshot()
    },
    {
      kind: "TOKEN_ISSUE",
      chainId: "tDVV",
      workflowId: "workflow-token-issue",
      workflowStage: "TARGET",
      payload: {
        contract: "ELF_PROXY_ACCOUNT_tDVV",
        method: "ForwardCall",
        contractInput: {
          proxyAccountHash: "c".repeat(64),
          contractAddress: "ELF_MULTI_TOKEN_tDVV",
          methodName: "Issue",
          issueInput: {
            symbol: "AGENT",
            amount: "500000000000000000",
            memo: "Initial bounded issue",
            to: "ELF_RECIPIENT_tDVV"
          }
        },
        confirmedCreate: {
          chainId: "tDVV",
          createPrepareId: "prep_token_create",
          createTxId: "tx_token_create",
          symbol: "AGENT",
          proxyIssuer: "ELF_PROXY_ISSUER_tDVV",
          proxyAccountHash: "c".repeat(64),
          totalSupply: "1000000000000000000"
        },
        maxIssueAmount: "500000000000000000",
        contractSetHash: tokenContractSetHash
      },
      snapshot: tokenIssueSnapshot()
    }
  ];

  return cases.map((item) => {
    const metadata = buildDomainIntentMetadata({
      kind: item.kind,
      chainId: item.chainId,
      workflowId: item.workflowId,
      workflowStage: item.workflowStage,
      payload: item.payload,
      summary: { action: item.kind, effectCount: 1 },
      providerSnapshot: item.snapshot
    });
    const slug = item.kind.toLowerCase().replaceAll("token_", "token_");
    return {
      id: `prep_${slug}`,
      ownerNyxUserId: wallet.ownerNyxUserId,
      walletId: wallet.id,
      operation: item.kind,
      chainId: item.chainId,
      fromAddress:
        item.chainId === "AELF"
          ? wallet.aelfAddress ?? `ELF_${wallet.baseAddress}_AELF`
          : wallet.tdvvAddress ?? `ELF_${wallet.baseAddress}_tDVV`,
      toAddress: String(item.payload.contract),
      payloadHash: metadata.payloadHash,
      idempotencyKey: `idem-${slug.replaceAll("_", "-")}`,
      status: "PENDING_APPROVAL",
      riskLevel: "HIGH",
      estimatedFeeJson: JSON.stringify({ symbol: "ELF", rawAmount: "100000" }),
      domainKind: metadata.domainKind,
      workflowId: metadata.workflowId,
      workflowStage: metadata.workflowStage,
      domainPayloadJson: metadata.domainPayloadJson,
      providerSnapshotJson: metadata.providerSnapshotJson,
      summaryJson: metadata.summaryJson,
      expiresAt: tokenExpiresAt,
      createdAt: tokenObservedAt,
      updatedAt: tokenObservedAt
    };
  });
}

function tokenQuoteSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: {
      multiToken: "ELF_MULTI_TOKEN_AELF",
      symbolRegister: "ELF_SYMBOL_REGISTER_AELF",
      tokenAdapter: "ELF_TOKEN_ADAPTER_AELF"
    },
    observedAt: tokenObservedAt,
    expiresAt: tokenExpiresAt,
    quote: {
      symbol: "AGENT",
      tokenType: "FT",
      status: "AVAILABLE",
      priceSymbol: "ELF",
      priceAmount: "2",
      quoteId: tokenQuoteId,
      contractSetHash: tokenContractSetHash,
      quotedAt: tokenObservedAt,
      expiresAt: tokenExpiresAt,
      maxPayment: "2"
    }
  });
}

function tokenCreateSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: {
      multiToken: "ELF_MULTI_TOKEN_AELF",
      symbolRegister: "ELF_SYMBOL_REGISTER_AELF",
      tokenAdapter: "ELF_TOKEN_ADAPTER_AELF"
    },
    observedAt: tokenObservedAt,
    expiresAt: tokenExpiresAt,
    simulation: { contractSetHash: tokenContractSetHash, succeeded: true }
  });
}

function tokenIssueSnapshot() {
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "tDVV",
    contracts: {
      multiToken: "ELF_MULTI_TOKEN_tDVV",
      proxyAccount: "ELF_PROXY_ACCOUNT_tDVV"
    },
    observedAt: tokenObservedAt,
    expiresAt: tokenExpiresAt,
    simulation: { contractSetHash: tokenContractSetHash, succeeded: true }
  });
}

async function readMission11Rows(db: SqliteDatabase) {
  return {
    intents: await db.all(
      "SELECT * FROM tx_intents WHERE id LIKE 'prep_m11_%' ORDER BY id"
    ),
    approval: await db.get("SELECT * FROM approval_events WHERE id = 'appr_m11_transfer'"),
    delivery: await db.get("SELECT * FROM external_approval_deliveries WHERE id = 'delivery_m11_transfer'"),
    dispatches: await db.all(
      "SELECT * FROM tx_dispatches WHERE prepare_id LIKE 'prep_m11_%' ORDER BY prepare_id"
    ),
    audit: await db.get("SELECT * FROM audit_events WHERE id = 'audit_m11_transfer'")
  };
}

async function downgradeTokenConstraintsToMission11(db: SqliteDatabase): Promise<void> {
  await rebuildTokenConstraintTables(db, stripTokenOperationValues, true);
}

async function driftTokenConstraintsMissingMiddleMarker(db: SqliteDatabase): Promise<void> {
  await rebuildTokenConstraintTables(
    db,
    (tableSql) => tableSql.replaceAll(", 'TOKEN_CREATE'", ""),
    false
  );
}

async function rebuildTokenConstraintTables(
  db: SqliteDatabase,
  transformTableSql: (tableSql: string) => string,
  removeTokenLedger: boolean
): Promise<void> {
  const intentTable = await db.get<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
  );
  const dispatchTable = await db.get<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_dispatches'"
  );
  if (intentTable?.sql === undefined || dispatchTable?.sql === undefined) {
    throw new Error("Expected current Token tables before Mission 11 fixture downgrade");
  }
  const legacyIntentSql = transformTableSql(intentTable.sql);
  const legacyDispatchSql = transformTableSql(dispatchTable.sql);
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

  await db.exec("PRAGMA foreign_keys = OFF");
  await db.exec("PRAGMA legacy_alter_table = ON");
  await db.exec("BEGIN");
  try {
    await db.exec("DROP INDEX IF EXISTS tx_intents_token_target_workflow_idx");
    await db.exec("ALTER TABLE tx_dispatches RENAME TO tx_dispatches_m12_fixture");
    await db.exec(legacyDispatchSql);
    await db.exec(
      `INSERT INTO tx_dispatches (${dispatchColumns.join(", ")})
       SELECT ${dispatchColumns.join(", ")} FROM tx_dispatches_m12_fixture`
    );
    await db.exec("DROP TABLE tx_dispatches_m12_fixture");
    await db.exec("CREATE INDEX tx_dispatches_state_updated_idx ON tx_dispatches(state, updated_at)");

    await db.exec("ALTER TABLE tx_intents RENAME TO tx_intents_m12_fixture");
    await db.exec(legacyIntentSql);
    await db.exec(
      `INSERT INTO tx_intents (${intentColumns.join(", ")})
       SELECT ${intentColumns.join(", ")} FROM tx_intents_m12_fixture`
    );
    await db.exec("DROP TABLE tx_intents_m12_fixture");
    await db.exec("CREATE INDEX tx_intents_owner_idx ON tx_intents(owner_nyx_user_id)");
    await db.exec("CREATE INDEX tx_intents_wallet_idx ON tx_intents(wallet_id)");
    await db.exec(`CREATE UNIQUE INDEX tx_intents_owner_idempotency_key_idx
      ON tx_intents(owner_nyx_user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`);
    await db.exec(`CREATE UNIQUE INDEX tx_intents_nft_collection_target_workflow_idx
      ON tx_intents(owner_nyx_user_id, workflow_id)
      WHERE operation = 'NFT_COLLECTION_CREATE' AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`);
    if (removeTokenLedger) {
      await db.run("DELETE FROM schema_migrations WHERE id = ?", "0008_m12_token_operation_inventory");
    }
    await db.exec("COMMIT");
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  } finally {
    await db.exec("PRAGMA legacy_alter_table = OFF");
    await db.exec("PRAGMA foreign_keys = ON");
  }
}

function stripTokenOperationValues(tableSql: string): string {
  return [
    "TOKEN_SEED_PAYMENT_APPROVE",
    "TOKEN_SEED_PURCHASE",
    "TOKEN_SEED_APPROVE",
    "TOKEN_CREATE",
    "TOKEN_ISSUE"
  ].reduce((sql, operation) => sql.replaceAll(`, '${operation}'`, ""), tableSql);
}

async function seedMission11DomainRows(
  db: SqliteDatabase,
  wallet: WalletProfile,
  dispatchRepository: ReturnType<typeof createTxDispatchRepository>
): Promise<void> {
  const fixtures = [
    { operation: "AWAKEN_SWAP", suffix: "awaken", chainId: "tDVV" },
    { operation: "DAO_VOTE", suffix: "dao", chainId: "tDVV" },
    { operation: "NFT_TRANSFER", suffix: "nft", chainId: "tDVV" }
  ] as const;

  for (const fixture of fixtures) {
    const id = `prep_m11_${fixture.suffix}`;
    const payloadHash = sha256(`${id}:payload`);
    await db.run(
      `INSERT INTO tx_intents (
         id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, to_address,
         payload_hash, idempotency_key, status, risk_level, estimated_fee_json, domain_kind,
         workflow_id, workflow_stage, domain_payload_json, provider_snapshot_json, summary_json,
         expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', 'HIGH', ?, ?, ?, 'TARGET', ?, ?, ?, ?, ?, ?)`,
      [
        id,
        wallet.ownerNyxUserId,
        wallet.id,
        fixture.operation,
        fixture.chainId,
        wallet.tdvvAddress,
        `ELF_${fixture.operation}_tDVV`,
        payloadHash,
        `idem-m11-${fixture.suffix}`,
        canonicalizeUnsafeFixture({ symbol: "LEGACY", effectCount: 1 }),
        fixture.operation,
        `workflow-m11-${fixture.suffix}`,
        canonicalizeUnsafeFixture({ legacyOperation: fixture.operation, effectCount: 1 }),
        canonicalizeUnsafeFixture({
          provider:
            fixture.operation === "AWAKEN_SWAP"
              ? "awaken"
              : fixture.operation === "DAO_VOTE"
                ? "tomorrowdao"
                : "eforest",
          chainId: fixture.chainId,
          observedAt: tokenObservedAt
        }),
        canonicalizeUnsafeFixture({ action: fixture.operation, effectCount: 1 }),
        tokenExpiresAt,
        tokenObservedAt,
        "2030-01-01T00:01:00.000Z"
      ]
    );
    await dispatchRepository.create({
      prepareId: id,
      ownerNyxUserId: wallet.ownerNyxUserId,
      walletId: wallet.id,
      walletType: "EOA",
      operation: fixture.operation,
      chainId: fixture.chainId,
      payloadHash,
      workerDispatchRef: `dispatch-m11-${fixture.suffix}`,
      claimedAt: "2030-01-01T00:01:00.000Z"
    });
  }
}

function canonicalizeUnsafeFixture(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalizeUnsafeFixture(entry)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalizeUnsafeFixture(entry)}`);
    return `{${entries.join(",")}}`;
  }
  const primitive = JSON.stringify(value);
  if (primitive === undefined) {
    throw new Error("Unsafe fixture canonicalizer received an unsupported value");
  }
  return primitive;
}
