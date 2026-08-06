import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import type { PortkeyCaProvider } from "../../src/adapters/portkey-ca-adapter.js";
import {
  closeDatabaseClient,
  createDatabaseClient,
  createSqliteRepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase, migrateDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { createSqliteGatewayUnitOfWork, type UnitOfWorkBoundary } from "../../src/db/unit-of-work.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import {
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection,
  computeApprovalAuthorizationHash
} from "../../src/domain/approval-projection.js";

const gatewayToken = "test-gateway-token";
const headers = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_atomic_owner"
};
const baseAddress = "ATOMICBASE123456";
let activeDatabase: SqliteDatabase;
let balanceProviderCalls = 0;
let contractPrepareProviderCalls = 0;

describe("HTTP integration boundary: atomic intent and approval persistence", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let failAt: UnitOfWorkBoundary | undefined;

  beforeEach(async () => {
    failAt = undefined;
    balanceProviderCalls = 0;
    contractPrepareProviderCalls = 0;
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-approval-atomicity-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    activeDatabase = db;
    app = await openApp(db, (boundary) => {
      if (boundary === failAt) {
        throw new Error(`injected unit-of-work failure at ${boundary}`);
      }
    });
  });

  afterEach(async () => {
    await app?.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("rolls back both rows for transfer, contract, and CA prepares when approval insertion fails", async () => {
    const walletId = await createWallet(app);
    const caWalletId = await createCaWallet(app);
    failAt = "approval.inserted";

    const transfer = await prepareTransfer(app, walletId, "atomic-transfer-rollback");
    const contract = await app.inject({
      method: "POST",
      url: "/contracts/write/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        contractAddress: "ELF_ATOMICCONTRACT_AELF",
        methodName: "Transfer",
        params: { amount: "1", to: "ELF_ATOMICDEST123456_AELF" },
        idempotencyKey: "atomic-contract-rollback"
      }
    });
    const caRecover = await app.inject({
      method: "POST",
      url: "/ca/recover/prepare",
      headers,
      payload: {
        fromWalletId: caWalletId,
        chainId: "AELF",
        recoverTarget: { type: "manager", identifier: "ELF_ATOMICMANAGER_AELF" },
        idempotencyKey: "atomic-ca-rollback"
      }
    });

    expect([transfer.statusCode, contract.statusCode, caRecover.statusCode]).toEqual([500, 500, 500]);
    expect(await rowCounts(db, "atomic-transfer-rollback")).toEqual({ intents: 0, approvals: 0 });
    expect(await rowCounts(db, "atomic-contract-rollback")).toEqual({ intents: 0, approvals: 0 });
    expect(await rowCounts(db, "atomic-ca-rollback")).toEqual({ intents: 0, approvals: 0 });
  });

  it.each(["omitted", "blank"] as const)(
    "rejects %s idempotency keys on every prepare route before persistence",
    async (variant) => {
      const walletId = await createWallet(app);
      const caWalletId = await createCaWallet(app);
      const requests = prepareRequestsWithoutValidKey(walletId, caWalletId, variant);

      const responses = await Promise.all(requests.map(async (request) => await app.inject(request)));

      expect(responses.map((response) => response.statusCode)).toEqual([400, 400, 400, 400]);
      expect(balanceProviderCalls).toBe(0);
      expect(contractPrepareProviderCalls).toBe(0);
      expect(
        await db.get<{ intents: number; approvals: number }>(
          `SELECT
             (SELECT COUNT(*) FROM tx_intents) AS intents,
             (SELECT COUNT(*) FROM approval_events) AS approvals`
        )
      ).toEqual({ intents: 0, approvals: 0 });
    }
  );

  it("backfills legacy SQLite approvals to LOCAL without changing durable decision timestamps", async () => {
    const legacyDir = await mkdtemp(join(tmpdir(), "aelf-legacy-approval-provider-"));
    const legacy = await createDatabaseClient({ filename: join(legacyDir, "legacy.sqlite") });
    const createdAt = "2029-01-01T00:00:00.000Z";
    const expiresAt = "2030-01-01T00:01:00.000Z";
    try {
      await legacy.exec(`CREATE TABLE wallet_profiles (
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
      await legacy.exec(`CREATE TABLE tx_intents (
        id TEXT PRIMARY KEY,
        owner_nyx_user_id TEXT NOT NULL,
        wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
        operation TEXT NOT NULL,
        chain_id TEXT NOT NULL,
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
      await legacy.exec(`CREATE TABLE approval_events (
        id TEXT PRIMARY KEY,
        tx_intent_id TEXT NOT NULL UNIQUE REFERENCES tx_intents(id) ON DELETE CASCADE,
        approver_nyx_user_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        status TEXT NOT NULL,
        approved_at TEXT,
        denied_at TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
      await legacy.run(
        "INSERT INTO wallet_profiles VALUES (?, ?, 'EOA', NULL, ?, NULL, NULL, NULL, NULL, ?, 0, ?, ?)",
        ["legacy-wallet", "legacy-owner", "LEGACYBASE", "legacy-storage", createdAt, createdAt]
      );
      await legacy.run(
        `INSERT INTO tx_intents (
          id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
          status, risk_level, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, 'TRANSFER', 'AELF', ?, ?, 'PENDING_APPROVAL', 'HIGH', ?, ?, ?)`,
        ["legacy-intent", "legacy-owner", "legacy-wallet", "LEGACYFROM", "1".repeat(64), expiresAt, createdAt, createdAt]
      );
      await legacy.run(
        `INSERT INTO approval_events (
          id, tx_intent_id, approver_nyx_user_id, channel, status, expires_at, created_at
        ) VALUES (?, ?, ?, 'LOCAL', 'PENDING', ?, ?)`,
        ["legacy-approval", "legacy-intent", "legacy-owner", expiresAt, createdAt]
      );

      await migrateDatabase(legacy);
      await migrateDatabase(legacy);

      await expect(legacy.get<{
        id: string;
        provider: string;
        status: string;
        approvedAt: string | null;
        deniedAt: string | null;
        expiresAt: string;
        createdAt: string;
      }>(`SELECT id, provider, status, approved_at AS approvedAt, denied_at AS deniedAt,
                expires_at AS expiresAt, created_at AS createdAt
           FROM approval_events WHERE id = ?`, ["legacy-approval"])).resolves.toEqual({
        id: "legacy-approval",
        provider: "LOCAL",
        status: "PENDING",
        approvedAt: null,
        deniedAt: null,
        expiresAt,
        createdAt
      });
    } finally {
      await closeDatabaseClient(legacy);
      await rm(legacyDir, { recursive: true, force: true });
    }
  });

  it.each(["transfer", "contract", "ca", "guardian"] as const)(
    "returns the persisted intent and approval for simultaneous identical %s prepares",
    async (operation) => {
      const walletId = await createPrepareWallet(app, operation);
      const idempotencyKey = `atomic-${operation}-identical-race`;

      const [first, second] = await Promise.all([
        prepareOperation(app, operation, walletId, idempotencyKey, "first"),
        prepareOperation(app, operation, walletId, idempotencyKey, "first")
      ]);

      expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
      expect(first.json()).toEqual(second.json());
      const persisted = await persistedPairState(db, idempotencyKey);
      expect(persisted).toEqual({
        intents: 1,
        approvals: 1,
        attachedPairs: 1,
        orphanIntents: 0,
        orphanApprovals: 0,
        intentId: first.json().prepareId,
        approvalId: first.json().approvalId
      });
      expect(first.json().approvalUrl).toContain(first.json().approvalId);
    }
  );

  it.each(["transfer", "contract", "ca", "guardian"] as const)(
    "returns one persisted winner and stable mismatch for simultaneous conflicting %s prepares",
    async (operation) => {
      const walletId = await createPrepareWallet(app, operation);
      const idempotencyKey = `atomic-${operation}-conflict-race`;

      const responses = await Promise.all([
        prepareOperation(app, operation, walletId, idempotencyKey, "first"),
        prepareOperation(app, operation, walletId, idempotencyKey, "second")
      ]);
      const winner = responses.find((response) => response.statusCode === 200);
      const mismatch = responses.find((response) => response.statusCode === 409);

      expect(responses.map((response) => response.statusCode).sort((left, right) => left - right)).toEqual([200, 409]);
      expect(mismatch?.json().error).toMatchObject({
        code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
        retriable: false
      });
      const persisted = await persistedPairState(db, idempotencyKey);
      expect(persisted).toEqual({
        intents: 1,
        approvals: 1,
        attachedPairs: 1,
        orphanIntents: 0,
        orphanApprovals: 0,
        intentId: winner?.json().prepareId,
        approvalId: winner?.json().approvalId
      });
      expect(winner?.json().approvalUrl).toContain(winner?.json().approvalId);
    }
  );

  it("rolls back approval and intent decision together at the final transition boundary", async () => {
    const walletId = await createWallet(app);
    const prepared = await prepareTransfer(app, walletId, "atomic-decision-rollback");
    expect(prepared.statusCode).toBe(200);
    failAt = "intent.decision-applied";

    const decision = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.json().approvalId}`,
      headers,
      payload: { decision: "APPROVE" }
    });

    expect(decision.statusCode).toBe(500);
    expect(
      await db.get<{ approvalStatus: string; intentStatus: string }>(
        `SELECT a.status AS approvalStatus, i.status AS intentStatus
           FROM approval_events a
           JOIN tx_intents i ON i.id = a.tx_intent_id
          WHERE a.id = ?`,
        [prepared.json().approvalId]
      )
    ).toEqual({ approvalStatus: "PENDING", intentStatus: "PENDING_APPROVAL" });
  });

  it("keeps concurrent conflicting decisions in one consistent terminal pair", async () => {
    const walletId = await createWallet(app);
    const prepared = await prepareTransfer(app, walletId, "atomic-concurrent-decision");
    const approvalId = prepared.json().approvalId as string;

    const [approve, deny] = await Promise.all([
      decide(app, approvalId, "APPROVE"),
      decide(app, approvalId, "DENY")
    ]);
    const statuses = [approve.statusCode, deny.statusCode].sort((left, right) => left - right);
    const persisted = await db.get<{ approvalStatus: string; intentStatus: string }>(
      `SELECT a.status AS approvalStatus, i.status AS intentStatus
         FROM approval_events a
         JOIN tx_intents i ON i.id = a.tx_intent_id
        WHERE a.id = ?`,
      [approvalId]
    );

    expect(statuses).toEqual([200, 409]);
    expect([
      { approvalStatus: "APPROVED", intentStatus: "APPROVED" },
      { approvalStatus: "DENIED", intentStatus: "DENIED" }
    ]).toContainEqual(persisted);
  });

  it("atomically creates a NYXID approval delivery and rolls back at its delivery boundary", async () => {
    const walletId = await createWallet(app);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const input = nyxAtomicInput(walletId, "nyx-aggregate-success");
    const first = await unitOfWork.createIntentWithApproval(input);
    const second = await unitOfWork.createIntentWithApproval(input);

    expect(first.delivery).toMatchObject({ id: input.delivery?.id, status: "QUEUED" });
    expect(second).toEqual(first);

    const { delivery: omittedDelivery, ...withoutDelivery } = input;
    void omittedDelivery;
    await expect(unitOfWork.createIntentWithApproval(withoutDelivery)).rejects.toMatchObject({
      code: "INVALID_ATOMIC_INPUT"
    });
    await expect(unitOfWork.createIntentWithApproval({
      ...input,
      approval: { ...input.approval, provider: "LOCAL" }
    })).rejects.toMatchObject({ code: "INVALID_ATOMIC_INPUT" });
    await expect(unitOfWork.createIntentWithApproval({
      ...input,
      delivery: {
        ...input.delivery,
        subjectType: "WORKFLOW_MANIFEST"
      } as unknown as typeof input.delivery
    })).rejects.toMatchObject({ code: "INVALID_ATOMIC_INPUT" });

    const rollbackInput = nyxAtomicInput(walletId, "nyx-aggregate-rollback");
    const failing = createSqliteGatewayUnitOfWork(db, {
      onBoundary(boundary) {
        if (boundary === "delivery.inserted") throw new Error("injected delivery rollback");
      }
    });
    await expect(failing.createIntentWithApproval(rollbackInput)).rejects.toThrow("injected delivery rollback");
    expect(await rowCounts(db, "nyx-aggregate-rollback")).toEqual({ intents: 0, approvals: 0 });
    await expect(db.get<{ count: number }>("SELECT COUNT(*) AS count FROM external_approval_deliveries WHERE id = ?", [rollbackInput.delivery?.id])).resolves.toEqual({ count: 0 });
  });

  it("normalizes an omitted approval provider before enforcing delivery cardinality", async () => {
    const walletId = await createWallet(app);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const nyxInput = nyxAtomicInput(walletId, "nyx-provider-default");
    const { provider: omittedProvider, ...approvalWithoutProvider } = nyxInput.approval;
    const { delivery: omittedDelivery, ...aggregateWithoutDelivery } = nyxInput;
    void omittedProvider;
    void omittedDelivery;

    await expect(unitOfWork.createIntentWithApproval({
      ...aggregateWithoutDelivery,
      approval: approvalWithoutProvider
    })).rejects.toMatchObject({ code: "INVALID_ATOMIC_INPUT" });

    const created = await unitOfWork.createIntentWithApproval({
      ...nyxInput,
      approval: approvalWithoutProvider
    });
    expect(created).toMatchObject({ approval: { provider: "NYXID" }, delivery: { provider: "NYXID" } });
    const generatedRetry = regenerateNyxAggregateIds(nyxInput, "provider-retry");
    const { provider: retryProvider, ...retryApprovalWithoutProvider } = generatedRetry.approval;
    void retryProvider;
    await expect(unitOfWork.createIntentWithApproval({
      ...generatedRetry,
      approval: retryApprovalWithoutProvider
    })).resolves.toEqual(created);

    const explicitLocal = nyxAtomicInput(walletId, "explicit-local-provider");
    const { delivery: externalDelivery, ...localWithoutDelivery } = explicitLocal;
    void externalDelivery;
    const localCreated = await unitOfWork.createIntentWithApproval({
      ...localWithoutDelivery,
      approval: { ...explicitLocal.approval, provider: "LOCAL", channel: "NYXID" }
    });
    expect(localCreated).toMatchObject({ approval: { provider: "LOCAL" } });
    expect(localCreated.delivery).toBeUndefined();

    for (const channel of ["LOCAL", "MOBILE"] as const) {
      const localInput = nyxAtomicInput(walletId, `local-provider-default-${channel}`);
      const { delivery, ...withoutDelivery } = localInput;
      const { provider, ...withoutProvider } = localInput.approval;
      void delivery;
      void provider;
      const created = await unitOfWork.createIntentWithApproval({
        ...withoutDelivery,
        approval: { ...withoutProvider, channel }
      });
      expect(created).toMatchObject({ approval: { provider: "LOCAL" } });
      expect(created.delivery).toBeUndefined();
    }
  });

  it("resolves an idempotent NYXID retry whose request-generated aggregate IDs changed", async () => {
    const walletId = await createWallet(app);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const firstInput = nyxAtomicInput(walletId, "nyx-distinct-id-retry");
    const retryInput = regenerateNyxAggregateIds(firstInput, "retry");

    const first = await unitOfWork.createIntentWithApproval(firstInput);
    const retry = await unitOfWork.createIntentWithApproval(retryInput);

    expect(retry).toEqual(first);
    expect(retry).toMatchObject({
      intent: { id: firstInput.intent.id },
      approval: { id: firstInput.approval.id },
      delivery: { id: firstInput.delivery.id }
    });
  });

  it("fails closed when an idempotency winner has a forged authorization hash", async () => {
    const walletId = await createWallet(app);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const firstInput = nyxAtomicInput(walletId, "nyx-forged-idempotency-winner");
    await unitOfWork.createIntentWithApproval(firstInput);
    await db.run("UPDATE external_approval_deliveries SET authorization_hash = ? WHERE id = ?", [
      "f".repeat(64),
      firstInput.delivery.id
    ]);

    await expect(unitOfWork.createIntentWithApproval(
      regenerateNyxAggregateIds(firstInput, "retry")
    )).rejects.toMatchObject({ code: "ATOMIC_STATE_CONFLICT" });
  });

  it.each([
    "intent.inserted",
    "approval.inserted",
    "intent.approval-attached",
    "delivery.inserted"
  ] as const)("rolls back the complete NYXID aggregate after %s", async (boundary) => {
    const walletId = await createWallet(app);
    const key = `nyx-create-failpoint-${boundary}`;
    const input = nyxAtomicInput(walletId, key);
    const failing = createSqliteGatewayUnitOfWork(db, {
      onBoundary(point) {
        if (point === boundary) throw new Error(`injected create rollback at ${boundary}`);
      }
    });

    await expect(failing.createIntentWithApproval(input)).rejects.toThrow(/injected create rollback/iu);
    expect(await rowCounts(db, key)).toEqual({ intents: 0, approvals: 0 });
    await expect(db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM external_approval_deliveries WHERE id = ?",
      [input.delivery.id]
    )).resolves.toEqual({ count: 0 });
  });

  it("applies a fenced external decision atomically to delivery, approval, and intent", async () => {
    const walletId = await createWallet(app);
    const input = nyxAtomicInput(walletId, "nyx-terminal-atomic");
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const created = await unitOfWork.createIntentWithApproval(input);
    if (!created.delivery) throw new Error("NYXID delivery was not persisted");
    const repositories = createSqliteRepositoryBundle(db);
    const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: headers["x-nyxid-user-id"], deliveryId: created.delivery.id, leaseOwner: "delivery-worker", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:00.000Z" });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("delivery claim did not win");
    await repositories.externalApprovalDeliveryRepository.markDelivered({ ownerNyxUserId: headers["x-nyxid-user-id"], deliveryId: created.delivery.id, leaseOwner: "delivery-worker", leaseVersion: deliveryClaim.delivery.leaseVersion, nyxRequestId: "nyx-terminal-request", externalExpiresAt: "2030-01-01T00:01:00.000Z", checkedAt: "2030-01-01T00:00:01.000Z" });
    const decisionClaim = await repositories.externalApprovalDeliveryRepository.claimDecision({ ownerNyxUserId: headers["x-nyxid-user-id"], deliveryId: created.delivery.id, leaseOwner: "decision-worker", leaseExpiresAt: "2030-01-01T00:00:20.000Z", now: "2030-01-01T00:00:02.000Z" });
    if (decisionClaim.outcome !== "CLAIMED") throw new Error("decision claim did not win");
    const decisionInput = {
      ownerNyxUserId: headers["x-nyxid-user-id"],
      deliveryId: created.delivery.id,
      decision: "APPROVED" as const,
      decidedAt: "2030-01-01T00:00:03.000Z",
      checkedAt: "2030-01-01T00:00:03.000Z",
      decisionChannel: "mobile" as const,
      leaseOwner: "decision-worker",
      leaseVersion: decisionClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-terminal-request",
      subjectId: created.delivery.subjectId,
      authorizationHash: created.delivery.authorizationHash,
      toolName: created.delivery.toolName,
      toolCallId: created.delivery.toolCallId
    };
    const failing = createSqliteGatewayUnitOfWork(db, {
      onBoundary(boundary) {
        if (boundary === "intent.external-decision-applied") throw new Error("injected terminal rollback");
      }
    });
    await expect(failing.applyExternalDecision(decisionInput)).rejects.toThrow("injected terminal rollback");
    await expect(readNyxAggregate(db, created.delivery.id)).resolves.toMatchObject({ externalDecision: "PENDING", approvalStatus: "PENDING", intentStatus: "PENDING_APPROVAL", leaseOwner: "decision-worker" });

    const applied = await unitOfWork.applyExternalDecision(decisionInput);
    expect(applied).toMatchObject({ delivery: { externalDecision: "APPROVED", leaseOwner: null }, approval: { status: "APPROVED" }, intent: { status: "APPROVED" } });
    await expect(unitOfWork.applyExternalDecision(decisionInput)).resolves.toEqual(applied);
  });

  it.each([
    ["external", "2030-01-01T00:00:30.000Z", "2030-01-01T00:00:30.000Z"],
    ["local", "2030-01-01T00:02:00.000Z", "2030-01-01T00:01:00.000Z"]
  ] as const)("atomically rejects a dispatch claim at the %s approval expiry", async (_boundary, externalExpiresAt, claimedAt) => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, `nyx-dispatch-expiry-${_boundary}`, {
      externalExpiresAt
    });
    await staged.unitOfWork.applyExternalDecision(staged.decisionInput);

    const expiredUnitOfWork = createSqliteGatewayUnitOfWork(db, {
      transactionNow: () => claimedAt
    });
    await expect(expiredUnitOfWork.claimDispatch({
      prepareId: staged.created.intent.id,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      walletId,
      walletType: "EOA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: staged.created.intent.payloadHash,
      workerDispatchRef: `dispatch-expiry-${_boundary}`,
      claimedAt: "2029-01-01T00:00:00.000Z",
      updatedAt: "2029-01-01T00:00:00.000Z"
    })).rejects.toMatchObject({ code: "INVALID_STATE_TRANSITION" });
    await expect(db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM tx_dispatches WHERE prepare_id = ?",
      [staged.created.intent.id]
    )).resolves.toEqual({ count: 0 });

    const allowed = await stageExternalDecision(db, walletId, `nyx-dispatch-before-expiry-${_boundary}`, {
      externalExpiresAt
    });
    await allowed.unitOfWork.applyExternalDecision(allowed.decisionInput);
    const beforeExpiry = new Date(Date.parse(claimedAt) - 1).toISOString();
    const allowedUnitOfWork = createSqliteGatewayUnitOfWork(db, {
      transactionNow: () => beforeExpiry
    });
    const allowedClaim = await allowedUnitOfWork.claimDispatch({
      prepareId: allowed.created.intent.id,
      ownerNyxUserId: allowed.created.intent.ownerNyxUserId,
      walletId,
      walletType: "EOA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: allowed.created.intent.payloadHash,
      workerDispatchRef: `dispatch-before-expiry-${_boundary}`,
      claimedAt: "2099-01-01T00:00:00.000Z",
      updatedAt: "2099-01-01T00:00:00.000Z"
    });
    expect(allowedClaim).toMatchObject({
      outcome: "CLAIMED",
      dispatch: { claimedAt: beforeExpiry, updatedAt: beforeExpiry }
    });
  });

  it("uses the SQLite transaction clock instead of a backdated caller claim", async () => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, "nyx-dispatch-backdated");
    await staged.unitOfWork.applyExternalDecision(staged.decisionInput);
    const expiry = staged.created.intent.expiresAt;
    const unitOfWork = createSqliteGatewayUnitOfWork(db, { transactionNow: () => expiry });

    await expect(unitOfWork.claimDispatch({
      prepareId: staged.created.intent.id,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      walletId,
      walletType: "EOA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: staged.created.intent.payloadHash,
      workerDispatchRef: "dispatch-backdated",
      claimedAt: "2029-01-01T00:00:00.000Z",
      updatedAt: "2029-01-01T00:00:00.000Z"
    })).rejects.toMatchObject({ code: "INVALID_STATE_TRANSITION" });
    await expect(db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM tx_dispatches WHERE prepare_id = ?",
      [staged.created.intent.id]
    )).resolves.toEqual({ count: 0 });

  });

  it("persists the default SQLite database timestamp for a new dispatch", async () => {
    const walletId = await createWallet(app);
    const decidedAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const staged = await stageExternalDecision(db, walletId, "nyx-dispatch-db-clock", {
      localExpiresAt: expiresAt,
      externalExpiresAt: expiresAt,
      decidedAt
    });
    await staged.unitOfWork.applyExternalDecision(staged.decisionInput);
    const before = Date.now();
    const claimed = await createSqliteGatewayUnitOfWork(db).claimDispatch({
      prepareId: staged.created.intent.id,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      walletId,
      walletType: "EOA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: staged.created.intent.payloadHash,
      workerDispatchRef: "dispatch-db-clock",
      claimedAt: "2000-01-01T00:00:00.000Z",
      updatedAt: "2000-01-01T00:00:00.000Z"
    });
    const after = Date.now();
    expect(claimed.outcome).toBe("CLAIMED");
    expect(Date.parse(claimed.dispatch.claimedAt)).toBeGreaterThanOrEqual(before - 1_000);
    expect(Date.parse(claimed.dispatch.claimedAt)).toBeLessThanOrEqual(after + 1_000);
    expect(claimed.dispatch.updatedAt).toBe(claimed.dispatch.claimedAt);
  });

  it("recovers an existing dispatch after its approval expires", async () => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, "nyx-dispatch-expired-recovery");
    await staged.unitOfWork.applyExternalDecision(staged.decisionInput);
    const claimInput = {
      prepareId: staged.created.intent.id,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      walletId,
      walletType: "EOA" as const,
      operation: "TRANSFER" as const,
      chainId: "AELF" as const,
      payloadHash: staged.created.intent.payloadHash,
      workerDispatchRef: "dispatch-expired-recovery",
      claimedAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z"
    };
    const authorizedAt = "2030-01-01T00:00:59.999Z";
    const first = await createSqliteGatewayUnitOfWork(db, {
      transactionNow: () => authorizedAt
    }).claimDispatch(claimInput);
    expect(first).toMatchObject({ outcome: "CLAIMED", dispatch: { claimedAt: authorizedAt } });

    const recovered = await createSqliteGatewayUnitOfWork(db, {
      transactionNow: () => "2030-01-01T00:01:00.000Z"
    }).claimDispatch(claimInput);
    expect(recovered).toEqual({ outcome: "EXISTING", dispatch: first.dispatch });
  });

  it.each(["projection", "tool", "provider"] as const)(
    "fails closed when persisted %s authorization evidence is tampered",
    async (tamper) => {
      const walletId = await createWallet(app);
      const staged = await stageExternalDecision(db, walletId, `nyx-dispatch-tamper-${tamper}`);
      await staged.unitOfWork.applyExternalDecision(staged.decisionInput);
      if (tamper === "projection") {
        await db.run("UPDATE external_approval_deliveries SET projection_json = ? WHERE id = ?", [
          '{"version":1}',
          staged.created.delivery.id
        ]);
      } else if (tamper === "tool") {
        await db.run("UPDATE external_approval_deliveries SET tool_name = ? WHERE id = ?", [
          "aelf.contract.write",
          staged.created.delivery.id
        ]);
      } else {
        await db.run("UPDATE approval_events SET provider = 'LOCAL' WHERE id = ?", [
          staged.created.approval.id
        ]);
        await db.run("UPDATE external_approval_deliveries SET owner_nyx_user_id = ? WHERE id = ?", [
          "tampered-owner",
          staged.created.delivery.id
        ]);
      }

      await expect(createSqliteGatewayUnitOfWork(db, {
        transactionNow: () => "2030-01-01T00:00:04.000Z"
      }).claimDispatch({
        prepareId: staged.created.intent.id,
        ownerNyxUserId: staged.created.intent.ownerNyxUserId,
        walletId,
        walletType: "EOA",
        operation: "TRANSFER",
        chainId: "AELF",
        payloadHash: staged.created.intent.payloadHash,
        workerDispatchRef: `dispatch-tamper-${tamper}`
      })).rejects.toMatchObject({
        code: "DISPATCH_INTEGRITY_ERROR",
        message: expect.not.stringMatching(/projection_json|aelf\.contract\.write|nyx-dispatch/iu)
      });
      await expect(db.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM tx_dispatches WHERE prepare_id = ?",
        [staged.created.intent.id]
      )).resolves.toEqual({ count: 0 });
    }
  );

  it("does not consume a CA session when the trusted clock reaches its expiry", async () => {
    const walletId = await createCaWallet(app);
    const staged = await stageExternalDecision(db, walletId, "nyx-ca-session-expiry");
    await staged.unitOfWork.applyExternalDecision(staged.decisionInput);
    const repositories = createSqliteRepositoryBundle(db);
    const sessionId = "ca-session-expiry-boundary";
    const expiresAt = "2030-01-01T00:00:30.000Z";
    await repositories.caAuthSessionRepository.create({
      id: sessionId,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      purpose: "INTENT_SEND",
      targetId: staged.created.intent.id,
      walletId,
      chainId: "AELF",
      payloadHash: staged.created.intent.payloadHash,
      idempotencyKey: "ca-session-expiry-boundary",
      providerSessionRef: "ca_session_expiry_boundary",
      requiredProofs: 1,
      maskedGuardiansJson: "[]",
      expiresAt,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    });
    await repositories.caAuthSessionRepository.transition(staged.created.intent.ownerNyxUserId, sessionId, {
      expectedStatuses: ["CHALLENGE_REQUIRED"],
      status: "PROOF_PENDING",
      updatedAt: "2030-01-01T00:00:01.000Z"
    });
    await repositories.caAuthSessionRepository.transition(staged.created.intent.ownerNyxUserId, sessionId, {
      expectedStatuses: ["PROOF_PENDING"],
      status: "READY",
      requiredProofs: 1,
      acceptedProofs: 1,
      updatedAt: "2030-01-01T00:00:02.000Z"
    });

    await expect(createSqliteGatewayUnitOfWork(db, {
      transactionNow: () => expiresAt
    }).consumeCaSessionAndClaimDispatch({
      caSessionId: sessionId,
      prepareId: staged.created.intent.id,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      walletId,
      walletType: "CA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: staged.created.intent.payloadHash,
      workerDispatchRef: "ca-dispatch-expiry-boundary",
      claimedAt: "2029-01-01T00:00:00.000Z",
      updatedAt: "2029-01-01T00:00:00.000Z"
    })).rejects.toMatchObject({ code: "CA_AUTH_REQUIRED" });
    await expect(repositories.caAuthSessionRepository.getByOwner(
      staged.created.intent.ownerNyxUserId,
      sessionId
    )).resolves.toMatchObject({ status: "READY", consumedAt: null });
    await expect(db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM tx_dispatches WHERE prepare_id = ?",
      [staged.created.intent.id]
    )).resolves.toEqual({ count: 0 });

    const authorizedAt = "2030-01-01T00:00:29.999Z";
    const claimed = await createSqliteGatewayUnitOfWork(db, {
      transactionNow: () => authorizedAt
    }).consumeCaSessionAndClaimDispatch({
      caSessionId: sessionId,
      prepareId: staged.created.intent.id,
      ownerNyxUserId: staged.created.intent.ownerNyxUserId,
      walletId,
      walletType: "CA",
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: staged.created.intent.payloadHash,
      workerDispatchRef: "ca-dispatch-expiry-boundary",
      claimedAt: "2029-01-01T00:00:00.000Z",
      updatedAt: "2029-01-01T00:00:00.000Z"
    });
    expect(claimed).toMatchObject({
      outcome: "CLAIMED",
      session: { status: "CONSUMED", consumedAt: authorizedAt, updatedAt: authorizedAt },
      dispatch: { claimedAt: authorizedAt, updatedAt: authorizedAt }
    });
  });

  it.each([
    "delivery.decision-applied",
    "approval.external-decided",
    "intent.external-decision-applied"
  ] as const)("rolls back all terminal rows after %s", async (boundary) => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, `nyx-terminal-failpoint-${boundary}`);
    const failing = createSqliteGatewayUnitOfWork(db, {
      onBoundary(point) {
        if (point === boundary) throw new Error(`injected terminal rollback at ${boundary}`);
      }
    });

    await expect(failing.applyExternalDecision(staged.decisionInput)).rejects.toThrow(/injected terminal rollback/iu);
    await expect(readNyxAggregate(db, staged.created.delivery.id)).resolves.toMatchObject({
      externalDecision: "PENDING",
      approvalStatus: "PENDING",
      intentStatus: "PENDING_APPROVAL",
      leaseOwner: staged.decisionInput.leaseOwner
    });
  });

  it.each([
    {
      name: "rejection",
      decision: "REJECTED" as const,
      expected: { externalDecision: "REJECTED", approvalStatus: "DENIED", intentStatus: "DENIED" }
    },
    {
      name: "earliest persisted expiry",
      decision: "APPROVED" as const,
      externalExpiresAt: "2030-01-01T00:00:03.000Z",
      decidedAt: "2030-01-01T00:00:03.000Z",
      expected: { externalDecision: "EXPIRED", approvalStatus: "EXPIRED", intentStatus: "EXPIRED" }
    }
  ])("applies terminal $name using the effective expiry boundary", async ({ decision, externalExpiresAt, decidedAt, expected }) => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, `nyx-terminal-${decision}`, {
      ...(externalExpiresAt === undefined ? {} : { externalExpiresAt }),
      ...(decidedAt === undefined ? {} : { decidedAt })
    });

    await staged.unitOfWork.applyExternalDecision({ ...staged.decisionInput, decision });
    await expect(readNyxAggregate(db, staged.created.delivery.id)).resolves.toMatchObject(expected);
  });

  it("rejects conflicting replay, cross-owner, mismatched correlation, and ambiguous evidence", async () => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, "nyx-terminal-correlation");

    await expect(staged.unitOfWork.applyExternalDecision({
      ...staged.decisionInput,
      ownerNyxUserId: "different-owner"
    })).rejects.toMatchObject({ code: "PERSISTED_RESOURCE_NOT_FOUND" });
    for (const drift of [
      { nyxRequestId: "wrong-request" },
      { subjectId: "wrong-subject" },
      { authorizationHash: "f".repeat(64) },
      { toolName: "aelf.contract.write" },
      { toolCallId: "wrong-tool-call" }
    ]) {
      await expect(staged.unitOfWork.applyExternalDecision({
        ...staged.decisionInput,
        ...drift
      })).rejects.toMatchObject({ code: "ATOMIC_STATE_CONFLICT" });
    }

    const applied = await staged.unitOfWork.applyExternalDecision(staged.decisionInput);
    await expect(staged.unitOfWork.applyExternalDecision(staged.decisionInput)).resolves.toEqual(applied);
    await expect(staged.unitOfWork.applyExternalDecision({
      ...staged.decisionInput,
      decision: "REJECTED"
    })).rejects.toMatchObject({ code: "ATOMIC_STATE_CONFLICT" });

    const ambiguous = await stageExternalDecision(db, walletId, "nyx-terminal-ambiguous");
    await db.run(
      "UPDATE external_approval_deliveries SET status = 'AMBIGUOUS' WHERE id = ?",
      [ambiguous.created.delivery.id]
    );
    await expect(ambiguous.unitOfWork.applyExternalDecision(ambiguous.decisionInput)).rejects.toMatchObject({
      code: "INVALID_STATE_TRANSITION"
    });
  });

  it("keeps one aggregate winner for concurrent conflicting terminal decisions", async () => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, "nyx-terminal-concurrent");
    const results = await Promise.allSettled([
      staged.unitOfWork.applyExternalDecision(staged.decisionInput),
      staged.unitOfWork.applyExternalDecision({ ...staged.decisionInput, decision: "REJECTED" })
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const aggregate = await readNyxAggregate(db, staged.created.delivery.id);
    expect([
      { externalDecision: "APPROVED", approvalStatus: "APPROVED", intentStatus: "APPROVED", leaseOwner: null },
      { externalDecision: "REJECTED", approvalStatus: "DENIED", intentStatus: "DENIED", leaseOwner: null }
    ]).toContainEqual(aggregate);
  });

  it("fences a stale decision poller after lease reclamation through the unit of work", async () => {
    const walletId = await createWallet(app);
    const staged = await stageExternalDecision(db, walletId, "nyx-terminal-stale-poller", {
      decisionLeaseExpiresAt: "2030-01-01T00:00:10.000Z"
    });
    const repositories = createSqliteRepositoryBundle(db);
    const reclaimed = await repositories.externalApprovalDeliveryRepository.claimDecision({
      ownerNyxUserId: staged.decisionInput.ownerNyxUserId,
      deliveryId: staged.created.delivery.id,
      leaseOwner: "replacement-poller",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: "2030-01-01T00:00:11.000Z"
    });
    if (reclaimed.outcome !== "CLAIMED") throw new Error("replacement poller did not reclaim the lease");

    await expect(staged.unitOfWork.applyExternalDecision({
      ...staged.decisionInput,
      checkedAt: "2030-01-01T00:00:12.000Z"
    })).rejects.toThrow(/lease/iu);
    await expect(readNyxAggregate(db, staged.created.delivery.id)).resolves.toMatchObject({
      externalDecision: "PENDING",
      approvalStatus: "PENDING",
      intentStatus: "PENDING_APPROVAL",
      leaseOwner: "replacement-poller"
    });

    await expect(staged.unitOfWork.applyExternalDecision({
      ...staged.decisionInput,
      leaseOwner: "replacement-poller",
      leaseVersion: reclaimed.delivery.leaseVersion,
      checkedAt: "2030-01-01T00:00:12.000Z"
    })).resolves.toMatchObject({ delivery: { externalDecision: "APPROVED" } });
  });

  it("rejects an idempotent NYXID aggregate when delivery identity drifts", async () => {
    const walletId = await createWallet(app);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const input = nyxAtomicInput(walletId, "nyx-aggregate-drift");
    await unitOfWork.createIntentWithApproval(input);
    if (input.delivery === undefined) throw new Error("NYXID test delivery is required");

    await expect(unitOfWork.createIntentWithApproval(
      nyxAtomicInput(walletId, "nyx-aggregate-drift", "2")
    )).rejects.toMatchObject({ code: "IDEMPOTENCY_PAYLOAD_MISMATCH" });
  });

  it("fails closed when persisted authorization material no longer recomputes", async () => {
    await seedNyxApprovalParents(db);

    await expect(
      db.run(
        `UPDATE external_approval_deliveries SET authorization_hash = ? WHERE approval_id = ?`,
        ["f".repeat(64), "approval-nyx-atomic"]
      )
    ).resolves.toBeDefined();

    const decision = await decide(app, "approval-nyx-atomic", "APPROVE");
    expect(decision.statusCode).not.toBe(200);
    expect(
      await db.get<{ approvalStatus: string; intentStatus: string }>(
        `SELECT a.status AS approvalStatus, i.status AS intentStatus
           FROM approval_events a JOIN tx_intents i ON i.id = a.tx_intent_id
          WHERE a.id = ?`,
        ["approval-nyx-atomic"]
      )
    ).toEqual({ approvalStatus: "PENDING", intentStatus: "PENDING_APPROVAL" });
  });

  it("fails closed when persisted canonical projection JSON drifts from its digest", async () => {
    const walletId = await createWallet(app);
    const unitOfWork = createSqliteGatewayUnitOfWork(db);
    const input = nyxAtomicInput(walletId, "nyx-projection-drift-retry");
    await unitOfWork.createIntentWithApproval(input);
    await db.run(
      "UPDATE external_approval_deliveries SET projection_json = ? WHERE id = ?",
      ['{"version":1}', input.delivery.id]
    );

    await expect(unitOfWork.createIntentWithApproval(
      regenerateNyxAggregateIds(input, "retry")
    )).rejects.toMatchObject({ code: "ATOMIC_STATE_CONFLICT" });
    expect(
      await db.get<{ approvalStatus: string; intentStatus: string }>(
        `SELECT a.status AS approvalStatus, i.status AS intentStatus
           FROM approval_events a JOIN tx_intents i ON i.id = a.tx_intent_id
          WHERE a.id = ?`,
        [input.approval.id]
      )
    ).toEqual({ approvalStatus: "PENDING", intentStatus: "PENDING_APPROVAL" });
  });
});

