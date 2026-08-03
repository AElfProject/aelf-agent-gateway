import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import { createWorkerDispatchRef } from "../../src/domain/tx-dispatch.js";
import type { TxDispatch, TxDispatchRepository } from "../../src/db/repositories/tx-dispatch-repository.js";
import type { TxIntent, TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import {
  AtomicPersistenceError,
  type AtomicPersistenceErrorCode,
  type GatewayUnitOfWork
} from "../../src/db/unit-of-work.js";
import { GatewayHttpError } from "../../src/schemas/errors.js";
import {
  DispatchService,
  mapAtomicPersistenceError,
  type DispatchServiceDependencies,
  type DispatchServiceOptions
} from "../../src/services/dispatch-service.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const ownerNyxUserId = "nyx_dispatch_boundaries";
const prepareId = "prep_dispatch_boundaries";
const walletId = "wallet_dispatch_boundaries";
const txId = "a".repeat(64);
const signedDigest = "b".repeat(64);

describe("dispatch service boundary coverage", () => {
  it.each([0, 1.5, 3_601])("rejects invalid retryAfterSeconds %s", (retryAfterSeconds) => {
    expect(() => createFixture({ options: { retryAfterSeconds } })).toThrow(
      "Dispatch retryAfterSeconds must be an integer between 1 and 3600"
    );
  });

  it("rejects a non-dispatch reconciliation operation", async () => {
    const { service } = createFixture();

    await expect(
      service.reconcile({ ...baseDispatch(), operation: "APPROVE" as TxDispatch["operation"] })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR", statusCode: 409 });
  });

  it.each([
    ["TRANSFER", "TRANSFER_NOT_FOUND"],
    ["CONTRACT_WRITE", "CONTRACT_WRITE_NOT_FOUND"],
    ["CA_RECOVER", "CA_OPERATION_NOT_FOUND"]
  ] as const)("maps missing %s intents to %s", async (operation, code) => {
    const { service } = createFixture({ intent: undefined });

    await expect(service.dispatch(ownerNyxUserId, prepareId, operation)).rejects.toMatchObject({
      code,
      statusCode: 404
    });
  });

  it.each([
    ["", prepareId, "UNAUTHORIZED", 401],
    [ownerNyxUserId, " ", "PREPARE_ID_REQUIRED", 400]
  ] as const)("rejects blank dispatch identity fields", async (owner, id, code, statusCode) => {
    const { service } = createFixture();

    await expect(service.dispatch(owner, id, "TRANSFER")).rejects.toMatchObject({ code, statusCode });
  });

  it("rejects a send route that does not match the prepared operation", async () => {
    const { service } = createFixture();

    await expect(service.dispatch(ownerNyxUserId, prepareId, "CONTRACT_WRITE")).rejects.toMatchObject({
      code: "UNSUPPORTED_OPERATION",
      statusCode: 400
    });
  });

  it.each([
    ["PENDING_APPROVAL", "APPROVAL_REQUIRED", 409],
    ["DENIED", "APPROVAL_DENIED", 403],
    ["EXPIRED", "APPROVAL_EXPIRED", 403],
    ["QUEUED", "INTENT_NOT_SENDABLE", 403]
  ] as const)("rejects non-sendable status %s", async (status, code, statusCode) => {
    const intent = baseIntent({
      status: status as TxIntent["status"],
      expiresAt: "2031-01-01T00:00:00.000Z"
    });
    const { service } = createFixture({ intent });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({ code, statusCode });
  });

  it("rejects an expired approval-less intent before persistence mutation", async () => {
    const { service } = createFixture({
      intent: baseIntent({
        status: "PENDING_APPROVAL",
        approvalId: null,
        expiresAt: "2029-01-01T00:00:00.000Z"
      })
    });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
      statusCode: 409
    });
  });

  it("maps an atomic failure while expiring a pending approval", async () => {
    const fixture = createFixture({
      intent: baseIntent({
        status: "PENDING_APPROVAL",
        approvalId: "approval_dispatch_boundaries",
        expiresAt: "2029-01-01T00:00:00.000Z"
      })
    });
    fixture.mocks.decideApprovalAndIntent.mockRejectedValue(
      new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "changed concurrently")
    );

    await expect(fixture.service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "ATOMIC_STATE_CONFLICT",
      statusCode: 409
    });
  });

  it("fails when the approved wallet no longer exists", async () => {
    const { service } = createFixture({ wallet: undefined });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "WALLET_NOT_FOUND",
      statusCode: 404
    });
  });

  it("maps an immutable payload mismatch without exposing payload material", async () => {
    const { service } = createFixture({ intent: { ...baseIntent(), payloadHash: "0".repeat(64) } });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "PAYLOAD_MISMATCH",
      statusCode: 403
    });
  });

  it("does not swallow an unexpected immutable payload getter failure", async () => {
    const intent = baseIntent();
    Object.defineProperty(intent, "memo", {
      get() {
        throw new Error("unexpected memo getter failure");
      }
    });
    const { service } = createFixture({ intent });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toThrow(
      "unexpected memo getter failure"
    );
  });

  it.each([
    ["SENT", txId],
    ["TX_PENDING", txId],
    ["CONFIRMED", txId],
    ["FAILED", null]
  ] as const)("returns terminal %s intents without another claim", async (status, terminalTxId) => {
    const fixture = createFixture({ intent: baseIntent({ status, txId: terminalTxId }) });

    await expect(fixture.service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).resolves.toMatchObject({
      prepareId,
      status,
      ...(terminalTxId === null ? {} : { txId: terminalTxId })
    });
    expect(fixture.mocks.claimDispatch).not.toHaveBeenCalled();
  });

  it("fails closed when a successful terminal intent has no transaction id", async () => {
    const { service } = createFixture({ intent: baseIntent({ status: "SENT", txId: null }) });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toThrow(
      "Terminal transaction intent has no transaction id"
    );
  });

  it.each([
    [undefined, "PROVIDER_WORKER_UNAVAILABLE", 503, true],
    [failureWorker("DISPATCH_NOT_FOUND", false), "DISPATCH_RECOVERY_REQUIRED", 502, false],
    [failureWorker("CA_AUTH_REQUIRED", false), "CA_AUTH_REQUIRED", 409, false],
    [failureWorker("CA_AUTH_INVALID", false), "CA_AUTH_REQUIRED", 409, false],
    [failureWorker("PROVIDER_ERROR", false), "PROVIDER_WORKER_UNAVAILABLE", 502, false]
  ] as const)("maps worker failure to %s", async (worker, code, statusCode, retriable) => {
    const { service } = createFixture({ worker });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code,
      statusCode,
      retriable
    });
  });

  it("normalizes unsafe worker request and trace identifiers", async () => {
    const worker = successWorker();
    const { service } = createFixture({
      worker,
      options: {
        requestIdFactory: () => "! request id",
        traceIdFactory: () => "? trace id"
      }
    });

    await expect(service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).resolves.toMatchObject({ status: "SENT" });
    const firstRequest = vi.mocked(worker.request).mock.calls[0]?.[0];
    expect(firstRequest).toMatchObject({ requestId: "id___request_id", traceId: "id___trace_id" });
  });

  it.each([
    "https://wallets/crash_matrix_wallet_ref",
    "portkey-eoa://wallets/invalid/ref"
  ])("rejects unsafe worker storage reference %s", async (storageRef) => {
    const fixture = createFixture({ wallet: { ...baseWallet(), storageRef } });

    await expect(fixture.service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR",
      statusCode: 409
    });
    expect(fixture.mocks.transition).toHaveBeenCalledWith(
      ownerNyxUserId,
      prepareId,
      expect.objectContaining({ state: "UNKNOWN" })
    );
  });

  it("returns the persisted terminal result when reconciling a submitted dispatch", async () => {
    const approved = baseIntent();
    const sent = baseIntent({ status: "SENT", txId });
    const txIntentRepository = sequenceIntentRepository(approved, sent);
    const submitted = baseDispatch({
      state: "SUBMITTED",
      txId,
      signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    });
    const fixture = createFixture({
      dependencies: { txIntentRepository },
      claim: { outcome: "EXISTING", dispatch: submitted }
    });

    await expect(fixture.service.reconcile(submitted)).resolves.toMatchObject({ status: "SENT", txId });
  });

  it("fails closed when submitted dispatch and terminal intent disagree or disappear", async () => {
    const submitted = baseDispatch({
      state: "SUBMITTED",
      txId,
      signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    });
    for (const secondIntent of [baseIntent({ status: "SENT", txId: "c".repeat(64) }), undefined]) {
      const fixture = createFixture({
        dependencies: { txIntentRepository: sequenceIntentRepository(baseIntent(), secondIntent) },
        claim: { outcome: "EXISTING", dispatch: submitted }
      });

      await expect(fixture.service.reconcile(submitted)).rejects.toMatchObject({
        code: "DISPATCH_INTEGRITY_ERROR"
      });
    }
  });

  it.each(["FAILED", "UNKNOWN"] as const)("blocks persisted %s dispatches without retry", async (state) => {
    const persisted = baseDispatch({ state, lastErrorCode: "DISPATCH_INTEGRITY_ERROR" });
    const fixture = createFixture({ claim: { outcome: "EXISTING", dispatch: persisted } });

    await expect(fixture.service.reconcile(persisted)).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
    expect(fixture.mocks.transition).not.toHaveBeenCalled();
  });

  it("marks a claimed dispatch UNKNOWN when final persistence returns a non-terminal intent", async () => {
    const fixture = createFixture();
    fixture.mocks.markDispatchSubmitted.mockResolvedValue({
      dispatch: baseDispatch({
        state: "SUBMITTED",
        txId,
        signedDigest,
        signedAt: now.toISOString(),
        submittedAt: now.toISOString()
      }),
      intent: baseIntent({ status: "APPROVED", txId: null })
    });

    await expect(fixture.service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
    expect(fixture.mocks.transition).toHaveBeenCalled();
  });

  it("consumes a matching CA authorization and rejects missing or mismatched sessions", async () => {
    const caDispatch = baseDispatch({ walletType: "CA" });
    for (const mode of ["missing", "mismatch", "matching"] as const) {
      const fixture = createFixture({ wallet: { ...baseWallet(), walletType: "CA", storageRef: "ca_wallet_ref" } });
      fixture.mocks.claimDispatch.mockRejectedValue(
        new AtomicPersistenceError("CA_AUTH_REQUIRED", "CA authorization required")
      );
      if (mode !== "missing") {
        fixture.dependencies.resolveCaSession = vi.fn(async () => ({
          sessionId: "session_dispatch_boundaries",
          workerSessionRef: "worker_session_expected"
        }));
        fixture.mocks.consumeCaSessionAndClaimDispatch.mockResolvedValue({
          outcome: "CLAIMED",
          dispatch: caDispatch,
          session: {
            providerSessionRef: mode === "matching" ? "worker_session_expected" : "worker_session_other"
          }
        });
      }

      const result = fixture.service.dispatch(ownerNyxUserId, prepareId, "TRANSFER");
      if (mode === "matching") {
        await expect(result).resolves.toMatchObject({ status: "SENT" });
      } else {
        await expect(result).rejects.toMatchObject({
          code: mode === "missing" ? "CA_AUTH_REQUIRED" : "DISPATCH_INTEGRITY_ERROR"
        });
      }
    }
  });

  it("reloads the CA worker session during CLAIMED reconciliation", async () => {
    const claimed = baseDispatch({ walletType: "CA" });
    const seenPreparePayloads: unknown[] = [];
    const worker = successWorker((request) => {
      if (request.method === "getDispatch") {
        return failureResponse(request, "DISPATCH_NOT_FOUND", false);
      }
      if (request.method === "prepareDispatch") {
        seenPreparePayloads.push(request.payload);
      }
      return undefined;
    });
    const fixture = createFixture({
      wallet: { ...baseWallet(), walletType: "CA", storageRef: "ca_wallet_ref" },
      worker,
      claim: { outcome: "EXISTING", dispatch: claimed },
      dependencies: {
        resolveCaSession: vi.fn(async () => ({
          sessionId: "session_dispatch_boundaries",
          workerSessionRef: "worker_session_expected"
        }))
      }
    });

    await expect(fixture.service.reconcile(claimed)).resolves.toMatchObject({ status: "SENT" });
    expect(seenPreparePayloads).toEqual([
      expect.objectContaining({ walletType: "CA", caSessionRef: "worker_session_expected" })
    ]);
  });
});

