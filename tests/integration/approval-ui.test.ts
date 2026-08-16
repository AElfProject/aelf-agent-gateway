import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContractWriteProvider } from "../../src/adapters/contract-write-adapter.js";
import type { PortkeyCaProvider } from "../../src/adapters/portkey-ca-adapter.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, createSqliteRepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { canonicalizePublicJson, createProviderSnapshot } from "../../src/domain/domain-intent.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import { ApprovalService } from "../../src/services/approval-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import type { AelfContractWriteSender } from "../../src/services/contract-write-service.js";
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
  "x-nyxid-agent-id": "agent_approval_ui"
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
const htmlHeaders = { ...aliceHeaders, accept: "text/html" };
const baseAddress = "APPROVALUIBASE123456";
const caBaseAddress = "APPROVALUICA12345";
const caHash = "a".repeat(64);
const caAddress = `ELF_${caBaseAddress}_AELF`;
const destination = "ELF_DESTINATION123456_AELF";
const contractAddress = "ELF_CONTRACT_ALLOWED_AELF";
const transferTxId = "d".repeat(64);
const contractTxId = "c".repeat(64);
const caRecoverTxId = "e".repeat(64);

describe("HTTP integration boundary: local approval browser UI", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let signer: AelfTransferSigner;
  let portkeyCaProvider: PortkeyCaProvider;
  let contractWriteProvider: ContractWriteProvider;
  let contractWriteSender: AelfContractWriteSender;
  let providerWorkerClient: ProviderWorkerRpc;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-approval-ui-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    signer = {
      signAndBroadcastTransfer: vi.fn(async () => ({
        txId: transferTxId,
        status: "SENT" as const
      }))
    };
    portkeyCaProvider = createCaProvider();
    contractWriteProvider = {
      prepareContractWrite: vi.fn(async (input) => ({
        ...input,
        policy: "ALLOWLISTED" as const
      }))
    };
    contractWriteSender = {
      signAndBroadcastContractWrite: vi.fn(async () => ({
        txId: contractTxId,
        status: "SENT" as const
      }))
    };
    providerWorkerClient = createDispatchWorker();
    app = await openApp();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("renders a transfer approval page and preserves JSON approval compatibility", async () => {
    const wallet = await createWallet();
    const prepared = await prepareTransfer(wallet.walletId, "approval-ui-transfer");

    const jsonApproval = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders
    });
    const page = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: htmlHeaders
    });

    expect(jsonApproval.statusCode).toBe(200);
    expect(jsonApproval.headers["content-type"]).toContain("application/json");
    expect(jsonApproval.json()).toMatchObject({
      approvalId: prepared.body.approvalId,
      prepareId: prepared.body.prepareId,
      status: "PENDING",
      summary: {
        from: `ELF_${baseAddress}_AELF`,
        to: destination,
        amount: "1.25",
        rawAmount: "125000000",
        preview: {
          operation: "TRANSFER",
          chainId: "AELF",
          payloadHash: prepared.body.preview.payloadHash,
          riskLevel: "LOW"
        }
      }
    });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.body).toContain("Transfer Approval");
    expect(page.body).toContain("Preview Evidence");
    expect(page.body).toContain("TRANSFER");
    expect(page.body).toContain(prepared.body.preview.payloadHash);
    expect(page.body).toContain(prepared.body.prepareId);
    expect(page.body).toContain(prepared.body.approvalId);
    expect(page.body).toContain(destination);
    expect(page.body).toContain("1.25");
    expect(page.body).toContain("125000000");
    expect(page.body).toContain("nyxid:approval ui");
    expect(page.body).toContain("0.01");
    expect(page.body).toContain('method="post"');
    expect(page.body).toContain("decision=approve");
    expect(page.body).toContain("decision=deny");
    expect(page.body).not.toMatch(/\s(?:src|href)=["']https?:\/\//iu);
    expect(page.body).not.toContain("<script");
    expect(page.body).not.toMatch(/privateKey|mnemonic|walletPassword|rawSignedTransaction|storageRef|Bearer/iu);
  });

  it("approves and denies through POST-only browser form endpoints without signing", async () => {
    const wallet = await createWallet();
    const prepared = await prepareTransfer(wallet.walletId, "approval-ui-approve");
    const denied = await prepareTransfer(wallet.walletId, "approval-ui-deny");

    const approvedPage = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}/decision?decision=approve`,
      headers: htmlHeaders
    });
    const deniedPage = await app.inject({
      method: "POST",
      url: `/approvals/${denied.body.approvalId}/decision?decision=deny`,
      headers: htmlHeaders
    });
    const repeatApprove = await app.inject({
      method: "POST",
      url: `/approvals/${denied.body.approvalId}/decision?decision=approve`,
      headers: htmlHeaders
    });

    expect(approvedPage.statusCode).toBe(200);
    expect(approvedPage.headers["content-type"]).toContain("text/html");
    expect(approvedPage.body).toContain("APPROVED");
    expect(approvedPage.body).not.toContain('method="post"');
    expect(deniedPage.statusCode).toBe(200);
    expect(deniedPage.body).toContain("DENIED");
    expect(repeatApprove.statusCode).toBe(409);
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });

  it("blocks JSON and HTML local decisions for a persisted Nyx approval", async () => {
    const wallet = await createWallet();
    const prepared = await prepareTransfer(wallet.walletId, "approval-ui-nyx-managed");
    await db.run(
      "UPDATE approval_events SET provider = 'NYXID', channel = 'NYXID' WHERE id = ?",
      [prepared.body.approvalId]
    );

    const jsonDecision = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    const htmlDecision = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}/decision?decision=deny`,
      headers: htmlHeaders
    });
    const state = await db.get<{ approvalStatus: string; intentStatus: string }>(
      `SELECT a.status AS approvalStatus, i.status AS intentStatus
         FROM approval_events a
         JOIN tx_intents i ON i.id = a.tx_intent_id
        WHERE a.id = ?`,
      [prepared.body.approvalId]
    );

    for (const response of [jsonDecision, htmlDecision]) {
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({
        ok: false,
        traceId: expect.any(String),
        error: { code: "APPROVAL_EXTERNALLY_MANAGED", retriable: false }
      });
      expect(response.body).not.toMatch(/nyx_alice|nyxRequestId|accessToken|refreshToken|Bearer/iu);
    }
    expect(state).toEqual({ approvalStatus: "PENDING", intentStatus: "PENDING_APPROVAL" });
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });

  it("returns sanitized Nyx delivery progress and DAO projector evidence", async () => {
    const wallet = await createWallet();
    const repositories = createSqliteRepositoryBundle(db);
    const expiresAt = "2030-01-01T00:05:00.000Z";
    const digest = "a".repeat(64);
    const provider: ApprovalProvider = {
      kind: "NYXID",
      async prepareDelivery(context) {
        return createApprovalDeliveryProjection(context);
      },
      async refreshDecision() {
        return { status: "PENDING", channel: "unknown" };
      },
      async readReadiness() {
        return { kind: "NYXID", status: "ready", reasons: [] };
      }
    };
    const prepared = await new DomainIntentService(repositories.unitOfWork, {
      selectApprovalProvider: () => provider,
      now: () => new Date("2030-01-01T00:00:00.000Z")
    }).prepare({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      walletId: wallet.walletId,
      chainId: "tDVV",
      fromAddress: `ELF_${baseAddress}_tDVV`,
      toAddress: "ELF_DAO_VOTE_tDVV",
      kind: "DAO_VOTE",
      idempotencyKey: "approval-ui-dao-nyx",
      workflowStage: "TARGET",
      payload: {
        daoId: digest,
        proposalId: digest,
        votingItemId: digest,
        option: "APPROVE",
        voteAmount: "5",
        votingToken: "ELF",
        voteContract: "ELF_DAO_VOTE_tDVV",
        expiry: expiresAt
      },
      summary: { action: "CAST_DAO_VOTE", expiry: expiresAt },
      approvalEvidence: {
        daoId: `dao:${digest}`,
        proposalId: `proposal:${digest}`,
        votingItemId: `voting-item:${digest}`,
        choice: "APPROVE",
        amount: "5",
        token: "ELF",
        voteContract: "ELF_DAO_VOTE_tDVV",
        expiry: expiresAt
      },
      providerSnapshot: createProviderSnapshot({
        provider: "tomorrowdao",
        packageVersion: "0.2.0",
        chainId: "tDVV",
        contracts: { vote: "ELF_DAO_VOTE_tDVV" },
        observedAt: "2030-01-01T00:00:00.000Z",
        expiresAt,
        simulation: { canVote: true }
      }),
      riskLevel: "HIGH",
      expiresAt,
      createdAt: "2030-01-01T00:00:00.000Z"
    });
    const queued = await repositories.externalApprovalDeliveryRepository.getByApproval(
      aliceHeaders["x-nyxid-user-id"],
      prepared.approval.id
    );
    expect(queued).toBeDefined();
    const claimed = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      deliveryId: queued?.id ?? "",
      leaseOwner: "approval-ui-delivery",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: "2030-01-01T00:00:01.000Z"
    });
    expect(claimed.outcome).toBe("CLAIMED");
    if (claimed.outcome !== "CLAIMED") throw new Error("Expected claimed delivery");
    await repositories.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      deliveryId: claimed.delivery.id,
      leaseOwner: "approval-ui-delivery",
      leaseVersion: claimed.delivery.leaseVersion,
      nyxRequestId: "request-not-public",
      externalExpiresAt: "2030-01-01T00:04:00.000Z",
      checkedAt: "2030-01-01T00:00:02.000Z"
    });

    const result = await new ApprovalService(
      repositories.txIntentRepository,
      repositories.approvalEventRepository,
      {
        unitOfWork: repositories.unitOfWork,
        externalApprovalDeliveryRepository: repositories.externalApprovalDeliveryRepository,
        externalApprovalUrl: "https://nyx.example.test/approvals",
        now: () => new Date("2030-01-01T00:00:03.000Z")
      }
    ).getAelfApproval(testIdentity(), prepared.approval.id);

    expect(result).toMatchObject({
      provider: "NYXID",
      deliveryStatus: "DELIVERED",
      externalExpiresAt: "2030-01-01T00:04:00.000Z",
      approvalUrl: "https://nyx.example.test/approvals",
      summary: {
        version: 1,
        operation: "DAO_VOTE",
        summary: "DAO vote",
        details: { choice: "APPROVE", amount: "5", token: "ELF" }
      }
    });
    expect(JSON.stringify(result)).not.toMatch(
      /request-not-public|nyx_alice|accessToken|refreshToken|deviceToken|providerPayload|rawSigned/iu
    );
    expect(result.summary).not.toHaveProperty("from");
    expect(result.summary).not.toHaveProperty("to");
  });

  it("returns valid GET and durable decision responses for a persisted LOCAL DAO create approval", async () => {
    const wallet = await createWallet();
    const prepared = await prepareLocalDaoCreate(wallet.walletId);

    const pending = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.approval.id}`,
      headers: aliceHeaders
    });
    const approved = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.approval.id}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    const persisted = await createSqliteRepositoryBundle(db).approvalEventRepository.getById(
      prepared.approval.id
    );

    expect(pending.statusCode, pending.body).toBe(200);
    expect(pending.json()).toMatchObject({
      status: "PENDING",
      provider: "LOCAL",
      summary: {
        version: 1,
        operation: "DAO_CREATE",
        chainId: "tDVV",
        summary: "DAO creation",
        details: {
          workflowStage: "TARGET",
          creator: `ELF_${baseAddress}_tDVV`,
          governanceToken: "NYXGOV"
        }
      }
    });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.json()).toMatchObject({
      status: "APPROVED",
      summary: { version: 1, operation: "DAO_CREATE" }
    });
    expect(persisted?.status).toBe("APPROVED");
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
    expect(contractWriteSender.signAndBroadcastContractWrite).not.toHaveBeenCalled();
    expect(portkeyCaProvider.recoverWallet).not.toHaveBeenCalled();
    expect(portkeyCaProvider.mutateGuardian).not.toHaveBeenCalled();
    expect(providerWorkerClient.request).not.toHaveBeenCalled();
  });

  it("omits approval URLs containing credentials, query secrets, or fragments", async () => {
    const wallet = await createWallet();
    const localPrepared = await prepareTransfer(wallet.walletId, "approval-ui-unsafe-local-url");
    const repositories = createSqliteRepositoryBundle(db);
    const localResult = await new ApprovalService(
      repositories.txIntentRepository,
      repositories.approvalEventRepository,
      {
        unitOfWork: repositories.unitOfWork,
        approvalBaseUrl: "https://alice:local-secret@gateway.test/base?access_token=local-token#local-fragment"
      }
    ).getAelfApproval(testIdentity(), localPrepared.body.approvalId);

    const createdAt = "2030-01-01T00:00:00.000Z";
    const expiresAt = "2030-01-01T00:05:00.000Z";
    const provider = testApprovalProvider("NYXID");
    const nyxPrepared = await new DomainIntentService(repositories.unitOfWork, {
      selectApprovalProvider: () => provider,
      now: () => new Date("2030-01-01T00:00:00.000Z")
    }).persistPreparedIntent({
      intent: {
        id: "prep_approval_ui_unsafe_nyx_url",
        ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
        walletId: wallet.walletId,
        operation: "TRANSFER",
        chainId: "AELF",
        fromAddress: `ELF_${baseAddress}_AELF`,
        toAddress: destination,
        symbol: "ELF",
        humanAmount: "1",
        rawAmount: "100000000",
        memo: null,
        payloadHash: "b".repeat(64),
        idempotencyKey: "approval-ui-unsafe-nyx-url",
        status: "PENDING_APPROVAL",
        riskLevel: "LOW",
        estimatedFeeJson: JSON.stringify({ symbol: "ELF", amount: "0.01" }),
        expiresAt,
        createdAt,
        updatedAt: createdAt
      },
      approval: {
        id: "appr_approval_ui_unsafe_nyx_url",
        txIntentId: "prep_approval_ui_unsafe_nyx_url",
        approverNyxUserId: aliceHeaders["x-nyxid-user-id"],
        status: "PENDING",
        expiresAt,
        createdAt
      },
      projectionEvidence: {
        from: `ELF_${baseAddress}_AELF`,
        to: destination,
        symbol: "ELF",
        humanAmount: "1",
        estimatedFee: "0.01 ELF"
      }
    });
    const nyxResult = await new ApprovalService(
      repositories.txIntentRepository,
      repositories.approvalEventRepository,
      {
        unitOfWork: repositories.unitOfWork,
        externalApprovalDeliveryRepository: repositories.externalApprovalDeliveryRepository,
        externalApprovalUrl: "https://bob:nyx-secret@nyx.example.test/history?token=nyx-token#nyx-fragment"
      }
    ).getAelfApproval(testIdentity(), nyxPrepared.approval.id);
    const serialized = JSON.stringify({ localResult, nyxResult });
    const persistedDelivery = await repositories.externalApprovalDeliveryRepository.getByApproval(
      aliceHeaders["x-nyxid-user-id"],
      nyxPrepared.approval.id
    );

    expect(localResult).not.toHaveProperty("approvalUrl");
    expect(localResult.summary).not.toHaveProperty("approvalUrl");
    expect(nyxResult).not.toHaveProperty("approvalUrl");
    expect(serialized).not.toMatch(/local-secret|local-token|local-fragment|nyx-secret|nyx-token|nyx-fragment/iu);
    expect(JSON.stringify(persistedDelivery)).not.toMatch(/nyx-secret|nyx-token|nyx-fragment/iu);
  });

  it("renders contract write approval evidence without raw params or transfer labels", async () => {
    const wallet = await createWallet();
    const prepared = await prepareContractWrite(wallet.walletId, "approval-ui-contract");

    const page = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: htmlHeaders
    });

    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Contract Write Approval");
    expect(page.body).toContain("Preview Evidence");
    expect(page.body).toContain(contractAddress);
    expect(page.body).toContain("Transfer");
    expect(page.body).toContain(prepared.body.paramsHash);
    expect(page.body).toContain(prepared.body.payloadHash);
    expect(page.body).not.toContain("ELF_RECEIVER_AELF");
    expect(page.body).not.toContain("Raw amount");
    expect(page.body).not.toContain("Symbol");
    expect(page.body).not.toMatch(/privateKey|mnemonic|walletPassword|rawSignedTransaction|storageRef|Bearer/iu);
    expect(contractWriteSender.signAndBroadcastContractWrite).not.toHaveBeenCalled();
  });

  it("escapes approval fields and enforces owner auth on HTML pages", async () => {
    const wallet = await createWallet();
    const prepared = await prepareTransfer(wallet.walletId, "approval-ui-escape", {
      memo: `<script>review this</script>`
    });

    const wrongOwner = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: { ...bobHeaders, accept: "text/html" }
    });
    const page = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: htmlHeaders
    });

    expect(wrongOwner.statusCode).toBe(404);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("&lt;script&gt;");
    expect(page.body).not.toContain("<script>");
  });

  it("renders CA operation approvals and records public audit metadata", async () => {
    const wallet = await createCaWallet();
    const recover = await prepareCaRecover(wallet.walletId);
    const guardian = await prepareCaGuardian(wallet.walletId);

    const recoverPage = await app.inject({
      method: "GET",
      url: `/approvals/${recover.body.approvalId}`,
      headers: htmlHeaders
    });
    const guardianPage = await app.inject({
      method: "GET",
      url: `/approvals/${guardian.body.approvalId}`,
      headers: htmlHeaders
    });

    expect(recoverPage.statusCode).toBe(200);
    expect(recoverPage.body).toContain("CA Recover Approval");
    expect(recoverPage.body).toContain("Preview Evidence");
    expect(recoverPage.body).toContain("CA_RECOVER");
    expect(recoverPage.body).toContain(wallet.walletId);
    expect(recoverPage.body).toContain(caHash);
    expect(recoverPage.body).toContain(caAddress);
    expect(recoverPage.body).toContain("&lt;manager-public&gt;");
    expect(recoverPage.body).toContain(recover.body.payloadHash);
    expect(recoverPage.body).not.toContain("<script");
    expect(recoverPage.body).not.toMatch(/providerToken|managerKey|privateKey|rawSignedTransaction|storageRef|Bearer/iu);
    expect(guardianPage.statusCode).toBe(200);
    expect(guardianPage.body).toContain("CA Guardian Mutation Approval");
    expect(guardianPage.body).toContain("Preview Evidence");
    expect(guardianPage.body).toContain("CA_GUARDIAN_MUTATION");
    expect(guardianPage.body).toContain("add");
    expect(guardianPage.body).toContain("guardian-public@example.com");
    expect(guardianPage.body).toContain("Alice &lt;guardian&gt;");
    expect(guardianPage.body).toContain(guardian.body.payloadHash);
    expect(guardianPage.body).not.toMatch(/providerToken|managerKey|privateKey|rawSignedTransaction|storageRef|Bearer/iu);

    await approve(recover.body.approvalId);
    const sent = await app.inject({
      method: "POST",
      url: "/ca/recover/send",
      headers: aliceHeaders,
      payload: { prepareId: recover.body.prepareId }
    });
    await app.auditPersistence.flush();
    const dashboard = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard?limit=20",
      headers: adminHeaders
    });

    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toEqual({
      prepareId: recover.body.prepareId,
      operation: "CA_RECOVER",
      txId: caRecoverTxId,
      status: "SENT",
      chainId: "AELF"
    });
    expect(dashboard.statusCode).toBe(200);
    expect(dashboard.body).toContain("prepareAelfCaRecover");
    expect(dashboard.body).toContain("sendAelfCaRecover");
    expect(dashboard.body).toContain(wallet.walletId);
    expect(dashboard.body).toContain(recover.body.approvalId);
    expect(dashboard.body).toContain(caRecoverTxId);
    expect(dashboard.body).toContain("CRITICAL");
    expect(dashboard.body).not.toContain(caHash);
    expect(dashboard.body).not.toContain("rawSignedTransaction");
    expect(portkeyCaProvider.recoverWallet).not.toHaveBeenCalled();
  });

  async function openApp() {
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
          }
        ])
      }),
      database: db,
      portkeyEoaProvider: createProvider(),
      portkeyCaProvider,
      transferSigner: signer,
      transferFeeEstimator: {
        async estimateTransferFee() {
          return {
            symbol: "ELF",
            amount: "0.01",
            rawAmount: "1000000",
            decimals: 8
          };
        }
      },
      contractWriteProvider,
      contractWriteSender,
      providerWorkerClient,
      resolveCaSession: async (input) => {
        const session = await db.get<{ id: string; providerSessionRef: string }>(
          `SELECT id, provider_session_ref AS providerSessionRef
             FROM ca_auth_sessions
            WHERE owner_nyx_user_id = ? AND target_id = ? AND status IN ('READY', 'CONSUMED')
            ORDER BY created_at ASC LIMIT 1`,
          [input.ownerNyxUserId, input.prepareId]
        );
        return session === undefined
          ? undefined
          : { sessionId: session.id, workerSessionRef: session.providerSessionRef };
      },
      approvalBaseUrl: "http://127.0.0.1:8787"
    });
    await nextApp.ready();
    return nextApp;
  }

  function createCaProvider(): PortkeyCaProvider {
    return {
      createWallet: vi.fn(async () => ({
        providerWalletId: "provider-ca-approval-ui-wallet",
        baseAddress: caBaseAddress,
        aelfAddress: `ELF_${caBaseAddress}_AELF`,
        tdvvAddress: `ELF_${caBaseAddress}_tDVV`,
        caHash,
        caAddress,
        storageRef: `portkey-ca://wallets/${caBaseAddress}`
      })),
      recoverWallet: vi.fn(async () => ({
        txId: caRecoverTxId,
        status: "SENT" as const
      })),
      mutateGuardian: vi.fn(async () => ({
        txId: "f".repeat(64),
        status: "SENT" as const
      }))
    };
  }

  function createProvider(): PortkeyEoaProvider {
    return {
      async createWallet() {
        return {
          providerWalletId: "provider-approval-ui-wallet",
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

  async function createWallet() {
    const response = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Approval UI wallet",
        idempotencyKey: `approval-ui-wallet-${crypto.randomUUID()}`
      }
    });

    expect(response.statusCode).toBe(201);
    return response.json();
  }

  async function createCaWallet() {
    const walletId = `wlt_ca_${crypto.randomUUID()}`;
    await createWalletProfileRepository(db).create({
      id: walletId,
      ownerNyxUserId: "nyx_alice",
      walletType: "CA",
      label: "CA approval UI wallet",
      baseAddress: caBaseAddress,
      aelfAddress: `ELF_${caBaseAddress}_AELF`,
      tdvvAddress: `ELF_${caBaseAddress}_tDVV`,
      caHash,
      caAddress,
      storageRef: `portkey-ca://wallets/approval_ui_ca_${crypto.randomUUID()}`,
      active: false
    });
    return { walletId };
  }

  async function prepareTransfer(
    walletId: string,
    idempotencyKey: string,
    override: Partial<{ memo: string }> = {}
  ) {
    const response = await app.inject({
      method: "POST",
      url: "/transfers/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: walletId,
        to: destination,
        symbol: "ELF",
        amount: "1.25",
        chainId: "AELF",
        memo: override.memo ?? "approval ui",
        idempotencyKey
      }
    });

    expect(response.statusCode).toBe(200);
    return {
      body: response.json()
    };
  }

  async function prepareLocalDaoCreate(walletId: string) {
    const repositories = createSqliteRepositoryBundle(db);
    const createdAt = "2030-01-01T00:00:00.000Z";
    const expiresAt = "2030-01-01T00:10:00.000Z";
    const daoContract = "ELF_DAO_CREATE_tDVV";
    const descriptorHash = "b".repeat(64);
    const contractSetHash = "c".repeat(64);
    const contractInput = {
      metadata: { name: "Approval schema DAO", description: "LOCAL response contract" },
      governanceToken: "NYXGOV",
      governanceMechanism: 0,
      isTreasuryNeeded: false,
      isNetworkDao: false
    } as const;
    const typedRequestDigest = createHash("sha256")
      .update(canonicalizePublicJson(contractInput))
      .digest("hex");
    const packedInputDigest = typedRequestDigest;
    const approvalEvidence = {
      workflowStage: "TARGET",
      creator: `ELF_${baseAddress}_tDVV`,
      daoName: "Approval schema DAO",
      governanceToken: "NYXGOV",
      governanceMechanism: "REFERENDUM",
      voteMechanism: "TOKEN_BALLOT",
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000",
      daoContract,
      descriptorHash,
      contractSetHash,
      expiry: expiresAt
    } as const;

    return await new DomainIntentService(repositories.unitOfWork, {
      now: () => new Date(createdAt)
    }).prepare({
      ownerNyxUserId: aliceHeaders["x-nyxid-user-id"],
      walletId,
      chainId: "tDVV",
      fromAddress: `ELF_${baseAddress}_tDVV`,
      toAddress: daoContract,
      kind: "DAO_CREATE",
      idempotencyKey: "approval-ui-local-dao-create",
      workflowId: typedRequestDigest,
      workflowStage: "TARGET",
      payload: {
        contract: daoContract,
        method: "CreateDAO",
        contractInput,
        typedRequestDigest,
        packedInputDigest
      },
      summary: approvalEvidence,
      approvalEvidence,
      providerSnapshot: createProviderSnapshot({
        provider: "tomorrowdao",
        packageVersion: "test",
        chainId: "tDVV",
        contracts: { dao: daoContract },
        observedAt: createdAt,
        expiresAt,
        simulation: {
          chainId: "tDVV",
          contractAddress: daoContract,
          methodName: "CreateDAO",
          paramsDigest: typedRequestDigest,
          typedRequestDigest,
          packedInputDigest
        }
      }),
      riskLevel: "HIGH",
      expiresAt,
      createdAt
    });
  }

  async function prepareContractWrite(walletId: string, idempotencyKey: string) {
    const response = await app.inject({
      method: "POST",
      url: "/contracts/write/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        contractAddress,
        methodName: "Transfer",
        params: { amount: "10", to: "ELF_RECEIVER_AELF" },
        idempotencyKey
      }
    });

    expect(response.statusCode).toBe(200);
    return {
      body: response.json()
    };
  }

  async function prepareCaRecover(walletId: string) {
    const response = await app.inject({
      method: "POST",
      url: "/ca/recover/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        recoverTarget: {
          type: "manager",
          identifier: "<manager-public>"
        },
        reason: "approval ui recover",
        idempotencyKey: "approval-ui-ca-recover"
      }
    });

    expect(response.statusCode).toBe(200);
    return {
      body: response.json()
    };
  }

  async function prepareCaGuardian(walletId: string) {
    const response = await app.inject({
      method: "POST",
      url: "/ca/guardians/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        action: "add",
        guardian: {
          type: "email",
          identifier: "guardian-public@example.com",
          label: "Alice <guardian>"
        },
        reason: "approval ui guardian",
        idempotencyKey: "approval-ui-ca-guardian"
      }
    });

    expect(response.statusCode).toBe(200);
    return {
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
      operation: string;
    }>(
      `SELECT i.id,
              i.owner_nyx_user_id AS ownerNyxUserId,
              i.wallet_id AS walletId,
              i.chain_id AS chainId,
              i.payload_hash AS payloadHash,
              i.operation
         FROM tx_intents i
         JOIN approval_events a ON a.tx_intent_id = i.id
        WHERE a.id = ?`,
      [approvalId]
    );
    if (intent?.operation === "CA_RECOVER" || intent?.operation === "CA_GUARDIAN_MUTATION") {
      const now = new Date("2030-01-01T00:00:00.000Z").toISOString();
      await db.run(
        `INSERT INTO ca_auth_sessions (
           id, owner_nyx_user_id, purpose, target_id, wallet_id, chain_id, payload_hash,
           idempotency_key, provider_session_ref, status, required_proofs, accepted_proofs,
           masked_guardians_json, expires_at, consumed_at, error_code, created_at, updated_at
         ) VALUES (?, ?, 'INTENT_SEND', ?, ?, ?, ?, ?, ?, 'READY', 1, 1, '[]', ?, NULL, NULL, ?, ?)`,
        [
          `ca_auth_${intent.id}`,
          intent.ownerNyxUserId,
          intent.id,
          intent.walletId,
          intent.chainId,
          intent.payloadHash,
          `idem_${intent.id}`,
          `provider_${intent.id}`,
          "2030-01-01T00:10:00.000Z",
          now,
          now
        ]
      );
    }
  }

  function createDispatchWorker(): ProviderWorkerRpc {
    const records = new Map<string, PreparedDispatchResult>();
    return {
      request: vi.fn(async <M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> => {
        if (request.method === "prepareDispatch") {
          const payload = request.payload as { dispatchRef: string; prepareId: string; payloadHash: string };
          const prepared: PreparedDispatchResult = {
            dispatchRef: payload.dispatchRef,
            prepareId: payload.prepareId,
            payloadHash: payload.payloadHash,
            txId: caRecoverTxId,
            signedDigest: "b".repeat(64),
            state: "SIGNED"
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
          const prepared = records.get((request.payload as { prepareId: string }).prepareId);
          if (prepared === undefined) {
            return workerFailure(request, "DISPATCH_NOT_FOUND");
          }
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
  }
});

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
    error: { code, message: "Dispatch worker request failed", retriable: false }
  } as WorkerResponseFor<M>;
}
