import { randomUUID } from "node:crypto";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type RecoveredDispatchResult,
  type WorkerMethod,
  type WorkerPayloadFor,
  type WorkerRequestFor,
  type WorkerResultFor
} from "../adapters/provider-worker-contract.js";
import {
  DispatchIntegrityError,
  assertDispatchInvariants,
  assertFixtureDispatchEnabled,
  assertIntentPayloadHash,
  assertPreparedDispatchMatches,
  assertRecoveredDispatchMatches,
  assertSubmittedDispatchMatches,
  buildImmutableDispatchPayload,
  createWorkerDispatchRef,
  isNftSeedFixtureDispatch,
  isDispatchOperation,
  type DispatchFailpoint
} from "../domain/tx-dispatch.js";
import type { TxDispatch, TxDispatchRepository } from "../db/repositories/tx-dispatch-repository.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { ApprovalEvent, ApprovalEventRepository } from "../db/repositories/approval-event-repository.js";
import type { ExternalApprovalDeliveryRepository } from "../db/repositories/external-approval-delivery-repository.js";
import type { TxDispatchOperation, TxIntentStatus } from "../db/schema.js";
import type { FixtureOperationFoundationConfig } from "../config/domain-providers.js";
import {
  AtomicPersistenceError,
  type GatewayUnitOfWork
} from "../db/unit-of-work.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { ApprovalProviderError, type ApprovalProviderErrorCode } from "../domain/approval-provider.js";
import {
  assertExternalApprovalDelivery,
  type ExternalApprovalDelivery
} from "../domain/external-approval.js";
import type { ApprovalCoordinatorOutcome } from "./approval-coordinator.js";
import { mapApprovalProviderError } from "./domain-intent-service.js";
import type { SendInProgressPublic } from "./production-closure-types.js";

export type { DispatchFailpoint } from "../domain/tx-dispatch.js";

export interface DispatchCompletedResult {
  prepareId: string;
  txId?: string;
  status: Extract<TxIntentStatus, "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED">;
  chainId: "AELF" | "tDVV";
}

export type DispatchPublicResult = DispatchCompletedResult | SendInProgressPublic;

export interface DispatchServiceDependencies {
  unitOfWork: GatewayUnitOfWork;
  txIntentRepository: TxIntentRepository;
  approvalEventRepository?: ApprovalEventRepository;
  externalApprovalDeliveryRepository?: ExternalApprovalDeliveryRepository;
  approvalDecisionRefresher?: Readonly<{
    refreshDecisionForSend(delivery: ExternalApprovalDelivery): Promise<ApprovalCoordinatorOutcome>;
  }>;
  walletRepository: WalletProfileRepository;
  txDispatchRepository: TxDispatchRepository;
  worker?: ProviderWorkerRpc;
  resolveCaSession?(input: {
    ownerNyxUserId: string;
    prepareId: string;
    walletId: string;
    chainId: "AELF" | "tDVV";
    payloadHash: string;
  }): Promise<{ sessionId: string; workerSessionRef: string } | undefined>;
}

export interface DispatchServiceOptions {
  now?: () => Date;
  retryAfterSeconds?: number;
  requestIdFactory?: () => string;
  traceIdFactory?: () => string;
  onFailpoint?(point: DispatchFailpoint): void | Promise<void>;
  fixtureOperationConfig?: FixtureOperationFoundationConfig;
}

interface DispatchContext {
  intent: TxIntent;
  wallet: WalletProfile;
  operation: TxDispatchOperation;
  immutablePayload: Readonly<Record<string, unknown>>;
  caSessionRef?: string;
}

class WorkerDispatchError extends Error {
  constructor(
    readonly code: string,
    readonly retriable: boolean
  ) {
    super(code);
    this.name = "WorkerDispatchError";
  }
}

export class DispatchService {
  private readonly inFlight = new Map<string, Promise<DispatchPublicResult>>();
  private readonly retryAfterSeconds: number;

  constructor(
    private readonly dependencies: DispatchServiceDependencies,
    private readonly options: DispatchServiceOptions = {}
  ) {
    const retryAfterSeconds = options.retryAfterSeconds ?? 1;
    if (!Number.isInteger(retryAfterSeconds) || retryAfterSeconds < 1 || retryAfterSeconds > 3_600) {
      throw new Error("Dispatch retryAfterSeconds must be an integer between 1 and 3600");
    }
    this.retryAfterSeconds = retryAfterSeconds;
  }

