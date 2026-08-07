import fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AwakenQuote, AwakenPair } from "../../src/adapters/awaken-adapter.js";
import type { AwakenProviderConfig } from "../../src/config/domain-providers.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import {
  closeDatabaseClient,
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerAwakenWriteRoutes } from "../../src/routes/awaken-write.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import {
  AwakenWriteService,
  type AwakenAllowanceReader,
  type AwakenDomainSender,
  type AwakenRouteReader
} from "../../src/services/awaken-write-service.js";

const ownerId = "nyx-awaken-owner";
const walletId = "wlt-awaken-eoa";
const walletBase = "A".repeat(48);
const ownerAddress = `ELF_${walletBase}_tDVV`;
const tokenContract = `ELF_${"T".repeat(48)}_tDVV`;
const swapHook = `ELF_${"S".repeat(48)}_tDVV`;
const pairAddress = `ELF_${"P".repeat(48)}_tDVV`;
const now = new Date("2030-01-01T00:00:00.000Z");

describe("Awaken prepare/send HTTP boundary", () => {
  let app: FastifyInstance;
  let database: SqliteDatabase;
  let repositories: RepositoryBundle;
  let allowanceAmount: string;
  let quoteCalls: number;
  let pairCalls: number;
  let dispatched: Array<{ ownerNyxUserId: string; prepareId: string; operation: string }>;
  let quoteOverride: AwakenQuote | undefined;
  let currentTime: Date;
  let pairTimeAdvanceMs: number;
  let approvalProvider: ApprovalProvider;
  let sender: AwakenDomainSender;

  beforeEach(async () => {
    database = await bootstrapDatabase({ filename: ":memory:" });
    repositories = createSqliteRepositoryBundle(database);
    await repositories.walletRepository.create({
      id: walletId,
      ownerNyxUserId: ownerId,
      walletType: "EOA",
      baseAddress: walletBase,
      aelfAddress: `ELF_${walletBase}_AELF`,
      tdvvAddress: ownerAddress,
      storageRef: "portkey-eoa://wallets/awaken-eoa",
      active: true,
      createdAt: now
    });

    allowanceAmount = "0";
    quoteCalls = 0;
    pairCalls = 0;
    dispatched = [];
    quoteOverride = undefined;
    currentTime = new Date(now);
    pairTimeAdvanceMs = 0;
    approvalProvider = testApprovalProvider("LOCAL");
    const routeReader: AwakenRouteReader = {
      getQuote: vi.fn(async (input) => {
        quoteCalls += 1;
        return quoteOverride ?? quote(input.amountIn);
      }),
      getPair: vi.fn(async () => {
        pairCalls += 1;
        currentTime = new Date(currentTime.getTime() + pairTimeAdvanceMs);
        return pair();
      })
    };
    const allowanceReader: AwakenAllowanceReader = {
      getAllowance: vi.fn(async (input) => ({ ...input, amount: allowanceAmount }))
    };
    sender = {
      dispatch: vi.fn(async (senderOwner, prepareId, operation) => {
        dispatched.push({ ownerNyxUserId: senderOwner, prepareId, operation });
        return { prepareId, txId: "a".repeat(64), status: "SENT" as const, chainId: "tDVV" as const };
      })
    };

    const service = new AwakenWriteService({
      config: awakenConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork, {
        now: () => currentTime,
        selectApprovalProvider: () => approvalProvider
      }),
      routeReader,
      allowanceReader,
      sender
    }, {
      now: () => currentTime,
      approvalBaseUrl: "http://gateway.test"
    });

    app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      const requestedOwner = request.headers["x-test-owner"];
      request.identity = {
        userId: typeof requestedOwner === "string" ? requestedOwner : ownerId,
        scopes: ["aelf:gateway"],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    await registerAwakenWriteRoutes(app, service);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(database);
  });

  it("binds Nyx approval delivery to the exact Awaken prepare", async () => {
    approvalProvider = testApprovalProvider("NYXID");
    const response = await prepare("awaken-nyx-binding");

    expect(response.statusCode).toBe(200);
    const body = response.json();
    await expect(repositories.approvalEventRepository.getById(body.approvalId)).resolves.toMatchObject({
      provider: "NYXID",
      channel: "NYXID",
      txIntentId: body.prepareId
    });
    const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(ownerId, body.approvalId);
    expect(delivery).toMatchObject({
      operation: "AWAKEN_SWAP_APPROVE",
      subjectId: body.prepareId,
      toolCallId: body.prepareId,
      payloadHash: body.preview.payloadHash,
      status: "QUEUED"
    });
    if (delivery === undefined) throw new Error("Awaken Nyx delivery was not persisted");
    const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: ownerId,
      deliveryId: delivery.id,
      leaseOwner: "awaken-delivery-worker",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: currentTime.toISOString()
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("Awaken Nyx delivery claim did not win");
    await repositories.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: ownerId,
      deliveryId: delivery.id,
      leaseOwner: "awaken-delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-awaken-send",
      externalExpiresAt: body.expiresAt,
      checkedAt: currentTime.toISOString()
    });
    const events: string[] = [];
    const session = {
      getApprovalStatus: vi.fn(async () => {
        events.push("refresh");
        return {
          status: "approved" as const,
          expiresAt: body.expiresAt,
          decidedAt: new Date(Date.parse(body.expiresAt) - 1_000).toISOString(),
          decisionChannel: "web" as const
        };
      })
    } as unknown as NyxApprovalSession;
    const decisionRefresher = new ApprovalDeliveryService({
      repository: repositories.externalApprovalDeliveryRepository,
      unitOfWork: repositories.unitOfWork,
      session,
      leaseOwner: "awaken-send-refresh",
      now: () => currentTime.getTime(),
      jitter: () => 0,
      config: { baseRetryDelayMs: 1_000, maxRetryDelayMs: 8_000, recoveryPages: 2, recoveryPageSize: 10 }
    });
    const worker = createNyxDispatchWorker("a".repeat(64));
    const dispatcher = new DispatchService({
      unitOfWork: repositories.unitOfWork,
      txIntentRepository: repositories.txIntentRepository,
      approvalEventRepository: repositories.approvalEventRepository,
      externalApprovalDeliveryRepository: repositories.externalApprovalDeliveryRepository,
      approvalDecisionRefresher: decisionRefresher,
      walletRepository: repositories.walletRepository,
      txDispatchRepository: repositories.txDispatchRepository,
      worker: worker.rpc
    }, {
      now: () => currentTime,
      onFailpoint: (point) => { if (point === "after-claim") events.push("claim"); }
    });
    sender.dispatch = dispatcher.dispatch.bind(dispatcher);

    const concurrent = await Promise.all([
      app.inject({ method: "POST", url: "/defi/awaken/swaps/send", payload: { prepareId: body.prepareId } }),
      app.inject({ method: "POST", url: "/defi/awaken/swaps/send", payload: { prepareId: body.prepareId } })
    ]);
    const replay = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: body.prepareId }
    });

    expect(concurrent.some((result) => result.json().status === "SENT")).toBe(true);
    expect(concurrent.every((result) => ["SENT", "SEND_IN_PROGRESS"].includes(result.json().status))).toBe(true);
    expect(replay.json()).toMatchObject({ status: "SENT", txId: "a".repeat(64) });
    expect(events).toEqual(["refresh", "claim"]);
    expect(session.getApprovalStatus).toHaveBeenCalledTimes(1);
    expect(worker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(worker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    decisionRefresher.dispose();
  });

  it("creates one exact allowance prerequisite and reuses it idempotently", async () => {
    const first = await prepare("awaken-prerequisite-1");
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      status: "PENDING_APPROVAL",
      operation: "AWAKEN_SWAP_APPROVE",
      stage: "PREREQUISITE",
      walletId,
      chainId: "tDVV",
      approvalRequired: true,
      preview: {
        operation: "AWAKEN_SWAP_APPROVE",
        stage: "PREREQUISITE",
        summary: {
          symbolIn: "ELF",
          symbolOut: "USDT",
          amountIn: "1.25",
          allowanceBefore: "0",
          requiredAllowance: "1.25",
          minAmountOut: "2.475",
          inputDecimals: 8,
          outputDecimals: 6,
          rawAmountIn: "125000000",
          rawQuotedAmountOut: "2500000",
          rawMinAmountOut: "2475000",
          deadline: "2030-01-01T00:01:00.000Z",
          protobufDeadline: { seconds: 1893456060, nanos: 0 },
          tokenContract,
          swapContract: swapHook,
          contractMethod: "Approve",
          contractInput: {
            symbol: "ELF",
            spender: swapHook,
            amount: "125000000"
          },
          route: [{ pairAddress, symbolIn: "ELF", symbolOut: "USDT", feeRateBps: 30 }]
        }
      }
    });
    expect(first.json().workflowId).toMatch(/^awf_/u);

    const repeated = await prepare("awaken-prerequisite-1");
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().prepareId).toBe(first.json().prepareId);
    expect(quoteCalls).toBe(1);
    expect(pairCalls).toBe(1);

    const persisted = await repositories.txIntentRepository.findByIdempotencyKey(ownerId, "awaken-prerequisite-1");
    expect(persisted).toMatchObject({
      id: first.json().prepareId,
      operation: "AWAKEN_SWAP_APPROVE",
      workflowStage: "PREREQUISITE"
    });
    expect(JSON.parse(persisted?.domainPayloadJson ?? "{}")).toMatchObject({
      symbol: "ELF",
      amount: "1.25",
      inputDecimals: 8,
      rawAmount: "125000000",
      spender: swapHook,
      tokenContract,
      contractMethod: "Approve",
      contractInput: { symbol: "ELF", spender: swapHook, amount: "125000000" }
    });
    const intents = await database.all<Array<{ operation: string }>>(
      "SELECT operation FROM tx_intents WHERE owner_nyx_user_id = ?",
      [ownerId]
    );
    expect(intents).toEqual([{ operation: "AWAKEN_SWAP_APPROVE" }]);
    expect(JSON.stringify(first.json())).not.toMatch(/privateKey|mnemonic|rawSigned|providerPayload/iu);

    const mismatch = await prepare("awaken-prerequisite-1", undefined, { amountIn: "1.5" });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } });
    expect(quoteCalls).toBe(1);
  });

  it("isolates wallet ownership and dispatches only the prepared prerequisite kind", async () => {
    const wrongOwner = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/prepare",
      headers: { "x-test-owner": "nyx-other-owner" },
      payload: preparePayload("awaken-wrong-owner")
    });
    expect(wrongOwner.statusCode).toBe(404);
    expect(wrongOwner.json()).toMatchObject({ error: { code: "WALLET_NOT_FOUND" } });

    const prerequisite = await prepare("awaken-prerequisite-send");
    const pendingSend = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: prerequisite.json().prepareId }
    });
    expect(pendingSend.statusCode).toBe(200);
    expect(dispatched).toEqual([{
      ownerNyxUserId: ownerId,
      prepareId: prerequisite.json().prepareId,
      operation: "AWAKEN_SWAP_APPROVE"
    }]);

    dispatched = [];
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: prerequisite.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    const sent = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: prerequisite.json().prepareId }
    });
    expect(sent.statusCode).toBe(200);
    expect(dispatched).toEqual([{
      ownerNyxUserId: ownerId,
      prepareId: prerequisite.json().prepareId,
      operation: "AWAKEN_SWAP_APPROVE"
    }]);
  });

  it("deduplicates concurrent prepares and lets provider latency consume quote TTL", async () => {
    const concurrent = await Promise.all(
      Array.from({ length: 8 }, async () => await prepare("awaken-concurrent-prepare"))
    );
    expect(new Set(concurrent.map((response) => response.json().prepareId)).size).toBe(1);
    const rows = await database.all<Array<{ id: string }>>(
      "SELECT id FROM tx_intents WHERE idempotency_key = ?",
      ["awaken-concurrent-prepare"]
    );
    expect(rows).toHaveLength(1);

    pairTimeAdvanceMs = 60_001;
    const stale = await prepare("awaken-stale-before-persist");
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "AWAKEN_QUOTE_EXPIRED" } });
    expect(await repositories.txIntentRepository.findByIdempotencyKey(ownerId, "awaken-stale-before-persist")).toBeUndefined();
  });

  it("requires confirmed prerequisite state, then prepares and sends the immutable target without re-quoting", async () => {
    const prerequisite = await prepare("awaken-prerequisite-2");
    const prerequisiteBody = prerequisite.json();

    allowanceAmount = "1.25";
    const premature = await prepare("awaken-target-premature", prerequisiteBody.prepareId);
    expect(premature.statusCode).toBe(409);
    expect(premature.json()).toMatchObject({ error: { code: "AWAKEN_PREREQUISITE_NOT_CONFIRMED" } });

    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: prerequisiteBody.approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    await repositories.txIntentRepository.updateStatus(ownerId, prerequisiteBody.prepareId, {
      status: "CONFIRMED",
      txId: "b".repeat(64),
      updatedAt: now
    });

    const target = await prepare("awaken-target-1", prerequisiteBody.prepareId);
    expect(target.statusCode).toBe(200);
    expect(target.json()).toMatchObject({
      operation: "AWAKEN_SWAP",
      stage: "TARGET",
      workflowId: prerequisiteBody.workflowId,
      preview: {
        operation: "AWAKEN_SWAP",
        summary: {
          amountIn: "1.25",
          quotedAmountOut: "2.5",
          minAmountOut: "2.475",
          allowanceBefore: "1.25",
          inputDecimals: 8,
          outputDecimals: 6,
          rawAmountIn: "125000000",
          rawMinAmountOut: "2475000",
          recipient: ownerAddress,
          path: ["ELF", "USDT"],
          feeRates: [30],
          protobufDeadline: { seconds: 1893456060, nanos: 0 },
          channel: "",
          labsFeeRate: 15,
          tokenContract,
          swapContract: swapHook,
          contractMethod: "SwapExactTokensForTokens"
        }
      }
    });

    const persistedTarget = await repositories.txIntentRepository.getByOwner(ownerId, target.json().prepareId);
    expect(JSON.parse(persistedTarget?.domainPayloadJson ?? "{}")).toMatchObject({
      symbolIn: "ELF",
      symbolOut: "USDT",
      amountIn: "1.25",
      rawAmountIn: "125000000",
      inputDecimals: 8,
      outputDecimals: 6,
      minAmountOut: "2.475",
      quotedAmountOut: "2.5",
      rawQuotedAmountOut: "2500000",
      rawMinAmountOut: "2475000",
      recipient: ownerAddress,
      tokenContract,
      swapContract: swapHook,
      contractMethod: "SwapExactTokensForTokens",
      contractInput: {
        swapTokens: [{
          amountIn: "125000000",
          amountOutMin: "2475000",
          path: ["ELF", "USDT"],
          to: ownerAddress,
          deadline: { seconds: 1893456060, nanos: 0 },
          channel: "",
          feeRates: [30]
        }],
        labsFeeRate: 15
      }
    });

    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: target.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    const quoteCallsBeforeSend = quoteCalls;
    const sent = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: target.json().prepareId }
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toEqual({
      prepareId: target.json().prepareId,
      txId: "a".repeat(64),
      status: "SENT",
      chainId: "tDVV"
    });
    expect(quoteCalls).toBe(quoteCallsBeforeSend);
    expect(dispatched).toEqual([{
      ownerNyxUserId: ownerId,
      prepareId: target.json().prepareId,
      operation: "AWAKEN_SWAP"
    }]);

    const extra = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: target.json().prepareId, amountIn: "999" }
    });
    expect(extra.statusCode).toBe(400);
    expect(extra.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  });

  it("rejects policy caps, split routes, cross-domain sends and expired intents before dispatch", async () => {
    const overCap = await prepare("awaken-over-cap", undefined, { amountIn: "5.01" });
    expect(overCap.statusCode).toBe(403);
    expect(overCap.json()).toMatchObject({ error: { code: "AWAKEN_POLICY_DENIED" } });

    quoteOverride = splitQuote();
    const split = await prepare("awaken-split-route");
    expect(split.statusCode).toBe(502);
    expect(split.json()).toMatchObject({ error: { code: "AWAKEN_QUOTE_INVALID" } });
    quoteOverride = undefined;

    await repositories.unitOfWork.createIntentWithApproval({
      intent: {
        id: "prep_transfer_cross_route",
        ownerNyxUserId: ownerId,
        walletId,
        operation: "TRANSFER",
        chainId: "tDVV",
        fromAddress: ownerAddress,
        toAddress: `ELF_${"D".repeat(48)}_tDVV`,
        symbol: "ELF",
        humanAmount: "1",
        rawAmount: "100000000",
        memo: "",
        payloadHash: "c".repeat(64),
        idempotencyKey: "cross-route-transfer",
        status: "PENDING_APPROVAL",
        riskLevel: "LOW",
        expiresAt: "2030-01-01T00:10:00.000Z",
        createdAt: now
      },
      approval: {
        id: "appr_transfer_cross_route",
        txIntentId: "prep_transfer_cross_route",
        approverNyxUserId: ownerId,
        channel: "LOCAL",
        status: "PENDING",
        expiresAt: "2030-01-01T00:10:00.000Z",
        createdAt: now
      }
    });
    const crossRoute = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: "prep_transfer_cross_route" }
    });
    expect(crossRoute.statusCode).toBe(400);
    expect(crossRoute.json()).toMatchObject({ error: { code: "UNSUPPORTED_OPERATION" } });

    allowanceAmount = "5";
    const mismatchedExpiry = await prepare("awaken-mismatched-expiry");
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: mismatchedExpiry.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    await database.run("UPDATE tx_intents SET expires_at = ? WHERE id = ?", [
      "2030-01-01T00:05:00.000Z",
      mismatchedExpiry.json().prepareId
    ]);
    const mismatchedSend = await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: mismatchedExpiry.json().prepareId }
    });
    expect(mismatchedSend.statusCode).toBe(409);
    expect(mismatchedSend.json()).toMatchObject({ error: { code: "AWAKEN_SNAPSHOT_MISMATCH" } });

    const prepared = await prepare("awaken-expiring-target");
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: prepared.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });

    const expiredDispatch = vi.fn(async () => ({
      prepareId: prepared.json().prepareId,
      status: "SENT" as const,
      chainId: "tDVV" as const
    }));
    const expiringService = new AwakenWriteService({
      config: awakenConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork),
      routeReader: { getQuote: vi.fn(), getPair: vi.fn() },
      allowanceReader: { getAllowance: vi.fn() },
      sender: { dispatch: expiredDispatch }
    }, { now: () => new Date("2030-01-01T00:02:00.000Z") });
    const expiredApp = fastify({ logger: false });
    await registerTracePlugin(expiredApp);
    registerErrorHandler(expiredApp);
    expiredApp.decorateRequest("identity");
    expiredApp.addHook("onRequest", async (request) => {
      request.identity = {
        userId: ownerId,
        scopes: [],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    await registerAwakenWriteRoutes(expiredApp, expiringService);
    const expired = await expiredApp.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: prepared.json().prepareId }
    });
    expect(expired.statusCode).toBe(410);
    expect(expired.json()).toMatchObject({ error: { code: "AWAKEN_INTENT_EXPIRED" } });
    expect(dispatched).toHaveLength(0);
    expect(expiredDispatch).not.toHaveBeenCalled();

    await repositories.txIntentRepository.updateStatus(ownerId, prepared.json().prepareId, {
      status: "CONFIRMED",
      txId: "d".repeat(64),
      updatedAt: "2030-01-01T00:02:00.000Z"
    });
    const terminalRetry = await expiredApp.inject({
      method: "POST",
      url: "/defi/awaken/swaps/send",
      payload: { prepareId: prepared.json().prepareId }
    });
    expect(terminalRetry.statusCode).toBe(200);
    expect(terminalRetry.json()).toEqual({
      prepareId: prepared.json().prepareId,
      txId: "d".repeat(64),
      status: "CONFIRMED",
      chainId: "tDVV"
    });
    expect(expiredDispatch).not.toHaveBeenCalled();
    await expiredApp.close();
  });

  it("rejects persisted exact ABI tampering before the sender", async () => {
    allowanceAmount = "5";
    const fields = ["contractInput", "deadline", "recipient", "fees", "contracts"] as const;

    for (const [index, field] of fields.entries()) {
      const prepared = await prepare(`awaken-tamper-${field}-${index}`);
      await repositories.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: ownerId,
        approvalId: prepared.json().approvalId,
        decision: "APPROVE",
        decidedAt: now
      });
      const persisted = await repositories.txIntentRepository.getByOwner(ownerId, prepared.json().prepareId);
      const payload = JSON.parse(persisted?.domainPayloadJson ?? "{}") as Record<string, any>;
      const snapshot = JSON.parse(persisted?.providerSnapshotJson ?? "{}") as Record<string, any>;

      if (field === "contractInput") payload.contractInput.swapTokens[0].amountIn = "125000001";
      if (field === "deadline") payload.contractInput.swapTokens[0].deadline.seconds += 1;
      if (field === "recipient") payload.contractInput.swapTokens[0].to = `ELF_${"R".repeat(48)}_tDVV`;
      if (field === "fees") payload.contractInput.swapTokens[0].feeRates = [31];
      if (field === "contracts") snapshot.contracts.swapHook = `ELF_${"C".repeat(48)}_tDVV`;

      await database.run(
        "UPDATE tx_intents SET domain_payload_json = ?, provider_snapshot_json = ? WHERE id = ?",
        [JSON.stringify(payload), JSON.stringify(snapshot), prepared.json().prepareId]
      );
      const sent = await app.inject({
        method: "POST",
        url: "/defi/awaken/swaps/send",
        payload: { prepareId: prepared.json().prepareId }
      });
      expect([409, 500]).toContain(sent.statusCode);
    }

    expect(dispatched).toHaveLength(0);
  });

  async function prepare(
    idempotencyKey: string,
    prerequisitePrepareId?: string,
    overrides: Partial<Record<"amountIn" | "slippageBps", string | number>> = {}
  ) {
    return await app.inject({
      method: "POST",
      url: "/defi/awaken/swaps/prepare",
      payload: preparePayload(idempotencyKey, prerequisitePrepareId, overrides)
    });
  }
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

