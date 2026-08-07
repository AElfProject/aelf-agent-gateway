import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import type { PortkeyCaProvider } from "../../src/adapters/portkey-ca-adapter.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, createSqliteRepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { CaOperationService } from "../../src/services/ca-operation-service.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";

const gatewayToken = "test-gateway-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_alice",
  "x-nyxid-agent-id": "agent_ca_ops_1"
};
const bobHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_bob"
};
const caBaseAddress = "CAOPBASE12345";
const caHash = "a".repeat(64);
const caAddress = `ELF_${caBaseAddress}_AELF`;
const recoverTxId = "e".repeat(64);
const guardianTxId = "f".repeat(64);

let tempDir: string;
let db: SqliteDatabase;
let app: Awaited<ReturnType<typeof buildApp>>;
let currentTime: Date;
let portkeyCaProvider: PortkeyCaProvider;
let dispatchWorker: TestDispatchWorker;
type CaProviderOverrides = {
  recoverWallet?: PortkeyCaProvider["recoverWallet"] | undefined;
  mutateGuardian?: PortkeyCaProvider["mutateGuardian"] | undefined;
};

describe("HTTP integration boundary: CA operation prepare approval send", () => {
  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-ca-operation-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    currentTime = new Date("2030-01-01T00:00:00.000Z");
    portkeyCaProvider = createCaProvider();
    dispatchWorker = createTestDispatchWorker();
    app = await openApp();
  });

  afterEach(async () => {
    await app?.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("rejects disabled CA operation gates before provider or persistence access", async () => {
    await app.close();
    app = await openApp({
      PORTKEY_CA_RECOVERY_ENABLED: "false",
      PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "false"
    });
    const wallet = await createCaWallet(app);

    const recover = await prepareRecover(app, wallet.walletId, "idem-ca-recover-disabled");
    const guardian = await prepareGuardian(app, wallet.walletId, "idem-ca-guardian-disabled");
    const counts = await countPreparedRows("idem-ca-recover-disabled");

    expect(recover.statusCode).toBe(403);
    expect(recover.body.error.code).toBe("CA_RECOVERY_DISABLED");
    expect(guardian.statusCode).toBe(403);
    expect(guardian.body.error.code).toBe("CA_GUARDIAN_MUTATION_DISABLED");
    expect(counts).toEqual({ intents: 0, approvals: 0 });
    expect(portkeyCaProvider.recoverWallet).not.toHaveBeenCalled();
    expect(portkeyCaProvider.mutateGuardian).not.toHaveBeenCalled();
  });

  it("prepares, approves, sends, and deduplicates a CA recover operation", async () => {
    const wallet = await createCaWallet(app);
    const prepared = await prepareRecover(app, wallet.walletId, "idem-ca-recover-1");

    expect(prepared.statusCode).toBe(200);
    expect(prepared.body).toMatchObject({
      operation: "CA_RECOVER",
      status: "PENDING_APPROVAL",
      walletId: wallet.walletId,
      from: `ELF_${caBaseAddress}_AELF`,
      caHash,
      caAddress,
      chainId: "AELF",
      riskLevel: "CRITICAL",
      approvalRequired: true,
      recoverTarget: {
        type: "manager",
        identifier: "ELF_NEWPUBLICMANAGER_AELF"
      }
    });
    expect(prepared.body.prepareId).toMatch(/^prep_/u);
    expect(prepared.body.approvalId).toMatch(/^appr_/u);
    expect(prepared.body.payloadHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(prepared.body.approvalUrl).toBe(`http://127.0.0.1:8787/approvals/${prepared.body.approvalId}`);
    expect(prepared.body.preview).toMatchObject({
      operation: "CA_RECOVER",
      chainId: "AELF",
      payloadHash: prepared.body.payloadHash,
      riskLevel: "CRITICAL",
      expiresAt: prepared.body.expiresAt,
      summary: {
        walletId: wallet.walletId,
        from: `ELF_${caBaseAddress}_AELF`,
        caHash,
        caAddress,
        recoverTarget: {
          type: "manager",
          identifier: "ELF_NEWPUBLICMANAGER_AELF"
        }
      }
    });
    expect(JSON.stringify(prepared.body.preview)).not.toMatch(
      /providerToken|managerKey|privateKey|mnemonic|rawSignedTransaction|storageRef|Bearer/iu
    );

    const persisted = await db.get<{
      operation: string;
      to_address: string;
      symbol: string;
      human_amount: string | null;
      raw_amount: string | null;
      memo: string;
      risk_level: string;
      status: string;
    }>("SELECT operation, to_address, symbol, human_amount, raw_amount, memo, risk_level, status FROM tx_intents WHERE id = ?", [
      prepared.body.prepareId
    ]);
    const memo = JSON.parse(persisted?.memo ?? "{}") as Record<string, unknown>;
    expect(persisted).toMatchObject({
      operation: "CA_RECOVER",
      to_address: caAddress,
      symbol: "CA_RECOVER",
      human_amount: null,
      raw_amount: null,
      risk_level: "CRITICAL",
      status: "PENDING_APPROVAL"
    });
    expect(memo).toMatchObject({
      operation: "CA_RECOVER",
      caHash,
      caAddress,
      recoverTarget: {
        type: "manager",
        identifier: "ELF_NEWPUBLICMANAGER_AELF"
      }
    });
    expect(JSON.stringify(memo)).not.toContain("providerToken");

    const samePrepare = await prepareRecover(app, wallet.walletId, "idem-ca-recover-1");
    expect(samePrepare.statusCode).toBe(200);
    expect(samePrepare.body.prepareId).toBe(prepared.body.prepareId);

    await approve(prepared.body.approvalId);
    const sent = await sendRecover(app, prepared.body.prepareId);
    const duplicate = await sendRecover(app, prepared.body.prepareId);

    expect(sent.statusCode).toBe(200);
    expect(sent.body).toEqual({
      prepareId: prepared.body.prepareId,
      operation: "CA_RECOVER",
      txId: recoverTxId,
      status: "SENT",
      chainId: "AELF"
    });
    expect(duplicate.body).toEqual(sent.body);
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(dispatchWorker.preparePayloads).toEqual([
      expect.objectContaining({
        prepareId: prepared.body.prepareId,
        walletType: "CA",
        operation: "CA_RECOVER",
        immutablePayload: expect.objectContaining({ caHash, caAddress })
      })
    ]);
    expect(portkeyCaProvider.recoverWallet).not.toHaveBeenCalled();
  });

  it("binds Nyx approval delivery to the exact CA recover prepare", async () => {
    const wallet = await createCaWallet(app);
    const repositories = createSqliteRepositoryBundle(db);
    const provider = testApprovalProvider("NYXID");
    const events: string[] = [];
    const session = {
      getApprovalStatus: vi.fn(async () => {
        events.push("refresh");
        return {
          status: "approved" as const,
          expiresAt: "2030-01-01T00:05:00.000Z",
          decidedAt: "2030-01-01T00:04:59.000Z",
          decisionChannel: "web" as const
        };
      })
    } as unknown as NyxApprovalSession;
    const decisionRefresher = new ApprovalDeliveryService({
      repository: repositories.externalApprovalDeliveryRepository,
      unitOfWork: repositories.unitOfWork,
      session,
      leaseOwner: "ca-send-refresh",
      now: () => currentTime.getTime(),
      jitter: () => 0,
      config: { baseRetryDelayMs: 1_000, maxRetryDelayMs: 8_000, recoveryPages: 2, recoveryPageSize: 10 }
    });
    const dispatcher = new DispatchService({
      unitOfWork: repositories.unitOfWork,
      txIntentRepository: repositories.txIntentRepository,
      approvalEventRepository: repositories.approvalEventRepository,
      externalApprovalDeliveryRepository: repositories.externalApprovalDeliveryRepository,
      approvalDecisionRefresher: decisionRefresher,
      walletRepository: repositories.walletRepository,
      txDispatchRepository: repositories.txDispatchRepository,
      worker: dispatchWorker.rpc,
      resolveCaSession: async (input) => {
        const persisted = await db.get<{ id: string; providerSessionRef: string }>(
          `SELECT id, provider_session_ref AS providerSessionRef
             FROM ca_auth_sessions
            WHERE owner_nyx_user_id = ? AND target_id = ? AND wallet_id = ?
              AND chain_id = ? AND payload_hash = ? AND status IN ('READY', 'CONSUMED')
            ORDER BY created_at ASC LIMIT 1`,
          [input.ownerNyxUserId, input.prepareId, input.walletId, input.chainId, input.payloadHash]
        );
        return persisted === undefined
          ? undefined
          : { sessionId: persisted.id, workerSessionRef: persisted.providerSessionRef };
      }
    }, {
      now: () => currentTime,
      onFailpoint: (point) => { if (point === "after-claim") events.push("claim"); }
    });
    const service = new CaOperationService(
      loadGatewayPolicyConfig({
        PORTKEY_CA_ENABLED: "true",
        PORTKEY_CA_RECOVERY_ENABLED: "true",
        PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "true"
      }),
      repositories.walletRepository,
      repositories.txIntentRepository,
      {
        unitOfWork: repositories.unitOfWork,
        domainIntentService: new DomainIntentService(repositories.unitOfWork, {
          selectApprovalProvider: () => provider,
          now: () => currentTime
        }),
        dispatchService: dispatcher,
        now: () => currentTime,
        approvalBaseUrl: "http://127.0.0.1:8787"
      }
    );
    const prepared = await service.prepareAelfCaRecover(testIdentity(), {
      fromWalletId: wallet.walletId,
      chainId: "AELF",
      recoverTarget: { type: "manager", identifier: "ELF_NEWPUBLICMANAGER_AELF" },
      idempotencyKey: "idem-ca-nyx-binding"
    });

    await expect(repositories.approvalEventRepository.getById(prepared.approvalId ?? "")).resolves.toMatchObject({
      provider: "NYXID",
      channel: "NYXID",
      txIntentId: prepared.prepareId
    });
    await expect(
      repositories.externalApprovalDeliveryRepository.getByApproval(
        aliceHeaders["x-nyxid-user-id"],
        prepared.approvalId ?? ""
      )
    ).resolves.toMatchObject({
      operation: "CA_RECOVER",
      subjectId: prepared.prepareId,
      toolCallId: prepared.prepareId,
      payloadHash: prepared.payloadHash,
      status: "QUEUED"
    });
    const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(
      aliceHeaders["x-nyxid-user-id"],
      prepared.approvalId ?? ""
    );
    if (delivery === undefined) throw new Error("CA Nyx delivery was not persisted");
    const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      deliveryId: delivery.id,
      leaseOwner: "ca-delivery-worker",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: currentTime.toISOString()
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("CA Nyx delivery claim did not win");
    await repositories.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      deliveryId: delivery.id,
      leaseOwner: "ca-delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-ca-send",
      externalExpiresAt: prepared.expiresAt,
      checkedAt: currentTime.toISOString()
    });
    const caSessionId = `ca_auth_nyx_${prepared.prepareId}`;
    await db.run(
      `INSERT INTO ca_auth_sessions (
         id, owner_nyx_user_id, purpose, target_id, wallet_id, chain_id, payload_hash,
         idempotency_key, provider_session_ref, status, required_proofs, accepted_proofs,
         masked_guardians_json, expires_at, consumed_at, error_code, created_at, updated_at
       ) VALUES (?, ?, 'INTENT_SEND', ?, ?, ?, ?, ?, ?, 'READY', 1, 1, '[]', ?, NULL, NULL, ?, ?)`,
      [
        caSessionId,
        aliceHeaders["x-nyxid-user-id"],
        prepared.prepareId,
        wallet.walletId,
        "AELF",
        prepared.payloadHash,
        `idem_${prepared.prepareId}`,
        `provider_${prepared.prepareId}`,
        "2030-01-01T00:10:00.000Z",
        currentTime.toISOString(),
        currentTime.toISOString()
      ]
    );

    const concurrent = await Promise.all([
      service.sendAelfCaRecover(testIdentity(), { prepareId: prepared.prepareId }),
      service.sendAelfCaRecover(testIdentity(), { prepareId: prepared.prepareId })
    ]);
    const replay = await service.sendAelfCaRecover(testIdentity(), { prepareId: prepared.prepareId });
    const consumed = await db.get<{ status: string; consumedAt: string | null }>(
      "SELECT status, consumed_at AS consumedAt FROM ca_auth_sessions WHERE id = ?",
      [caSessionId]
    );

    expect(concurrent.some((result) => result.status === "SENT" && result.txId === recoverTxId)).toBe(true);
    expect(concurrent.every((result) => result.status === "SENT" || result.status === "SEND_IN_PROGRESS")).toBe(true);
    expect(replay).toMatchObject({ status: "SENT", txId: recoverTxId });
    expect(consumed).toMatchObject({ status: "CONSUMED", consumedAt: expect.any(String) });
    expect(events).toEqual(["refresh", "claim"]);
    expect(session.getApprovalStatus).toHaveBeenCalledTimes(1);
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(dispatchWorker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    decisionRefresher.dispose();
  });

  it("prepares, approves and sends a guardian mutation without accepting mutable send fields", async () => {
    const wallet = await createCaWallet(app);
    const prepared = await prepareGuardian(app, wallet.walletId, "idem-ca-guardian-1");
    await approve(prepared.body.approvalId);

    const extraSendFields = await app.inject({
      method: "POST",
      url: "/ca/guardians/send",
      headers: aliceHeaders,
      payload: {
        prepareId: prepared.body.prepareId,
        action: "remove"
      }
    });
    const sent = await sendGuardian(app, prepared.body.prepareId);

    expect(prepared.statusCode).toBe(200);
    expect(prepared.body).toMatchObject({
      operation: "CA_GUARDIAN_MUTATION",
      action: "add",
      guardian: {
        type: "email",
        identifier: "guardian-public-hash",
        label: "Alice recovery guardian"
      },
      riskLevel: "CRITICAL"
    });
    expect(prepared.body.preview).toMatchObject({
      operation: "CA_GUARDIAN_MUTATION",
      chainId: "AELF",
      payloadHash: prepared.body.payloadHash,
      riskLevel: "CRITICAL",
      expiresAt: prepared.body.expiresAt,
      summary: {
        walletId: wallet.walletId,
        from: `ELF_${caBaseAddress}_AELF`,
        caHash,
        caAddress,
        action: "add",
        guardian: {
          type: "email",
          identifier: "guardian-public-hash",
          label: "Alice recovery guardian"
        }
      }
    });
    expect(JSON.stringify(prepared.body.preview)).not.toMatch(
      /providerToken|managerKey|privateKey|mnemonic|rawSignedTransaction|storageRef|Bearer/iu
    );
    expect(extraSendFields.statusCode).toBe(400);
    expect(extraSendFields.json().error.code).toBe("VALIDATION_ERROR");
    expect(sent.statusCode).toBe(200);
    expect(sent.body).toEqual({
      prepareId: prepared.body.prepareId,
      operation: "CA_GUARDIAN_MUTATION",
      txId: guardianTxId,
      status: "SENT",
      chainId: "AELF"
    });
    expect(dispatchWorker.preparePayloads).toEqual([
      expect.objectContaining({
        prepareId: prepared.body.prepareId,
        walletType: "CA",
        operation: "CA_GUARDIAN_MUTATION",
        immutablePayload: expect.objectContaining({
          action: "add",
          guardian: {
            type: "email",
            identifier: "guardian-public-hash",
            label: "Alice recovery guardian"
          }
        })
      })
    ]);
    expect(portkeyCaProvider.mutateGuardian).not.toHaveBeenCalled();
  });

  it("does not execute provider calls without approval, after denial, after expiration, or for wrong owners", async () => {
    const wallet = await createCaWallet(app);
    const pending = await prepareRecover(app, wallet.walletId, "idem-ca-recover-pending");
    const denied = await prepareRecover(app, wallet.walletId, "idem-ca-recover-denied");
    const expired = await prepareRecover(app, wallet.walletId, "idem-ca-recover-expired");

    const withoutApproval = await sendRecover(app, pending.body.prepareId);
    await deny(denied.body.approvalId);
    const deniedSend = await sendRecover(app, denied.body.prepareId);
    currentTime = new Date("2030-01-01T00:06:00.000Z");
    const expiredSend = await sendRecover(app, expired.body.prepareId);
    const wrongOwner = await app.inject({
      method: "POST",
      url: "/ca/recover/send",
      headers: bobHeaders,
      payload: { prepareId: pending.body.prepareId }
    });

    expect(withoutApproval.statusCode).toBe(409);
    expect(withoutApproval.body.error.code).toBe("APPROVAL_REQUIRED");
    expect(deniedSend.statusCode).toBe(403);
    expect(deniedSend.body.error.code).toBe("APPROVAL_DENIED");
    expect(expiredSend.statusCode).toBe(403);
    expect(expiredSend.body.error.code).toBe("APPROVAL_EXPIRED");
    expect(wrongOwner.statusCode).toBe(404);
    expect(wrongOwner.json().error.code).toBe("CA_OPERATION_NOT_FOUND");
    expect(portkeyCaProvider.recoverWallet).not.toHaveBeenCalled();
  });

  it("leaves an approved CA intent recoverable when the durable provider worker is unavailable", async () => {
    const wallet = await createCaWallet(app);
    dispatchWorker = createTestDispatchWorker({ failPrepare: true });
    await app.close();
    app = await openApp();
    const failingPrepared = await prepareRecover(app, wallet.walletId, "idem-ca-provider-fails");
    await approve(failingPrepared.body.approvalId);
    const failedSend = await sendRecover(app, failingPrepared.body.prepareId);
    const failedPersisted = await db.get<{ status: string; tx_id: string | null }>(
      "SELECT status, tx_id FROM tx_intents WHERE id = ?",
      [failingPrepared.body.prepareId]
    );

    expect(failedSend.statusCode).toBe(503);
    expect(failedSend.body.error).toMatchObject({
      code: "PROVIDER_WORKER_UNAVAILABLE",
      retriable: true
    });
    expect(failedPersisted).toEqual({
      status: "APPROVED",
      tx_id: null
    });
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(portkeyCaProvider.recoverWallet).not.toHaveBeenCalled();
  });
});