  async dispatch(
    ownerNyxUserId: string,
    prepareId: string,
    expectedOperation: TxDispatchOperation
  ): Promise<DispatchPublicResult> {
    const owner = normalizeRequired("ownerNyxUserId", ownerNyxUserId);
    const id = normalizeRequired("prepareId", prepareId);
    const key = `${owner}\0${id}\0${expectedOperation}`;
    if (this.inFlight.has(key)) {
      const context = await this.loadContext(owner, id, expectedOperation);
      const terminal = toCompletedResult(context.intent);
      if (terminal !== undefined) {
        return terminal;
      }
      return this.toInProgress(context.intent);
    }

    const execution = this.loadAuthorizeAndExecute(owner, id, expectedOperation);
    this.inFlight.set(key, execution);
    try {
      return await execution;
    } finally {
      if (this.inFlight.get(key) === execution) {
        this.inFlight.delete(key);
      }
    }
  }

  private async loadAuthorizeAndExecute(
    ownerNyxUserId: string,
    prepareId: string,
    expectedOperation: TxDispatchOperation
  ): Promise<DispatchPublicResult> {
    const context = await this.loadContext(ownerNyxUserId, prepareId, expectedOperation);
    const terminal = toCompletedResult(context.intent);
    return terminal ?? await this.authorizeAndExecute(context);
  }

  async reconcile(dispatch: TxDispatch): Promise<DispatchPublicResult> {
    if (!isDispatchOperation(dispatch.operation)) {
      throw this.integrityError();
    }
    const fixtureCandidate = isFixtureReconciliationCandidate(dispatch.operation);
    const context = await this.loadContext(
      dispatch.ownerNyxUserId,
      dispatch.prepareId,
      dispatch.operation,
      fixtureCandidate ? "RECOVERY" : "SEND"
    );
    if (isFixtureDispatchContext(context)) {
      return await this.reconcileExistingFixture(context, dispatch);
    }
    return await this.execute(context, true);
  }

  private async authorizeAndExecute(context: DispatchContext): Promise<DispatchPublicResult> {
    return await this.execute(await this.authorizeForSend(context));
  }

  private async loadContext(
    ownerNyxUserId: string,
    prepareId: string,
    expectedOperation: TxDispatchOperation,
    policy: "SEND" | "RECOVERY" = "SEND"
  ): Promise<DispatchContext> {
    const owner = normalizeRequired("ownerNyxUserId", ownerNyxUserId);
    const id = normalizeRequired("prepareId", prepareId);
    let intent = await this.dependencies.txIntentRepository.getByOwner(owner, id);
    if (intent === undefined) {
      throw new GatewayHttpError("Prepared transaction was not found for NyxID owner", {
        code: notFoundCode(expectedOperation),
        statusCode: 404,
        retriable: false
      });
    }
    if (intent.operation !== expectedOperation) {
      throw new GatewayHttpError("Send route does not match the prepared transaction operation", {
        code: "UNSUPPORTED_OPERATION",
        statusCode: 400,
        retriable: false
      });
    }

    const wallet = await this.dependencies.walletRepository.getByOwner(owner, intent.walletId);
    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    try {
      const immutablePayload = buildImmutableDispatchPayload(intent);
      assertIntentPayloadHash(intent, immutablePayload);
      if (policy === "SEND") {
        assertFixtureDispatchEnabled(intent, immutablePayload, this.options.fixtureOperationConfig);
      }
      return { intent, wallet, operation: expectedOperation, immutablePayload };
    } catch (error) {
      if (error instanceof DispatchIntegrityError) {
        if (policy === "RECOVERY") {
          throw this.integrityError();
        }
        throw new GatewayHttpError(error.message, {
          code: "PAYLOAD_MISMATCH",
          statusCode: 403,
          retriable: false
        });
      }
      throw error;
    }
  }

