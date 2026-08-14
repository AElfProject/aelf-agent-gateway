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
import {
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import type { ApprovalEventRepository } from "../../src/db/repositories/approval-event-repository.js";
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

  it("requires an approval id before claim when approval persistence is active", async () => {
    const approvalEventRepository = {
      getById: vi.fn()
    } as unknown as ApprovalEventRepository;
    const fixture = createFixture({
      intent: baseIntent({ approvalId: null }),
      dependencies: { approvalEventRepository }
    });

    await expect(fixture.service.dispatch(ownerNyxUserId, prepareId, "TRANSFER")).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
      statusCode: 409
    });
    expect(approvalEventRepository.getById).not.toHaveBeenCalled();
    expect(fixture.mocks.claimDispatch).not.toHaveBeenCalled();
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

  describe.each(["DAO_CREATE", "NFT_SEED_PAYMENT_APPROVE"] as const)(
    "%s fixture reconciliation-only recovery",
    (operation) => {
      it("keeps fresh sends disabled before claim or worker access", async () => {
        const intent = fixtureIntent(operation);
        const fixture = createFixture({
          intent,
          wallet: fixtureWallet(intent),
          dependencies: { approvalEventRepository: fixtureApprovalRepository(intent) }
        });

        await expect(fixture.service.dispatch(intent.ownerNyxUserId, intent.id, operation)).rejects.toMatchObject({
          code: "PAYLOAD_MISMATCH",
          statusCode: 403
        });
        expect(fixture.mocks.claimDispatch).not.toHaveBeenCalled();
        expect(fixture.mocks.workerRequest).not.toHaveBeenCalled();
      });

      it("converges a submitted dispatch while writes are disabled without replay", async () => {
        const approved = fixtureIntent(operation);
        const sent = { ...approved, status: "SENT" as const, txId };
        const submitted = fixtureDispatch(approved, {
          state: "SUBMITTED",
          txId,
          signedDigest,
          signedAt: now.toISOString(),
          submittedAt: now.toISOString()
        });
        const fixture = createFixture({
          intent: approved,
          wallet: fixtureWallet(approved),
          dependencies: {
            txIntentRepository: sequenceIntentRepository(approved, sent),
            approvalEventRepository: fixtureApprovalRepository(approved)
          }
        });

        await expect(fixture.service.reconcile(submitted)).resolves.toMatchObject({
          prepareId: approved.id,
          status: "SENT",
          txId
        });
        assertNoFixtureReplay(fixture);
        expect(fixture.mocks.workerRequest).not.toHaveBeenCalled();
      });

      it.each(["CLAIMED", "SIGNED"] as const)(
        "recovers an existing worker SUBMITTED journal from DB %s without replay",
        async (state) => {
          const approved = fixtureIntent(operation);
          const dispatch = fixtureDispatch(approved, state === "SIGNED" ? {
            state,
            txId,
            signedDigest,
            signedAt: now.toISOString()
          } : { state });
          const submitted = fixtureDispatch(approved, {
            state: "SUBMITTED",
            txId,
            signedDigest,
            signedAt: now.toISOString(),
            submittedAt: now.toISOString()
          });
          const sent = { ...approved, status: "SENT" as const, txId };
          const fixture = createFixture({
            intent: approved,
            wallet: fixtureWallet(approved),
            worker: fixtureJournalWorker(submitted, "SUBMITTED"),
            claim: { outcome: "EXISTING", dispatch },
            dependencies: {
              txIntentRepository: sequenceIntentRepository(approved, sent, sent),
              approvalEventRepository: fixtureApprovalRepository(approved)
            }
          });

          await expect(fixture.service.reconcile(dispatch)).resolves.toEqual({
            prepareId: approved.id,
            chainId: approved.chainId,
            status: "SENT",
            txId
          });
          await expect(fixture.service.reconcile(submitted)).resolves.toEqual({
            prepareId: approved.id,
            chainId: approved.chainId,
            status: "SENT",
            txId
          });
          expect(fixture.mocks.recoverSubmittedDispatch).toHaveBeenCalledTimes(1);
          expect(fixture.mocks.recoverSubmittedDispatch).toHaveBeenCalledWith({
            ownerNyxUserId: approved.ownerNyxUserId,
            prepareId: approved.id,
            operation,
            chainId: approved.chainId,
            payloadHash: approved.payloadHash,
            workerDispatchRef: dispatch.workerDispatchRef,
            txId,
            signedDigest,
            intentStatus: "SENT"
          });
          assertNoFixtureReplay(fixture);
          expect(fixture.mocks.workerRequest).toHaveBeenCalledTimes(1);
          expect(fixture.mocks.workerRequest?.mock.calls[0]?.[0]).toMatchObject({ method: "getDispatch" });
        }
      );

      it.each([
        ["missing operation", { operation: undefined }],
        ["operation drift", { operation: "TRANSFER" }],
        ["missing chain", { chainId: undefined }],
        ["chain drift", { chainId: operation === "DAO_CREATE" ? "AELF" : "tDVV" }],
        ["payload drift", { payloadHash: "c".repeat(64) }],
        ["txId drift", { txId: "b".repeat(64) }],
        ["signed digest drift", { signedDigest: "c".repeat(64) }]
      ] as const)("quarantines a worker SUBMITTED journal with %s", async (_label, journalOverride) => {
        const intent = fixtureIntent(operation);
        const dispatch = fixtureDispatch(intent, {
          state: "SIGNED",
          txId,
          signedDigest,
          signedAt: now.toISOString()
        });
        const worker = successWorker((request) => request.method === "getDispatch"
          ? successResponse(request, {
              ...fixtureJournalResult(dispatch, "SUBMITTED"),
              ...journalOverride
            })
          : undefined);
        const fixture = createFixture({
          intent,
          wallet: fixtureWallet(intent),
          worker,
          dependencies: { approvalEventRepository: fixtureApprovalRepository(intent) }
        });

        await expect(fixture.service.reconcile(dispatch)).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR",
          retriable: false
        });
        expect(fixture.mocks.recoverSubmittedDispatch).not.toHaveBeenCalled();
        assertNoFixtureReplay(fixture);
        expect(fixture.mocks.transition).toHaveBeenCalledWith(
          dispatch.ownerNyxUserId,
          dispatch.prepareId,
          expect.objectContaining({ expectedStates: ["SIGNED"], state: "UNKNOWN" })
        );
      });

      it.each(["CLAIMED", "SIGNED"] as const)(
        "holds an existing %s journal without claim, signing, or broadcast",
        async (state) => {
          const intent = fixtureIntent(operation);
          const dispatch = fixtureDispatch(intent, state === "SIGNED" ? {
            state,
            txId,
            signedDigest,
            signedAt: now.toISOString()
          } : { state });
          const fixture = createFixture({
            intent,
            wallet: fixtureWallet(intent),
            worker: fixtureJournalWorker(dispatch),
            dependencies: { approvalEventRepository: fixtureApprovalRepository(intent) }
          });

          await expect(fixture.service.reconcile(dispatch)).resolves.toEqual({
            prepareId: intent.id,
            chainId: intent.chainId,
            status: "SEND_IN_PROGRESS",
            retryAfterSeconds: 1
          });
          assertNoFixtureReplay(fixture);
          expect(fixture.mocks.workerRequest).toHaveBeenCalledTimes(1);
          expect(fixture.mocks.workerRequest?.mock.calls[0]?.[0]).toMatchObject({ method: "getDispatch" });
        }
      );

      it.each(["FAILED", "UNKNOWN"] as const)("blocks %s without journal or retry access", async (state) => {
        const intent = fixtureIntent(operation);
        const dispatch = fixtureDispatch(intent, { state, lastErrorCode: "DISPATCH_INTEGRITY_ERROR" });
        const fixture = createFixture({
          intent,
          wallet: fixtureWallet(intent),
          dependencies: { approvalEventRepository: fixtureApprovalRepository(intent) }
        });

        await expect(fixture.service.reconcile(dispatch)).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR",
          retriable: false
        });
        assertNoFixtureReplay(fixture);
        expect(fixture.mocks.transition).not.toHaveBeenCalled();
        expect(fixture.mocks.workerRequest).not.toHaveBeenCalled();
      });

      it.each([
        ["walletId", "wallet_other"],
        ["walletType", "CA"],
        ["chainId", operation === "DAO_CREATE" ? "AELF" : "tDVV"],
        ["payloadHash", "e".repeat(64)],
        ["workerDispatchRef", "dispatch_other"]
      ] as const)("rejects immutable dispatch %s drift before journal access", async (field, value) => {
        const intent = fixtureIntent(operation);
        const dispatch = fixtureDispatch(intent, { [field]: value });
        const fixture = createFixture({
          intent,
          wallet: fixtureWallet(intent),
          dependencies: { approvalEventRepository: fixtureApprovalRepository(intent) }
        });

        await expect(fixture.service.reconcile(dispatch)).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR",
          retriable: false
        });
        assertNoFixtureReplay(fixture);
        expect(fixture.mocks.workerRequest).not.toHaveBeenCalled();
      });

      it.each([
        ["owner", { approverNyxUserId: "nyx_other" }],
        ["intent", { txIntentId: "prepare_other" }],
        ["provider", { provider: "NYXID", channel: "NYXID" }],
        ["status", { status: "PENDING", approvedAt: null }]
      ] as const)("rejects LOCAL approval %s drift before journal access", async (_label, approvalOverride) => {
        const intent = fixtureIntent(operation);
        const dispatch = fixtureDispatch(intent);
        const fixture = createFixture({
          intent,
          wallet: fixtureWallet(intent),
          dependencies: {
            approvalEventRepository: fixtureApprovalRepository(intent, approvalOverride)
          }
        });

        await expect(fixture.service.reconcile(dispatch)).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR",
          retriable: false
        });
        assertNoFixtureReplay(fixture);
        expect(fixture.mocks.workerRequest).not.toHaveBeenCalled();
      });

      it.each(["missing", "conflicting"] as const)(
        "quarantines a %s signed journal without replacement or submit",
        async (journal) => {
          const intent = fixtureIntent(operation);
          const dispatch = fixtureDispatch(intent, {
            state: "SIGNED",
            txId,
            signedDigest,
            signedAt: now.toISOString()
          });
          const worker = journal === "missing"
            ? failureWorker("DISPATCH_NOT_FOUND", false)
            : successWorker((request) => request.method === "getDispatch"
              ? successResponse(request, {
                  dispatchRef: dispatch.workerDispatchRef,
                  prepareId: dispatch.prepareId,
                  payloadHash: "c".repeat(64),
                  txId,
                  signedDigest,
                  state: "SIGNED"
                })
              : undefined);
          const fixture = createFixture({
            intent,
            wallet: fixtureWallet(intent),
            worker,
            dependencies: { approvalEventRepository: fixtureApprovalRepository(intent) }
          });

          await expect(fixture.service.reconcile(dispatch)).rejects.toMatchObject({
            code: "DISPATCH_INTEGRITY_ERROR",
            retriable: false
          });
          assertNoFixtureReplay(fixture);
          expect(fixture.mocks.transition).toHaveBeenCalledWith(
            dispatch.ownerNyxUserId,
            dispatch.prepareId,
            expect.objectContaining({ expectedStates: ["SIGNED"], state: "UNKNOWN" })
          );
          expect(fixture.mocks.workerRequest).toHaveBeenCalledTimes(1);
          expect(fixture.mocks.workerRequest?.mock.calls[0]?.[0]).toMatchObject({ method: "getDispatch" });
        }
      );
    }
  );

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
  const recoverSubmittedDispatch = vi.fn(async (input: {
    txId: string;
    signedDigest: string;
    intentStatus: "SENT" | "TX_PENDING";
  }) => ({
    dispatch: {
      ...claim.dispatch,
      state: "SUBMITTED" as const,
      txId: input.txId,
      signedDigest: input.signedDigest,
      signedAt: now.toISOString(),
      submittedAt: now.toISOString()
    },
    intent: {
      ...(intent ?? baseIntent()),
      status: input.intentStatus,
      txId: input.txId
    }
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
    markDispatchSubmitted,
    recoverSubmittedDispatch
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
      recoverSubmittedDispatch,
      transition,
      workerRequest: worker?.request as ReturnType<typeof vi.fn> | undefined
    }
  };
}