function testApprovalProvider(kind: "LOCAL" | "NYXID"): ApprovalProvider {
  return {
    kind,
    async prepareDelivery(context) {
      return createApprovalDeliveryProjection(context);
    },
    async refreshDecision() {
      return { status: "PENDING", channel: "unknown" };
    },
    async readReadiness() {
      return { kind, status: "ready", reasons: [] };
    }
  };
}

function testIdentity() {
  return {
    userId: aliceHeaders["x-nyxid-user-id"],
    agentId: aliceHeaders["x-nyxid-agent-id"],
    scopes: [],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: true
  };
}

async function openApp(policyOverrides: Record<string, string> = {}) {
  const nextApp = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    policy: loadGatewayPolicyConfig({
      PORTKEY_CA_ENABLED: "true",
      PORTKEY_CA_RECOVERY_ENABLED: "true",
      PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "true",
      ...policyOverrides
    }),
    database: db,
    portkeyCaProvider,
    providerWorkerClient: dispatchWorker.rpc,
    resolveCaSession: async (input) => {
      const session = await db.get<{ id: string; providerSessionRef: string }>(
        `SELECT id, provider_session_ref AS providerSessionRef
           FROM ca_auth_sessions
          WHERE owner_nyx_user_id = ?
            AND target_id = ?
            AND wallet_id = ?
            AND chain_id = ?
            AND payload_hash = ?
            AND purpose = 'INTENT_SEND'
            AND status IN ('READY', 'CONSUMED')
          ORDER BY created_at ASC
          LIMIT 1`,
        [input.ownerNyxUserId, input.prepareId, input.walletId, input.chainId, input.payloadHash]
      );
      return session === undefined
        ? undefined
        : { sessionId: session.id, workerSessionRef: session.providerSessionRef };
    },
    caOperationNow: () => currentTime,
    approvalBaseUrl: "http://127.0.0.1:8787"
  });
  await nextApp.ready();
  return nextApp;
}