  private async reconcileExistingFixture(
    context: DispatchContext,
    dispatch: TxDispatch
  ): Promise<DispatchPublicResult> {
    try {
      assertDispatchContextBinding(context, dispatch);
      await this.assertFixtureRecoveryApproval(context);

      if (dispatch.state === "SUBMITTED") {
        const latest = await this.requireIntent(context.intent.ownerNyxUserId, context.intent.id);
        const terminal = toCompletedResult(latest);
        if (terminal === undefined || terminal.txId !== dispatch.txId) {
          throw new DispatchIntegrityError();
        }
        return terminal;
      }
      if (dispatch.state === "FAILED" || dispatch.state === "UNKNOWN") {
        throw new DispatchIntegrityError();
      }

      const recoveredJournal = await this.getWorkerDispatch(dispatch, false);
      if (recoveredJournal === undefined) {
        throw new DispatchIntegrityError();
      }
      if (recoveredJournal.state !== "SUBMITTED") {
        return this.toInProgress(context.intent);
      }
      const recovered = await this.dependencies.unitOfWork.recoverSubmittedDispatch({
        ownerNyxUserId: dispatch.ownerNyxUserId,
        prepareId: dispatch.prepareId,
        operation: recoveredJournal.operation,
        chainId: recoveredJournal.chainId,
        payloadHash: recoveredJournal.payloadHash,
        workerDispatchRef: recoveredJournal.dispatchRef,
        txId: recoveredJournal.txId,
        signedDigest: recoveredJournal.signedDigest,
        intentStatus: "SENT"
      });
      assertDispatchInvariants(recovered.dispatch);
      const terminal = toCompletedResult(recovered.intent);
      if (terminal === undefined || terminal.txId !== recovered.dispatch.txId) {
        throw new DispatchIntegrityError();
      }
      return terminal;
    } catch (error) {
      if (
        error instanceof DispatchIntegrityError ||
        (error instanceof AtomicPersistenceError && error.code === "DISPATCH_INTEGRITY_ERROR") ||
        (error instanceof WorkerDispatchError && error.code === "DISPATCH_INTEGRITY_ERROR")
      ) {
        await this.markUnknown(dispatch);
        throw this.integrityError();
      }
      if (error instanceof WorkerDispatchError) {
        throw mapWorkerError(error);
      }
      if (error instanceof AtomicPersistenceError) {
        throw mapAtomicPersistenceError(error);
      }
      throw error;
    }
  }

  private async assertFixtureRecoveryApproval(context: DispatchContext): Promise<void> {
    const repository = this.dependencies.approvalEventRepository;
    if (repository === undefined || context.intent.approvalId === null) {
      throw new DispatchIntegrityError("Fixture recovery approval is missing");
    }
    const approval = await repository.getById(context.intent.approvalId);
    if (
      approval === undefined ||
      approval.id !== context.intent.approvalId ||
      approval.txIntentId !== context.intent.id ||
      approval.approverNyxUserId !== context.intent.ownerNyxUserId ||
      approval.provider !== "LOCAL" ||
      approval.status !== "APPROVED"
    ) {
      throw new DispatchIntegrityError("Fixture recovery approval binding is invalid");
    }
  }

  private async authorizeForSend(context: DispatchContext): Promise<DispatchContext> {
    const approvalRepository = this.dependencies.approvalEventRepository;
    const fixtureDispatch = isFixtureDispatchContext(context);
    if (approvalRepository === undefined) {
      if (fixtureDispatch) {
        throw approvalRequired();
      }
      return await this.authorizeLegacyLocalContext(context);
    }
    if (context.intent.approvalId === null) {
      throw approvalRequired();
    }
    const approval = await approvalRepository.getById(context.intent.approvalId);
    assertApprovalBinding(context.intent, approval);
    if (
      fixtureDispatch &&
      approval.provider !== "LOCAL"
    ) {
      throw approvalRequired();
    }
    if (approval.provider === "LOCAL") {
      return await this.authorizeLocalContext(context, approval);
    }
    return await this.authorizeNyxContext(context, approval);
  }

  private async authorizeLegacyLocalContext(context: DispatchContext): Promise<DispatchContext> {
    if (context.intent.status === "PENDING_APPROVAL" && this.isExpired(context.intent.expiresAt)) {
      return await this.expireLocalApproval(context);
    }
    assertSendableStatus(context.intent.status);
    return context;
  }

  private async authorizeLocalContext(context: DispatchContext, approval: ApprovalEvent): Promise<DispatchContext> {
    if (context.intent.status === "PENDING_APPROVAL" && this.isExpired(context.intent.expiresAt)) {
      return await this.expireLocalApproval(context);
    }
    assertSendableStatus(context.intent.status);
    if (approval.status !== "APPROVED") {
      throw approvalRequired();
    }
    return context;
  }

  private async authorizeNyxContext(context: DispatchContext, approval: ApprovalEvent): Promise<DispatchContext> {
    if (context.intent.status === "DENIED") {
      throw providerGatewayError("APPROVAL_REJECTED");
    }
    if (context.intent.status === "EXPIRED") {
      throw providerGatewayError("APPROVAL_EXPIRED");
    }
    const deliveryRepository = this.dependencies.externalApprovalDeliveryRepository;
    const refresher = this.dependencies.approvalDecisionRefresher;
    if (deliveryRepository === undefined || refresher === undefined) {
      throw providerGatewayError("APPROVAL_PROVIDER_UNAVAILABLE");
    }
    const delivery = await deliveryRepository.getByApproval(context.intent.ownerNyxUserId, approval.id);
    assertNyxBinding(context.intent, approval, delivery);
    assertNyxDeliveryRefreshable(delivery);
    const outcome = await refresher.refreshDecisionForSend(delivery);
    if (outcome.outcome !== "APPROVED") {
      throw mapRefreshOutcome(outcome);
    }

    const reloaded = await this.loadContext(context.intent.ownerNyxUserId, context.intent.id, context.operation);
    const reloadedApproval = await this.dependencies.approvalEventRepository?.getById(approval.id);
    const reloadedDelivery = await deliveryRepository.getByApproval(context.intent.ownerNyxUserId, approval.id);
    assertApprovalBinding(reloaded.intent, reloadedApproval);
    assertNyxBinding(reloaded.intent, reloadedApproval, reloadedDelivery);
    assertNyxDeliveryRefreshable(reloadedDelivery);
    if (
      reloaded.intent.status !== "APPROVED" ||
      reloadedApproval.status !== "APPROVED" ||
      reloadedDelivery.externalDecision !== "APPROVED"
    ) {
      throw providerGatewayError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
    }
    const effectiveExpiry = Math.min(
      Date.parse(reloaded.intent.expiresAt),
      Date.parse(reloadedDelivery.externalExpiresAt ?? "")
    );
    if (!Number.isFinite(effectiveExpiry) || this.now().getTime() >= effectiveExpiry) {
      throw providerGatewayError("APPROVAL_EXPIRED");
    }
    return reloaded;
  }

