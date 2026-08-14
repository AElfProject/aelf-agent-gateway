import type { SqliteDatabase } from "./client.js";
import {
  createApprovalEventRepository,
  resolveApprovalProvider,
  type ApprovalEvent,
  type ApprovalEventRepository,
  type ApprovalTerminalStatus,
  type CreateApprovalEventInput
} from "./repositories/approval-event-repository.js";
import {
  createCaAuthSessionRepository,
  type CaAuthSession,
  type CaAuthSessionRepository
} from "./repositories/ca-auth-session-repository.js";
import {
  createTxDispatchRepository,
  dispatchMatchesClaim,
  type CreateTxDispatchInput,
  type TxDispatch,
  type TxDispatchRepository
} from "./repositories/tx-dispatch-repository.js";
import {
  createTxIntentRepository,
  type CreateTxIntentInput,
  type TxIntent,
  type TxIntentRepository
} from "./repositories/tx-intent-repository.js";
import {
  createWalletProfileRepository,
  type CreateWalletProfileInput,
  type WalletProfile,
  type WalletProfileRepository
} from "./repositories/wallet-profile-repository.js";
import {
  createWalletProvisionRepository,
  assertOpaqueProviderReference,
  assertSha256Digest,
  normalizeRequiredText,
  toIsoString,
  type CreateWalletProvisionInput,
  type WalletProvision,
  type WalletProvisionRepository
} from "./repositories/wallet-provision-repository.js";
import type { ChainId, TxDispatchOperation, TxIntentStatus } from "./schema.js";
import { createExternalApprovalDeliveryRepository, type ExternalApprovalDeliveryRepository } from "./repositories/external-approval-delivery-repository.js";
import type { CreateExternalApprovalDeliveryInput, ExternalApprovalDelivery } from "../domain/external-approval.js";
import {
  assertExternalApprovalCreateInput,
  assertExternalApprovalDelivery,
  computeEffectiveApprovalExpiry
} from "../domain/external-approval.js";
import { computeApprovalAuthorizationHash } from "../domain/approval-projection.js";

export type AtomicPersistenceErrorCode =
  | "INVALID_ATOMIC_INPUT"
  | "PERSISTED_RESOURCE_NOT_FOUND"
  | "IDEMPOTENCY_PAYLOAD_MISMATCH"
  | "APPROVAL_ALREADY_DECIDED"
  | "INVALID_STATE_TRANSITION"
  | "ATOMIC_STATE_CONFLICT"
  | "WALLET_PROVISION_CONFLICT"
  | "DISPATCH_INTEGRITY_ERROR"
  | "CA_AUTH_REQUIRED";

export class AtomicPersistenceError extends Error {
  readonly code: AtomicPersistenceErrorCode;

  constructor(code: AtomicPersistenceErrorCode, message: string) {
    super(message);
    this.name = "AtomicPersistenceError";
    this.code = code;
  }
}

export type UnitOfWorkBoundary =
  | "intent.inserted"
  | "approval.inserted"
  | "delivery.inserted"
  | "delivery.decision-applied"
  | "approval.external-decided"
  | "intent.external-decision-applied"
  | "intent.approval-attached"
  | "approval.decided"
  | "intent.decision-applied"
  | "wallet-provision.inserted"
  | "wallet-profile.inserted"
  | "wallet-provision.activated"
  | "dispatch.claimed"
  | "dispatch.signed"
  | "dispatch.submitted"
  | "intent.submission-applied"
  | "ca-session.consumed";

export interface GatewayUnitOfWorkOptions {
  onBoundary?(boundary: UnitOfWorkBoundary): void | Promise<void>;
  transactionNow?(): Date | string;
}

export interface CreateIntentWithApprovalInput {
  intent: CreateTxIntentInput;
  approval: CreateApprovalEventInput;
  delivery?: CreateExternalApprovalDeliveryInput;
}

export type AtomicApprovalDecision = "APPROVE" | "DENY" | "EXPIRE";

export interface DecideApprovalInput {
  ownerNyxUserId: string;
  approvalId: string;
  decision: AtomicApprovalDecision;
  decidedAt?: Date | string;
}

export interface ApplyExternalDecisionInput {
  ownerNyxUserId: string;
  deliveryId: string;
  decision: "APPROVED" | "REJECTED" | "EXPIRED";
  decidedAt?: Date | string;
  checkedAt?: Date | string;
  decisionChannel?: "mobile" | "web" | "telegram" | "unknown";
  leaseOwner: string;
  leaseVersion: number;
  nyxRequestId: string;
  subjectId: string;
  authorizationHash: string;
  toolName: string;
  toolCallId: string;
}

export interface FinalizeWalletProvisionInput {
  ownerNyxUserId: string;
  provisionId: string;
  wallet: CreateWalletProfileInput;
  caSessionId?: string;
  updatedAt?: Date | string;
}

export type ClaimDispatchInput = CreateTxDispatchInput;

export interface MarkDispatchSignedInput {
  ownerNyxUserId: string;
  prepareId: string;
  txId: string;
  signedDigest: string;
  signedAt?: Date | string;
}

export interface MarkDispatchSubmittedInput {
  ownerNyxUserId: string;
  prepareId: string;
  txId: string;
  signedDigest: string;
  intentStatus?: Extract<TxIntentStatus, "SENT" | "TX_PENDING">;
  submittedAt?: Date | string;
}

export interface RecoverSubmittedDispatchInput {
  ownerNyxUserId: string;
  prepareId: string;
  operation: TxDispatchOperation;
  chainId: ChainId;
  payloadHash: string;
  workerDispatchRef: string;
  txId: string;
  signedDigest: string;
  intentStatus: Extract<TxIntentStatus, "SENT" | "TX_PENDING">;
}

export interface ClaimCaDispatchInput extends ClaimDispatchInput {
  caSessionId: string;
}

export interface GatewayUnitOfWork {
  createIntentWithApproval(input: CreateIntentWithApprovalInput): Promise<{
    intent: TxIntent;
    approval: ApprovalEvent;
    delivery?: ExternalApprovalDelivery;
  }>;
  decideApprovalAndIntent(input: DecideApprovalInput): Promise<{
    intent: TxIntent;
    approval: ApprovalEvent;
  }>;
  applyExternalDecision(input: ApplyExternalDecisionInput): Promise<{
    intent: TxIntent;
    approval: ApprovalEvent;
    delivery: ExternalApprovalDelivery;
  }>;
  createOrGetWalletProvision(input: CreateWalletProvisionInput): Promise<WalletProvision>;
  finalizeWalletProvision(input: FinalizeWalletProvisionInput): Promise<{
    provision: WalletProvision;
    wallet: WalletProfile;
  }>;
  claimDispatch(input: ClaimDispatchInput): Promise<
    | { outcome: "CLAIMED"; dispatch: TxDispatch }
    | { outcome: "EXISTING"; dispatch: TxDispatch }
  >;
  markDispatchSigned(input: MarkDispatchSignedInput): Promise<TxDispatch>;
  markDispatchSubmitted(input: MarkDispatchSubmittedInput): Promise<{
    dispatch: TxDispatch;
    intent: TxIntent;
  }>;
  recoverSubmittedDispatch(input: RecoverSubmittedDispatchInput): Promise<{
    dispatch: TxDispatch;
    intent: TxIntent;
  }>;
  consumeCaSessionAndClaimDispatch(input: ClaimCaDispatchInput): Promise<{
    outcome: "CLAIMED" | "EXISTING";
    session: CaAuthSession;
    dispatch: TxDispatch;
  }>;
}

