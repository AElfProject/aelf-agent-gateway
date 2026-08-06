import { randomUUID } from "node:crypto";
import type {
  AwakenPair,
  AwakenPairInput,
  AwakenQuote,
  AwakenQuoteInput
} from "../adapters/awaken-adapter.js";
import type { AwakenProviderConfig } from "../config/domain-providers.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import {
  awakenSwapChannel,
  awakenSwapLabsFeeRate,
  decimalToAtomic,
  type AwakenOperationPayload,
  type AwakenProtobufTimestamp,
  type AwakenSwapApprovePayload,
  type AwakenSwapOperationKind,
  type AwakenSwapPayload,
  type AwakenSwapRouteHop
} from "../domain/awaken-swap.js";
import {
  assertPersistedDomainIntentMetadata,
  createProviderSnapshot,
  type PublicJsonObject
} from "../domain/domain-intent.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { ChainId, RiskLevel, TxIntentStatus } from "../db/schema.js";
import { AtomicPersistenceError } from "../db/unit-of-work.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { mapAtomicPersistenceError, type DispatchPublicResult } from "./dispatch-service.js";
import { buildSafeApprovalHistoryUrl, type DomainIntentService } from "./domain-intent-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { normalizePrepareIdempotencyKey } from "./prepare-idempotency.js";

const awakenPackageVersion = "1.2.4";
const maxDecimalLength = 80;
const maxQuoteTtlMs = 86_400_000;
const riskLevel = "HIGH" as const satisfies RiskLevel;

export interface PrepareAwakenSwapInput {
  walletId: string;
  chainId: ChainId;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  slippageBps: number;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

export interface SendAwakenSwapInput {
  prepareId: string;
}

export interface AwakenRouteReader {
  getQuote(input: AwakenQuoteInput): Promise<AwakenQuote>;
  getPair(input: AwakenPairInput): Promise<AwakenPair>;
}

export interface AwakenAllowanceInput {
  chainId: ChainId;
  owner: string;
  spender: string;
  symbol: string;
  tokenContract: string;
}

export interface AwakenAllowanceResult extends AwakenAllowanceInput {
  amount: string;
}

export interface AwakenAllowanceReader {
  getAllowance(input: AwakenAllowanceInput): Promise<AwakenAllowanceResult>;
}

export interface AwakenDomainSender {
  dispatch(
    ownerNyxUserId: string,
    prepareId: string,
    operation: AwakenSwapOperationKind
  ): Promise<DispatchPublicResult>;
}

export interface AwakenWriteServiceDependencies {
  config: AwakenProviderConfig;
  walletRepository: WalletProfileRepository;
  txIntentRepository: TxIntentRepository;
  domainIntentService: DomainIntentService;
  routeReader: AwakenRouteReader;
  allowanceReader: AwakenAllowanceReader;
  sender: AwakenDomainSender;
}

export interface AwakenWriteServiceOptions {
  now?: () => Date;
  approvalBaseUrl?: string;
  workflowIdFactory?: () => string;
}

export interface AwakenSwapIntentPublic {
  prepareId: string;
  approvalId?: string;
  approvalUrl?: string;
  status: TxIntentStatus;
  operation: AwakenSwapOperationKind;
  stage: "PREREQUISITE" | "TARGET";
  workflowId?: string;
  walletId: string;
  chainId: ChainId;
  riskLevel: "HIGH";
  approvalRequired: boolean;
  expiresAt: string;
  preview: {
    operation: AwakenSwapOperationKind;
    stage: "PREREQUISITE" | "TARGET";
    chainId: ChainId;
    summary: PublicJsonObject;
    payloadHash: string;
    riskLevel: "HIGH";
    expiresAt: string;
  };
}

interface NormalizedPrepareRequest {
  walletId: string;
  chainId: ChainId;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  slippageBps: number;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

interface ResolvedWriteContext {
  wallet: WalletProfile;
  ownerAddress: string;
  tokenContract: string;
  swapHook: string;
}

interface PreparedQuoteContext {
  quote: AwakenQuote;
  route: AwakenSwapRouteHop[];
  inputDecimals: number;
  outputDecimals: number;
  rawAmountIn: string;
  rawQuotedAmountOut: string;
  minAmountOut: string;
  rawMinAmountOut: string;
  observedAt: string;
  expiresAt: string;
  protobufDeadline: AwakenProtobufTimestamp;
}

export class AwakenWriteService {
  constructor(
    private readonly dependencies: AwakenWriteServiceDependencies,
    private readonly options: AwakenWriteServiceOptions = {}
  ) {}

  async prepare(identity: NyxIdentityContext, input: PrepareAwakenSwapInput): Promise<AwakenSwapIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizePrepareRequest(input);
    const existing = await this.dependencies.txIntentRepository.findByIdempotencyKey(
      ownerNyxUserId,
      request.idempotencyKey
    );
    if (existing !== undefined) {
      this.assertExistingRequest(existing, request);
      return this.toPublic(existing);
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request);
    const prerequisite = await this.resolveConfirmedPrerequisite(ownerNyxUserId, request, context);
    const quote = await this.prepareQuote(request);
    const allowance = await this.readAllowance(request, context);
    const persistedAt = this.now();
    if (Date.parse(quote.expiresAt) <= persistedAt.getTime()) {
      throw gatewayError("Awaken quote expired before intent persistence", "AWAKEN_QUOTE_EXPIRED", 409);
    }
    const allowanceSufficient = compareDecimalStrings(allowance.amount, request.amountIn) >= 0;

    if (!allowanceSufficient && prerequisite !== undefined) {
      throw gatewayError(
        "Confirmed allowance prerequisite is not reflected on chain",
        "AWAKEN_ALLOWANCE_NOT_UPDATED",
        409
      );
    }