  private async expireLocalApproval(context: DispatchContext): Promise<DispatchContext> {
    if (context.intent.approvalId === null) {
      throw approvalRequired();
    }
    try {
      const expired = await this.dependencies.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: context.intent.ownerNyxUserId,
        approvalId: context.intent.approvalId,
        decision: "EXPIRE",
        decidedAt: this.now()
      });
      assertSendableStatus(expired.intent.status);
      return { ...context, intent: expired.intent };
    } catch (error) {
      throw mapAtomicPersistenceError(error);
    }
  }

  private async execute(context: DispatchContext, reconciliation = false): Promise<DispatchPublicResult> {
    let dispatch: TxDispatch | undefined;
    try {
      const claimInput = {
        prepareId: context.intent.id,
        ownerNyxUserId: context.intent.ownerNyxUserId,
        walletId: context.wallet.id,
        walletType: context.wallet.walletType,
        operation: context.operation,
        chainId: context.intent.chainId,
        payloadHash: context.intent.payloadHash,
        workerDispatchRef: createWorkerDispatchRef(context.intent.ownerNyxUserId, context.intent.id),
        claimedAt: this.now(),
        updatedAt: this.now()
      } as const;
      let claimOutcome: "CLAIMED" | "EXISTING";
      try {
        const claimed = await this.dependencies.unitOfWork.claimDispatch(claimInput);
        dispatch = claimed.dispatch;
        claimOutcome = claimed.outcome;
      } catch (error) {
        if (
          !(error instanceof AtomicPersistenceError) ||
          error.code !== "CA_AUTH_REQUIRED" ||
          context.wallet.walletType !== "CA"
        ) {
          throw error;
        }
        const caSession = await this.dependencies.resolveCaSession?.({
          ownerNyxUserId: context.intent.ownerNyxUserId,
          prepareId: context.intent.id,
          walletId: context.wallet.id,
          chainId: context.intent.chainId,
          payloadHash: context.intent.payloadHash
        });
        if (caSession === undefined) {
          throw error;
        }
        const claimed = await this.dependencies.unitOfWork.consumeCaSessionAndClaimDispatch({
          ...claimInput,
          caSessionId: caSession.sessionId
        });
        dispatch = claimed.dispatch;
        claimOutcome = claimed.outcome;
        if (claimed.session.providerSessionRef !== caSession.workerSessionRef) {
          throw new DispatchIntegrityError("CA worker session reference does not match persisted authorization");
        }
        context.caSessionRef = claimed.session.providerSessionRef;
      }
      assertDispatchInvariants(dispatch);
      if (claimOutcome === "CLAIMED") {
        await this.failpoint("after-claim");
      }
      if (dispatch.state === "FAILED" || dispatch.state === "UNKNOWN") {
        throw new DispatchIntegrityError();
      }
      if (
        reconciliation &&
        context.wallet.walletType === "CA" &&
        context.caSessionRef === undefined
      ) {
        const caSession = await this.dependencies.resolveCaSession?.({
          ownerNyxUserId: context.intent.ownerNyxUserId,
          prepareId: context.intent.id,
          walletId: context.wallet.id,
          chainId: context.intent.chainId,
          payloadHash: context.intent.payloadHash
        });
        if (caSession !== undefined) {
          context.caSessionRef = caSession.workerSessionRef;
        }
      }
      if (claimOutcome === "EXISTING" && !reconciliation) {
        return this.toInProgress(context.intent);
      }

      return await this.resume(context, dispatch, claimOutcome === "CLAIMED", reconciliation);
    } catch (error) {
      if (
        error instanceof DispatchIntegrityError ||
        (error instanceof AtomicPersistenceError && error.code === "DISPATCH_INTEGRITY_ERROR") ||
        (error instanceof WorkerDispatchError && error.code === "DISPATCH_INTEGRITY_ERROR")
      ) {
        if (dispatch !== undefined) {
          await this.markUnknown(dispatch);
        }
        throw this.integrityError();
      }
      if (error instanceof AtomicPersistenceError) {
        throw mapAtomicPersistenceError(error);
      }
      if (error instanceof WorkerDispatchError) {
        throw mapWorkerError(error);
      }
      throw error;
    }
  }

  private async resume(
    context: DispatchContext,
    persisted: TxDispatch,
    newlyClaimed: boolean,
    allowClaimedJournalRecovery: boolean
  ): Promise<DispatchCompletedResult> {
    if (persisted.state === "SUBMITTED") {
      const latest = await this.requireIntent(context.intent.ownerNyxUserId, context.intent.id);
      const terminal = toCompletedResult(latest);
      if (terminal === undefined || terminal.txId !== persisted.txId) {
        throw new DispatchIntegrityError();
      }
      return terminal;
    }
    if (persisted.state === "FAILED" || persisted.state === "UNKNOWN") {
      throw new DispatchIntegrityError();
    }

    let prepared: PreparedDispatchResult | undefined;
    if (!newlyClaimed) {
      prepared = await this.getWorkerDispatch(persisted, allowClaimedJournalRecovery);
    }
    if (prepared === undefined) {
      prepared = await this.prepareWorkerDispatch(context, persisted);
      await this.failpoint("after-worker-prepare");
    }
    assertPreparedDispatchMatches(persisted, prepared);

    const signed = await this.dependencies.unitOfWork.markDispatchSigned({
      ownerNyxUserId: persisted.ownerNyxUserId,
      prepareId: persisted.prepareId,
      txId: prepared.txId,
      signedDigest: prepared.signedDigest,
      signedAt: this.now()
    });
    assertDispatchInvariants(signed);
    await this.failpoint("after-signed-persistence");

    if (prepared.state !== "SUBMITTED") {
      const submitted = await this.request("submitDispatch", {
        dispatchRef: signed.workerDispatchRef,
        prepareId: signed.prepareId,
        payloadHash: signed.payloadHash,
        txId: prepared.txId,
        signedDigest: prepared.signedDigest
      });
      assertSubmittedDispatchMatches(signed, submitted);
      await this.failpoint("after-submit");
    }
    await this.failpoint("before-final-db-update");

    const finalized = await this.dependencies.unitOfWork.markDispatchSubmitted({
      ownerNyxUserId: signed.ownerNyxUserId,
      prepareId: signed.prepareId,
      txId: prepared.txId,
      signedDigest: prepared.signedDigest,
      intentStatus: "SENT",
      submittedAt: this.now()
    });
    assertDispatchInvariants(finalized.dispatch);
    const result = toCompletedResult(finalized.intent);
    if (result === undefined) {
      throw new DispatchIntegrityError();
    }
    return result;
  }

  private async getWorkerDispatch(
    dispatch: TxDispatch,
    allowClaimedJournalRecovery: boolean
  ): Promise<RecoveredDispatchResult | undefined> {
    try {
      const prepared = await this.request("getDispatch", { dispatchRef: dispatch.workerDispatchRef });
      assertRecoveredDispatchMatches(dispatch, prepared);
      return prepared;
    } catch (error) {
      if (
        error instanceof WorkerDispatchError &&
        error.code === "DISPATCH_NOT_FOUND" &&
        dispatch.state === "CLAIMED" &&
        allowClaimedJournalRecovery
      ) {
        return undefined;
      }
      if (error instanceof WorkerDispatchError && error.code === "DISPATCH_NOT_FOUND") {
        throw new DispatchIntegrityError("Persisted dispatch claim has no matching worker journal");
      }
      throw error;
    }
  }

  private async prepareWorkerDispatch(context: DispatchContext, dispatch: TxDispatch): Promise<PreparedDispatchResult> {
    return await this.request("prepareDispatch", {
      dispatchRef: dispatch.workerDispatchRef,
      prepareId: dispatch.prepareId,
      payloadHash: dispatch.payloadHash,
      walletType: dispatch.walletType,
      walletRef: toWorkerWalletRef(context.wallet.storageRef, context.wallet.walletType),
      operation: dispatch.operation,
      chainId: dispatch.chainId,
      immutablePayload: context.immutablePayload,
      ...(context.caSessionRef === undefined ? {} : { caSessionRef: context.caSessionRef })
    });
  }

  private async request<M extends WorkerMethod>(method: M, payload: WorkerPayloadFor<M>): Promise<WorkerResultFor<M>> {
    const worker = this.dependencies.worker;
    if (worker === undefined) {
      throw new WorkerDispatchError("WORKER_UNAVAILABLE", true);
    }
    const request = {
      version: providerWorkerProtocolVersion,
      requestId: normalizeRpcIdentifier(this.options.requestIdFactory?.() ?? `req_${randomUUID()}`),
      traceId: normalizeRpcIdentifier(this.options.traceIdFactory?.() ?? `dispatch_${randomUUID()}`),
      method,
      payload
    } as WorkerRequestFor<M>;
    let response;
    try {
      response = await worker.request(request);
    } catch {
      throw new WorkerDispatchError("WORKER_UNAVAILABLE", true);
    }
    if (!response.ok) {
      throw new WorkerDispatchError(response.error.code, response.error.retriable);
    }
    return response.result;
  }

  private async markUnknown(dispatch: TxDispatch): Promise<void> {
    if (dispatch.state !== "CLAIMED" && dispatch.state !== "SIGNED") {
      return;
    }
    const transition = await this.dependencies.txDispatchRepository.transition(
      dispatch.ownerNyxUserId,
      dispatch.prepareId,
      {
        expectedStates: [dispatch.state],
        state: "UNKNOWN",
        lastErrorCode: "DISPATCH_INTEGRITY_ERROR",
        updatedAt: this.now()
      }
    );
    if (transition.outcome === "UPDATED") {
      assertDispatchInvariants(transition.dispatch);
    }
  }

  private async requireIntent(ownerNyxUserId: string, prepareId: string): Promise<TxIntent> {
    const intent = await this.dependencies.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);
    if (intent === undefined) {
      throw new DispatchIntegrityError();
    }
    return intent;
  }

  private toInProgress(intent: TxIntent): SendInProgressPublic {
    return {
      prepareId: intent.id,
      chainId: intent.chainId,
      status: "SEND_IN_PROGRESS",
      retryAfterSeconds: this.retryAfterSeconds
    };
  }

  private integrityError(): GatewayHttpError {
    return new GatewayHttpError("Transaction dispatch integrity validation failed", {
      code: "DISPATCH_INTEGRITY_ERROR",
      statusCode: 409,
      retriable: false
    });
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private isExpired(value: string): boolean {
    return this.now().getTime() >= new Date(value).getTime();
  }

  private async failpoint(point: DispatchFailpoint): Promise<void> {
    await this.options.onFailpoint?.(point);
  }
}

const workerWalletRefPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

function toWorkerWalletRef(storageRef: string, walletType: "EOA" | "CA"): string {
  if (workerWalletRefPattern.test(storageRef)) {
    return storageRef;
  }
  try {
    const url = new URL(storageRef);
    const expectedProtocol = walletType === "EOA" ? "portkey-eoa:" : "portkey-ca:";
    if (
      url.protocol !== expectedProtocol ||
      url.host !== "wallets" ||
      url.username !== "" ||
      url.password !== "" ||
      url.port !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      throw new Error("unexpected wallet reference");
    }
    const walletRef = url.pathname.replace(/^\/+|\/+$/gu, "");
    if (!workerWalletRefPattern.test(walletRef)) {
      throw new Error("invalid wallet reference");
    }
    return walletRef;
  } catch {
    throw new DispatchIntegrityError("Wallet storage reference cannot cross the worker boundary");
  }
}

export function mapAtomicPersistenceError(error: unknown): GatewayHttpError {
  if (!(error instanceof AtomicPersistenceError)) {
    if (error instanceof GatewayHttpError) {
      return error;
    }
    throw error;
  }
  const statusCode = error.code === "PERSISTED_RESOURCE_NOT_FOUND" ? 404 : 409;
  return new GatewayHttpError(publicAtomicMessage(error.code), {
    code: error.code,
    statusCode,
    retriable: false
  });
}