function createCaProvider(overrides: CaProviderOverrides = {}): PortkeyCaProvider {
  const provider: PortkeyCaProvider = {
    createWallet: vi.fn(async () => ({
      baseAddress: caBaseAddress,
      aelfAddress: `ELF_${caBaseAddress}_AELF`,
      tdvvAddress: `ELF_${caBaseAddress}_tDVV`,
      caHash,
      caAddress,
      storageRef: `portkey-ca://wallets/${caBaseAddress}`
    }))
  };

  if ("recoverWallet" in overrides) {
    if (overrides.recoverWallet !== undefined) {
      provider.recoverWallet = overrides.recoverWallet;
    }
  } else {
    provider.recoverWallet = vi.fn(async () => ({
      txId: recoverTxId,
      status: "SENT" as const
    }));
  }
  if ("mutateGuardian" in overrides) {
    if (overrides.mutateGuardian !== undefined) {
      provider.mutateGuardian = overrides.mutateGuardian;
    }
  } else {
    provider.mutateGuardian = vi.fn(async () => ({
      txId: guardianTxId,
      status: "SENT" as const
    }));
  }

  return provider;
}

async function createCaWallet(nextApp: Awaited<ReturnType<typeof buildApp>>) {
  void nextApp;
  const walletId = `wlt_ca_${crypto.randomUUID()}`;
  await createWalletProfileRepository(db).create({
    id: walletId,
    ownerNyxUserId: "nyx_alice",
    walletType: "CA",
    label: "CA operation wallet",
    baseAddress: caBaseAddress,
    aelfAddress: `ELF_${caBaseAddress}_AELF`,
    tdvvAddress: `ELF_${caBaseAddress}_tDVV`,
    caHash,
    caAddress,
    storageRef: `portkey-ca://wallets/ca_ops_${crypto.randomUUID()}`,
    active: true
  });
  return { walletId };
}