    const workflowId = prerequisite?.workflowId ?? (allowanceSufficient ? undefined : this.createWorkflowId());
    const operation: AwakenSwapOperationKind = allowanceSufficient ? "AWAKEN_SWAP" : "AWAKEN_SWAP_APPROVE";
    const stage = allowanceSufficient ? "TARGET" : "PREREQUISITE";
    const payload = buildAwakenPayload(request, context, quote, operation);
    const summary = this.buildSummary(request, context, quote, allowance.amount, operation, workflowId, payload);
    const snapshot = createProviderSnapshot({
      provider: "awaken",
      packageVersion: awakenPackageVersion,
      chainId: request.chainId,
      contracts: buildContractSnapshot(context, quote.route),
      observedAt: quote.observedAt,
      expiresAt: quote.expiresAt,
      quote: buildQuoteSnapshot(quote),
      simulation: {
        allowanceBefore: allowance.amount,
        allowanceMode: "exact",
        requiredAllowance: request.amountIn
      }
    });
    try {
      const prepared = await this.dependencies.domainIntentService.prepare({
        ownerNyxUserId,
        walletId: context.wallet.id,
        chainId: request.chainId,
        fromAddress: context.ownerAddress,
        toAddress: operation === "AWAKEN_SWAP_APPROVE" ? context.tokenContract : context.swapHook,
        kind: operation,
        idempotencyKey: request.idempotencyKey,
        ...(workflowId === undefined ? {} : { workflowId }),
        workflowStage: stage,
        payload,
        summary,
        approvalEvidence: operation === "AWAKEN_SWAP_APPROVE"
          ? {
              symbol: request.symbolIn,
              amount: request.amountIn,
              requiredAllowance: request.amountIn,
              spender: context.swapHook,
              tokenContract: context.tokenContract,
              deadline: quote.expiresAt
            }
          : {
              symbolIn: request.symbolIn,
              symbolOut: request.symbolOut,
              amountIn: request.amountIn,
              minReceive: quote.minAmountOut,
              slippageBps: request.slippageBps,
              recipient: context.ownerAddress,
              path: quote.quote.distributions[0]?.symbols ?? [],
              deadline: quote.expiresAt
            },
        providerSnapshot: snapshot,
        riskLevel,
        expiresAt: quote.expiresAt,
        createdAt: persistedAt
      });
      return this.toPublic(prepared.intent);
    } catch (error) {
      if (
        error instanceof AtomicPersistenceError &&
        (error.code === "IDEMPOTENCY_PAYLOAD_MISMATCH" || error.code === "ATOMIC_STATE_CONFLICT")
      ) {
        const concurrentlyPersisted = await this.dependencies.txIntentRepository.findByIdempotencyKey(
          ownerNyxUserId,
          request.idempotencyKey
        );
        if (concurrentlyPersisted !== undefined) {
          this.assertExistingRequest(concurrentlyPersisted, request);
          return this.toPublic(concurrentlyPersisted);
        }
      }
      throw mapAtomicPersistenceError(error);
    }
  }

  async send(identity: NyxIdentityContext, input: SendAwakenSwapInput): Promise<DispatchPublicResult> {
    const ownerNyxUserId = requireOwner(identity);
    const prepareId = normalizeIdentifier(input.prepareId, "prepareId");
    const intent = await this.dependencies.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);
    if (intent === undefined) {
      throw gatewayError("Awaken prepared transaction was not found", "AWAKEN_PREPARE_NOT_FOUND", 404);
    }
    if (intent.operation !== "AWAKEN_SWAP_APPROVE" && intent.operation !== "AWAKEN_SWAP") {
      throw gatewayError("Send route does not match the prepared operation", "UNSUPPORTED_OPERATION", 400);
    }
    const terminal = toTerminalResult(intent);
    if (terminal !== undefined) {
      return terminal;
    }
    const metadata = assertDomainMetadata(intent);
    assertExpiryBinding(intent, metadata.providerSnapshotJson, metadata.domainPayloadJson);
    if (Date.parse(intent.expiresAt) <= this.now().getTime() || intent.status === "EXPIRED") {
      throw gatewayError("Awaken prepared transaction has expired", "AWAKEN_INTENT_EXPIRED", 410);
    }
    assertSendStatus(intent.status);
    const context = await this.resolvePersistedSendContext(ownerNyxUserId, intent);
    const expectedTarget = intent.operation === "AWAKEN_SWAP_APPROVE" ? context.tokenContract : context.swapHook;
    if (intent.fromAddress !== context.ownerAddress || intent.toAddress !== expectedTarget) {
      throw gatewayError("Awaken intent wallet or target does not match current policy", "AWAKEN_INTENT_INVALID", 409);
    }
    this.assertSnapshotContracts(metadata.providerSnapshotJson, context);
    assertExecutionBinding(intent, metadata.domainPayloadJson, metadata.providerSnapshotJson, metadata.summaryJson, context);
    return await this.dependencies.sender.dispatch(ownerNyxUserId, prepareId, intent.operation);
  }

