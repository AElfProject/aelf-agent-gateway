import { randomUUID } from "node:crypto";
import {
  providerWorkerProtocolVersion,
  type ProviderWorkerRpc,
  type WorkerDispatchOperation,
  type WorkerMethod,
  type WorkerPayloadFor,
  type WorkerResultFor
} from "../adapters/provider-worker-contract.js";
import type {
  CaAuthSession,
  CaAuthSessionRepository
} from "../db/repositories/ca-auth-session-repository.js";
import type {
  TxIntent,
  TxIntentRepository
} from "../db/repositories/tx-intent-repository.js";
import type { WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { WalletProvisionRepository } from "../db/repositories/wallet-provision-repository.js";
import {
  assertGuardianSelection,
  assertWorkerCaAuthSessionMatches,
  createCaAuthSessionId,
  isCaAuthSessionExpired,
  normalizeSendCaChallengeInput,
  normalizeStartCaAuthorizationInput,
  normalizeSubmitCaGuardianProofInput,
  parseCaChallengePublic,
  toCaAuthSessionPublic,
  toWorkerWalletRef,
  type CaChallengePublic,
  type SendCaChallengeInput,
  type StartCaAuthorizationInput,
  type SubmitCaGuardianProofInput
} from "../domain/ca-auth-session.js";
import {
  assertCaOperationPublicPayload,
  computeCaOperationPayloadHash,
  type CaGuardianMutationAction
} from "../domain/ca-operation.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import type {
  CaAuthPurpose,
  CaAuthSessionPublic
} from "./production-closure-types.js";
import type { WalletProvisionService } from "./wallet-provision-service.js";

export interface CaAuthServiceDependencies {
  caAuthSessionRepository: CaAuthSessionRepository;
  walletProvisionRepository: WalletProvisionRepository;
  txIntentRepository: TxIntentRepository;
  walletRepository: WalletProfileRepository;
  walletProvisionService: WalletProvisionService;
  worker?: ProviderWorkerRpc;
  caEnabled: boolean;
}

export interface CaAuthServiceOptions {
  now?: () => Date;
  requestIdFactory?: () => string;
  traceIdFactory?: () => string;
}

export type StartCaAuthorizationOutcome = {
  statusCode: 200 | 201;
  body: CaAuthSessionPublic;
};

interface BoundCaAuthTarget {
  purpose: CaAuthPurpose;
  targetId: string;
  chainId: "AELF" | "tDVV";
  payloadHash: string;
  walletId: string | null;
  workerWalletRef?: string;
  workerOperation?: WorkerDispatchOperation;
  guardianAction?: CaGuardianMutationAction;
  guardianTarget?: {
    type: string;
    identifier: string;
    verifierId?: string;
  };
}

class WorkerCaAuthError extends Error {
  constructor(
    readonly code: string,
    readonly retriable: boolean
  ) {
    super(code);
    this.name = "WorkerCaAuthError";
  }
}

export class CaAuthService {
  constructor(
    private readonly dependencies: CaAuthServiceDependencies,
    private readonly options: CaAuthServiceOptions = {}
  ) {}

