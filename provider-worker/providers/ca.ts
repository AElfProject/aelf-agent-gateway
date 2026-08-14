import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import type {
  CaAuthSessionPublic,
  CaGuardianPublic
} from "../../src/services/production-closure-types.js";
import type {
  PrepareDispatchRequest,
  PreparedDispatchResult,
  RecoveredDispatchResult,
  SubmitDispatchRequest,
  SubmittedDispatchResult,
  WorkerChainId,
  WorkerDispatchOperation
} from "../../src/adapters/provider-worker-contract.js";
import { formatAelfAddress, parseAelfAddress } from "../../src/domain/address.js";
import {
  decryptSignedBytes,
  encryptSignedBytes,
  type EncryptedSignedTransaction
} from "../crypto.js";
import { EncryptedDispatchJournal } from "../journal.js";
import { WorkerRpcError } from "../rpc.js";

export interface CaSdkGuardian {
  identifier: string;
  identifierHash?: string;
  type: string | number;
  verifierId?: string;
  isLoginGuardian?: boolean;
}

export interface CaPreparedAuthFlow {
  email: string;
  recommendedFlow: "register" | "recovery";
  resolvedChainId: WorkerChainId;
  originChainId: WorkerChainId | null;
  caHash?: string;
  caAddress?: string;
  guardians?: readonly CaSdkGuardian[];
}

export interface CaApprovedGuardian {
  guardianRef: string;
  identifier: string;
  identifierHash: string;
  type: string | number;
  verifierId: string;
  signature: string;
  verificationDoc: string;
}

export interface CaGuardianMutationTarget {
  action: "add" | "update" | "remove";
  identifier: string;
  identifierHash: string;
  type: number;
  guardianRef: string;
  previousVerifierId?: string;
  newVerifierId?: string;
  proof?: CaApprovedGuardian;
}

export interface CaWorkerSdk {
  prepareAuthFlow(input: {
    email: string;
    chainId: WorkerChainId;
  }): Promise<CaPreparedAuthFlow>;
  getVerifier(input: { chainId: WorkerChainId }): Promise<{ id: string; name: string }>;
  sendVerificationCode(input: {
    email: string;
    verifierId: string;
    chainId: WorkerChainId;
    operationType: number;
  }): Promise<{ verifierSessionId: string }>;
  verifyCode(input: {
    email: string;
    verificationCode: string;
    verifierId: string;
    verifierSessionId: string;
    chainId: WorkerChainId;
    operationType: number;
  }): Promise<{ signature: string; verificationDoc: string }>;
  createManagerWallet(): Promise<{
    address: string;
    privateKey: string;
    mnemonic: string;
  }>;
  beginWalletProvision(input: {
    flow: "register" | "recovery";
    email: string;
    chainId: WorkerChainId;
    manager: { address: string; privateKey: string; mnemonic: string };
    guardiansApproved: readonly CaApprovedGuardian[];
    requestId: string;
  }): Promise<{ sessionId: string }>;
  checkWalletProvision(input: {
    sessionId: string;
    flow: "register" | "recovery";
  }): Promise<{
    status: "pass" | "pending" | "fail";
    caHash?: string;
    caAddress?: string;
  }>;
  saveManagerWallet(input: {
    email: string;
    chainId: WorkerChainId;
    caHash: string;
    caAddress: string;
    manager: { address: string; privateKey: string; mnemonic: string };
  }): Promise<void>;
  prepareSignedTransaction(input: {
    request: PrepareDispatchRequest;
    wallet: {
      email: string;
      caHash: string;
      caAddress: string;
      originChainId: WorkerChainId;
    };
    guardiansApproved: readonly CaApprovedGuardian[];
    loginGuardianIdentifierHash?: string;
    guardianMutationTarget?: CaGuardianMutationTarget;
  }): Promise<{ txId: string; signedTransaction: Buffer }>;
  submitSignedTransaction(input: {
    chainId: WorkerChainId;
    signedTransaction: Buffer;
    txId: string;
  }): Promise<{ txId?: string; duplicate?: true }>;
}

export interface CaWorkerProviderOptions {
  state: CaWorkerStateStore;
  journal: EncryptedDispatchJournal;
  sdk: CaWorkerSdk;
  now?: () => Date;
  challengeCooldownMs?: number;
  sessionTtlMs?: number;
  cleanupIntervalMs?: number;
  cleanupGraceMs?: number;
}

interface ProvisionWalletPayload {
  provisioningId: string;
  walletType: "EOA" | "CA";
  label?: string;
  chainId?: WorkerChainId;
  loginIdentifier?: { type: "EMAIL"; value: string };
}

interface StartCaAuthorizationPayload {
  sessionId: string;
  purpose: "WALLET_CREATE" | "INTENT_SEND";
  targetId: string;
  chainId: WorkerChainId;
  payloadHash: string;
  walletRef?: string;
  operation?: WorkerDispatchOperation;
  guardianAction?: "add" | "update" | "remove";
  guardianTarget?: {
    type: string;
    identifier: string;
    verifierId?: string;
  };
}

interface ChallengePayload {
  sessionId: string;
  guardianRef: string;
  verifierId: string;
  idempotencyKey: string;
}

interface ProofPayload extends ChallengePayload {
  verificationCode: string;
}

interface CaChallengeResult extends Record<string, unknown> {
  sessionId: string;
  guardianRef: string;
  status: "CODE_SENT";
  expiresAt: string;
}

interface PrivateGuardian extends CaGuardianPublic {
  identifier: string;
  identifierHash: string;
  loginType: string | number;
  isLoginGuardian: boolean;
}

interface ResolvedGuardianMutationTarget {
  action: "add" | "update" | "remove";
  identifier: string;
  identifierHash: string;
  type: number;
  guardianRef: string;
  previousVerifierId?: string;
  newVerifierId?: string;
}

interface ProvisionRecord {
  version: 1;
  kind: "PROVISION";
  provisioningId: string;
  identityHash: string;
  email: string;
  maskedIdentifier: string;
  chainId: WorkerChainId;
  flow: "register" | "recovery";
  originChainId: WorkerChainId;
  status: "AUTH_REQUIRED" | "PROVISIONING" | "ACTIVE" | "FAILED";
  expiresAt: string;
  caHash?: string;
  caAddress?: string;
  providerSessionId?: string;
  manager?: { address: string; privateKey: string; mnemonic: string };
}

interface ChallengeRecord {
  guardianRef: string;
  verifierId: string;
  idempotencyKey: string;
  verifierSessionId: string;
  sentAt: string;
  expiresAt: string;
}

interface AuthRecord {
  version: 1;
  kind: "AUTH";
  sessionId: string;
  purpose: "WALLET_CREATE" | "INTENT_SEND";
  targetId: string;
  chainId: WorkerChainId;
  payloadHash: string;
  walletRef?: string;
  operation?: WorkerDispatchOperation;
  guardianAction?: "add" | "update" | "remove";
  guardianTargetHash?: string;
  guardianMutationTarget?: ResolvedGuardianMutationTarget;
  email: string;
  operationType: number;
  status:
    | "CHALLENGE_REQUIRED"
    | "PROOF_PENDING"
    | "READY"
    | "CONSUMED"
    | "EXPIRED"
    | "FAILED";
  requiredProofs: number;
  acceptedProofs?: number;
  guardians: PrivateGuardian[];
  challenges: ChallengeRecord[];
  proofs: Array<CaApprovedGuardian & { idempotencyKey: string }>;
  proofReceipts?: Array<{
    guardianRef: string;
    verifierId: string;
    idempotencyKey: string;
  }>;
  expiresAt: string;
}

type CaStateRecord = ProvisionRecord | AuthRecord;

interface InFlightOperation<Result> {
  identity: string;
  promise: Promise<Result>;
}

export class CaWorkerProvider {
  private readonly now: () => Date;
  private readonly challengeCooldownMs: number;
  private readonly sessionTtlMs: number;
  private readonly cleanupIntervalMs: number;
  private readonly cleanupGraceMs: number;
  private readonly preparations = new Map<string, InFlightOperation<PreparedDispatchResult>>();
  private readonly submissions = new Map<string, InFlightOperation<SubmittedDispatchResult>>();
  private readonly provisions = new Map<string, InFlightOperation<Record<string, unknown>>>();
  private readonly sessionTails = new Map<string, Promise<void>>();
  private cleanupTimer: NodeJS.Timeout | undefined;
  private cleanupRunning: Promise<void> | undefined;
  private cleanupHealthy = true;
  private started = false;
  private closed = false;

  constructor(private readonly options: CaWorkerProviderOptions) {
    this.now = options.now ?? (() => new Date());
    this.challengeCooldownMs = options.challengeCooldownMs ?? 60_000;
    this.sessionTtlMs = options.sessionTtlMs ?? 10 * 60_000;
    this.cleanupIntervalMs = options.cleanupIntervalMs ?? 60_000;
    this.cleanupGraceMs = options.cleanupGraceMs ?? 60_000;
    if (
      !Number.isInteger(this.cleanupIntervalMs) ||
      this.cleanupIntervalMs < 1_000 ||
      this.cleanupIntervalMs > 24 * 60 * 60_000 ||
      !Number.isInteger(this.cleanupGraceMs) ||
      this.cleanupGraceMs < 0 ||
      this.cleanupGraceMs > 24 * 60 * 60_000
    ) {
      throw new Error("CA worker cleanup timing is invalid");
    }
  }

  async start(): Promise<void> {
    if (this.closed) {
      throw new WorkerRpcError("WORKER_UNAVAILABLE", true);
    }
    if (this.started) {
      return;
    }
    await this.sweepExpiredSessions();
    this.cleanupHealthy = true;
    this.started = true;
    this.cleanupTimer = setInterval(() => this.scheduleCleanup(), this.cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.cleanupTimer !== undefined) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
    await this.cleanupRunning;
  }

  isHealthy(): boolean {
    return this.started && !this.closed && this.cleanupHealthy;
  }