async function seedNyxApprovalParents(database: SqliteDatabase): Promise<void> {
  await database.run(`INSERT INTO wallet_profiles (id, owner_nyx_user_id, wallet_type, base_address, storage_ref, active, created_at, updated_at) VALUES (?, ?, 'EOA', ?, ?, 0, ?, ?)`, ["wallet-nyx-atomic", "nyx_atomic_owner", "ATOMICNYXBASE", "atomic-nyx-storage", "2030-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]);
  await database.run(`INSERT INTO tx_intents (id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash, status, risk_level, expires_at, created_at, updated_at) VALUES (?, ?, ?, 'TRANSFER', 'AELF', ?, ?, 'PENDING_APPROVAL', 'HIGH', ?, ?, ?)`, ["intent-nyx-atomic", "nyx_atomic_owner", "wallet-nyx-atomic", "ATOMICNYXFROM", "1".repeat(64), "2030-01-01T00:01:00.000Z", "2030-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]);
  await database.run(`INSERT INTO approval_events (id, tx_intent_id, approver_nyx_user_id, provider, channel, status, expires_at, created_at) VALUES (?, ?, ?, 'NYXID', 'NYXID', 'PENDING', ?, ?)`, ["approval-nyx-atomic", "intent-nyx-atomic", "nyx_atomic_owner", "2030-01-01T00:01:00.000Z", "2030-01-01T00:00:00.000Z"]);
  const seeded = nyxAtomicInput("wallet-nyx-atomic", "nyx-atomic");
  await createSqliteRepositoryBundle(database).externalApprovalDeliveryRepository.create(seeded.delivery);
}

function nyxAtomicInput(
  walletId: string,
  key: string,
  humanAmount = "1",
  expiresAt = "2030-01-01T00:01:00.000Z"
) {
  const ownerNyxUserId = headers["x-nyxid-user-id"];
  const intentId = `intent-${key}`;
  const approvalId = `approval-${key}`;
  const deliveryId = `delivery-${key}`;
  const payloadHash = "1".repeat(64);
  const context = {
    ownerNyxUserId,
    approvalId,
    subject: {
      kind: "TX_INTENT" as const,
      subjectId: intentId,
      prepareId: intentId,
      authorizationHash: "0".repeat(64)
    },
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    riskLevel: "HIGH" as const,
    expiresAt,
    payloadHash,
    projectionEvidence: {
      from: "ATOMICNYXFROM",
      to: "ELF_ATOMICNYXDEST_AELF",
      symbol: "ELF",
      humanAmount,
      estimatedFee: "0.01"
    }
  };
  const authorizationHash = createApprovalAuthorizationHash(context);
  const projection = createApprovalDeliveryProjection({
    ...context,
    subject: { ...context.subject, authorizationHash }
  });
  return {
    intent: {
      id: intentId,
      ownerNyxUserId,
      walletId,
      operation: "TRANSFER" as const,
      chainId: "AELF" as const,
      fromAddress: "ATOMICNYXFROM",
      payloadHash,
      idempotencyKey: key,
      status: "PENDING_APPROVAL" as const,
      riskLevel: "HIGH" as const,
      expiresAt,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    },
    approval: {
      id: approvalId,
      txIntentId: intentId,
      approverNyxUserId: ownerNyxUserId,
      provider: "NYXID" as const,
      channel: "NYXID" as const,
      status: "PENDING" as const,
      expiresAt,
      createdAt: "2030-01-01T00:00:00.000Z"
    },
    delivery: {
      id: deliveryId,
      approvalId,
      txIntentId: intentId,
      ownerNyxUserId,
      provider: "NYXID" as const,
      subjectType: "TX_INTENT" as const,
      subjectId: intentId,
      authorizationHash,
      operation: "TRANSFER" as const,
      payloadHash,
      projectionVersion: 1 as const,
      projectionJson: projection.arguments,
      projectionHash: projection.projectionHash,
      toolName: projection.toolName,
      toolCallId: projection.toolCallId,
      localExpiresAt: expiresAt,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    }
  };
}

function regenerateNyxAggregateIds(
  input: ReturnType<typeof nyxAtomicInput>,
  suffix: string
): ReturnType<typeof nyxAtomicInput> {
  const intentId = `${input.intent.id}-${suffix}`;
  const approvalId = `${input.approval.id}-${suffix}`;
  const authorizationHash = computeApprovalAuthorizationHash({
    subjectType: "TX_INTENT",
    subjectId: intentId,
    operation: input.intent.operation,
    payloadHash: input.intent.payloadHash,
    projectionVersion: input.delivery.projectionVersion,
    projectionHash: input.delivery.projectionHash
  });
  return {
    intent: { ...input.intent, id: intentId },
    approval: { ...input.approval, id: approvalId, txIntentId: intentId },
    delivery: {
      ...input.delivery,
      id: `${input.delivery.id}-${suffix}`,
      approvalId,
      txIntentId: intentId,
      subjectId: intentId,
      authorizationHash,
      toolCallId: intentId
    }
  };
}

async function stageExternalDecision(
  database: SqliteDatabase,
  walletId: string,
  key: string,
  options: {
    externalExpiresAt?: string;
    localExpiresAt?: string;
    decidedAt?: string;
    decisionLeaseExpiresAt?: string;
  } = {}
) {
  const unitOfWork = createSqliteGatewayUnitOfWork(database);
  const created = await unitOfWork.createIntentWithApproval(
    nyxAtomicInput(walletId, key, "1", options.localExpiresAt)
  );
  if (created.delivery === undefined) throw new Error("NYXID delivery was not persisted");
  const delivery = created.delivery;
  const repositories = createSqliteRepositoryBundle(database);
  const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
    ownerNyxUserId: delivery.ownerNyxUserId,
    deliveryId: delivery.id,
    leaseOwner: "delivery-worker",
    leaseExpiresAt: "2030-01-01T00:00:10.000Z",
    now: "2030-01-01T00:00:00.000Z"
  });
  if (deliveryClaim.outcome !== "CLAIMED") throw new Error("delivery worker did not claim the delivery");
  const nyxRequestId = `nyx-request-${key}`;
  await repositories.externalApprovalDeliveryRepository.markDelivered({
    ownerNyxUserId: delivery.ownerNyxUserId,
    deliveryId: delivery.id,
    leaseOwner: "delivery-worker",
    leaseVersion: deliveryClaim.delivery.leaseVersion,
    nyxRequestId,
    externalExpiresAt: options.externalExpiresAt ?? "2030-01-01T00:01:00.000Z",
    checkedAt: "2030-01-01T00:00:01.000Z"
  });
  const decisionClaim = await repositories.externalApprovalDeliveryRepository.claimDecision({
    ownerNyxUserId: delivery.ownerNyxUserId,
    deliveryId: delivery.id,
    leaseOwner: "decision-worker",
    leaseExpiresAt: options.decisionLeaseExpiresAt ?? "2030-01-01T00:00:20.000Z",
    now: "2030-01-01T00:00:02.000Z"
  });
  if (decisionClaim.outcome !== "CLAIMED") throw new Error("decision worker did not claim the delivery");
  const decidedAt = options.decidedAt ?? "2030-01-01T00:00:03.000Z";
  return {
    unitOfWork,
    created: { ...created, delivery },
    decisionInput: {
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      decision: "APPROVED" as const,
      decidedAt,
      checkedAt: decidedAt,
      decisionChannel: "mobile" as const,
      leaseOwner: "decision-worker",
      leaseVersion: decisionClaim.delivery.leaseVersion,
      nyxRequestId,
      subjectId: delivery.subjectId,
      authorizationHash: delivery.authorizationHash,
      toolName: delivery.toolName,
      toolCallId: delivery.toolCallId
    }
  };
}

async function readNyxAggregate(database: SqliteDatabase, deliveryId: string) {
  return await database.get<{
    externalDecision: string;
    approvalStatus: string;
    intentStatus: string;
    leaseOwner: string | null;
  }>(`SELECT d.external_decision AS externalDecision, d.lease_owner AS leaseOwner,
             a.status AS approvalStatus, i.status AS intentStatus
        FROM external_approval_deliveries d
        JOIN approval_events a ON a.id = d.approval_id
        JOIN tx_intents i ON i.id = d.tx_intent_id
       WHERE d.id = ?`, [deliveryId]);
}

async function openApp(db: SqliteDatabase, onBoundary: (boundary: UnitOfWorkBoundary) => void) {
  const nextApp = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    database: db,
    gatewayUnitOfWork: createSqliteGatewayUnitOfWork(db, { onBoundary }),
    policy: loadGatewayPolicyConfig({
      PORTKEY_CA_ENABLED: "true",
      PORTKEY_CA_RECOVERY_ENABLED: "true",
      PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "true",
      CONTRACT_WRITE_ENABLED: "true",
      CONTRACT_ALLOWLIST_JSON: JSON.stringify([
        {
          chainId: "AELF",
          contractAddress: "ELF_ATOMICCONTRACT_AELF",
          methodName: "Transfer",
          methodType: "write",
          riskLevel: "HIGH",
          paramsSchema: {
            type: "object",
            required: ["amount", "to"],
            properties: { amount: { type: "string" }, to: { type: "string" } },
            additionalProperties: false
          }
        }
      ])
    }),
    portkeyEoaProvider: createProvider(),
    portkeyCaProvider: createCaProvider(),
    contractWriteProvider: {
      async prepareContractWrite(input) {
        contractPrepareProviderCalls += 1;
        return { ...input, policy: "ALLOWLISTED" as const };
      }
    },
    transferNow: () => new Date("2030-01-01T00:00:00.000Z")
  });
  await nextApp.ready();
  return nextApp;
}

function createProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "atomic-wallet-ref",
        baseAddress,
        aelfAddress: `ELF_${baseAddress}_AELF`,
        tdvvAddress: `ELF_${baseAddress}_tDVV`,
        storageRef: "atomic_wallet_ref"
      };
    },
    async getBalance(input) {
      balanceProviderCalls += 1;
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: "1000000000",
        decimals: 8
      };
    }
  };
}

function createCaProvider(): PortkeyCaProvider {
  return {
    async createWallet() {
      return {
        baseAddress: "ATOMICCABASE12345",
        aelfAddress: "ELF_ATOMICCABASE12345_AELF",
        tdvvAddress: "ELF_ATOMICCABASE12345_tDVV",
        caHash: "a".repeat(64),
        caAddress: "ELF_ATOMICCA_AELF",
        storageRef: "atomic_ca_wallet_ref"
      };
    }
  };
}

async function createWallet(nextApp: Awaited<ReturnType<typeof buildApp>>): Promise<string> {
  const response = await nextApp.inject({
    method: "POST",
    url: "/wallets",
    headers,
    payload: {
      walletType: "EOA",
      label: "Atomic wallet",
      idempotencyKey: `atomic-wallet-${crypto.randomUUID()}`
    }
  });
  expect(response.statusCode).toBe(201);
  return response.json().walletId as string;
}

