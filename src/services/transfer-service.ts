import { randomUUID } from "node:crypto";
import { PortkeyEoaAdapterError, type PortkeyEoaBalanceInput, type PortkeyEoaBalanceResult } from "../adapters/portkey-eoa-adapter.js";
import {
  ApprovalStateError,
  computeTransferPayloadHash
} from "../domain/approval-state.js";
import {
  AdvancedApprovalPolicy,
  type AdvancedApprovalPolicyInput
} from "../domain/advanced-approval-policy.js";
import { AelfAmountError, fromRawAmount, toRawAmount } from "../domain/amount.js";
import { AelfAddressError, resolveAelfAddressForChain } from "../domain/address.js";
import { RiskPolicy } from "../domain/risk-policy.js";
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

const elfDecimals = 8;

export interface PrepareAelfTransferInput {
  fromWalletId: string;
  to: string;
  symbol: string;
  amount: string;
  chainId: ChainId;
  memo?: string;
  idempotencyKey: string;
}

export interface SendAelfTransferInput {
  prepareId: string;
}

export interface EstimatedTransferFee {
  symbol: string;
  amount: string;
  rawAmount: string;
  decimals: number;
}

export type PublicTransactionPreviewOperation =
  | "TRANSFER"
  | "CONTRACT_WRITE"
  | "CA_RECOVER"
  | "CA_GUARDIAN_MUTATION";

export interface PublicTransactionPreview {
  operation: PublicTransactionPreviewOperation;
  chainId: ChainId;
  summary: Record<string, unknown>;
  payloadHash: string;
  riskLevel: RiskLevel;
  expiresAt: string;
}

export interface TransferIntentPublic {
  prepareId: string;
  approvalId?: string;
  status: TxIntentStatus;
  from: string;
  to: string;
  symbol: string;
  amount: string;
  rawAmount: string;
  chainId: ChainId;
  estimatedFee?: EstimatedTransferFee | Record<string, unknown>;
  riskLevel: RiskLevel;
  approvalRequired: boolean;
  approvalUrl?: string;
  expiresAt: string;
  preview: PublicTransactionPreview;
}

export type TransferSendStatus = "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED";

export type TransferSendResult = DispatchPublicResult;

export interface TransferBalanceReader {
  getBalance(input: PortkeyEoaBalanceInput): Promise<PortkeyEoaBalanceResult>;
}

export interface TransferFeeEstimator {
  estimateTransferFee(input: PreparedTransferPayload): Promise<EstimatedTransferFee>;
}

/** @deprecated Send execution is owned by DispatchService; retained for source compatibility. */
export interface AelfTransferSigner {
  signAndBroadcastTransfer(input: PreparedTransferPayload & { storageRef: string; prepareId: string }): Promise<{
    txId: string;
    status?: TransferSendStatus;
  }>;
}

export interface PreparedTransferPayload {
  ownerNyxUserId: string;
  walletId: string;
  operation: "TRANSFER";
  chainId: ChainId;
  fromAddress: string;
  toAddress: string;
  symbol: string;
  humanAmount: string;
  rawAmount: string;
  memo: string;
}

export interface TransferServiceOptions {
  riskPolicy?: RiskPolicy;
  advancedApprovalPolicy?: AdvancedApprovalPolicy;
  spendHistoryService?: SpendHistoryService;
  feeEstimator?: TransferFeeEstimator;
  unitOfWork?: GatewayUnitOfWork;
  domainIntentService?: DomainIntentService;
  dispatchService?: DispatchService;
  now?: () => Date;
  approvalBaseUrl?: string;
}

export class TransferService {
  private readonly riskPolicy: RiskPolicy;
  private readonly advancedApprovalPolicy: AdvancedApprovalPolicy;
  private readonly spendHistoryService: SpendHistoryService;
  private readonly feeEstimator: TransferFeeEstimator;