  private normalizePrepareRequest(input: PrepareAwakenSwapInput): NormalizedPrepareRequest {
    const chainId = normalizeChainId(input.chainId);
    const symbolIn = normalizeSymbol(input.symbolIn, "symbolIn");
    const symbolOut = normalizeSymbol(input.symbolOut, "symbolOut");
    if (symbolIn === symbolOut) {
      throw gatewayError("Awaken input and output symbols must differ", "AWAKEN_INVALID_SWAP", 400);
    }
    const amountIn = normalizePositiveDecimal(input.amountIn, "amountIn");
    const cap = this.dependencies.config.maxAmountBySymbol[symbolIn];
    if (cap === undefined || compareDecimalStrings(amountIn, cap) > 0) {
      throw gatewayError("Awaken swap exceeds the configured token cap", "AWAKEN_POLICY_DENIED", 403);
    }
    if (
      !Number.isSafeInteger(input.slippageBps) ||
      input.slippageBps < 1 ||
      input.slippageBps > this.dependencies.config.maxSlippageBps
    ) {
      throw gatewayError("Awaken slippage exceeds the configured limit", "AWAKEN_POLICY_DENIED", 403);
    }
    const request: NormalizedPrepareRequest = {
      walletId: normalizeIdentifier(input.walletId, "walletId"),
      chainId,
      symbolIn,
      symbolOut,
      amountIn,
      slippageBps: input.slippageBps,
      idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
    };
    if (input.prerequisitePrepareId !== undefined) {
      request.prerequisitePrepareId = normalizeIdentifier(input.prerequisitePrepareId, "prerequisitePrepareId");
    }
    return request;
  }

  private async resolveWriteContext(
    ownerNyxUserId: string,
    request: Pick<NormalizedPrepareRequest, "walletId" | "chainId">
  ): Promise<ResolvedWriteContext> {
    const chainConfig = this.assertWriteEnabled(request.chainId);
    const wallet = await this.dependencies.walletRepository.getByOwner(ownerNyxUserId, request.walletId);
    if (wallet === undefined) {
      throw gatewayError("Wallet was not found for NyxID owner", "WALLET_NOT_FOUND", 404);
    }
    if (wallet.walletType !== "EOA") {
      throw gatewayError("Awaken writes require an EOA wallet", "UNSUPPORTED_WALLET_TYPE", 409);
    }
    const rawAddress = request.chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
    const contracts = chainConfig.contracts;
    if (contracts === undefined) {
      throw gatewayError("Awaken write contracts are unavailable", "AWAKEN_WRITE_NOT_READY", 503, true);
    }
    try {
      return {
        wallet,
        ownerAddress: resolveAelfAddressForChain(rawAddress ?? wallet.baseAddress, request.chainId).address,
        tokenContract: resolveAelfAddressForChain(contracts.token, request.chainId).address,
        swapHook: resolveAelfAddressForChain(contracts.swapHook, request.chainId).address
      };
    } catch {
      throw gatewayError("Awaken write address configuration is invalid", "AWAKEN_WRITE_NOT_READY", 503, true);
    }
  }

  private async resolvePersistedSendContext(ownerNyxUserId: string, intent: TxIntent): Promise<ResolvedWriteContext> {
    return await this.resolveWriteContext(ownerNyxUserId, {
      walletId: intent.walletId,
      chainId: intent.chainId
    });
  }

  private assertWriteEnabled(chainId: ChainId): AwakenProviderConfig["chains"][ChainId] {
    const chainConfig = this.dependencies.config.chains[chainId];
    if (!this.dependencies.config.enabled || !chainConfig.writeEnabled) {
      throw gatewayError("Awaken writes are disabled for this chain", "AWAKEN_WRITE_DISABLED", 503, true);
    }
    return chainConfig;
  }

