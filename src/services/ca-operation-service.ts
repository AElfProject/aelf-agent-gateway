import { randomUUID } from "node:crypto";
import type { GatewayPolicyConfig } from "../config/policy.js";
import { AelfAddressError } from "../domain/address.js";
import {
  CaOperationPolicyError,
  assertCaOperationEnabled,
  assertCaOperationPublicPayload,
  computeCaOperationPayloadHash,
  resolveCaWalletOperationMetadata,
  type CaGuardianMutationAction,
  type CaGuardianMutationPublicPayload,
  type CaGuardianPublicTarget,
  type CaOperationPublicPayload,
  type CaOperationPublicTarget,
  type CaOperationType,
  type CaRecoverPublicPayload
} from "../domain/ca-operation.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import { AtomicPersistenceError, type GatewayUnitOfWork } from "../db/unit-of-work.js";
import type { ChainId, RiskLevel, TxIntentStatus } from "../db/schema.js";
import { defaultRiskPolicyConfig } from "../domain/risk-policy.js";
import { GatewayHttpError } from "../schemas/errors.js";
import {
  DispatchService,
  mapAtomicPersistenceError,
  type DispatchPublicResult
} from "./dispatch-service.js";
import { buildSafeApprovalHistoryUrl, DomainIntentService } from "./domain-intent-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { normalizePrepareIdempotencyKey } from "./prepare-idempotency.js";
import {
  buildPublicTransactionPreview,
  type PublicTransactionPreview
} from "./transfer-service.js";

export interface PrepareAelfCaRecoverInput {
  fromWalletId: string;
  chainId: ChainId;
  recoverTarget: CaOperationPublicTarget;
  reason?: string;
  idempotencyKey: string;
}

export interface PrepareAelfGuardianMutationInput {
  fromWalletId: string;
  chainId: ChainId;
  action: CaGuardianMutationAction;
  guardian: CaGuardianPublicTarget;
  reason?: string;
  idempotencyKey: string;
}

export interface SendAelfCaOperationInput {
  prepareId: string;
}

export interface CaOperationIntentPublic {
  prepareId: string;
  approvalId?: string;
  operation: CaOperationType;
  status: TxIntentStatus;
  walletId: string;
  from: string;
  caHash: string;
  caAddress: string;
  chainId: ChainId;
  riskLevel: RiskLevel;
  payloadHash: string;
  approvalRequired: boolean;
  approvalUrl?: string;
  expiresAt: string;
  recoverTarget?: CaOperationPublicTarget;
  action?: CaGuardianMutationAction;
  guardian?: CaGuardianPublicTarget;
  preview: PublicTransactionPreview;
}

export interface CaOperationSendResult extends Omit<DispatchPublicResult, "status"> {
  prepareId: string;
  operation: CaOperationType;
  walletId: string;
  approvalId?: string;
  txId?: string;
  status: DispatchPublicResult["status"];
  chainId: ChainId;
  retryAfterSeconds?: number;
}

export interface CaOperationServiceOptions {
  now?: () => Date;
  approvalBaseUrl?: string;
  approvalTtlSeconds?: number;
  unitOfWork?: GatewayUnitOfWork;
  domainIntentService?: DomainIntentService;
  dispatchService?: DispatchService;
}

export class CaOperationService {
  constructor(
    private readonly policy: GatewayPolicyConfig,
    private readonly walletRepository: WalletProfileRepository,
    private readonly txIntentRepository: TxIntentRepository,
    private readonly options: CaOperationServiceOptions = {}
  ) {}

  async prepareAelfCaRecover(
    identity: NyxIdentityContext,
    input: PrepareAelfCaRecoverInput
  ): Promise<CaOperationIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const chainId = normalizeChainId(input.chainId);
    this.assertOperationEnabled("CA_RECOVER");
    const wallet = await this.getWalletForOwner(ownerNyxUserId, input.fromWalletId);
    const metadata = this.resolveCaMetadata(wallet, chainId);
    const payload: CaRecoverPublicPayload = {
      operation: "CA_RECOVER",
      ownerNyxUserId,
      walletId: wallet.id,
      chainId,
      fromAddress: metadata.fromAddress,
      caHash: metadata.caHash,
      caAddress: metadata.caAddress,
      recoverTarget: normalizePublicTarget(input.recoverTarget, "recoverTarget")
    };
    assignIfPresent(payload, "reason", normalizeOptionalString(input.reason));