  async provisionWallet(payload: ProvisionWalletPayload): Promise<Record<string, unknown>> {
    if (
      payload.walletType !== "CA" ||
      payload.chainId === undefined ||
      payload.loginIdentifier?.type !== "EMAIL"
    ) {
      throw new WorkerRpcError("INVALID_REQUEST", false);
    }
    const identity = provisionIdentity(payload);
    const running = this.provisions.get(payload.provisioningId);
    if (running !== undefined) {
      if (running.identity !== identity) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return await running.promise;
    }
    const execution = this.provisionWalletOnce(payload);
    this.provisions.set(payload.provisioningId, { identity, promise: execution });
    try {
      return await execution;
    } finally {
      if (this.provisions.get(payload.provisioningId)?.promise === execution) {
        this.provisions.delete(payload.provisioningId);
      }
    }
  }

  async getProvision(provisioningId: string): Promise<Record<string, unknown>> {
    const provision = await this.readProvision(provisioningId);
    if (provision.status === "FAILED") {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    if (provision.status === "PROVISIONING") {
      return provisionPublic(await this.refreshProvision(provision));
    }
    return provisionPublic(provision);
  }

  async startCaAuthorization(payload: StartCaAuthorizationPayload): Promise<CaAuthSessionPublic> {
    return await this.withSessionLock(payload.sessionId, async () =>
      await this.startCaAuthorizationOnce(payload)
    );
  }

  private async startCaAuthorizationOnce(
    payload: StartCaAuthorizationPayload
  ): Promise<CaAuthSessionPublic> {
    const existing = await this.readOptional<AuthRecord>(payload.sessionId);
    if (existing !== undefined) {
      assertAuthIdentity(existing, payload);
      return authPublic(existing);
    }

    const provision = await this.loadAuthorizationProvision(payload);
    const flow = await this.callProvider(() =>
      this.options.sdk.prepareAuthFlow({ email: provision.email, chainId: payload.chainId })
    );
    assertAuthorizationFlowMatchesProvision(provision, flow, payload);
    const accountGuardians = await this.resolveGuardians(flow, provision.email, payload.chainId);
    const guardianMutation = await this.resolveGuardianMutation(
      payload,
      accountGuardians,
      payload.chainId
    );
    const guardians = guardianMutation?.guardians ?? accountGuardians;
    const record: AuthRecord = {
      version: 1,
      kind: "AUTH",
      sessionId: payload.sessionId,
      purpose: payload.purpose,
      targetId: payload.targetId,
      chainId: payload.chainId,
      payloadHash: payload.payloadHash.toLowerCase(),
      ...(payload.walletRef === undefined ? {} : { walletRef: payload.walletRef }),
      ...(payload.operation === undefined ? {} : { operation: payload.operation }),
      ...(payload.guardianAction === undefined
        ? {}
        : { guardianAction: payload.guardianAction }),
      ...(payload.guardianTarget === undefined
        ? {}
        : { guardianTargetHash: guardianTargetIdentity(payload.guardianTarget) }),
      ...(guardianMutation === undefined
        ? {}
        : { guardianMutationTarget: guardianMutation.target }),
      email: provision.email,
      operationType: operationTypeFor(payload, flow.recommendedFlow),
      status: "CHALLENGE_REQUIRED",
      requiredProofs:
        payload.purpose === "WALLET_CREATE" && flow.recommendedFlow === "register"
          ? 1
          : guardianMutation?.requiredProofs ?? approvalCount(guardians.length),
      acceptedProofs: 0,
      guardians,
      challenges: [],
      proofs: [],
      proofReceipts: [],
      expiresAt: new Date(this.now().getTime() + this.sessionTtlMs).toISOString()
    };
    await this.options.state.write(record.sessionId, record);
    return authPublic(record);
  }

  async sendCaChallenge(payload: ChallengePayload): Promise<CaChallengeResult> {
    return await this.withSessionLock(payload.sessionId, async () =>
      await this.sendCaChallengeOnce(payload)
    );
  }

  private async sendCaChallengeOnce(payload: ChallengePayload): Promise<CaChallengeResult> {
    const session = await this.requireActiveAuth(payload.sessionId);
    if (session.status !== "CHALLENGE_REQUIRED" && session.status !== "PROOF_PENDING") {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const guardian = requireGuardian(session, payload.guardianRef, payload.verifierId);
    const keyedChallenge = session.challenges.find(
      (value) => value.idempotencyKey === payload.idempotencyKey
    );
    if (keyedChallenge !== undefined) {
      if (
        keyedChallenge.guardianRef !== payload.guardianRef ||
        keyedChallenge.verifierId !== payload.verifierId
      ) {
        throw new WorkerRpcError("CA_AUTH_INVALID", false);
      }
      return challengePublic(session.sessionId, keyedChallenge);
    }
    const previous = session.challenges.find(
      (value) => value.guardianRef === payload.guardianRef && value.verifierId === payload.verifierId
    );
    if (previous?.idempotencyKey === payload.idempotencyKey) {
      return challengePublic(session.sessionId, previous);
    }
    if (
      previous !== undefined &&
      new Date(previous.sentAt).getTime() + this.challengeCooldownMs > this.now().getTime()
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const result = await this.callProvider(() =>
      this.options.sdk.sendVerificationCode({
        email: guardian.identifier,
        verifierId: payload.verifierId,
        chainId: session.chainId,
        operationType: session.operationType
      })
    );
    const challenge: ChallengeRecord = {
      guardianRef: payload.guardianRef,
      verifierId: payload.verifierId,
      idempotencyKey: payload.idempotencyKey,
      verifierSessionId: requireIdentifier(result.verifierSessionId),
      sentAt: this.now().toISOString(),
      expiresAt: new Date(
        Math.min(
          new Date(session.expiresAt).getTime(),
          this.now().getTime() + this.sessionTtlMs
        )
      ).toISOString()
    };
    session.challenges = [
      ...session.challenges.filter(
        (value) =>
          value.guardianRef !== payload.guardianRef || value.verifierId !== payload.verifierId
      ),
      challenge
    ];
    session.status = "PROOF_PENDING";
    await this.options.state.write(session.sessionId, session);
    return challengePublic(session.sessionId, challenge);
  }

  async submitCaProof(payload: ProofPayload): Promise<CaAuthSessionPublic> {
    return await this.withSessionLock(payload.sessionId, async () =>
      await this.submitCaProofOnce(payload)
    );
  }

  private async submitCaProofOnce(payload: ProofPayload): Promise<CaAuthSessionPublic> {
    let session = await this.requireActiveAuth(payload.sessionId);
    const receipts = proofReceipts(session);
    const keyedReceipt = receipts.find(
      (proof) => proof.idempotencyKey === payload.idempotencyKey
    );
    if (
      keyedReceipt !== undefined &&
      (keyedReceipt.guardianRef !== payload.guardianRef ||
        keyedReceipt.verifierId !== payload.verifierId)
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const existingReceipt = receipts.find(
      (proof) => proof.guardianRef === payload.guardianRef
    );
    if (existingReceipt !== undefined) {
      if (
        existingReceipt.idempotencyKey !== payload.idempotencyKey ||
        existingReceipt.verifierId !== payload.verifierId
      ) {
        throw new WorkerRpcError("CA_AUTH_INVALID", false);
      }
      if (session.status === "CONSUMED" || session.status === "READY") {
        return authPublic(session);
      }
      return authPublic(await this.completeReadySession(session));
    }
    if (session.status !== "PROOF_PENDING") {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const guardian = requireGuardian(session, payload.guardianRef, payload.verifierId);
    const challenge = session.challenges.find(
      (value) => value.guardianRef === payload.guardianRef && value.verifierId === payload.verifierId
    );
    if (challenge === undefined || new Date(challenge.expiresAt).getTime() <= this.now().getTime()) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    assertGuardianProofSlotAvailable(session, guardian.guardianRef);
    const result = await this.callProvider(() =>
      this.options.sdk.verifyCode({
        email: guardian.identifier,
        verificationCode: payload.verificationCode,
        verifierId: payload.verifierId,
        verifierSessionId: challenge.verifierSessionId,
        chainId: session.chainId,
        operationType: session.operationType
      })
    );
    const proof = {
      guardianRef: guardian.guardianRef,
      identifier: guardian.identifier,
      identifierHash: guardian.identifierHash,
      type: loginTypeValue(guardian.loginType),
      verifierId: payload.verifierId,
      signature: requireSecretText(result.signature),
      verificationDoc: requireSecretText(result.verificationDoc),
      idempotencyKey: payload.idempotencyKey
    };
    session.proofs.push(proof);
    session.proofReceipts = [
      ...receipts,
      {
        guardianRef: proof.guardianRef,
        verifierId: proof.verifierId,
        idempotencyKey: proof.idempotencyKey
      }
    ];
    session.acceptedProofs = session.proofReceipts.length;
    await this.options.state.write(session.sessionId, session);
    session = await this.completeReadySession(session);
    return authPublic(session);
  }

  async getCaAuthorization(sessionId: string): Promise<CaAuthSessionPublic> {
    return await this.withSessionLock(sessionId, async () => {
      const session = await this.requireActiveAuth(sessionId, true);
      if (
        session.status === "CONSUMED" ||
        session.status === "EXPIRED" ||
        session.status === "FAILED"
      ) {
        return authPublic(session);
      }
      return authPublic(await this.completeReadySession(session));
    });
  }

  async prepareDispatch(request: PrepareDispatchRequest): Promise<PreparedDispatchResult> {
    if (request.walletType !== "CA" || request.caSessionRef === undefined) {
      throw new WorkerRpcError("CA_AUTH_REQUIRED", false);
    }
    const identity = preparationIdentity(request);
    const running = this.preparations.get(request.dispatchRef);
    if (running !== undefined) {
      if (running.identity !== identity) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return await running.promise;
    }
    const execution = this.withSessionLock(request.caSessionRef, async () =>
      await this.prepareDispatchOnce(request)
    );
    this.preparations.set(request.dispatchRef, { identity, promise: execution });
    try {
      return await execution;
    } finally {
      if (this.preparations.get(request.dispatchRef)?.promise === execution) {
        this.preparations.delete(request.dispatchRef);
      }
    }
  }

  async submitDispatch(request: SubmitDispatchRequest): Promise<SubmittedDispatchResult> {
    const identity = submissionIdentity(request);
    const running = this.submissions.get(request.dispatchRef);
    if (running !== undefined) {
      if (running.identity !== identity) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return await running.promise;
    }
    const execution = this.submitDispatchOnce(request);
    this.submissions.set(request.dispatchRef, { identity, promise: execution });
    try {
      return await execution;
    } finally {
      if (this.submissions.get(request.dispatchRef)?.promise === execution) {
        this.submissions.delete(request.dispatchRef);
      }
    }
  }

  async getDispatch(dispatchRef: string): Promise<RecoveredDispatchResult> {
    return await this.options.journal.getPublic(dispatchRef);
  }

  private async provisionWalletOnce(payload: ProvisionWalletPayload): Promise<Record<string, unknown>> {
    const loginIdentifier = payload.loginIdentifier;
    const chainId = payload.chainId;
    if (loginIdentifier === undefined || chainId === undefined) {
      throw new WorkerRpcError("INVALID_REQUEST", false);
    }
    const email = normalizeEmail(loginIdentifier.value);
    const identityHash = sha256(
      JSON.stringify({ email, chainId: payload.chainId, label: payload.label ?? null })
    );
    const existing = await this.readOptional<ProvisionRecord>(payload.provisioningId);
    if (existing !== undefined) {
      if (existing.identityHash !== identityHash) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      return existing.status === "PROVISIONING"
        ? provisionPublic(await this.refreshProvision(existing))
        : provisionPublic(existing);
    }
    const flow = await this.callProvider(() =>
      this.options.sdk.prepareAuthFlow({ email, chainId })
    );
    const record: ProvisionRecord = {
      version: 1,
      kind: "PROVISION",
      provisioningId: payload.provisioningId,
      identityHash,
      email,
      maskedIdentifier: maskEmail(email),
      chainId: flow.resolvedChainId,
      flow: flow.recommendedFlow,
      originChainId: flow.originChainId ?? flow.resolvedChainId,
      status: "AUTH_REQUIRED",
      expiresAt: new Date(this.now().getTime() + 15 * 60_000).toISOString(),
      ...(flow.caHash === undefined ? {} : { caHash: flow.caHash }),
      ...(flow.caAddress === undefined ? {} : { caAddress: flow.caAddress })
    };
    await this.options.state.write(record.provisioningId, record);
    return provisionPublic(record);
  }

  private async completeReadySession(session: AuthRecord): Promise<AuthRecord> {
    if (
      session.status === "CONSUMED" ||
      session.status === "EXPIRED" ||
      session.status === "FAILED" ||
      !hasRequiredAuthorizationProofs(session)
    ) {
      return session;
    }
    let proofMaterialCanBeRemoved = false;
    if (session.purpose === "WALLET_CREATE") {
      try {
        proofMaterialCanBeRemoved = await this.beginWalletProvision(session);
      } catch (error) {
        if (error instanceof WorkerRpcError && !error.retriable) {
          scrubAuthSecrets(session, "FAILED");
          await this.options.state.write(session.sessionId, session);
          return session;
        }
        throw error;
      }
    }
    const changed = session.status !== "READY" || proofMaterialCanBeRemoved;
    session.status = "READY";
    if (proofMaterialCanBeRemoved) {
      scrubAuthSecrets(session);
    }
    if (changed) {
      await this.options.state.write(session.sessionId, session);
    }
    return session;
  }

  private async beginWalletProvision(session: AuthRecord): Promise<boolean> {
    let provision = await this.readProvision(session.targetId);
    if (provision.status === "ACTIVE") {
      return true;
    }
    if (provision.status === "FAILED") {
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    if (provision.status === "AUTH_REQUIRED") {
      const manager = await this.callProvider(() => this.options.sdk.createManagerWallet());
      provision = {
        ...provision,
        status: "PROVISIONING",
        manager
      };
      await this.options.state.write(provision.provisioningId, provision);
    }
    if (
      provision.status === "PROVISIONING" &&
      provision.manager !== undefined &&
      provision.providerSessionId === undefined
    ) {
      const manager = provision.manager;
      const result = await this.callProvider(() =>
        this.options.sdk.beginWalletProvision({
          flow: provision.flow,
          email: provision.email,
          chainId: provision.originChainId,
          manager,
          guardiansApproved: session.proofs,
          requestId: session.sessionId
        })
      );
      provision = {
        ...provision,
        providerSessionId: requireIdentifier(result.sessionId)
      };
      await this.options.state.write(provision.provisioningId, provision);
    }
    await this.refreshProvision(provision);
    return provision.providerSessionId !== undefined;
  }

  private async refreshProvision(provision: ProvisionRecord): Promise<ProvisionRecord> {
    const providerSessionId = provision.providerSessionId;
    const manager = provision.manager;
    if (
      provision.status !== "PROVISIONING" ||
      providerSessionId === undefined ||
      manager === undefined
    ) {
      return provision;
    }
    const status = await this.callProvider(() =>
      this.options.sdk.checkWalletProvision({
        sessionId: providerSessionId,
        flow: provision.flow
      })
    );
    if (status.status === "pending") {
      return provision;
    }
    if (status.status !== "pass" || status.caHash === undefined || status.caAddress === undefined) {
      const failed = { ...provision, status: "FAILED" as const };
      delete failed.manager;
      await this.options.state.write(failed.provisioningId, failed);
      throw new WorkerRpcError("PROVIDER_ERROR", false);
    }
    const caHash = status.caHash;
    const caAddress = status.caAddress;
    await this.callProvider(() =>
      this.options.sdk.saveManagerWallet({
        email: provision.email,
        chainId: provision.originChainId,
        caHash,
        caAddress,
        manager
      })
    );
    const active: ProvisionRecord = {
      ...provision,
      status: "ACTIVE",
      caHash,
      caAddress
    };
    delete active.manager;
    await this.options.state.write(active.provisioningId, active);
    return active;
  }

  private async prepareDispatchOnce(request: PrepareDispatchRequest): Promise<PreparedDispatchResult> {
    const caSessionRef = request.caSessionRef;
    if (caSessionRef === undefined) {
      throw new WorkerRpcError("CA_AUTH_REQUIRED", false);
    }
    const preparation = {
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash: request.payloadHash,
      walletRef: request.walletRef,
      operation: request.operation,
      chainId: request.chainId,
      createdAt: this.now()
    };
    const existing = await this.options.journal.findPreparation(preparation);
    if (existing !== undefined) {
      await this.consumePreparedAuthorization(request, true);
      return existing;
    }
    const auth = await this.requireActiveAuth(caSessionRef);
    if (
      auth.status !== "READY" ||
      auth.purpose !== "INTENT_SEND" ||
      auth.targetId !== request.prepareId ||
      auth.chainId !== request.chainId ||
      auth.payloadHash !== request.payloadHash.toLowerCase() ||
      auth.walletRef !== request.walletRef ||
      auth.operation !== request.operation ||
      (auth.operation === "CA_GUARDIAN_MUTATION" &&
        auth.guardianAction !== requireGuardianAction(request.immutablePayload.action))
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const authorization = resolveDispatchAuthorization(auth, request);
    const provision = await this.readProvision(request.walletRef);
    if (
      provision.status !== "ACTIVE" ||
      provision.caHash === undefined ||
      provision.caAddress === undefined
    ) {
      throw new WorkerRpcError("RESOURCE_NOT_FOUND", false);
    }
    assertDispatchProvisionBinding(request, provision);
    const caHash = provision.caHash;
    const caAddress = provision.caAddress;
    const claim = await this.options.journal.claimPreparation(preparation);
    if (claim.outcome === "EXISTING") {
      await this.consumePreparedAuthorization(request, true);
      return claim.prepared;
    }
    const signed = await this.callProvider(() =>
      this.options.sdk.prepareSignedTransaction({
        request,
        wallet: {
          email: provision.email,
          caHash,
          caAddress,
          originChainId: provision.originChainId
        },
        guardiansApproved: authorization.guardiansApproved,
        ...(authorization.guardianMutationTarget === undefined
          ? {}
          : { guardianMutationTarget: authorization.guardianMutationTarget }),
        ...(auth.operation === "CA_RECOVER"
          ? { loginGuardianIdentifierHash: requireLoginGuardianHash(auth.guardians) }
          : {})
      })
    );
    try {
      if (!digestPattern.test(signed.txId) || signed.signedTransaction.byteLength === 0) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const signedDigest = sha256(signed.signedTransaction);
      const prepared = await this.options.journal.persistSigned(
        {
          dispatchRef: request.dispatchRef,
          prepareId: request.prepareId,
          payloadHash: request.payloadHash,
          walletRef: request.walletRef,
          operation: request.operation,
          chainId: request.chainId,
          txId: signed.txId,
          signedDigest,
          signedTransaction: signed.signedTransaction,
          createdAt: this.now()
        },
        claim.claimToken
      );
      await this.consumePreparedAuthorization(request, false, auth);
      return prepared;
    } finally {
      signed.signedTransaction.fill(0);
    }
  }

  private async submitDispatchOnce(request: SubmitDispatchRequest): Promise<SubmittedDispatchResult> {
    const loaded = await this.options.journal.loadSigned(request);
    try {
      if (loaded.record.state !== "SUBMITTED") {
        const result = await this.callProvider(() =>
          this.options.sdk.submitSignedTransaction({
            chainId: loaded.record.chainId,
            signedTransaction: loaded.signedTransaction,
            txId: loaded.record.txId
          })
        );
        if (
          result.duplicate !== true &&
          (result.txId === undefined || result.txId.toLowerCase() !== loaded.record.txId)
        ) {
          throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
        }
        await this.options.journal.markSubmitted(request, this.now());
      }
      return {
        dispatchRef: loaded.record.dispatchRef,
        txId: loaded.record.txId,
        signedDigest: loaded.record.signedDigest,
        state: "SUBMITTED"
      };
    } finally {
      loaded.signedTransaction.fill(0);
    }
  }

  private async loadAuthorizationProvision(payload: StartCaAuthorizationPayload): Promise<ProvisionRecord> {
    const provisionId = payload.purpose === "WALLET_CREATE" ? payload.targetId : payload.walletRef;
    if (provisionId === undefined) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const provision = await this.readProvision(provisionId);
    if (
      (payload.purpose === "WALLET_CREATE" && provision.status !== "AUTH_REQUIRED" && provision.status !== "PROVISIONING") ||
      (payload.purpose === "INTENT_SEND" && provision.status !== "ACTIVE")
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    return provision;
  }

  private async resolveGuardians(
    flow: CaPreparedAuthFlow,
    email: string,
    chainId: WorkerChainId
  ): Promise<PrivateGuardian[]> {
    const values = flow.guardians?.length
      ? flow.guardians
      : [{ identifier: email, type: "EMAIL", isLoginGuardian: true }];
    const result: PrivateGuardian[] = [];
    for (const value of values) {
      const verifier =
        value.verifierId === undefined
          ? await this.callProvider(() => this.options.sdk.getVerifier({ chainId }))
          : { id: value.verifierId, name: "Portkey verifier" };
      const identifier = normalizeEmail(value.identifier);
      const identifierHash = value.identifierHash ?? sha256(identifier);
      const verifierId = requireIdentifier(verifier.id);
      result.push({
        guardianRef: `guardian_${sha256(`${identifierHash}:${value.type}:${verifierId}`).slice(0, 24)}`,
        type: String(value.type).toUpperCase(),
        display: maskEmail(identifier),
        verifierOptions: [{ verifierId, name: publicText(verifier.name) }],
        identifier,
        identifierHash,
        loginType: value.type,
        isLoginGuardian: value.isLoginGuardian === true
      });
    }
    return result;
  }

  private async resolveGuardianMutation(
    payload: StartCaAuthorizationPayload,
    accountGuardians: PrivateGuardian[],
    chainId: WorkerChainId
  ): Promise<
    | {
        target: ResolvedGuardianMutationTarget;
        guardians: PrivateGuardian[];
        requiredProofs: number;
      }
    | undefined
  > {
    if (payload.operation !== "CA_GUARDIAN_MUTATION") {
      if (payload.guardianAction !== undefined || payload.guardianTarget !== undefined) {
        throw new WorkerRpcError("CA_AUTH_INVALID", false);
      }
      return undefined;
    }
    const action = requireGuardianAction(payload.guardianAction);
    const input = payload.guardianTarget;
    if (input === undefined || loginTypeValue(input.type) !== 0) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const requestedIdentifier = input.identifier.trim().toLowerCase();
    if (action === "add") {
      const identifier = normalizeEmail(requestedIdentifier);
      const identifierHash = sha256(identifier);
      if (
        accountGuardians.some(
          (guardian) =>
            guardian.identifierHash.toLowerCase() === identifierHash ||
            guardian.identifier.toLowerCase() === identifier
        )
      ) {
        throw new WorkerRpcError("CA_AUTH_INVALID", false);
      }
      const verifier =
        input.verifierId === undefined
          ? await this.callProvider(() => this.options.sdk.getVerifier({ chainId }))
          : { id: requireIdentifier(input.verifierId), name: "Portkey verifier" };
      const targetGuardian: PrivateGuardian = {
        guardianRef: `guardian_${sha256(`${identifierHash}:EMAIL:${requireIdentifier(verifier.id)}`).slice(0, 24)}`,
        type: "EMAIL",
        display: maskEmail(identifier),
        verifierOptions: [
          { verifierId: requireIdentifier(verifier.id), name: publicText(verifier.name) }
        ],
        identifier,
        identifierHash,
        loginType: 0,
        isLoginGuardian: false
      };
      if (
        accountGuardians.some((guardian) =>
          guardian.verifierOptions.some(
            (option) => option.verifierId === targetGuardian.verifierOptions[0]!.verifierId
          )
        )
      ) {
        throw new WorkerRpcError("CA_AUTH_INVALID", false);
      }
      return {
        target: {
          action,
          identifier,
          identifierHash,
          type: 0,
          guardianRef: targetGuardian.guardianRef,
          newVerifierId: targetGuardian.verifierOptions[0]!.verifierId
        },
        guardians: [...accountGuardians, targetGuardian],
        requiredProofs: approvalCount(accountGuardians.length) + 1
      };
    }

    const targetType = loginTypeValue(input.type);
    const matchingTargets = accountGuardians.filter(
      (guardian) =>
        loginTypeValue(guardian.loginType) === targetType &&
        (guardian.identifier.toLowerCase() === requestedIdentifier ||
          guardian.identifierHash.toLowerCase() === requestedIdentifier)
    );
    if (matchingTargets.length !== 1) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const target = matchingTargets[0]!;
    const previousVerifierId = target.verifierOptions[0]?.verifierId;
    if (previousVerifierId === undefined) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const newVerifierId =
      action === "update" ? requireGuardianVerifierId(input.verifierId) : undefined;
    if (
      action === "remove" &&
      input.verifierId !== undefined &&
      requireGuardianVerifierId(input.verifierId) !== previousVerifierId
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    if (newVerifierId === previousVerifierId) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    if (
      newVerifierId !== undefined &&
      accountGuardians.some(
        (guardian) =>
          guardian.guardianRef !== target.guardianRef &&
          guardian.verifierOptions.some((option) => option.verifierId === newVerifierId)
      )
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const approvalGuardians = accountGuardians.filter(
      (guardian) => guardian.guardianRef !== target.guardianRef
    );
    const requiredProofs = approvalCount(approvalGuardians.length);
    if (requiredProofs === 0) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    return {
      target: {
        action,
        identifier: target.identifier,
        identifierHash: target.identifierHash,
        type: loginTypeValue(target.loginType),
        guardianRef: target.guardianRef,
        previousVerifierId,
        ...(newVerifierId === undefined ? {} : { newVerifierId })
      },
      guardians: approvalGuardians,
      requiredProofs
    };
  }

  private async requireActiveAuth(sessionId: string, allowExpired = false): Promise<AuthRecord> {
    const session = await this.readRequired<AuthRecord>(sessionId, "AUTH");
    if (
      session.status !== "CONSUMED" &&
      session.status !== "EXPIRED" &&
      session.status !== "FAILED" &&
      new Date(session.expiresAt).getTime() <= this.now().getTime()
    ) {
      scrubAuthSecrets(session, "EXPIRED");
      await this.options.state.write(session.sessionId, session);
    }
    if (session.status === "EXPIRED" || session.status === "FAILED") {
      if (allowExpired) return session;
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    return session;
  }

  private async consumePreparedAuthorization(
    request: PrepareDispatchRequest,
    allowExpired: boolean,
    current?: AuthRecord
  ): Promise<void> {
    const sessionRef = request.caSessionRef;
    if (sessionRef === undefined) {
      throw new WorkerRpcError("CA_AUTH_REQUIRED", false);
    }
    const auth = current ?? (await this.readRequired<AuthRecord>(sessionRef, "AUTH"));
    if (
      auth.purpose !== "INTENT_SEND" ||
      auth.targetId !== request.prepareId ||
      auth.chainId !== request.chainId ||
      auth.payloadHash !== request.payloadHash.toLowerCase() ||
      auth.walletRef !== request.walletRef ||
      auth.operation !== request.operation ||
      (auth.operation === "CA_GUARDIAN_MUTATION" &&
        auth.guardianAction !== requireGuardianAction(request.immutablePayload.action)) ||
      (auth.status !== "READY" &&
        auth.status !== "CONSUMED" &&
        !(allowExpired && auth.status === "EXPIRED"))
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    assertGuardianMutationTargetMatches(auth, request);
    if (auth.status !== "CONSUMED" || auth.proofs.length > 0 || auth.challenges.length > 0) {
      scrubAuthSecrets(auth, "CONSUMED");
      await this.options.state.write(auth.sessionId, auth);
    }
  }

  private async readProvision(provisioningId: string): Promise<ProvisionRecord> {
    return await this.readRequired<ProvisionRecord>(provisioningId, "PROVISION");
  }

  private async readRequired<T extends CaStateRecord>(id: string, kind: T["kind"]): Promise<T> {
    const value = await this.readOptional<T>(id);
    if (value === undefined || value.kind !== kind) {
      throw new WorkerRpcError("RESOURCE_NOT_FOUND", false);
    }
    return value;
  }

  private async readOptional<T extends CaStateRecord>(id: string): Promise<T | undefined> {
    const value = (await this.options.state.read(id)) as T | undefined;
    if (value === undefined) {
      return undefined;
    }
    const recordId = value.kind === "AUTH" ? value.sessionId : value.provisioningId;
    if (recordId !== id) {
      throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
    }
    return value;
  }

  private async callProvider<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof WorkerRpcError) {
        throw error;
      }
      throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
    }
  }

  private async withSessionLock<Result>(
    sessionId: string,
    operation: () => Promise<Result>
  ): Promise<Result> {
    const previous = this.sessionTails.get(sessionId) ?? Promise.resolve();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(async () => await gate);
    this.sessionTails.set(sessionId, tail);
    await previous;
    try {
      return await operation();
    } finally {
      release?.();
      if (this.sessionTails.get(sessionId) === tail) {
        this.sessionTails.delete(sessionId);
      }
    }
  }

  private scheduleCleanup(): void {
    if (this.cleanupRunning !== undefined || this.closed) {
      return;
    }
    const running = this.sweepExpiredSessions()
      .then(() => {
        this.cleanupHealthy = true;
      })
      .catch(() => {
        this.cleanupHealthy = false;
      })
      .finally(() => {
        if (this.cleanupRunning === running) {
          this.cleanupRunning = undefined;
        }
      });
    this.cleanupRunning = running;
  }

  private async sweepExpiredSessions(): Promise<void> {
    const sessionIds = await this.options.state.listAuthSessionIds();
    for (const sessionId of sessionIds) {
      await this.withSessionLock(sessionId, async () => {
        const session = await this.readRequired<AuthRecord>(sessionId, "AUTH");
        const expiresAt = Date.parse(session.expiresAt);
        if (Number.isNaN(expiresAt)) {
          throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
        }
        const expired = expiresAt + this.cleanupGraceMs <= this.now().getTime();
        const terminalStatus =
          session.status === "CONSUMED" ||
          session.status === "EXPIRED" ||
          session.status === "FAILED"
            ? session.status
            : undefined;
        if (terminalStatus === undefined && !expired) {
          return;
        }
        const status = terminalStatus ?? "EXPIRED";
        if (
          session.status !== status ||
          session.proofs.length > 0 ||
          session.challenges.length > 0
        ) {
          scrubAuthSecrets(session, status);
          await this.options.state.write(session.sessionId, session);
        }
      });
    }
  }
}

export interface CaWorkerStateStoreOptions {
  dataDir: string;
  key: Uint8Array;
  production?: boolean;
}

interface EncryptedCaStateFile {
  version: 1;
  idHash: string;
  encrypted: EncryptedSignedTransaction;
}

export class CaWorkerStateStore {
  private readonly key: Buffer;
  private closed = false;

  private constructor(
    private readonly dataDir: string,
    key: Uint8Array,
    private readonly production: boolean
  ) {
    this.key = Buffer.from(key);
  }

  static async open(options: CaWorkerStateStoreOptions): Promise<CaWorkerStateStore> {
    if (options.key.byteLength !== 32) {
      throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
    }
    await mkdir(options.dataDir, { recursive: true, mode: 0o700 });
    await chmod(options.dataDir, 0o700);
    const metadata = await lstat(options.dataDir);
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
    }
    const store = new CaWorkerStateStore(
      options.dataDir,
      options.key,
      options.production ?? false
    );
    return store;
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.key.fill(0);
  }

  async read(id: string): Promise<unknown | undefined> {
    this.assertOpen();
    const path = join(this.dataDir, this.fileNameForTest(id));
    let bytes: Buffer;
    try {
      const metadata = await lstat(path);
      if (!metadata.isFile() || metadata.isSymbolicLink()) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      if (this.production && (metadata.mode & 0o077) !== 0) {
        throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
      }
      bytes = await readFile(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      if (error instanceof WorkerRpcError) {
        throw error;
      }
      throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
    }
    const decoded = this.decode(bytes);
    if (decoded.idHash !== sha256(id)) {
      throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
    }
    return decoded.value;
  }

  async listAuthSessionIds(): Promise<string[]> {
    this.assertOpen();
    let entries;
    try {
      entries = await readdir(this.dataDir, { withFileTypes: true });
    } catch {
      throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
    }
    const sessionIds: string[] = [];
    for (const entry of entries) {
      if (!/^[a-f0-9]{64}\.json$/u.test(entry.name)) {
        continue;
      }
      if (!entry.isFile() || entry.isSymbolicLink()) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      let bytes: Buffer;
      try {
        const path = join(this.dataDir, entry.name);
        const metadata = await lstat(path);
        if (
          !metadata.isFile() ||
          metadata.isSymbolicLink() ||
          (this.production && (metadata.mode & 0o077) !== 0)
        ) {
          throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
        }
        bytes = await readFile(path);
      } catch (error) {
        if (error instanceof WorkerRpcError) {
          throw error;
        }
        throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
      }
      const decoded = this.decode(bytes);
      if (`${decoded.idHash}.json` !== entry.name) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      if (decoded.value.kind === "AUTH") {
        sessionIds.push(decoded.value.sessionId);
      }
    }
    return sessionIds;
  }

  async write(id: string, value: CaStateRecord): Promise<void> {
    this.assertOpen();
    const recordId = value.kind === "AUTH" ? value.sessionId : value.provisioningId;
    if (recordId !== id) {
      throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
    }
    const idHash = sha256(id);
    const plaintext = Buffer.from(JSON.stringify(value));
    const envelope: EncryptedCaStateFile = {
      version: 1,
      idHash,
      encrypted: encryptSignedBytes(plaintext, this.key, stateAuthenticatedData(idHash))
    };
    plaintext.fill(0);
    const target = join(this.dataDir, this.fileNameForTest(id));
    const temporary = `${target}.${randomBytes(8).toString("hex")}.tmp`;
    let handle;
    try {
      handle = await open(temporary, "wx", 0o600);
      await handle.writeFile(JSON.stringify(envelope));
      await handle.sync();
      await handle.close();
      handle = undefined;
      await chmod(temporary, 0o600);
      await rename(temporary, target);
      await chmod(target, 0o600);
    } catch {
      await handle?.close();
      try {
        await unlink(temporary);
      } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code !== "ENOENT") {
          throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
        }
      }
      throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
    }
  }

  fileNameForTest(id: string): string {
    return `${sha256(requireIdentifier(id))}.json`;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
    }
  }

  private decode(bytes: Buffer): { idHash: string; value: CaStateRecord } {
    if (bytes.byteLength === 0 || bytes.byteLength > 4_194_304) {
      throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
    }
    try {
      const envelope = JSON.parse(bytes.toString("utf8")) as EncryptedCaStateFile;
      if (envelope.version !== 1 || !digestPattern.test(envelope.idHash)) {
        throw new Error("invalid state envelope");
      }
      const plaintext = decryptSignedBytes(
        envelope.encrypted,
        this.key,
        stateAuthenticatedData(envelope.idHash)
      );
      try {
        const value = JSON.parse(plaintext.toString("utf8")) as CaStateRecord;
        if (!isRecord(value) || value.version !== 1) {
          throw new Error("invalid state record");
        }
        const recordId = value.kind === "AUTH" ? value.sessionId : value.provisioningId;
        if (sha256(requireIdentifier(recordId)) !== envelope.idHash) {
          throw new Error("state record identity mismatch");
        }
        return { idHash: envelope.idHash, value };
      } finally {
        plaintext.fill(0);
      }
    } catch (error) {
      if (error instanceof WorkerRpcError) {
        throw error;
      }
      throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
    }
  }
}

const digestPattern = /^[a-f0-9]{64}$/u;
const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

function provisionPublic(record: ProvisionRecord): Record<string, unknown> {
  const common = {
    provisioningId: record.provisioningId,
    walletType: "CA" as const,
    status: record.status,
    providerRef: record.provisioningId,
    maskedIdentifier: record.maskedIdentifier,
    expiresAt: record.expiresAt
  };
  if (record.status !== "ACTIVE" || record.caAddress === undefined || record.caHash === undefined) {
    const { providerRef: _providerRef, ...pending } = common;
    return record.status === "AUTH_REQUIRED" ? common : pending;
  }
  const baseAddress = parseAelfAddress(record.caAddress).baseAddress;
  return {
    ...common,
    baseAddress,
    aelfAddress: formatAelfAddress(baseAddress, "AELF"),
    tdvvAddress: formatAelfAddress(baseAddress, "tDVV"),
    caHash: record.caHash,
    caAddress: record.caAddress
  };
}

function authPublic(record: AuthRecord): CaAuthSessionPublic {
  return {
    sessionId: record.sessionId,
    purpose: record.purpose,
    targetId: record.targetId,
    chainId: record.chainId,
    status: record.status,
    requiredProofs: record.requiredProofs,
    acceptedProofs: acceptedProofCount(record),
    ready: record.status === "READY",
    guardians: record.guardians.map(
      ({
        identifier: _identifier,
        identifierHash: _hash,
        loginType: _type,
        isLoginGuardian: _isLogin,
        ...value
      }) => value
    ),
    expiresAt: record.expiresAt
  };
}

function proofReceipts(
  record: AuthRecord
): Array<{ guardianRef: string; verifierId: string; idempotencyKey: string }> {
  return (
    record.proofReceipts ??
    record.proofs.map((proof) => ({
      guardianRef: proof.guardianRef,
      verifierId: proof.verifierId,
      idempotencyKey: proof.idempotencyKey
    }))
  );
}

function acceptedProofCount(record: AuthRecord): number {
  const count = record.acceptedProofs ?? proofReceipts(record).length;
  if (!Number.isSafeInteger(count) || count < 0 || count > record.requiredProofs) {
    throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
  }
  return count;
}

function hasRequiredAuthorizationProofs(record: AuthRecord): boolean {
  if (acceptedProofCount(record) < record.requiredProofs) {
    return false;
  }
  const target = record.guardianMutationTarget;
  return (
    target?.action !== "add" ||
    proofReceipts(record).some((proof) => proof.guardianRef === target.guardianRef)
  );
}

function assertGuardianProofSlotAvailable(record: AuthRecord, guardianRef: string): void {
  const target = record.guardianMutationTarget;
  if (target?.action !== "add" || guardianRef === target.guardianRef) {
    return;
  }
  const approvedCount = proofReceipts(record).filter(
    (proof) => proof.guardianRef !== target.guardianRef
  ).length;
  if (approvedCount >= record.requiredProofs - 1) {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
}

function resolveDispatchAuthorization(
  record: AuthRecord,
  request: PrepareDispatchRequest
): {
  guardiansApproved: CaApprovedGuardian[];
  guardianMutationTarget?: CaGuardianMutationTarget;
} {
  assertGuardianMutationTargetMatches(record, request);
  const target = record.guardianMutationTarget;
  if (target === undefined) {
    return { guardiansApproved: record.proofs.map(toDispatchApprovedGuardian) };
  }
  const targetProof = record.proofs.find((proof) => proof.guardianRef === target.guardianRef);
  const approvals = record.proofs
    .filter((proof) => proof.guardianRef !== target.guardianRef)
    .map(toDispatchApprovedGuardian);
  if (target.action === "add") {
    if (
      targetProof === undefined ||
      target.newVerifierId === undefined ||
      targetProof.identifierHash.toLowerCase() !== target.identifierHash.toLowerCase() ||
      loginTypeValue(targetProof.type) !== target.type ||
      targetProof.verifierId !== target.newVerifierId ||
      approvals.length < record.requiredProofs - 1
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    return {
      guardiansApproved: approvals,
      guardianMutationTarget: {
        ...target,
        proof: toDispatchApprovedGuardian(targetProof)
      }
    };
  }
  if (
    targetProof !== undefined ||
    target.previousVerifierId === undefined ||
    approvals.length < record.requiredProofs
  ) {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
  return { guardiansApproved: approvals, guardianMutationTarget: target };
}

function toDispatchApprovedGuardian(
  proof: CaApprovedGuardian & { idempotencyKey: string }
): CaApprovedGuardian {
  return {
    guardianRef: proof.guardianRef,
    identifier: proof.identifier,
    identifierHash: proof.identifierHash,
    type: proof.type,
    verifierId: proof.verifierId,
    signature: proof.signature,
    verificationDoc: proof.verificationDoc
  };
}

function assertGuardianMutationTargetMatches(
  record: AuthRecord,
  request: PrepareDispatchRequest
): void {
  if (request.operation !== "CA_GUARDIAN_MUTATION") {
    if (record.guardianMutationTarget !== undefined || record.guardianAction !== undefined) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    return;
  }
  const target = record.guardianMutationTarget;
  if (target === undefined) {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
  try {
    const action = requireGuardianAction(request.immutablePayload.action);
    const guardian = requireRecord(request.immutablePayload.guardian);
    const identifier = readString(guardian, "identifier").trim().toLowerCase();
    const typeValue = guardian.type;
    if (typeof typeValue !== "string" && typeof typeValue !== "number") {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const verifierValue = guardian.verifierId;
    if (verifierValue !== undefined && typeof verifierValue !== "string") {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const verifierId = verifierValue?.trim();
    if (
      action !== record.guardianAction ||
      action !== target.action ||
      loginTypeValue(typeValue) !== target.type ||
      (identifier !== target.identifier.toLowerCase() &&
        identifier !== target.identifierHash.toLowerCase()) ||
      (action === "add" &&
        (target.newVerifierId === undefined ||
          (verifierId !== undefined && verifierId !== target.newVerifierId))) ||
      (action === "remove" &&
        (target.previousVerifierId === undefined ||
          (verifierId !== undefined && verifierId !== target.previousVerifierId))) ||
      (action === "update" &&
        (target.previousVerifierId === undefined ||
          target.newVerifierId === undefined ||
          verifierId !== target.newVerifierId))
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
  } catch (error) {
    if (error instanceof WorkerRpcError && error.code === "CA_AUTH_INVALID") {
      throw error;
    }
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
}

function requireLoginGuardianHash(guardians: readonly PrivateGuardian[]): string {
  const guardian = guardians.find((value) => value.isLoginGuardian);
  if (guardian === undefined || !digestPattern.test(guardian.identifierHash.toLowerCase())) {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
  return guardian.identifierHash.toLowerCase();
}

function scrubAuthSecrets(
  record: AuthRecord,
  status?: "CONSUMED" | "EXPIRED" | "FAILED"
): void {
  record.acceptedProofs = acceptedProofCount(record);
  record.proofReceipts = proofReceipts(record);
  record.proofs = [];
  record.challenges = [];
  if (status !== undefined) {
    record.status = status;
  }
}

function requireGuardian(
  session: AuthRecord,
  guardianRef: string,
  verifierId: string
): PrivateGuardian {
  const guardian = session.guardians.find((value) => value.guardianRef === guardianRef);
  if (
    guardian === undefined ||
    !guardian.verifierOptions.some((value) => value.verifierId === verifierId)
  ) {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
  return guardian;
}

function challengePublic(sessionId: string, record: ChallengeRecord) {
  return {
    sessionId,
    guardianRef: record.guardianRef,
    status: "CODE_SENT" as const,
    expiresAt: record.expiresAt
  };
}

function provisionIdentity(payload: ProvisionWalletPayload): string {
  return JSON.stringify({
    walletType: payload.walletType,
    label: payload.label ?? null,
    chainId: payload.chainId ?? null,
    loginIdentifier: payload.loginIdentifier ?? null
  });
}

function preparationIdentity(request: PrepareDispatchRequest): string {
  return JSON.stringify({
    dispatchRef: request.dispatchRef,
    prepareId: request.prepareId,
    payloadHash: request.payloadHash.toLowerCase(),
    walletType: request.walletType,
    walletRef: request.walletRef,
    operation: request.operation,
    chainId: request.chainId,
    caSessionRef: request.caSessionRef ?? null
  });
}

function submissionIdentity(request: SubmitDispatchRequest): string {
  return JSON.stringify({
    dispatchRef: request.dispatchRef,
    prepareId: request.prepareId,
    payloadHash: request.payloadHash.toLowerCase(),
    txId: request.txId.toLowerCase(),
    signedDigest: request.signedDigest.toLowerCase()
  });
}

function assertAuthIdentity(record: AuthRecord, payload: StartCaAuthorizationPayload): void {
  if (
    record.purpose !== payload.purpose ||
    record.targetId !== payload.targetId ||
    record.chainId !== payload.chainId ||
    record.payloadHash !== payload.payloadHash.toLowerCase() ||
    record.walletRef !== payload.walletRef ||
    record.operation !== payload.operation ||
    record.guardianAction !== payload.guardianAction ||
    record.guardianTargetHash !==
      (payload.guardianTarget === undefined
        ? undefined
        : guardianTargetIdentity(payload.guardianTarget))
  ) {
    throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
  }
}

function assertAuthorizationFlowMatchesProvision(
  provision: ProvisionRecord,
  flow: CaPreparedAuthFlow,
  payload: StartCaAuthorizationPayload
): void {
  const resolvedOriginChainId = flow.originChainId ?? flow.resolvedChainId;
  const walletCreateMatches =
    payload.purpose === "WALLET_CREATE" &&
    payload.chainId === provision.chainId &&
    flow.recommendedFlow === provision.flow &&
    flow.resolvedChainId === provision.chainId &&
    resolvedOriginChainId === provision.originChainId &&
    flow.caHash === provision.caHash &&
    flow.caAddress === provision.caAddress;
  const activeIntentMatches =
    payload.purpose === "INTENT_SEND" &&
    provision.status === "ACTIVE" &&
    flow.recommendedFlow === "recovery" &&
    flow.resolvedChainId === provision.originChainId &&
    resolvedOriginChainId === provision.originChainId &&
    flow.caHash === provision.caHash &&
    flow.caAddress === provision.caAddress;
  if (!walletCreateMatches && !activeIntentMatches) {
    throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
  }
}

function assertDispatchProvisionBinding(
  request: PrepareDispatchRequest,
  provision: ProvisionRecord
): void {
  try {
    const payload = request.immutablePayload;
    const expectedFromAddress = formatAelfAddress(
      parseAelfAddress(provision.caAddress ?? "").baseAddress,
      request.chainId
    );
    if (
      payload.operation !== request.operation ||
      payload.chainId !== request.chainId ||
      payload.fromAddress !== expectedFromAddress
    ) {
      throw new Error("dispatch source does not match provision");
    }
    if (
      (request.operation === "CA_RECOVER" || request.operation === "CA_GUARDIAN_MUTATION") &&
      (payload.caHash !== provision.caHash || payload.caAddress !== provision.caAddress)
    ) {
      throw new Error("CA metadata does not match provision");
    }
  } catch {
    throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
  }
}

function operationTypeFor(
  payload: StartCaAuthorizationPayload,
  flow: "register" | "recovery"
): number {
  if (payload.purpose === "WALLET_CREATE") {
    return flow === "register" ? 1 : 2;
  }
  if (payload.operation === "TRANSFER") {
    return 10;
  }
  if (payload.operation === "CA_RECOVER") {
    return 2;
  }
  if (payload.operation === "CA_GUARDIAN_MUTATION") {
    const action = requireGuardianAction(payload.guardianAction);
    return action === "add" ? 3 : action === "remove" ? 4 : 5;
  }
  return 8;
}

function approvalCount(count: number): number {
  if (count <= 0) {
    return 1;
  }
  return count <= 3 ? count : Math.floor((count * 3) / 5) + 1;
}

function normalizeEmail(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(normalized) || normalized.length > 254) {
    throw new WorkerRpcError("INVALID_REQUEST", false);
  }
  return normalized;
}

function maskEmail(value: string): string {
  const [local = "", domain = ""] = value.split("@", 2);
  return `${local.slice(0, 1)}***@${domain}`;
}

function requireIdentifier(value: string): string {
  if (!identifierPattern.test(value)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function publicText(value: string): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 256 || /[\u0000\r\n]/u.test(normalized)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return normalized;
}

function requireSecretText(value: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1_000_000) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function stateAuthenticatedData(idHash: string): Buffer {
  return Buffer.from(`portkey-ca-state-v1:${idHash}`, "utf8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

export interface PortkeyCaSdkOptions {
  network: "mainnet";
  walletPasswordSource: string;
  homeDir: string;
  rpcUrls: Readonly<Record<WorkerChainId, string>>;
  environment?: NodeJS.ProcessEnv;
  production?: boolean;
  moduleImporter?: (specifier: string) => Promise<unknown>;
}

interface PortkeyCaModule {
  getConfig(input?: { network?: string }): unknown;
  prepareAuthFlow(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  getVerifierServer(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  sendVerificationCode(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  verifyCode(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  createWallet(): unknown;
  registerWallet(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  recoverWallet(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  checkRegisterOrRecoveryStatus(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  saveKeystore(input: Record<string, unknown>): unknown;
  resolveManagerWallet(input: Record<string, unknown>): unknown;
  checkManagerSyncState(config: unknown, input: Record<string, unknown>): Promise<unknown>;
  getChainInfoByChainId(config: unknown, chainId: WorkerChainId): Promise<unknown>;
}

interface AelfConstructor {
  new (provider: unknown): {
    chain: {
      contractAt(address: string, wallet: unknown): Promise<Record<string, unknown>>;
      getChainStatus(): Promise<Record<string, unknown>>;
      getContractFileDescriptorSet(address: string): Promise<unknown>;
      sendTransaction(rawTransaction: string): Promise<Record<string, unknown>>;
    };
  };
  providers: { HttpProvider: new (url: string, timeout?: number) => unknown };
  utils: {
    transaction: { getTransactionId(rawTransaction: string): string };
    transform?: {
      transformMapToArray?: (type: unknown, value: unknown) => Record<string, unknown>;
      transform?: (
        type: unknown,
        value: unknown,
        transformers: unknown
      ) => Record<string, unknown>;
      INPUT_TRANSFORMERS?: unknown;
    };
  };
  pbjs: {
    Root: {
      fromDescriptor(value: unknown, syntax: string): {
        resolveAll?(): void;
        nestedArray: unknown[];
      };
    };
  };
}

interface ResolvedManagerWallet {
  wallet: Record<string, unknown> & { address: string };
  caHash: string | null;
  caAddress: string | null;
  originChainId: WorkerChainId | null;
}

export async function createPortkeyCaSdk(options: PortkeyCaSdkOptions): Promise<CaWorkerSdk> {
  const environment = options.environment ?? process.env;
  const password = resolveEnvironmentSecret(options.walletPasswordSource, environment);
  await ensureCaHome(options.homeDir, options.production ?? false);
  process.env.HOME = options.homeDir;
  const importer = options.moduleImporter ?? importRuntimeModule;
  const module = (await importer("@portkey/ca-agent-skills")) as PortkeyCaModule;
  const AElf = requireAelfConstructor(await importer("aelf-sdk"));
  const config = module.getConfig({ network: options.network });

  return {
    async prepareAuthFlow(input) {
      const output = requireRecord(
        await module.prepareAuthFlow(config, {
          email: input.email,
          network: options.network,
          chainId: input.chainId
        })
      );
      const flow = output.recommendedFlow;
      if (flow !== "register" && flow !== "recovery") {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const resolvedChainId = requireChainId(output.resolvedChainId);
      const originChainId =
        output.originChainId === null || output.originChainId === undefined
          ? null
          : requireChainId(output.originChainId);
      const guardians = Array.isArray(output.guardians)
        ? output.guardians.map(parseSdkGuardian)
        : [];
      return {
        email: input.email,
        recommendedFlow: flow,
        resolvedChainId,
        originChainId,
        guardians,
        ...optionalPublicField(output, "caHash"),
        ...optionalPublicField(output, "caAddress")
      };
    },

    async getVerifier(input) {
      const output = requireRecord(
        await module.getVerifierServer(config, { chainId: input.chainId })
      );
      return {
        id: requireIdentifierField(output, "id"),
        name: publicText(readString(output, "name"))
      };
    },

    async sendVerificationCode(input) {
      const output = requireRecord(await module.sendVerificationCode(config, input));
      return { verifierSessionId: requireIdentifierField(output, "verifierSessionId") };
    },

    async verifyCode(input) {
      const output = requireRecord(await module.verifyCode(config, input));
      return {
        signature: requireSecretText(readString(output, "signature")),
        verificationDoc: requireSecretText(readString(output, "verificationDoc"))
      };
    },

    async createManagerWallet() {
      const output = requireRecord(module.createWallet());
      return {
        address: publicText(readString(output, "address")),
        privateKey: requireSecretText(readString(output, "privateKey")),
        mnemonic: requireSecretText(readString(output, "mnemonic"))
      };
    },

    async beginWalletProvision(input) {
      const context = { clientId: input.manager.address, requestId: input.requestId };
      let output: unknown;
      if (input.flow === "register") {
        const proof = input.guardiansApproved[0];
        if (proof === undefined) {
          throw new WorkerRpcError("CA_AUTH_REQUIRED", false);
        }
        output = await module.registerWallet(config, {
          email: input.email,
          manager: input.manager.address,
          verifierId: proof.verifierId,
          verificationDoc: proof.verificationDoc,
          signature: proof.signature,
          chainId: input.chainId,
          context
        });
      } else {
        output = await module.recoverWallet(config, {
          email: input.email,
          manager: input.manager.address,
          guardiansApproved: input.guardiansApproved.map(toSdkApprovedGuardian),
          chainId: input.chainId,
          context
        });
      }
      return {
        sessionId: requireIdentifierField(requireRecord(output), "sessionId")
      };
    },

    async checkWalletProvision(input) {
      const output = requireRecord(
        await module.checkRegisterOrRecoveryStatus(config, {
          sessionId: input.sessionId,
          type: input.flow
        })
      );
      const status = output.status;
      if (status !== "pass" && status !== "pending" && status !== "fail") {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      return {
        status,
        ...optionalPublicField(output, "caHash"),
        ...optionalPublicField(output, "caAddress")
      };
    },

    async saveManagerWallet(input) {
      module.saveKeystore({
        password,
        privateKey: input.manager.privateKey,
        mnemonic: input.manager.mnemonic,
        caHash: input.caHash,
        caAddress: input.caAddress,
        originChainId: input.chainId,
        network: options.network,
        loginEmail: input.email
      });
      await ensureCaHome(options.homeDir, options.production ?? false);
    },

    async prepareSignedTransaction(input) {
      const resolved = parseResolvedManager(
        module.resolveManagerWallet({
          network: options.network,
          loginEmail: input.wallet.email,
          password
        })
      );
      if (
        resolved.caHash !== input.wallet.caHash ||
        resolved.caAddress !== input.wallet.caAddress
      ) {
        throw new WorkerRpcError("DISPATCH_INTEGRITY_ERROR", false);
      }
      const managerSync = requireRecord(
        await module.checkManagerSyncState(config, {
          caHash: input.wallet.caHash,
          chainId: input.request.chainId,
          managerAddress: resolved.wallet.address
        })
      );
      if (managerSync.isManagerSynced !== true) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const chainInfo = requireRecord(
        await module.getChainInfoByChainId(config, input.request.chainId)
      );
      const rpcUrl = options.rpcUrls[input.request.chainId];
      const aelf = new AElf(new AElf.providers.HttpProvider(rpcUrl, 30_000));
      const operation = await resolveCaContractOperation(
        input.request,
        input.wallet.caHash,
        input.guardiansApproved,
        input.loginGuardianIdentifierHash,
        input.guardianMutationTarget,
        chainInfo,
        aelf,
        AElf
      );
      const contract = await aelf.chain.contractAt(operation.contractAddress, resolved.wallet);
      const method = resolveSignedMethod(contract, operation.methodName);
      const chainStatus = await aelf.chain.getChainStatus();
      const raw = await method.getSignedTx(operation.params, {
        height: requireSafeInteger(chainStatus.BestChainHeight),
        hash: publicText(readString(chainStatus, "BestChainHash"))
      });
      if (typeof raw !== "string" || !/^(?:[a-f0-9]{2})+$/iu.test(raw)) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      const txId = AElf.utils.transaction.getTransactionId(raw).toLowerCase();
      if (!digestPattern.test(txId)) {
        throw new WorkerRpcError("PROVIDER_ERROR", false);
      }
      return { txId, signedTransaction: Buffer.from(raw, "hex") };
    },

    async submitSignedTransaction(input) {
      const aelf = new AElf(
        new AElf.providers.HttpProvider(options.rpcUrls[input.chainId], 30_000)
      );
      try {
        const output = await aelf.chain.sendTransaction(input.signedTransaction.toString("hex"));
        if (isDuplicateNodeResult(output, input.txId)) {
          return { duplicate: true };
        }
        const returnedTxId = readNodeTxId(output);
        return returnedTxId === undefined ? {} : { txId: returnedTxId };
      } catch (error) {
        if (isDuplicateNodeResult(error, input.txId)) {
          return { duplicate: true };
        }
        throw new WorkerRpcError("PROVIDER_UNAVAILABLE", true);
      }
    }
  };
}

async function resolveCaContractOperation(
  request: PrepareDispatchRequest,
  caHash: string,
  guardians: readonly CaApprovedGuardian[],
  loginGuardianIdentifierHash: string | undefined,
  guardianMutationTarget: CaGuardianMutationTarget | undefined,
  chainInfo: Record<string, unknown>,
  aelf: InstanceType<AelfConstructor>,
  AElf: AelfConstructor
): Promise<{ contractAddress: string; methodName: string; params: Record<string, unknown> }> {
  const caContractAddress = publicText(readString(chainInfo, "caContractAddress"));
  const payload = request.immutablePayload;
  if (request.operation === "TRANSFER" || request.operation === "CONTRACT_WRITE") {
    const target = resolveForwardTarget(request, chainInfo);
    const encoded = await encodeManagerForwardCallArgs(
      aelf,
      AElf,
      caHash,
      target.contractAddress,
      target.methodName,
      target.args
    );
    return {
      contractAddress: caContractAddress,
      methodName: "ManagerForwardCall",
      params: {
        ...encoded,
        ...(guardians.length === 0
          ? {}
          : { guardiansApproved: guardians.map(toContractApprovedGuardian) })
      }
    };
  }
  if (request.operation === "CA_GUARDIAN_MUTATION") {
    const action = requireGuardianAction(payload.action);
    const target = guardianMutationTarget;
    if (
      target === undefined ||
      target.action !== action ||
      guardians.length === 0 ||
      guardians.some(
        (guardian) =>
          guardian.identifierHash.toLowerCase() === target.identifierHash.toLowerCase() &&
          loginTypeValue(guardian.type) === target.type
      )
    ) {
      throw new WorkerRpcError("CA_AUTH_INVALID", false);
    }
    const guardianIdentity = {
      identifierHash: target.identifierHash,
      type: target.type
    };
    const guardiansApproved = guardians.map(toContractApprovedGuardian);
    if (action === "add") {
      const proof = target.proof;
      if (
        proof === undefined ||
        target.newVerifierId === undefined ||
        proof.guardianRef !== target.guardianRef ||
        proof.identifierHash.toLowerCase() !== target.identifierHash.toLowerCase() ||
        loginTypeValue(proof.type) !== target.type ||
        proof.verifierId !== target.newVerifierId
      ) {
        throw new WorkerRpcError("CA_AUTH_INVALID", false);
      }
      return {
        contractAddress: caContractAddress,
        methodName: "AddGuardian",
        params: {
          caHash,
          guardianToAdd: {
            ...guardianIdentity,
            verificationInfo: {
              id: proof.verifierId,
              signature: signatureBytes(proof.signature),
              verificationDoc: proof.verificationDoc
            }
          },
          guardiansApproved
        }
      };
    }
    const previousVerifierId = requireGuardianVerifierId(target.previousVerifierId);
    const previousGuardian = {
      ...guardianIdentity,
      verificationInfo: { id: previousVerifierId }
    };
    if (action === "remove") {
      return {
        contractAddress: caContractAddress,
        methodName: "RemoveGuardian",
        params: {
          caHash,
          guardianToRemove: previousGuardian,
          guardiansApproved
        }
      };
    }
    return {
      contractAddress: caContractAddress,
      methodName: "UpdateGuardian",
      params: {
        caHash,
        guardianToUpdatePre: previousGuardian,
        guardianToUpdateNew: {
          ...guardianIdentity,
          verificationInfo: { id: requireGuardianVerifierId(target.newVerifierId) }
        },
        guardiansApproved
      }
    };
  }
  if (request.operation === "CA_RECOVER") {
    const target = requireRecord(payload.recoverTarget);
    if (loginGuardianIdentifierHash === undefined) {
      throw new WorkerRpcError("CA_AUTH_REQUIRED", false);
    }
    return {
      contractAddress: caContractAddress,
      methodName: "SocialRecovery",
      params: {
        loginGuardianIdentifierHash,
        managerInfo: {
          address: readString(target, "identifier"),
          extraData: request.prepareId
        },
        guardiansApproved: guardians.map(toContractApprovedGuardian)
      }
    };
  }
  throw new WorkerRpcError("METHOD_NOT_SUPPORTED", false);
}

function resolveForwardTarget(
  request: PrepareDispatchRequest,
  chainInfo: Record<string, unknown>
): { contractAddress: string; methodName: string; args: Record<string, unknown> } {
  const payload = request.immutablePayload;
  if (request.operation === "TRANSFER") {
    const defaultToken = requireRecord(chainInfo.defaultToken);
    return {
      contractAddress: publicText(readString(defaultToken, "address")),
      methodName: "Transfer",
      args: {
        symbol: readStringValue(payload.symbol, "symbol"),
        to: parseAelfAddress(readStringValue(payload.toAddress, "toAddress")).baseAddress,
        amount: readStringValue(payload.rawAmount, "rawAmount"),
        memo: typeof payload.memo === "string" ? payload.memo : ""
      }
    };
  }
  return {
    contractAddress: parseAelfAddress(
      readStringValue(payload.contractAddress, "contractAddress")
    ).baseAddress,
    methodName: readStringValue(payload.methodName, "methodName"),
    args: requireRecord(payload.params)
  };
}

async function encodeManagerForwardCallArgs(
  aelf: InstanceType<AelfConstructor>,
  AElf: AelfConstructor,
  caHash: string,
  contractAddress: string,
  methodName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const descriptor = await aelf.chain.getContractFileDescriptorSet(contractAddress);
  const root = AElf.pbjs.Root.fromDescriptor(descriptor, "proto3");
  root.resolveAll?.();
  const inputType = findResolvedRequestType(root.nestedArray, methodName.replaceAll(".", ""));
  if (!isRecord(inputType)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  let transformed = args;
  const transform = AElf.utils.transform;
  if (transform?.transformMapToArray !== undefined) {
    transformed = transform.transformMapToArray(inputType, transformed);
  }
  if (transform?.transform !== undefined && transform.INPUT_TRANSFORMERS !== undefined) {
    transformed = transform.transform(inputType, transformed, transform.INPUT_TRANSFORMERS);
  }
  const fromObject = inputType.fromObject;
  const encode = inputType.encode;
  if (typeof fromObject !== "function" || typeof encode !== "function") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const encoded = (encode as (value: unknown) => { finish(): Uint8Array })(
    (fromObject as (value: unknown) => unknown)(transformed)
  ).finish();
  return { caHash, contractAddress, methodName, args: encoded };
}

function findResolvedRequestType(values: unknown[], methodName: string): unknown {
  for (const value of values) {
    if (!isRecord(value)) {
      continue;
    }
    const methods = value.methods;
    if (isRecord(methods) && isRecord(methods[methodName])) {
      const resolved = methods[methodName].resolvedRequestType;
      if (resolved !== undefined) {
        return resolved;
      }
    }
    if (Array.isArray(value.nestedArray)) {
      const nested = findResolvedRequestType(value.nestedArray, methodName);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

function resolveSignedMethod(
  contract: Record<string, unknown>,
  methodName: string
): {
  getSignedTx(
    params: Record<string, unknown>,
    block: { height: number; hash: string }
  ): Promise<string>;
} {
  const matching = Object.keys(contract).find(
    (candidate) => candidate.toLowerCase() === methodName.toLowerCase()
  );
  const method = contract[methodName] ?? (matching === undefined ? undefined : contract[matching]);
  const getSignedTx = (method as { getSignedTx?: unknown } | undefined)?.getSignedTx;
  if (typeof getSignedTx !== "function") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return {
    getSignedTx: getSignedTx.bind(method) as (
      params: Record<string, unknown>,
      block: { height: number; hash: string }
    ) => Promise<string>
  };
}

function toSdkApprovedGuardian(value: CaApprovedGuardian) {
  return {
    identifier: value.identifier,
    identifierHash: value.identifierHash,
    type: value.type,
    verifierId: value.verifierId,
    verificationDoc: value.verificationDoc,
    signature: value.signature
  };
}

function toContractApprovedGuardian(value: CaApprovedGuardian) {
  return {
    type: value.type,
    identifierHash: value.identifierHash,
    verificationInfo: {
      id: value.verifierId,
      signature: signatureBytes(value.signature),
      verificationDoc: value.verificationDoc
    }
  };
}

function parseSdkGuardian(value: unknown): CaSdkGuardian {
  const record = requireRecord(value);
  return {
    identifier: readString(record, "guardianIdentifier"),
    type: typeof record.type === "number" ? record.type : readString(record, "type"),
    ...(typeof record.identifierHash === "string"
      ? { identifierHash: record.identifierHash }
      : {}),
    ...(typeof record.verifierId === "string" ? { verifierId: record.verifierId } : {}),
    ...(typeof record.isLoginGuardian === "boolean"
      ? { isLoginGuardian: record.isLoginGuardian }
      : {})
  };
}

function parseResolvedManager(value: unknown): ResolvedManagerWallet {
  const record = requireRecord(value);
  const wallet = requireRecord(record.wallet);
  const address = publicText(readString(wallet, "address"));
  if (wallet.address !== address) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return {
    wallet: wallet as Record<string, unknown> & { address: string },
    caHash: record.caHash === null ? null : readString(record, "caHash"),
    caAddress: record.caAddress === null ? null : readString(record, "caAddress"),
    originChainId:
      record.originChainId === null ? null : requireChainId(record.originChainId)
  };
}

function optionalPublicField(
  record: Record<string, unknown>,
  field: "caHash" | "caAddress"
): Partial<Record<"caHash" | "caAddress", string>> {
  return typeof record[field] === "string" ? { [field]: publicText(record[field]) } : {};
}

function requireChainId(value: unknown): WorkerChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function requireIdentifierField(record: Record<string, unknown>, field: string): string {
  return requireIdentifier(readString(record, field));
}

function readString(record: Record<string, unknown>, field: string): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function readStringValue(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function requireGuardianAction(value: unknown): "add" | "update" | "remove" {
  if (value !== "add" && value !== "update" && value !== "remove") {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
  return value;
}

function requireGuardianVerifierId(value: string | undefined): string {
  if (value === undefined || !identifierPattern.test(value)) {
    throw new WorkerRpcError("CA_AUTH_INVALID", false);
  }
  return value;
}

function guardianTargetIdentity(input: {
  type: string;
  identifier: string;
  verifierId?: string;
}): string {
  return sha256(
    JSON.stringify({
      type: input.type.trim().toLowerCase(),
      identifier: input.identifier.trim().toLowerCase(),
      verifierId: input.verifierId?.trim() ?? null
    })
  );
}

function requireSafeInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return value;
}

function loginTypeValue(value: string | number): number {
  if (typeof value === "number") {
    if (Number.isInteger(value) && value >= 0 && value <= 6) {
      return value;
    }
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  const normalized = value.trim().toLowerCase();
  const values: Readonly<Record<string, number>> = {
    email: 0,
    phone: 1,
    google: 2,
    apple: 3,
    telegram: 4,
    twitter: 5,
    facebook: 6
  };
  const result = values[normalized];
  if (result === undefined) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return result;
}

function signatureBytes(value: string): Buffer {
  if (!/^(?:[a-f0-9]{2})+$/iu.test(value)) {
    throw new WorkerRpcError("PROVIDER_ERROR", false);
  }
  return Buffer.from(value, "hex");
}

function readNodeTxId(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const candidate = value.TransactionId ?? value.transactionId ?? value.txId;
  return typeof candidate === "string" && digestPattern.test(candidate.toLowerCase())
    ? candidate.toLowerCase()
    : undefined;
}

function isDuplicateNodeResult(value: unknown, txId: string): boolean {
  const text = value instanceof Error
    ? value.message
    : isRecord(value)
      ? JSON.stringify(value)
      : String(value);
  return (
    /already exists|already known|duplicate transaction|transaction.*exist/iu.test(text) &&
    (!/[a-f0-9]{64}/iu.test(text) || text.toLowerCase().includes(txId.toLowerCase()))
  );
}

async function ensureCaHome(homeDir: string, production: boolean): Promise<void> {
  await mkdir(homeDir, { recursive: true, mode: 0o700 });
  await chmod(homeDir, 0o700);
  const metadata = await lstat(homeDir);
  if (
    !metadata.isDirectory() ||
    metadata.isSymbolicLink() ||
    (production && (metadata.mode & 0o077) !== 0)
  ) {
    throw new WorkerRpcError("JOURNAL_UNAVAILABLE", true);
  }
}

function resolveEnvironmentSecret(
  source: string,
  environment: Readonly<Record<string, string | undefined>>
): string {
  const match = /^env:(?<name>[A-Z_][A-Z0-9_]*)$/u.exec(source);
  const value = match?.groups?.name === undefined ? undefined : environment[match.groups.name];
  if (value === undefined || value.length === 0 || /[\u0000\r\n]/u.test(value)) {
    throw new WorkerRpcError("WORKER_UNAVAILABLE", true);
  }
  return value;
}

async function importRuntimeModule(specifier: string): Promise<unknown> {
  return await import(specifier);
}

function requireAelfConstructor(value: unknown): AelfConstructor {
  const candidate = isRecord(value) && value.default !== undefined ? value.default : value;
  if (typeof candidate !== "function") {
    throw new WorkerRpcError("WORKER_UNAVAILABLE", true);
  }
  return candidate as AelfConstructor;
}