export interface AtomicTransactionRepositories {
  currentTimestamp(): Promise<string>;
  walletRepository: WalletProfileRepository;
  txIntentRepository: TxIntentRepository;
  approvalEventRepository: ApprovalEventRepository;
  externalApprovalDeliveryRepository: ExternalApprovalDeliveryRepository;
  walletProvisionRepository: WalletProvisionRepository;
  caAuthSessionRepository: CaAuthSessionRepository;
  txDispatchRepository: TxDispatchRepository;
}

export type AtomicTransactionRunner = <Result>(
  callback: (repositories: AtomicTransactionRepositories) => Promise<Result>
) => Promise<Result>;

const sqliteTransactionTails = new WeakMap<object, Promise<void>>();

export function createSqliteGatewayUnitOfWork(
  db: SqliteDatabase,
  options: GatewayUnitOfWorkOptions = {}
): GatewayUnitOfWork {
  const repositories = createSqliteAtomicRepositories(db);
  const runTransaction: AtomicTransactionRunner = async <Result>(
    callback: (transactionRepositories: AtomicTransactionRepositories) => Promise<Result>
  ) =>
    await runWithSqliteConnectionGate(db.raw, async () => {
      await db.exec("BEGIN IMMEDIATE");
      try {
        const result = await callback(repositories);
        await db.exec("COMMIT");
        return result;
      } catch (error) {
        try {
          await db.exec("ROLLBACK");
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], "Atomic SQLite operation and rollback both failed");
        }
        throw error;
      }
    });

  return createGatewayUnitOfWork(runTransaction, options);
}

