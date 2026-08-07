import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractWriteAdapter, type ContractWriteProvider } from "../../src/adapters/contract-write-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, createSqliteRepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { ContractWriteService, type AelfContractWriteSender } from "../../src/services/contract-write-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import type { AelfTransferSigner } from "../../src/services/transfer-service.js";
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
  "x-nyxid-agent-id": "agent_contract_write_1"
};
const bobHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_bob"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const baseAddress = "CONTRACTWRITEBASE12345";
const contractAddress = "ELF_CONTRACT_ALLOWED_AELF";
const txId = "c".repeat(64);
const transferTxId = "d".repeat(64);

let tempDir: string;
let db: SqliteDatabase;
let app: Awaited<ReturnType<typeof buildApp>>;
let currentTime: Date;
let contractWriteProvider: ContractWriteProvider;
let contractWriteSender: AelfContractWriteSender;
let transferSigner: AelfTransferSigner;
let dispatchWorker: TestDispatchWorker;

describe("HTTP integration boundary: contract write prepare approval send", () => {
  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-contract-write-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    currentTime = new Date("2030-01-01T00:00:00.000Z");
    contractWriteProvider = {
      prepareContractWrite: vi.fn(async (input) => ({
        ...input,
        policy: "ALLOWLISTED" as const
      }))
    };
    contractWriteSender = {
      signAndBroadcastContractWrite: vi.fn(async () => ({
        txId,
        status: "SENT" as const
      }))
    };
    transferSigner = {
      signAndBroadcastTransfer: vi.fn(async () => ({
        txId: transferTxId,
        status: "SENT" as const
      }))
    };
    dispatchWorker = createTestDispatchWorker();
    app = await openApp();
  });

  afterEach(async () => {
    await app?.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("prepares, approves, sends, and deduplicates an allowlisted contract write", async () => {
    const wallet = await createWallet(app);
    const prepared = await prepareContractWrite(app, wallet.walletId, "idem-contract-1");

    expect(prepared.statusCode).toBe(200);
    expect(prepared.body).toMatchObject({
      operation: "CONTRACT_WRITE",
      status: "PENDING_APPROVAL",
      walletId: wallet.walletId,
      from: `ELF_${baseAddress}_AELF`,
      contractAddress,
      methodName: "Transfer",
      chainId: "AELF",
      riskLevel: "HIGH",
      approvalRequired: true
    });
    expect(prepared.body.prepareId).toMatch(/^prep_/u);
    expect(prepared.body.approvalId).toMatch(/^appr_/u);
    expect(prepared.body.paramsHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(prepared.body.payloadHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(prepared.body.approvalUrl).toBe(`http://127.0.0.1:8787/approvals/${prepared.body.approvalId}`);
    expect(prepared.body.preview).toMatchObject({
      operation: "CONTRACT_WRITE",
      chainId: "AELF",
      payloadHash: prepared.body.payloadHash,
      riskLevel: "HIGH",
      expiresAt: prepared.body.expiresAt,
      summary: {
        walletId: wallet.walletId,
        from: `ELF_${baseAddress}_AELF`,
        contractAddress,
        methodName: "Transfer",
        paramsHash: prepared.body.paramsHash
      }
    });
    expect(JSON.stringify(prepared.body.preview)).not.toContain("ELF_RECEIVER_AELF");
    expect(JSON.stringify(prepared.body.preview)).not.toMatch(
      /privateKey|mnemonic|walletPassword|rawSignedTransaction|storageRef|Bearer/iu
    );

    const persisted = await db.get<{
      operation: string;
      to_address: string;
      symbol: string;
      memo: string;
      payload_hash: string;
      status: string;
    }>("SELECT operation, to_address, symbol, memo, payload_hash, status FROM tx_intents WHERE id = ?", [
      prepared.body.prepareId
    ]);
    expect(persisted).toEqual({
      operation: "CONTRACT_WRITE",
      to_address: contractAddress,
      symbol: "Transfer",
      memo: JSON.stringify({ amount: "10", to: "ELF_RECEIVER_AELF" }),
      payload_hash: prepared.body.payloadHash,
      status: "PENDING_APPROVAL"
    });

    const samePrepare = await prepareContractWrite(app, wallet.walletId, "idem-contract-1");
    expect(samePrepare.statusCode).toBe(200);
    expect(samePrepare.body.prepareId).toBe(prepared.body.prepareId);

    const approval = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders
    });
    expect(approval.statusCode).toBe(200);
    expect(approval.json()).toMatchObject({
      approvalId: prepared.body.approvalId,
      prepareId: prepared.body.prepareId,
      status: "PENDING",
      walletId: wallet.walletId,
      chainId: "AELF",
      riskLevel: "HIGH",
      summary: {
        operation: "CONTRACT_WRITE",
        contractAddress,
        methodName: "Transfer",
        paramsHash: prepared.body.paramsHash,
        payloadHash: prepared.body.payloadHash,
        walletId: wallet.walletId,
        chainId: "AELF",
        riskLevel: "HIGH"
      }
    });

    const approved = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      status: "APPROVED",
      summary: {
        operation: "CONTRACT_WRITE",
        contractAddress,
        methodName: "Transfer",
        paramsHash: prepared.body.paramsHash,
        payloadHash: prepared.body.payloadHash,
        status: "APPROVED"
      }
    });

    const sent = await sendContractWrite(app, prepared.body.prepareId);
    const duplicate = await sendContractWrite(app, prepared.body.prepareId);

    expect(sent.statusCode).toBe(200);
    expect(sent.body).toEqual({
      prepareId: prepared.body.prepareId,
      txId,
      status: "SENT",
      chainId: "AELF"
    });
    expect(duplicate.body).toEqual(sent.body);
    expect(contractWriteProvider.prepareContractWrite).toHaveBeenCalled();
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(dispatchWorker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    expect(contractWriteSender.signAndBroadcastContractWrite).not.toHaveBeenCalled();

    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: adminHeaders
    });
    expect(auditResponse.statusCode).toBe(200);
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operationId: "sendAelfContractWrite",
          txId,
          riskLevel: "HIGH",
          status: "SUCCESS"
        })
      ])
    );
  });

  it("binds Nyx approval delivery to the exact contract write prepare", async () => {
    const wallet = await createWallet(app);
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
      leaseOwner: "contract-send-refresh",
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
      worker: dispatchWorker.rpc
    }, {
      now: () => currentTime,
      onFailpoint: (point) => { if (point === "after-claim") events.push("claim"); }
    });
    const policy = loadGatewayPolicyConfig({
      CONTRACT_WRITE_ENABLED: "true",
      CONTRACT_ALLOWLIST_JSON: JSON.stringify([{
        chainId: "AELF",
        contractAddress,
        methodName: "Transfer",
        methodType: "write",
        riskLevel: "HIGH",
        paramsSchema: {
          type: "object",
          required: ["amount", "to"],
          properties: { amount: { type: "string" }, to: { type: "string" } },
          additionalProperties: false
        }
      }])
    });
    const service = new ContractWriteService(
      policy,
      repositories.walletRepository,
      repositories.txIntentRepository,
      new ContractWriteAdapter(policy, contractWriteProvider),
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
    const prepared = await service.prepareAelfContractWrite(testIdentity(), {
      fromWalletId: wallet.walletId,
      chainId: "AELF",
      contractAddress,
      methodName: "Transfer",
      params: { amount: "10", to: "ELF_RECEIVER_AELF" },
      idempotencyKey: "idem-contract-nyx-binding"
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
      operation: "CONTRACT_WRITE",
      subjectId: prepared.prepareId,
      toolCallId: prepared.prepareId,
      payloadHash: prepared.payloadHash,
      status: "QUEUED"
    });
    const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(
      aliceHeaders["x-nyxid-user-id"],
      prepared.approvalId ?? ""
    );
    if (delivery === undefined) throw new Error("Contract Nyx delivery was not persisted");
    const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      deliveryId: delivery.id,
      leaseOwner: "contract-delivery-worker",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: currentTime.toISOString()
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("Contract Nyx delivery claim did not win");
    await repositories.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      deliveryId: delivery.id,
      leaseOwner: "contract-delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-contract-send",
      externalExpiresAt: prepared.expiresAt,
      checkedAt: currentTime.toISOString()
    });

    const concurrent = await Promise.all([
      service.sendAelfContractWrite(testIdentity(), { prepareId: prepared.prepareId }),
      service.sendAelfContractWrite(testIdentity(), { prepareId: prepared.prepareId })
    ]);
    const replay = await service.sendAelfContractWrite(testIdentity(), { prepareId: prepared.prepareId });

    expect(concurrent.some((result) => result.status === "SENT" && result.txId === txId)).toBe(true);
    expect(concurrent.every((result) => result.status === "SENT" || result.status === "SEND_IN_PROGRESS")).toBe(true);
    expect(replay).toMatchObject({ status: "SENT", txId });
    expect(events).toEqual(["refresh", "claim"]);
    expect(session.getApprovalStatus).toHaveBeenCalledTimes(1);
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(dispatchWorker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    await expect(repositories.txDispatchRepository.getByOwner(
      aliceHeaders["x-nyxid-user-id"],
      prepared.prepareId
    )).resolves.toMatchObject({ state: "SUBMITTED", txId });
    decisionRefresher.dispose();
  });

  it("rejects already-sent transfer prepare ids on the contract write send route", async () => {
    const wallet = await createWallet(app);
    const preparedTransfer = await prepareTransfer(app, wallet.walletId, "idem-transfer-cross-route");
    await app.inject({
      method: "POST",
      url: `/approvals/${preparedTransfer.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    const sentTransfer = await sendTransfer(app, preparedTransfer.body.prepareId);
    const providerCallsBeforeCrossRouteSend = dispatchWorker.calls.filter((method) => method === "prepareDispatch").length;

    const crossRouteSend = await sendContractWrite(app, preparedTransfer.body.prepareId);

    expect(sentTransfer.statusCode).toBe(200);
    expect(sentTransfer.body.txId).toBe(transferTxId);
    expect(crossRouteSend.statusCode).toBe(400);
    expect(crossRouteSend.body.error.code).toBe("UNSUPPORTED_OPERATION");
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(providerCallsBeforeCrossRouteSend);
  });

  it("does not broadcast without approval, after denial, after expiration, for wrong owner, or after payload tampering", async () => {
    const wallet = await createWallet(app);
    const pending = await prepareContractWrite(app, wallet.walletId, "idem-contract-pending");

    const withoutApproval = await sendContractWrite(app, pending.body.prepareId);
    expect(withoutApproval.statusCode).toBe(409);
    expect(withoutApproval.body.error.code).toBe("APPROVAL_REQUIRED");

    const denied = await prepareContractWrite(app, wallet.walletId, "idem-contract-denied");
    const denyResponse = await app.inject({
      method: "POST",
      url: `/approvals/${denied.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "DENY" }
    });
    expect(denyResponse.statusCode).toBe(200);
    const deniedSend = await sendContractWrite(app, denied.body.prepareId);
    expect(deniedSend.statusCode).toBe(403);
    expect(deniedSend.body.error.code).toBe("APPROVAL_DENIED");

    const expired = await prepareContractWrite(app, wallet.walletId, "idem-contract-expired");
    currentTime = new Date("2030-01-01T00:06:00.000Z");
    const expiredSend = await sendContractWrite(app, expired.body.prepareId);
    expect(expiredSend.statusCode).toBe(403);
    expect(expiredSend.body.error.code).toBe("APPROVAL_EXPIRED");
    currentTime = new Date("2030-01-01T00:00:00.000Z");

    const wrongOwner = await app.inject({
      method: "POST",
      url: "/contracts/write/send",
      headers: bobHeaders,
      payload: { prepareId: pending.body.prepareId }
    });
    expect(wrongOwner.statusCode).toBe(404);
    expect(wrongOwner.json().error.code).toBe("CONTRACT_WRITE_NOT_FOUND");

    const tampered = await prepareContractWrite(app, wallet.walletId, "idem-contract-tamper");
    await app.inject({
      method: "POST",
      url: `/approvals/${tampered.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    await db.run("UPDATE tx_intents SET memo = ? WHERE id = ?", [
      JSON.stringify({ amount: "99", to: "ELF_RECEIVER_AELF" }),
      tampered.body.prepareId
    ]);
    const mismatch = await sendContractWrite(app, tampered.body.prepareId);
    expect(mismatch.statusCode).toBe(403);
    expect(mismatch.body.error.code).toBe("PAYLOAD_MISMATCH");
    expect(contractWriteSender.signAndBroadcastContractWrite).not.toHaveBeenCalled();
  });

  it("rejects mutable send fields and fails closed for non-allowlisted or over-cap writes before provider access", async () => {
    const wallet = await createWallet(app);
    const prepared = await prepareContractWrite(app, wallet.walletId, "idem-contract-send-schema");
    await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });

    const extraSendFields = await app.inject({
      method: "POST",
      url: "/contracts/write/send",
      headers: aliceHeaders,
      payload: {
        prepareId: prepared.body.prepareId,
        contractAddress: "ELF_ATTACKER_AELF"
      }
    });
    expect(extraSendFields.statusCode).toBe(400);
    expect(extraSendFields.json().error.code).toBe("VALIDATION_ERROR");

    const providerCallsBeforeBlockedWrites = vi.mocked(contractWriteProvider.prepareContractWrite).mock.calls.length;
    const blockedMethod = await prepareContractWrite(app, wallet.walletId, "idem-contract-blocked", {
      methodName: "Burn"
    });
    const invalidParams = await prepareContractWrite(app, wallet.walletId, "idem-contract-invalid-params", {
      params: { attackerField: true }
    });
    const overCapApprove = await prepareContractWrite(app, wallet.walletId, "idem-contract-over-cap", {
      methodName: "Approve",
      params: { amount: "101", spender: "ELF_SPENDER_AELF" }
    });
    const countsAfterInvalid = await db.get<{ intents: number; approvals: number }>(
      "SELECT (SELECT COUNT(*) FROM tx_intents WHERE idempotency_key = ?) AS intents, (SELECT COUNT(*) FROM approval_events WHERE tx_intent_id IN (SELECT id FROM tx_intents WHERE idempotency_key = ?)) AS approvals",
      ["idem-contract-invalid-params", "idem-contract-invalid-params"]
    );

    expect(blockedMethod.statusCode).toBe(403);
    expect(blockedMethod.body.error.code).toBe("CONTRACT_NOT_ALLOWLISTED");
    expect(invalidParams.statusCode).toBe(403);
    expect(invalidParams.body.error.code).toBe("CONTRACT_PARAMS_INVALID");
    expect(countsAfterInvalid).toEqual({ intents: 0, approvals: 0 });
    expect(overCapApprove.statusCode).toBe(403);
    expect(overCapApprove.body.error.code).toBe("APPROVE_CAP_EXCEEDED");
    expect(contractWriteProvider.prepareContractWrite).toHaveBeenCalledTimes(providerCallsBeforeBlockedWrites);
  });

  it("enforces advanced approval controls before contract provider, tx intent, or approval creation", async () => {
    await app.close();
    app = await openApp({
      GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: JSON.stringify({
        addressBook: {
          deny: [contractAddress]
        }
      })
    });
    const wallet = await createWallet(app);
    const providerCallsBeforeAddressDenied = vi.mocked(contractWriteProvider.prepareContractWrite).mock.calls.length;
    const addressDenied = await prepareContractWrite(app, wallet.walletId, "idem-contract-advanced-address-deny");
    const addressDeniedCounts = await countPreparedRows("idem-contract-advanced-address-deny");

    expect(addressDenied.statusCode).toBe(403);
    expect(addressDenied.body.error).toMatchObject({
      code: "POLICY_DENIED",
      details: {
        reasons: ["ADDRESS_BOOK_DENIED"]
      }
    });
    expect(addressDeniedCounts).toEqual({ intents: 0, approvals: 0 });
    expect(contractWriteProvider.prepareContractWrite).toHaveBeenCalledTimes(providerCallsBeforeAddressDenied);

    await app.close();
    app = await openApp({
      GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: JSON.stringify({
        addressBook: {
          allow: [contractAddress]
        },
        operationCaps: [
          {
            operation: "CONTRACT_WRITE",
            chainId: "AELF",
            contractAddress,
            methodName: "Transfer",
            maxRaw: "9"
          }
        ]
      })
    });
    const capWallet = await createWallet(app);
    const providerCallsBeforeCapDenied = vi.mocked(contractWriteProvider.prepareContractWrite).mock.calls.length;
    const capDenied = await prepareContractWrite(app, capWallet.walletId, "idem-contract-advanced-cap");
    const capDeniedCounts = await countPreparedRows("idem-contract-advanced-cap");

    expect(capDenied.statusCode).toBe(403);
    expect(capDenied.body.error).toMatchObject({
      code: "POLICY_DENIED",
      details: {
        reasons: ["OPERATION_CAP_EXCEEDED"]
      }
    });
    expect(capDeniedCounts).toEqual({ intents: 0, approvals: 0 });
    expect(contractWriteProvider.prepareContractWrite).toHaveBeenCalledTimes(providerCallsBeforeCapDenied);
  });

  it("keeps the intent unsent when contract broadcast fails before a transaction id is available", async () => {
    dispatchWorker = createTestDispatchWorker({ failPrepare: true });
    await app.close();
    app = await openApp();
    const wallet = await createWallet(app);
    const prepared = await prepareContractWrite(app, wallet.walletId, "idem-contract-provider-fails");
    await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });

    const failedSend = await sendContractWrite(app, prepared.body.prepareId);
    const persisted = await db.get<{ status: string; tx_id: string | null }>(
      "SELECT status, tx_id FROM tx_intents WHERE id = ?",
      [prepared.body.prepareId]
    );

    expect(failedSend.statusCode).toBe(503);
    expect(failedSend.body.error).toMatchObject({
      code: "PROVIDER_WORKER_UNAVAILABLE",
      retriable: true
    });
    expect(failedSend.body.error.message).not.toContain("/secret/wallet-dir");
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(contractWriteSender.signAndBroadcastContractWrite).not.toHaveBeenCalled();
    expect(persisted).toEqual({
      status: "APPROVED",
      tx_id: null
    });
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
      CONTRACT_WRITE_ENABLED: "true",
      CONTRACT_ALLOWLIST_JSON: JSON.stringify([
        {
          chainId: "AELF",
          contractAddress,
          methodName: "Transfer",
          methodType: "write",
          riskLevel: "HIGH",
          paramsSchema: {
            type: "object",
            required: ["amount", "to"],
            properties: {
              amount: { type: "string" },
              to: { type: "string" }
            },
            additionalProperties: false
          }
        },
        {
          chainId: "AELF",
          contractAddress,
          methodName: "Approve",
          methodType: "approve",
          riskLevel: "CRITICAL",
          approveCapRaw: "100"
        }
      ]),
      ...policyOverrides
    }),
    database: db,
    portkeyEoaProvider: createProvider(),
    contractWriteProvider,
    contractWriteSender,
    transferSigner,
    providerWorkerClient: dispatchWorker.rpc,
    transferNow: () => currentTime,
    approvalBaseUrl: "http://127.0.0.1:8787"
  });
  await nextApp.ready();
  return nextApp;
}

function createProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "provider-contract-write-wallet",
        baseAddress,
        aelfAddress: `ELF_${baseAddress}_AELF`,
        tdvvAddress: `ELF_${baseAddress}_tDVV`,
        storageRef: `portkey-eoa://wallets/${baseAddress}`
      };
    },
    async getBalance(input) {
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

async function createWallet(nextApp: Awaited<ReturnType<typeof buildApp>>) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/wallets",
    headers: aliceHeaders,
    payload: {
      walletType: "EOA",
      label: "Contract write wallet",
      idempotencyKey: `contract-wallet-${crypto.randomUUID()}`
    }
  });

  expect(response.statusCode).toBe(201);
  return response.json();
}