    return await this.createCaOperationIntent(payload, idempotencyKey);
  }

  async prepareAelfGuardianMutation(
    identity: NyxIdentityContext,
    input: PrepareAelfGuardianMutationInput
  ): Promise<CaOperationIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const chainId = normalizeChainId(input.chainId);
    this.assertOperationEnabled("CA_GUARDIAN_MUTATION");
    const wallet = await this.getWalletForOwner(ownerNyxUserId, input.fromWalletId);
    const metadata = this.resolveCaMetadata(wallet, chainId);
    const payload: CaGuardianMutationPublicPayload = {
      operation: "CA_GUARDIAN_MUTATION",
      ownerNyxUserId,
      walletId: wallet.id,
      chainId,
      fromAddress: metadata.fromAddress,
      caHash: metadata.caHash,
      caAddress: metadata.caAddress,
      action: normalizeGuardianAction(input.action),
      guardian: normalizeGuardianTarget(input.guardian)
    };
    assignIfPresent(payload, "reason", normalizeOptionalString(input.reason));

    return await this.createCaOperationIntent(payload, idempotencyKey);
  }

  async sendAelfCaRecover(
    identity: NyxIdentityContext,
    input: SendAelfCaOperationInput
  ): Promise<CaOperationSendResult> {
    return await this.sendCaOperation(identity, input, "CA_RECOVER");
  }

  async sendAelfGuardianMutation(
    identity: NyxIdentityContext,
    input: SendAelfCaOperationInput
  ): Promise<CaOperationSendResult> {
    return await this.sendCaOperation(identity, input, "CA_GUARDIAN_MUTATION");
  }

  private async createCaOperationIntent(
    payload: CaOperationPublicPayload,
    idempotencyKey: string
  ): Promise<CaOperationIntentPublic> {
    try {
      assertCaOperationPublicPayload(payload);
    } catch (error) {
      throw mapCaPolicyError(error);
    }

    const payloadHash = computeCaOperationPayloadHash(payload);
    const replay = await this.txIntentRepository.findByIdempotencyKey(payload.ownerNyxUserId, idempotencyKey);
    if (replay !== undefined) {
      if (
        replay.operation !== payload.operation ||
        replay.walletId !== payload.walletId ||
        replay.chainId !== payload.chainId ||
        replay.fromAddress !== payload.fromAddress ||
        replay.toAddress !== payload.caAddress ||
        replay.payloadHash !== payloadHash ||
        replay.approvalId === null
      ) {
        throw idempotencyPayloadMismatch();
      }
      return toCaOperationIntentPublic(replay, this.buildApprovalUrl(replay.approvalId));
    }

    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.approvalTtlSeconds() * 1_000);
    const intentId = `prep_${randomUUID()}`;
    const approvalId = `appr_${randomUUID()}`;
    let persisted: { intent: TxIntent; approval: { id: string } };
    try {
      persisted = await this.requireDomainIntentService().persistPreparedIntent({
        intent: {
          id: intentId,
          ownerNyxUserId: payload.ownerNyxUserId,
          walletId: payload.walletId,
          operation: payload.operation,
          chainId: payload.chainId,
          fromAddress: payload.fromAddress,
          toAddress: payload.caAddress,
          symbol: payload.operation === "CA_RECOVER" ? "CA_RECOVER" : `guardian:${payload.action}`,
          humanAmount: null,
          rawAmount: null,
          memo: JSON.stringify(payload),
          payloadHash,
          idempotencyKey,
          status: "PENDING_APPROVAL",
          riskLevel: "CRITICAL",
          estimatedFeeJson: null,
          expiresAt,
          createdAt: now,
          updatedAt: now
        },
        approval: {
          id: approvalId,
          txIntentId: intentId,
          approverNyxUserId: payload.ownerNyxUserId,
          status: "PENDING",
          expiresAt,
          createdAt: now
        },
        projectionEvidence: payload.operation === "CA_RECOVER"
          ? {
              from: payload.fromAddress,
              caAddress: payload.caAddress,
              recoverTarget: JSON.stringify(payload.recoverTarget)
            }
          : {
              from: payload.fromAddress,
              caAddress: payload.caAddress,
              action: payload.action,
              guardianTarget: JSON.stringify(payload.guardian)
            }
      });
    } catch (error) {
      if (error instanceof AtomicPersistenceError && error.code === "ATOMIC_STATE_CONFLICT") {
        const existing = await this.txIntentRepository.findByIdempotencyKey(
          payload.ownerNyxUserId,
          idempotencyKey
        );
        if (
          existing !== undefined &&
          existing.operation === payload.operation &&
          existing.walletId === payload.walletId &&
          existing.chainId === payload.chainId &&
          existing.payloadHash === payloadHash
        ) {
          return toCaOperationIntentPublic(existing, this.buildApprovalUrl(existing.approvalId));
        }
      }
      throw mapAtomicPersistenceError(error);
    }

    return toCaOperationIntentPublic(persisted.intent, this.buildApprovalUrl(persisted.approval.id));
  }

  private async sendCaOperation(
    identity: NyxIdentityContext,
    input: SendAelfCaOperationInput,
    operation: CaOperationType
  ): Promise<CaOperationSendResult> {
    const ownerNyxUserId = requireOwner(identity);
    const prepareId = normalizePrepareId(input.prepareId);
    const intent = await this.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);

    if (intent === undefined) {
      throw new GatewayHttpError("CA operation intent was not found for NyxID owner", {
        code: "CA_OPERATION_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }
    assertCaIntentOperation(intent, operation);

    const result = await this.requireDispatchService().dispatch(ownerNyxUserId, prepareId, operation);

    return {
      prepareId: intent.id,
      operation,
      walletId: intent.walletId,
      ...(intent.approvalId === null ? {} : { approvalId: intent.approvalId }),
      ...("txId" in result && result.txId !== undefined ? { txId: result.txId } : {}),
      status: result.status,
      chainId: result.chainId,
      ...(result.status === "SEND_IN_PROGRESS" ? { retryAfterSeconds: result.retryAfterSeconds } : {})
    };
  }

  private async getWalletForOwner(ownerNyxUserId: string, walletId: string): Promise<WalletProfile> {
    const normalizedWalletId = walletId.trim();
    const wallet = await this.walletRepository.getByOwner(ownerNyxUserId, normalizedWalletId);
    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    return wallet;
  }

  private resolveCaMetadata(wallet: WalletProfile, chainId: ChainId) {
    try {
      return resolveCaWalletOperationMetadata(wallet, chainId);
    } catch (error) {
      throw mapCaPolicyError(error);
    }
  }

  private assertOperationEnabled(operation: CaOperationType): void {
    try {
      assertCaOperationEnabled(this.policy, operation);
    } catch (error) {
      throw mapCaPolicyError(error);
    }
  }

  private buildApprovalUrl(approvalId: string | null | undefined): string | undefined {
    if (approvalId === null || approvalId === undefined) {
      return undefined;
    }

    return buildSafeApprovalHistoryUrl(this.options.approvalBaseUrl, approvalId);
  }

  private approvalTtlSeconds(): number {
    return this.options.approvalTtlSeconds ?? defaultRiskPolicyConfig.approvalTtlSeconds;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private requireUnitOfWork(): GatewayUnitOfWork {
    if (this.options.unitOfWork === undefined) {
      throw new Error("CaOperationService requires GatewayUnitOfWork");
    }
    return this.options.unitOfWork;
  }

  private requireDomainIntentService(): DomainIntentService {
    return this.options.domainIntentService ?? new DomainIntentService(this.requireUnitOfWork());
  }

  private requireDispatchService(): DispatchService {
    if (this.options.dispatchService === undefined) {
      throw new Error("CaOperationService requires DispatchService");
    }
    return this.options.dispatchService;
  }
}

function idempotencyPayloadMismatch(): GatewayHttpError {
  return mapAtomicPersistenceError(new AtomicPersistenceError(
    "IDEMPOTENCY_PAYLOAD_MISMATCH",
    "Idempotency key is bound to a different immutable CA operation"
  ));
}

export function toCaOperationIntentPublic(
  intent: TxIntent,
  approvalUrl: string | undefined
): CaOperationIntentPublic {
  const payload = caOperationPayloadFromIntent(intent);
  const publicIntent: CaOperationIntentPublic = {
    prepareId: intent.id,
    operation: payload.operation,
    status: intent.status,
    walletId: intent.walletId,
    from: intent.fromAddress,
    caHash: payload.caHash,
    caAddress: payload.caAddress,
    chainId: intent.chainId,
    riskLevel: intent.riskLevel,
    payloadHash: intent.payloadHash,
    approvalRequired: intent.status === "PENDING_APPROVAL",
    expiresAt: intent.expiresAt,
    preview: buildPublicTransactionPreview({
      operation: payload.operation,
      chainId: intent.chainId,
      summary: buildCaOperationPreviewSummary(intent, payload),
      payloadHash: intent.payloadHash,
      riskLevel: intent.riskLevel,
      expiresAt: intent.expiresAt
    })
  };

  assignIfPresent(publicIntent, "approvalId", intent.approvalId ?? undefined);
  assignIfPresent(publicIntent, "approvalUrl", approvalUrl);
  if (payload.operation === "CA_RECOVER") {
    publicIntent.recoverTarget = payload.recoverTarget;
  } else {
    publicIntent.action = payload.action;
    publicIntent.guardian = payload.guardian;
  }

  return publicIntent;
}

function buildCaOperationPreviewSummary(
  intent: TxIntent,
  payload: CaOperationPublicPayload
): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    walletId: intent.walletId,
    from: intent.fromAddress,
    caHash: payload.caHash,
    caAddress: payload.caAddress
  };

  if (payload.operation === "CA_RECOVER") {
    summary.recoverTarget = payload.recoverTarget;
  } else {
    summary.action = payload.action;
    summary.guardian = payload.guardian;
  }

  return summary;
}

