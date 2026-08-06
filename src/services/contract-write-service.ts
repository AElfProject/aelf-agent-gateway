import { createHash, randomUUID } from "node:crypto";
import type { ContractWriteAdapter } from "../adapters/contract-write-adapter.js";
import { assertPolicyContractAllowlistRequest, type GatewayPolicyConfig } from "../config/policy.js";
import {
  AdvancedApprovalPolicy,
  resolvePolicyRawAmountFromParams,
  type AdvancedApprovalPolicyInput
} from "../domain/advanced-approval-policy.js";
import {
  ContractAllowlistPolicyError,
  isApproveLikeMethod,
  type ContractMethodType
} from "../domain/contract-allowlist.js";
import {
  ApprovalStateError
} from "../domain/approval-state.js";
import { AelfAddressError, resolveAelfAddressForChain } from "../domain/address.js";
import { defaultRiskPolicyConfig } from "../domain/risk-policy.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import { AtomicPersistenceError, type GatewayUnitOfWork } from "../db/unit-of-work.js";
import type { ChainId, RiskLevel, TxIntentStatus } from "../db/schema.js";
import { GatewayHttpError } from "../schemas/errors.js";
import {
  DispatchService,
  mapAtomicPersistenceError,
  type DispatchPublicResult
} from "./dispatch-service.js";
import { buildSafeApprovalHistoryUrl, DomainIntentService } from "./domain-intent-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { normalizePrepareIdempotencyKey } from "./prepare-idempotency.js";
import { SpendHistoryService } from "./spend-history-service.js";
import {
  buildPublicTransactionPreview,
  mapApprovalStateError,
  type PublicTransactionPreview
} from "./transfer-service.js";

export interface PrepareAelfContractWriteInput {
  fromWalletId: string;
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
  idempotencyKey: string;
}

export interface SendAelfContractWriteInput {
  prepareId: string;
}

export interface PreparedContractWritePayload {
  ownerNyxUserId: string;
  walletId: string;
  operation: "CONTRACT_WRITE";
  chainId: ChainId;
  fromAddress: string;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
}

/** @deprecated Send execution is owned by DispatchService; retained for source compatibility. */
export interface AelfContractWriteSender {
  signAndBroadcastContractWrite(input: PreparedContractWritePayload & { storageRef: string; prepareId: string }): Promise<{
    txId: string;
    status?: ContractWriteSendStatus;
  }>;
}

export interface ContractWriteIntentPublic {
  prepareId: string;
  approvalId?: string;
  operation: "CONTRACT_WRITE";
  status: TxIntentStatus;
  walletId: string;
  from: string;
  contractAddress: string;
  methodName: string;
  paramsHash: string;
  payloadHash: string;
  chainId: ChainId;
  riskLevel: RiskLevel;
  approvalRequired: boolean;
  approvalUrl?: string;
  expiresAt: string;
  preview: PublicTransactionPreview;
}

export type ContractWriteSendStatus = "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED";

export type ContractWriteSendResult = DispatchPublicResult;

export interface ContractWriteServiceOptions {
  unitOfWork?: GatewayUnitOfWork;
  domainIntentService?: DomainIntentService;
  dispatchService?: DispatchService;
  advancedApprovalPolicy?: AdvancedApprovalPolicy;
  spendHistoryService?: SpendHistoryService;
  now?: () => Date;
  approvalBaseUrl?: string;
  approvalTtlSeconds?: number;
}

export class ContractWriteService {
  private readonly advancedApprovalPolicy: AdvancedApprovalPolicy;
  private readonly spendHistoryService: SpendHistoryService;

  constructor(
    private readonly policy: GatewayPolicyConfig,
    private readonly walletRepository: WalletProfileRepository,
    private readonly txIntentRepository: TxIntentRepository,
    private readonly contractWriteAdapter: ContractWriteAdapter,
    private readonly options: ContractWriteServiceOptions = {}
  ) {
    this.advancedApprovalPolicy = options.advancedApprovalPolicy ?? AdvancedApprovalPolicy.disabled();
    this.spendHistoryService = options.spendHistoryService ?? new SpendHistoryService(txIntentRepository);
  }