export function createGatewayUnitOfWork(
  runTransaction: AtomicTransactionRunner,
  options: GatewayUnitOfWorkOptions = {}
): GatewayUnitOfWork {
  const boundary = async (point: UnitOfWorkBoundary): Promise<void> => {
    await options.onBoundary?.(point);
  };

  return {
    async createIntentWithApproval(input) {
      assertIntentApprovalInput(input);
      return await runTransaction(async (repositories) => {
        const intentInput = { ...input.intent, approvalId: null };
        const intent =
          input.intent.idempotencyKey === undefined || input.intent.idempotencyKey === null
            ? await repositories.txIntentRepository.create(intentInput)
            : await repositories.txIntentRepository.createOrIgnore(intentInput);
        if (intent === undefined) {
          return await resolvePersistedIntentApproval(repositories, input);
        }
        await boundary("intent.inserted");
        const approval = await repositories.approvalEventRepository.create(input.approval);
        await boundary("approval.inserted");
        const attached = await repositories.txIntentRepository.attachApproval(
          intent.ownerNyxUserId,
          intent.id,
          approval.id,
          input.intent.updatedAt ?? input.intent.createdAt ?? new Date()
        );
        if (attached === undefined || attached.approvalId !== approval.id) {
          throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Intent approval attachment was not persisted");
        }
        await boundary("intent.approval-attached");
        if (input.delivery !== undefined) {
          const delivery = await repositories.externalApprovalDeliveryRepository.create({
            ...input.delivery,
            approvalId: approval.id,
            txIntentId: intent.id,
            ownerNyxUserId: intent.ownerNyxUserId
          });
          await boundary("delivery.inserted");
          return { intent: attached, approval, delivery };
        }
        return { intent: attached, approval };
      });
    },

    async decideApprovalAndIntent(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const approvalId = normalizeRequiredText("approvalId", input.approvalId);
      const decidedAt = toIsoString(input.decidedAt ?? new Date());
      return await runTransaction(async (repositories) => {
        const approval = await repositories.approvalEventRepository.getById(approvalId);
        if (approval === undefined || approval.approverNyxUserId !== owner) {
          throw new AtomicPersistenceError("PERSISTED_RESOURCE_NOT_FOUND", "Approval was not found for owner");
        }
        if (approval.provider === "NYXID") {
          throw new AtomicPersistenceError("INVALID_STATE_TRANSITION", "NYXID approval requires verified external evidence");
        }
        const intent = await repositories.txIntentRepository.getByOwner(owner, approval.txIntentId);
        if (intent === undefined || intent.approvalId !== approval.id) {
          throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Approval and intent are not attached consistently");
        }

        const expiredAtDecision = isExpiredAt(decidedAt, approval.expiresAt, intent.expiresAt);
        if (approval.status !== "PENDING" || intent.status !== "PENDING_APPROVAL") {
          if (isIdempotentApprovalTerminal(approval, intent, input.decision, expiredAtDecision)) {
            return { intent, approval };
          }
          if (approval.status !== "PENDING") {
            throw new AtomicPersistenceError(
              "APPROVAL_ALREADY_DECIDED",
              `Approval is already terminal as ${approval.status}`
            );
          }
          throw new AtomicPersistenceError(
            "ATOMIC_STATE_CONFLICT",
            `Intent status ${intent.status} does not match pending approval`
          );
        }
        const target = resolveApprovalTarget(input.decision, expiredAtDecision);

        const approvalTransition = await repositories.approvalEventRepository.transitionStatusIfPending(
          approval.id,
          target.approvalStatus,
          decidedAt
        );
        if (approvalTransition.outcome !== "UPDATED") {
          if (approvalTransition.outcome === "STATE_MISMATCH") {
            const concurrentIntent = await repositories.txIntentRepository.getByOwner(owner, intent.id);
            if (
              concurrentIntent !== undefined &&
              approvalTransition.approval.status === target.approvalStatus &&
              concurrentIntent.status === target.intentStatus
            ) {
              return { intent: concurrentIntent, approval: approvalTransition.approval };
            }
          }
          throw transitionLostError("Approval", approvalTransition);
        }
        await boundary("approval.decided");

        const intentTransition = await repositories.txIntentRepository.updateStatusIfCurrent(owner, intent.id, {
          expectedStatuses: ["PENDING_APPROVAL"],
          status: target.intentStatus,
          ...(target.intentStatus === "EXPIRED" ? { errorCode: "APPROVAL_EXPIRED" } : {}),
          updatedAt: decidedAt
        });
        if (intentTransition.outcome !== "UPDATED") {
          throw transitionLostError("Intent", intentTransition);
        }
        await boundary("intent.decision-applied");
        return { intent: intentTransition.intent, approval: approvalTransition.approval };
      });
    },

    async applyExternalDecision(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const deliveryId = normalizeRequiredText("deliveryId", input.deliveryId);
      const decidedAt = toIsoString(input.decidedAt ?? new Date());
      const checkedAt = toIsoString(input.checkedAt ?? input.decidedAt ?? new Date());
      const leaseOwner = normalizeRequiredText("leaseOwner", input.leaseOwner);
      const leaseVersion = normalizeLeaseVersion(input.leaseVersion);
      const nyxRequestId = normalizeRequiredText("nyxRequestId", input.nyxRequestId);
      const subjectId = normalizeRequiredText("subjectId", input.subjectId);
      const authorizationHash = normalizeRequiredText("authorizationHash", input.authorizationHash);
      const toolName = normalizeRequiredText("toolName", input.toolName);
      const toolCallId = normalizeRequiredText("toolCallId", input.toolCallId);
      return await runTransaction(async (repositories) => {
        const delivery = await repositories.externalApprovalDeliveryRepository.getByOwner(owner, deliveryId);
        if (!delivery || delivery.provider !== "NYXID" || delivery.subjectType !== "TX_INTENT" || delivery.subjectId !== delivery.txIntentId || delivery.toolCallId !== delivery.subjectId) throw new AtomicPersistenceError("PERSISTED_RESOURCE_NOT_FOUND", "External approval delivery was not found for owner");
        try {
          assertExternalApprovalDelivery(delivery);
        } catch {
          throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval persisted evidence is invalid");
        }
        if (subjectId !== delivery.subjectId || nyxRequestId !== delivery.nyxRequestId || toolName !== delivery.toolName || toolCallId !== delivery.toolCallId) throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval correlation does not match persisted delivery");
        const approval = await repositories.approvalEventRepository.getById(delivery.approvalId);
        const intent = await repositories.txIntentRepository.getByOwner(owner, delivery.txIntentId);
        if (!approval || !intent || approval.provider !== "NYXID" || approval.approverNyxUserId !== owner || approval.txIntentId !== intent.id || intent.ownerNyxUserId !== owner || intent.payloadHash !== delivery.payloadHash || intent.operation !== delivery.operation || intent.expiresAt !== delivery.localExpiresAt || approval.expiresAt !== delivery.localExpiresAt) throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval correlation is inconsistent");
        const expectedHash = computeApprovalAuthorizationHash({ subjectType: delivery.subjectType, subjectId: delivery.subjectId, operation: delivery.operation, payloadHash: intent.payloadHash, projectionVersion: delivery.projectionVersion, projectionHash: delivery.projectionHash });
        if (expectedHash !== delivery.authorizationHash || authorizationHash !== delivery.authorizationHash) throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval authorization hash is invalid");
        if (delivery.status === "AMBIGUOUS") throw new AtomicPersistenceError("INVALID_STATE_TRANSITION", "Ambiguous external approval is quarantined");
        const localExpiry = computeEffectiveApprovalExpiry(intent.expiresAt, approval.expiresAt);
        const expired = new Date(decidedAt).getTime() >= new Date(computeEffectiveApprovalExpiry(localExpiry, delivery.externalExpiresAt)).getTime();
        const externalDecision = expired ? "EXPIRED" : input.decision;
        const targetApproval = externalDecision === "APPROVED" ? "APPROVED" : externalDecision === "REJECTED" ? "DENIED" : "EXPIRED";
        const targetIntent = externalDecision === "APPROVED" ? "APPROVED" : externalDecision === "REJECTED" ? "DENIED" : "EXPIRED";
        if (approval.status !== "PENDING" || intent.status !== "PENDING_APPROVAL") {
          if (approval.status === targetApproval && intent.status === targetIntent && delivery.externalDecision === externalDecision) return { intent, approval, delivery };
          throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval terminal state conflicts with local state");
        }
        if (delivery.externalDecision !== "PENDING") throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval decision is terminal while local state is pending");
        const decisionDelivery = await repositories.externalApprovalDeliveryRepository.applyDecision({ ownerNyxUserId: owner, deliveryId, decision: externalDecision, decidedAt, checkedAt, leaseOwner, leaseVersion, nyxRequestId, subjectId, authorizationHash, toolName, toolCallId, ...(input.decisionChannel === undefined ? {} : { channel: input.decisionChannel }) });
        await boundary("delivery.decision-applied");
        const approvalTransition = await repositories.approvalEventRepository.transitionStatusIfPending(approval.id, targetApproval, decidedAt);
        if (approvalTransition.outcome !== "UPDATED") throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External approval transition did not win");
        await boundary("approval.external-decided");
        const intentTransition = await repositories.txIntentRepository.updateStatusIfCurrent(owner, intent.id, { expectedStatuses: ["PENDING_APPROVAL"], status: targetIntent, ...(targetIntent === "EXPIRED" ? { errorCode: "APPROVAL_EXPIRED" } : {}), updatedAt: decidedAt });
        if (intentTransition.outcome !== "UPDATED") throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "External intent transition did not win");
        await boundary("intent.external-decision-applied");
        return { intent: intentTransition.intent, approval: approvalTransition.approval, delivery: decisionDelivery };
      });
    },

    async createOrGetWalletProvision(input) {
      try {
        return await runTransaction(async (repositories) => {
          const inserted = await repositories.walletProvisionRepository.createOrIgnore(input);
          if (inserted !== undefined) {
            await boundary("wallet-provision.inserted");
            return inserted;
          }
          const existing = await repositories.walletProvisionRepository.findByIdempotencyKey(
            input.ownerNyxUserId,
            input.idempotencyKey
          );
          if (existing === undefined) {
            throw new AtomicPersistenceError(
              "WALLET_PROVISION_CONFLICT",
              "Wallet provision conflicted with another persisted identity"
            );
          }
          if (existing.payloadHash !== input.payloadHash.toLowerCase() || existing.walletType !== input.walletType) {
            throw new AtomicPersistenceError(
              "IDEMPOTENCY_PAYLOAD_MISMATCH",
              "Wallet provision idempotency key is bound to a different payload"
            );
          }
          return existing;
        });
      } catch (error) {
        if (error instanceof AtomicPersistenceError) {
          throw error;
        }
        if (isUniqueConstraintError(error)) {
          throw new AtomicPersistenceError(
            "WALLET_PROVISION_CONFLICT",
            "Wallet provision conflicted with another persisted identity"
          );
        }
        throw error;
      }
    },

    async finalizeWalletProvision(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const provisionId = normalizeRequiredText("provisionId", input.provisionId);
      return await runTransaction(async (repositories) => {
        const provision = await repositories.walletProvisionRepository.getByOwnerForUpdate(owner, provisionId);
        if (provision === undefined) {
          throw new AtomicPersistenceError("PERSISTED_RESOURCE_NOT_FOUND", "Wallet provision was not found for owner");
        }
        if (provision.status === "ACTIVE") {
          if (provision.walletId !== input.wallet.id) {
            throw new AtomicPersistenceError(
              "WALLET_PROVISION_CONFLICT",
              "Wallet provision is already finalized with another wallet profile"
            );
          }
          const existingWallet = await repositories.walletRepository.getByOwner(owner, input.wallet.id);
          if (existingWallet === undefined) {
            throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "ACTIVE provision has no wallet profile");
          }
          return { provision, wallet: existingWallet };
        }
        if (
          provision.status !== "PROVISIONING" ||
          input.wallet.ownerNyxUserId !== owner ||
          input.wallet.walletType !== provision.walletType
        ) {
          throw new AtomicPersistenceError(
            "INVALID_STATE_TRANSITION",
            "Wallet provision must be PROVISIONING and match the wallet owner and type"
          );
        }

        const finalizedAt = input.updatedAt ?? new Date();
        if (provision.walletType === "CA") {
          if (input.caSessionId === undefined || input.caSessionId.trim().length === 0) {
            throw new AtomicPersistenceError(
              "CA_AUTH_REQUIRED",
              "READY CA wallet authorization session is required to finalize the provision"
            );
          }
          const sessionId = normalizeRequiredText("caSessionId", input.caSessionId);
          const session = await repositories.caAuthSessionRepository.getByOwner(owner, sessionId);
          if (
            session === undefined ||
            session.purpose !== "WALLET_CREATE" ||
            session.targetId !== provision.id ||
            session.walletId !== null ||
            session.payloadHash !== provision.payloadHash ||
            session.status !== "READY" ||
            session.acceptedProofs !== session.requiredProofs ||
            new Date(session.expiresAt).getTime() <= new Date(toIsoString(finalizedAt)).getTime()
          ) {
            throw new AtomicPersistenceError(
              "CA_AUTH_REQUIRED",
              "READY CA wallet authorization session is required to finalize the provision"
            );
          }
          const consumed = await repositories.caAuthSessionRepository.transition(owner, session.id, {
            expectedStatuses: ["READY"],
            status: "CONSUMED",
            consumedAt: finalizedAt,
            updatedAt: finalizedAt
          });
          if (consumed.outcome !== "UPDATED") {
            throw transitionLostError("CA wallet authorization session", consumed);
          }
          await boundary("ca-session.consumed");
        } else if (input.caSessionId !== undefined) {
          throw new AtomicPersistenceError(
            "INVALID_ATOMIC_INPUT",
            "EOA wallet provision must not consume a CA authorization session"
          );
        }

        const wallet = await repositories.walletRepository.create(input.wallet);
        await boundary("wallet-profile.inserted");
        const transition = await repositories.walletProvisionRepository.transition(owner, provision.id, {
          expectedStatuses: ["PROVISIONING"],
          status: "ACTIVE",
          walletId: wallet.id,
          errorCode: null,
          updatedAt: finalizedAt
        });
        if (transition.outcome !== "UPDATED") {
          throw transitionLostError("Wallet provision", transition);
        }
        await boundary("wallet-provision.activated");
        return { provision: transition.provision, wallet };
      });
    },

    async claimDispatch(input) {
      return await runTransaction(async (repositories) => {
        const current = await repositories.txDispatchRepository.getByOwner(
          input.ownerNyxUserId,
          input.prepareId
        );
        if (current !== undefined) {
          if (!dispatchMatchesClaim(current, input)) {
            throw new AtomicPersistenceError(
              "DISPATCH_INTEGRITY_ERROR",
              "Existing transaction dispatch does not match the immutable claim"
            );
          }
          return { outcome: "EXISTING", dispatch: current };
        }
        const claimedAt = await resolveTrustedTransactionTimestamp(repositories, options);
        await assertNewDispatchAuthorization(repositories, input, claimedAt);
        if (input.walletType === "CA") {
          throw new AtomicPersistenceError(
            "CA_AUTH_REQUIRED",
            "A new CA dispatch must consume a matching READY authorization session"
          );
        }
        const trustedInput = withTrustedDispatchTimestamp(input, claimedAt);
        const inserted = await repositories.txDispatchRepository.createOrIgnore(trustedInput);
        if (inserted !== undefined) {
          await boundary("dispatch.claimed");
          return { outcome: "CLAIMED", dispatch: inserted };
        }
        const existing = await repositories.txDispatchRepository.getByOwner(input.ownerNyxUserId, input.prepareId);
        if (existing === undefined || !dispatchMatchesClaim(existing, input)) {
          throw new AtomicPersistenceError(
            "DISPATCH_INTEGRITY_ERROR",
            "Existing transaction dispatch does not match the immutable claim"
          );
        }
        return { outcome: "EXISTING", dispatch: existing };
      });
    },

    async markDispatchSigned(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const prepareId = normalizeRequiredText("prepareId", input.prepareId);
      return await runTransaction(async (repositories) => {
        const existing = await repositories.txDispatchRepository.getByOwner(owner, prepareId);
        if (existing === undefined) {
          throw new AtomicPersistenceError("PERSISTED_RESOURCE_NOT_FOUND", "Transaction dispatch was not found for owner");
        }
        if (existing.state !== "CLAIMED") {
          if ((existing.state === "SIGNED" || existing.state === "SUBMITTED") && dispatchHasMetadata(existing, input)) {
            return existing;
          }
          if (existing.state === "SIGNED" || existing.state === "SUBMITTED") {
            throw new AtomicPersistenceError(
              "DISPATCH_INTEGRITY_ERROR",
              "Signed transaction metadata does not match the persisted dispatch"
            );
          }
          throw new AtomicPersistenceError(
            "INVALID_STATE_TRANSITION",
            `Transaction dispatch ${existing.state} cannot become SIGNED`
          );
        }
        const signedAt = input.signedAt ?? new Date();
        const transition = await repositories.txDispatchRepository.transition(owner, prepareId, {
          expectedStates: ["CLAIMED"],
          state: "SIGNED",
          txId: input.txId,
          signedDigest: input.signedDigest,
          signedAt,
          updatedAt: signedAt
        });
        if (transition.outcome !== "UPDATED") {
          if (
            transition.outcome === "STATE_MISMATCH" &&
            (transition.dispatch.state === "SIGNED" || transition.dispatch.state === "SUBMITTED") &&
            dispatchHasMetadata(transition.dispatch, input)
          ) {
            return transition.dispatch;
          }
          throw transitionLostError("Transaction dispatch", transition);
        }
        await boundary("dispatch.signed");
        return transition.dispatch;
      });
    },

    async markDispatchSubmitted(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const prepareId = normalizeRequiredText("prepareId", input.prepareId);
      const intentStatus = input.intentStatus ?? "SENT";
      return await runTransaction(async (repositories) => {
        const dispatch = await repositories.txDispatchRepository.getByOwner(owner, prepareId);
        const intent = await repositories.txIntentRepository.getByOwner(owner, prepareId);
        if (dispatch === undefined || intent === undefined) {
          throw new AtomicPersistenceError(
            "PERSISTED_RESOURCE_NOT_FOUND",
            "Transaction dispatch or intent was not found for owner"
          );
        }
        if (!dispatchHasMetadata(dispatch, input)) {
          throw new AtomicPersistenceError(
            "DISPATCH_INTEGRITY_ERROR",
            "Submitted transaction metadata does not match the signed dispatch"
          );
        }
        if (dispatch.state === "SUBMITTED") {
          if (intent.txId !== input.txId || !isPostSubmissionIntentStatus(intent.status)) {
            throw new AtomicPersistenceError(
              "ATOMIC_STATE_CONFLICT",
              "SUBMITTED dispatch is inconsistent with its transaction intent"
            );
          }
          return { dispatch, intent };
        }
        if (dispatch.state !== "SIGNED" || intent.status !== "APPROVED") {
          throw new AtomicPersistenceError(
            "INVALID_STATE_TRANSITION",
            "Only a SIGNED dispatch with an APPROVED intent may be submitted"
          );
        }

        const submittedAt = input.submittedAt ?? new Date();
        const dispatchTransition = await repositories.txDispatchRepository.transition(owner, prepareId, {
          expectedStates: ["SIGNED"],
          state: "SUBMITTED",
          submittedAt,
          updatedAt: submittedAt
        });
        if (dispatchTransition.outcome !== "UPDATED") {
          if (
            dispatchTransition.outcome === "STATE_MISMATCH" &&
            dispatchTransition.dispatch.state === "SUBMITTED" &&
            dispatchHasMetadata(dispatchTransition.dispatch, input)
          ) {
            const concurrentIntent = await repositories.txIntentRepository.getByOwner(owner, prepareId);
            if (
              concurrentIntent !== undefined &&
              concurrentIntent.txId === input.txId &&
              isPostSubmissionIntentStatus(concurrentIntent.status)
            ) {
              return { dispatch: dispatchTransition.dispatch, intent: concurrentIntent };
            }
          }
          throw transitionLostError("Transaction dispatch", dispatchTransition);
        }
        await boundary("dispatch.submitted");
        const intentTransition = await repositories.txIntentRepository.updateStatusIfCurrent(owner, prepareId, {
          expectedStatuses: ["APPROVED"],
          status: intentStatus,
          txId: input.txId,
          updatedAt: submittedAt
        });
        if (intentTransition.outcome !== "UPDATED") {
          throw transitionLostError("Transaction intent", intentTransition);
        }
        await boundary("intent.submission-applied");
        return { dispatch: dispatchTransition.dispatch, intent: intentTransition.intent };
      });
    },

    async recoverSubmittedDispatch(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const prepareId = normalizeRequiredText("prepareId", input.prepareId);
      assertOpaqueProviderReference("workerDispatchRef", input.workerDispatchRef);
      const workerDispatchRef = input.workerDispatchRef;
      assertSha256Digest("payloadHash", input.payloadHash);
      assertSha256Digest("txId", input.txId);
      assertSha256Digest("signedDigest", input.signedDigest);
      return await runTransaction(async (repositories) => {
        let dispatch = await repositories.txDispatchRepository.getByOwner(owner, prepareId);
        let intent = await repositories.txIntentRepository.getByOwner(owner, prepareId);
        if (dispatch === undefined || intent === undefined) {
          throw new AtomicPersistenceError(
            "PERSISTED_RESOURCE_NOT_FOUND",
            "Transaction dispatch or intent was not found for recovery"
          );
        }
        if (
          dispatch.ownerNyxUserId !== owner ||
          dispatch.prepareId !== prepareId ||
          dispatch.operation !== input.operation ||
          dispatch.chainId !== input.chainId ||
          dispatch.payloadHash !== input.payloadHash.toLowerCase() ||
          dispatch.workerDispatchRef !== workerDispatchRef ||
          intent.ownerNyxUserId !== owner ||
          intent.id !== prepareId ||
          intent.operation !== input.operation ||
          intent.chainId !== input.chainId ||
          intent.payloadHash !== input.payloadHash.toLowerCase()
        ) {
          throw new AtomicPersistenceError(
            "DISPATCH_INTEGRITY_ERROR",
            "Submitted recovery identity does not match persisted immutable state"
          );
        }
        if (dispatch.state === "SUBMITTED") {
          if (
            !dispatchHasMetadata(dispatch, input) ||
            intent.txId !== input.txId ||
            !isPostSubmissionIntentStatus(intent.status)
          ) {
            throw new AtomicPersistenceError(
              "ATOMIC_STATE_CONFLICT",
              "SUBMITTED recovery state is inconsistent with its transaction intent"
            );
          }
          return { dispatch, intent };
        }
        if (
          (dispatch.state !== "CLAIMED" && dispatch.state !== "SIGNED") ||
          intent.status !== "APPROVED"
        ) {
          throw new AtomicPersistenceError(
            "INVALID_STATE_TRANSITION",
            "Only a recoverable dispatch with an APPROVED intent may converge to SUBMITTED"
          );
        }

        const recoveredAt = await resolveTrustedTransactionTimestamp(repositories, options);
        if (dispatch.state === "CLAIMED") {
          const signedTransition = await repositories.txDispatchRepository.transition(owner, prepareId, {
            expectedStates: ["CLAIMED"],
            state: "SIGNED",
            txId: input.txId,
            signedDigest: input.signedDigest,
            signedAt: recoveredAt,
            updatedAt: recoveredAt
          });
          if (signedTransition.outcome !== "UPDATED") {
            throw transitionLostError("Transaction dispatch recovery signature", signedTransition);
          }
          dispatch = signedTransition.dispatch;
          await boundary("dispatch.signed");
        } else if (!dispatchHasMetadata(dispatch, input)) {
          throw new AtomicPersistenceError(
            "DISPATCH_INTEGRITY_ERROR",
            "Worker journal metadata does not match the persisted signed dispatch"
          );
        }

        const submittedTransition = await repositories.txDispatchRepository.transition(owner, prepareId, {
          expectedStates: ["SIGNED"],
          state: "SUBMITTED",
          submittedAt: recoveredAt,
          updatedAt: recoveredAt
        });
        if (submittedTransition.outcome !== "UPDATED") {
          throw transitionLostError("Transaction dispatch recovery submission", submittedTransition);
        }
        await boundary("dispatch.submitted");
        const intentTransition = await repositories.txIntentRepository.updateStatusIfCurrent(owner, prepareId, {
          expectedStatuses: ["APPROVED"],
          status: input.intentStatus,
          txId: input.txId,
          updatedAt: recoveredAt
        });
        if (intentTransition.outcome !== "UPDATED") {
          throw transitionLostError("Transaction intent recovery submission", intentTransition);
        }
        await boundary("intent.submission-applied");
        intent = intentTransition.intent;
        return { dispatch: submittedTransition.dispatch, intent };
      });
    },

    async consumeCaSessionAndClaimDispatch(input) {
      const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
      const sessionId = normalizeRequiredText("caSessionId", input.caSessionId);
      return await runTransaction(async (repositories) => {
        const session = await repositories.caAuthSessionRepository.getByOwner(owner, sessionId);
        if (session === undefined) {
          throw new AtomicPersistenceError("CA_AUTH_REQUIRED", "READY CA authorization session was not found for owner");
        }
        const existingDispatch = await repositories.txDispatchRepository.getByOwner(owner, input.prepareId);
        if (session.status === "CONSUMED") {
          if (existingDispatch !== undefined && caSessionMatchesClaim(session, input) && dispatchMatchesClaim(existingDispatch, input)) {
            return { outcome: "EXISTING", session, dispatch: existingDispatch };
          }
          throw new AtomicPersistenceError("CA_AUTH_REQUIRED", "CA authorization session has already been consumed");
        }
        const claimedAt = await resolveTrustedTransactionTimestamp(repositories, options);
        if (
          session.status !== "READY" ||
          session.acceptedProofs !== session.requiredProofs ||
          new Date(session.expiresAt).getTime() <= new Date(claimedAt).getTime() ||
          !caSessionMatchesClaim(session, input)
        ) {
          throw new AtomicPersistenceError(
            "CA_AUTH_REQUIRED",
            "CA authorization session is not READY or does not match the dispatch claim"
          );
        }
        if (existingDispatch !== undefined) {
          throw new AtomicPersistenceError(
            "ATOMIC_STATE_CONFLICT",
            "READY CA authorization session cannot consume an independently claimed dispatch"
          );
        }
        await assertNewDispatchAuthorization(repositories, input, claimedAt);

        const sessionTransition = await repositories.caAuthSessionRepository.transition(owner, session.id, {
          expectedStatuses: ["READY"],
          status: "CONSUMED",
          consumedAt: claimedAt,
          updatedAt: claimedAt
        });
        if (sessionTransition.outcome !== "UPDATED") {
          if (sessionTransition.outcome === "STATE_MISMATCH" && sessionTransition.session.status === "CONSUMED") {
            const concurrentDispatch = await repositories.txDispatchRepository.getByOwner(owner, input.prepareId);
            if (
              concurrentDispatch !== undefined &&
              caSessionMatchesClaim(sessionTransition.session, input) &&
              dispatchMatchesClaim(concurrentDispatch, input)
            ) {
              return { outcome: "EXISTING", session: sessionTransition.session, dispatch: concurrentDispatch };
            }
          }
          throw transitionLostError("CA authorization session", sessionTransition);
        }
        await boundary("ca-session.consumed");
        const inserted = await repositories.txDispatchRepository.createOrIgnore(
          withTrustedDispatchTimestamp(input, claimedAt)
        );
        if (inserted === undefined) {
          throw new AtomicPersistenceError(
            "DISPATCH_INTEGRITY_ERROR",
            "CA dispatch claim conflicted with existing immutable state"
          );
        }
        await boundary("dispatch.claimed");
        return { outcome: "CLAIMED", session: sessionTransition.session, dispatch: inserted };
      });
    }
  };
}

