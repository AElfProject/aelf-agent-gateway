import { randomUUID } from "node:crypto";
import type {
  EforestTokenSeedQuote,
  EforestTokenSeedStatus
} from "../adapters/eforest-adapter.js";
import type { EforestProviderConfig } from "../config/domain-providers.js";
import type { ApprovalEventRepository } from "../db/repositories/approval-event-repository.js";
import type { TxDispatchRepository } from "../db/repositories/tx-dispatch-repository.js";
import type {
  TxIntent,
  TxIntentRepository
} from "../db/repositories/tx-intent-repository.js";
import type {
  WalletProfile,
  WalletProfileRepository
} from "../db/repositories/wallet-profile-repository.js";
import type { TokenOperationKind } from "../domain/token-operation.js";
import {
  assertPersistedDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../domain/domain-intent.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import type {
  PrepareTokenCreateInput,
  PrepareTokenIssueInput,
  PrepareTokenSeedPurchaseInput,
  SendTokenIntentInput,
  TokenIntentPublic,
  TokenSeedQuotePublic,
  TokenSeedQuoteQuery
} from "../schemas/token-lifecycle.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { requireOwner } from "./awaken-read-service.js";
import type { DispatchPublicResult } from "./dispatch-service.js";
import { mapAtomicPersistenceError } from "./dispatch-service.js";
import type { DomainIntentService } from "./domain-intent-service.js";
import { buildSafeApprovalHistoryUrl } from "./domain-intent-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { normalizePrepareIdempotencyKey } from "./prepare-idempotency.js";

const eforestTokenPackageVersion = "0.4.3";
const riskLevel = "HIGH" as const;
const tokenSymbolPattern = /^[A-Z]{1,10}$/u;
const signedInt64Max = 9_223_372_036_854_775_807n;

export interface TokenBudgetAuthorization {
  authorizationId: string;
  ownerNyxUserId: string;
  walletId: string;
  status: "PENDING" | "APPROVED" | "DENIED" | "EXPIRED";
  quoteId: string;
  contractSetHash: string;
  paymentAmount: string;
  approvedCap: string;
  projectedExposure: string;
  expectedFee: string;
  reserve: string;
  expectedPrerequisiteCount: number;
  expiresAt: string;
}

export interface TokenBudgetAuthorizer {
  getAuthorization(input: {
    ownerNyxUserId: string;
    walletId: string;
    authorizationId: string;
  }): Promise<TokenBudgetAuthorization | undefined>;
}

export interface TokenLifecycleQuoteReader {
  getTokenSeedQuote(input: { symbol: string }): Promise<EforestTokenSeedQuote>;
}

export interface TokenAllowanceInput {
  chainId: "AELF" | "tDVV";
  owner: string;
  spender: string;
  paymentSymbol: string;
  tokenContract: string;
}

export interface TokenBalanceInput {
  chainId: "AELF" | "tDVV";
  owner: string;
  symbol: string;
  tokenContract: string;
}

export interface TokenInfoInput {
  chainId: "AELF" | "tDVV";
  symbol: string;
  tokenContract: string;
}

export interface ConfirmedSeedResolution {
  chainId: "AELF";
  purchasePrepareId: string;
  purchaseTxId: string;
  seedSymbol: string;
  tokenSymbol: string;
}

export interface ConfirmedCreateResolution {
  chainId: "tDVV";
  createPrepareId: string;
  createTxId: string;
  symbol: string;
  proxyIssuer: string;
  proxyAccountHash: string;
  totalSupply: string;
  issuedSupply: string;
}

export interface TokenLifecycleChainReader {
  getAllowance(input: TokenAllowanceInput): Promise<TokenAllowanceInput & { amount: string }>;
  getBalance(input: TokenBalanceInput): Promise<TokenBalanceInput & { amount: string }>;
  getTokenInfo(input: TokenInfoInput): Promise<TokenInfoInput & { decimals: number }>;
  resolveConfirmedSeed?(input: {
    owner: string;
    walletId: string;
    workflowId: string;
    purchasePrepareId: string;
    purchaseTxId: string;
    tokenSymbol: string;
    purchaseContract: string;
    seedTokenContract: string;
    tokenAdapterContract: string;
  }): Promise<ConfirmedSeedResolution>;
  resolveConfirmedCreate?(input: {
    ownerAelf: string;
    ownerTdvv: string;
    walletId: string;
    workflowId: string;
    createPrepareId: string;
    createTxId: string;
    symbol: string;
    createContract: string;
    tokenContract: string;
    proxyContract: string;
    createInput: Readonly<Record<string, unknown>>;
  }): Promise<ConfirmedCreateResolution>;
}

export interface TokenLifecycleSender {
  dispatch(
    ownerNyxUserId: string,
    prepareId: string,
    operation: TokenOperationKind
  ): Promise<DispatchPublicResult>;
}

export interface TokenLifecycleServiceDependencies {
  config: EforestProviderConfig;
  walletRepository: WalletProfileRepository;
  txIntentRepository: TxIntentRepository;
  txDispatchRepository: TxDispatchRepository;
  approvalEventRepository: ApprovalEventRepository;
  domainIntentService: DomainIntentService;
  quoteReader: TokenLifecycleQuoteReader;
  chainReader: TokenLifecycleChainReader;
  budgetAuthorizer: TokenBudgetAuthorizer;
  isGlobalWriteEnabled(): boolean;
  sender: TokenLifecycleSender;
  maxIssueAmount: string;
}

export interface TokenLifecycleServiceOptions {
  now?: () => Date;
  workflowIdFactory?: () => string;
  approvalBaseUrl?: string;
}

interface TokenWriteContext {
  wallet: WalletProfile;
  ownerAelf: string;
  ownerTdvv: string;
  multiTokenAelf: string;
  symbolRegister: string;
  tokenAdapter: string;
  proxyAelf: string;
  multiTokenTdvv: string;
  proxyTdvv: string;
}

interface ConfirmedTokenPrerequisite {
  intent: TxIntent;
  payload: Record<string, unknown>;
  summary: Record<string, unknown>;
  txId: string;
  workflowId: string;
}

export class TokenLifecycleService {
  constructor(
    private readonly dependencies: TokenLifecycleServiceDependencies,
    private readonly options: TokenLifecycleServiceOptions = {}
  ) {}

  async getSeedQuote(
    identity: NyxIdentityContext,
    input: TokenSeedQuoteQuery
  ): Promise<TokenSeedQuotePublic> {
    requireOwner(identity);
    const symbol = normalizeTokenSymbol(input.symbol);
    this.requireTokenConfig(false);
    return sanitizeQuote(await this.dependencies.quoteReader.getTokenSeedQuote({ symbol }), symbol);
  }

  async prepareSeedPurchase(
    identity: NyxIdentityContext,
    input: PrepareTokenSeedPurchaseInput
  ): Promise<TokenIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = normalizePurchaseRequest(input);
    const replay = await this.dependencies.txIntentRepository.findByIdempotencyKey(
      ownerNyxUserId,
      request.idempotencyKey
    );
    if (replay !== undefined) {
      this.assertPurchaseReplay(replay, request);
      return this.toPublic(replay);
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId);
    const quote = sanitizeQuote(
      await this.dependencies.quoteReader.getTokenSeedQuote({ symbol: request.symbol }),
      request.symbol
    );
    this.assertPurchaseQuote(quote, request);
    const authorization = await this.requireBudgetAuthorization(
      ownerNyxUserId,
      request,
      quote
    );
    const [tokenInfo, balance, allowance] = await Promise.all([
      this.dependencies.chainReader.getTokenInfo({
        chainId: "AELF",
        symbol: "ELF",
        tokenContract: context.multiTokenAelf
      }),
      this.dependencies.chainReader.getBalance({
        chainId: "AELF",
        owner: context.ownerAelf,
        symbol: "ELF",
        tokenContract: context.multiTokenAelf
      }),
      this.dependencies.chainReader.getAllowance({
        chainId: "AELF",
        owner: context.ownerAelf,
        spender: context.symbolRegister,
        paymentSymbol: "ELF",
        tokenContract: context.multiTokenAelf
      })
    ]);
    assertTokenInfoResponse(tokenInfo, "AELF", "ELF", context.multiTokenAelf);
    assertBalanceResponse(
      balance,
      "AELF",
      context.ownerAelf,
      "ELF",
      context.multiTokenAelf
    );
    assertAllowanceResponse(
      allowance,
      "AELF",
      context.ownerAelf,
      context.symbolRegister,
      "ELF",
      context.multiTokenAelf
    );
    const paymentRaw = decimalToAtomic(
      requireQuotePrice(quote),
      tokenInfo.decimals,
      "Token quote payment"
    );
    const balanceRaw = normalizeUnsignedInteger(balance.amount, "Token payment balance");
    const allowanceRaw = normalizeUnsignedInteger(allowance.amount, "Token payment allowance");
    if (BigInt(balanceRaw) < BigInt(paymentRaw)) {
      throw tokenError(
        "AELF payment balance is insufficient for the reviewed SEED quote",
        "TOKEN_FUNDING_REQUIRED",
        409
      );
    }
    let allowanceSufficient = BigInt(allowanceRaw) >= BigInt(paymentRaw);
    let confirmedPaymentApproval: ConfirmedTokenPrerequisite | undefined;
    if (request.prerequisitePrepareId !== undefined) {
      confirmedPaymentApproval = await this.requireConfirmedPrerequisite({
        ownerNyxUserId,
        prepareId: request.prerequisitePrepareId,
        walletId: request.walletId,
        operation: "TOKEN_SEED_PAYMENT_APPROVE",
        workflowStage: "PREREQUISITE"
      });
      assertPaymentApprovalBinding(
        confirmedPaymentApproval.payload,
        request,
        quote,
        context,
        paymentRaw
      );
      if (!allowanceSufficient) {
        throw prerequisiteError("ALLOWANCE_NOT_OBSERVED");
      }
      allowanceSufficient = true;
    }

    const workflowId = confirmedPaymentApproval?.workflowId ?? this.createWorkflowId();
    const operation: TokenOperationKind = allowanceSufficient
      ? "TOKEN_SEED_PURCHASE"
      : "TOKEN_SEED_PAYMENT_APPROVE";
    const stage = allowanceSufficient ? "TARGET" : "PREREQUISITE";
    const payload = allowanceSufficient
      ? {
          contract: context.symbolRegister,
          method: "Buy",
          contractInput: { symbol: request.symbol, issueTo: request.issueTo },
          symbol: request.symbol,
          priceSymbol: "ELF",
          paymentAmount: requireQuotePrice(quote),
          paymentDecimals: tokenInfo.decimals,
          maxPayment: request.maximumPayment,
          issueTo: request.issueTo,
          quoteId: quote.quoteId,
          quotedAt: quote.quotedAt,
          quoteExpiresAt: quote.expiresAt,
          contractSetHash: quote.contractSetHash,
          paymentApprovalPrepareId: confirmedPaymentApproval?.intent.id ?? null
        }
      : {
          contract: context.multiTokenAelf,
          method: "Approve",
          contractInput: {
            symbol: "ELF",
            spender: context.symbolRegister,
            amount: paymentRaw
          },
          symbol: "ELF",
          spender: context.symbolRegister,
          amount: requireQuotePrice(quote),
          decimals: tokenInfo.decimals,
          rawAmount: paymentRaw,
          maxPayment: request.maximumPayment,
          quoteId: quote.quoteId,
          quoteExpiresAt: quote.expiresAt,
          contractSetHash: quote.contractSetHash
        };
    const summary = {
      action: operation,
      walletId: request.walletId,
      workflowId,
      symbol: request.symbol,
      issueTo: request.issueTo,
      priceSymbol: "ELF",
      paymentAmount: requireQuotePrice(quote),
      paymentDecimals: tokenInfo.decimals,
      paymentRaw,
      allowanceBeforeRaw: allowanceRaw,
      allowanceMode: "exact",
      quoteId: quote.quoteId,
      quotedAt: quote.quotedAt,
      quoteExpiresAt: quote.expiresAt,
      contractSetHash: quote.contractSetHash,
      maximumPayment: request.maximumPayment,
      budgetReference: authorization.authorizationId,
      approvedTokenCap: authorization.approvedCap,
      projectedExposure: authorization.projectedExposure,
      expectedFee: authorization.expectedFee,
      reserve: authorization.reserve,
      expectedPrerequisiteCount: authorization.expectedPrerequisiteCount,
      budgetExpiresAt: authorization.expiresAt,
      prerequisitePrepareId: confirmedPaymentApproval?.intent.id ?? null,
      deadline: quote.expiresAt
    } satisfies PublicJsonObject;
    const quoteSnapshot = {
      symbol: quote.symbol,
      tokenType: quote.tokenType,
      status: quote.status,
      priceSymbol: requireQuotePriceSymbol(quote),
      priceAmount: requireQuotePrice(quote),
      maxPayment: request.maximumPayment,
      quoteId: quote.quoteId,
      contractSetHash: quote.contractSetHash,
      quotedAt: quote.quotedAt,
      expiresAt: quote.expiresAt
    } satisfies PublicJsonObject;
    const snapshot = createProviderSnapshot({
      provider: "eforest",
      packageVersion: eforestTokenPackageVersion,
      chainId: "AELF",
      contracts: {
        multiToken: context.multiTokenAelf,
        symbolRegister: context.symbolRegister,
        tokenAdapter: context.tokenAdapter
      },
      observedAt: quote.quotedAt,
      expiresAt: quote.expiresAt,
      quote: quoteSnapshot
    });
    const approvalEvidence = allowanceSufficient
      ? {
          symbol: request.symbol,
          priceSymbol: "ELF",
          paymentAmount: requireQuotePrice(quote),
          maxPayment: request.maximumPayment,
          issueTo: request.issueTo,
          quoteId: quote.quoteId,
          quoteExpiresAt: quote.expiresAt,
          contractSetHash: quote.contractSetHash,
          paymentApprovalPrepareId: confirmedPaymentApproval?.intent.id ?? "NONE"
        }
      : {
          symbol: "ELF",
          amount: requireQuotePrice(quote),
          maxPayment: request.maximumPayment,
          spender: context.symbolRegister,
          tokenContract: context.multiTokenAelf,
          quoteId: quote.quoteId,
          quoteExpiresAt: quote.expiresAt,
          contractSetHash: quote.contractSetHash
        };

    try {
      const prepared = await this.dependencies.domainIntentService.prepare({
        ownerNyxUserId,
        walletId: request.walletId,
        chainId: "AELF",
        fromAddress: context.ownerAelf,
        toAddress: allowanceSufficient ? context.symbolRegister : context.multiTokenAelf,
        kind: operation,
        idempotencyKey: request.idempotencyKey,
        workflowId,
        workflowStage: stage,
        payload,
        summary,
        approvalEvidence,
        providerSnapshot: snapshot,
        riskLevel,
        expiresAt: quote.expiresAt,
        createdAt: this.now()
      });
      return this.toPublic(prepared.intent);
    } catch (error) {
      const concurrent = await this.dependencies.txIntentRepository.findByIdempotencyKey(
        ownerNyxUserId,
        request.idempotencyKey
      );
      if (concurrent !== undefined) {
        this.assertPurchaseReplay(concurrent, request);
        return this.toPublic(concurrent);
      }
      throw mapAtomicPersistenceError(error);
    }
  }

  async prepareTokenCreate(
    identity: NyxIdentityContext,
    input: PrepareTokenCreateInput
  ): Promise<TokenIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = normalizeCreateRequest(input);
    const replay = await this.dependencies.txIntentRepository.findByIdempotencyKey(
      ownerNyxUserId,
      request.idempotencyKey
    );
    if (replay !== undefined) {
      this.assertCreateReplay(replay, request);
      return this.toPublic(replay);
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId);
    const purchase = await this.requireConfirmedPrerequisite({
      ownerNyxUserId,
      prepareId: request.purchasePrepareId,
      walletId: request.walletId,
      operation: "TOKEN_SEED_PURCHASE",
      workflowStage: "TARGET"
    });
    if (purchase.payload.symbol !== request.symbol) {
      throw prerequisiteError("SYMBOL");
    }
    const chainReader = this.dependencies.chainReader;
    if (chainReader.resolveConfirmedSeed === undefined) {
      throw blockedExternalPrerequisite();
    }
    let confirmedSeed: ConfirmedSeedResolution;
    try {
      confirmedSeed = await chainReader.resolveConfirmedSeed({
        owner: context.ownerAelf,
        walletId: request.walletId,
        workflowId: purchase.workflowId,
        purchasePrepareId: purchase.intent.id,
        purchaseTxId: purchase.txId,
        tokenSymbol: request.symbol,
        purchaseContract: context.symbolRegister,
        seedTokenContract: context.multiTokenAelf,
        tokenAdapterContract: context.tokenAdapter
      });
    } catch {
      throw blockedExternalPrerequisite();
    }
    assertConfirmedSeedResolution(confirmedSeed, {
      purchasePrepareId: purchase.intent.id,
      purchaseTxId: purchase.txId,
      tokenSymbol: request.symbol
    });
    const confirmedSeedEvidence = {
      chainId: confirmedSeed.chainId,
      purchasePrepareId: confirmedSeed.purchasePrepareId,
      purchaseTxId: confirmedSeed.purchaseTxId,
      seedSymbol: confirmedSeed.seedSymbol,
      tokenSymbol: confirmedSeed.tokenSymbol
    } satisfies PublicJsonObject;
    const [balance, allowance] = await Promise.all([
      this.dependencies.chainReader.getBalance({
        chainId: "AELF",
        owner: context.ownerAelf,
        symbol: confirmedSeed.seedSymbol,
        tokenContract: context.multiTokenAelf
      }),
      this.dependencies.chainReader.getAllowance({
        chainId: "AELF",
        owner: context.ownerAelf,
        spender: context.tokenAdapter,
        paymentSymbol: confirmedSeed.seedSymbol,
        tokenContract: context.multiTokenAelf
      })
    ]);
    assertBalanceResponse(
      balance,
      "AELF",
      context.ownerAelf,
      confirmedSeed.seedSymbol,
      context.multiTokenAelf
    );
    assertAllowanceResponse(
      allowance,
      "AELF",
      context.ownerAelf,
      context.tokenAdapter,
      confirmedSeed.seedSymbol,
      context.multiTokenAelf
    );
    if (BigInt(normalizeUnsignedInteger(balance.amount, "SEED balance")) < 1n) {
      throw tokenError(
        "Confirmed SEED is not funded in the owned wallet",
        "TOKEN_FUNDING_REQUIRED",
        409
      );
    }
    let allowanceSufficient = BigInt(
      normalizeUnsignedInteger(allowance.amount, "SEED allowance")
    ) >= 1n;
    if (request.prerequisitePrepareId !== undefined) {
      const seedApproval = await this.requireConfirmedPrerequisite({
        ownerNyxUserId,
        prepareId: request.prerequisitePrepareId,
        walletId: request.walletId,
        operation: "TOKEN_SEED_APPROVE",
        workflowStage: "PREREQUISITE",
        workflowId: purchase.workflowId
      });
      assertSeedApprovalBinding(seedApproval.payload, confirmedSeed, context);
      if (!allowanceSufficient) {
        throw prerequisiteError("ALLOWANCE_NOT_OBSERVED");
      }
      allowanceSufficient = true;
    }

    const operation: TokenOperationKind = allowanceSufficient
      ? "TOKEN_CREATE"
      : "TOKEN_SEED_APPROVE";
    const stage = allowanceSufficient ? "TARGET" : "PREREQUISITE";
    const contractSetHash = requiredDigest(
      purchase.payload.contractSetHash,
      "purchase contract set"
    );
    const payload = allowanceSufficient
      ? {
          contract: context.tokenAdapter,
          method: "CreateToken",
          contractInput: {
            symbol: request.symbol,
            tokenName: request.tokenName,
            seedSymbol: confirmedSeed.seedSymbol,
            totalSupply: request.totalSupply,
            decimals: request.decimals,
            owner: context.ownerAelf,
            issuer: request.issuer,
            isBurnable: request.isBurnable,
            issueChainId: 1_866_392,
            externalInfo: { value: request.externalInformation }
          },
          confirmedSeed: confirmedSeedEvidence,
          issueChain: "tDVV",
          contractSetHash
        }
      : {
          contract: context.multiTokenAelf,
          method: "Approve",
          contractInput: {
            symbol: confirmedSeed.seedSymbol,
            spender: context.tokenAdapter,
            amount: "1"
          },
          confirmedSeed: confirmedSeedEvidence,
          spender: context.tokenAdapter,
          maxSeedAmount: "1",
          contractSetHash
        };
    const deadline = purchase.intent.expiresAt;
    const summary = {
      action: operation,
      walletId: request.walletId,
      workflowId: purchase.workflowId,
      symbol: request.symbol,
      tokenName: request.tokenName,
      seedSymbol: confirmedSeed.seedSymbol,
      totalSupply: request.totalSupply,
      decimals: request.decimals,
      isBurnable: request.isBurnable,
      externalInformation: request.externalInformation,
      owner: context.ownerAelf,
      issuer: request.issuer,
      issueChain: "tDVV",
      purchasePrepareId: purchase.intent.id,
      purchaseTxId: purchase.txId,
      contractSetHash,
      spender: context.tokenAdapter,
      allowanceBeforeRaw: allowance.amount,
      prerequisitePrepareId: request.prerequisitePrepareId ?? null,
      deadline
    } satisfies PublicJsonObject;
    const approvalEvidence = allowanceSufficient
      ? {
          symbol: request.symbol,
          tokenName: request.tokenName,
          seedSymbol: confirmedSeed.seedSymbol,
          totalSupply: request.totalSupply,
          decimals: request.decimals,
          owner: context.ownerAelf,
          issuer: request.issuer,
          issueChain: "tDVV",
          purchasePrepareId: purchase.intent.id,
          contractSetHash
        }
      : {
          seedSymbol: confirmedSeed.seedSymbol,
          amount: "1",
          maxSeedAmount: "1",
          spender: context.tokenAdapter,
          tokenContract: context.multiTokenAelf,
          purchasePrepareId: purchase.intent.id,
          contractSetHash
        };
    const snapshot = createProviderSnapshot({
      provider: "eforest",
      packageVersion: eforestTokenPackageVersion,
      chainId: "AELF",
      contracts: {
        multiToken: context.multiTokenAelf,
        symbolRegister: context.symbolRegister,
        tokenAdapter: context.tokenAdapter
      },
      observedAt: this.now().toISOString(),
      expiresAt: deadline,
      simulation: { contractSetHash, succeeded: true }
    });
    return await this.persistPreparedIntent({
      ownerNyxUserId,
      walletId: request.walletId,
      chainId: "AELF",
      fromAddress: context.ownerAelf,
      toAddress: allowanceSufficient ? context.tokenAdapter : context.multiTokenAelf,
      operation,
      idempotencyKey: request.idempotencyKey,
      workflowId: purchase.workflowId,
      workflowStage: stage,
      payload,
      summary,
      approvalEvidence,
      providerSnapshot: snapshot,
      expiresAt: deadline,
      replay: (intent) => this.assertCreateReplay(intent, request)
    });
  }

  async prepareTokenIssue(
    identity: NyxIdentityContext,
    input: PrepareTokenIssueInput
  ): Promise<TokenIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = normalizeIssueRequest(input);
    const replay = await this.dependencies.txIntentRepository.findByIdempotencyKey(
      ownerNyxUserId,
      request.idempotencyKey
    );
    if (replay !== undefined) {
      this.assertIssueReplay(replay, request);
      return this.toPublic(replay);
    }
    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId);
    const create = await this.requireConfirmedPrerequisite({
      ownerNyxUserId,
      prepareId: request.createPrepareId,
      walletId: request.walletId,
      operation: "TOKEN_CREATE",
      workflowStage: "TARGET"
    });
    const createInput = requiredRecord(create.payload.contractInput, "create input");
    if (createInput.symbol !== request.symbol) {
      throw prerequisiteError("SYMBOL");
    }
    const chainReader = this.dependencies.chainReader;
    if (chainReader.resolveConfirmedCreate === undefined) {
      throw blockedExternalPrerequisite();
    }
    let confirmedCreate: ConfirmedCreateResolution;
    try {
      confirmedCreate = await chainReader.resolveConfirmedCreate({
        ownerAelf: context.ownerAelf,
        ownerTdvv: context.ownerTdvv,
        walletId: request.walletId,
        workflowId: create.workflowId,
        createPrepareId: create.intent.id,
        createTxId: create.txId,
        symbol: request.symbol,
        createContract: context.tokenAdapter,
        tokenContract: context.multiTokenTdvv,
        proxyContract: context.proxyTdvv,
        createInput
      });
    } catch {
      throw blockedExternalPrerequisite();
    }
    assertConfirmedCreateResolution(confirmedCreate, {
      createPrepareId: create.intent.id,
      createTxId: create.txId,
      symbol: request.symbol
    });
    const maxIssueAmount = normalizePositiveInteger(
      this.dependencies.maxIssueAmount,
      "configured maxIssueAmount"
    );
    const remainingSupply = BigInt(confirmedCreate.totalSupply) - BigInt(confirmedCreate.issuedSupply);
    if (
      BigInt(request.amount) > BigInt(maxIssueAmount) ||
      BigInt(request.amount) > remainingSupply
    ) {
      throw tokenError(
        "Token issue amount exceeds confirmed remaining supply or configured cap",
        "TOKEN_ISSUE_CAP_EXCEEDED",
        409
      );
    }
    const contractSetHash = requiredDigest(
      create.payload.contractSetHash,
      "create contract set"
    );
    const payload = {
      contract: context.proxyTdvv,
      method: "ForwardCall",
      contractInput: {
        proxyAccountHash: confirmedCreate.proxyAccountHash,
        contractAddress: context.multiTokenTdvv,
        methodName: "Issue",
        issueInput: {
          symbol: request.symbol,
          amount: request.amount,
          memo: request.memo,
          to: request.recipient
        }
      },
      confirmedCreate: {
        chainId: confirmedCreate.chainId,
        createPrepareId: confirmedCreate.createPrepareId,
        createTxId: confirmedCreate.createTxId,
        symbol: confirmedCreate.symbol,
        proxyIssuer: confirmedCreate.proxyIssuer,
        proxyAccountHash: confirmedCreate.proxyAccountHash,
        totalSupply: confirmedCreate.totalSupply
      },
      maxIssueAmount,
      contractSetHash
    } satisfies PublicJsonObject;
    const deadline = create.intent.expiresAt;
    const summary = {
      action: "TOKEN_ISSUE",
      walletId: request.walletId,
      workflowId: create.workflowId,
      symbol: request.symbol,
      amount: request.amount,
      maxIssueAmount,
      remainingSupply: remainingSupply.toString(),
      recipient: request.recipient,
      proxyIssuer: confirmedCreate.proxyIssuer,
      issueChain: "tDVV",
      createPrepareId: create.intent.id,
      createTxId: create.txId,
      contractSetHash,
      memo: request.memo ?? null,
      deadline
    } satisfies PublicJsonObject;
    const approvalEvidence = {
      symbol: request.symbol,
      amount: request.amount,
      maxIssueAmount,
      recipient: request.recipient,
      proxyIssuer: confirmedCreate.proxyIssuer,
      issueChain: "tDVV",
      createPrepareId: create.intent.id,
      contractSetHash
    };
    const snapshot = createProviderSnapshot({
      provider: "eforest",
      packageVersion: eforestTokenPackageVersion,
      chainId: "tDVV",
      contracts: {
        multiToken: context.multiTokenTdvv,
        proxyAccount: context.proxyTdvv
      },
      observedAt: this.now().toISOString(),
      expiresAt: deadline,
      simulation: { contractSetHash, succeeded: true }
    });
    return await this.persistPreparedIntent({
      ownerNyxUserId,
      walletId: request.walletId,
      chainId: "tDVV",
      fromAddress: context.ownerTdvv,
      toAddress: context.proxyTdvv,
      operation: "TOKEN_ISSUE",
      idempotencyKey: request.idempotencyKey,
      workflowId: create.workflowId,
      workflowStage: "TARGET",
      payload,
      summary,
      approvalEvidence,
      providerSnapshot: snapshot,
      expiresAt: deadline,
      replay: (intent) => this.assertIssueReplay(intent, request)
    });
  }

  async sendSeedPurchase(
    identity: NyxIdentityContext,
    input: SendTokenIntentInput
  ): Promise<DispatchPublicResult> {
    return await this.sendTokenIntent(identity, input, [
      "TOKEN_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE"
    ]);
  }

  async sendTokenCreate(
    identity: NyxIdentityContext,
    input: SendTokenIntentInput
  ): Promise<DispatchPublicResult> {
    return await this.sendTokenIntent(identity, input, ["TOKEN_SEED_APPROVE", "TOKEN_CREATE"]);
  }

  async sendTokenIssue(
    identity: NyxIdentityContext,
    input: SendTokenIntentInput
  ): Promise<DispatchPublicResult> {
    return await this.sendTokenIntent(identity, input, ["TOKEN_ISSUE"]);
  }

  private async sendTokenIntent(
    identity: NyxIdentityContext,
    input: SendTokenIntentInput,
    allowedOperations: readonly TokenOperationKind[]
  ): Promise<DispatchPublicResult> {
    const ownerNyxUserId = requireOwner(identity);
    const prepareId = normalizeIdentifier(input.prepareId, "prepareId");
    const intent = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      prepareId
    );
    if (intent === undefined) {
      throw tokenError("Token intent was not found", "TOKEN_INTENT_NOT_FOUND", 404);
    }
    if (!isTokenOperation(intent.operation) || !allowedOperations.includes(intent.operation)) {
      throw tokenError(
        "Token intent does not belong to this send operation",
        "TOKEN_OPERATION_MISMATCH",
        409
      );
    }
    this.assertSendableIntentMetadata(intent);
    if (intent.status === "PENDING_APPROVAL") {
      throw tokenError(
        "Token intent requires persisted human approval",
        "TOKEN_APPROVAL_REQUIRED",
        409
      );
    }
    if (intent.status === "DENIED") {
      throw tokenError("Token intent approval was denied", "TOKEN_APPROVAL_DENIED", 409);
    }
    if (intent.status === "EXPIRED") {
      throw tokenError("Token intent has expired", "TOKEN_INTENT_EXPIRED", 409);
    }
    if (intent.status === "FAILED") {
      throw tokenError("Token send has failed", "TOKEN_SEND_FAILED", 409);
    }
    if (
      intent.status !== "APPROVED" &&
      intent.status !== "SENT" &&
      intent.status !== "TX_PENDING" &&
      intent.status !== "CONFIRMED"
    ) {
      throw tokenError("Token intent is not sendable", "TOKEN_INTENT_STATE_INVALID", 409);
    }
    if (intent.status === "APPROVED" && Date.parse(intent.expiresAt) <= this.now().getTime()) {
      throw tokenError("Token intent has expired", "TOKEN_INTENT_EXPIRED", 409);
    }
    const approval = await this.dependencies.approvalEventRepository.getByTxIntentId(intent.id);
    if (
      approval === undefined ||
      intent.approvalId === null ||
      intent.approvalId === undefined ||
      approval.id !== intent.approvalId ||
      approval.txIntentId !== intent.id ||
      approval.approverNyxUserId !== ownerNyxUserId ||
      approval.status !== "APPROVED" ||
      approval.channel === "MOBILE" ||
      Date.parse(approval.expiresAt) <= this.now().getTime()
    ) {
      throw tokenError(
        "Token intent does not have an exact same-owner persisted approval",
        "TOKEN_APPROVAL_REQUIRED",
        409
      );
    }
    this.requireSendReadiness();
    const durableDispatch = await this.dependencies.txDispatchRepository.getByOwner(
      ownerNyxUserId,
      prepareId
    );
    if (durableDispatch?.state === "UNKNOWN") {
      throw tokenError(
        "Token send outcome is unknown and cannot be retried automatically",
        "TOKEN_SEND_UNKNOWN",
        409
      );
    }
    if (durableDispatch?.state === "FAILED") {
      throw tokenError("Token send has failed", "TOKEN_SEND_FAILED", 409);
    }
    await this.revalidateIntentPrerequisites(ownerNyxUserId, intent);
    return await this.dependencies.sender.dispatch(
      ownerNyxUserId,
      prepareId,
      intent.operation
    );
  }

  private assertSendableIntentMetadata(intent: TxIntent): void {
    try {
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
        throw new Error("missing metadata");
      }
      assertPersistedDomainIntentMetadata({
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
      throw tokenError(
        "Persisted Token intent metadata failed integrity validation",
        "TOKEN_INTENT_INVALID",
        409
      );
    }
  }

  private async revalidateIntentPrerequisites(
    ownerNyxUserId: string,
    intent: TxIntent
  ): Promise<void> {
    const payload = parseRecord(intent.domainPayloadJson, "Token send payload");
    const summary = parseRecord(intent.summaryJson, "Token send summary");
    const workflowId = intent.workflowId;
    if (workflowId === undefined || workflowId === null || summary.workflowId !== workflowId) {
      throw prerequisiteError("WORKFLOW");
    }
    if (
      intent.operation === "TOKEN_SEED_PAYMENT_APPROVE" ||
      intent.operation === "TOKEN_SEED_PURCHASE"
    ) {
      await this.revalidateBudgetAuthorization(ownerNyxUserId, intent, summary);
      if (intent.operation === "TOKEN_SEED_PURCHASE") {
        const paymentApprovalPrepareId = payload.paymentApprovalPrepareId;
        if (paymentApprovalPrepareId !== null) {
          if (typeof paymentApprovalPrepareId !== "string") {
            throw prerequisiteError("ALLOWANCE_BINDING");
          }
          const approval = await this.requireConfirmedPrerequisite({
            ownerNyxUserId,
            prepareId: paymentApprovalPrepareId,
            walletId: intent.walletId,
            operation: "TOKEN_SEED_PAYMENT_APPROVE",
            workflowStage: "PREREQUISITE",
            workflowId
          });
          assertPersistedPaymentBinding(approval.payload, payload);
        }
      }
      return;
    }
    if (intent.operation === "TOKEN_SEED_APPROVE" || intent.operation === "TOKEN_CREATE") {
      const evidence = requiredRecord(payload.confirmedSeed, "confirmed SEED evidence");
      const purchasePrepareId = requiredReference(
        evidence.purchasePrepareId,
        "purchasePrepareId"
      );
      const purchase = await this.requireConfirmedPrerequisite({
        ownerNyxUserId,
        prepareId: purchasePrepareId,
        walletId: intent.walletId,
        operation: "TOKEN_SEED_PURCHASE",
        workflowStage: "TARGET",
        workflowId
      });
      if (
        evidence.purchaseTxId !== purchase.txId ||
        evidence.tokenSymbol !== purchase.payload.symbol
      ) {
        throw prerequisiteError("CHAIN_EVIDENCE");
      }
      const context = await this.resolveWriteContext(ownerNyxUserId, intent.walletId);
      assertCurrentSeedIntentBinding(intent, payload, purchase, context);
      const prerequisitePrepareId = summary.prerequisitePrepareId;
      if (intent.operation === "TOKEN_CREATE" && prerequisitePrepareId !== null) {
        const approvalId = requiredReference(prerequisitePrepareId, "prerequisitePrepareId");
        const approval = await this.requireConfirmedPrerequisite({
          ownerNyxUserId,
          prepareId: approvalId,
          walletId: intent.walletId,
          operation: "TOKEN_SEED_APPROVE",
          workflowStage: "PREREQUISITE",
          workflowId
        });
        assertSeedApprovalBinding(
          approval.payload,
          evidence as unknown as ConfirmedSeedResolution,
          context
        );
      }
      const freshSeed = await this.resolveFreshConfirmedSeed({
        intent,
        workflowId,
        purchase,
        evidence,
        context
      });
      if (intent.operation === "TOKEN_SEED_APPROVE") {
        assertSeedApprovalBinding(payload, freshSeed, context);
      } else {
        assertCreateTargetBinding(payload, freshSeed, context);
      }
      return;
    }
    const evidence = requiredRecord(payload.confirmedCreate, "confirmed create evidence");
    const createPrepareId = requiredReference(evidence.createPrepareId, "createPrepareId");
    const create = await this.requireConfirmedPrerequisite({
      ownerNyxUserId,
      prepareId: createPrepareId,
      walletId: intent.walletId,
      operation: "TOKEN_CREATE",
      workflowStage: "TARGET",
      workflowId
    });
    if (evidence.createTxId !== create.txId || evidence.symbol !== summary.symbol) {
      throw prerequisiteError("CHAIN_EVIDENCE");
    }
    const context = await this.resolveWriteContext(ownerNyxUserId, intent.walletId);
    assertCurrentIssueIntentBinding(intent, payload, create, context);
    await this.resolveFreshConfirmedCreate({
      intent,
      workflowId,
      create,
      evidence,
      payload,
      context
    });
  }

  private async resolveFreshConfirmedSeed(input: {
    intent: TxIntent;
    workflowId: string;
    purchase: ConfirmedTokenPrerequisite;
    evidence: Record<string, unknown>;
    context: TokenWriteContext;
  }): Promise<ConfirmedSeedResolution> {
    const chainReader = this.dependencies.chainReader;
    if (chainReader.resolveConfirmedSeed === undefined) throw blockedExternalPrerequisite();
    let fresh: ConfirmedSeedResolution;
    try {
      fresh = await chainReader.resolveConfirmedSeed({
        owner: input.context.ownerAelf,
        walletId: input.intent.walletId,
        workflowId: input.workflowId,
        purchasePrepareId: input.purchase.intent.id,
        purchaseTxId: input.purchase.txId,
        tokenSymbol: requiredReference(input.evidence.tokenSymbol, "tokenSymbol"),
        purchaseContract: input.context.symbolRegister,
        seedTokenContract: input.context.multiTokenAelf,
        tokenAdapterContract: input.context.tokenAdapter
      });
    } catch {
      throw blockedExternalPrerequisite();
    }
    assertConfirmedSeedResolution(fresh, {
      purchasePrepareId: input.purchase.intent.id,
      purchaseTxId: input.purchase.txId,
      tokenSymbol: requiredReference(input.evidence.tokenSymbol, "tokenSymbol")
    });
    if (!samePublicJson(input.evidence, fresh)) {
      throw prerequisiteError("CHAIN_EVIDENCE");
    }
    return fresh;
  }

  private async resolveFreshConfirmedCreate(input: {
    intent: TxIntent;
    workflowId: string;
    create: ConfirmedTokenPrerequisite;
    evidence: Record<string, unknown>;
    payload: Record<string, unknown>;
    context: TokenWriteContext;
  }): Promise<void> {
    const chainReader = this.dependencies.chainReader;
    if (chainReader.resolveConfirmedCreate === undefined) throw blockedExternalPrerequisite();
    const createInput = requiredRecord(input.create.payload.contractInput, "create input");
    let fresh: ConfirmedCreateResolution;
    try {
      fresh = await chainReader.resolveConfirmedCreate({
        ownerAelf: input.context.ownerAelf,
        ownerTdvv: input.context.ownerTdvv,
        walletId: input.intent.walletId,
        workflowId: input.workflowId,
        createPrepareId: input.create.intent.id,
        createTxId: input.create.txId,
        symbol: requiredReference(input.evidence.symbol, "symbol"),
        createContract: input.context.tokenAdapter,
        tokenContract: input.context.multiTokenTdvv,
        proxyContract: input.context.proxyTdvv,
        createInput
      });
    } catch {
      throw blockedExternalPrerequisite();
    }
    assertConfirmedCreateResolution(fresh, {
      createPrepareId: input.create.intent.id,
      createTxId: input.create.txId,
      symbol: requiredReference(input.evidence.symbol, "symbol")
    });
    const immutableFreshEvidence = {
      chainId: fresh.chainId,
      createPrepareId: fresh.createPrepareId,
      createTxId: fresh.createTxId,
      symbol: fresh.symbol,
      proxyIssuer: fresh.proxyIssuer,
      proxyAccountHash: fresh.proxyAccountHash,
      totalSupply: fresh.totalSupply
    } satisfies PublicJsonObject;
    if (!samePublicJson(input.evidence, immutableFreshEvidence)) {
      throw prerequisiteError("CHAIN_EVIDENCE");
    }
    assertFreshIssueCapacity(input.payload, fresh);
  }

  private async revalidateBudgetAuthorization(
    ownerNyxUserId: string,
    intent: TxIntent,
    summary: Record<string, unknown>
  ): Promise<void> {
    const budgetReference = requiredReference(summary.budgetReference, "budgetReference");
    let authorization: TokenBudgetAuthorization | undefined;
    try {
      authorization = await this.dependencies.budgetAuthorizer.getAuthorization({
        ownerNyxUserId,
        walletId: intent.walletId,
        authorizationId: budgetReference
      });
    } catch {
      throw tokenCapNotApproved();
    }
    if (
      authorization === undefined ||
      authorization.status !== "APPROVED" ||
      authorization.ownerNyxUserId !== ownerNyxUserId ||
      authorization.walletId !== intent.walletId ||
      authorization.authorizationId !== budgetReference ||
      authorization.quoteId !== summary.quoteId ||
      authorization.contractSetHash !== summary.contractSetHash ||
      authorization.paymentAmount !== summary.paymentAmount ||
      authorization.approvedCap !== summary.approvedTokenCap ||
      authorization.projectedExposure !== summary.projectedExposure ||
      authorization.expectedFee !== summary.expectedFee ||
      authorization.reserve !== summary.reserve ||
      authorization.expectedPrerequisiteCount !== summary.expectedPrerequisiteCount ||
      authorization.expiresAt !== summary.budgetExpiresAt ||
      compareDecimals(authorization.approvedCap, authorization.projectedExposure) < 0 ||
      compareDecimals(
        authorization.projectedExposure,
        addDecimals(
          authorization.paymentAmount,
          authorization.expectedFee,
          authorization.reserve
        )
      ) < 0 ||
      Date.parse(authorization.expiresAt) <= this.now().getTime()
    ) {
      throw tokenCapNotApproved();
    }
  }

  private async requireConfirmedPrerequisite(input: {
    ownerNyxUserId: string;
    prepareId: string;
    walletId: string;
    operation: TokenOperationKind;
    workflowStage: "PREREQUISITE" | "TARGET";
    workflowId?: string;
  }): Promise<ConfirmedTokenPrerequisite> {
    const intent = await this.dependencies.txIntentRepository.getByOwner(
      input.ownerNyxUserId,
      input.prepareId
    );
    if (intent === undefined) throw prerequisiteError("OWNER_OR_REFERENCE");
    if (intent.walletId !== input.walletId) throw prerequisiteError("WALLET");
    if (intent.workflowStage !== input.workflowStage) {
      throw prerequisiteError("WORKFLOW_STAGE");
    }
    if (intent.operation !== input.operation || intent.domainKind !== input.operation) {
      throw prerequisiteError("OPERATION_KIND");
    }
    const workflowId = intent.workflowId;
    if (workflowId === undefined || workflowId === null) {
      throw prerequisiteError("WORKFLOW");
    }
    const summary = parseRecord(intent.summaryJson, "Token prerequisite summary");
    if (
      summary.workflowId !== workflowId ||
      summary.walletId !== intent.walletId ||
      (input.workflowId !== undefined && workflowId !== input.workflowId)
    ) {
      throw prerequisiteError("WORKFLOW");
    }
    if (intent.status === "FAILED") throw prerequisiteError("STATUS_FAILED");
    if (intent.status !== "CONFIRMED") throw prerequisiteError("STATUS_UNCONFIRMED");
    if (Date.parse(intent.expiresAt) <= this.now().getTime()) {
      throw prerequisiteError("STALE");
    }
    if (intent.txId === undefined || intent.txId === null || intent.txId.length === 0) {
      throw prerequisiteError("TX_ID_MISMATCH");
    }
    const dispatch = await this.dependencies.txDispatchRepository.getByOwner(
      input.ownerNyxUserId,
      input.prepareId
    );
    if (dispatch === undefined) throw prerequisiteError("STATUS_UNCONFIRMED");
    if (dispatch.state === "UNKNOWN") throw prerequisiteError("STATUS_UNKNOWN");
    if (dispatch.state === "FAILED") throw prerequisiteError("STATUS_FAILED");
    if (dispatch.state !== "SUBMITTED") throw prerequisiteError("STATUS_UNCONFIRMED");
    if (
      dispatch.ownerNyxUserId !== input.ownerNyxUserId ||
      dispatch.walletId !== intent.walletId ||
      dispatch.operation !== intent.operation ||
      dispatch.chainId !== intent.chainId ||
      dispatch.payloadHash !== intent.payloadHash ||
      dispatch.txId === null ||
      dispatch.txId !== intent.txId
    ) {
      throw prerequisiteError("TX_ID_MISMATCH");
    }
    try {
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
        throw new Error("missing metadata");
      }
      assertPersistedDomainIntentMetadata({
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
      throw prerequisiteError("METADATA");
    }
    return {
      intent,
      payload: parseRecord(intent.domainPayloadJson, "Token prerequisite payload"),
      summary,
      txId: intent.txId,
      workflowId
    };
  }

  private async persistPreparedIntent(input: {
    ownerNyxUserId: string;
    walletId: string;
    chainId: "AELF" | "tDVV";
    fromAddress: string;
    toAddress: string;
    operation: TokenOperationKind;
    idempotencyKey: string;
    workflowId: string;
    workflowStage: "PREREQUISITE" | "TARGET";
    payload: PublicJsonObject;
    summary: PublicJsonObject;
    approvalEvidence: PublicJsonObject;
    providerSnapshot: ReturnType<typeof createProviderSnapshot>;
    expiresAt: string;
    replay(intent: TxIntent): void;
  }): Promise<TokenIntentPublic> {
    try {
      const prepared = await this.dependencies.domainIntentService.prepare({
        ownerNyxUserId: input.ownerNyxUserId,
        walletId: input.walletId,
        chainId: input.chainId,
        fromAddress: input.fromAddress,
        toAddress: input.toAddress,
        kind: input.operation,
        idempotencyKey: input.idempotencyKey,
        workflowId: input.workflowId,
        workflowStage: input.workflowStage,
        payload: input.payload,
        summary: input.summary,
        approvalEvidence: input.approvalEvidence,
        providerSnapshot: input.providerSnapshot,
        riskLevel,
        expiresAt: input.expiresAt,
        createdAt: this.now()
      });
      return this.toPublic(prepared.intent);
    } catch (error) {
      const concurrent = await this.dependencies.txIntentRepository.findByIdempotencyKey(
        input.ownerNyxUserId,
        input.idempotencyKey
      );
      if (concurrent !== undefined) {
        input.replay(concurrent);
        return this.toPublic(concurrent);
      }
      throw mapAtomicPersistenceError(error);
    }
  }

  private assertCreateReplay(
    intent: TxIntent,
    request: ReturnType<typeof normalizeCreateRequest>
  ): void {
    if (intent.operation !== "TOKEN_SEED_APPROVE" && intent.operation !== "TOKEN_CREATE") {
      throw idempotencyMismatch();
    }
    const summary = parseRecord(intent.summaryJson, "Token create summary");
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== "AELF" ||
      summary.symbol !== request.symbol ||
      summary.tokenName !== request.tokenName ||
      summary.totalSupply !== request.totalSupply ||
      summary.decimals !== request.decimals ||
      summary.isBurnable !== request.isBurnable ||
      !samePublicJson(summary.externalInformation, request.externalInformation) ||
      summary.issuer !== request.issuer ||
      summary.purchasePrepareId !== request.purchasePrepareId ||
      summary.prerequisitePrepareId !== (request.prerequisitePrepareId ?? null)
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertIssueReplay(
    intent: TxIntent,
    request: ReturnType<typeof normalizeIssueRequest>
  ): void {
    const summary = parseRecord(intent.summaryJson, "Token issue summary");
    if (
      intent.operation !== "TOKEN_ISSUE" ||
      intent.walletId !== request.walletId ||
      intent.chainId !== "tDVV" ||
      summary.symbol !== request.symbol ||
      summary.amount !== request.amount ||
      summary.recipient !== request.recipient ||
      summary.memo !== (request.memo ?? null) ||
      summary.createPrepareId !== request.createPrepareId
    ) {
      throw idempotencyMismatch();
    }
  }

  private async resolveWriteContext(
    ownerNyxUserId: string,
    walletId: string
  ): Promise<TokenWriteContext> {
    const token = this.requireTokenConfig(true);
    const wallet = await this.dependencies.walletRepository.getByOwner(
      ownerNyxUserId,
      walletId
    );
    if (wallet === undefined) {
      throw tokenError("Wallet was not found for NyxID owner", "WALLET_NOT_FOUND", 404);
    }
    if (wallet.walletType !== "EOA") {
      throw tokenError(
        "Token lifecycle writes require an EOA wallet",
        "UNSUPPORTED_WALLET_TYPE",
        409
      );
    }
    const aelfContracts = token.chains.AELF.contracts;
    const tdvvContracts = token.chains.tDVV.contracts;
    if (aelfContracts === undefined || tdvvContracts === undefined) {
      throw tokenError(
        "Token lifecycle contracts are not configured",
        "TOKEN_LIFECYCLE_NOT_READY",
        503,
        true
      );
    }
    try {
      return {
        wallet,
        ownerAelf: resolveAelfAddressForChain(wallet.aelfAddress ?? wallet.baseAddress, "AELF").address,
        ownerTdvv: resolveAelfAddressForChain(wallet.tdvvAddress ?? wallet.baseAddress, "tDVV").address,
        multiTokenAelf: resolveAelfAddressForChain(aelfContracts.multiToken, "AELF").address,
        symbolRegister: resolveAelfAddressForChain(aelfContracts.symbolRegister, "AELF").address,
        tokenAdapter: resolveAelfAddressForChain(aelfContracts.tokenAdapter, "AELF").address,
        proxyAelf: resolveAelfAddressForChain(aelfContracts.proxy, "AELF").address,
        multiTokenTdvv: resolveAelfAddressForChain(tdvvContracts.multiToken, "tDVV").address,
        proxyTdvv: resolveAelfAddressForChain(tdvvContracts.proxy, "tDVV").address
      };
    } catch {
      throw tokenError(
        "Token lifecycle address configuration is invalid",
        "TOKEN_LIFECYCLE_NOT_READY",
        503,
        true
      );
    }
  }

  private requireTokenConfig(requireWrites: boolean) {
    const token = this.dependencies.config.token;
    if (
      !this.dependencies.config.enabled ||
      token?.quoteEnabled !== true ||
      token.contractSet === undefined ||
      token.tokenType !== "FT" ||
      token.paymentSymbol !== "ELF"
    ) {
      throw tokenError(
        "Token lifecycle provider configuration is unavailable",
        "TOKEN_LIFECYCLE_NOT_READY",
        503,
        true
      );
    }
    if (
      requireWrites &&
      (!token.chains.AELF.writeEnabled || !token.chains.tDVV.writeEnabled)
    ) {
      throw tokenError(
        "Token lifecycle writes are disabled",
        "TOKEN_LIFECYCLE_DISABLED",
        503,
        true
      );
    }
    return token as typeof token & { contractSet: NonNullable<typeof token.contractSet> };
  }

  private requireSendReadiness(): void {
    if (!this.dependencies.isGlobalWriteEnabled()) {
      throw tokenError(
        "Gateway writes are temporarily disabled",
        "WRITES_DISABLED",
        423
      );
    }
    this.requireTokenConfig(true);
  }

  private assertPurchaseQuote(
    quote: TokenSeedQuotePublic,
    request: ReturnType<typeof normalizePurchaseRequest>
  ): void {
    if (
      quote.status !== "AVAILABLE" ||
      quote.quoteId !== request.quoteId ||
      quote.symbol !== request.symbol ||
      quote.priceSymbol !== "ELF" ||
      quote.priceAmount === undefined ||
      compareDecimals(quote.priceAmount, request.maximumPayment) > 0 ||
      Date.parse(quote.expiresAt) <= this.now().getTime()
    ) {
      throw tokenError(
        "Token SEED quote is stale or no longer matches the requested purchase",
        "TOKEN_QUOTE_STALE",
        409
      );
    }
  }

  private async requireBudgetAuthorization(
    ownerNyxUserId: string,
    request: ReturnType<typeof normalizePurchaseRequest>,
    quote: TokenSeedQuotePublic
  ): Promise<TokenBudgetAuthorization> {
    let authorization: TokenBudgetAuthorization | undefined;
    try {
      authorization = await this.dependencies.budgetAuthorizer.getAuthorization({
        ownerNyxUserId,
        walletId: request.walletId,
        authorizationId: request.tokenBudget.authorizationId
      });
    } catch {
      throw tokenCapNotApproved();
    }
    const requested = request.tokenBudget;
    if (
      authorization === undefined ||
      authorization.status !== "APPROVED" ||
      authorization.authorizationId !== requested.authorizationId ||
      authorization.ownerNyxUserId !== ownerNyxUserId ||
      authorization.walletId !== request.walletId ||
      authorization.quoteId !== quote.quoteId ||
      authorization.contractSetHash !== quote.contractSetHash ||
      authorization.paymentAmount !== quote.priceAmount ||
      authorization.approvedCap !== requested.approvedCap ||
      authorization.projectedExposure !== requested.projectedExposure ||
      authorization.expectedFee !== requested.expectedFee ||
      authorization.reserve !== requested.reserve ||
      authorization.expectedPrerequisiteCount !== requested.expectedPrerequisiteCount ||
      authorization.expiresAt !== requested.expiresAt ||
      Date.parse(authorization.expiresAt) <= this.now().getTime() ||
      compareDecimals(authorization.approvedCap, authorization.projectedExposure) < 0 ||
      compareDecimals(
        authorization.projectedExposure,
        addDecimals(requireQuotePrice(quote), authorization.expectedFee, authorization.reserve)
      ) < 0
    ) {
      throw tokenCapNotApproved();
    }
    return authorization;
  }

  private assertPurchaseReplay(
    intent: TxIntent,
    request: ReturnType<typeof normalizePurchaseRequest>
  ): void {
    if (
      intent.operation !== "TOKEN_SEED_PAYMENT_APPROVE" &&
      intent.operation !== "TOKEN_SEED_PURCHASE"
    ) {
      throw idempotencyMismatch();
    }
    const summary = parseRecord(intent.summaryJson, "Token purchase summary");
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== "AELF" ||
      summary.symbol !== request.symbol ||
      summary.issueTo !== request.issueTo ||
      summary.quoteId !== request.quoteId ||
      summary.maximumPayment !== request.maximumPayment ||
      summary.budgetReference !== request.tokenBudget.authorizationId ||
      summary.approvedTokenCap !== request.tokenBudget.approvedCap ||
      summary.projectedExposure !== request.tokenBudget.projectedExposure ||
      summary.expectedFee !== request.tokenBudget.expectedFee ||
      summary.reserve !== request.tokenBudget.reserve ||
      summary.expectedPrerequisiteCount !== request.tokenBudget.expectedPrerequisiteCount ||
      summary.budgetExpiresAt !== request.tokenBudget.expiresAt ||
      summary.prerequisitePrepareId !== (request.prerequisitePrepareId ?? null)
    ) {
      throw idempotencyMismatch();
    }
  }

  private toPublic(intent: TxIntent): TokenIntentPublic {
    const preview = projectTokenIntentPublicPreview(intent);
    const result: TokenIntentPublic = {
      prepareId: intent.id,
      status: intent.status,
      operation: preview.operation,
      stage: preview.stage,
      chainId: preview.chainId,
      riskLevel,
      approvalRequired: intent.status === "PENDING_APPROVAL",
      expiresAt: intent.expiresAt,
      preview
    };
    if (intent.approvalId !== null && intent.approvalId !== undefined) {
      result.approvalId = intent.approvalId;
      const approvalUrl = buildSafeApprovalHistoryUrl(
        this.options.approvalBaseUrl,
        intent.approvalId
      );
      if (approvalUrl !== undefined) result.approvalUrl = approvalUrl;
    }
    return result;
  }

  private createWorkflowId(): string {
    return this.options.workflowIdFactory?.() ?? `tokenwf_${randomUUID()}`;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

const publicTokenSummaryKeys: Readonly<Record<TokenOperationKind, readonly string[]>> = {
  TOKEN_SEED_PAYMENT_APPROVE: [
    "symbol",
    "priceSymbol",
    "paymentAmount",
    "paymentDecimals",
    "allowanceMode",
    "quoteId",
    "quotedAt",
    "quoteExpiresAt",
    "contractSetHash",
    "maximumPayment",
    "approvedTokenCap",
    "projectedExposure",
    "expectedFee",
    "reserve",
    "expectedPrerequisiteCount",
    "prerequisitePrepareId",
    "deadline"
  ],
  TOKEN_SEED_PURCHASE: [
    "symbol",
    "priceSymbol",
    "paymentAmount",
    "paymentDecimals",
    "allowanceMode",
    "quoteId",
    "quotedAt",
    "quoteExpiresAt",
    "contractSetHash",
    "maximumPayment",
    "approvedTokenCap",
    "projectedExposure",
    "expectedFee",
    "reserve",
    "expectedPrerequisiteCount",
    "prerequisitePrepareId",
    "deadline"
  ],
  TOKEN_SEED_APPROVE: [
    "symbol",
    "tokenName",
    "seedSymbol",
    "totalSupply",
    "decimals",
    "isBurnable",
    "issueChain",
    "purchasePrepareId",
    "contractSetHash",
    "prerequisitePrepareId",
    "deadline"
  ],
  TOKEN_CREATE: [
    "symbol",
    "tokenName",
    "seedSymbol",
    "totalSupply",
    "decimals",
    "isBurnable",
    "issueChain",
    "purchasePrepareId",
    "contractSetHash",
    "prerequisitePrepareId",
    "deadline"
  ],
  TOKEN_ISSUE: [
    "symbol",
    "amount",
    "maxIssueAmount",
    "remainingSupply",
    "issueChain",
    "createPrepareId",
    "contractSetHash",
    "deadline"
  ]
};

export function projectTokenIntentPublicPreview(
  intent: Pick<
    TxIntent,
    "operation" | "workflowStage" | "chainId" | "summaryJson" | "payloadHash" | "expiresAt"
  >
): TokenIntentPublic["preview"] {
  if (!isTokenOperation(intent.operation)) {
    throw tokenError(
      "Persisted intent is not a curated Token operation",
      "TOKEN_INTENT_INVALID",
      500,
      true
    );
  }
  const stage = intent.workflowStage;
  if (stage !== "PREREQUISITE" && stage !== "TARGET") {
    throw tokenError(
      "Persisted Token intent workflow stage is invalid",
      "TOKEN_INTENT_INVALID",
      500,
      true
    );
  }
  return {
    operation: intent.operation,
    stage,
    chainId: intent.chainId,
    summary: toPublicTokenSummary(
      intent.operation,
      parseRecord(intent.summaryJson, "Token intent summary")
    ),
    payloadHash: intent.payloadHash,
    riskLevel,
    expiresAt: intent.expiresAt
  };
}

function toPublicTokenSummary(
  operation: TokenOperationKind,
  persisted: Record<string, unknown>
): PublicJsonObject {
  const result: PublicJsonObject = {};
  for (const key of publicTokenSummaryKeys[operation]) {
    const value = persisted[key];
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      result[key] = value;
    }
  }
  canonicalizePublicJson(result);
  return result;
}

function samePublicJson(left: unknown, right: unknown): boolean {
  try {
    return canonicalizePublicJson(left) === canonicalizePublicJson(right);
  } catch {
    return false;
  }
}

function normalizeCreateRequest(input: PrepareTokenCreateInput) {
  if (input.chainId !== "AELF" || input.targetIssueChain !== "tDVV") {
    throw tokenError(
      "Token creation must execute on AELF and target tDVV",
      "TOKEN_CHAIN_INVALID",
      400
    );
  }
  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > 18) {
    throw tokenError("Token decimals are invalid", "TOKEN_INPUT_INVALID", 400);
  }
  if (typeof input.isBurnable !== "boolean") {
    throw tokenError("Token burnability is invalid", "TOKEN_INPUT_INVALID", 400);
  }
  if (
    input.externalInformation === null ||
    typeof input.externalInformation !== "object" ||
    Array.isArray(input.externalInformation) ||
    Object.keys(input.externalInformation).length > 16
  ) {
    throw tokenError("Token external information is invalid", "TOKEN_INPUT_INVALID", 400);
  }
  const externalInformation: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.externalInformation)) {
    if (
      !/^[A-Za-z0-9_.-]{1,64}$/u.test(key) ||
      typeof value !== "string" ||
      value.length > 512
    ) {
      throw tokenError("Token external information is invalid", "TOKEN_INPUT_INVALID", 400);
    }
    externalInformation[key] = value;
  }
  return {
    walletId: normalizeIdentifier(input.walletId, "walletId"),
    chainId: "AELF" as const,
    purchasePrepareId: normalizeIdentifier(input.purchasePrepareId, "purchasePrepareId"),
    symbol: normalizeTokenSymbol(input.symbol),
    tokenName: normalizeBoundedText(input.tokenName, "tokenName", 128),
    totalSupply: normalizePositiveInteger(input.totalSupply, "totalSupply"),
    decimals: input.decimals,
    issuer: normalizeAddressInput(input.issuer, "issuer"),
    targetIssueChain: "tDVV" as const,
    isBurnable: input.isBurnable,
    externalInformation,
    idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey),
    ...(input.prerequisitePrepareId === undefined
      ? {}
      : {
          prerequisitePrepareId: normalizeIdentifier(
            input.prerequisitePrepareId,
            "prerequisitePrepareId"
          )
        })
  };
}