  private async resolveConfirmedPrerequisite(
    ownerNyxUserId: string,
    request: NormalizedPrepareRequest,
    context: ResolvedWriteContext
  ): Promise<{ workflowId: string } | undefined> {
    if (request.prerequisitePrepareId === undefined) {
      return undefined;
    }
    const prerequisite = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      request.prerequisitePrepareId
    );
    if (prerequisite === undefined || prerequisite.operation !== "AWAKEN_SWAP_APPROVE") {
      throw gatewayError("Awaken allowance prerequisite was not found", "AWAKEN_PREREQUISITE_NOT_FOUND", 404);
    }
    if (prerequisite.status !== "CONFIRMED") {
      throw gatewayError(
        "Awaken allowance prerequisite must be confirmed before target prepare",
        "AWAKEN_PREREQUISITE_NOT_CONFIRMED",
        409
      );
    }
    if (
      prerequisite.walletId !== context.wallet.id ||
      prerequisite.chainId !== request.chainId ||
      prerequisite.workflowId === null ||
      prerequisite.workflowId === undefined
    ) {
      throw gatewayError("Awaken prerequisite does not match this swap", "AWAKEN_PREREQUISITE_MISMATCH", 409);
    }
    const metadata = assertDomainMetadata(prerequisite);
    const payload = JSON.parse(metadata.domainPayloadJson) as Record<string, unknown>;
    if (
      payload.symbol !== request.symbolIn ||
      !sameDecimal(payload.amount, request.amountIn) ||
      payload.spender !== context.swapHook ||
      payload.tokenContract !== context.tokenContract
    ) {
      throw gatewayError("Awaken prerequisite does not match this swap", "AWAKEN_PREREQUISITE_MISMATCH", 409);
    }
    const summary = JSON.parse(metadata.summaryJson) as Record<string, unknown>;
    if (summary.symbolOut !== request.symbolOut || summary.slippageBps !== request.slippageBps) {
      throw gatewayError("Awaken prerequisite does not match this swap", "AWAKEN_PREREQUISITE_MISMATCH", 409);
    }
    return { workflowId: prerequisite.workflowId };
  }

  private async prepareQuote(request: NormalizedPrepareRequest): Promise<PreparedQuoteContext> {
    const quote = await this.dependencies.routeReader.getQuote({
      chainId: request.chainId,
      symbolIn: request.symbolIn,
      symbolOut: request.symbolOut,
      amountIn: request.amountIn
    });
    assertBoundQuote(quote, request);
    const observedAt = this.now();
    const expiresAt = calculateAwakenExpiry(observedAt, this.dependencies.config.quoteTtlMs);
    const distribution = quote.distributions[0];
    if (distribution === undefined) {
      throw gatewayError("Awaken quote has no executable route", "AWAKEN_QUOTE_INVALID", 502);
    }
    const pairs = await Promise.all(distribution.feeRatesBps.map(async (feeRateBps, index) => {
      const symbolIn = distribution.symbols[index];
      const symbolOut = distribution.symbols[index + 1];
      if (symbolIn === undefined || symbolOut === undefined || feeRateBps < 1) {
        throw gatewayError("Awaken quote route is invalid", "AWAKEN_QUOTE_INVALID", 502);
      }
      const pair = await this.dependencies.routeReader.getPair({
        chainId: request.chainId,
        token0: symbolIn,
        token1: symbolOut,
        feeRate: basisPointsToPercent(feeRateBps)
      });
      assertBoundPair(pair, request.chainId, symbolIn, symbolOut, feeRateBps);
      return { pair, feeRateBps, symbolIn, symbolOut };
    }));
    const route = pairs.map(({ pair, feeRateBps, symbolIn, symbolOut }) => ({
      pairAddress: pair.address,
      symbolIn,
      symbolOut,
      feeRateBps
    }));
    const outputDecimals = pairs.at(-1)?.pair.token1.decimals;
    const inputDecimals = pairs[0]?.pair.token0.decimals;
    if (inputDecimals === undefined || outputDecimals === undefined) {
      throw gatewayError("Awaken quote has no bound token precision", "AWAKEN_QUOTE_INVALID", 502);
    }
    const minAmountOut = calculateMinimumAmountOut(quote.amountOut, request.slippageBps, outputDecimals);
    if (compareDecimalStrings(minAmountOut, "0") <= 0) {
      throw gatewayError("Awaken quote output is too small for the requested slippage", "AWAKEN_QUOTE_TOO_SMALL", 422);
    }
    const rawAmountIn = toAtomicOrGateway(request.amountIn, inputDecimals, "amountIn");
    const rawQuotedAmountOut = toAtomicOrGateway(quote.amountOut, outputDecimals, "quotedAmountOut");
    const rawMinAmountOut = toAtomicOrGateway(minAmountOut, outputDecimals, "minAmountOut");
    const protobufDeadline = protobufTimestamp(expiresAt);
    return {
      quote,
      route,
      inputDecimals,
      outputDecimals,
      rawAmountIn,
      rawQuotedAmountOut,
      minAmountOut,
      rawMinAmountOut,
      observedAt: observedAt.toISOString(),
      expiresAt,
      protobufDeadline
    };
  }

  private async readAllowance(
    request: NormalizedPrepareRequest,
    context: ResolvedWriteContext
  ): Promise<AwakenAllowanceResult> {
    const expected: AwakenAllowanceInput = {
      chainId: request.chainId,
      owner: context.ownerAddress,
      spender: context.swapHook,
      symbol: request.symbolIn,
      tokenContract: context.tokenContract
    };
    const allowance = await this.dependencies.allowanceReader.getAllowance(expected);
    if (
      allowance.chainId !== expected.chainId ||
      allowance.owner !== expected.owner ||
      allowance.spender !== expected.spender ||
      allowance.symbol !== expected.symbol ||
      allowance.tokenContract !== expected.tokenContract
    ) {
      throw gatewayError("Awaken allowance response does not match the request", "AWAKEN_ALLOWANCE_INVALID", 502);
    }
    return { ...allowance, amount: normalizeUnsignedDecimal(allowance.amount, "allowance") };
  }

  private buildSummary(
    request: NormalizedPrepareRequest,
    context: ResolvedWriteContext,
    quote: PreparedQuoteContext,
    allowanceBefore: string,
    operation: AwakenSwapOperationKind,
    workflowId: string | undefined,
    payload: AwakenOperationPayload
  ): PublicJsonObject {
    const common: PublicJsonObject = {
      walletId: request.walletId,
      ownerAddress: context.ownerAddress,
      symbolIn: request.symbolIn,
      symbolOut: request.symbolOut,
      amountIn: request.amountIn,
      quotedAmountOut: quote.quote.amountOut,
      minAmountOut: quote.minAmountOut,
      inputDecimals: quote.inputDecimals,
      outputDecimals: quote.outputDecimals,
      rawAmountIn: quote.rawAmountIn,
      rawQuotedAmountOut: quote.rawQuotedAmountOut,
      rawMinAmountOut: quote.rawMinAmountOut,
      slippageBps: request.slippageBps,
      deadline: quote.expiresAt,
      protobufDeadline: quote.protobufDeadline,
      route: quote.route,
      path: quote.quote.distributions[0]?.symbols ?? [],
      feeRates: quote.quote.distributions[0]?.feeRatesBps ?? [],
      allowanceBefore,
      requiredAllowance: request.amountIn,
      allowanceMode: "exact",
      tokenContract: context.tokenContract,
      swapContract: context.swapHook,
      contractMethod: payload.contractMethod,
      contractInput: payload.contractInput,
      action: operation === "AWAKEN_SWAP_APPROVE" ? "APPROVE_ALLOWANCE" : "SWAP_EXACT_INPUT",
      ...(workflowId === undefined ? {} : { workflowId }),
      ...(request.prerequisitePrepareId === undefined
        ? {}
        : { prerequisitePrepareId: request.prerequisitePrepareId })
    };
    if (operation === "AWAKEN_SWAP") {
      common.recipient = context.ownerAddress;
      common.channel = awakenSwapChannel;
      common.labsFeeRate = awakenSwapLabsFeeRate;
    }
    return common;
  }

  private assertExistingRequest(intent: TxIntent, request: NormalizedPrepareRequest): void {
    if (intent.operation !== "AWAKEN_SWAP_APPROVE" && intent.operation !== "AWAKEN_SWAP") {
      throw idempotencyMismatch();
    }
    const metadata = assertDomainMetadata(intent);
    const summary = JSON.parse(metadata.summaryJson) as Record<string, unknown>;
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== request.chainId ||
      summary.symbolIn !== request.symbolIn ||
      summary.symbolOut !== request.symbolOut ||
      !sameDecimal(summary.amountIn, request.amountIn) ||
      summary.slippageBps !== request.slippageBps ||
      (summary.prerequisitePrepareId ?? undefined) !== request.prerequisitePrepareId
    ) {
      throw idempotencyMismatch();
    }
  }

  private toPublic(intent: TxIntent): AwakenSwapIntentPublic {
    if (intent.operation !== "AWAKEN_SWAP_APPROVE" && intent.operation !== "AWAKEN_SWAP") {
      throw gatewayError("Persisted intent is not an Awaken operation", "AWAKEN_INTENT_INVALID", 500, true);
    }
    const metadata = assertDomainMetadata(intent);
    const summary = JSON.parse(metadata.summaryJson) as PublicJsonObject;
    const result: AwakenSwapIntentPublic = {
      prepareId: intent.id,
      status: intent.status,
      operation: intent.operation,
      stage: metadata.workflowStage,
      walletId: intent.walletId,
      chainId: intent.chainId,
      riskLevel,
      approvalRequired: intent.status === "PENDING_APPROVAL",
      expiresAt: intent.expiresAt,
      preview: {
        operation: intent.operation,
        stage: metadata.workflowStage,
        chainId: intent.chainId,
        summary,
        payloadHash: intent.payloadHash,
        riskLevel,
        expiresAt: intent.expiresAt
      }
    };
    if (intent.approvalId !== null && intent.approvalId !== undefined) {
      result.approvalId = intent.approvalId;
      const approvalUrl = this.buildApprovalUrl(intent.approvalId);
      if (approvalUrl !== undefined) {
        result.approvalUrl = approvalUrl;
      }
    }
    if (intent.workflowId !== null && intent.workflowId !== undefined) {
      result.workflowId = intent.workflowId;
    }
    return result;
  }

  private assertSnapshotContracts(providerSnapshotJson: string, context: ResolvedWriteContext): void {
    const snapshot = JSON.parse(providerSnapshotJson) as Record<string, unknown>;
    const contracts = snapshot.contracts as Record<string, unknown> | undefined;
    if (
      snapshot.provider !== "awaken" ||
      snapshot.packageVersion !== awakenPackageVersion ||
      contracts?.token !== context.tokenContract ||
      contracts.swapHook !== context.swapHook
    ) {
      throw gatewayError("Awaken provider snapshot no longer matches configured contracts", "AWAKEN_SNAPSHOT_MISMATCH", 409);
    }
  }

  private createWorkflowId(): string {
    return this.options.workflowIdFactory?.() ?? `awf_${randomUUID()}`;
  }

  private buildApprovalUrl(approvalId: string): string | undefined {
    return buildSafeApprovalHistoryUrl(this.options.approvalBaseUrl, approvalId);
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

export function compareDecimalStrings(left: string, right: string): -1 | 0 | 1 {
  const leftDecimal = parseUnsignedDecimal(left, "left");
  const rightDecimal = parseUnsignedDecimal(right, "right");
  const scale = Math.max(leftDecimal.scale, rightDecimal.scale);
  const leftUnits = leftDecimal.units * 10n ** BigInt(scale - leftDecimal.scale);
  const rightUnits = rightDecimal.units * 10n ** BigInt(scale - rightDecimal.scale);
  return leftUnits < rightUnits ? -1 : leftUnits > rightUnits ? 1 : 0;
}

export function calculateMinimumAmountOut(
  amountOut: string,
  slippageBps: number,
  outputDecimals?: number
): string {
  const decimal = parseUnsignedDecimal(amountOut, "amountOut");
  if (!Number.isSafeInteger(slippageBps) || slippageBps < 1 || slippageBps > 5_000) {
    throw new Error("slippageBps must be an integer between 1 and 5000");
  }
  if (outputDecimals !== undefined && (!Number.isSafeInteger(outputDecimals) || outputDecimals < 0 || outputDecimals > 32)) {
    throw new Error("outputDecimals must be an integer between 0 and 32");
  }
  let units = decimal.units * BigInt(10_000 - slippageBps);
  let scale = decimal.scale + 4;
  if (outputDecimals !== undefined && scale > outputDecimals) {
    units /= 10n ** BigInt(scale - outputDecimals);
    scale = outputDecimals;
  }
  return formatDecimal(units, scale);
}

export function calculateAwakenExpiry(now: Date, quoteTtlMs: number): string {
  if (
    Number.isNaN(now.getTime()) ||
    !Number.isSafeInteger(quoteTtlMs) ||
    quoteTtlMs < 1 ||
    quoteTtlMs > maxQuoteTtlMs
  ) {
    throw new Error(`Awaken quote TTL must be an integer between 1 and ${maxQuoteTtlMs} milliseconds`);
  }
  const secondAlignedExpiryMs = Math.floor((now.getTime() + quoteTtlMs) / 1_000) * 1_000;
  return new Date(secondAlignedExpiryMs).toISOString();
}

export function toAwakenAtomicAmount(value: string, decimals: number, field: string): string {
  return decimalToAtomic(value, decimals, field);
}

function parseUnsignedDecimal(value: string, field: string): { units: bigint; scale: number } {
  const normalized = normalizeUnsignedDecimal(value, field);
  const [whole = "0", fraction = ""] = normalized.split(".");
  return { units: BigInt(`${whole}${fraction}`), scale: fraction.length };
}

function formatDecimal(units: bigint, scale: number): string {
  if (scale === 0) {
    return units.toString();
  }
  const padded = units.toString().padStart(scale + 1, "0");
  const whole = padded.slice(0, -scale);
  const fraction = padded.slice(-scale).replace(/0+$/u, "");
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}

function normalizeUnsignedDecimal(value: string, field: string): string {
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    normalized.length > maxDecimalLength ||
    !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(normalized)
  ) {
    throw gatewayError(`${field} must be an unsigned decimal string`, "AWAKEN_INVALID_DECIMAL", 400);
  }
  return normalized;
}