async function prepareRecover(nextApp: Awaited<ReturnType<typeof buildApp>>, walletId: string, idempotencyKey: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/ca/recover/prepare",
    headers: aliceHeaders,
    payload: {
      fromWalletId: walletId,
      chainId: "AELF",
      recoverTarget: {
        type: "manager",
        identifier: "ELF_NEWPUBLICMANAGER_AELF"
      },
      reason: "Owner-approved integration recovery",
      idempotencyKey
    }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function prepareGuardian(nextApp: Awaited<ReturnType<typeof buildApp>>, walletId: string, idempotencyKey: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/ca/guardians/prepare",
    headers: aliceHeaders,
    payload: {
      fromWalletId: walletId,
      chainId: "AELF",
      action: "add",
      guardian: {
        type: "email",
        identifier: "guardian-public-hash",
        label: "Alice recovery guardian"
      },
      reason: "Owner-approved integration guardian update",
      idempotencyKey
    }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function sendRecover(nextApp: Awaited<ReturnType<typeof buildApp>>, prepareId: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/ca/recover/send",
    headers: aliceHeaders,
    payload: { prepareId }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function sendGuardian(nextApp: Awaited<ReturnType<typeof buildApp>>, prepareId: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/ca/guardians/send",
    headers: aliceHeaders,
    payload: { prepareId }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function approve(approvalId: string) {
  const response = await app.inject({
    method: "POST",
    url: `/approvals/${approvalId}`,
    headers: aliceHeaders,
    payload: { decision: "APPROVE" }
  });
  expect(response.statusCode).toBe(200);
  const intent = await db.get<{
    id: string;
    ownerNyxUserId: string;
    walletId: string;
    chainId: string;
    payloadHash: string;
  }>(
    `SELECT i.id,
            i.owner_nyx_user_id AS ownerNyxUserId,
            i.wallet_id AS walletId,
            i.chain_id AS chainId,
            i.payload_hash AS payloadHash
       FROM tx_intents i
       JOIN approval_events a ON a.tx_intent_id = i.id
      WHERE a.id = ?`,
    [approvalId]
  );
  if (intent === undefined) {
    throw new Error("Approved CA intent was not found");
  }
  const sessionId = `ca_auth_${intent.id}`;
  const now = currentTime.toISOString();
  const expiresAt = new Date(currentTime.getTime() + 10 * 60_000).toISOString();
  await db.run(
    `INSERT INTO ca_auth_sessions (
       id, owner_nyx_user_id, purpose, target_id, wallet_id, chain_id, payload_hash,
       idempotency_key, provider_session_ref, status, required_proofs, accepted_proofs,
       masked_guardians_json, expires_at, consumed_at, error_code, created_at, updated_at
     ) VALUES (?, ?, 'INTENT_SEND', ?, ?, ?, ?, ?, ?, 'READY', 1, 1, '[]', ?, NULL, NULL, ?, ?)`,
    [
      sessionId,
      intent.ownerNyxUserId,
      intent.id,
      intent.walletId,
      intent.chainId,
      intent.payloadHash,
      `idem_${intent.id}`,
      `provider_${intent.id}`,
      expiresAt,
      now,
      now
    ]
  );
}

async function deny(approvalId: string) {
  const response = await app.inject({
    method: "POST",
    url: `/approvals/${approvalId}`,
    headers: aliceHeaders,
    payload: { decision: "DENY" }
  });
  expect(response.statusCode).toBe(200);
}

async function countPreparedRows(idempotencyKey: string) {
  return await db.get<{ intents: number; approvals: number }>(
    "SELECT (SELECT COUNT(*) FROM tx_intents WHERE idempotency_key = ?) AS intents, (SELECT COUNT(*) FROM approval_events WHERE tx_intent_id IN (SELECT id FROM tx_intents WHERE idempotency_key = ?)) AS approvals",
    [idempotencyKey, idempotencyKey]
  );
}

interface TestDispatchWorker {
  rpc: ProviderWorkerRpc;
  calls: WorkerMethod[];
  preparePayloads: unknown[];
}

function createTestDispatchWorker(options: { failPrepare?: boolean } = {}): TestDispatchWorker {
  const calls: WorkerMethod[] = [];
  const preparePayloads: unknown[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    request: vi.fn(async <M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> => {
      calls.push(request.method);
      if (request.method === "prepareDispatch") {
        preparePayloads.push(request.payload);
        if (options.failPrepare === true) {
          throw new Error("provider worker unavailable");
        }
        const payload = request.payload as {
          dispatchRef: string;
          prepareId: string;
          payloadHash: string;
          operation: string;
        };
        const prepared = records.get(payload.prepareId) ?? {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId,
          payloadHash: payload.payloadHash,
          txId: payload.operation === "CA_RECOVER" ? recoverTxId : guardianTxId,
          signedDigest: "d".repeat(64),
          state: "SIGNED" as const
        };
        records.set(payload.prepareId, prepared);
        return workerSuccess(request, prepared);
      }
      if (request.method === "getDispatch") {
        const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
        const prepared = Array.from(records.values()).find((record) => record.dispatchRef === dispatchRef);
        return prepared === undefined
          ? workerFailure(request, "DISPATCH_NOT_FOUND")
          : workerSuccess(request, prepared);
      }
      if (request.method === "submitDispatch") {
        const payload = request.payload as { prepareId: string };
        const prepared = records.get(payload.prepareId);
        if (prepared === undefined) {
          return workerFailure(request, "DISPATCH_NOT_FOUND");
        }
        records.set(payload.prepareId, { ...prepared, state: "SUBMITTED" });
        return workerSuccess(request, {
          dispatchRef: prepared.dispatchRef,
          txId: prepared.txId,
          signedDigest: prepared.signedDigest,
          state: "SUBMITTED"
        });
      }
      return workerFailure(request, "METHOD_NOT_SUPPORTED");
    }) as ProviderWorkerRpc["request"]
  };
  return { rpc, calls, preparePayloads };
}

function workerSuccess<M extends WorkerMethod>(request: WorkerRequestFor<M>, result: unknown): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function workerFailure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "DISPATCH_NOT_FOUND" | "METHOD_NOT_SUPPORTED"
): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: false,
    error: {
      code,
      message: code === "DISPATCH_NOT_FOUND" ? "Dispatch was not found" : "Method not supported",
      retriable: false
    }
  } as WorkerResponseFor<M>;
}