function normalizeIssueRequest(input: PrepareTokenIssueInput) {
  if (input.chainId !== "tDVV") {
    throw tokenError("Token issue must execute on tDVV", "TOKEN_CHAIN_INVALID", 400);
  }
  return {
    walletId: normalizeIdentifier(input.walletId, "walletId"),
    chainId: "tDVV" as const,
    createPrepareId: normalizeIdentifier(input.createPrepareId, "createPrepareId"),
    symbol: normalizeTokenSymbol(input.symbol),
    amount: normalizePositiveInteger(input.amount, "amount"),
    recipient: normalizeAddressInput(input.recipient, "recipient"),
    memo: input.memo === undefined ? "" : normalizeBoundedText(input.memo, "memo", 256, true),
    idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
  };
}

function normalizePurchaseRequest(input: PrepareTokenSeedPurchaseInput) {
  if (input.chainId !== "AELF") {
    throw tokenError("Token SEED purchase must use AELF", "TOKEN_CHAIN_INVALID", 400);
  }
  const tokenBudget = {
    authorizationId: normalizeIdentifier(input.tokenBudget.authorizationId, "authorizationId"),
    approvedCap: normalizePositiveDecimal(input.tokenBudget.approvedCap, "approvedCap"),
    projectedExposure: normalizePositiveDecimal(
      input.tokenBudget.projectedExposure,
      "projectedExposure"
    ),
    expectedFee: normalizePositiveDecimal(input.tokenBudget.expectedFee, "expectedFee"),
    reserve: normalizePositiveDecimal(input.tokenBudget.reserve, "reserve"),
    expectedPrerequisiteCount: input.tokenBudget.expectedPrerequisiteCount,
    expiresAt: normalizeTimestamp(input.tokenBudget.expiresAt, "tokenBudget.expiresAt")
  };
  if (
    !Number.isInteger(tokenBudget.expectedPrerequisiteCount) ||
    tokenBudget.expectedPrerequisiteCount < 0 ||
    tokenBudget.expectedPrerequisiteCount > 4
  ) {
    throw tokenError(
      "Token expected prerequisite count is invalid",
      "TOKEN_CAP_INVALID",
      400
    );
  }
  return {
    walletId: normalizeIdentifier(input.walletId, "walletId"),
    chainId: "AELF" as const,
    symbol: normalizeTokenSymbol(input.symbol),
    issueTo: normalizeAddressInput(input.issueTo, "issueTo"),
    quoteId: normalizeDigest(input.quoteId, "quoteId"),
    maximumPayment: normalizePositiveDecimal(input.maximumPayment, "maximumPayment"),
    tokenBudget,
    idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey),
    ...(input.prerequisitePrepareId === undefined
      ? {}
      : {
          prerequisitePrepareId: normalizeIdentifier(
            input.prerequisitePrepareId,
            "prerequisitePrepareId"
          )
        })
  };
}

