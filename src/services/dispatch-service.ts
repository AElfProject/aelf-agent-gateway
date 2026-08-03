import { randomUUID } from "node:crypto";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerPayloadFor,
  type WorkerRequestFor,
  type WorkerResultFor
} from "../adapters/provider-worker-contract.js";
import {
  DispatchIntegrityError,
  assertDispatchInvariants,
  assertIntentPayloadHash,
  assertPreparedDispatchMatches,
  assertSubmittedDispatchMatches,
  buildImmutableDispatchPayload,
  createWorkerDispatchRef,
  isDispatchOperation,
  type DispatchFailpoint
} from "../domain/tx-dispatch.js";
import type { TxDispatch, TxDispatchRepository } from "../db/repositories/tx-dispatch-repository.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { TxDispatchOperation, TxIntentStatus } from "../db/schema.js";
import {
  AtomicPersistenceError,
  type GatewayUnitOfWork
} from "../db/unit-of-work.js";
import { GatewayHttpError } from "../schemas/errors.js";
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
    const context = await this.loadContext(ownerNyxUserId, prepareId, expectedOperation);
    const terminal = toCompletedResult(context.intent);
    if (terminal !== undefined) {
      return terminal;
    }

    const key = `${context.intent.ownerNyxUserId}\0${context.intent.id}`;
    if (this.inFlight.has(key)) {
      return this.toInProgress(context.intent);
    }

    const execution = this.execute(context);
    this.inFlight.set(key, execution);
    try {
      return await execution;
    } finally {
      if (this.inFlight.get(key) === execution) {
        this.inFlight.delete(key);
      }
    }
  }

  async reconcile(dispatch: TxDispatch): Promise<DispatchPublicResult> {
    if (!isDispatchOperation(dispatch.operation)) {
      throw this.integrityError();
    }
    const context = await this.loadContext(dispatch.ownerNyxUserId, dispatch.prepareId, dispatch.operation);
    return await this.execute(context, true);
  }

  private async loadContext(
    ownerNyxUserId: string,
    prepareId: string,
    expectedOperation: TxDispatchOperation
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

    if (intent.status === "PENDING_APPROVAL" && this.isExpired(intent.expiresAt)) {
      if (intent.approvalId === null) {
        throw new GatewayHttpError("Prepared transaction has no approval", {
          code: "APPROVAL_REQUIRED",
          statusCode: 409,
          retriable: false
        });
      }
      try {
        const expired = await this.dependencies.unitOfWork.decideApprovalAndIntent({
          ownerNyxUserId: owner,
          approvalId: intent.approvalId,
          decision: "EXPIRE",
          decidedAt: this.now()
        });
        intent = expired.intent;
      } catch (error) {
        throw mapAtomicPersistenceError(error);
      }
    }

    assertSendableStatus(intent.status);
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
      return { intent, wallet, operation: expectedOperation, immutablePayload };
    } catch (error) {
      if (error instanceof DispatchIntegrityError) {
        throw new GatewayHttpError(error.message, {
          code: "PAYLOAD_MISMATCH",
          statusCode: 403,
          retriable: false
        });
      }
      throw error;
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
  ): Promise<PreparedDispatchResult | undefined> {
    try {
      const prepared = await this.request("getDispatch", { dispatchRef: dispatch.workerDispatchRef });
      assertPreparedDispatchMatches(dispatch, prepared);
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
    return this.now().getTime() > new Date(value).getTime();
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