describe("atomic persistence error mapping", () => {
  it.each([
    "INVALID_ATOMIC_INPUT",
    "PERSISTED_RESOURCE_NOT_FOUND",
    "IDEMPOTENCY_PAYLOAD_MISMATCH",
    "APPROVAL_ALREADY_DECIDED",
    "INVALID_STATE_TRANSITION",
    "ATOMIC_STATE_CONFLICT",
    "WALLET_PROVISION_CONFLICT",
    "DISPATCH_INTEGRITY_ERROR",
    "CA_AUTH_REQUIRED"
  ] as const)("maps %s to a public non-retriable error", (code) => {
    const mapped = mapAtomicPersistenceError(new AtomicPersistenceError(code, "private detail"));

    expect(mapped).toBeInstanceOf(GatewayHttpError);
    expect(mapped).toMatchObject({
      code,
      statusCode: code === "PERSISTED_RESOURCE_NOT_FOUND" ? 404 : 409,
      retriable: false
    });
    expect(mapped.message).not.toContain("private detail");
  });

  it("preserves existing GatewayHttpError and rethrows unknown errors", () => {
    const existing = new GatewayHttpError("existing", {
      code: "EXISTING_ERROR",
      statusCode: 418,
      retriable: false
    });
    expect(mapAtomicPersistenceError(existing)).toBe(existing);
    expect(() => mapAtomicPersistenceError(new Error("unknown"))).toThrow("unknown");
  });
});