async function assertNewDispatchAuthorization(
  repositories: AtomicTransactionRepositories,
  input: ClaimDispatchInput,
  claimedAt: string
): Promise<void> {
  const owner = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
  const prepareId = normalizeRequiredText("prepareId", input.prepareId);
  const intent = await repositories.txIntentRepository.getByOwner(owner, prepareId);
  const wallet = await repositories.walletRepository.getByOwner(owner, input.walletId);
  if (
    intent === undefined ||
    wallet === undefined ||
    intent.ownerNyxUserId !== owner ||
    intent.walletId !== input.walletId ||
    wallet.walletType !== input.walletType ||
    intent.operation !== input.operation ||
    intent.chainId !== input.chainId ||
    intent.payloadHash !== input.payloadHash ||
    intent.approvalId === null
  ) {
    throw new AtomicPersistenceError(
      "DISPATCH_INTEGRITY_ERROR",
      "Dispatch claim does not match the persisted intent and wallet"
    );
  }
  const approval = await repositories.approvalEventRepository.getById(intent.approvalId);
  if (
    approval === undefined ||
    approval.txIntentId !== intent.id ||
    approval.approverNyxUserId !== owner
  ) {
    throw new AtomicPersistenceError(
      "DISPATCH_INTEGRITY_ERROR",
      "Dispatch authorization does not match the persisted approval binding"
    );
  }
  if (approval.provider === "LOCAL") {
    if (await repositories.externalApprovalDeliveryRepository.existsForApproval(approval.id)) {
      throw new AtomicPersistenceError(
        "DISPATCH_INTEGRITY_ERROR",
        "Local approval has inconsistent external authorization evidence"
      );
    }
    if (
      intent.status !== "APPROVED" ||
      approval.status !== "APPROVED" ||
      isExpiredAt(claimedAt, intent.expiresAt, approval.expiresAt)
    ) {
      throw new AtomicPersistenceError(
        "INVALID_STATE_TRANSITION",
        "A current approved authorization is required before dispatch claim"
      );
    }
    return;
  }

  const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(owner, approval.id);
  if (delivery === undefined) {
    throw new AtomicPersistenceError(
      "DISPATCH_INTEGRITY_ERROR",
      "External approval authorization evidence is missing"
    );
  }
  try {
    assertExternalApprovalDelivery(delivery);
  } catch {
    throw new AtomicPersistenceError(
      "DISPATCH_INTEGRITY_ERROR",
      "External approval authorization evidence is invalid"
    );
  }
  if (
    delivery.provider !== "NYXID" ||
    delivery.approvalId !== approval.id ||
    delivery.txIntentId !== intent.id ||
    delivery.ownerNyxUserId !== owner ||
    delivery.subjectType !== "TX_INTENT" ||
    delivery.subjectId !== intent.id ||
    delivery.toolCallId !== intent.id ||
    delivery.operation !== intent.operation ||
    delivery.payloadHash !== intent.payloadHash ||
    delivery.localExpiresAt !== intent.expiresAt ||
    delivery.localExpiresAt !== approval.expiresAt
  ) {
    throw new AtomicPersistenceError(
      "DISPATCH_INTEGRITY_ERROR",
      "External approval authorization binding is invalid"
    );
  }
  try {
    const authorizationHash = computeApprovalAuthorizationHash({
      subjectType: delivery.subjectType,
      subjectId: delivery.subjectId,
      operation: delivery.operation,
      payloadHash: delivery.payloadHash,
      projectionVersion: delivery.projectionVersion,
      projectionHash: delivery.projectionHash
    });
    if (authorizationHash !== delivery.authorizationHash) {
      throw new Error("authorization mismatch");
    }
  } catch {
    throw new AtomicPersistenceError(
      "DISPATCH_INTEGRITY_ERROR",
      "External approval authorization binding is invalid"
    );
  }
  if (
    intent.status !== "APPROVED" ||
    approval.status !== "APPROVED" ||
    isExpiredAt(claimedAt, intent.expiresAt, approval.expiresAt)
  ) {
    throw new AtomicPersistenceError(
      "INVALID_STATE_TRANSITION",
      "A current approved authorization is required before dispatch claim"
    );
  }
  if (
    delivery.status !== "DELIVERED" ||
    delivery.externalDecision !== "APPROVED" ||
    delivery.externalExpiresAt === null ||
    isExpiredAt(claimedAt, delivery.localExpiresAt, delivery.externalExpiresAt)
  ) {
    throw new AtomicPersistenceError(
      "INVALID_STATE_TRANSITION",
      "A current verified external approval is required before dispatch claim"
    );
  }
}