async function prepareContractWrite(
  nextApp: Awaited<ReturnType<typeof buildApp>>,
  walletId: string,
  idempotencyKey: string,
  override: Partial<{ methodName: string; params: Record<string, unknown> }> = {}
) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/contracts/write/prepare",
    headers: aliceHeaders,
    payload: {
      fromWalletId: walletId,
      chainId: "AELF",
      contractAddress,
      methodName: override.methodName ?? "Transfer",
      params: override.params ?? { amount: "10", to: "ELF_RECEIVER_AELF" },
      idempotencyKey
    }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function prepareTransfer(nextApp: Awaited<ReturnType<typeof buildApp>>, walletId: string, idempotencyKey: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/transfers/prepare",
    headers: aliceHeaders,
    payload: {
      fromWalletId: walletId,
      to: "ELF_RECEIVER_AELF",
      symbol: "ELF",
      amount: "1",
      chainId: "AELF",
      idempotencyKey
    }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function sendTransfer(nextApp: Awaited<ReturnType<typeof buildApp>>, prepareId: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/transfers/send",
    headers: aliceHeaders,
    payload: { prepareId }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function sendContractWrite(nextApp: Awaited<ReturnType<typeof buildApp>>, prepareId: string) {
  const response = await nextApp.inject({
    method: "POST",
    url: "/contracts/write/send",
    headers: aliceHeaders,
    payload: { prepareId }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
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
}

function createTestDispatchWorker(options: { failPrepare?: boolean } = {}): TestDispatchWorker {
  const calls: WorkerMethod[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    request: vi.fn(async <M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> => {
      calls.push(request.method);
      if (request.method === "prepareDispatch") {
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
          txId: payload.operation === "TRANSFER" ? transferTxId : txId,
          signedDigest: "b".repeat(64),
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
  return { rpc, calls };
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