  async prepareAelfContractWrite(
    identity: NyxIdentityContext,
    input: PrepareAelfContractWriteInput
  ): Promise<ContractWriteIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const chainId = normalizeChainId(input.chainId);
    const wallet = await this.getWalletForOwner(ownerNyxUserId, input.fromWalletId);
    const fromAddress = resolveWalletAddress(wallet, chainId);
    const contractAddress = normalizeRequiredString(input.contractAddress, "contractAddress");
    const methodName = normalizeRequiredString(input.methodName, "methodName");
    const params = normalizeParams(input.params);
    const methodType = resolveContractWriteMethodType(methodName);
    const allowlistEntry = assertContractPolicy(this.policy, {
      chainId,
      contractAddress,
      methodName,
      methodType,
      params
    });
    const policyRawAmount = resolvePolicyRawAmountFromParams(params);

    const advancedPolicyInput: AdvancedApprovalPolicyInput = {
      ownerNyxUserId,
      operation: "CONTRACT_WRITE",
      chainId,
      targetAddress: contractAddress,
      contractAddress,
      methodName,
      now: this.now()
    };
    if (policyRawAmount !== undefined) {
      advancedPolicyInput.rawAmount = policyRawAmount;
    }

    await this.assertAdvancedApprovalPolicyAllowed(advancedPolicyInput);

    try {
      await this.contractWriteAdapter.prepareContractWrite({
        chainId,
        contractAddress,
        methodName,
        params
      });
    } catch (error) {
      throw mapContractWritePrepareError(error);
    }

    const payload: PreparedContractWritePayload = {
      ownerNyxUserId,
      walletId: wallet.id,
      operation: "CONTRACT_WRITE",
      chainId,
      fromAddress,
      contractAddress,
      methodName,
      params
    };
    const payloadHash = computeContractWritePayloadHash(payload);
    const replay = await this.txIntentRepository.findByIdempotencyKey(ownerNyxUserId, idempotencyKey);
    if (replay !== undefined) {
      if (
        replay.operation !== "CONTRACT_WRITE" ||
        replay.walletId !== wallet.id ||
        replay.chainId !== chainId ||
        replay.fromAddress !== fromAddress ||
        replay.toAddress !== contractAddress ||
        replay.payloadHash !== payloadHash ||
        replay.approvalId === null
      ) {
        throw idempotencyPayloadMismatch();
      }
      return toContractWriteIntentPublic(replay, this.buildApprovalUrl(replay.approvalId));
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
          ownerNyxUserId,
          walletId: wallet.id,
          operation: "CONTRACT_WRITE",
          chainId,
          fromAddress,
          toAddress: contractAddress,
          symbol: methodName,
          rawAmount: policyRawAmount ?? null,
          memo: stableJson(params),
          payloadHash,
          idempotencyKey,
          status: "PENDING_APPROVAL",
          riskLevel: allowlistEntry.riskLevel,
          expiresAt,
          createdAt: now,
          updatedAt: now
        },
        approval: {
          id: approvalId,
          txIntentId: intentId,
          approverNyxUserId: ownerNyxUserId,
          status: "PENDING",
          expiresAt,
          createdAt: now
        },
        projectionEvidence: {
          from: fromAddress,
          contract: contractAddress,
          method: methodName,
          paramsHash: hashStableValue(params)
        }
      });
    } catch (error) {
      if (error instanceof AtomicPersistenceError && error.code === "ATOMIC_STATE_CONFLICT") {
        const existing = await this.txIntentRepository.findByIdempotencyKey(ownerNyxUserId, idempotencyKey);
        if (
          existing !== undefined &&
          existing.operation === "CONTRACT_WRITE" &&
          existing.walletId === wallet.id &&
          existing.chainId === chainId &&
          existing.payloadHash === payloadHash
        ) {
          return toContractWriteIntentPublic(existing, this.buildApprovalUrl(existing.approvalId));
        }
      }
      throw mapAtomicPersistenceError(error);
    }

    return toContractWriteIntentPublic(persisted.intent, this.buildApprovalUrl(persisted.approval.id));
  }

  async sendAelfContractWrite(
    identity: NyxIdentityContext,
    input: SendAelfContractWriteInput
  ): Promise<ContractWriteSendResult> {
    const ownerNyxUserId = requireOwner(identity);
    const prepareId = normalizePrepareId(input.prepareId);
    return await this.requireDispatchService().dispatch(ownerNyxUserId, prepareId, "CONTRACT_WRITE");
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

  private async assertAdvancedApprovalPolicyAllowed(input: AdvancedApprovalPolicyInput): Promise<void> {
    const spendSnapshot = this.advancedApprovalPolicy.requiresSpendHistory(input)
      ? await this.spendHistoryService.getSpendSnapshot(toSpendHistoryInput(input))
      : undefined;
    const decision = this.advancedApprovalPolicy.evaluate(input, spendSnapshot);

    if (!decision.allowed) {
      throw new GatewayHttpError("Advanced approval policy denied this request.", {
        code: "POLICY_DENIED",
        statusCode: 403,
        retriable: false,
        details: { reasons: decision.reasons }
      });
    }
  }

  private requireUnitOfWork(): GatewayUnitOfWork {
    if (this.options.unitOfWork === undefined) {
      throw new Error("ContractWriteService requires GatewayUnitOfWork");
    }
    return this.options.unitOfWork;
  }

  private requireDomainIntentService(): DomainIntentService {
    return this.options.domainIntentService ?? new DomainIntentService(this.requireUnitOfWork());
  }

  private requireDispatchService(): DispatchService {
    if (this.options.dispatchService === undefined) {
      throw new Error("ContractWriteService requires DispatchService");
    }
    return this.options.dispatchService;
  }
}