function normalizePositiveDecimal(value: string, field: string): string {
  const normalized = normalizeUnsignedDecimal(value, field);
  if (compareDecimalStrings(normalized, "0") === 0) {
    throw gatewayError(`${field} must be greater than zero`, "AWAKEN_INVALID_DECIMAL", 400);
  }
  return normalized;
}

function normalizeSymbol(value: string, field: string): string {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}$/u.test(normalized)) {
    throw gatewayError(`${field} is invalid`, "AWAKEN_INVALID_SWAP", 400);
  }
  return normalized;
}

function normalizeIdentifier(value: string, field: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(normalized)) {
    throw gatewayError(`${field} is invalid`, "AWAKEN_INVALID_IDENTIFIER", 400);
  }
  return normalized;
}

function normalizeChainId(value: string): ChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw gatewayError("Unsupported aelf chainId", "INVALID_CHAIN", 400);
  }
  return value;
}

function assertBoundQuote(quote: AwakenQuote, request: NormalizedPrepareRequest): void {
  if (
    quote.chainId !== request.chainId ||
    quote.symbolIn !== request.symbolIn ||
    quote.symbolOut !== request.symbolOut ||
    !sameDecimal(quote.amountIn, request.amountIn) ||
    quote.splits !== 1 ||
    quote.distributions.length !== 1
  ) {
    throw gatewayError("Awaken quote does not match the requested swap", "AWAKEN_QUOTE_INVALID", 502);
  }
  normalizePositiveDecimal(quote.amountOut, "quote.amountOut");
  const distribution = quote.distributions[0];
  if (
    distribution === undefined ||
    distribution.percent !== 100 ||
    distribution.symbols.length < 2 ||
    distribution.symbols.length > 9 ||
    distribution.feeRatesBps.length !== distribution.symbols.length - 1 ||
    distribution.symbols[0] !== request.symbolIn ||
    distribution.symbols.at(-1) !== request.symbolOut ||
    !sameDecimal(distribution.amountIn, request.amountIn) ||
    !sameDecimal(distribution.amountOut, quote.amountOut)
  ) {
    throw gatewayError("Awaken quote route is not a supported single path", "AWAKEN_ROUTE_UNSUPPORTED", 422);
  }
}