function assertNoFixtureReplay(fixture: ReturnType<typeof createFixture>): void {
  expect(fixture.mocks.claimDispatch).not.toHaveBeenCalled();
  expect(fixture.mocks.consumeCaSessionAndClaimDispatch).not.toHaveBeenCalled();
  expect(fixture.mocks.markDispatchSigned).not.toHaveBeenCalled();
  expect(fixture.mocks.markDispatchSubmitted).not.toHaveBeenCalled();
  const workerMethods = fixture.mocks.workerRequest?.mock.calls.map(([request]) =>
    (request as WorkerRequestFor<WorkerMethod>).method
  ) ?? [];
  expect(workerMethods).not.toContain("prepareDispatch");
  expect(workerMethods).not.toContain("submitDispatch");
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

function fixtureIntent(operation: "DAO_CREATE" | "NFT_SEED_PAYMENT_APPROVE"): TxIntent {
  const isDao = operation === "DAO_CREATE";
  const chainId = isDao ? "tDVV" : "AELF";
  const workflowStage = isDao ? "TARGET" : "PREREQUISITE";
  const contractInput: PublicJsonObject = isDao ? {
    metadata: { name: "Nyx Recovery Fixture DAO" },
    governanceToken: "NYXGOV",
    governanceMechanism: 0,
    isTreasuryNeeded: false,
    isNetworkDao: false
  } : {
    symbol: "ELF",
    spender: "ELF_SYMBOL_REGISTER_AELF",
    amount: "200000000"
  };
  const typedRequestDigest = hashPublic(contractInput);
  const domainPayload: PublicJsonObject = isDao ? {
    contract: "ELF_DAO_tDVV",
    method: "CreateDAO",
    contractInput,
    typedRequestDigest,
    packedInputDigest: hashText("synthetic-packed-dao-input")
  } : {
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    contract: "ELF_MULTI_TOKEN_AELF",
    method: "Approve",
    contractInput,
    symbol: "ELF",
    spender: "ELF_SYMBOL_REGISTER_AELF",
    amountRaw: "200000000",
    maxAmountRaw: "200000000"
  };
  const providerSnapshot = isDao
    ? createProviderSnapshot({
        provider: "tomorrowdao",
        packageVersion: "fixture",
        chainId,
        contracts: { dao: "ELF_DAO_tDVV" },
        observedAt: now.toISOString(),
        expiresAt: "2031-01-01T00:00:00.000Z",
        simulation: {
          chainId,
          contractAddress: "ELF_DAO_tDVV",
          methodName: "CreateDAO",
          paramsDigest: typedRequestDigest,
          typedRequestDigest,
          packedInputDigest: domainPayload.packedInputDigest
        }
      })
    : createProviderSnapshot({
        provider: "eforest",
        packageVersion: "fixture",
        chainId,
        contracts: {
          multiToken: "ELF_MULTI_TOKEN_AELF",
          symbolRegister: "ELF_SYMBOL_REGISTER_AELF",
          tokenAdapter: "ELF_TOKEN_ADAPTER_AELF"
        },
        observedAt: now.toISOString(),
        expiresAt: "2031-01-01T00:00:00.000Z",
        quote: {
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          symbol: "NYXART-0",
          available: true,
          priceSymbol: "ELF",
          priceRaw: "200000000",
          quotedAt: now.toISOString(),
          expiresAt: "2031-01-01T00:00:00.000Z",
          contractSetHash: "d".repeat(64)
        },
        simulation: {
          chainId,
          contractAddress: "ELF_MULTI_TOKEN_AELF",
          methodName: "Approve",
          paramsDigest: typedRequestDigest
        }
      });
  const metadata = buildDomainIntentMetadata({
    kind: operation,
    chainId,
    workflowId: `workflow_${operation.toLowerCase()}`,
    workflowStage,
    payload: domainPayload,
    summary: { action: operation },
    providerSnapshot
  });
  return {
    ...baseIntent(),
    id: `prepare_${operation.toLowerCase()}`,
    ownerNyxUserId: "nyx_fixture_recovery",
    walletId: "wallet_fixture_recovery",
    operation,
    fromAddress: isDao ? "ELF_FIXTURE_RECOVERY_tDVV" : "ELF_FIXTURE_RECOVERY_AELF",
    toAddress: isDao ? "ELF_DAO_tDVV" : "ELF_MULTI_TOKEN_AELF",
    symbol: isDao ? null : "ELF",
    humanAmount: null,
    rawAmount: null,
    idempotencyKey: `fixture-recovery-${operation.toLowerCase()}`,
    riskLevel: "HIGH",
    approvalId: `approval_${operation.toLowerCase()}`,
    ...metadata
  };
}

function fixtureWallet(intent: TxIntent): WalletProfile {
  return baseWallet({
    id: intent.walletId,
    ownerNyxUserId: intent.ownerNyxUserId,
    baseAddress: "FIXTURE_RECOVERY",
    aelfAddress: "ELF_FIXTURE_RECOVERY_AELF",
    tdvvAddress: "ELF_FIXTURE_RECOVERY_tDVV",
    storageRef: "fixture_recovery_wallet_ref"
  });
}

function fixtureDispatch(intent: TxIntent, overrides: Partial<TxDispatch> = {}): TxDispatch {
  return baseDispatch({
    prepareId: intent.id,
    ownerNyxUserId: intent.ownerNyxUserId,
    walletId: intent.walletId,
    operation: intent.operation as TxDispatch["operation"],
    chainId: intent.chainId,
    payloadHash: intent.payloadHash,
    workerDispatchRef: createWorkerDispatchRef(intent.ownerNyxUserId, intent.id),
    ...overrides
  });
}

function fixtureApprovalRepository(
  intent: TxIntent,
  overrides: Record<string, unknown> = {}
): ApprovalEventRepository {
  return {
    getById: vi.fn(async () => ({
      id: intent.approvalId,
      txIntentId: intent.id,
      approverNyxUserId: intent.ownerNyxUserId,
      provider: "LOCAL",
      channel: "LOCAL",
      status: "APPROVED",
      approvedAt: now.toISOString(),
      deniedAt: null,
      expiresAt: intent.expiresAt,
      createdAt: now.toISOString(),
      ...overrides
    }))
  } as unknown as ApprovalEventRepository;
}

function fixtureJournalWorker(
  dispatch: TxDispatch,
  state: "SIGNED" | "SUBMITTED" = "SIGNED"
): ProviderWorkerRpc {
  return successWorker((request) => request.method === "getDispatch"
    ? successResponse(request, fixtureJournalResult(dispatch, state))
    : undefined);
}

function fixtureJournalResult(dispatch: TxDispatch, state: "SIGNED" | "SUBMITTED") {
  return {
    dispatchRef: dispatch.workerDispatchRef,
    prepareId: dispatch.prepareId,
    payloadHash: dispatch.payloadHash,
    operation: dispatch.operation,
    chainId: dispatch.chainId,
    txId,
    signedDigest,
    state
  };
}

function hashPublic(value: PublicJsonObject): string {
  return hashText(canonicalizePublicJson(value));
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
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