async function createCaWallet(nextApp: Awaited<ReturnType<typeof buildApp>>): Promise<string> {
  void nextApp;
  const walletId = `wlt_ca_${crypto.randomUUID()}`;
  await createWalletProfileRepository(activeDatabase).create({
    id: walletId,
    ownerNyxUserId: "nyx_atomic_owner",
    walletType: "CA",
    label: "Atomic CA wallet",
    baseAddress: "ATOMICCABASE12345",
    aelfAddress: "ELF_ATOMICCABASE12345_AELF",
    tdvvAddress: "ELF_ATOMICCABASE12345_tDVV",
    caHash: "a".repeat(64),
    caAddress: "ELF_ATOMICCABASE12345_AELF",
    storageRef: `portkey-ca://wallets/atomic_ca_${crypto.randomUUID()}`,
    active: false
  });
  return walletId;
}

type PrepareOperation = "transfer" | "contract" | "ca" | "guardian";

async function createPrepareWallet(
  nextApp: Awaited<ReturnType<typeof buildApp>>,
  operation: PrepareOperation
): Promise<string> {
  return operation === "ca" || operation === "guardian"
    ? await createCaWallet(nextApp)
    : await createWallet(nextApp);
}

async function prepareOperation(
  nextApp: Awaited<ReturnType<typeof buildApp>>,
  operation: PrepareOperation,
  walletId: string,
  idempotencyKey: string,
  variant: "first" | "second"
) {
  if (operation === "transfer") {
    return await nextApp.inject({
      method: "POST",
      url: "/transfers/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        to: "ELF_ATOMICDEST123456_AELF",
        symbol: "ELF",
        amount: variant === "first" ? "1" : "2",
        chainId: "AELF",
        idempotencyKey
      }
    });
  }
  if (operation === "contract") {
    return await nextApp.inject({
      method: "POST",
      url: "/contracts/write/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        contractAddress: "ELF_ATOMICCONTRACT_AELF",
        methodName: "Transfer",
        params: {
          amount: variant === "first" ? "1" : "2",
          to: "ELF_ATOMICDEST123456_AELF"
        },
        idempotencyKey
      }
    });
  }
  if (operation === "ca") {
    return await nextApp.inject({
      method: "POST",
      url: "/ca/recover/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        recoverTarget: {
          type: "manager",
          identifier: variant === "first" ? "ELF_ATOMICMANAGER_AELF" : "ELF_ATOMICMANAGERALT_AELF"
        },
        idempotencyKey
      }
    });
  }
  return await nextApp.inject({
    method: "POST",
    url: "/ca/guardians/prepare",
    headers,
    payload: {
      fromWalletId: walletId,
      chainId: "AELF",
      action: "add",
      guardian: {
        type: "EMAIL",
        identifier: variant === "first" ? "first@example.invalid" : "second@example.invalid",
        verifierId: "atomic_verifier"
      },
      idempotencyKey
    }
  });
}