interface FixtureOverrides {
  intent?: TxIntent | undefined;
  wallet?: WalletProfile | undefined;
  worker?: ProviderWorkerRpc | undefined;
  claim?: { outcome: "CLAIMED" | "EXISTING"; dispatch: TxDispatch };
  dependencies?: Partial<DispatchServiceDependencies>;
  options?: DispatchServiceOptions;
}

function createFixture(overrides: FixtureOverrides = {}) {
  const intent = Object.prototype.hasOwnProperty.call(overrides, "intent") ? overrides.intent : baseIntent();
  const wallet = Object.prototype.hasOwnProperty.call(overrides, "wallet") ? overrides.wallet : baseWallet();
  const worker = Object.prototype.hasOwnProperty.call(overrides, "worker") ? overrides.worker : successWorker();
  const claim = overrides.claim ?? { outcome: "CLAIMED" as const, dispatch: baseDispatch() };
  const getIntent = vi.fn(async () => intent);
  const getWallet = vi.fn(async () => wallet);
  const claimDispatch = vi.fn(async () => claim);
  const decideApprovalAndIntent = vi.fn();
  const consumeCaSessionAndClaimDispatch = vi.fn();
  const markDispatchSigned = vi.fn(async () =>
    baseDispatch({ state: "SIGNED", txId, signedDigest, signedAt: now.toISOString() })
  );
  const markDispatchSubmitted = vi.fn(async () => ({
    dispatch: baseDispatch({
      state: "SUBMITTED",
      txId,
      signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    }),
    intent: baseIntent({ status: "SENT", txId })
  }));
  const transition = vi.fn(async () => ({
    outcome: "UPDATED" as const,
    dispatch: baseDispatch({ state: "UNKNOWN", lastErrorCode: "DISPATCH_INTEGRITY_ERROR" })
  }));
  const unitOfWork = {
    claimDispatch,
    decideApprovalAndIntent,
    consumeCaSessionAndClaimDispatch,
    markDispatchSigned,
    markDispatchSubmitted
  } as unknown as GatewayUnitOfWork;
  const txIntentRepository = {
    getByOwner: getIntent
  } as unknown as TxIntentRepository;
  const walletRepository = {
    getByOwner: getWallet
  } as unknown as WalletProfileRepository;
  const txDispatchRepository = {
    transition
  } as unknown as TxDispatchRepository;
  const dependencies: DispatchServiceDependencies = {
    unitOfWork,
    txIntentRepository,
    walletRepository,
    txDispatchRepository,
    ...(worker === undefined ? {} : { worker }),
    ...overrides.dependencies
  };

  return {
    service: new DispatchService(dependencies, { now: () => now, ...overrides.options }),
    dependencies,
    mocks: {
      claimDispatch,
      decideApprovalAndIntent,
      consumeCaSessionAndClaimDispatch,
      markDispatchSigned,
      markDispatchSubmitted,
      transition
    }
  };
}