function createSqliteAtomicRepositories(db: SqliteDatabase): AtomicTransactionRepositories {
  return {
    async currentTimestamp() {
      const row = await db.get<{ currentTimestamp: string }>(
        "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS currentTimestamp"
      );
      if (row?.currentTimestamp === undefined) {
        throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Database transaction timestamp is unavailable");
      }
      return toIsoString(row.currentTimestamp);
    },
    walletRepository: createWalletProfileRepository(db),
    txIntentRepository: createTxIntentRepository(db),
    approvalEventRepository: createApprovalEventRepository(db),
    externalApprovalDeliveryRepository: createExternalApprovalDeliveryRepository(db),
    walletProvisionRepository: createWalletProvisionRepository(db),
    caAuthSessionRepository: createCaAuthSessionRepository(db),
    txDispatchRepository: createTxDispatchRepository(db)
  };
}

async function resolveTrustedTransactionTimestamp(
  repositories: AtomicTransactionRepositories,
  options: GatewayUnitOfWorkOptions
): Promise<string> {
  return toIsoString(options.transactionNow?.() ?? await repositories.currentTimestamp());
}

function withTrustedDispatchTimestamp<Input extends ClaimDispatchInput>(input: Input, claimedAt: string): Input {
  return {
    ...input,
    claimedAt,
    updatedAt: claimedAt
  };
}