  constructor(
    private readonly walletRepository: WalletProfileRepository,
    private readonly txIntentRepository: TxIntentRepository,
    private readonly balanceReader: TransferBalanceReader,
    private readonly options: TransferServiceOptions = {}
  ) {
    this.riskPolicy = options.riskPolicy ?? new RiskPolicy();
    this.advancedApprovalPolicy = options.advancedApprovalPolicy ?? AdvancedApprovalPolicy.disabled();
    this.spendHistoryService = options.spendHistoryService ?? new SpendHistoryService(txIntentRepository);
    this.feeEstimator = options.feeEstimator ?? new StaticTransferFeeEstimator();
  }

  async prepareAelfTransfer(identity: NyxIdentityContext, input: PrepareAelfTransferInput): Promise<TransferIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const idempotencyKey = normalizePrepareIdempotencyKey(input.idempotencyKey);
    const chainId = normalizeChainId(input.chainId);
    const symbol = normalizeSymbol(input.symbol);
    const wallet = await this.getWalletForOwner(ownerNyxUserId, input.fromWalletId);
    const fromAddress = resolveWalletAddress(wallet, chainId);
    const toAddress = resolveTransferAddress(input.to, chainId);
    const rawAmount = normalizeRawAmount(input.amount);
    const memo = normalizeMemo(input.memo, this.riskPolicy.evaluateTransfer({
      chainId,
      symbol,
      humanAmount: input.amount,
      rawAmount,
      decimals: elfDecimals,
      toAddress
    }).memoPrefix);
    const payload: PreparedTransferPayload = {
      ownerNyxUserId,
      walletId: wallet.id,
      operation: "TRANSFER",
      chainId,
      fromAddress,
      toAddress,
      symbol,
      humanAmount: fromRawAmount(rawAmount, elfDecimals),
      rawAmount,
      memo
    };
    const riskDecision = this.riskPolicy.evaluateTransfer({
      chainId,
      symbol,
      humanAmount: payload.humanAmount,
      rawAmount,
      decimals: elfDecimals,
      toAddress
    });

    if (!riskDecision.allowed) {
      throw new GatewayHttpError("Transfer policy denied this request", {
        code: "POLICY_DENIED",
        statusCode: 403,
        retriable: false,
        details: { reasons: riskDecision.reasons }
      });
    }

    await this.assertAdvancedApprovalPolicyAllowed({
      ownerNyxUserId,
      operation: "TRANSFER",
      chainId,
      targetAddress: toAddress,
      symbol,
      rawAmount,
      now: this.now()
    });

    await this.assertSufficientBalance(payload);
    const estimatedFee = await this.feeEstimator.estimateTransferFee(payload);
    const payloadHash = computeTransferPayloadHash(payload);
    const replay = await this.txIntentRepository.findByIdempotencyKey(ownerNyxUserId, idempotencyKey);
    if (replay !== undefined) {
      if (
        replay.operation !== "TRANSFER" ||
        replay.walletId !== wallet.id ||
        replay.chainId !== chainId ||
        replay.fromAddress !== fromAddress ||
        replay.toAddress !== toAddress ||
        replay.payloadHash !== payloadHash ||
        replay.approvalId === null
      ) {
        throw idempotencyPayloadMismatch();
      }
      return toTransferIntentPublic(replay, this.buildApprovalUrl(replay.approvalId));
    }