function idempotencyPayloadMismatch(): GatewayHttpError {
  return mapAtomicPersistenceError(new AtomicPersistenceError(
    "IDEMPOTENCY_PAYLOAD_MISMATCH",
    "Idempotency key is bound to a different immutable contract write"
  ));
}

function toSpendHistoryInput(input: AdvancedApprovalPolicyInput) {
  const spendInput: {
    ownerNyxUserId: string;
    operation: AdvancedApprovalPolicyInput["operation"];
    chainId: AdvancedApprovalPolicyInput["chainId"];
    symbol?: string;
    now: Date;
  } = {
    ownerNyxUserId: input.ownerNyxUserId,
    operation: input.operation,
    chainId: input.chainId,
    now: input.now
  };

  if (input.symbol !== undefined) {
    spendInput.symbol = input.symbol;
  }

  return spendInput;
}

export function toContractWriteIntentPublic(
  intent: TxIntent,
  approvalUrl: string | undefined
): ContractWriteIntentPublic {
  const payload = contractWritePayloadFromIntent(intent);
  const paramsHash = hashStableValue(payload.params);
  const publicIntent: ContractWriteIntentPublic = {
    prepareId: intent.id,
    operation: "CONTRACT_WRITE",
    status: intent.status,
    walletId: intent.walletId,
    from: intent.fromAddress,
    contractAddress: payload.contractAddress,
    methodName: payload.methodName,
    paramsHash,
    payloadHash: intent.payloadHash,
    chainId: intent.chainId,
    riskLevel: intent.riskLevel,
    approvalRequired: intent.status === "PENDING_APPROVAL",
    expiresAt: intent.expiresAt,
    preview: buildPublicTransactionPreview({
      operation: "CONTRACT_WRITE",
      chainId: intent.chainId,
      summary: {
        walletId: intent.walletId,
        from: intent.fromAddress,
        contractAddress: payload.contractAddress,
        methodName: payload.methodName,
        paramsHash
      },
      payloadHash: intent.payloadHash,
      riskLevel: intent.riskLevel,
      expiresAt: intent.expiresAt
    })
  };

  assignIfPresent(publicIntent, "approvalId", intent.approvalId ?? undefined);
  assignIfPresent(publicIntent, "approvalUrl", approvalUrl);

  return publicIntent;
}

