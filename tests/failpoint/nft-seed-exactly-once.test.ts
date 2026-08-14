import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  providerWorkerProtocolVersion,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import type { FixtureOperationFoundationConfig } from "../../src/config/domain-providers.js";
import type { ApprovalEventRepository } from "../../src/db/repositories/approval-event-repository.js";
import type { TxDispatch, TxDispatchRepository } from "../../src/db/repositories/tx-dispatch-repository.js";
import type { TxIntent, TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import type { TxIntentStatus } from "../../src/db/schema.js";
import type { GatewayUnitOfWork } from "../../src/db/unit-of-work.js";
import {
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { createWorkerDispatchRef } from "../../src/domain/tx-dispatch.js";
import { DispatchService } from "../../src/services/dispatch-service.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const expiresAt = "2030-01-01T00:05:00.000Z";
const ownerNyxUserId = "nyx_nft_seed_exactly_once";
const walletId = "wallet_nft_seed_exactly_once";
const prepareId = "prepare_nft_seed_purchase";
const workflowId = "workflow_nft_seed_purchase";
const ownerAddress = `ELF_${"A".repeat(48)}_AELF`;
const multiToken = `ELF_${"M".repeat(48)}_AELF`;
const symbolRegister = `ELF_${"S".repeat(48)}_AELF`;
const txId = "a".repeat(64);
const signedDigest = "b".repeat(64);

describe("NFT SEED exactly-once dispatch boundary", () => {
  it.each(["SENT", "TX_PENDING", "CONFIRMED"] as const)(
    "returns persisted %s after restart without entering sender state",
    async (status) => {
      const intent = seedPurchaseIntent(status, txId);
      const fixture = createDispatcherFixture(intent);

      await expect(fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE"))
        .resolves.toMatchObject({ prepareId, status, txId });
      expect(fixture.claimDispatch).not.toHaveBeenCalled();
      expect(fixture.workerRequest).not.toHaveBeenCalled();
    }
  );

  it("submits one purchase across duplicate send and terminal replay", async () => {
    let intent = seedPurchaseIntent("APPROVED", null);
    const claimed = seedDispatch(intent, "CLAIMED");
    const signed = seedDispatch(intent, "SIGNED", {
      txId,
      signedDigest,
      signedAt: now.toISOString()
    });
    const submitted = seedDispatch(intent, "SUBMITTED", {
      txId,
      signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    });
    const fixture = createDispatcherFixture(intent, {
      readIntent: () => intent,
      claimResult: { outcome: "CLAIMED", dispatch: claimed },
      signed,
      submit() {
        intent = { ...intent, status: "SENT", txId, updatedAt: now.toISOString() };
        return { dispatch: submitted, intent };
      }
    });

    await expect(fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE"))
      .resolves.toMatchObject({ prepareId, status: "SENT", txId });
    await expect(fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE"))
      .resolves.toMatchObject({ prepareId, status: "SENT", txId });

    expect(fixture.claimDispatch).toHaveBeenCalledTimes(1);
    expect(workerMethods(fixture.workerRequest)).toEqual(["prepareDispatch", "submitDispatch"]);
  });

  it("blocks an approved NFT target before claim or worker access when writes are disabled", async () => {
    const intent = seedPurchaseIntent("APPROVED", null);
    const fixture = createDispatcherFixture(intent, {
      fixtureOperationConfig: disabledFixtureConfig()
    });

    await expect(
      fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE")
    ).rejects.toMatchObject({
      code: "PAYLOAD_MISMATCH",
      message: "NFT SEED purchase dispatch is disabled",
      statusCode: 403,
      retriable: false
    });

    expect(fixture.claimDispatch).not.toHaveBeenCalled();
    expect(fixture.markDispatchSigned).not.toHaveBeenCalled();
    expect(fixture.markDispatchSubmitted).not.toHaveBeenCalled();
    expect(fixture.transitionDispatch).not.toHaveBeenCalled();
    expect(fixture.workerRequest).not.toHaveBeenCalled();
  });

  it("requires durable LOCAL approval for an enabled NFT target before claim", async () => {
    const intent = seedPurchaseIntent("APPROVED", null);
    const fixture = createDispatcherFixture(intent, {
      approvalEventRepository: approvedNyxRepository(intent)
    });

    await expect(
      fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE")
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED", statusCode: 409, retriable: false });

    expect(fixture.claimDispatch).not.toHaveBeenCalled();
    expect(fixture.workerRequest).not.toHaveBeenCalled();
  });

  it.each(["CLAIMED", "SIGNED"] as const)(
    "keeps disabled NFT target %s recovery reconcile-only",
    async (state) => {
      const intent = seedPurchaseIntent("APPROVED", null);
      const dispatch = seedDispatch(intent, state, state === "SIGNED" ? {
        txId,
        signedDigest,
        signedAt: now.toISOString()
      } : {});
      const fixture = createDispatcherFixture(intent, {
        fixtureOperationConfig: disabledFixtureConfig(),
        recoveredDispatch: dispatch
      });

      await expect(fixture.dispatcher.reconcile(dispatch)).resolves.toEqual({
        prepareId,
        chainId: "AELF",
        status: "SEND_IN_PROGRESS",
        retryAfterSeconds: 1
      });

      expect(fixture.claimDispatch).not.toHaveBeenCalled();
      expect(fixture.markDispatchSigned).not.toHaveBeenCalled();
      expect(fixture.markDispatchSubmitted).not.toHaveBeenCalled();
      expect(workerMethods(fixture.workerRequest)).toEqual(["getDispatch"]);
    }
  );

  it("converges a disabled submitted NFT target without claim or worker replay", async () => {
    const approved = seedPurchaseIntent("APPROVED", null);
    const sent = seedPurchaseIntent("SENT", txId);
    const submitted = seedDispatch(approved, "SUBMITTED", {
      txId,
      signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    });
    const intents = [approved, sent];
    const fixture = createDispatcherFixture(approved, {
      readIntent: () => intents.shift() ?? sent,
      fixtureOperationConfig: disabledFixtureConfig()
    });

    await expect(fixture.dispatcher.reconcile(submitted)).resolves.toEqual({
      prepareId,
      chainId: "AELF",
      status: "SENT",
      txId
    });

    expect(fixture.claimDispatch).not.toHaveBeenCalled();
    expect(fixture.markDispatchSigned).not.toHaveBeenCalled();
    expect(fixture.markDispatchSubmitted).not.toHaveBeenCalled();
    expect(fixture.workerRequest).not.toHaveBeenCalled();
  });

  it("quarantines UNKNOWN without replacement, signing, or broadcast", async () => {
    const intent = seedPurchaseIntent("APPROVED", null);
    const unknown = seedDispatch(intent, "UNKNOWN", { lastErrorCode: "DISPATCH_INTEGRITY_ERROR" });
    const fixture = createDispatcherFixture(intent, {
      claimResult: { outcome: "EXISTING", dispatch: unknown }
    });

    await expect(fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE"))
      .rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR", retriable: false });
    await expect(fixture.dispatcher.dispatch(ownerNyxUserId, prepareId, "TOKEN_SEED_PURCHASE"))
      .rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR", retriable: false });

    expect(fixture.claimDispatch).toHaveBeenCalledTimes(2);
    expect(fixture.transitionDispatch).not.toHaveBeenCalled();
    expect(fixture.workerRequest).not.toHaveBeenCalled();
  });
});

function createDispatcherFixture(
  initialIntent: TxIntent,
  options: {
    readIntent?: () => TxIntent;
    claimResult?: { outcome: "CLAIMED" | "EXISTING"; dispatch: TxDispatch };
    signed?: TxDispatch;
    submit?: () => { dispatch: TxDispatch; intent: TxIntent };
    fixtureOperationConfig?: FixtureOperationFoundationConfig;
    approvalEventRepository?: ApprovalEventRepository;
    recoveredDispatch?: TxDispatch;
  } = {}
) {
  const readIntent = options.readIntent ?? (() => initialIntent);
  const claimDispatch = vi.fn(async () => options.claimResult ?? {
    outcome: "CLAIMED" as const,
    dispatch: seedDispatch(readIntent(), "CLAIMED")
  });
  const transitionDispatch = vi.fn();
  const markDispatchSigned = vi.fn(async () => options.signed ?? seedDispatch(readIntent(), "SIGNED", {
    txId,
    signedDigest,
    signedAt: now.toISOString()
  }));
  const markDispatchSubmitted = vi.fn(async () => options.submit?.() ?? {
    dispatch: seedDispatch(readIntent(), "SUBMITTED", {
      txId,
      signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    }),
    intent: { ...readIntent(), status: "SENT" as const, txId }
  });
  const workerRequestMock = vi.fn(async (request: WorkerRequestFor<WorkerMethod>) => {
    if (request.method === "getDispatch" && options.recoveredDispatch !== undefined) {
      return workerSuccess(request, {
        dispatchRef: options.recoveredDispatch.workerDispatchRef,
        prepareId: options.recoveredDispatch.prepareId,
        payloadHash: options.recoveredDispatch.payloadHash,
        operation: options.recoveredDispatch.operation,
        chainId: options.recoveredDispatch.chainId,
        txId,
        signedDigest,
        state: "SIGNED"
      });
    }
    if (request.method === "prepareDispatch") {
      return workerSuccess(request, {
        dispatchRef: createWorkerDispatchRef(ownerNyxUserId, prepareId),
        prepareId,
        payloadHash: readIntent().payloadHash,
        txId,
        signedDigest,
        state: "SIGNED"
      });
    }
    if (request.method === "submitDispatch") {
      return workerSuccess(request, {
        dispatchRef: createWorkerDispatchRef(ownerNyxUserId, prepareId),
        txId,
        signedDigest,
        state: "SUBMITTED"
      });
    }
    return workerFailure(request);
  });
  const workerRequest = workerRequestMock as unknown as ProviderWorkerRpc["request"];
  const unitOfWork = {
    claimDispatch,
    markDispatchSigned,
    markDispatchSubmitted
  } as unknown as GatewayUnitOfWork;
  const dispatcher = new DispatchService({
    unitOfWork,
    txIntentRepository: {
      getByOwner: vi.fn(async () => readIntent())
    } as unknown as TxIntentRepository,
    approvalEventRepository: options.approvalEventRepository ?? approvedLocalRepository(initialIntent),
    walletRepository: {
      getByOwner: vi.fn(async () => seedWallet())
    } as unknown as WalletProfileRepository,
    txDispatchRepository: {
      transition: transitionDispatch
    } as unknown as TxDispatchRepository,
    worker: { request: workerRequest }
  }, {
    now: () => now,
    fixtureOperationConfig: options.fixtureOperationConfig ?? fixtureConfig()
  });
  return {
    dispatcher,
    claimDispatch,
    markDispatchSigned,
    markDispatchSubmitted,
    transitionDispatch,
    workerRequest: workerRequestMock
  };
}

function seedPurchaseIntent(status: TxIntentStatus, persistedTxId: string | null): TxIntent {
  const contractInput: PublicJsonObject = { symbol: "NYXART-0", issueTo: ownerAddress };
  const payload: PublicJsonObject = {
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    contract: symbolRegister,
    method: "Buy",
    contractInput,
    symbol: "NYXART-0",
    issueTo: ownerAddress,
    priceRaw: "200000000",
    maxPriceRaw: "200000000",
    paymentApprovalPrepareId: null
  };
  const snapshot = createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: { multiToken, symbolRegister },
    observedAt: now.toISOString(),
    expiresAt,
    quote: {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol: "NYXART-0",
      available: true,
      priceSymbol: "ELF",
      priceRaw: "200000000",
      quotedAt: now.toISOString(),
      expiresAt,
      contractSetHash: "c".repeat(64)
    },
    simulation: {
      chainId: "AELF",
      contractAddress: symbolRegister,
      methodName: "Buy",
      paramsDigest: digestPublic(contractInput)
    }
  });
  const metadata = buildDomainIntentMetadata({
    kind: "TOKEN_SEED_PURCHASE",
    chainId: "AELF",
    workflowId,
    workflowStage: "TARGET",
    payload,
    summary: {
      workflowStage: "TARGET",
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol: "NYXART-0",
      priceSymbol: "ELF",
      priceAtomic: "200000000",
      maxPriceAtomic: "200000000",
      issueTo: ownerAddress,
      quoteDigest: "d".repeat(64),
      quoteExpiresAt: expiresAt,
      contractSetHash: "c".repeat(64)
    },
    providerSnapshot: snapshot
  });
  return {
    id: prepareId,
    ownerNyxUserId,
    walletId,
    operation: "TOKEN_SEED_PURCHASE",
    fromAddress: ownerAddress,
    toAddress: symbolRegister,
    symbol: null,
    humanAmount: null,
    rawAmount: null,
    memo: null,
    idempotencyKey: "nft-seed-exactly-once",
    status,
    riskLevel: "HIGH",
    estimatedFeeJson: null,
    approvalId: "approval_nft_seed_exactly_once",
    expiresAt,
    txId: persistedTxId,
    errorCode: null,
    errorMessage: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...metadata
  };
}

function seedDispatch(
  intent: TxIntent,
  state: TxDispatch["state"],
  overrides: Partial<TxDispatch> = {}
): TxDispatch {
  return {
    prepareId,
    ownerNyxUserId,
    walletId,
    walletType: "EOA",
    operation: "TOKEN_SEED_PURCHASE",
    chainId: "AELF",
    payloadHash: intent.payloadHash,
    state,
    workerDispatchRef: createWorkerDispatchRef(ownerNyxUserId, prepareId),
    txId: null,
    signedDigest: null,
    attemptCount: 1,
    lastErrorCode: null,
    claimedAt: now.toISOString(),
    signedAt: null,
    submittedAt: null,
    updatedAt: now.toISOString(),
    ...overrides
  };
}

function seedWallet(): WalletProfile {
  return {
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    label: "NFT SEED exactly once",
    baseAddress: "A".repeat(48),
    aelfAddress: ownerAddress,
    tdvvAddress: `ELF_${"A".repeat(48)}_tDVV`,
    caHash: null,
    caAddress: null,
    storageRef: "portkey-eoa://wallets/nft-seed-exactly-once",
    active: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
}

function approvedLocalRepository(intent: TxIntent): ApprovalEventRepository {
  return {
    getById: vi.fn(async () => ({
      id: intent.approvalId,
      txIntentId: intent.id,
      approverNyxUserId: ownerNyxUserId,
      provider: "LOCAL",
      channel: "LOCAL",
      status: "APPROVED",
      approvedAt: now.toISOString(),
      deniedAt: null,
      expiresAt,
      createdAt: now.toISOString()
    }))
  } as unknown as ApprovalEventRepository;
}

function approvedNyxRepository(intent: TxIntent): ApprovalEventRepository {
  return {
    getById: vi.fn(async () => ({
      id: intent.approvalId,
      txIntentId: intent.id,
      approverNyxUserId: ownerNyxUserId,
      provider: "NYXID",
      channel: "NYXID",
      status: "APPROVED",
      approvedAt: now.toISOString(),
      deniedAt: null,
      expiresAt,
      createdAt: now.toISOString()
    }))
  } as unknown as ApprovalEventRepository;
}

function fixtureConfig(): FixtureOperationFoundationConfig {
  return {
    daoCreateWriteEnabled: false,
    nftSeedQuoteEnabled: true,
    nftSeedWriteEnabled: true,
    allowanceMode: "exact",
    capRawByChain: { AELF: "475000000", tDVV: "0" }
  };
}

function disabledFixtureConfig(): FixtureOperationFoundationConfig {
  return {
    ...fixtureConfig(),
    nftSeedWriteEnabled: false
  };
}

function workerMethods(workerRequest: ReturnType<typeof vi.fn>): WorkerMethod[] {
  return workerRequest.mock.calls.map(([request]) => (request as WorkerRequestFor<WorkerMethod>).method);
}

function workerSuccess<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  result: unknown
): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function workerFailure<M extends WorkerMethod>(request: WorkerRequestFor<M>): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: false,
    error: { code: "METHOD_NOT_SUPPORTED", message: "Unsupported test method", retriable: false }
  } as WorkerResponseFor<M>;
}

function digestPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}