function assertBoundPair(
  pair: AwakenPair,
  chainId: ChainId,
  symbolIn: string,
  symbolOut: string,
  feeRateBps: number
): void {
  if (
    pair.chainId !== chainId ||
    pair.token0.symbol !== symbolIn ||
    pair.token1.symbol !== symbolOut ||
    !sameDecimal(pair.feeRate, basisPointsToRate(feeRateBps))
  ) {
    throw gatewayError("Awaken pair does not match the quoted route", "AWAKEN_PAIR_INVALID", 502);
  }
  try {
    resolveAelfAddressForChain(pair.address, chainId);
  } catch {
    throw gatewayError("Awaken pair address is invalid", "AWAKEN_PAIR_INVALID", 502);
  }
}

function basisPointsToPercent(value: number): string {
  if (!Number.isSafeInteger(value) || value < 1 || value > 10_000) {
    throw gatewayError("Awaken route fee is invalid", "AWAKEN_QUOTE_INVALID", 502);
  }
  const whole = Math.floor(value / 100);
  const fraction = (value % 100).toString().padStart(2, "0").replace(/0+$/u, "");
  return fraction.length === 0 ? whole.toString() : `${whole}.${fraction}`;
}

function basisPointsToRate(value: number): string {
  if (!Number.isSafeInteger(value) || value < 1 || value > 10_000) {
    throw gatewayError("Awaken route fee is invalid", "AWAKEN_QUOTE_INVALID", 502);
  }
  return formatDecimal(BigInt(value), 4);
}

function buildContractSnapshot(context: ResolvedWriteContext, route: AwakenSwapRouteHop[]): Record<string, string> {
  const contracts: Record<string, string> = {
    token: context.tokenContract,
    swapHook: context.swapHook
  };
  route.forEach((hop, index) => {
    contracts[`pair${index}`] = hop.pairAddress;
  });
  return contracts;
}

function buildQuoteSnapshot(quote: PreparedQuoteContext): PublicJsonObject {
  return {
    amountIn: quote.quote.amountIn,
    amountOut: quote.quote.amountOut,
    splits: quote.quote.splits,
    distributions: quote.quote.distributions.map((distribution) => ({
      percent: distribution.percent,
      amountIn: distribution.amountIn,
      amountOut: distribution.amountOut,
      symbols: distribution.symbols,
      feeRatesBps: distribution.feeRatesBps
    })),
    route: quote.route,
    inputDecimals: quote.inputDecimals,
    outputDecimals: quote.outputDecimals,
    rawAmountIn: quote.rawAmountIn,
    rawQuotedAmountOut: quote.rawQuotedAmountOut,
    minAmountOut: quote.minAmountOut,
    rawMinAmountOut: quote.rawMinAmountOut,
    protobufDeadline: quote.protobufDeadline
  };
}