function sanitizeQuote(
  value: EforestTokenSeedQuote,
  expectedSymbol: string
): TokenSeedQuotePublic {
  if (
    value.symbol !== expectedSymbol ||
    !tokenSymbolPattern.test(value.symbol) ||
    value.tokenType !== "FT" ||
    !isTokenSeedStatus(value.status) ||
    !isDigest(value.quoteId) ||
    !isDigest(value.contractSetHash) ||
    !isCanonicalTimestamp(value.quotedAt) ||
    !isCanonicalTimestamp(value.expiresAt) ||
    Date.parse(value.expiresAt) <= Date.parse(value.quotedAt)
  ) {
    throw tokenError(
      "eForest returned invalid Token SEED quote evidence",
      "TOKEN_QUOTE_INVALID",
      502
    );
  }
  if (value.status === "AVAILABLE") {
    if (value.priceSymbol !== "ELF" || value.priceAmount === undefined) {
      throw tokenError(
        "Available Token SEED quote is missing its reviewed ELF price",
        "TOKEN_QUOTE_INVALID",
        502
      );
    }
    normalizePositiveDecimal(value.priceAmount, "priceAmount");
  } else if (value.priceSymbol !== undefined || value.priceAmount !== undefined) {
    throw tokenError(
      "Unavailable Token SEED quote must not carry a purchasable price",
      "TOKEN_QUOTE_INVALID",
      502
    );
  }
  return Object.freeze({
    symbol: value.symbol,
    tokenType: "FT",
    status: value.status,
    ...(value.priceSymbol === undefined ? {} : { priceSymbol: value.priceSymbol }),
    ...(value.priceAmount === undefined ? {} : { priceAmount: value.priceAmount }),
    quoteId: value.quoteId,
    contractSetHash: value.contractSetHash,
    quotedAt: value.quotedAt,
    expiresAt: value.expiresAt
  });
}