    const now = this.now();
    const expiresAt = new Date(now.getTime() + riskDecision.approvalTtlSeconds * 1_000);
    const intentId = `prep_${randomUUID()}`;
    const approvalId = `appr_${randomUUID()}`;
    let persisted: { intent: TxIntent; approval: { id: string } };
    try {
      persisted = await this.requireDomainIntentService().persistPreparedIntent({
        intent: {
          id: intentId,
          ownerNyxUserId,
          walletId: wallet.id,
          operation: "TRANSFER",
          chainId,
          fromAddress,
          toAddress,
          symbol,
          humanAmount: payload.humanAmount,
          rawAmount,
          memo,
          payloadHash,
          idempotencyKey,
          status: "PENDING_APPROVAL",
          riskLevel: riskDecision.riskLevel,
          estimatedFeeJson: JSON.stringify(estimatedFee),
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
          to: toAddress,
          symbol,
          humanAmount: payload.humanAmount,
          estimatedFee: `${estimatedFee.amount} ${estimatedFee.symbol}`
        }
      });
    } catch (error) {
      if (error instanceof AtomicPersistenceError && error.code === "ATOMIC_STATE_CONFLICT") {
        const existing = await this.txIntentRepository.findByIdempotencyKey(ownerNyxUserId, idempotencyKey);
        if (
          existing !== undefined &&
          existing.operation === "TRANSFER" &&
          existing.walletId === wallet.id &&
          existing.chainId === chainId &&
          existing.payloadHash === payloadHash
        ) {
          return toTransferIntentPublic(existing, this.buildApprovalUrl(existing.approvalId));
        }
      }
      throw mapAtomicPersistenceError(error);
    }

    return toTransferIntentPublic(persisted.intent, this.buildApprovalUrl(persisted.approval.id));
  }

  async sendAelfTransfer(identity: NyxIdentityContext, input: SendAelfTransferInput): Promise<TransferSendResult> {
    const ownerNyxUserId = requireOwner(identity);
    const prepareId = normalizePrepareId(input.prepareId);
    return await this.requireDispatchService().dispatch(ownerNyxUserId, prepareId, "TRANSFER");
  }

  private async assertSufficientBalance(payload: PreparedTransferPayload): Promise<void> {
    try {
      const balance = await this.balanceReader.getBalance({
        chainId: payload.chainId,
        address: payload.fromAddress,
        symbol: payload.symbol
      });

      if (BigInt(balance.rawAmount) < BigInt(payload.rawAmount)) {
        throw new GatewayHttpError("Insufficient ELF balance", {
          code: "INSUFFICIENT_BALANCE",
          statusCode: 409,
          retriable: false
        });
      }
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      if (error instanceof PortkeyEoaAdapterError) {
        throw new GatewayHttpError(error.message, {
          code: "BALANCE_PROVIDER_UNAVAILABLE",
          statusCode: error.retriable ? 503 : 502,
          retriable: error.retriable
        });
      }

      throw error;
    }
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

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private requireDomainIntentService(): DomainIntentService {
    return this.options.domainIntentService ?? new DomainIntentService(this.requireUnitOfWork());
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
      throw new Error("TransferService requires GatewayUnitOfWork");
    }
    return this.options.unitOfWork;
  }

  private requireDispatchService(): DispatchService {
    if (this.options.dispatchService === undefined) {
      throw new Error("TransferService requires DispatchService");
    }
    return this.options.dispatchService;
  }
}