function assertDomainMetadata(intent: TxIntent) {
  if (
    intent.domainKind === undefined ||
    intent.domainKind === null ||
    intent.workflowStage === undefined ||
    intent.workflowStage === null ||
    intent.domainPayloadJson === undefined ||
    intent.domainPayloadJson === null ||
    intent.providerSnapshotJson === undefined ||
    intent.providerSnapshotJson === null ||
    intent.summaryJson === undefined ||
    intent.summaryJson === null
  ) {
    throw gatewayError("Persisted Awaken intent metadata is incomplete", "AWAKEN_INTENT_INVALID", 500, true);
  }
  try {
    return assertPersistedDomainIntentMetadata({
      domainKind: intent.domainKind,
      chainId: intent.chainId,
      workflowId: intent.workflowId ?? null,
      workflowStage: intent.workflowStage,
      domainPayloadJson: intent.domainPayloadJson,
      providerSnapshotJson: intent.providerSnapshotJson,
      summaryJson: intent.summaryJson,
      payloadHash: intent.payloadHash
    });
  } catch {
    throw gatewayError("Persisted Awaken intent failed integrity validation", "AWAKEN_INTENT_INVALID", 500, true);
  }
}

function assertSendStatus(status: TxIntentStatus): void {
  if (status === "DENIED") {
    throw gatewayError("Awaken prepared transaction approval was denied", "APPROVAL_DENIED", 403);
  }
  if (status === "FAILED") {
    throw gatewayError("Awaken prepared transaction has failed", "TRANSACTION_FAILED", 409);
  }
}

function assertExpiryBinding(intent: TxIntent, providerSnapshotJson: string, domainPayloadJson: string): void {
  const snapshot = JSON.parse(providerSnapshotJson) as Record<string, unknown>;
  if (snapshot.expiresAt !== intent.expiresAt) {
    throw gatewayError("Awaken intent expiry does not match its provider snapshot", "AWAKEN_SNAPSHOT_MISMATCH", 409);
  }
  if (intent.operation === "AWAKEN_SWAP") {
    const payload = JSON.parse(domainPayloadJson) as unknown as AwakenSwapPayload;
    if (!("contractInput" in payload)) {
      throw gatewayError("Awaken swap has no approved exact contract input", "AWAKEN_SNAPSHOT_MISMATCH", 409);
    }
    const swapToken = payload.contractInput.swapTokens[0];
    if (
      payload.deadline !== intent.expiresAt ||
      swapToken?.deadline.seconds !== Date.parse(intent.expiresAt) / 1_000 ||
      swapToken.deadline.nanos !== 0
    ) {
      throw gatewayError("Awaken swap deadline does not match its approved expiry", "AWAKEN_SNAPSHOT_MISMATCH", 409);
    }
  }
}

function buildAwakenPayload(
  request: NormalizedPrepareRequest,
  context: ResolvedWriteContext,
  quote: PreparedQuoteContext,
  operation: AwakenSwapOperationKind
): AwakenOperationPayload {
  if (operation === "AWAKEN_SWAP_APPROVE") {
    const contractInput = {
      symbol: request.symbolIn,
      spender: context.swapHook,
      amount: quote.rawAmountIn
    };
    return {
      symbol: request.symbolIn,
      amount: request.amountIn,
      inputDecimals: quote.inputDecimals,
      rawAmount: quote.rawAmountIn,
      spender: context.swapHook,
      tokenContract: context.tokenContract,
      contractMethod: "Approve",
      contractInput
    } satisfies AwakenSwapApprovePayload;
  }

  const distribution = quote.quote.distributions[0];
  if (distribution === undefined) {
    throw gatewayError("Awaken quote has no executable distribution", "AWAKEN_QUOTE_INVALID", 502);
  }
  const contractInput = {
    swapTokens: [{
      amountIn: quote.rawAmountIn,
      amountOutMin: quote.rawMinAmountOut,
      path: distribution.symbols,
      to: context.ownerAddress,
      deadline: quote.protobufDeadline,
      channel: awakenSwapChannel,
      feeRates: distribution.feeRatesBps
    }],
    labsFeeRate: awakenSwapLabsFeeRate
  };
  return {
    symbolIn: request.symbolIn,
    symbolOut: request.symbolOut,
    amountIn: request.amountIn,
    rawAmountIn: quote.rawAmountIn,
    inputDecimals: quote.inputDecimals,
    outputDecimals: quote.outputDecimals,
    quotedAmountOut: quote.quote.amountOut,
    rawQuotedAmountOut: quote.rawQuotedAmountOut,
    slippageBps: request.slippageBps,
    minAmountOut: quote.minAmountOut,
    rawMinAmountOut: quote.rawMinAmountOut,
    deadline: quote.expiresAt,
    recipient: context.ownerAddress,
    route: quote.route,
    tokenContract: context.tokenContract,
    swapContract: context.swapHook,
    contractMethod: "SwapExactTokensForTokens",
    contractInput
  } satisfies AwakenSwapPayload;
}

function protobufTimestamp(isoTimestamp: string): AwakenProtobufTimestamp {
  const milliseconds = Date.parse(isoTimestamp);
  if (Number.isNaN(milliseconds) || milliseconds % 1_000 !== 0) {
    throw gatewayError("Awaken deadline must be aligned to protobuf seconds", "AWAKEN_QUOTE_INVALID", 502);
  }
  return { seconds: milliseconds / 1_000, nanos: 0 };
}

function toAtomicOrGateway(value: string, decimals: number, field: string): string {
  try {
    return toAwakenAtomicAmount(value, decimals, field);
  } catch (error) {
    const message = error instanceof Error ? error.message : `${field} cannot be represented as an atomic amount`;
    throw gatewayError(message, "AWAKEN_AMOUNT_INVALID", 422);
  }
}

