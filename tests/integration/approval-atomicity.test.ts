import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import type { PortkeyCaProvider } from "../../src/adapters/portkey-ca-adapter.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { createSqliteGatewayUnitOfWork, type UnitOfWorkBoundary } from "../../src/db/unit-of-work.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";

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
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-approval-atomicity-"));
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
});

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
