import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createApprovalEventRepository } from "../../src/db/repositories/approval-event-repository.js";
import { createAuditEventRepository } from "../../src/db/repositories/audit-event-repository.js";
import { createTxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import { createWalletProfileRepository, type WalletProfile } from "../../src/db/repositories/wallet-profile-repository.js";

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
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-db-"));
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