function baseIntent(overrides: Partial<TxIntent> = {}): TxIntent {
  const intent: TxIntent = {
    id: prepareId,
    ownerNyxUserId,
    walletId,
    operation: "TRANSFER",
    chainId: "AELF",
    fromAddress: "ELF_DISPATCHSOURCE_AELF",
    toAddress: "ELF_DISPATCHDESTINATION_AELF",
    symbol: "ELF",
    humanAmount: "1",
    rawAmount: "100000000",
    memo: null,
    payloadHash: "",
    idempotencyKey: "dispatch-boundaries-idempotency",
    status: "APPROVED",
    riskLevel: "LOW",
    estimatedFeeJson: null,
    approvalId: "approval_dispatch_boundaries",
    expiresAt: "2031-01-01T00:00:00.000Z",
    txId: null,
    errorCode: null,
    errorMessage: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...overrides
  };
  if (overrides.payloadHash === undefined) {
    intent.payloadHash = transferPayloadHash(intent);
  }
  return intent;
}

function transferPayloadHash(intent: TxIntent): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        chainId: intent.chainId,
        fromAddress: intent.fromAddress,
        memo: intent.memo ?? "",
        operation: intent.operation,
        ownerNyxUserId: intent.ownerNyxUserId,
        rawAmount: intent.rawAmount,
        symbol: intent.symbol,
        toAddress: intent.toAddress,
        walletId: intent.walletId
      })
    )
    .digest("hex");
}