function assertTokenInfoResponse(
  value: TokenInfoInput & { decimals: number },
  chainId: "AELF" | "tDVV",
  symbol: string,
  tokenContract: string
): void {
  if (
    value.chainId !== chainId ||
    value.symbol !== symbol ||
    value.tokenContract !== tokenContract ||
    !Number.isInteger(value.decimals) ||
    value.decimals < 0 ||
    value.decimals > 18
  ) {
    throw tokenError(
      "Token information response does not match the reviewed request",
      "TOKEN_PROVIDER_INVALID_RESPONSE",
      502
    );
  }
}

function assertBalanceResponse(
  value: TokenBalanceInput & { amount: string },
  chainId: "AELF" | "tDVV",
  owner: string,
  symbol: string,
  tokenContract: string
): void {
  if (
    value.chainId !== chainId ||
    value.owner !== owner ||
    value.symbol !== symbol ||
    value.tokenContract !== tokenContract
  ) {
    throw tokenError(
      "Token balance response does not match the reviewed request",
      "TOKEN_PROVIDER_INVALID_RESPONSE",
      502
    );
  }
}

function assertAllowanceResponse(
  value: TokenAllowanceInput & { amount: string },
  chainId: "AELF" | "tDVV",
  owner: string,
  spender: string,
  symbol: string,
  tokenContract: string
): void {
  if (
    value.chainId !== chainId ||
    value.owner !== owner ||
    value.spender !== spender ||
    value.paymentSymbol !== symbol ||
    value.tokenContract !== tokenContract
  ) {
    throw tokenError(
      "Token allowance response does not match the reviewed request",
      "TOKEN_PROVIDER_INVALID_RESPONSE",
      502
    );
  }
}