function caOperationPayloadFromIntent(intent: TxIntent): CaOperationPublicPayload {
  if (intent.operation !== "CA_RECOVER" && intent.operation !== "CA_GUARDIAN_MUTATION") {
    throw new GatewayHttpError("Only CA operation intents are sendable on this route", {
      code: "UNSUPPORTED_OPERATION",
      statusCode: 400,
      retriable: false
    });
  }
  if (intent.memo === null) {
    throw new GatewayHttpError("CA operation intent payload is incomplete", {
      code: "CA_OPERATION_PAYLOAD_INCOMPLETE",
      statusCode: 500,
      retriable: true
    });
  }

  try {
    const parsed: unknown = JSON.parse(intent.memo);
    assertCaOperationPublicPayload(parsed);
    if (parsed.operation !== intent.operation) {
      throw new GatewayHttpError("CA operation intent payload operation mismatch", {
        code: "CA_OPERATION_PAYLOAD_INVALID",
        statusCode: 500,
        retriable: true
      });
    }
    return parsed;
  } catch (error) {
    if (error instanceof GatewayHttpError) {
      throw error;
    }

    throw new GatewayHttpError("Stored CA operation payload is invalid", {
      code: "CA_OPERATION_PAYLOAD_INVALID",
      statusCode: 500,
      retriable: true
    });
  }
}