function idempotencyPayloadMismatch(): GatewayHttpError {
  return mapAtomicPersistenceError(new AtomicPersistenceError(
    "IDEMPOTENCY_PAYLOAD_MISMATCH",
    "Idempotency key is bound to a different immutable transfer"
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

export function toTransferIntentPublic(intent: TxIntent, approvalUrl: string | undefined): TransferIntentPublic {
  const estimatedFee = parseEstimatedFee(intent.estimatedFeeJson);
  const publicIntent: TransferIntentPublic = {
    prepareId: intent.id,
    status: intent.status,
    from: intent.fromAddress,
    to: intent.toAddress ?? "",
    symbol: intent.symbol ?? "ELF",
    amount: intent.humanAmount ?? fromRawAmount(intent.rawAmount ?? "0", elfDecimals),
    rawAmount: intent.rawAmount ?? "0",
    chainId: intent.chainId,
    riskLevel: intent.riskLevel,
    approvalRequired: intent.status === "PENDING_APPROVAL",
    expiresAt: intent.expiresAt,
    preview: buildPublicTransactionPreview({
      operation: "TRANSFER",
      chainId: intent.chainId,
      summary: buildTransferPreviewSummary(intent, estimatedFee),
      payloadHash: intent.payloadHash,
      riskLevel: intent.riskLevel,
      expiresAt: intent.expiresAt
    })
  };

  assignIfPresent(publicIntent, "approvalId", intent.approvalId ?? undefined);
  assignIfPresent(publicIntent, "approvalUrl", approvalUrl);
  assignIfPresent(publicIntent, "estimatedFee", estimatedFee);

  return publicIntent;
}

export function buildPublicTransactionPreview(input: PublicTransactionPreview): PublicTransactionPreview {
  return {
    operation: input.operation,
    chainId: input.chainId,
    summary: input.summary,
    payloadHash: input.payloadHash,
    riskLevel: input.riskLevel,
    expiresAt: input.expiresAt
  };
}

export function mapApprovalStateError(error: ApprovalStateError): GatewayHttpError {
  const statusCode = error.code === "APPROVAL_REQUIRED" ? 409 : 403;
  return new GatewayHttpError(error.message, {
    code: error.code,
    statusCode,
    retriable: false
  });
}

class StaticTransferFeeEstimator implements TransferFeeEstimator {
  async estimateTransferFee(): Promise<EstimatedTransferFee> {
    return {
      symbol: "ELF",
      amount: "0.01",
      rawAmount: "1000000",
      decimals: elfDecimals
    };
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

function normalizeSymbol(value: string): string {
  const symbol = value.trim().toUpperCase();
  if (symbol !== "ELF") {
    throw new GatewayHttpError("Only ELF transfers are supported in MVP", {
      code: "UNSUPPORTED_SYMBOL",
      statusCode: 400,
      retriable: false
    });
  }

  return symbol;
}

function normalizeRawAmount(humanAmount: string): string {
  try {
    const rawAmount = toRawAmount(humanAmount, elfDecimals);
    if (BigInt(rawAmount) <= 0n) {
      throw new GatewayHttpError("Transfer amount must be greater than zero", {
        code: "INVALID_AMOUNT",
        statusCode: 400,
        retriable: false
      });
    }

    return rawAmount;
  } catch (error) {
    if (error instanceof GatewayHttpError) {
      throw error;
    }
    if (error instanceof AelfAmountError) {
      throw new GatewayHttpError(error.message, {
        code: error.code,
        statusCode: 400,
        retriable: false
      });
    }

    throw error;
  }
}

function resolveWalletAddress(wallet: WalletProfile, chainId: ChainId): string {
  const address = chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
  return resolveTransferAddress(address ?? wallet.baseAddress, chainId);
}

function resolveTransferAddress(address: string, chainId: ChainId): string {
  try {
    return resolveAelfAddressForChain(address, chainId).address;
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

function normalizeMemo(value: string | undefined, memoPrefix: string): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.startsWith(memoPrefix) ? trimmed : `${memoPrefix}${trimmed}`;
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

function parseEstimatedFee(value: string | null): EstimatedTransferFee | Record<string, unknown> | undefined {
  if (value === null) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new GatewayHttpError("Stored transfer fee estimate is invalid JSON", {
      code: "TRANSFER_FEE_ESTIMATE_INVALID",
      statusCode: 500,
      retriable: true
    });
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new GatewayHttpError("Stored transfer fee estimate is malformed", {
      code: "TRANSFER_FEE_ESTIMATE_INVALID",
      statusCode: 500,
      retriable: true
    });
  }

  return parsed as Record<string, unknown>;
}

function buildTransferPreviewSummary(
  intent: TxIntent,
  estimatedFee: EstimatedTransferFee | Record<string, unknown> | undefined
): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    from: intent.fromAddress,
    to: intent.toAddress ?? "",
    symbol: intent.symbol ?? "ELF",
    amount: intent.humanAmount ?? fromRawAmount(intent.rawAmount ?? "0", elfDecimals),
    rawAmount: intent.rawAmount ?? "0"
  };

  if (estimatedFee !== undefined) {
    summary.estimatedFee = estimatedFee;
  }

  return summary;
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