function normalizeTokenSymbol(value: string): string {
  if (!tokenSymbolPattern.test(value)) {
    throw tokenError(
      "Token symbol must contain 1-10 uppercase letters",
      "TOKEN_SYMBOL_INVALID",
      400
    );
  }
  return value;
}

function normalizeIdentifier(value: string, field: string): string {
  if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(value)) {
    throw tokenError(`${field} is invalid`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizeAddressInput(value: string, field: string): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 160) {
    throw tokenError(`${field} is invalid`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizeBoundedText(
  value: string,
  field: string,
  maxLength: number,
  allowEmpty = false
): string {
  if (
    typeof value !== "string" ||
    value.length > maxLength ||
    (!allowEmpty && value.length === 0) ||
    value.trim() !== value
  ) {
    throw tokenError(`${field} is invalid`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizePositiveInteger(value: string, field: string): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,18}$/u.test(value)) {
    throw tokenError(`${field} must be a positive integer`, "TOKEN_INPUT_INVALID", 400);
  }
  if (BigInt(value) > signedInt64Max) {
    throw tokenError(`${field} exceeds signed int64`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizeDigest(value: string, field: string): string {
  if (!isDigest(value)) {
    throw tokenError(`${field} is invalid`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizeTimestamp(value: string, field: string): string {
  if (!isCanonicalTimestamp(value)) {
    throw tokenError(`${field} is invalid`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizePositiveDecimal(value: string, field: string): string {
  if (
    typeof value !== "string" ||
    value.length > 80 ||
    !/^(?:[1-9][0-9]*|0\.[0-9]*[1-9]|[1-9][0-9]*\.[0-9]*[1-9])$/u.test(value)
  ) {
    throw tokenError(`${field} must be a positive canonical decimal`, "TOKEN_INPUT_INVALID", 400);
  }
  return value;
}

function normalizeUnsignedInteger(value: string, field: string): string {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(value)) {
    throw tokenError(`${field} must be an unsigned integer`, "TOKEN_PROVIDER_INVALID_RESPONSE", 502);
  }
  return value;
}

function decimalToAtomic(value: string, decimals: number, field: string): string {
  const normalized = normalizePositiveDecimal(value, field);
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) {
    throw tokenError(`${field} precision exceeds Token decimals`, "TOKEN_QUOTE_INVALID", 409);
  }
  const atomic = BigInt(`${whole}${fraction.padEnd(decimals, "0")}`);
  if (atomic > signedInt64Max) {
    throw tokenError(`${field} exceeds signed int64`, "TOKEN_QUOTE_INVALID", 409);
  }
  return atomic.toString();
}

function compareDecimals(left: string, right: string): -1 | 0 | 1 {
  const leftParts = decimalParts(left);
  const rightParts = decimalParts(right);
  const scale = Math.max(leftParts.scale, rightParts.scale);
  const leftUnits = leftParts.units * 10n ** BigInt(scale - leftParts.scale);
  const rightUnits = rightParts.units * 10n ** BigInt(scale - rightParts.scale);
  return leftUnits < rightUnits ? -1 : leftUnits > rightUnits ? 1 : 0;
}

function addDecimals(...values: string[]): string {
  const parts = values.map(decimalParts);
  const scale = Math.max(...parts.map((part) => part.scale));
  const total = parts.reduce(
    (sum, part) => sum + part.units * 10n ** BigInt(scale - part.scale),
    0n
  );
  if (scale === 0) return total.toString();
  const digits = total.toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, -scale);
  const fraction = digits.slice(-scale).replace(/0+$/u, "");
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}

function decimalParts(value: string): { units: bigint; scale: number } {
  const normalized = normalizePositiveDecimal(value, "decimal");
  const [whole, fraction = ""] = normalized.split(".");
  return { units: BigInt(`${whole}${fraction}`), scale: fraction.length };
}

function requireQuotePrice(quote: TokenSeedQuotePublic): string {
  if (quote.priceAmount === undefined) {
    throw tokenError("Token quote has no payment amount", "TOKEN_QUOTE_STALE", 409);
  }
  return quote.priceAmount;
}

function requireQuotePriceSymbol(quote: TokenSeedQuotePublic): "ELF" {
  if (quote.priceSymbol !== "ELF") {
    throw tokenError("Token quote has no ELF payment symbol", "TOKEN_QUOTE_STALE", 409);
  }
  return "ELF";
}

function parseRecord(value: string | null | undefined, field: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value ?? "");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw tokenError(`${field} is invalid`, "TOKEN_INTENT_INVALID", 500, true);
  }
}

function requiredRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw prerequisiteError("METADATA", `${field} is invalid`);
  }
  return value as Record<string, unknown>;
}

function requiredDigest(value: unknown, field: string): string {
  if (!isDigest(value)) {
    throw prerequisiteError("METADATA", `${field} is invalid`);
  }
  return value;
}

function requiredReference(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/u.test(value)) {
    throw prerequisiteError("METADATA", `${field} is invalid`);
  }
  return value;
}

function assertConfirmedSeedResolution(
  value: ConfirmedSeedResolution,
  expected: {
    purchasePrepareId: string;
    purchaseTxId: string;
    tokenSymbol: string;
  }
): void {
  if (
    value.chainId !== "AELF" ||
    value.purchasePrepareId !== expected.purchasePrepareId ||
    value.purchaseTxId !== expected.purchaseTxId ||
    value.tokenSymbol !== expected.tokenSymbol ||
    !/^SEED-[1-9][0-9]{0,15}$/u.test(value.seedSymbol)
  ) {
    throw prerequisiteError("CHAIN_EVIDENCE");
  }
}

function assertConfirmedCreateResolution(
  value: ConfirmedCreateResolution,
  expected: { createPrepareId: string; createTxId: string; symbol: string }
): void {
  if (
    value.chainId !== "tDVV" ||
    value.createPrepareId !== expected.createPrepareId ||
    value.createTxId !== expected.createTxId ||
    value.symbol !== expected.symbol ||
    typeof value.proxyIssuer !== "string" ||
    value.proxyIssuer.length < 8 ||
    !isDigest(value.proxyAccountHash)
  ) {
    throw prerequisiteError("CHAIN_EVIDENCE");
  }
  normalizePositiveInteger(value.totalSupply, "confirmed totalSupply");
  normalizeUnsignedInteger(value.issuedSupply, "confirmed issuedSupply");
  if (BigInt(value.issuedSupply) > BigInt(value.totalSupply)) {
    throw prerequisiteError("CHAIN_EVIDENCE");
  }
}

function assertSeedApprovalBinding(
  payload: Record<string, unknown>,
  confirmedSeed: ConfirmedSeedResolution,
  context: TokenWriteContext
): void {
  const input = requiredRecord(payload.contractInput, "SEED approval input");
  const evidence = requiredRecord(payload.confirmedSeed, "confirmed SEED evidence");
  if (
    payload.contract !== context.multiTokenAelf ||
    payload.method !== "Approve" ||
    payload.spender !== context.tokenAdapter ||
    payload.maxSeedAmount !== "1" ||
    input.symbol !== confirmedSeed.seedSymbol ||
    input.spender !== context.tokenAdapter ||
    input.amount !== "1" ||
    evidence.purchasePrepareId !== confirmedSeed.purchasePrepareId ||
    evidence.purchaseTxId !== confirmedSeed.purchaseTxId ||
    evidence.seedSymbol !== confirmedSeed.seedSymbol ||
    evidence.tokenSymbol !== confirmedSeed.tokenSymbol
  ) {
    throw prerequisiteError("ALLOWANCE_BINDING");
  }
}

function assertCurrentSeedIntentBinding(
  intent: TxIntent,
  payload: Record<string, unknown>,
  purchase: ConfirmedTokenPrerequisite,
  context: TokenWriteContext
): void {
  const purchaseInput = requiredRecord(purchase.payload.contractInput, "purchase input");
  const expectedTarget = intent.operation === "TOKEN_SEED_APPROVE"
    ? context.multiTokenAelf
    : context.tokenAdapter;
  const expectedMethod = intent.operation === "TOKEN_SEED_APPROVE" ? "Approve" : "CreateToken";
  if (
    purchase.intent.chainId !== "AELF" ||
    purchase.intent.fromAddress !== context.ownerAelf ||
    purchase.intent.toAddress !== context.symbolRegister ||
    purchase.payload.contract !== context.symbolRegister ||
    purchase.payload.method !== "Buy" ||
    purchaseInput.symbol !== purchase.payload.symbol ||
    intent.chainId !== "AELF" ||
    intent.fromAddress !== context.ownerAelf ||
    intent.toAddress !== expectedTarget ||
    payload.contract !== expectedTarget ||
    payload.method !== expectedMethod
  ) {
    throw prerequisiteError("CONTRACT_BINDING");
  }
}

function assertCreateTargetBinding(
  payload: Record<string, unknown>,
  confirmedSeed: ConfirmedSeedResolution,
  context: TokenWriteContext
): void {
  const createInput = requiredRecord(payload.contractInput, "create input");
  if (
    payload.contract !== context.tokenAdapter ||
    payload.method !== "CreateToken" ||
    createInput.symbol !== confirmedSeed.tokenSymbol ||
    createInput.seedSymbol !== confirmedSeed.seedSymbol ||
    createInput.owner !== context.ownerAelf
  ) {
    throw prerequisiteError("CONTRACT_BINDING");
  }
}

function assertCurrentIssueIntentBinding(
  intent: TxIntent,
  payload: Record<string, unknown>,
  create: ConfirmedTokenPrerequisite,
  context: TokenWriteContext
): void {
  const createInput = requiredRecord(create.payload.contractInput, "create input");
  const issueForward = requiredRecord(payload.contractInput, "issue forward input");
  const issueInput = requiredRecord(issueForward.issueInput, "issue input");
  if (
    create.intent.chainId !== "AELF" ||
    create.intent.fromAddress !== context.ownerAelf ||
    create.intent.toAddress !== context.tokenAdapter ||
    create.payload.contract !== context.tokenAdapter ||
    create.payload.method !== "CreateToken" ||
    intent.chainId !== "tDVV" ||
    intent.fromAddress !== context.ownerTdvv ||
    intent.toAddress !== context.proxyTdvv ||
    payload.contract !== context.proxyTdvv ||
    payload.method !== "ForwardCall" ||
    issueForward.contractAddress !== context.multiTokenTdvv ||
    issueForward.methodName !== "Issue" ||
    issueInput.symbol !== createInput.symbol
  ) {
    throw prerequisiteError("CONTRACT_BINDING");
  }
}

function assertFreshIssueCapacity(
  payload: Record<string, unknown>,
  confirmedCreate: ConfirmedCreateResolution
): void {
  const issueForward = requiredRecord(payload.contractInput, "issue forward input");
  const issueInput = requiredRecord(issueForward.issueInput, "issue input");
  const amount = normalizePositiveInteger(requiredReference(issueInput.amount, "amount"), "amount");
  const maxIssueAmount = normalizePositiveInteger(
    requiredReference(payload.maxIssueAmount, "maxIssueAmount"),
    "maxIssueAmount"
  );
  const remainingSupply = BigInt(confirmedCreate.totalSupply) - BigInt(confirmedCreate.issuedSupply);
  if (
    issueForward.proxyAccountHash !== confirmedCreate.proxyAccountHash ||
    issueInput.symbol !== confirmedCreate.symbol ||
    BigInt(amount) > BigInt(maxIssueAmount) ||
    BigInt(amount) > remainingSupply
  ) {
    throw prerequisiteError("CHAIN_EVIDENCE");
  }
}

function assertPaymentApprovalBinding(
  payload: Record<string, unknown>,
  request: ReturnType<typeof normalizePurchaseRequest>,
  quote: TokenSeedQuotePublic,
  context: TokenWriteContext,
  paymentRaw: string
): void {
  const input = requiredRecord(payload.contractInput, "payment approval input");
  if (
    payload.contract !== context.multiTokenAelf ||
    payload.method !== "Approve" ||
    payload.symbol !== "ELF" ||
    payload.spender !== context.symbolRegister ||
    payload.amount !== quote.priceAmount ||
    payload.rawAmount !== paymentRaw ||
    payload.maxPayment !== request.maximumPayment ||
    payload.quoteId !== quote.quoteId ||
    payload.quoteExpiresAt !== quote.expiresAt ||
    payload.contractSetHash !== quote.contractSetHash ||
    input.symbol !== "ELF" ||
    input.spender !== context.symbolRegister ||
    input.amount !== paymentRaw
  ) {
    throw prerequisiteError("ALLOWANCE_BINDING");
  }
}

function assertPersistedPaymentBinding(
  approval: Record<string, unknown>,
  purchase: Record<string, unknown>
): void {
  const input = requiredRecord(approval.contractInput, "payment approval input");
  if (
    approval.method !== "Approve" ||
    approval.symbol !== "ELF" ||
    approval.spender !== purchase.contract ||
    approval.amount !== purchase.paymentAmount ||
    approval.maxPayment !== purchase.maxPayment ||
    approval.quoteId !== purchase.quoteId ||
    approval.quoteExpiresAt !== purchase.quoteExpiresAt ||
    approval.contractSetHash !== purchase.contractSetHash ||
    input.symbol !== "ELF" ||
    input.spender !== purchase.contract
  ) {
    throw prerequisiteError("ALLOWANCE_BINDING");
  }
}

function isTokenOperation(value: string): value is TokenOperationKind {
  return [
    "TOKEN_SEED_PAYMENT_APPROVE",
    "TOKEN_SEED_PURCHASE",
    "TOKEN_SEED_APPROVE",
    "TOKEN_CREATE",
    "TOKEN_ISSUE"
  ].includes(value);
}

function isTokenSeedStatus(value: string): value is EforestTokenSeedStatus {
  return ["AVAILABLE", "AUCTION", "REGISTERED", "UNKNOWN"].includes(value);
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

function isCanonicalTimestamp(value: string): boolean {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function idempotencyMismatch(): GatewayHttpError {
  return tokenError(
    "Idempotency key is bound to a different Token payload",
    "IDEMPOTENCY_PAYLOAD_MISMATCH",
    409
  );
}

function tokenCapNotApproved(): GatewayHttpError {
  return tokenError(
    "The complete Token budget cap is not approved",
    "TOKEN_CAP_NOT_APPROVED",
    403
  );
}

function blockedExternalPrerequisite(): GatewayHttpError {
  return tokenError(
    "Confirmed Token chain evidence is unavailable",
    "TOKEN_EXTERNAL_PREREQUISITE_BLOCKED",
    503,
    true
  );
}

function prerequisiteError(reason: string, message?: string): GatewayHttpError {
  return new GatewayHttpError(
    message ?? "Persisted Token prerequisite failed integrity authorization",
    {
      code: "TOKEN_PREREQUISITE_INTEGRITY",
      statusCode: 409,
      retriable: false,
      details: { reason }
    }
  );
}

function tokenError(
  message: string,
  code: string,
  statusCode: number,
  retriable = false
): GatewayHttpError {
  return new GatewayHttpError(message, { code, statusCode, retriable });
}