export async function runWithSqliteConnectionGate<Result>(
  key: object,
  task: () => Promise<Result>
): Promise<Result> {
  const previous = sqliteTransactionTails.get(key) ?? Promise.resolve();
  let release: (() => void) | undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  sqliteTransactionTails.set(key, previous.then(() => current, () => current));
  await previous;
  try {
    return await task();
  } finally {
    release?.();
  }
}

function assertIntentApprovalInput(input: CreateIntentWithApprovalInput): void {
  const expiriesMatch = toIsoString(input.intent.expiresAt) === toIsoString(input.approval.expiresAt);
  const provider = resolveApprovalProvider(input.approval);
  let validDeliveryEvidence = true;
  if (input.delivery !== undefined) {
    try {
      assertExternalApprovalCreateInput(input.delivery);
    } catch {
      validDeliveryEvidence = false;
    }
  }
  const deliveryMatches = input.delivery === undefined
    ? provider === "LOCAL"
    : validDeliveryEvidence &&
      provider === "NYXID" &&
      input.delivery.provider === "NYXID" &&
      input.delivery.subjectType === "TX_INTENT" &&
      input.delivery.approvalId === input.approval.id &&
      input.delivery.txIntentId === input.intent.id &&
      input.delivery.ownerNyxUserId === input.intent.ownerNyxUserId &&
      input.delivery.subjectId === input.intent.id &&
      input.delivery.toolCallId === input.intent.id &&
      input.delivery.operation === input.intent.operation &&
      input.delivery.payloadHash === input.intent.payloadHash &&
      input.delivery.localExpiresAt === toIsoString(input.intent.expiresAt);
  if (
    input.intent.status !== "PENDING_APPROVAL" ||
    (input.approval.status !== undefined && input.approval.status !== "PENDING") ||
    input.approval.txIntentId !== input.intent.id ||
    input.approval.approverNyxUserId !== input.intent.ownerNyxUserId ||
    (input.intent.approvalId !== undefined &&
      input.intent.approvalId !== null &&
      input.intent.approvalId !== input.approval.id) ||
    !expiriesMatch ||
    !deliveryMatches
  ) {
    throw new AtomicPersistenceError(
      "INVALID_ATOMIC_INPUT",
      "Intent and approval must be a matching owner-scoped pending pair"
    );
  }
}