  async start(
    identity: NyxIdentityContext,
    input: StartCaAuthorizationInput
  ): Promise<StartCaAuthorizationOutcome> {
    this.requireCaEnabled();
    const ownerNyxUserId = requireOwner(identity);
    const normalized = normalizeStartInput(input);
    const target = await this.loadBoundTarget(ownerNyxUserId, normalized);
    const existing = await this.dependencies.caAuthSessionRepository.findByIdempotencyKey(
      ownerNyxUserId,
      normalized.idempotencyKey
    );
    if (existing !== undefined) {
      assertIdempotentSession(existing, target);
      return { statusCode: 200, body: toCaAuthSessionPublic(existing) };
    }
    const activeForTarget = await this.dependencies.caAuthSessionRepository.findByTarget(
      ownerNyxUserId,
      target.purpose,
      target.targetId
    );
    if (
      activeForTarget !== undefined &&
      activeForTarget.idempotencyKey !== normalized.idempotencyKey &&
      (activeForTarget.status === "CHALLENGE_REQUIRED" ||
        activeForTarget.status === "PROOF_PENDING" ||
        activeForTarget.status === "READY") &&
      !isCaAuthSessionExpired(activeForTarget, this.now())
    ) {
      throw new GatewayHttpError("Another CA authorization session is active for this target", {
        code: "CA_AUTH_ALREADY_ACTIVE",
        statusCode: 409,
        retriable: false
      });
    }

    const sessionId = createCaAuthSessionId(ownerNyxUserId, normalized.idempotencyKey);
    const workerSession = await this.requestWorker("startCaAuthorization", {
      sessionId,
      purpose: target.purpose,
      targetId: target.targetId,
      chainId: target.chainId,
      payloadHash: target.payloadHash,
      ...(target.workerWalletRef === undefined ? {} : { walletRef: target.workerWalletRef }),
      ...(target.workerOperation === undefined ? {} : { operation: target.workerOperation }),
      ...(target.guardianAction === undefined ? {} : { guardianAction: target.guardianAction }),
      ...(target.guardianTarget === undefined ? {} : { guardianTarget: target.guardianTarget })
    });
    let publicSession: CaAuthSessionPublic;
    try {
      publicSession = assertWorkerCaAuthSessionMatches(workerSession, {
        sessionId,
        purpose: target.purpose,
        targetId: target.targetId,
        chainId: target.chainId
      });
      if (
        publicSession.status !== "CHALLENGE_REQUIRED" ||
        publicSession.ready ||
        new Date(publicSession.expiresAt).getTime() <= this.now().getTime()
      ) {
        throw new Error("Worker returned an invalid initial CA authorization state");
      }
    } catch {
      throw workerIntegrityError();
    }

    try {
      const created = await this.dependencies.caAuthSessionRepository.create({
        id: sessionId,
        ownerNyxUserId,
        purpose: target.purpose,
        targetId: target.targetId,
        walletId: target.walletId,
        chainId: target.chainId,
        payloadHash: target.payloadHash,
        idempotencyKey: normalized.idempotencyKey,
        providerSessionRef: sessionId,
        requiredProofs: publicSession.requiredProofs,
        acceptedProofs: publicSession.acceptedProofs,
        maskedGuardiansJson: JSON.stringify(publicSession.guardians),
        expiresAt: publicSession.expiresAt,
        createdAt: this.now(),
        updatedAt: this.now()
      });
      return { statusCode: 201, body: toCaAuthSessionPublic(created) };
    } catch (error) {
      const concurrent = await this.dependencies.caAuthSessionRepository.findByIdempotencyKey(
        ownerNyxUserId,
        normalized.idempotencyKey
      );
      if (concurrent === undefined) {
        throw mapPersistenceError(error);
      }
      assertIdempotentSession(concurrent, target);
      return { statusCode: 200, body: toCaAuthSessionPublic(concurrent) };
    }
  }

  async sendChallenge(
    identity: NyxIdentityContext,
    sessionId: string,
    input: SendCaChallengeInput
  ): Promise<CaChallengePublic> {
    this.requireCaEnabled();
    const ownerNyxUserId = requireOwner(identity);
    const normalizedSessionId = normalizeIdentifier("sessionId", sessionId);
    const normalized = normalizeChallengeInput(input);
    let session = await this.requireSession(ownerNyxUserId, normalizedSessionId);
    session = await this.expireIfNeeded(session);
    if (session.status !== "CHALLENGE_REQUIRED" && session.status !== "PROOF_PENDING") {
      throw caAuthInvalid("CA authorization session cannot send another challenge");
    }
    try {
      assertGuardianSelection(session, normalized.guardianRef, normalized.verifierId);
    } catch {
      throw caAuthInvalid("Guardian or verifier is not valid for this CA authorization session");
    }

    const workerResult = await this.requestWorker("sendCaChallenge", {
      sessionId: session.providerSessionRef,
      guardianRef: normalized.guardianRef,
      verifierId: normalized.verifierId,
      idempotencyKey: normalized.idempotencyKey
    });
    let result: CaChallengePublic;
    try {
      result = parseCaChallengePublic(
        workerResult,
        session.providerSessionRef,
        normalized.guardianRef
      );
    } catch {
      throw workerIntegrityError();
    }

    if (session.status === "CHALLENGE_REQUIRED") {
      const transitioned = await this.dependencies.caAuthSessionRepository.transition(
        ownerNyxUserId,
        session.id,
        {
          expectedStatuses: ["CHALLENGE_REQUIRED"],
          status: "PROOF_PENDING",
          updatedAt: this.now()
        }
      );
      session = requireTransition(transitioned, "PROOF_PENDING");
    }
    return { ...result, sessionId: session.id };
  }