function assertCaIntentOperation(intent: TxIntent, operation: CaOperationType): void {
  if (intent.operation !== operation) {
    throw new GatewayHttpError("CA operation route does not match prepared intent", {
      code: "UNSUPPORTED_OPERATION",
      statusCode: 400,
      retriable: false
    });
  }
}

function normalizeChainId(value: string): ChainId {
  if (value === "AELF" || value === "tDVV") {
    return value;
  }

  throw new GatewayHttpError("Unsupported aelf chainId", {
    code: "INVALID_CHAIN",
    statusCode: 400,
    retriable: false
  });
}

function normalizePublicTarget(value: CaOperationPublicTarget, fieldName: string): CaOperationPublicTarget {
  return {
    type: normalizeRequiredString(value.type, `${fieldName}.type`),
    identifier: normalizeRequiredString(value.identifier, `${fieldName}.identifier`)
  };
}

function normalizeGuardianTarget(value: CaGuardianPublicTarget): CaGuardianPublicTarget {
  const target: CaGuardianPublicTarget = normalizePublicTarget(value, "guardian");
  assignIfPresent(target, "label", normalizeOptionalString(value.label));
  assignIfPresent(target, "verifierId", normalizeOptionalString(value.verifierId));
  return target;
}

function normalizeGuardianAction(value: string): CaGuardianMutationAction {
  if (value === "add" || value === "update" || value === "remove") {
    return value;
  }

  throw new GatewayHttpError("guardian action must be add, update, or remove", {
    code: "VALIDATION_ERROR",
    statusCode: 400,
    retriable: false
  });
}

function normalizeRequiredString(value: string, fieldName: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new GatewayHttpError(`${fieldName} is required`, {
      code: "VALIDATION_ERROR",
      statusCode: 400,
      retriable: false
    });
  }

  return normalized;
}

function normalizePrepareId(value: string): string {
  const prepareId = value.trim();
  if (prepareId.length === 0) {
    throw new GatewayHttpError("prepareId is required", {
      code: "PREPARE_ID_REQUIRED",
      statusCode: 400,
      retriable: false
    });
  }

  return prepareId;
}

function normalizeOptionalString(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === undefined || normalized.length === 0 ? undefined : normalized;
}

function mapCaPolicyError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }
  if (error instanceof CaOperationPolicyError) {
    const statusCode = error.code === "CA_RECOVERY_DISABLED" || error.code === "CA_GUARDIAN_MUTATION_DISABLED" ? 403 : 400;
    return new GatewayHttpError(error.message, {
      code: error.code,
      statusCode,
      retriable: false
    });
  }
  if (error instanceof AelfAddressError) {
    return new GatewayHttpError(error.message, {
      code: error.code,
      statusCode: 400,
      retriable: false
    });
  }

  throw error;
}

function approvalHttpError(code: string, message: string, statusCode: number): GatewayHttpError {
  return new GatewayHttpError(message, {
    code,
    statusCode,
    retriable: false
  });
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

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}