async function resolvePersistedIntentApproval(
  repositories: AtomicTransactionRepositories,
  input: CreateIntentWithApprovalInput
): Promise<{ intent: TxIntent; approval: ApprovalEvent; delivery?: ExternalApprovalDelivery }> {
  const idempotencyKey = input.intent.idempotencyKey;
  if (idempotencyKey === undefined || idempotencyKey === null) {
    throw new AtomicPersistenceError(
      "ATOMIC_STATE_CONFLICT",
      "Intent insert conflicted without an idempotency key"
    );
  }
  const intent = await repositories.txIntentRepository.findByIdempotencyKey(
    input.intent.ownerNyxUserId,
    idempotencyKey
  );
  if (intent === undefined) {
    throw new AtomicPersistenceError(
      "ATOMIC_STATE_CONFLICT",
      "Intent idempotency conflict did not resolve to a persisted winner"
    );
  }
  if (
    intent.payloadHash.toLowerCase() !== input.intent.payloadHash.toLowerCase() ||
    intent.walletId !== input.intent.walletId ||
    intent.operation !== input.intent.operation ||
    intent.chainId !== input.intent.chainId ||
    intent.fromAddress !== input.intent.fromAddress ||
    intent.toAddress !== (input.intent.toAddress ?? null)
  ) {
    throw new AtomicPersistenceError(
      "IDEMPOTENCY_PAYLOAD_MISMATCH",
      "Intent idempotency key is bound to a different immutable payload"
    );
  }
  if (intent.approvalId === null) {
    throw new AtomicPersistenceError(
      "ATOMIC_STATE_CONFLICT",
      "Persisted idempotent intent has no attached approval"
    );
  }
  const approval = await repositories.approvalEventRepository.getById(intent.approvalId);
  if (
    approval === undefined ||
    approval.txIntentId !== intent.id ||
    approval.approverNyxUserId !== intent.ownerNyxUserId ||
    approval.provider !== resolveApprovalProvider(input.approval)
  ) {
    throw new AtomicPersistenceError(
      "ATOMIC_STATE_CONFLICT",
      "Persisted idempotent intent and approval are not attached consistently"
    );
  }
  const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(intent.ownerNyxUserId, approval.id);
  if (approval.provider === "NYXID") {
    if (input.delivery === undefined) {
      throw new AtomicPersistenceError("IDEMPOTENCY_PAYLOAD_MISMATCH", "Intent idempotency key is bound to different external approval evidence");
    }
    if (delivery === undefined) {
      throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Persisted NYXID approval has no delivery evidence");
    }
    assertPersistedExternalDeliveryBinding(delivery, intent, approval);
    const reboundCandidate = rebindExternalDeliveryCandidate(input.delivery, delivery, intent, approval);
    if (!sameExternalDeliveryIdentity(delivery, reboundCandidate)) {
      throw new AtomicPersistenceError("IDEMPOTENCY_PAYLOAD_MISMATCH", "Intent idempotency key is bound to different external approval evidence");
    }
    return { intent, approval, delivery };
  }
  if (delivery !== undefined) throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Local approval unexpectedly has external delivery evidence");
  return { intent, approval };
}