  async submitProof(
    identity: NyxIdentityContext,
    sessionId: string,
    input: SubmitCaGuardianProofInput
  ): Promise<CaAuthSessionPublic> {
    this.requireCaEnabled();
    const ownerNyxUserId = requireOwner(identity);
    const normalizedSessionId = normalizeIdentifier("sessionId", sessionId);
    const normalized = normalizeProofInput(input);
    let session = await this.requireSession(ownerNyxUserId, normalizedSessionId);
    session = await this.expireIfNeeded(session);
    if (
      session.status !== "PROOF_PENDING" &&
      session.status !== "READY" &&
      session.status !== "CONSUMED"
    ) {
      throw caAuthInvalid("CA authorization session is not accepting guardian proofs");
    }
    try {
      assertGuardianSelection(session, normalized.guardianRef, normalized.verifierId);
    } catch {
      throw caAuthInvalid("Guardian or verifier is not valid for this CA authorization session");
    }

    const workerResult = await this.requestWorker("submitCaProof", {
      sessionId: session.providerSessionRef,
      guardianRef: normalized.guardianRef,
      verifierId: normalized.verifierId,
      verificationCode: normalized.verificationCode,
      idempotencyKey: normalized.idempotencyKey
    });
    const workerSession = this.parseWorkerSession(workerResult, session);
    session = await this.synchronizeSession(ownerNyxUserId, session, workerSession);
    return toCaAuthSessionPublic(
      await this.finalizeWalletCreateIfReady(ownerNyxUserId, session)
    );
  }

  async get(identity: NyxIdentityContext, sessionId: string): Promise<CaAuthSessionPublic> {
    this.requireCaEnabled();
    const ownerNyxUserId = requireOwner(identity);
    let session = await this.requireSession(
      ownerNyxUserId,
      normalizeIdentifier("sessionId", sessionId)
    );
    session = await this.expireIfNeeded(session);
    if (
      session.status === "CHALLENGE_REQUIRED" ||
      session.status === "PROOF_PENDING" ||
      session.status === "READY"
    ) {
      const workerResult = await this.requestWorker("getCaAuthorization", {
        sessionId: session.providerSessionRef
      });
      session = await this.synchronizeSession(
        ownerNyxUserId,
        session,
        this.parseWorkerSession(workerResult, session)
      );
    }
    session = await this.finalizeWalletCreateIfReady(ownerNyxUserId, session);
    return toCaAuthSessionPublic(session);
  }

  async resolveReadySession(input: {
    ownerNyxUserId: string;
    prepareId: string;
    walletId: string;
    chainId: "AELF" | "tDVV";
    payloadHash: string;
  }): Promise<{ sessionId: string; workerSessionRef: string } | undefined> {
    const session = await this.dependencies.caAuthSessionRepository.findByTarget(
      input.ownerNyxUserId,
      "INTENT_SEND",
      input.prepareId
    );
    if (
      session === undefined ||
      (session.status !== "READY" && session.status !== "CONSUMED") ||
      session.walletId !== input.walletId ||
      session.chainId !== input.chainId ||
      session.payloadHash !== input.payloadHash ||
      (session.status === "READY" && isCaAuthSessionExpired(session, this.now()))
    ) {
      return undefined;
    }
    return { sessionId: session.id, workerSessionRef: session.providerSessionRef };
  }