export function computeContractWritePayloadHash(input: PreparedContractWritePayload): string {
  return hashStableValue({
    chainId: input.chainId,
    contractAddress: input.contractAddress,
    fromAddress: input.fromAddress,
    methodName: input.methodName,
    operation: input.operation,
    ownerNyxUserId: input.ownerNyxUserId,
    params: input.params,
    walletId: input.walletId
  });
}

function contractWritePayloadFromIntent(intent: TxIntent): PreparedContractWritePayload {
  assertContractWriteIntent(intent);
  if (intent.toAddress === null || intent.symbol === null || intent.memo === null) {
    throw new GatewayHttpError("Contract write intent payload is incomplete", {
      code: "CONTRACT_WRITE_PAYLOAD_INCOMPLETE",
      statusCode: 500,
      retriable: true
    });
  }

  return {
    ownerNyxUserId: intent.ownerNyxUserId,
    walletId: intent.walletId,
    operation: "CONTRACT_WRITE",
    chainId: intent.chainId,
    fromAddress: intent.fromAddress,
    contractAddress: intent.toAddress,
    methodName: intent.symbol,
    params: parseParamsJson(intent.memo)
  };
}

function assertContractWriteIntent(intent: TxIntent): void {
  if (intent.operation !== "CONTRACT_WRITE") {
    throw new GatewayHttpError("Only contract write intents are sendable on this route", {
      code: "UNSUPPORTED_OPERATION",
      statusCode: 400,
      retriable: false
    });
  }
}

function assertContractPolicy(
  policy: GatewayPolicyConfig,
  input: {
    chainId: ChainId;
    contractAddress: string;
    methodName: string;
    methodType: ContractMethodType;
    params: Record<string, unknown>;
  }
) {
  try {
    return assertPolicyContractAllowlistRequest(policy, input);
  } catch (error) {
    if (error instanceof ContractAllowlistPolicyError) {
      throw mapContractAllowlistError(error);
    }

    throw error;
  }
}

function mapContractAllowlistError(error: ContractAllowlistPolicyError): GatewayHttpError {
  return new GatewayHttpError(error.message, {
    code: error.code === "CONTRACT_NOT_ALLOWED" ? "CONTRACT_NOT_ALLOWLISTED" : error.code,
    statusCode: 403,
    retriable: false
  });
}

function mapContractWritePrepareError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }

  return new GatewayHttpError("Contract write provider failed to prepare request", {
    code: "CONTRACT_WRITE_PROVIDER_UNAVAILABLE",
    statusCode: 503,
    retriable: true
  });
}

function resolveContractWriteMethodType(methodName: string): ContractMethodType {
  return isApproveLikeMethod(methodName) ? "approve" : "write";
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

function resolveWalletAddress(wallet: WalletProfile, chainId: ChainId): string {
  const address = chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
  try {
    return resolveAelfAddressForChain(address ?? wallet.baseAddress, chainId).address;
  } catch (error) {
    if (error instanceof AelfAddressError) {
      throw new GatewayHttpError(error.message, {
        code: error.code,
        statusCode: 400,
        retriable: false
      });
    }

    throw error;
  }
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

function normalizeParams(params: Record<string, unknown>): Record<string, unknown> {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    throw new GatewayHttpError("Contract write params must be an object", {
      code: "CONTRACT_PARAMS_INVALID",
      statusCode: 400,
      retriable: false
    });
  }

  return sortRecord(params);
}

function parseParamsJson(value: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new GatewayHttpError("Stored contract write params are invalid JSON", {
      code: "CONTRACT_WRITE_PAYLOAD_INVALID",
      statusCode: 500,
      retriable: true
    });
  }

  return normalizeParams(parsed as Record<string, unknown>);
}

function hashStableValue(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function stableJson(value: unknown): string {
  return JSON.stringify(sortForStableHash(value));
}

function sortForStableHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortForStableHash(item));
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortForStableHash(entry)])
    );
  }

  return value;
}

function sortRecord(value: Record<string, unknown>): Record<string, unknown> {
  return sortForStableHash(value) as Record<string, unknown>;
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