function createNyxDispatchWorker(txId: string): { rpc: ProviderWorkerRpc; calls: WorkerMethod[] } {
  const calls: WorkerMethod[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    request: vi.fn(async <M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> => {
      calls.push(request.method);
      if (request.method === "prepareDispatch") {
        const payload = request.payload as { dispatchRef: string; prepareId: string; payloadHash: string };
        const prepared = records.get(payload.prepareId) ?? {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId,
          payloadHash: payload.payloadHash,
          txId,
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
        const prepared = records.get((request.payload as { prepareId: string }).prepareId);
        return prepared === undefined
          ? workerFailure(request, "DISPATCH_NOT_FOUND")
          : workerSuccess(request, {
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
    error: { code, message: "Dispatch worker request failed", retriable: false }
  } as WorkerResponseFor<M>;
}

function preparePayload(
  idempotencyKey: string,
  prerequisitePrepareId?: string,
  overrides: Partial<Record<"amountIn" | "slippageBps", string | number>> = {}
) {
  return {
    walletId,
    chainId: "tDVV",
    symbolIn: "ELF",
    symbolOut: "USDT",
    amountIn: "1.25",
    slippageBps: 100,
    idempotencyKey,
    ...(prerequisitePrepareId === undefined ? {} : { prerequisitePrepareId }),
    ...overrides
  };
}

function quote(amountIn: string): AwakenQuote {
  return {
    chainId: "tDVV",
    symbolIn: "ELF",
    symbolOut: "USDT",
    amountIn,
    amountOut: "2.5",
    splits: 1,
    distributions: [{
      percent: 100,
      amountIn,
      amountOut: "2.5",
      symbols: ["ELF", "USDT"],
      feeRatesBps: [30]
    }]
  };
}

function pair(): AwakenPair {
  return {
    chainId: "tDVV",
    pairId: "pair-1",
    address: pairAddress,
    token0: { symbol: "ELF", decimals: 8 },
    token1: { symbol: "USDT", decimals: 6 },
    feeRate: "0.003",
    price: "2",
    tvl: "1000",
    valueLocked0: "500",
    valueLocked1: "1000"
  };
}

function splitQuote(): AwakenQuote {
  return {
    chainId: "tDVV",
    symbolIn: "ELF",
    symbolOut: "USDT",
    amountIn: "1.25",
    amountOut: "2.5",
    splits: 2,
    distributions: [
      {
        percent: 50,
        amountIn: "0.625",
        amountOut: "1.25",
        symbols: ["ELF", "USDT"],
        feeRatesBps: [30]
      },
      {
        percent: 50,
        amountIn: "0.625",
        amountOut: "1.25",
        symbols: ["ELF", "USDT"],
        feeRatesBps: [100]
      }
    ]
  };
}

function awakenConfig(): AwakenProviderConfig {
  return {
    enabled: true,
    apiBaseUrl: "https://awaken.test",
    allowanceMode: "exact",
    quoteTtlMs: 60_000,
    timeoutMs: 5_000,
    circuitFailureThreshold: 3,
    circuitOpenMs: 30_000,
    maxSlippageBps: 100,
    maxAmountBySymbol: { ELF: "5" },
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: true, contracts: { token: tokenContract, swapHook } }
    }
  };
}