function baseWallet(overrides: Partial<WalletProfile> = {}): WalletProfile {
  return {
    id: walletId,
    ownerNyxUserId,
    walletType: "EOA",
    label: "Dispatch boundaries",
    baseAddress: "DISPATCHSOURCE",
    aelfAddress: "ELF_DISPATCHSOURCE_AELF",
    tdvvAddress: "ELF_DISPATCHSOURCE_tDVV",
    caHash: null,
    caAddress: null,
    storageRef: "dispatch_wallet_ref",
    active: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...overrides
  };
}

function baseDispatch(overrides: Partial<TxDispatch> = {}): TxDispatch {
  return {
    prepareId,
    ownerNyxUserId,
    walletId,
    walletType: "EOA",
    operation: "TRANSFER",
    chainId: "AELF",
    payloadHash: baseIntent().payloadHash,
    state: "CLAIMED",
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

function sequenceIntentRepository(...values: Array<TxIntent | undefined>): TxIntentRepository {
  const getByOwner = vi.fn();
  for (const value of values) {
    getByOwner.mockResolvedValueOnce(value);
  }
  return { getByOwner } as unknown as TxIntentRepository;
}

function successWorker(
  intercept?: (request: WorkerRequestFor<WorkerMethod>) => WorkerResponseFor<WorkerMethod> | undefined
): ProviderWorkerRpc {
  return {
    request: vi.fn(async (request: WorkerRequestFor<WorkerMethod>) => {
      const intercepted = intercept?.(request);
      if (intercepted !== undefined) {
        return intercepted;
      }
      if (request.method === "prepareDispatch" || request.method === "getDispatch") {
        const payload = request.payload as { dispatchRef: string; prepareId?: string; payloadHash?: string };
        return successResponse(request, {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId ?? prepareId,
          payloadHash: payload.payloadHash ?? baseIntent().payloadHash,
          txId,
          signedDigest,
          state: "SIGNED"
        });
      }
      if (request.method === "submitDispatch") {
        const payload = request.payload as { dispatchRef: string };
        return successResponse(request, {
          dispatchRef: payload.dispatchRef,
          txId,
          signedDigest,
          state: "SUBMITTED"
        });
      }
      return failureResponse(request, "METHOD_NOT_SUPPORTED", false);
    }) as ProviderWorkerRpc["request"]
  };
}

function failureWorker(code: Parameters<typeof failureResponse>[1], retriable: boolean): ProviderWorkerRpc {
  return {
    request: vi.fn(async (request: WorkerRequestFor<WorkerMethod>) => failureResponse(request, code, retriable)) as ProviderWorkerRpc["request"]
  };
}

function successResponse<M extends WorkerMethod>(request: WorkerRequestFor<M>, result: unknown): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function failureResponse<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "DISPATCH_NOT_FOUND" | "CA_AUTH_REQUIRED" | "CA_AUTH_INVALID" | "PROVIDER_ERROR" | "METHOD_NOT_SUPPORTED",
  retriable: boolean
): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: false,
    error: { code, message: "Public worker error", retriable }
  } as WorkerResponseFor<M>;
}