function publicAtomicMessage(code: AtomicPersistenceError["code"]): string {
  const messages: Record<AtomicPersistenceError["code"], string> = {
    INVALID_ATOMIC_INPUT: "Atomic persistence input is invalid",
    PERSISTED_RESOURCE_NOT_FOUND: "Persisted resource was not found",
    IDEMPOTENCY_PAYLOAD_MISMATCH: "Idempotency key is bound to a different payload",
    APPROVAL_ALREADY_DECIDED: "Approval is already decided",
    INVALID_STATE_TRANSITION: "Persisted state transition is invalid",
    ATOMIC_STATE_CONFLICT: "Persisted state changed concurrently",
    WALLET_PROVISION_CONFLICT: "Wallet provision conflicts with persisted state",
    DISPATCH_INTEGRITY_ERROR: "Transaction dispatch integrity validation failed",
    CA_AUTH_REQUIRED: "READY CA authorization is required"
  };
  return messages[code];
}

function mapWorkerError(error: WorkerDispatchError): GatewayHttpError {
  if (error.code === "CA_AUTH_REQUIRED" || error.code === "CA_AUTH_INVALID") {
    return new GatewayHttpError("CA authorization is required for this dispatch", {
      code: "CA_AUTH_REQUIRED",
      statusCode: 409,
      retriable: false
    });
  }
  return new GatewayHttpError("Provider worker is unavailable for durable dispatch", {
    code: error.code === "DISPATCH_NOT_FOUND" ? "DISPATCH_RECOVERY_REQUIRED" : "PROVIDER_WORKER_UNAVAILABLE",
    statusCode: error.retriable ? 503 : 502,
    retriable: error.retriable
  });
}