function assertPersistedExternalDeliveryBinding(
  delivery: ExternalApprovalDelivery,
  intent: TxIntent,
  approval: ApprovalEvent
): void {
  try {
    assertExternalApprovalDelivery(delivery);
  } catch {
    throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Persisted external approval delivery is invalid");
  }
  const expectedAuthorizationHash = computeApprovalAuthorizationHash({
    subjectType: delivery.subjectType,
    subjectId: intent.id,
    operation: delivery.operation,
    payloadHash: intent.payloadHash,
    projectionVersion: delivery.projectionVersion,
    projectionHash: delivery.projectionHash
  });
  if (
    delivery.approvalId !== approval.id ||
    delivery.txIntentId !== intent.id ||
    delivery.ownerNyxUserId !== intent.ownerNyxUserId ||
    delivery.subjectId !== intent.id ||
    delivery.toolCallId !== intent.id ||
    delivery.operation !== intent.operation ||
    delivery.payloadHash.toLowerCase() !== intent.payloadHash.toLowerCase() ||
    delivery.localExpiresAt !== toIsoString(intent.expiresAt) ||
    delivery.localExpiresAt !== approval.expiresAt ||
    delivery.authorizationHash !== expectedAuthorizationHash
  ) {
    throw new AtomicPersistenceError("ATOMIC_STATE_CONFLICT", "Persisted external approval binding is invalid");
  }
}

function rebindExternalDeliveryCandidate(
  input: CreateExternalApprovalDeliveryInput,
  delivery: ExternalApprovalDelivery,
  intent: TxIntent,
  approval: ApprovalEvent
): CreateExternalApprovalDeliveryInput {
  const rebound = {
    ...input,
    id: delivery.id,
    approvalId: approval.id,
    txIntentId: intent.id,
    subjectId: intent.id,
    authorizationHash: computeApprovalAuthorizationHash({
      subjectType: input.subjectType,
      subjectId: intent.id,
      operation: input.operation,
      payloadHash: input.payloadHash,
      projectionVersion: input.projectionVersion,
      projectionHash: input.projectionHash
    }),
    toolCallId: intent.id
  };
  try {
    assertExternalApprovalCreateInput(rebound);
  } catch {
    throw new AtomicPersistenceError("IDEMPOTENCY_PAYLOAD_MISMATCH", "Idempotent external approval evidence is invalid");
  }
  return rebound;
}

function sameExternalDeliveryIdentity(
  delivery: ExternalApprovalDelivery,
  input: CreateExternalApprovalDeliveryInput
): boolean {
  return delivery.id === input.id &&
    delivery.approvalId === input.approvalId &&
    delivery.txIntentId === input.txIntentId &&
    delivery.ownerNyxUserId === input.ownerNyxUserId &&
    delivery.provider === input.provider &&
    delivery.subjectType === input.subjectType &&
    delivery.subjectId === input.subjectId &&
    delivery.authorizationHash === input.authorizationHash &&
    delivery.operation === input.operation &&
    delivery.payloadHash === input.payloadHash &&
    delivery.projectionVersion === input.projectionVersion &&
    delivery.projectionHash === input.projectionHash &&
    delivery.projectionJson === input.projectionJson &&
    delivery.toolName === input.toolName &&
    delivery.toolCallId === input.toolCallId &&
    delivery.localExpiresAt === input.localExpiresAt;
}

function normalizeLeaseVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new AtomicPersistenceError("INVALID_ATOMIC_INPUT", "External approval lease version is invalid");
  return value;
}

function resolveApprovalTarget(
  decision: AtomicApprovalDecision,
  expiredAtDecision: boolean
): { approvalStatus: ApprovalTerminalStatus; intentStatus: Extract<TxIntentStatus, "APPROVED" | "DENIED" | "EXPIRED"> } {
  if (decision === "EXPIRE" && !expiredAtDecision) {
    throw new AtomicPersistenceError(
      "INVALID_STATE_TRANSITION",
      "Approval cannot expire before its persisted expiry time"
    );
  }
  if (decision === "EXPIRE" || expiredAtDecision) {
    return { approvalStatus: "EXPIRED", intentStatus: "EXPIRED" };
  }
  return decision === "APPROVE"
    ? { approvalStatus: "APPROVED", intentStatus: "APPROVED" }
    : { approvalStatus: "DENIED", intentStatus: "DENIED" };
}

function isExpiredAt(decidedAt: string, approvalExpiresAt: string, intentExpiresAt: string): boolean {
  return (
    new Date(decidedAt).getTime() >=
    Math.min(new Date(approvalExpiresAt).getTime(), new Date(intentExpiresAt).getTime())
  );
}

function isPostSubmissionIntentStatus(status: TxIntentStatus): boolean {
  return status === "SENT" || status === "TX_PENDING" || status === "CONFIRMED" || status === "FAILED";
}

function isIdempotentApprovalTerminal(
  approval: ApprovalEvent,
  intent: TxIntent,
  decision: AtomicApprovalDecision,
  expiredAtDecision: boolean
): boolean {
  if (approval.status === "APPROVED" && intent.status === "APPROVED") {
    return decision === "APPROVE";
  }
  if (approval.status === "DENIED" && intent.status === "DENIED") {
    return decision === "DENY";
  }
  if (approval.status === "EXPIRED" && intent.status === "EXPIRED") {
    return decision === "EXPIRE" || expiredAtDecision;
  }
  return false;
}

function transitionLostError(context: string, result: { outcome: string }): AtomicPersistenceError {
  return new AtomicPersistenceError(
    result.outcome === "NOT_FOUND" ? "PERSISTED_RESOURCE_NOT_FOUND" : "ATOMIC_STATE_CONFLICT",
    `${context} conditional transition did not win`
  );
}

function dispatchHasMetadata(
  dispatch: TxDispatch,
  input: Pick<MarkDispatchSignedInput, "txId" | "signedDigest">
): boolean {
  return (
    dispatch.txId === input.txId &&
    dispatch.signedDigest?.toLowerCase() === input.signedDigest.toLowerCase()
  );
}

function caSessionMatchesClaim(session: CaAuthSession, input: ClaimCaDispatchInput): boolean {
  return (
    session.ownerNyxUserId === input.ownerNyxUserId &&
    session.purpose === "INTENT_SEND" &&
    session.targetId === input.prepareId &&
    session.walletId === input.walletId &&
    session.chainId === input.chainId &&
    session.payloadHash === input.payloadHash.toLowerCase() &&
    input.walletType === "CA"
  );
}

function isUniqueConstraintError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== null && typeof current === "object"; depth += 1) {
    if ("code" in current) {
      const code = String((current as { code?: unknown }).code ?? "");
      if (code === "23505" || code.startsWith("SQLITE_CONSTRAINT")) {
        return true;
      }
    }
    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}