function prepareRequestsWithoutValidKey(
  walletId: string,
  caWalletId: string,
  variant: "omitted" | "blank"
) {
  const idempotency = variant === "blank" ? { idempotencyKey: "        " } : {};
  return [
    {
      method: "POST" as const,
      url: "/transfers/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        to: "ELF_ATOMICDEST123456_AELF",
        symbol: "ELF",
        amount: "1",
        chainId: "AELF",
        ...idempotency
      }
    },
    {
      method: "POST" as const,
      url: "/contracts/write/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        contractAddress: "ELF_ATOMICCONTRACT_AELF",
        methodName: "Transfer",
        params: { amount: "1", to: "ELF_ATOMICDEST123456_AELF" },
        ...idempotency
      }
    },
    {
      method: "POST" as const,
      url: "/ca/recover/prepare",
      headers,
      payload: {
        fromWalletId: caWalletId,
        chainId: "AELF",
        recoverTarget: { type: "manager", identifier: "ELF_ATOMICMANAGER_AELF" },
        ...idempotency
      }
    },
    {
      method: "POST" as const,
      url: "/ca/guardians/prepare",
      headers,
      payload: {
        fromWalletId: caWalletId,
        chainId: "AELF",
        action: "add",
        guardian: {
          type: "EMAIL",
          identifier: "guardian@example.invalid",
          verifierId: "atomic_verifier"
        },
        ...idempotency
      }
    }
  ];
}