function assertApprovalBinding(intent: TxIntent, approval: ApprovalEvent | undefined): asserts approval is ApprovalEvent {
  if (
    approval === undefined ||
    approval.id !== intent.approvalId ||
    approval.txIntentId !== intent.id ||
    approval.approverNyxUserId !== intent.ownerNyxUserId
  ) {
    throw providerGatewayError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
  }
}

function assertNyxBinding(
  intent: TxIntent,
  approval: ApprovalEvent,
  delivery: ExternalApprovalDelivery | undefined
): asserts delivery is ExternalApprovalDelivery {
  try {
    if (approval.provider !== "NYXID" || delivery === undefined) {
      throw new Error("Nyx delivery is missing");
    }
    assertExternalApprovalDelivery(delivery);
    if (
      delivery.provider !== "NYXID" ||
      delivery.approvalId !== approval.id ||
      delivery.txIntentId !== intent.id ||
      delivery.ownerNyxUserId !== intent.ownerNyxUserId ||
      delivery.subjectType !== "TX_INTENT" ||
      delivery.subjectId !== intent.id ||
      delivery.toolCallId !== intent.id ||
      delivery.operation !== intent.operation ||
      delivery.payloadHash !== intent.payloadHash ||
      delivery.localExpiresAt !== intent.expiresAt ||
      approval.expiresAt !== intent.expiresAt
    ) {
      throw new Error("Nyx delivery binding mismatch");
    }
  } catch {
    throw providerGatewayError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
  }
}

function assertNyxDeliveryRefreshable(delivery: ExternalApprovalDelivery): void {
  if (delivery.status === "QUEUED" || delivery.status === "CLAIMED" || delivery.status === "RETRY_WAIT") {
    throw providerGatewayError("APPROVAL_DELIVERY_PENDING");
  }
  if (delivery.status === "AMBIGUOUS") {
    throw providerGatewayError("APPROVAL_DELIVERY_AMBIGUOUS");
  }
  if (delivery.status === "FAILED_TERMINAL") {
    throw providerGatewayError(toExternalProviderCode(delivery.lastErrorCode ?? undefined) ?? "APPROVAL_PROVIDER_PROTOCOL_ERROR");
  }
  if (delivery.externalDecision === "REJECTED") {
    throw providerGatewayError("APPROVAL_REJECTED");
  }
  if (delivery.externalDecision === "EXPIRED") {
    throw providerGatewayError("APPROVAL_EXPIRED");
  }
}