  private async loadBoundTarget(
    ownerNyxUserId: string,
    input: StartCaAuthorizationInput
  ): Promise<BoundCaAuthTarget> {
    if (input.purpose === "WALLET_CREATE") {
      const provision = await this.dependencies.walletProvisionRepository.getByOwner(
        ownerNyxUserId,
        input.targetId
      );
      if (provision === undefined || provision.walletType !== "CA") {
        throw caAuthTargetNotFound();
      }
      if (input.chainId !== "tDVV") {
        throw caAuthInvalid("CA wallet creation authorization must use tDVV");
      }
      if (provision.status !== "AUTH_REQUIRED" && provision.status !== "PROVISIONING") {
        throw caAuthInvalid("CA wallet provision is not awaiting authorization");
      }
      return {
        purpose: input.purpose,
        targetId: provision.id,
        chainId: input.chainId,
        payloadHash: provision.payloadHash,
        walletId: null
      };
    }

    const intent = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      input.targetId
    );
    if (intent === undefined) {
      throw caAuthTargetNotFound();
    }
    const wallet = await this.dependencies.walletRepository.getByOwner(
      ownerNyxUserId,
      intent.walletId
    );
    if (wallet === undefined || wallet.walletType !== "CA") {
      throw caAuthTargetNotFound();
    }
    if (intent.chainId !== input.chainId) {
      throw caAuthInvalid("CA authorization chain does not match its transaction intent");
    }
    if (
      intent.operation !== "TRANSFER" &&
      intent.operation !== "CONTRACT_WRITE" &&
      intent.operation !== "CA_RECOVER" &&
      intent.operation !== "CA_GUARDIAN_MUTATION"
    ) {
      throw caAuthInvalid("CA authorization target is not a dispatchable transaction intent");
    }
    return {
      purpose: input.purpose,
      targetId: intent.id,
      chainId: intent.chainId,
      payloadHash: intent.payloadHash,
      walletId: wallet.id,
      workerWalletRef: toWorkerWalletRef(wallet.storageRef),
      workerOperation: intent.operation,
      ...guardianActionBinding(intent)
    };
  }

  private async requireSession(ownerNyxUserId: string, sessionId: string): Promise<CaAuthSession> {
    const session = await this.dependencies.caAuthSessionRepository.getByOwner(
      ownerNyxUserId,
      sessionId
    );
    if (session === undefined) {
      throw new GatewayHttpError("CA authorization session was not found for NyxID owner", {
        code: "CA_AUTH_SESSION_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }
    return session;
  }

  private async expireIfNeeded(session: CaAuthSession): Promise<CaAuthSession> {
    if (
      !isCaAuthSessionExpired(session, this.now()) ||
      session.status === "CONSUMED" ||
      session.status === "EXPIRED" ||
      session.status === "FAILED"
    ) {
      return session;
    }
    const result = await this.dependencies.caAuthSessionRepository.transition(
      session.ownerNyxUserId,
      session.id,
      {
        expectedStatuses: [session.status],
        status: "EXPIRED",
        updatedAt: this.now()
      }
    );
    requireTransition(result, "EXPIRED");
    throw new GatewayHttpError("CA authorization session has expired", {
      code: "CA_AUTH_EXPIRED",
      statusCode: 409,
      retriable: false
    });
  }

  private parseWorkerSession(value: unknown, session: CaAuthSession): CaAuthSessionPublic {
    try {
      return assertWorkerCaAuthSessionMatches(value, {
        sessionId: session.providerSessionRef,
        purpose: session.purpose,
        targetId: session.targetId,
        chainId: session.chainId
      });
    } catch {
      throw workerIntegrityError();
    }
  }

  private async synchronizeSession(
    ownerNyxUserId: string,
    session: CaAuthSession,
    workerSession: CaAuthSessionPublic
  ): Promise<CaAuthSession> {
    if (session.status === "CONSUMED") {
      if (workerSession.status !== "READY" && workerSession.status !== "CONSUMED") {
        throw workerIntegrityError();
      }
      return session;
    }
    if (session.status === "READY") {
      if (workerSession.status === "READY") {
        return session;
      }
      if (workerSession.status !== "EXPIRED") {
        throw workerIntegrityError();
      }
    }

    const allowed =
      (session.status === "CHALLENGE_REQUIRED" &&
        (workerSession.status === "CHALLENGE_REQUIRED" ||
          workerSession.status === "PROOF_PENDING" ||
          workerSession.status === "EXPIRED" ||
          workerSession.status === "FAILED")) ||
      (session.status === "PROOF_PENDING" &&
        (workerSession.status === "PROOF_PENDING" ||
          workerSession.status === "READY" ||
          workerSession.status === "EXPIRED" ||
          workerSession.status === "FAILED")) ||
      (session.status === "READY" &&
        (workerSession.status === "EXPIRED" || workerSession.status === "FAILED"));
    if (!allowed) {
      throw workerIntegrityError();
    }
    if (workerSession.status === session.status && session.status === "CHALLENGE_REQUIRED") {
      return session;
    }
    const transition = await this.dependencies.caAuthSessionRepository.transition(
      ownerNyxUserId,
      session.id,
      {
        expectedStatuses: [session.status],
        status: workerSession.status,
        requiredProofs: workerSession.requiredProofs,
        acceptedProofs: workerSession.acceptedProofs,
        maskedGuardiansJson: JSON.stringify(workerSession.guardians),
        updatedAt: this.now()
      }
    );
    return requireTransition(transition, workerSession.status);
  }

  private async finalizeWalletCreateIfReady(
    ownerNyxUserId: string,
    session: CaAuthSession
  ): Promise<CaAuthSession> {
    if (session.purpose !== "WALLET_CREATE" || session.status !== "READY") {
      return session;
    }
    await this.dependencies.walletProvisionService.finalizeCaProvision(
      ownerNyxUserId,
      session.targetId,
      session.id
    );
    return (
      (await this.dependencies.caAuthSessionRepository.getByOwner(ownerNyxUserId, session.id)) ??
      session
    );
  }

  private async requestWorker<M extends WorkerMethod>(
    method: M,
    payload: WorkerPayloadFor<M>
  ): Promise<WorkerResultFor<M>> {
    const worker = this.dependencies.worker;
    if (worker === undefined) {
      throw new GatewayHttpError("CA provider worker is unavailable", {
        code: "CA_PROVIDER_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }
    let response;
    try {
      response = await worker.request({
        version: providerWorkerProtocolVersion,
        requestId: normalizeIdentifier(
          "requestId",
          this.options.requestIdFactory?.() ?? `request_${randomUUID()}`
        ),
        traceId: normalizeIdentifier(
          "traceId",
          this.options.traceIdFactory?.() ?? `ca_auth_${randomUUID()}`
        ),
        method,
        payload
      } as never);
    } catch {
      throw new GatewayHttpError("CA provider worker is unavailable", {
        code: "CA_PROVIDER_UNAVAILABLE",
        statusCode: 503,
        retriable: true
      });
    }
    if (!response.ok) {
      throw mapWorkerError(new WorkerCaAuthError(response.error.code, response.error.retriable));
    }
    return response.result as WorkerResultFor<M>;
  }

  private requireCaEnabled(): void {
    if (!this.dependencies.caEnabled) {
      throw new GatewayHttpError("Portkey CA wallet support is disabled by policy", {
        code: "CA_WALLET_DISABLED",
        statusCode: 403,
        retriable: false
      });
    }
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

function assertIdempotentSession(session: CaAuthSession, target: BoundCaAuthTarget): void {
  if (
    session.purpose !== target.purpose ||
    session.targetId !== target.targetId ||
    session.chainId !== target.chainId ||
    session.payloadHash !== target.payloadHash ||
    session.walletId !== target.walletId
  ) {
    throw new GatewayHttpError("Idempotency key is bound to another CA authorization payload", {
      code: "IDEMPOTENCY_PAYLOAD_MISMATCH",
      statusCode: 409,
      retriable: false
    });
  }
}

function guardianActionBinding(
  intent: TxIntent
):
  | {
      guardianAction: CaGuardianMutationAction;
      guardianTarget: { type: string; identifier: string; verifierId?: string };
    }
  | Record<string, never> {
  if (intent.operation !== "CA_GUARDIAN_MUTATION") {
    return {};
  }
  try {
    if (intent.memo === null) {
      throw new Error("missing CA guardian payload");
    }
    const payload: unknown = JSON.parse(intent.memo);
    assertCaOperationPublicPayload(payload);
    if (
      payload.operation !== "CA_GUARDIAN_MUTATION" ||
      payload.ownerNyxUserId !== intent.ownerNyxUserId ||
      payload.walletId !== intent.walletId ||
      payload.chainId !== intent.chainId ||
      computeCaOperationPayloadHash(payload) !== intent.payloadHash.toLowerCase()
    ) {
      throw new Error("CA guardian payload does not match its intent");
    }
    return {
      guardianAction: payload.action,
      guardianTarget: {
        type: payload.guardian.type,
        identifier: payload.guardian.identifier,
        ...(payload.guardian.verifierId === undefined
          ? {}
          : { verifierId: payload.guardian.verifierId })
      }
    };
  } catch {
    throw new GatewayHttpError("Persisted CA guardian authorization target is invalid", {
      code: "CA_AUTH_TARGET_INTEGRITY_ERROR",
      statusCode: 500,
      retriable: false
    });
  }
}

function requireTransition(
  result:
    | { outcome: "UPDATED"; session: CaAuthSession }
    | { outcome: "STATE_MISMATCH"; session: CaAuthSession }
    | { outcome: "NOT_FOUND" },
  expectedStatus: CaAuthSession["status"]
): CaAuthSession {
  if (result.outcome === "NOT_FOUND") {
    throw new GatewayHttpError("CA authorization session was not found for NyxID owner", {
      code: "CA_AUTH_SESSION_NOT_FOUND",
      statusCode: 404,
      retriable: false
    });
  }
  if (result.session.status !== expectedStatus) {
    throw caAuthInvalid("CA authorization session state changed concurrently");
  }
  return result.session;
}

function normalizeStartInput(input: StartCaAuthorizationInput): StartCaAuthorizationInput {
  try {
    return normalizeStartCaAuthorizationInput(input);
  } catch (error) {
    throw invalidCaAuthRequest(error);
  }
}

function normalizeChallengeInput(input: SendCaChallengeInput): SendCaChallengeInput {
  try {
    return normalizeSendCaChallengeInput(input);
  } catch (error) {
    throw invalidCaAuthRequest(error);
  }
}

function normalizeProofInput(input: SubmitCaGuardianProofInput): SubmitCaGuardianProofInput {
  try {
    return normalizeSubmitCaGuardianProofInput(input);
  } catch (error) {
    throw invalidCaAuthRequest(error);
  }
}

function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw new GatewayHttpError("NyxID user identity is required", {
      code: "UNAUTHORIZED",
      statusCode: 401,
      retriable: false
    });
  }
  return identity.userId;
}

function normalizeIdentifier(field: string, value: string): string {
  const normalized = value?.trim();
  if (normalized === undefined || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(normalized)) {
    throw new GatewayHttpError(`${field} is invalid`, {
      code: "INVALID_CA_AUTH_REQUEST",
      statusCode: 400,
      retriable: false
    });
  }
  return normalized;
}

function invalidCaAuthRequest(error: unknown): GatewayHttpError {
  return new GatewayHttpError(
    error instanceof Error ? error.message : "CA authorization request is invalid",
    { code: "INVALID_CA_AUTH_REQUEST", statusCode: 400, retriable: false }
  );
}

function caAuthTargetNotFound(): GatewayHttpError {
  return new GatewayHttpError("CA authorization target was not found for NyxID owner", {
    code: "CA_AUTH_TARGET_NOT_FOUND",
    statusCode: 404,
    retriable: false
  });
}

function caAuthInvalid(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "CA_AUTH_INVALID",
    statusCode: 409,
    retriable: false
  });
}

function workerIntegrityError(): GatewayHttpError {
  return new GatewayHttpError("CA provider returned an invalid public authorization state", {
    code: "CA_PROVIDER_INTEGRITY_ERROR",
    statusCode: 502,
    retriable: false
  });
}

function mapPersistenceError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }
  return new GatewayHttpError("CA authorization state could not be persisted", {
    code: "CA_AUTH_PERSISTENCE_ERROR",
    statusCode: 500,
    retriable: true
  });
}

function mapWorkerError(error: WorkerCaAuthError): GatewayHttpError {
  if (error.code === "RESOURCE_NOT_FOUND") {
    return new GatewayHttpError("CA provider authorization resource was not found", {
      code: "CA_AUTH_RESOURCE_NOT_FOUND",
      statusCode: 404,
      retriable: false
    });
  }
  if (error.code === "CA_AUTH_REQUIRED" || error.code === "CA_AUTH_INVALID") {
    return caAuthInvalid("CA provider rejected the authorization state or proof");
  }
  if (error.retriable) {
    return new GatewayHttpError("CA provider worker is unavailable", {
      code: "CA_PROVIDER_UNAVAILABLE",
      statusCode: 503,
      retriable: true
    });
  }
  return workerIntegrityError();
}