async function prepareTransfer(
  nextApp: Awaited<ReturnType<typeof buildApp>>,
  walletId: string,
  idempotencyKey: string
) {
  return await nextApp.inject({
    method: "POST",
    url: "/transfers/prepare",
    headers,
    payload: {
      fromWalletId: walletId,
      to: "ELF_ATOMICDEST123456_AELF",
      symbol: "ELF",
      amount: "1",
      chainId: "AELF",
      idempotencyKey
    }
  });
}

async function decide(
  nextApp: Awaited<ReturnType<typeof buildApp>>,
  approvalId: string,
  decision: "APPROVE" | "DENY"
) {
  return await nextApp.inject({
    method: "POST",
    url: `/approvals/${approvalId}`,
    headers,
    payload: { decision }
  });
}

async function rowCounts(db: SqliteDatabase, idempotencyKey: string) {
  return await db.get<{ intents: number; approvals: number }>(
    `SELECT
       (SELECT COUNT(*) FROM tx_intents WHERE idempotency_key = ?) AS intents,
       (SELECT COUNT(*) FROM approval_events WHERE tx_intent_id IN (
          SELECT id FROM tx_intents WHERE idempotency_key = ?
       )) AS approvals`,
    [idempotencyKey, idempotencyKey]
  );
}

async function persistedPairState(db: SqliteDatabase, idempotencyKey: string) {
  const counts = await db.get<{
    intents: number;
    approvals: number;
    attachedPairs: number;
    orphanIntents: number;
    orphanApprovals: number;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM tx_intents WHERE idempotency_key = ?) AS intents,
       (SELECT COUNT(*) FROM approval_events WHERE approver_nyx_user_id = ?) AS approvals,
       (SELECT COUNT(*)
          FROM tx_intents i
          JOIN approval_events a ON a.id = i.approval_id AND a.tx_intent_id = i.id
         WHERE i.idempotency_key = ?) AS attachedPairs,
       (SELECT COUNT(*)
          FROM tx_intents i
          LEFT JOIN approval_events a ON a.id = i.approval_id AND a.tx_intent_id = i.id
         WHERE i.idempotency_key = ? AND a.id IS NULL) AS orphanIntents,
       (SELECT COUNT(*)
          FROM approval_events a
          LEFT JOIN tx_intents i ON i.id = a.tx_intent_id AND i.approval_id = a.id
         WHERE a.approver_nyx_user_id = ? AND i.id IS NULL) AS orphanApprovals`,
    [idempotencyKey, headers["x-nyxid-user-id"], idempotencyKey, idempotencyKey, headers["x-nyxid-user-id"]]
  );
  const pair = await db.get<{ intentId: string; approvalId: string }>(
    `SELECT i.id AS intentId, a.id AS approvalId
       FROM tx_intents i
       JOIN approval_events a ON a.id = i.approval_id AND a.tx_intent_id = i.id
      WHERE i.idempotency_key = ?`,
    [idempotencyKey]
  );
  return { ...counts, ...pair };
}