function mapRefreshOutcome(outcome: ApprovalCoordinatorOutcome): GatewayHttpError {
  if (outcome.outcome === "REJECTED") {
    return providerGatewayError("APPROVAL_REJECTED");
  }
  if (outcome.outcome === "EXPIRED") {
    return providerGatewayError("APPROVAL_EXPIRED");
  }
  if (outcome.outcome === "AMBIGUOUS") {
    return providerGatewayError("APPROVAL_DELIVERY_AMBIGUOUS");
  }
  if (outcome.outcome === "FAILED_TERMINAL") {
    const externalCode = toExternalProviderCode(outcome.errorCode);
    return providerGatewayError(externalCode ?? "APPROVAL_PROVIDER_PROTOCOL_ERROR");
  }
  if (outcome.outcome === "RETRY_SCHEDULED" && outcome.errorCode !== "NYX_DECISION_PENDING") {
    return providerGatewayError(
      outcome.errorCode === "NYX_STATUS_UNAVAILABLE"
        ? "APPROVAL_PROVIDER_UNAVAILABLE"
        : "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    );
  }
  if (outcome.outcome === "SKIPPED") {
    return providerGatewayError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
  }
  return providerGatewayError("APPROVAL_DELIVERY_PENDING");
}

function toExternalProviderCode(errorCode: string | undefined): ApprovalProviderErrorCode | undefined {
  if (
    errorCode === "APPROVAL_OWNER_MISMATCH" ||
    errorCode === "APPROVAL_SESSION_REQUIRED" ||
    errorCode === "APPROVAL_PUSH_NOT_READY" ||
    errorCode === "APPROVAL_PROVIDER_UNAVAILABLE"
  ) {
    return errorCode;
  }
  return undefined;
}

function providerGatewayError(code: ApprovalProviderErrorCode): GatewayHttpError {
  return mapApprovalProviderError(new ApprovalProviderError(code));
}

function approvalRequired(): GatewayHttpError {
  return new GatewayHttpError("Prepared transaction has no approved authorization", {
    code: "APPROVAL_REQUIRED",
    statusCode: 409,
    retriable: false
  });
}

function assertSendableStatus(status: TxIntentStatus): void {
  if (status === "PENDING_APPROVAL") {
    throw new GatewayHttpError("Prepared transaction is waiting for approval", {
      code: "APPROVAL_REQUIRED",
      statusCode: 409,
      retriable: false
    });
  }
  if (status === "DENIED") {
    throw new GatewayHttpError("Prepared transaction approval was denied", {
      code: "APPROVAL_DENIED",
      statusCode: 403,
      retriable: false
    });
  }
  if (status === "EXPIRED") {
    throw new GatewayHttpError("Prepared transaction approval is expired", {
      code: "APPROVAL_EXPIRED",
      statusCode: 403,
      retriable: false
    });
  }
  if (status !== "APPROVED" && !isTerminalIntentStatus(status)) {
    throw new GatewayHttpError("Prepared transaction is not sendable", {
      code: "INTENT_NOT_SENDABLE",
      statusCode: 403,
      retriable: false
    });
  }
}

function toCompletedResult(intent: TxIntent): DispatchCompletedResult | undefined {
  if (!isTerminalIntentStatus(intent.status)) {
    return undefined;
  }
  if (intent.status !== "FAILED" && intent.txId === null) {
    throw new DispatchIntegrityError("Terminal transaction intent has no transaction id");
  }
  return {
    prepareId: intent.id,
    ...(intent.txId === null ? {} : { txId: intent.txId }),
    status: intent.status,
    chainId: intent.chainId
  };
}

function isTerminalIntentStatus(
  status: TxIntentStatus
): status is Extract<TxIntentStatus, "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED"> {
  return status === "SENT" || status === "TX_PENDING" || status === "CONFIRMED" || status === "FAILED";
}

function isFixtureReconciliationCandidate(operation: TxDispatchOperation): boolean {
  return operation === "DAO_CREATE" ||
    operation === "NFT_SEED_PAYMENT_APPROVE" ||
    operation === "TOKEN_SEED_PURCHASE";
}

function isFixtureDispatchContext(context: DispatchContext): boolean {
  return context.operation === "DAO_CREATE" ||
    context.operation === "NFT_SEED_PAYMENT_APPROVE" ||
    isNftSeedFixtureDispatch(context.intent, context.immutablePayload);
}

function assertDispatchContextBinding(context: DispatchContext, dispatch: TxDispatch): void {
  assertDispatchInvariants(dispatch);
  if (
    dispatch.prepareId !== context.intent.id ||
    dispatch.ownerNyxUserId !== context.intent.ownerNyxUserId ||
    dispatch.walletId !== context.wallet.id ||
    context.wallet.ownerNyxUserId !== context.intent.ownerNyxUserId ||
    dispatch.walletType !== context.wallet.walletType ||
    dispatch.operation !== context.operation ||
    dispatch.chainId !== context.intent.chainId ||
    dispatch.payloadHash.toLowerCase() !== context.intent.payloadHash.toLowerCase() ||
    dispatch.workerDispatchRef !== createWorkerDispatchRef(context.intent.ownerNyxUserId, context.intent.id)
  ) {
    throw new DispatchIntegrityError("Persisted fixture dispatch identity does not match its immutable context");
  }
}

function notFoundCode(operation: TxDispatchOperation): string {
  if (operation === "TRANSFER") {
    return "TRANSFER_NOT_FOUND";
  }
  if (operation === "CONTRACT_WRITE") {
    return "CONTRACT_WRITE_NOT_FOUND";
  }
  return "CA_OPERATION_NOT_FOUND";
}

function normalizeRequired(fieldName: string, value: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new GatewayHttpError(`${fieldName} is required`, {
      code: fieldName === "prepareId" ? "PREPARE_ID_REQUIRED" : "UNAUTHORIZED",
      statusCode: fieldName === "prepareId" ? 400 : 401,
      retriable: false
    });
  }
  return normalized;
}

function normalizeRpcIdentifier(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9._:-]/gu, "_").slice(0, 128);
  if (!/^[A-Za-z0-9]/u.test(normalized)) {
    return `id_${normalized}`.slice(0, 128);
  }
  return normalized;
}