function assertExecutionBinding(
  intent: TxIntent,
  domainPayloadJson: string,
  providerSnapshotJson: string,
  summaryJson: string,
  context: ResolvedWriteContext
): void {
  const payload = JSON.parse(domainPayloadJson) as unknown as AwakenOperationPayload;
  const snapshot = JSON.parse(providerSnapshotJson) as Record<string, unknown>;
  const summary = JSON.parse(summaryJson) as Record<string, unknown>;
  const quote = snapshot.quote as Record<string, unknown> | undefined;
  const contracts = snapshot.contracts as Record<string, unknown> | undefined;
  if (!("contractInput" in payload) || quote === undefined || contracts === undefined) {
    throw gatewayError("Awaken provider snapshot has no exact execution context", "AWAKEN_SNAPSHOT_MISMATCH", 409);
  }
  const commonMatches =
    summary.deadline === intent.expiresAt &&
    summary.tokenContract === context.tokenContract &&
    summary.swapContract === context.swapHook &&
    summary.contractMethod === payload.contractMethod &&
    sameJson(summary.contractInput, payload.contractInput) &&
    quote.amountIn === summary.amountIn &&
    quote.amountOut === summary.quotedAmountOut &&
    quote.minAmountOut === summary.minAmountOut &&
    sameJson(quote.route, summary.route) &&
    quote.inputDecimals === summary.inputDecimals &&
    quote.outputDecimals === summary.outputDecimals &&
    quote.rawAmountIn === summary.rawAmountIn &&
    quote.rawQuotedAmountOut === summary.rawQuotedAmountOut &&
    quote.rawMinAmountOut === summary.rawMinAmountOut &&
    sameJson(quote.protobufDeadline, summary.protobufDeadline) &&
    contracts.token === context.tokenContract &&
    contracts.swapHook === context.swapHook;
  if (!commonMatches) {
    throw gatewayError("Awaken exact execution no longer matches its approval", "AWAKEN_SNAPSHOT_MISMATCH", 409);
  }

  if (intent.operation === "AWAKEN_SWAP_APPROVE") {
    const approve = payload as AwakenSwapApprovePayload;
    if (
      approve.tokenContract !== context.tokenContract ||
      approve.spender !== context.swapHook ||
      approve.amount !== summary.amountIn ||
      approve.inputDecimals !== summary.inputDecimals ||
      approve.rawAmount !== summary.rawAmountIn
    ) {
      throw gatewayError("Awaken approval input no longer matches policy", "AWAKEN_SNAPSHOT_MISMATCH", 409);
    }
    return;
  }

  const swap = payload as AwakenSwapPayload;
  const swapToken = swap.contractInput.swapTokens[0];
  const distribution = Array.isArray(quote?.distributions)
    ? quote.distributions[0] as Record<string, unknown> | undefined
    : undefined;
  const routeMatchesContracts = swap.route.every((hop, index) => contracts?.[`pair${index}`] === hop.pairAddress);
  if (
    swap.tokenContract !== context.tokenContract ||
    swap.swapContract !== context.swapHook ||
    swap.recipient !== context.ownerAddress ||
    swapToken?.to !== context.ownerAddress ||
    swap.amountIn !== summary.amountIn ||
    swap.quotedAmountOut !== summary.quotedAmountOut ||
    swap.minAmountOut !== summary.minAmountOut ||
    swap.inputDecimals !== summary.inputDecimals ||
    swap.outputDecimals !== summary.outputDecimals ||
    swap.rawAmountIn !== summary.rawAmountIn ||
    swap.rawQuotedAmountOut !== summary.rawQuotedAmountOut ||
    swap.rawMinAmountOut !== summary.rawMinAmountOut ||
    summary.recipient !== context.ownerAddress ||
    summary.channel !== awakenSwapChannel ||
    summary.labsFeeRate !== awakenSwapLabsFeeRate ||
    !sameJson(summary.path, swapToken.path) ||
    !sameJson(summary.feeRates, swapToken.feeRates) ||
    !sameJson(summary.protobufDeadline, swapToken.deadline) ||
    !sameJson(quote.route, swap.route) ||
    !sameJson(distribution?.symbols, swapToken.path) ||
    !sameJson(distribution?.feeRatesBps, swapToken.feeRates) ||
    !routeMatchesContracts
  ) {
    throw gatewayError("Awaken swap input no longer matches its quote or approval", "AWAKEN_SNAPSHOT_MISMATCH", 409);
  }
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function toTerminalResult(intent: TxIntent): DispatchPublicResult | undefined {
  if (intent.status !== "SENT" && intent.status !== "TX_PENDING" && intent.status !== "CONFIRMED") {
    return undefined;
  }
  if (intent.txId === null || intent.txId === undefined) {
    throw gatewayError("Persisted Awaken terminal intent has no transaction ID", "AWAKEN_INTENT_INVALID", 500, true);
  }
  return {
    prepareId: intent.id,
    txId: intent.txId,
    status: intent.status,
    chainId: intent.chainId
  };
}

function sameDecimal(value: unknown, expected: string): boolean {
  if (typeof value !== "string") {
    return false;
  }
  try {
    return compareDecimalStrings(value, expected) === 0;
  } catch {
    return false;
  }
}

function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw gatewayError("NyxID user identity is required", "UNAUTHORIZED", 401);
  }
  return identity.userId;
}

function idempotencyMismatch(): GatewayHttpError {
  return gatewayError("Idempotency key is bound to a different payload", "IDEMPOTENCY_PAYLOAD_MISMATCH", 409);
}

function gatewayError(message: string, code: string, statusCode: number, retriable = false): GatewayHttpError {
  return new GatewayHttpError(message, { code, statusCode, retriable });
}
