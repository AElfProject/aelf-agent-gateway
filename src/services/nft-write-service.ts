import { createHash, randomUUID } from "node:crypto";
import type {
  EforestActiveListingAllowance,
  EforestItem,
  EforestMarketDetail,
  EforestNftCollectionSeedQuote,
  EforestPriceQuote,
  EforestTotalOfferAmount
} from "../adapters/eforest-adapter.js";
import { computeEforestNftSeedQuoteDigest } from "../adapters/eforest-adapter.js";
import { DomainReadProviderError } from "../adapters/domain-provider-types.js";
import type {
  EforestProviderConfig,
  FixtureOperationFoundationConfig
} from "../config/domain-providers.js";
import { parseAelfAddress, resolveAelfAddressForChain } from "../domain/address.js";
import {
  assertPersistedDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../domain/domain-intent.js";
import { isFreshBoundedQuoteWindow, type NftOperationKind } from "../domain/nft-operation.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { ChainId, RiskLevel, TxIntentStatus } from "../db/schema.js";
import { findSecretMaterial } from "../domain/secret-redaction.js";
import { AtomicPersistenceError } from "../db/unit-of-work.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { mapAtomicPersistenceError, type DispatchPublicResult } from "./dispatch-service.js";
import { buildSafeApprovalHistoryUrl, type DomainIntentService } from "./domain-intent-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { normalizePrepareIdempotencyKey } from "./prepare-idempotency.js";

const eforestPackageVersion = "0.4.3";
const maxDecimalLength = 80;
const maxSignedInt64 = 9_223_372_036_854_775_807n;
const maxIntentTtlMs = 86_400_000;
const maxListingDurationSeconds = 31_536_000;
const maxMetadataProperties = 32;
const maxMetadataKeyLength = 128;
const maxMetadataValueLength = 1_024;
const riskLevel = "HIGH" as const satisfies RiskLevel;
const numericChainIds = {
  AELF: 9_992_731,
  tDVV: 1_866_392
} as const satisfies Record<ChainId, number>;

interface PrepareNftCreateInput {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  name: string;
  totalSupply: string;
  burnable: boolean;
  metadata?: Record<string, unknown>;
  royaltyBps?: number;
  feeSymbol: string;
  maxFee: string;
  idempotencyKey: string;
}

export interface PrepareNftCollectionInput extends PrepareNftCreateInput {
  issueChainId: ChainId;
  seedSymbol: string;
  purchasePrepareId?: string;
  prerequisitePrepareId?: string;
}

export interface PrepareNftItemInput extends PrepareNftCreateInput {
  parentSymbol: string;
}

export interface PrepareNftListingInput {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  quantity: string;
  paymentSymbol: string;
  paymentAmount: string;
  listingDurationSeconds: number;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

export interface PrepareNftPurchaseInput {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  listingId: string;
  quantity: string;
  paymentSymbol: string;
  maxPayment: string;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

export interface PrepareNftTransferInput {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  quantity: string;
  recipient: string;
  idempotencyKey: string;
}

export interface PrepareNftSeedPurchaseInput {
  walletId: string;
  chainId: "AELF";
  symbol: string;
  assetType: "NFT_COLLECTION";
  issueTo: string;
  maxPrice: string;
  quoteDigest: string;
  issuedQuote: EforestNftCollectionSeedQuote;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

export interface SendNftInput {
  prepareId: string;
}

export type NftSeedDispatchOperation = "NFT_SEED_PAYMENT_APPROVE" | "TOKEN_SEED_PURCHASE";
export type NftDispatchOperation = NftOperationKind | NftSeedDispatchOperation;

export interface ConfirmedSeedEvidence extends PublicJsonObject {
  assetType: "NFT_COLLECTION";
  providerTokenType: "NFT";
  tokenSymbol: string;
  seedSymbol: string;
  owner: string;
  purchasePrepareId: string;
  purchaseTxId: string;
  purchaseEffectDigest: string;
  balanceRaw: "1";
  observedAt: string;
  contractSetHash: string;
}

export interface ConfirmedCollectionSyncEvidence extends PublicJsonObject {
  assetType: "NFT_COLLECTION";
  symbol: string;
  owner: string;
  totalSupplyRaw: "1";
  decimals: 0;
  chainId: "tDVV";
  observedAt: string;
}

export interface NftSeedWorkflowReader {
  getQuote(input: {
    symbol: string;
    expectedQuoteDigest?: string;
    expectedQuote?: EforestNftCollectionSeedQuote;
  }): Promise<EforestNftCollectionSeedQuote>;
  resolveConfirmedSeed(input: {
    owner: string;
    walletId: string;
    workflowId: string;
    purchasePrepareId: string;
    purchaseTxId: string;
    tokenSymbol: string;
    purchaseContract: string;
    seedTokenContract: string;
    tokenAdapterContract: string;
    contractSetHash: string;
  }): Promise<ConfirmedSeedEvidence>;
  resolveSyncedCollection(input: {
    chainId: "tDVV";
    owner: string;
    symbol: string;
    tokenContract: string;
  }): Promise<ConfirmedCollectionSyncEvidence>;
}

export interface NftWriteReader {
  getItem(input: { chainId: ChainId; symbol: string }): Promise<EforestItem>;
  getMarketDetail(input: { chainId: ChainId; symbol: string }): Promise<NftMarketExecutionDetail>;
  getPriceQuote(input: {
    chainId: ChainId;
    symbol: string;
    quantity: string;
    paymentSymbol?: string;
  }): Promise<NftPriceExecutionQuote>;
  getActiveListingAllowance(input: {
    chainId: ChainId;
    symbol: string;
    owner: string;
  }): Promise<EforestActiveListingAllowance>;
  getTotalOfferAmount(input: {
    chainId: ChainId;
    buyer: string;
    paymentSymbol: string;
  }): Promise<EforestTotalOfferAmount>;
}

export interface NftMarketExecutionDetail extends EforestMarketDetail {
  price: string;
  status: string;
  startTime: string;
  nftDecimals: number;
  paymentDecimals: number;
  expiresAt: string;
}

export interface NftPriceExecutionQuote extends EforestPriceQuote {
  startTime: string;
  nftDecimals: number;
  paymentDecimals: number;
}

export interface NftPaymentAllowanceInput {
  chainId: ChainId;
  owner: string;
  spender: string;
  paymentSymbol: string;
  tokenContract: string;
}

export interface NftPaymentAllowanceResult extends NftPaymentAllowanceInput {
  amount: string;
}

export interface NftTokenBalanceInput {
  chainId: ChainId;
  owner: string;
  symbol: string;
  tokenContract: string;
}

export interface NftTokenBalanceResult extends NftTokenBalanceInput {
  amount: string;
}

export interface NftPaymentTokenInfoInput {
  chainId: ChainId;
  symbol: string;
  tokenContract: string;
}

export interface NftPaymentTokenInfoResult extends NftPaymentTokenInfoInput {
  decimals: number;
}

export interface NftPaymentAllowanceReader {
  getAllowance(input: NftPaymentAllowanceInput): Promise<NftPaymentAllowanceResult>;
  getBalance(input: NftTokenBalanceInput): Promise<NftTokenBalanceResult>;
  getTokenInfo(input: NftPaymentTokenInfoInput): Promise<NftPaymentTokenInfoResult>;
}

export interface NftDomainSender {
  dispatch(
    ownerNyxUserId: string,
    prepareId: string,
    operation: NftDispatchOperation
  ): Promise<DispatchPublicResult>;
}

export interface NftWriteServiceDependencies {
  config: EforestProviderConfig;
  fixtureOperationConfig?: FixtureOperationFoundationConfig;
  walletRepository: WalletProfileRepository;
  txIntentRepository: TxIntentRepository;
  domainIntentService: DomainIntentService;
  reader: NftWriteReader;
  seedReader?: NftSeedWorkflowReader;
  allowanceReader: NftPaymentAllowanceReader;
  sender: NftDomainSender;
}

export interface NftWriteServiceOptions {
  now?: () => Date;
  approvalBaseUrl?: string;
  workflowIdFactory?: () => string;
}

export interface NftIntentPublic {
  prepareId: string;
  approvalId?: string;
  approvalUrl?: string;
  status: TxIntentStatus;
  operation: NftDispatchOperation;
  stage: "PREREQUISITE" | "TARGET";
  workflowId?: string;
  walletId: string;
  chainId: ChainId;
  riskLevel: "HIGH";
  approvalRequired: boolean;
  expiresAt: string;
  preview: {
    operation: NftDispatchOperation;
    stage: "PREREQUISITE" | "TARGET";
    chainId: ChainId;
    summary: PublicJsonObject;
    payloadHash: string;
    riskLevel: "HIGH";
    expiresAt: string;
  };
}

export interface NftExactContractCall extends PublicJsonObject {
  contract: string;
  method: string;
  contractInput: PublicJsonObject;
}

interface NftWriteContext {
  wallet: WalletProfile;
  ownerAddress: string;
  collectionContract: string;
  multiTokenContract: string;
  marketContract: string;
  symbolRegister?: string;
}

interface NormalizedSeedPurchaseRequest {
  walletId: string;
  chainId: "AELF";
  symbol: "NYXART-0" | "NYXARTA-0";
  assetType: "NFT_COLLECTION";
  issueTo: string;
  maxPrice: string;
  quoteDigest: string;
  issuedQuote: EforestNftCollectionSeedQuote;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

interface NormalizedCreateRequest {
  walletId: string;
  chainId: ChainId;
  issueChainId: ChainId;
  symbol: string;
  parentSymbol?: string;
  name: string;
  totalSupply: string;
  burnable: boolean;
  metadata: Record<string, string>;
  metadataDigest: string;
  seedSymbol?: string;
  purchasePrepareId?: string;
  prerequisitePrepareId?: string;
  royaltyBps?: number;
  feeSymbol: string;
  maxFee: string;
  idempotencyKey: string;
}

interface NormalizedCollectionRequest extends NormalizedCreateRequest {
  seedSymbol: string;
}

interface NormalizedItemRequest extends NormalizedCreateRequest {
  parentSymbol: string;
}

interface NormalizedListingRequest {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  quantity: string;
  paymentSymbol: string;
  paymentAmount: string;
  listingDurationSeconds: number;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

interface NormalizedPurchaseRequest {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  listingId: string;
  quantity: string;
  paymentSymbol: string;
  maxPayment: string;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

interface NormalizedTransferRequest {
  walletId: string;
  chainId: ChainId;
  symbol: string;
  quantity: string;
  recipient: string;
  idempotencyKey: string;
}

interface PurchaseObservation {
  quote: NftPriceExecutionQuote;
  market: NftMarketExecutionDetail;
  expiresAt: string;
}

interface CollectionSeedState {
  balance: string;
  allowance: string;
}

interface ResolvedSeedEvidence {
  evidence: ConfirmedSeedEvidence;
  workflowId: string;
}

type ExistingRequestAssertion = (intent: TxIntent) => void;

export class NftWriteService {
  constructor(
    private readonly dependencies: NftWriteServiceDependencies,
    private readonly options: NftWriteServiceOptions = {}
  ) {}

  async getCollectionSeedQuote(
    identity: NyxIdentityContext,
    symbol: string
  ): Promise<EforestNftCollectionSeedQuote> {
    requireOwner(identity);
    const reader = this.requireSeedReader(false);
    return await this.readSeedQuote(reader, symbol);
  }

  async prepareCollectionSeedPurchase(
    identity: NyxIdentityContext,
    input: PrepareNftSeedPurchaseInput
  ): Promise<NftIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizeSeedPurchaseRequest(input);
    const assertExisting = (intent: TxIntent): void => this.assertExistingSeedPurchase(intent, request);
    const existing = await this.findExisting(ownerNyxUserId, request.idempotencyKey, assertExisting);
    if (existing !== undefined) return existing;

    const reader = this.requireSeedReader(true);
    const context = await this.resolveNftSeedWriteContext(ownerNyxUserId, request.walletId);
    if (context.symbolRegister === undefined) {
      throw nftError("NFT SEED contracts are unavailable", "NFT_SEED_WRITE_NOT_READY", 503, true);
    }
    const quote = await this.readSeedQuote(reader, request.symbol, {
      digest: request.quoteDigest,
      quote: request.issuedQuote
    });
    if (quote.quoteDigest !== request.quoteDigest) {
      throw nftError("NFT SEED quote identity has changed", "NFT_SEED_QUOTE_MISMATCH", 409);
    }
    const priceRaw = requiredNftSeedPriceRaw(quote);
    const maxPriceRaw = decimalToAtomicAmount(request.maxPrice, 8, "maxPrice");
    const capRaw = this.dependencies.fixtureOperationConfig!.capRawByChain.AELF;
    if (priceRaw !== maxPriceRaw || BigInt(priceRaw) > BigInt(capRaw)) {
      throw nftError("NFT SEED quote exceeds the reviewed cap", "NFT_SEED_PRICE_EXCEEDS_CAP", 409);
    }
    const issueTo = resolveAddress(request.issueTo, "AELF", "issueTo");
    if (issueTo !== context.ownerAddress) {
      throw nftError("NFT SEED issueTo must be the owned seller wallet", "NFT_SEED_OWNER_MISMATCH", 409);
    }
    const [tokenInfo, balance, allowance] = await Promise.all([
      this.readPaymentTokenInfo("AELF", "ELF", context),
      this.readTokenBalance("AELF", "ELF", context),
      this.readSeedPaymentAllowance(context)
    ]);
    if (tokenInfo.decimals !== 8 || BigInt(balance.amount) < BigInt(priceRaw)) {
      throw nftError("NFT SEED payment funding is insufficient", "NFT_SEED_FUNDING_REQUIRED", 409);
    }
    let workflowId = this.createWorkflowId();
    let prerequisitePrepareId: string | null = null;
    if (request.prerequisitePrepareId !== undefined) {
      const prerequisite = await this.resolveConfirmedSeedPaymentPrerequisite(
        ownerNyxUserId,
        request,
        context,
        quote,
        priceRaw
      );
      workflowId = prerequisite.workflowId;
      prerequisitePrepareId = prerequisite.prepareId;
      if (BigInt(allowance.amount) < BigInt(priceRaw)) {
        throw nftError("Confirmed NFT SEED allowance is not reflected on chain", "NFT_SEED_ALLOWANCE_NOT_UPDATED", 409);
      }
    }
    const allowanceSufficient = BigInt(allowance.amount) >= BigInt(priceRaw);
    const operation: NftSeedDispatchOperation = allowanceSufficient
      ? "TOKEN_SEED_PURCHASE"
      : "NFT_SEED_PAYMENT_APPROVE";
    const stage = allowanceSufficient ? "TARGET" : "PREREQUISITE";
    const contractInput: PublicJsonObject = allowanceSufficient
      ? { symbol: request.symbol, issueTo }
      : { symbol: "ELF", spender: context.symbolRegister, amount: priceRaw };
    const contract = allowanceSufficient ? context.symbolRegister : context.multiTokenContract;
    const payload: PublicJsonObject = allowanceSufficient
      ? {
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          contract,
          method: "Buy",
          contractInput,
          symbol: request.symbol,
          issueTo,
          priceRaw,
          maxPriceRaw,
          paymentApprovalPrepareId: prerequisitePrepareId
        }
      : {
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          contract,
          method: "Approve",
          contractInput,
          symbol: "ELF",
          spender: context.symbolRegister,
          amountRaw: priceRaw,
          maxAmountRaw: priceRaw
        };
    const summary: PublicJsonObject = allowanceSufficient
      ? {
          workflowStage: "TARGET",
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          symbol: request.symbol,
          priceSymbol: "ELF",
          priceAtomic: priceRaw,
          maxPriceAtomic: maxPriceRaw,
          issueTo,
          quoteDigest: quote.quoteDigest,
          quoteExpiresAt: quote.expiresAt,
          contractSetHash: quote.contractSetHash
        }
      : {
          workflowStage: "PREREQUISITE",
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          symbol: request.symbol,
          priceSymbol: "ELF",
          amountAtomic: priceRaw,
          maxAmountAtomic: priceRaw,
          spender: context.symbolRegister,
          tokenContract: context.multiTokenContract,
          quoteDigest: quote.quoteDigest,
          quoteExpiresAt: quote.expiresAt,
          contractSetHash: quote.contractSetHash
        };
    const snapshot = createProviderSnapshot({
      provider: "eforest",
      packageVersion: eforestPackageVersion,
      chainId: "AELF",
      contracts: { multiToken: context.multiTokenContract, symbolRegister: context.symbolRegister },
      observedAt: quote.quotedAt,
      expiresAt: quote.expiresAt,
      quote: {
        assetType: "NFT_COLLECTION",
        providerTokenType: "NFT",
        symbol: quote.symbol,
        available: true,
        priceSymbol: "ELF",
        priceRaw,
        quotedAt: quote.quotedAt,
        expiresAt: quote.expiresAt,
        contractSetHash: quote.contractSetHash
      },
      simulation: {
        chainId: "AELF",
        contractAddress: contract,
        methodName: allowanceSufficient ? "Buy" : "Approve",
        paramsDigest: digestPublic(contractInput)
      }
    });
    return await this.persistIntent({
      ownerNyxUserId,
      context,
      chainId: "AELF",
      operation,
      idempotencyKey: request.idempotencyKey,
      toAddress: contract,
      payload,
      summary,
      snapshot,
      expiresAt: quote.expiresAt,
      observedAt: this.now(),
      workflowId,
      workflowStage: stage,
      assertExisting
    });
  }

  async prepareCollection(
    identity: NyxIdentityContext,
    input: PrepareNftCollectionInput
  ): Promise<NftIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizeCollectionRequest(input);
    const assertExisting = (intent: TxIntent): void => this.assertExistingCollection(intent, request);
    const existing = await this.findExisting(ownerNyxUserId, request.idempotencyKey, assertExisting);
    if (existing !== undefined) {
      return existing;
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId, request.chainId);
    const seedContext = isMissionNftCollectionSymbol(request.symbol)
      ? await this.resolveNftSeedWriteContext(ownerNyxUserId, request.walletId)
      : context;
    const seedEvidence = await this.resolveConfirmedNftSeedEvidence(
      ownerNyxUserId,
      request,
      seedContext
    );
    const prerequisite = await this.resolveConfirmedCollectionPrerequisite(
      ownerNyxUserId,
      request,
      context,
      seedEvidence
    );
    const seedState = await this.readCollectionSeedState(request, context);
    if (
      compareNftDecimalStrings(seedState.balance, "1") < 0 ||
      (seedEvidence !== undefined && seedState.balance !== "1")
    ) {
      throw nftError("NFT collection creation requires one SEED token", "NFT_SEED_BALANCE_INSUFFICIENT", 409);
    }
    const allowanceSufficient = compareNftDecimalStrings(seedState.allowance, "1") >= 0;
    if (!allowanceSufficient && prerequisite !== undefined) {
      throw nftError(
        "Confirmed NFT collection SEED prerequisite is not reflected on chain",
        "NFT_SEED_ALLOWANCE_NOT_UPDATED",
        409
      );
    }

    const observedAt = this.now();
    const expiresAt = calculateNftIntentExpiry(observedAt, this.dependencies.config.quoteTtlMs);
    const targetRequestDigest = digestCollectionTargetRequest(request);
    if (!allowanceSufficient) {
      const workflowId = seedEvidence?.workflowId ?? this.createWorkflowId();
      const summary: PublicJsonObject = {
        action: "APPROVE_NFT_COLLECTION_SEED",
        walletId: request.walletId,
        owner: context.ownerAddress,
        collectionSymbol: request.symbol,
        name: request.name,
        seedSymbol: request.seedSymbol,
        seedBalance: seedState.balance,
        allowanceBefore: seedState.allowance,
        requiredAllowance: "1",
        allowanceMode: "exact",
        tokenContract: context.multiTokenContract,
        spender: context.collectionContract,
        tokenAdapterContract: context.collectionContract,
        executionChainId: request.chainId,
        issueChainId: request.issueChainId,
        totalSupply: request.totalSupply,
        burnable: request.burnable,
        metadataDigest: request.metadataDigest,
        feeSymbol: request.feeSymbol,
        maxFee: request.maxFee,
        targetRequestDigest,
        workflowId,
        deadline: expiresAt,
        ...(request.purchasePrepareId === undefined
          ? {}
          : { purchasePrepareId: request.purchasePrepareId }),
        ...(seedEvidence === undefined
          ? {}
          : { confirmedSeedEvidence: seedEvidence.evidence }),
        ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
      };
      const snapshot = this.createSnapshot(context, request.chainId, observedAt, expiresAt, {
        simulation: {
          method: "Approve",
          seedSymbol: request.seedSymbol,
          seedBalance: seedState.balance,
          allowanceBefore: seedState.allowance,
          requiredAllowance: "1",
          tokenContract: context.multiTokenContract,
          spender: context.collectionContract,
          executionChainId: request.chainId,
          issueChainId: request.issueChainId,
          targetRequestDigest,
          ...(seedEvidence === undefined
            ? {}
            : { confirmedSeedEvidence: seedEvidence.evidence })
        }
      });
      return await this.persistIntent({
        ownerNyxUserId,
        context,
        chainId: request.chainId,
        operation: "NFT_COLLECTION_CREATE_APPROVE",
        idempotencyKey: request.idempotencyKey,
        toAddress: context.multiTokenContract,
        payload: {
          symbol: request.seedSymbol,
          spender: context.collectionContract,
          amount: "1",
          tokenContract: context.multiTokenContract,
          issueChainId: request.issueChainId
        },
        summary,
        snapshot,
        expiresAt,
        observedAt,
        workflowId,
        workflowStage: "PREREQUISITE",
        assertExisting
      });
    }

    return await this.persistCollectionTarget({
      ownerNyxUserId,
      context,
      request,
      seedState,
      expiresAt,
      observedAt,
      targetRequestDigest,
      ...(seedEvidence === undefined ? {} : { seedEvidence }),
      ...(prerequisite === undefined ? {} : { prerequisite }),
      assertExisting
    });
  }

  async prepareItem(identity: NyxIdentityContext, input: PrepareNftItemInput): Promise<NftIntentPublic> {
    return await this.prepareItemCreate(identity, input);
  }

  async prepareListing(identity: NyxIdentityContext, input: PrepareNftListingInput): Promise<NftIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizeListingRequest(input);
    const assertExisting = (intent: TxIntent): void => this.assertExistingListing(intent, request);
    const existing = await this.findExisting(ownerNyxUserId, request.idempotencyKey, assertExisting);
    if (existing !== undefined) {
      return existing;
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId, request.chainId);
    const prerequisite = await this.resolveConfirmedListingPrerequisite(ownerNyxUserId, request, context);
    const [item, nftToken, paymentToken, listingState, balance] = await Promise.all([
      this.dependencies.reader.getItem({ chainId: request.chainId, symbol: request.symbol }),
      this.readPaymentTokenInfo(request.chainId, request.symbol, context),
      this.readPaymentTokenInfo(request.chainId, request.paymentSymbol, context),
      this.readActiveListingAllowance(request, context),
      this.readTokenBalance(request.chainId, request.symbol, context)
    ]);
    assertNftItemOwner(item, request.chainId, request.symbol, context.ownerAddress);
    const quantityAtomic = decimalToAtomicAmount(request.quantity, nftToken.decimals, "quantity");
    if (BigInt(balance.amount) < BigInt(quantityAtomic)) {
      throw nftError("NFT item quantity is insufficient", "NFT_INSUFFICIENT_QUANTITY", 409);
    }
    const targetAllowanceRaw = addAtomicAmounts(listingState.totalAmount, quantityAtomic, "listing target allowance");
    if (prerequisite !== undefined && prerequisite.targetAllowanceRaw !== targetAllowanceRaw) {
      throw nftError("NFT listing allowance prerequisite no longer matches active listings", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    const allowanceSufficient = BigInt(listingState.allowance) >= BigInt(targetAllowanceRaw);
    if (!allowanceSufficient && prerequisite !== undefined) {
      throw nftError("Confirmed NFT listing allowance prerequisite is not reflected on chain", "NFT_ALLOWANCE_NOT_UPDATED", 409);
    }
    const observedAt = this.now();
    const expiresAt = calculateNftIntentExpiry(observedAt, this.dependencies.config.quoteTtlMs);
    const listingExpiresAt = calculateListingExpiry(observedAt, request.listingDurationSeconds);
    const listingTotal = multiplyDecimalByInteger(request.paymentAmount, request.quantity);
    const paymentRawAmount = decimalToAtomicAmount(request.paymentAmount, paymentToken.decimals, "paymentAmount");
    this.assertPaymentWithinCap(request.paymentSymbol, listingTotal);
    const operation: NftOperationKind = allowanceSufficient ? "NFT_LIST" : "NFT_LIST_APPROVE";
    const workflowId = prerequisite?.workflowId ?? (allowanceSufficient ? undefined : this.createWorkflowId());
    const contractCall = operation === "NFT_LIST"
      ? buildNftListContractCall({
          contract: context.marketContract,
          symbol: request.symbol,
          quantityAtomic,
          paymentSymbol: request.paymentSymbol,
          paymentRawAmount,
          durationMinutes: request.listingDurationSeconds / 60,
          startTime: observedAt.toISOString()
        })
      : buildNftBuyApproveContractCall({
          contract: context.multiTokenContract,
          symbol: request.symbol,
          spender: context.marketContract,
          amount: targetAllowanceRaw
        });
    const summary: PublicJsonObject = {
      action: operation === "NFT_LIST" ? "LIST_NFT" : "APPROVE_NFT_LISTING",
      walletId: request.walletId,
      seller: context.ownerAddress,
      symbol: request.symbol,
      quantity: request.quantity,
      nftDecimals: nftToken.decimals,
      quantityAtomic,
      paymentSymbol: request.paymentSymbol,
      paymentAmount: request.paymentAmount,
      paymentDecimals: paymentToken.decimals,
      paymentRawAmount,
      allowanceBeforeRaw: listingState.allowance,
      activeListingTotalRaw: listingState.totalAmount,
      targetAllowanceRaw,
      listingTotal,
      listingDurationSeconds: request.listingDurationSeconds,
      listingStartTime: observedAt.toISOString(),
      listingExpiresAt,
      marketplaceContract: context.marketContract,
      tokenContract: context.multiTokenContract,
      spender: context.marketContract,
      targetRequestDigest: digestListingTargetRequest(request),
      ...(workflowId === undefined ? {} : { workflowId }),
      ...(request.prerequisitePrepareId === undefined
        ? {}
        : { prerequisitePrepareId: request.prerequisitePrepareId }),
      deadline: expiresAt
    };
    const payload = contractCall;
    const snapshot = this.createSnapshot(context, request.chainId, observedAt, expiresAt, {
      simulation: {
        itemOwner: item.owner,
        balanceRaw: balance.amount,
        listingExpiresAt,
        listingTotal,
        nftDecimals: nftToken.decimals,
        quantityAtomic,
        paymentDecimals: paymentToken.decimals,
        paymentRawAmount,
        allowanceBeforeRaw: listingState.allowance,
        activeListingTotalRaw: listingState.totalAmount,
        targetAllowanceRaw,
        contractCall
      }
    });

    return await this.persistIntent({
      ownerNyxUserId,
      context,
      chainId: request.chainId,
      operation,
      idempotencyKey: request.idempotencyKey,
      toAddress: operation === "NFT_LIST" ? context.marketContract : context.multiTokenContract,
      payload,
      summary,
      snapshot,
      expiresAt,
      observedAt,
      ...(workflowId === undefined ? {} : { workflowId }),
      workflowStage: operation === "NFT_LIST" ? "TARGET" : "PREREQUISITE",
      assertExisting
    });
  }

  async preparePurchase(identity: NyxIdentityContext, input: PrepareNftPurchaseInput): Promise<NftIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizePurchaseRequest(input);
    const assertExisting = (intent: TxIntent): void => this.assertExistingPurchase(intent, request);
    const existing = await this.findExisting(ownerNyxUserId, request.idempotencyKey, assertExisting);
    if (existing !== undefined) {
      return existing;
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId, request.chainId);
    const prerequisite = await this.resolveConfirmedPurchasePrerequisite(ownerNyxUserId, request, context);
    const [observation, nftToken, paymentToken, offerState] = await Promise.all([
      this.readPurchaseObservation(request),
      this.readPaymentTokenInfo(request.chainId, request.symbol, context),
      this.readPaymentTokenInfo(request.chainId, request.paymentSymbol, context),
      this.readTotalOfferAmount(request, context)
    ]);
    if (
      nftToken.decimals !== 0 ||
      observation.market.nftDecimals !== 0 ||
      observation.quote.nftDecimals !== 0 ||
      observation.market.paymentDecimals !== paymentToken.decimals ||
      observation.quote.paymentDecimals !== paymentToken.decimals
    ) {
      throw nftError("Curated NFT purchase requires decimals=0 and matching payment decimals", "NFT_QUOTE_INVALID", 502);
    }
    this.assertPaymentWithinCap(request.paymentSymbol, observation.quote.totalPrice);
    if (compareNftDecimalStrings(observation.quote.totalPrice, request.maxPayment) > 0) {
      throw nftError("NFT purchase exceeds maxPayment", "NFT_PRICE_EXCEEDS_MAX_PAYMENT", 409);
    }
    const unitPriceRaw = decimalToAtomicAmount(observation.quote.unitPrice, paymentToken.decimals, "quote.unitPrice");
    const paymentRawAmount = decimalToAtomicAmount(
      observation.quote.totalPrice,
      paymentToken.decimals,
      "quote.totalPrice"
    );
    if (BigInt(unitPriceRaw) * BigInt(request.quantity) !== BigInt(paymentRawAmount)) {
      throw nftError("NFT quote atomic amount is inconsistent", "NFT_QUOTE_INVALID", 502);
    }
    const targetAllowanceRaw = addAtomicAmounts(offerState.totalAmount, paymentRawAmount, "purchase target allowance");
    const allowanceSufficient = BigInt(offerState.allowance) >= BigInt(targetAllowanceRaw);
    if (prerequisite !== undefined && prerequisite.targetAllowanceRaw !== targetAllowanceRaw) {
      throw nftError("NFT payment prerequisite no longer matches total offers", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    if (!allowanceSufficient && prerequisite !== undefined) {
      throw nftError(
        "Confirmed NFT allowance prerequisite is not reflected on chain",
        "NFT_ALLOWANCE_NOT_UPDATED",
        409
      );
    }

    const operation: NftOperationKind = allowanceSufficient ? "NFT_BUY" : "NFT_BUY_APPROVE";
    const stage = allowanceSufficient ? "TARGET" : "PREREQUISITE";
    const workflowId = prerequisite?.workflowId ?? (allowanceSufficient ? undefined : this.createWorkflowId());
    const observedAt = this.now();
    const summary: PublicJsonObject = {
      action: operation === "NFT_BUY" ? "BUY_NFT" : "APPROVE_NFT_PAYMENT",
      walletId: request.walletId,
      buyer: context.ownerAddress,
      seller: observation.quote.seller,
      symbol: request.symbol,
      listingId: request.listingId,
      quantity: request.quantity,
      nftDecimals: nftToken.decimals,
      paymentSymbol: request.paymentSymbol,
      unitPrice: observation.quote.unitPrice,
      paymentAmount: observation.quote.totalPrice,
      paymentDecimals: paymentToken.decimals,
      unitPriceRaw,
      paymentRawAmount,
      maxPayment: request.maxPayment,
      listingExpiry: observation.quote.expiresAt,
      listingStartTime: observation.market.startTime,
      allowanceBeforeRaw: offerState.allowance,
      totalOfferAmountRaw: offerState.totalAmount,
      targetAllowanceRaw,
      allowanceMode: "exact",
      marketplaceContract: context.marketContract,
      tokenContract: context.multiTokenContract,
      spender: context.marketContract,
      targetRequestDigest: digestPurchaseTargetRequest(request),
      deadline: observation.expiresAt,
      ...(workflowId === undefined ? {} : { workflowId }),
      ...(request.prerequisitePrepareId === undefined
        ? {}
        : { prerequisitePrepareId: request.prerequisitePrepareId })
    };
    const payload = operation === "NFT_BUY_APPROVE"
      ? buildNftBuyApproveContractCall({
          contract: context.multiTokenContract,
          symbol: request.paymentSymbol,
          spender: context.marketContract,
          amount: targetAllowanceRaw
        })
      : buildNftBuyContractCall({
          contract: context.marketContract,
          symbol: request.symbol,
          seller: observation.quote.seller,
          quantity: "1",
          paymentSymbol: request.paymentSymbol,
          unitPriceRaw,
          listingStartTime: observation.market.startTime
        });
    const snapshot = this.createSnapshot(
      context,
      request.chainId,
      observedAt,
      observation.expiresAt,
      {
        quote: {
          symbol: observation.quote.symbol,
          quantity: observation.quote.quantity,
          paymentSymbol: observation.quote.paymentSymbol,
          unitPrice: observation.quote.unitPrice,
          totalPrice: observation.quote.totalPrice,
          listingId: observation.quote.listingId,
          seller: observation.quote.seller,
          startTime: observation.quote.startTime,
          nftDecimals: observation.quote.nftDecimals,
          paymentDecimals: observation.quote.paymentDecimals,
          observedAt: observation.quote.observedAt,
          expiresAt: observation.quote.expiresAt
        },
        simulation: {
          listingStatus: observation.market.status,
          listedQuantity: observation.market.quantity,
          allowanceBeforeRaw: offerState.allowance,
          totalOfferAmountRaw: offerState.totalAmount,
          targetAllowanceRaw,
          allowanceMode: "exact",
          nftDecimals: nftToken.decimals,
          paymentDecimals: paymentToken.decimals,
          unitPriceRaw,
          paymentRawAmount,
          listingStartTime: observation.market.startTime,
          contractCall: payload
        }
      }
    );

    return await this.persistIntent({
      ownerNyxUserId,
      context,
      chainId: request.chainId,
      operation,
      idempotencyKey: request.idempotencyKey,
      toAddress: operation === "NFT_BUY_APPROVE" ? context.multiTokenContract : context.marketContract,
      payload,
      summary,
      snapshot,
      expiresAt: observation.expiresAt,
      observedAt,
      ...(workflowId === undefined ? {} : { workflowId }),
      workflowStage: stage,
      assertExisting
    });
  }

  async prepareTransfer(identity: NyxIdentityContext, input: PrepareNftTransferInput): Promise<NftIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizeTransferRequest(input);
    const assertExisting = (intent: TxIntent): void => this.assertExistingTransfer(intent, request);
    const existing = await this.findExisting(ownerNyxUserId, request.idempotencyKey, assertExisting);
    if (existing !== undefined) {
      return existing;
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId, request.chainId);
    const recipient = resolveAddress(request.recipient, request.chainId, "recipient");
    const item = await this.dependencies.reader.getItem({ chainId: request.chainId, symbol: request.symbol });
    assertOwnedItem(item, request.chainId, request.symbol, context.ownerAddress, request.quantity);
    const observedAt = this.now();
    const expiresAt = calculateNftIntentExpiry(observedAt, this.dependencies.config.quoteTtlMs);
    const summary: PublicJsonObject = {
      action: "TRANSFER_NFT",
      walletId: request.walletId,
      owner: context.ownerAddress,
      recipient,
      symbol: request.symbol,
      quantity: request.quantity,
      nftContract: context.multiTokenContract,
      contractMethod: "Transfer",
      deadline: expiresAt
    };
    const contractCall = buildNftTransferContractCall({
      contract: context.multiTokenContract,
      symbol: request.symbol,
      recipient,
      amount: request.quantity
    });
    const snapshot = this.createSnapshot(context, request.chainId, observedAt, expiresAt, {
      simulation: {
        itemOwner: item.owner,
        availableSupply: normalizeNftQuantity(item.supply, "item.supply"),
        recipient,
        contractCall
      }
    });

    return await this.persistIntent({
      ownerNyxUserId,
      context,
      chainId: request.chainId,
      operation: "NFT_TRANSFER",
      idempotencyKey: request.idempotencyKey,
      toAddress: context.multiTokenContract,
      payload: contractCall,
      summary,
      snapshot,
      expiresAt,
      observedAt,
      assertExisting
    });
  }

  async sendCollection(identity: NyxIdentityContext, input: SendNftInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input, ["NFT_COLLECTION_CREATE_APPROVE", "NFT_COLLECTION_CREATE"]);
  }

  async sendCollectionSeedPurchase(
    identity: NyxIdentityContext,
    input: SendNftInput
  ): Promise<DispatchPublicResult> {
    return await this.send(identity, input, ["NFT_SEED_PAYMENT_APPROVE", "TOKEN_SEED_PURCHASE"]);
  }

  async sendItem(identity: NyxIdentityContext, input: SendNftInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input, ["NFT_ITEM_CREATE"]);
  }

  async sendListing(identity: NyxIdentityContext, input: SendNftInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input, ["NFT_LIST_APPROVE", "NFT_LIST"]);
  }

  async sendPurchase(identity: NyxIdentityContext, input: SendNftInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input, ["NFT_BUY_APPROVE", "NFT_BUY"]);
  }

  async sendTransfer(identity: NyxIdentityContext, input: SendNftInput): Promise<DispatchPublicResult> {
    return await this.send(identity, input, ["NFT_TRANSFER"]);
  }

  private async prepareItemCreate(
    identity: NyxIdentityContext,
    input: PrepareNftItemInput
  ): Promise<NftIntentPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const request = this.normalizeItemRequest(input);
    const assertExisting = (intent: TxIntent): void => this.assertExistingItem(intent, request);
    const existing = await this.findExisting(ownerNyxUserId, request.idempotencyKey, assertExisting);
    if (existing !== undefined) {
      return existing;
    }

    const context = await this.resolveWriteContext(ownerNyxUserId, request.walletId, request.chainId);
    const collectionSyncEvidence = await this.resolveMissionCollectionSync(request, context);
    const observedAt = this.now();
    const expiresAt = calculateNftIntentExpiry(observedAt, this.dependencies.config.quoteTtlMs);
    const workflowPayload: PublicJsonObject = {
      symbol: request.symbol,
      name: request.name,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      issueChainId: request.issueChainId,
      totalSupply: request.totalSupply,
      burnable: request.burnable,
      metadata: request.metadata,
      parentSymbol: request.parentSymbol
    };
    const createInput: PublicJsonObject = {
      symbol: request.symbol,
      tokenName: request.name,
      totalSupply: request.totalSupply,
      decimals: 0,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      isBurnable: request.burnable,
      issueChainId: numericChainIds[request.issueChainId],
      externalInfo: { value: request.metadata }
    };
    const executionPolicy: PublicJsonObject = {
      fee: { symbol: request.feeSymbol, maxAmount: request.maxFee },
      deadline: expiresAt
    };
    const payload: PublicJsonObject = {
      symbol: request.symbol,
      name: request.name,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      issueChainId: request.issueChainId,
      totalSupply: request.totalSupply,
      burnable: request.burnable,
      nftContract: context.multiTokenContract,
      parentSymbol: request.parentSymbol,
      metadata: {
        metadataDigest: request.metadataDigest,
        workflowPayload,
        executionPolicy,
        createInput
      },
      ...(collectionSyncEvidence === undefined ? {} : { collectionSyncEvidence }),
      ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
    };
    const summary: PublicJsonObject = {
      action: "CREATE_NFT_ITEM",
      walletId: request.walletId,
      symbol: request.symbol,
      name: request.name,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      issueChainId: request.issueChainId,
      totalSupply: request.totalSupply,
      burnable: request.burnable,
      metadataDigest: request.metadataDigest,
      nftContract: context.multiTokenContract,
      feeSymbol: request.feeSymbol,
      maxFee: request.maxFee,
      deadline: expiresAt,
      createInput,
      executionPolicy,
      parentSymbol: request.parentSymbol,
      ...(collectionSyncEvidence === undefined ? {} : { collectionSyncEvidence }),
      ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
    };
    const snapshot = this.createSnapshot(context, request.chainId, observedAt, expiresAt, {
      simulation: {
        symbol: request.symbol,
        issueChainId: request.issueChainId,
        totalSupply: request.totalSupply,
        burnable: request.burnable,
        metadataDigest: request.metadataDigest,
        contract: context.multiTokenContract,
        method: "Create",
        workflowPayload,
        createInput,
        executionPolicy,
        ...(collectionSyncEvidence === undefined ? {} : { collectionSyncEvidence }),
        ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
      }
    });

    return await this.persistIntent({
      ownerNyxUserId,
      context,
      chainId: request.chainId,
      operation: "NFT_ITEM_CREATE",
      idempotencyKey: request.idempotencyKey,
      toAddress: context.multiTokenContract,
      payload,
      summary,
      snapshot,
      expiresAt,
      observedAt,
      assertExisting
    });
  }

  private async persistCollectionTarget(input: {
    ownerNyxUserId: string;
    context: NftWriteContext;
    request: NormalizedCollectionRequest;
    seedState: CollectionSeedState;
    expiresAt: string;
    observedAt: Date;
    targetRequestDigest: string;
    seedEvidence?: ResolvedSeedEvidence;
    prerequisite?: { prepareId: string; workflowId: string };
    assertExisting: ExistingRequestAssertion;
  }): Promise<NftIntentPublic> {
    const { context, request } = input;
    const workflowId = input.prerequisite?.workflowId ?? input.seedEvidence?.workflowId;
    if (workflowId !== undefined) {
      const recovered = await this.findCollectionTargetByWorkflow(
        input.ownerNyxUserId,
        workflowId,
        input.assertExisting
      );
      if (recovered !== undefined) {
        return recovered;
      }
    }
    const workflowPayload: PublicJsonObject = {
      symbol: request.symbol,
      name: request.name,
      seedSymbol: request.seedSymbol,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      issueChainId: request.issueChainId,
      totalSupply: request.totalSupply,
      burnable: request.burnable,
      metadata: request.metadata
    };
    const createInput = buildTokenAdapterCreateInput({
      symbol: request.symbol,
      tokenName: request.name,
      seedSymbol: request.seedSymbol,
      totalSupply: request.totalSupply,
      issuer: context.ownerAddress,
      isBurnable: request.burnable,
      issueChainId: numericChainIds[request.issueChainId],
      owner: context.ownerAddress,
      imageUri: request.metadata.image ?? ""
    });
    const executionPolicy: PublicJsonObject = {
      fee: { symbol: request.feeSymbol, maxAmount: request.maxFee },
      deadline: input.expiresAt
    };
    const payload: PublicJsonObject = {
      symbol: request.symbol,
      name: request.name,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      issueChainId: request.issueChainId,
      totalSupply: request.totalSupply,
      burnable: request.burnable,
      tokenAdapterContract: context.collectionContract,
      metadata: {
        metadataDigest: request.metadataDigest,
        workflowPayload,
        executionPolicy,
        createInput
      },
      ...(input.seedEvidence === undefined
        ? {}
        : { confirmedSeedEvidence: input.seedEvidence.evidence }),
      ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
    };
    const summary: PublicJsonObject = {
      action: "CREATE_NFT_COLLECTION",
      walletId: request.walletId,
      symbol: request.symbol,
      name: request.name,
      seedSymbol: request.seedSymbol,
      owner: context.ownerAddress,
      issuer: context.ownerAddress,
      executionChainId: request.chainId,
      issueChainId: request.issueChainId,
      totalSupply: request.totalSupply,
      burnable: request.burnable,
      metadataDigest: request.metadataDigest,
      tokenAdapterContract: context.collectionContract,
      multiTokenContract: context.multiTokenContract,
      tokenContract: context.multiTokenContract,
      spender: context.collectionContract,
      allowanceBefore: input.seedState.allowance,
      requiredAllowance: "1",
      feeSymbol: request.feeSymbol,
      maxFee: request.maxFee,
      targetRequestDigest: input.targetRequestDigest,
      deadline: input.expiresAt,
      createInput,
      executionPolicy,
      ...(request.purchasePrepareId === undefined
        ? {}
        : { purchasePrepareId: request.purchasePrepareId }),
      ...(input.seedEvidence === undefined
        ? {}
        : { confirmedSeedEvidence: input.seedEvidence.evidence }),
      ...(workflowId === undefined ? {} : { workflowId }),
      ...(input.prerequisite === undefined
        ? {}
        : { prerequisitePrepareId: input.prerequisite.prepareId }),
      ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
    };
    const snapshot = this.createSnapshot(context, request.chainId, input.observedAt, input.expiresAt, {
      simulation: {
        method: "CreateToken",
        contract: context.collectionContract,
        executionChainId: request.chainId,
        issueChainId: request.issueChainId,
        targetRequestDigest: input.targetRequestDigest,
        seedSymbol: request.seedSymbol,
        seedBalance: input.seedState.balance,
        allowanceBefore: input.seedState.allowance,
        requiredAllowance: "1",
        tokenContract: context.multiTokenContract,
        spender: context.collectionContract,
        metadataDigest: request.metadataDigest,
        workflowPayload,
        createInput,
        executionPolicy,
        ...(input.seedEvidence === undefined
          ? {}
          : { confirmedSeedEvidence: input.seedEvidence.evidence })
      }
    });

    return await this.persistIntent({
      ownerNyxUserId: input.ownerNyxUserId,
      context,
      chainId: request.chainId,
      operation: "NFT_COLLECTION_CREATE",
      idempotencyKey: request.idempotencyKey,
      toAddress: context.collectionContract,
      payload,
      summary,
      snapshot,
      expiresAt: input.expiresAt,
      observedAt: input.observedAt,
      ...(workflowId === undefined ? {} : { workflowId }),
      workflowStage: "TARGET",
      assertExisting: input.assertExisting
    });
  }

  private async send(
    identity: NyxIdentityContext,
    input: SendNftInput,
    allowedOperations: readonly NftDispatchOperation[]
  ): Promise<DispatchPublicResult> {
    const ownerNyxUserId = requireOwner(identity);
    const prepareId = normalizeIdentifier(input.prepareId, "prepareId");
    const intent = await this.dependencies.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);
    if (intent === undefined) {
      throw nftError("NFT prepared transaction was not found", "NFT_PREPARE_NOT_FOUND", 404);
    }
    if (!allowedOperations.includes(intent.operation as NftDispatchOperation)) {
      throw nftError("Send route does not match the prepared NFT operation", "UNSUPPORTED_OPERATION", 400);
    }
    const operation = intent.operation as NftDispatchOperation;
    const terminal = toTerminalResult(intent);
    if (terminal !== undefined) {
      return terminal;
    }
    if (intent.status === "EXPIRED" || Date.parse(intent.expiresAt) <= this.now().getTime()) {
      throw nftError("NFT prepared transaction has expired", "NFT_INTENT_EXPIRED", 410);
    }
    assertSendStatus(intent.status);
    const context = operation === "NFT_SEED_PAYMENT_APPROVE" || operation === "TOKEN_SEED_PURCHASE"
      ? await this.resolveNftSeedWriteContext(ownerNyxUserId, intent.walletId)
      : await this.resolveWriteContext(ownerNyxUserId, intent.walletId, intent.chainId);
    const expectedTarget = targetForOperation(operation, context);
    if (intent.fromAddress !== context.ownerAddress || intent.toAddress !== expectedTarget) {
      throw nftError("NFT intent wallet or target does not match current policy", "NFT_INTENT_INVALID", 409);
    }
    const metadata = assertDomainMetadata(intent);
    this.assertSnapshotContracts(metadata.providerSnapshotJson, context, operation);
    assertNftExpiryBinding(intent, metadata);
    assertNftCreateInputBinding(intent, metadata, context);
    assertNftContractCallBinding(intent, metadata, context);
    return await this.dependencies.sender.dispatch(ownerNyxUserId, prepareId, operation);
  }

  private normalizeSeedPurchaseRequest(
    input: PrepareNftSeedPurchaseInput
  ): NormalizedSeedPurchaseRequest {
    if (input.chainId !== "AELF" || input.assetType !== "NFT_COLLECTION") {
      throw nftError("NFT collection SEED purchase requires AELF/NFT_COLLECTION", "NFT_SEED_INVALID_INPUT", 400);
    }
    if (input.symbol !== "NYXART-0" && input.symbol !== "NYXARTA-0") {
      throw nftError("NFT collection symbol is outside the reviewed fallback set", "NFT_SEED_INVALID_SYMBOL", 400);
    }
    const quoteDigest = normalizeText(input.quoteDigest, "quoteDigest", 64);
    if (!/^[a-f0-9]{64}$/u.test(quoteDigest)) {
      throw nftError("quoteDigest must be a lowercase SHA-256 digest", "NFT_SEED_INVALID_INPUT", 400);
    }
    if (typeof input.issuedQuote !== "object" || input.issuedQuote === null) {
      throw nftError("issuedQuote is required", "NFT_SEED_INVALID_INPUT", 400);
    }
    const issuedQuote = validateNftSeedQuote(
      input.issuedQuote,
      input.symbol,
      this.now(),
      this.nftSeedQuoteTtlMs()
    );
    if (issuedQuote.quoteDigest !== quoteDigest) {
      throw nftError("issuedQuote does not match quoteDigest", "NFT_SEED_QUOTE_MISMATCH", 409);
    }
    const request: NormalizedSeedPurchaseRequest = {
      walletId: normalizeIdentifier(input.walletId, "walletId"),
      chainId: "AELF",
      symbol: input.symbol,
      assetType: "NFT_COLLECTION",
      issueTo: normalizeText(input.issueTo, "issueTo", 160),
      maxPrice: normalizePositiveDecimal(input.maxPrice, "maxPrice"),
      quoteDigest,
      issuedQuote,
      idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
    };
    if (input.prerequisitePrepareId !== undefined) {
      request.prerequisitePrepareId = normalizeIdentifier(input.prerequisitePrepareId, "prerequisitePrepareId");
    }
    return request;
  }

  private normalizeCreateRequest(
    input: PrepareNftCollectionInput | PrepareNftItemInput,
    operation: "NFT_COLLECTION_CREATE" | "NFT_ITEM_CREATE"
  ): NormalizedCreateRequest {
    const chainId = normalizeChainId(input.chainId);
    const metadata = normalizeNftMetadata(input.metadata ?? {}, this.dependencies.config.maxMetadataBytes);
    const feeSymbol = normalizeTokenSymbol(input.feeSymbol, "feeSymbol");
    const maxFee = normalizePositiveDecimal(input.maxFee, "maxFee");
    this.assertPaymentWithinCap(feeSymbol, maxFee);
    const request: NormalizedCreateRequest = {
      walletId: normalizeIdentifier(input.walletId, "walletId"),
      chainId,
      issueChainId: operation === "NFT_COLLECTION_CREATE"
        ? normalizeChainId((input as PrepareNftCollectionInput).issueChainId)
        : chainId,
      symbol: operation === "NFT_COLLECTION_CREATE"
        ? normalizeNftCollectionSymbol(input.symbol, this.dependencies.config.allowedSymbolPrefixes)
        : normalizeNftItemSymbol(input.symbol, this.dependencies.config.allowedSymbolPrefixes),
      name: normalizeText(input.name, "name", 128),
      totalSupply: assertNftSupplyWithinLimit(input.totalSupply, this.dependencies.config.maxSupply),
      burnable: normalizeBoolean(input.burnable, "burnable"),
      metadata,
      metadataDigest: digestNftMetadata(metadata),
      feeSymbol,
      maxFee,
      idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
    };
    if (input.royaltyBps !== undefined) {
      request.royaltyBps = normalizeNftRoyaltyBps(input.royaltyBps, this.dependencies.config.maxRoyaltyBps);
    }
    if (operation === "NFT_COLLECTION_CREATE") {
      if (!("seedSymbol" in input)) {
        throw nftError("seedSymbol is required", "NFT_INVALID_SEED", 400);
      }
      request.seedSymbol = normalizeSeedSymbol(input.seedSymbol);
    } else {
      if (!("parentSymbol" in input)) {
        throw nftError("parentSymbol is required", "NFT_INVALID_SYMBOL", 400);
      }
      request.parentSymbol = normalizeNftCollectionSymbol(
        input.parentSymbol,
        this.dependencies.config.allowedSymbolPrefixes
      );
      if (symbolPrefix(request.parentSymbol) !== symbolPrefix(request.symbol)) {
        throw nftError("NFT item and parent collection prefixes must match", "NFT_INVALID_SYMBOL", 400);
      }
    }
    return request;
  }

  private normalizeCollectionRequest(input: PrepareNftCollectionInput): NormalizedCollectionRequest {
    const request = this.normalizeCreateRequest(input, "NFT_COLLECTION_CREATE");
    if (request.seedSymbol === undefined) {
      throw nftError("NFT collection request is incomplete", "NFT_INVALID_INPUT", 400);
    }
    if (input.purchasePrepareId !== undefined) {
      request.purchasePrepareId = normalizeIdentifier(input.purchasePrepareId, "purchasePrepareId");
    }
    if (input.prerequisitePrepareId !== undefined) {
      request.prerequisitePrepareId = normalizeIdentifier(
        input.prerequisitePrepareId,
        "prerequisitePrepareId"
      );
    }
    if (isMissionNftCollectionSymbol(request.symbol)) {
      if (request.chainId !== "tDVV") {
        throw nftError(
          "Mission NFT collection execution requires tDVV",
          "NFT_COLLECTION_EXECUTION_CHAIN_INVALID",
          409
        );
      }
      if (request.purchasePrepareId === undefined) {
        throw nftError(
          "Mission NFT collection creation requires confirmed SEED purchase evidence",
          "NFT_SEED_EVIDENCE_REQUIRED",
          400
        );
      }
      if (request.issueChainId !== "tDVV" || request.totalSupply !== "1") {
        throw nftError(
          "Mission NFT collection requires tDVV issue chain and total supply 1",
          "NFT_COLLECTION_POLICY_MISMATCH",
          409
        );
      }
    } else if (request.chainId !== "AELF") {
      throw nftError(
        "Non-mission NFT collection execution requires AELF",
        "NFT_COLLECTION_EXECUTION_CHAIN_INVALID",
        400
      );
    } else if (request.purchasePrepareId !== undefined) {
      throw nftError(
        "Confirmed NFT SEED purchase evidence is limited to the reviewed mission symbols",
        "NFT_SEED_EVIDENCE_MISMATCH",
        409
      );
    }
    return request as NormalizedCollectionRequest;
  }

  private normalizeItemRequest(input: PrepareNftItemInput): NormalizedItemRequest {
    const request = this.normalizeCreateRequest(input, "NFT_ITEM_CREATE");
    if (request.parentSymbol === undefined) {
      throw nftError("parentSymbol is required", "NFT_INVALID_SYMBOL", 400);
    }
    if (isMissionNftCollectionSymbol(request.parentSymbol)) {
      if (request.chainId !== "tDVV" || request.totalSupply !== "10000") {
        throw nftError(
          "Mission NFT item creation requires synchronized tDVV collection state and total supply 10000",
          "NFT_COLLECTION_SYNC_MISMATCH",
          409
        );
      }
    }
    return request as NormalizedItemRequest;
  }

  private normalizeListingRequest(input: PrepareNftListingInput): NormalizedListingRequest {
    const paymentSymbol = normalizeTokenSymbol(input.paymentSymbol, "paymentSymbol");
    const paymentAmount = normalizePositiveDecimal(input.paymentAmount, "paymentAmount");
    const request: NormalizedListingRequest = {
      walletId: normalizeIdentifier(input.walletId, "walletId"),
      chainId: normalizeChainId(input.chainId),
      symbol: normalizeNftItemSymbol(input.symbol, this.dependencies.config.allowedSymbolPrefixes),
      quantity: normalizePositiveDecimal(input.quantity, "quantity"),
      paymentSymbol,
      paymentAmount,
      listingDurationSeconds: normalizeListingDuration(input.listingDurationSeconds),
      idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
    };
    if (input.prerequisitePrepareId !== undefined) {
      request.prerequisitePrepareId = normalizeIdentifier(input.prerequisitePrepareId, "prerequisitePrepareId");
    }
    return request;
  }

  private normalizePurchaseRequest(input: PrepareNftPurchaseInput): NormalizedPurchaseRequest {
    const paymentSymbol = normalizeTokenSymbol(input.paymentSymbol, "paymentSymbol");
    const maxPayment = normalizePositiveDecimal(input.maxPayment, "maxPayment");
    this.assertPaymentWithinCap(paymentSymbol, maxPayment);
    const request: NormalizedPurchaseRequest = {
      walletId: normalizeIdentifier(input.walletId, "walletId"),
      chainId: normalizeChainId(input.chainId),
      symbol: normalizeNftItemSymbol(input.symbol, this.dependencies.config.allowedSymbolPrefixes),
      listingId: normalizeIdentifier(input.listingId, "listingId"),
      quantity: normalizeNftQuantity(input.quantity, "quantity"),
      paymentSymbol,
      maxPayment,
      idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
    };
    if (input.prerequisitePrepareId !== undefined) {
      request.prerequisitePrepareId = normalizeIdentifier(input.prerequisitePrepareId, "prerequisitePrepareId");
    }
    if (request.quantity !== "1") {
      throw nftError("Curated NFT purchase quantity must be 1", "NFT_INVALID_QUANTITY", 400);
    }
    return request;
  }

  private normalizeTransferRequest(input: PrepareNftTransferInput): NormalizedTransferRequest {
    return {
      walletId: normalizeIdentifier(input.walletId, "walletId"),
      chainId: normalizeChainId(input.chainId),
      symbol: normalizeNftItemSymbol(input.symbol, this.dependencies.config.allowedSymbolPrefixes),
      quantity: normalizeNftQuantity(input.quantity, "quantity"),
      recipient: normalizeText(input.recipient, "recipient", 160),
      idempotencyKey: normalizePrepareIdempotencyKey(input.idempotencyKey)
    };
  }

  private async resolveWriteContext(
    ownerNyxUserId: string,
    walletId: string,
    chainId: ChainId
  ): Promise<NftWriteContext> {
    const chainConfig = this.dependencies.config.chains[chainId];
    if (!this.dependencies.config.enabled || !chainConfig.writeEnabled) {
      throw nftError("NFT writes are disabled for this chain", "NFT_WRITE_DISABLED", 503, true);
    }
    const wallet = await this.dependencies.walletRepository.getByOwner(ownerNyxUserId, walletId);
    if (wallet === undefined) {
      throw nftError("Wallet was not found for NyxID owner", "WALLET_NOT_FOUND", 404);
    }
    if (wallet.walletType !== "EOA") {
      throw nftError("NFT writes require an EOA wallet", "UNSUPPORTED_WALLET_TYPE", 409);
    }
    const contracts = chainConfig.contracts;
    if (contracts === undefined) {
      throw nftError("NFT write contracts are unavailable", "NFT_WRITE_NOT_READY", 503, true);
    }
    const rawAddress = chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
    try {
      return {
        wallet,
        ownerAddress: resolveAelfAddressForChain(rawAddress ?? wallet.baseAddress, chainId).address,
        collectionContract: resolveAelfAddressForChain(contracts.collection, chainId).address,
        multiTokenContract: resolveAelfAddressForChain(contracts.multiToken, chainId).address,
        marketContract: resolveAelfAddressForChain(contracts.market, chainId).address,
        ...(chainId !== "AELF" || this.dependencies.config.token?.chains.AELF.contracts === undefined
          ? {}
          : {
              symbolRegister: resolveAelfAddressForChain(
                this.dependencies.config.token.chains.AELF.contracts.symbolRegister,
                "AELF"
              ).address
            })
      };
    } catch {
      throw nftError("NFT write address configuration is invalid", "NFT_WRITE_NOT_READY", 503, true);
    }
  }

  private async resolveNftSeedWriteContext(
    ownerNyxUserId: string,
    walletId: string
  ): Promise<NftWriteContext> {
    const chainConfig = this.dependencies.config.token?.chains.AELF;
    if (!this.dependencies.config.enabled || chainConfig?.writeEnabled !== true) {
      throw nftError("NFT SEED writes are disabled", "NFT_SEED_WRITE_DISABLED", 503, true);
    }
    const contracts = chainConfig.contracts;
    if (contracts === undefined) {
      throw nftError("NFT SEED contracts are unavailable", "NFT_SEED_WRITE_NOT_READY", 503, true);
    }
    const wallet = await this.dependencies.walletRepository.getByOwner(ownerNyxUserId, walletId);
    if (wallet === undefined) {
      throw nftError("Wallet was not found for NyxID owner", "WALLET_NOT_FOUND", 404);
    }
    if (wallet.walletType !== "EOA") {
      throw nftError("NFT writes require an EOA wallet", "UNSUPPORTED_WALLET_TYPE", 409);
    }
    try {
      const tokenAdapter = resolveAelfAddressForChain(contracts.tokenAdapter, "AELF").address;
      return {
        wallet,
        ownerAddress: resolveAelfAddressForChain(wallet.aelfAddress ?? wallet.baseAddress, "AELF").address,
        collectionContract: tokenAdapter,
        multiTokenContract: resolveAelfAddressForChain(contracts.multiToken, "AELF").address,
        marketContract: tokenAdapter,
        symbolRegister: resolveAelfAddressForChain(contracts.symbolRegister, "AELF").address
      };
    } catch {
      throw nftError("NFT SEED address configuration is invalid", "NFT_SEED_WRITE_NOT_READY", 503, true);
    }
  }

  private async readPurchaseObservation(request: NormalizedPurchaseRequest): Promise<PurchaseObservation> {
    const [market, quote] = await Promise.all([
      this.dependencies.reader.getMarketDetail({ chainId: request.chainId, symbol: request.symbol }),
      this.dependencies.reader.getPriceQuote({
        chainId: request.chainId,
        symbol: request.symbol,
        quantity: request.quantity,
        paymentSymbol: request.paymentSymbol
      })
    ]);
    assertBoundMarket(market, request);
    assertBoundPurchaseQuote(quote, market, request, this.now());
    return {
      market,
      quote,
      expiresAt: calculateNftIntentExpiry(this.now(), this.dependencies.config.quoteTtlMs, quote.expiresAt)
    };
  }

  private async readAllowance(
    request: NormalizedPurchaseRequest,
    context: NftWriteContext
  ): Promise<NftPaymentAllowanceResult> {
    const expected: NftPaymentAllowanceInput = {
      chainId: request.chainId,
      owner: context.ownerAddress,
      spender: context.marketContract,
      paymentSymbol: request.paymentSymbol,
      tokenContract: context.multiTokenContract
    };
    const allowance = await this.dependencies.allowanceReader.getAllowance(expected);
    if (
      allowance.chainId !== expected.chainId ||
      allowance.owner !== expected.owner ||
      allowance.spender !== expected.spender ||
      allowance.paymentSymbol !== expected.paymentSymbol ||
      allowance.tokenContract !== expected.tokenContract
    ) {
      throw nftError("NFT allowance response does not match the request", "NFT_ALLOWANCE_INVALID", 502);
    }
    return { ...allowance, amount: normalizeAtomicProviderAmount(allowance.amount, "allowance", true) };
  }

  private async readSeedPaymentAllowance(context: NftWriteContext): Promise<NftPaymentAllowanceResult> {
    if (context.symbolRegister === undefined) {
      throw nftError("NFT SEED symbol register is unavailable", "NFT_SEED_WRITE_NOT_READY", 503, true);
    }
    const expected: NftPaymentAllowanceInput = {
      chainId: "AELF",
      owner: context.ownerAddress,
      spender: context.symbolRegister,
      paymentSymbol: "ELF",
      tokenContract: context.multiTokenContract
    };
    const allowance = await this.dependencies.allowanceReader.getAllowance(expected);
    if (
      allowance.chainId !== expected.chainId ||
      allowance.owner !== expected.owner ||
      allowance.spender !== expected.spender ||
      allowance.paymentSymbol !== expected.paymentSymbol ||
      allowance.tokenContract !== expected.tokenContract
    ) {
      throw nftError("NFT SEED allowance response does not match the request", "NFT_ALLOWANCE_INVALID", 502);
    }
    return { ...allowance, amount: normalizeAtomicProviderAmount(allowance.amount, "allowance", true) };
  }

  private async readPaymentTokenInfo(
    chainId: ChainId,
    symbol: string,
    context: NftWriteContext
  ): Promise<NftPaymentTokenInfoResult> {
    const expected: NftPaymentTokenInfoInput = {
      chainId,
      symbol,
      tokenContract: context.multiTokenContract
    };
    const token = await this.dependencies.allowanceReader.getTokenInfo(expected);
    if (
      token.chainId !== expected.chainId ||
      token.symbol !== expected.symbol ||
      token.tokenContract !== expected.tokenContract ||
      !Number.isSafeInteger(token.decimals) ||
      token.decimals < 0 ||
      token.decimals > 18
    ) {
      throw nftError("NFT payment token response does not match the request", "NFT_TOKEN_INFO_INVALID", 502);
    }
    return token;
  }

  private async readTokenBalance(
    chainId: ChainId,
    symbol: string,
    context: NftWriteContext
  ): Promise<NftTokenBalanceResult> {
    const expected: NftTokenBalanceInput = {
      chainId,
      owner: context.ownerAddress,
      symbol,
      tokenContract: context.multiTokenContract
    };
    const balance = await this.dependencies.allowanceReader.getBalance(expected);
    if (
      balance.chainId !== expected.chainId ||
      balance.owner !== expected.owner ||
      balance.symbol !== expected.symbol ||
      balance.tokenContract !== expected.tokenContract
    ) {
      throw nftError("NFT balance response does not match the request", "NFT_PROVIDER_INVALID_RESPONSE", 502);
    }
    return { ...balance, amount: normalizeAtomicProviderAmount(balance.amount, "NFT balance", true) };
  }

  private async readActiveListingAllowance(
    request: NormalizedListingRequest,
    context: NftWriteContext
  ): Promise<EforestActiveListingAllowance> {
    const expected = { chainId: request.chainId, symbol: request.symbol, owner: context.ownerAddress };
    const state = await this.dependencies.reader.getActiveListingAllowance(expected);
    if (state.chainId !== expected.chainId || state.symbol !== expected.symbol || state.owner !== expected.owner) {
      throw nftError("NFT active listing response does not match the request", "NFT_PROVIDER_INVALID_RESPONSE", 502);
    }
    return {
      ...state,
      allowance: normalizeAtomicProviderAmount(state.allowance, "listing allowance", true),
      totalAmount: normalizeAtomicProviderAmount(state.totalAmount, "active listing total", true)
    };
  }

  private async readTotalOfferAmount(
    request: NormalizedPurchaseRequest,
    context: NftWriteContext
  ): Promise<EforestTotalOfferAmount> {
    const expected = {
      chainId: request.chainId,
      buyer: context.ownerAddress,
      paymentSymbol: request.paymentSymbol
    };
    const state = await this.dependencies.reader.getTotalOfferAmount(expected);
    if (
      state.chainId !== expected.chainId ||
      state.buyer !== expected.buyer ||
      state.paymentSymbol !== expected.paymentSymbol
    ) {
      throw nftError("NFT total offer response does not match the request", "NFT_PROVIDER_INVALID_RESPONSE", 502);
    }
    return {
      ...state,
      allowance: normalizeAtomicProviderAmount(state.allowance, "offer allowance", true),
      totalAmount: normalizeAtomicProviderAmount(state.totalAmount, "total offer amount", true)
    };
  }

  private async resolveConfirmedListingPrerequisite(
    ownerNyxUserId: string,
    request: NormalizedListingRequest,
    context: NftWriteContext
  ): Promise<{ prepareId: string; workflowId: string; targetAllowanceRaw: string } | undefined> {
    if (request.prerequisitePrepareId === undefined) {
      return undefined;
    }
    const prerequisite = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      request.prerequisitePrepareId
    );
    if (prerequisite === undefined || prerequisite.operation !== "NFT_LIST_APPROVE") {
      throw nftError("NFT listing allowance prerequisite was not found", "NFT_PREREQUISITE_NOT_FOUND", 404);
    }
    if (Date.parse(prerequisite.expiresAt) <= this.now().getTime()) {
      throw nftError("NFT listing allowance prerequisite has expired", "NFT_PREREQUISITE_EXPIRED", 410);
    }
    if (prerequisite.status !== "CONFIRMED") {
      throw nftError("NFT listing allowance prerequisite must be confirmed", "NFT_PREREQUISITE_NOT_CONFIRMED", 409);
    }
    if (
      prerequisite.walletId !== context.wallet.id ||
      prerequisite.chainId !== request.chainId ||
      prerequisite.fromAddress !== context.ownerAddress ||
      prerequisite.toAddress !== context.multiTokenContract ||
      prerequisite.workflowId === null ||
      prerequisite.workflowId === undefined ||
      prerequisite.workflowStage !== "PREREQUISITE"
    ) {
      throw nftError("NFT listing allowance prerequisite does not match", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    const metadata = assertDomainMetadata(prerequisite);
    this.assertSnapshotContracts(metadata.providerSnapshotJson, context);
    const payload = parsePublicRecord(metadata.domainPayloadJson);
    const contractInput = isRecord(payload.contractInput) ? payload.contractInput : undefined;
    const summary = parsePublicRecord(metadata.summaryJson);
    const targetAllowanceRaw = typeof contractInput?.amount === "string"
      ? normalizeAtomicProviderAmount(contractInput.amount, "listing target allowance", false)
      : undefined;
    if (
      payload.contract !== context.multiTokenContract ||
      payload.method !== "Approve" ||
      contractInput?.spender !== context.marketContract ||
      contractInput.symbol !== request.symbol ||
      targetAllowanceRaw === undefined ||
      summary.walletId !== request.walletId ||
      summary.targetRequestDigest !== digestListingTargetRequest(request) ||
      summary.targetAllowanceRaw !== targetAllowanceRaw ||
      summary.tokenContract !== context.multiTokenContract ||
      summary.spender !== context.marketContract ||
      summary.workflowId !== prerequisite.workflowId
    ) {
      throw nftError("NFT listing allowance prerequisite does not match", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    return { prepareId: prerequisite.id, workflowId: prerequisite.workflowId, targetAllowanceRaw };
  }

  private async readCollectionSeedState(
    request: NormalizedCollectionRequest,
    context: NftWriteContext
  ): Promise<CollectionSeedState> {
    const balanceInput: NftTokenBalanceInput = {
      chainId: request.chainId,
      owner: context.ownerAddress,
      symbol: request.seedSymbol,
      tokenContract: context.multiTokenContract
    };
    const allowanceInput: NftPaymentAllowanceInput = {
      chainId: request.chainId,
      owner: context.ownerAddress,
      spender: context.collectionContract,
      paymentSymbol: request.seedSymbol,
      tokenContract: context.multiTokenContract
    };
    const [balance, allowance] = await Promise.all([
      this.dependencies.allowanceReader.getBalance(balanceInput),
      this.dependencies.allowanceReader.getAllowance(allowanceInput)
    ]);
    if (
      balance.chainId !== balanceInput.chainId ||
      balance.owner !== balanceInput.owner ||
      balance.symbol !== balanceInput.symbol ||
      balance.tokenContract !== balanceInput.tokenContract
    ) {
      throw nftError("NFT SEED balance response does not match the request", "NFT_SEED_BALANCE_INVALID", 502);
    }
    if (
      allowance.chainId !== allowanceInput.chainId ||
      allowance.owner !== allowanceInput.owner ||
      allowance.spender !== allowanceInput.spender ||
      allowance.paymentSymbol !== allowanceInput.paymentSymbol ||
      allowance.tokenContract !== allowanceInput.tokenContract
    ) {
      throw nftError("NFT SEED allowance response does not match the request", "NFT_ALLOWANCE_INVALID", 502);
    }
    return {
      balance: normalizeUnsignedIntegerAmount(balance.amount, "seed balance"),
      allowance: normalizeUnsignedIntegerAmount(allowance.amount, "seed allowance")
    };
  }

  private async resolveConfirmedNftSeedEvidence(
    ownerNyxUserId: string,
    request: NormalizedCollectionRequest,
    context: NftWriteContext
  ): Promise<ResolvedSeedEvidence | undefined> {
    if (!isMissionNftCollectionSymbol(request.symbol)) {
      return undefined;
    }
    const purchasePrepareId = request.purchasePrepareId!;
    const purchase = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      purchasePrepareId
    );
    if (
      purchase === undefined ||
      purchase.operation !== "TOKEN_SEED_PURCHASE" ||
      purchase.status !== "CONFIRMED" ||
      purchase.txId === null ||
      purchase.txId === undefined ||
      purchase.workflowId === null ||
      purchase.workflowId === undefined ||
      purchase.workflowStage !== "TARGET" ||
      purchase.walletId !== request.walletId ||
      purchase.chainId !== "AELF" ||
      purchase.fromAddress !== context.ownerAddress ||
      purchase.toAddress !== context.symbolRegister
    ) {
      throw nftError(
        "NFT collection SEED purchase is not confirmed",
        "NFT_SEED_EVIDENCE_NOT_CONFIRMED",
        409
      );
    }
    if (context.symbolRegister === undefined) {
      throw nftError("NFT SEED contracts are unavailable", "NFT_SEED_WRITE_NOT_READY", 503, true);
    }
    const metadata = assertDomainMetadata(purchase);
    this.assertSnapshotContracts(metadata.providerSnapshotJson, context, "TOKEN_SEED_PURCHASE");
    const payload = parsePublicRecord(metadata.domainPayloadJson);
    const summary = parsePublicRecord(metadata.summaryJson);
    const snapshot = parsePublicRecord(metadata.providerSnapshotJson);
    const quote = isRecord(snapshot.quote) ? snapshot.quote : undefined;
    const contractInput = isRecord(payload.contractInput) ? payload.contractInput : undefined;
    const contractSetHash = typeof summary.contractSetHash === "string"
      ? summary.contractSetHash
      : undefined;
    if (
      payload.assetType !== "NFT_COLLECTION" ||
      payload.providerTokenType !== "NFT" ||
      payload.contract !== context.symbolRegister ||
      payload.method !== "Buy" ||
      payload.symbol !== request.symbol ||
      payload.issueTo !== context.ownerAddress ||
      contractInput?.symbol !== request.symbol ||
      contractInput.issueTo !== context.ownerAddress ||
      summary.assetType !== "NFT_COLLECTION" ||
      summary.providerTokenType !== "NFT" ||
      summary.symbol !== request.symbol ||
      summary.issueTo !== context.ownerAddress ||
      contractSetHash === undefined ||
      !/^[a-f0-9]{64}$/u.test(contractSetHash) ||
      quote?.assetType !== "NFT_COLLECTION" ||
      quote.providerTokenType !== "NFT" ||
      quote.symbol !== request.symbol ||
      quote.contractSetHash !== contractSetHash
    ) {
      throw nftError(
        "Confirmed NFT SEED purchase binding is invalid",
        "NFT_SEED_EVIDENCE_MISMATCH",
        409
      );
    }
    const findTarget = this.dependencies.txIntentRepository.findNftCollectionTargetByWorkflow;
    if (findTarget === undefined) {
      throw nftError("NFT SEED consumption lookup is unavailable", "NFT_SEED_WRITE_NOT_READY", 503, true);
    }
    const consumed = await findTarget.call(
      this.dependencies.txIntentRepository,
      ownerNyxUserId,
      purchase.workflowId
    );
    if (consumed !== undefined) {
      throw nftError("Confirmed NFT SEED is already consumed", "NFT_SEED_ALREADY_CONSUMED", 409);
    }

    let evidence: ConfirmedSeedEvidence;
    try {
      evidence = await this.requireSeedReader(true).resolveConfirmedSeed({
        owner: context.ownerAddress,
        walletId: request.walletId,
        workflowId: purchase.workflowId,
        purchasePrepareId,
        purchaseTxId: purchase.txId,
        tokenSymbol: request.symbol,
        purchaseContract: context.symbolRegister,
        seedTokenContract: context.multiTokenContract,
        tokenAdapterContract: context.collectionContract,
        contractSetHash
      });
    } catch {
      throw nftError(
        "Confirmed NFT SEED public-chain evidence is unavailable",
        "NFT_SEED_EVIDENCE_NOT_READY",
        409,
        true
      );
    }
    return {
      evidence: validateConfirmedSeedEvidence(evidence, {
        owner: context.ownerAddress,
        tokenSymbol: request.symbol,
        seedSymbol: request.seedSymbol,
        purchasePrepareId,
        purchaseTxId: purchase.txId,
        contractSetHash
      }, this.now(), this.dependencies.config.quoteTtlMs),
      workflowId: purchase.workflowId
    };
  }

  private async resolveConfirmedCollectionPrerequisite(
    ownerNyxUserId: string,
    request: NormalizedCollectionRequest,
    context: NftWriteContext,
    seedEvidence?: ResolvedSeedEvidence
  ): Promise<{ prepareId: string; workflowId: string } | undefined> {
    if (request.prerequisitePrepareId === undefined) {
      return undefined;
    }
    const prerequisite = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      request.prerequisitePrepareId
    );
    if (prerequisite === undefined || prerequisite.operation !== "NFT_COLLECTION_CREATE_APPROVE") {
      throw nftError("NFT collection SEED prerequisite was not found", "NFT_PREREQUISITE_NOT_FOUND", 404);
    }
    if (Date.parse(prerequisite.expiresAt) <= this.now().getTime()) {
      throw nftError("NFT collection SEED prerequisite has expired", "NFT_PREREQUISITE_EXPIRED", 410);
    }
    if (prerequisite.status !== "CONFIRMED") {
      throw nftError(
        "NFT collection SEED prerequisite must be confirmed before target prepare",
        "NFT_PREREQUISITE_NOT_CONFIRMED",
        409
      );
    }
    if (
      prerequisite.walletId !== context.wallet.id ||
      prerequisite.chainId !== request.chainId ||
      prerequisite.fromAddress !== context.ownerAddress ||
      prerequisite.toAddress !== context.multiTokenContract ||
      prerequisite.workflowId === null ||
      prerequisite.workflowId === undefined ||
      prerequisite.workflowStage !== "PREREQUISITE"
    ) {
      throw nftError("NFT collection SEED prerequisite does not match this request", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    const metadata = assertDomainMetadata(prerequisite);
    this.assertSnapshotContracts(metadata.providerSnapshotJson, context);
    const payload = parsePublicRecord(metadata.domainPayloadJson);
    const summary = parsePublicRecord(metadata.summaryJson);
    const targetRequestDigest = digestCollectionTargetRequest(request);
    const persistedEvidence = isRecord(summary.confirmedSeedEvidence)
      ? summary.confirmedSeedEvidence
      : undefined;
    if (
      payload.symbol !== request.seedSymbol ||
      payload.amount !== "1" ||
      payload.spender !== context.collectionContract ||
      payload.tokenContract !== context.multiTokenContract ||
      payload.issueChainId !== request.issueChainId ||
      summary.walletId !== request.walletId ||
      summary.owner !== context.ownerAddress ||
      summary.collectionSymbol !== request.symbol ||
      summary.name !== request.name ||
      summary.seedSymbol !== request.seedSymbol ||
      summary.requiredAllowance !== "1" ||
      summary.tokenContract !== context.multiTokenContract ||
      summary.spender !== context.collectionContract ||
      summary.tokenAdapterContract !== context.collectionContract ||
      summary.executionChainId !== request.chainId ||
      summary.issueChainId !== request.issueChainId ||
      summary.totalSupply !== request.totalSupply ||
      summary.burnable !== request.burnable ||
      summary.metadataDigest !== request.metadataDigest ||
      summary.feeSymbol !== request.feeSymbol ||
      summary.maxFee !== request.maxFee ||
      summary.royaltyBps !== request.royaltyBps ||
      summary.targetRequestDigest !== targetRequestDigest ||
      summary.workflowId !== prerequisite.workflowId ||
      (seedEvidence === undefined
        ? summary.purchasePrepareId !== undefined || persistedEvidence !== undefined
        : prerequisite.workflowId !== seedEvidence.workflowId ||
          summary.purchasePrepareId !== request.purchasePrepareId ||
          persistedEvidence === undefined ||
          canonicalizePublicJson(persistedEvidence as PublicJsonObject) !==
            canonicalizePublicJson(seedEvidence.evidence as unknown as PublicJsonObject))
    ) {
      throw nftError("NFT collection SEED prerequisite does not match this request", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    return { prepareId: prerequisite.id, workflowId: prerequisite.workflowId };
  }

  private async resolveConfirmedPurchasePrerequisite(
    ownerNyxUserId: string,
    request: NormalizedPurchaseRequest,
    context: NftWriteContext
  ): Promise<{ workflowId: string; targetAllowanceRaw: string } | undefined> {
    if (request.prerequisitePrepareId === undefined) {
      return undefined;
    }
    const prerequisite = await this.dependencies.txIntentRepository.getByOwner(
      ownerNyxUserId,
      request.prerequisitePrepareId
    );
    if (prerequisite === undefined || prerequisite.operation !== "NFT_BUY_APPROVE") {
      throw nftError("NFT allowance prerequisite was not found", "NFT_PREREQUISITE_NOT_FOUND", 404);
    }
    if (Date.parse(prerequisite.expiresAt) <= this.now().getTime()) {
      throw nftError("NFT payment prerequisite has expired", "NFT_PREREQUISITE_EXPIRED", 410);
    }
    if (prerequisite.status !== "CONFIRMED") {
      throw nftError(
        "NFT allowance prerequisite must be confirmed before target prepare",
        "NFT_PREREQUISITE_NOT_CONFIRMED",
        409
      );
    }
    if (
      prerequisite.walletId !== context.wallet.id ||
      prerequisite.chainId !== request.chainId ||
      prerequisite.fromAddress !== context.ownerAddress ||
      prerequisite.toAddress !== context.multiTokenContract ||
      prerequisite.workflowId === null ||
      prerequisite.workflowId === undefined ||
      prerequisite.workflowStage !== "PREREQUISITE"
    ) {
      throw nftError("NFT allowance prerequisite does not match this purchase", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    const metadata = assertDomainMetadata(prerequisite);
    const payload = parsePublicRecord(metadata.domainPayloadJson);
    const contractInput = isRecord(payload.contractInput) ? payload.contractInput : undefined;
    const summary = parsePublicRecord(metadata.summaryJson);
    const prerequisiteAmount = typeof contractInput?.amount === "string"
      ? normalizeAtomicProviderAmount(contractInput.amount, "purchase target allowance", false)
      : undefined;
    if (
      prerequisiteAmount === undefined ||
      payload.contract !== context.multiTokenContract ||
      payload.method !== "Approve" ||
      contractInput?.symbol !== request.paymentSymbol ||
      contractInput.spender !== context.marketContract ||
      summary.symbol !== request.symbol ||
      summary.quantity !== request.quantity ||
      summary.maxPayment !== request.maxPayment ||
      summary.listingId !== request.listingId ||
      summary.targetRequestDigest !== digestPurchaseTargetRequest(request) ||
      summary.targetAllowanceRaw !== prerequisiteAmount ||
      summary.tokenContract !== context.multiTokenContract ||
      summary.spender !== context.marketContract ||
      summary.workflowId !== prerequisite.workflowId
    ) {
      throw nftError("NFT allowance prerequisite does not match this purchase", "NFT_PREREQUISITE_MISMATCH", 409);
    }
    return { workflowId: prerequisite.workflowId, targetAllowanceRaw: prerequisiteAmount };
  }

  private requireSeedReader(write: boolean): NftSeedWorkflowReader {
    const fixture = this.dependencies.fixtureOperationConfig;
    if (
      fixture === undefined ||
      fixture.nftSeedQuoteEnabled !== true ||
      (write && fixture.nftSeedWriteEnabled !== true) ||
      this.dependencies.seedReader === undefined ||
      (write && BigInt(fixture.capRawByChain.AELF) <= 0n)
    ) {
      throw nftError(
        write ? "NFT collection SEED writes are disabled" : "NFT collection SEED quotes are disabled",
        write ? "NFT_SEED_WRITE_DISABLED" : "NFT_SEED_QUOTE_DISABLED",
        503,
        true
      );
    }
    return this.dependencies.seedReader;
  }

  private async readSeedQuote(
    reader: NftSeedWorkflowReader,
    symbol: string,
    expected?: {
      readonly digest: string;
      readonly quote: EforestNftCollectionSeedQuote;
    }
  ): Promise<EforestNftCollectionSeedQuote> {
    try {
      return validateNftSeedQuote(
        await reader.getQuote({
          symbol,
          ...(expected === undefined
            ? {}
            : {
                expectedQuoteDigest: expected.digest,
                expectedQuote: expected.quote
              })
        }),
        symbol,
        this.now(),
        this.nftSeedQuoteTtlMs()
      );
    } catch (error) {
      if (error instanceof GatewayHttpError) throw error;
      if (error instanceof DomainReadProviderError) {
        const unavailable = error.code === "UNAVAILABLE" ||
          error.code === "TIMEOUT" ||
          error.code === "CIRCUIT_OPEN";
        throw nftError(
          unavailable
            ? "NFT collection SEED quote provider is unavailable"
            : "NFT collection SEED quote provider returned an invalid response",
          unavailable
            ? "NFT_SEED_QUOTE_PROVIDER_UNAVAILABLE"
            : "NFT_SEED_QUOTE_PROVIDER_INVALID_RESPONSE",
          unavailable ? 503 : 502,
          unavailable
        );
      }
      throw error;
    }
  }

  private async resolveMissionCollectionSync(
    request: NormalizedItemRequest,
    context: NftWriteContext
  ): Promise<ConfirmedCollectionSyncEvidence | undefined> {
    if (!isMissionNftCollectionSymbol(request.parentSymbol)) {
      return undefined;
    }
    let evidence: ConfirmedCollectionSyncEvidence;
    try {
      evidence = await this.requireSeedReader(true).resolveSyncedCollection({
        chainId: "tDVV",
        owner: context.ownerAddress,
        symbol: request.parentSymbol,
        tokenContract: context.multiTokenContract
      });
    } catch {
      throw nftError(
        "NFT collection is not yet synchronized on tDVV",
        "NFT_COLLECTION_SYNC_NOT_READY",
        409,
        true
      );
    }
    return validateCollectionSyncEvidence(
      evidence,
      {
        owner: context.ownerAddress,
        symbol: request.parentSymbol
      },
      this.now(),
      this.dependencies.config.quoteTtlMs
    );
  }

  private async resolveConfirmedSeedPaymentPrerequisite(
    ownerNyxUserId: string,
    request: NormalizedSeedPurchaseRequest,
    context: NftWriteContext,
    quote: EforestNftCollectionSeedQuote,
    priceRaw: string
  ): Promise<{ prepareId: string; workflowId: string }> {
    const prepareId = request.prerequisitePrepareId!;
    const prerequisite = await this.dependencies.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);
    if (
      prerequisite === undefined ||
      prerequisite.operation !== "NFT_SEED_PAYMENT_APPROVE" ||
      prerequisite.status !== "CONFIRMED" ||
      prerequisite.txId === null ||
      prerequisite.txId === undefined ||
      prerequisite.workflowId === null ||
      prerequisite.workflowId === undefined ||
      prerequisite.workflowStage !== "PREREQUISITE" ||
      prerequisite.walletId !== request.walletId ||
      prerequisite.chainId !== "AELF" ||
      prerequisite.fromAddress !== context.ownerAddress ||
      prerequisite.toAddress !== context.multiTokenContract
    ) {
      throw nftError("NFT SEED allowance prerequisite is not confirmed", "NFT_SEED_PREREQUISITE_INVALID", 409);
    }
    const metadata = assertDomainMetadata(prerequisite);
    this.assertSnapshotContracts(metadata.providerSnapshotJson, context, "NFT_SEED_PAYMENT_APPROVE");
    const payload = parsePublicRecord(metadata.domainPayloadJson);
    const summary = parsePublicRecord(metadata.summaryJson);
    const contractInput = isRecord(payload.contractInput) ? payload.contractInput : undefined;
    if (
      payload.assetType !== "NFT_COLLECTION" ||
      payload.providerTokenType !== "NFT" ||
      payload.contract !== context.multiTokenContract ||
      payload.method !== "Approve" ||
      payload.symbol !== "ELF" ||
      payload.spender !== context.symbolRegister ||
      payload.amountRaw !== priceRaw ||
      payload.maxAmountRaw !== priceRaw ||
      contractInput?.symbol !== "ELF" ||
      contractInput.spender !== context.symbolRegister ||
      contractInput.amount !== priceRaw ||
      summary.symbol !== request.symbol ||
      summary.quoteDigest !== quote.quoteDigest ||
      summary.quoteExpiresAt !== quote.expiresAt ||
      summary.contractSetHash !== quote.contractSetHash
    ) {
      throw nftError("NFT SEED allowance prerequisite binding changed", "NFT_SEED_PREREQUISITE_MISMATCH", 409);
    }
    return { prepareId: prerequisite.id, workflowId: prerequisite.workflowId };
  }

  private createSnapshot(
    context: NftWriteContext,
    chainId: ChainId,
    observedAt: Date,
    expiresAt: string,
    details: { quote?: PublicJsonObject; simulation?: PublicJsonObject }
  ) {
    return createProviderSnapshot({
      provider: "eforest",
      packageVersion: eforestPackageVersion,
      chainId,
      contracts: {
        collection: context.collectionContract,
        multiToken: context.multiTokenContract,
        market: context.marketContract
      },
      observedAt: observedAt.toISOString(),
      expiresAt,
      ...(details.quote === undefined ? {} : { quote: details.quote }),
      ...(details.simulation === undefined ? {} : { simulation: details.simulation })
    });
  }

  private async persistIntent(input: {
    ownerNyxUserId: string;
    context: NftWriteContext;
    chainId: ChainId;
    operation: NftDispatchOperation;
    idempotencyKey: string;
    toAddress: string;
    payload: PublicJsonObject;
    summary: PublicJsonObject;
    snapshot: ReturnType<typeof createProviderSnapshot>;
    expiresAt: string;
    observedAt: Date;
    workflowId?: string;
    workflowStage?: "PREREQUISITE" | "TARGET";
    assertExisting: ExistingRequestAssertion;
  }): Promise<NftIntentPublic> {
    try {
      const prepared = await this.dependencies.domainIntentService.prepare({
        ownerNyxUserId: input.ownerNyxUserId,
        walletId: input.context.wallet.id,
        chainId: input.chainId,
        fromAddress: input.context.ownerAddress,
        toAddress: input.toAddress,
        kind: input.operation,
        idempotencyKey: input.idempotencyKey,
        ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
        workflowStage: input.workflowStage ?? "TARGET",
        payload: input.payload,
        summary: input.summary,
        approvalEvidence: isLegacyNftOperation(input.operation)
          ? buildNftApprovalEvidence(input.operation, input.summary)
          : input.summary,
        providerSnapshot: input.snapshot,
        riskLevel,
        expiresAt: input.expiresAt,
        createdAt: input.observedAt
      });
      return this.toPublic(prepared.intent);
    } catch (error) {
      if (
        input.operation === "NFT_COLLECTION_CREATE" &&
        input.workflowId !== undefined
      ) {
        const recovered = await this.findCollectionTargetByWorkflow(
          input.ownerNyxUserId,
          input.workflowId,
          input.assertExisting
        );
        if (recovered !== undefined) {
          return recovered;
        }
      }
      if (
        error instanceof AtomicPersistenceError &&
        (error.code === "IDEMPOTENCY_PAYLOAD_MISMATCH" || error.code === "ATOMIC_STATE_CONFLICT")
      ) {
        const concurrent = await this.dependencies.txIntentRepository.findByIdempotencyKey(
          input.ownerNyxUserId,
          input.idempotencyKey
        );
        if (concurrent !== undefined) {
          input.assertExisting(concurrent);
          return this.toPublic(concurrent);
        }
      }
      throw mapAtomicPersistenceError(error);
    }
  }

  private async findExisting(
    ownerNyxUserId: string,
    idempotencyKey: string,
    assertExisting: ExistingRequestAssertion
  ): Promise<NftIntentPublic | undefined> {
    const existing = await this.dependencies.txIntentRepository.findByIdempotencyKey(ownerNyxUserId, idempotencyKey);
    if (existing === undefined) {
      return undefined;
    }
    assertExisting(existing);
    return this.toPublic(existing);
  }

  private async findCollectionTargetByWorkflow(
    ownerNyxUserId: string,
    workflowId: string,
    assertExisting: ExistingRequestAssertion
  ): Promise<NftIntentPublic | undefined> {
    const findTarget = this.dependencies.txIntentRepository.findNftCollectionTargetByWorkflow;
    if (findTarget === undefined) {
      return undefined;
    }
    const target = await findTarget.call(this.dependencies.txIntentRepository, ownerNyxUserId, workflowId);
    if (target === undefined) {
      return undefined;
    }
    assertExisting(target);
    return this.toPublic(target);
  }

  private assertExistingCollection(intent: TxIntent, request: NormalizedCollectionRequest): void {
    if (
      intent.operation !== "NFT_COLLECTION_CREATE_APPROVE" &&
      intent.operation !== "NFT_COLLECTION_CREATE"
    ) {
      throw idempotencyMismatch();
    }
    const summary = persistedSummary(intent);
    const createInput = isRecord(summary.createInput) ? summary.createInput : undefined;
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== request.chainId ||
      (summary.symbol ?? summary.collectionSymbol) !== request.symbol ||
      summary.name !== request.name ||
      summary.totalSupply !== request.totalSupply ||
      summary.burnable !== request.burnable ||
      summary.metadataDigest !== request.metadataDigest ||
      summary.royaltyBps !== request.royaltyBps ||
      summary.seedSymbol !== request.seedSymbol ||
      summary.issueChainId !== request.issueChainId ||
      summary.feeSymbol !== request.feeSymbol ||
      summary.maxFee !== request.maxFee ||
      summary.targetRequestDigest !== digestCollectionTargetRequest(request) ||
      summary.purchasePrepareId !== request.purchasePrepareId ||
      summary.prerequisitePrepareId !== request.prerequisitePrepareId ||
      (intent.operation === "NFT_COLLECTION_CREATE" && (
        createInput?.issueChainId !== numericChainIds[request.issueChainId] ||
        createInput.decimals !== 0 ||
        createInput.totalSupply !== request.totalSupply ||
        createInput.seedSymbol !== request.seedSymbol
      ))
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertExistingSeedPurchase(intent: TxIntent, request: NormalizedSeedPurchaseRequest): void {
    if (intent.operation !== "NFT_SEED_PAYMENT_APPROVE" && intent.operation !== "TOKEN_SEED_PURCHASE") {
      throw idempotencyMismatch();
    }
    const summary = persistedSummary(intent);
    const maxPriceRaw = decimalToAtomicAmount(request.maxPrice, 8, "maxPrice");
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== "AELF" ||
      intent.fromAddress !== resolveAddress(request.issueTo, "AELF", "issueTo") ||
      summary.assetType !== "NFT_COLLECTION" ||
      summary.providerTokenType !== "NFT" ||
      summary.symbol !== request.symbol ||
      summary.quoteDigest !== request.quoteDigest ||
      summary.contractSetHash === undefined ||
      (intent.operation === "TOKEN_SEED_PURCHASE" && summary.maxPriceAtomic !== maxPriceRaw) ||
      (intent.operation === "NFT_SEED_PAYMENT_APPROVE" && summary.maxAmountAtomic !== maxPriceRaw)
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertExistingItem(intent: TxIntent, request: NormalizedItemRequest): void {
    if (intent.operation !== "NFT_ITEM_CREATE") {
      throw idempotencyMismatch();
    }
    const summary = persistedSummary(intent);
    const createInput = isRecord(summary.createInput) ? summary.createInput : undefined;
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== request.chainId ||
      summary.symbol !== request.symbol ||
      summary.parentSymbol !== request.parentSymbol ||
      summary.name !== request.name ||
      summary.totalSupply !== request.totalSupply ||
      summary.burnable !== request.burnable ||
      summary.metadataDigest !== request.metadataDigest ||
      summary.royaltyBps !== request.royaltyBps ||
      summary.feeSymbol !== request.feeSymbol ||
      summary.maxFee !== request.maxFee ||
      createInput?.issueChainId !== numericChainIds[request.issueChainId] ||
      createInput.decimals !== 0 ||
      createInput.totalSupply !== request.totalSupply ||
      createInput.seedSymbol !== undefined
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertExistingListing(intent: TxIntent, request: NormalizedListingRequest): void {
    if (intent.operation !== "NFT_LIST_APPROVE" && intent.operation !== "NFT_LIST") {
      throw idempotencyMismatch();
    }
    const summary = persistedSummary(intent);
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== request.chainId ||
      summary.symbol !== request.symbol ||
      summary.quantity !== request.quantity ||
      summary.paymentSymbol !== request.paymentSymbol ||
      summary.paymentAmount !== request.paymentAmount ||
      summary.listingDurationSeconds !== request.listingDurationSeconds ||
      summary.targetRequestDigest !== digestListingTargetRequest(request) ||
      summary.prerequisitePrepareId !== request.prerequisitePrepareId
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertExistingPurchase(intent: TxIntent, request: NormalizedPurchaseRequest): void {
    if (intent.operation !== "NFT_BUY_APPROVE" && intent.operation !== "NFT_BUY") {
      throw idempotencyMismatch();
    }
    const summary = persistedSummary(intent);
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== request.chainId ||
      summary.symbol !== request.symbol ||
      summary.listingId !== request.listingId ||
      summary.quantity !== request.quantity ||
      summary.paymentSymbol !== request.paymentSymbol ||
      summary.maxPayment !== request.maxPayment ||
      summary.targetRequestDigest !== digestPurchaseTargetRequest(request) ||
      summary.prerequisitePrepareId !== request.prerequisitePrepareId
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertExistingTransfer(intent: TxIntent, request: NormalizedTransferRequest): void {
    if (intent.operation !== "NFT_TRANSFER") {
      throw idempotencyMismatch();
    }
    const summary = persistedSummary(intent);
    const recipient = resolveAddress(request.recipient, request.chainId, "recipient");
    if (
      intent.walletId !== request.walletId ||
      intent.chainId !== request.chainId ||
      summary.symbol !== request.symbol ||
      summary.quantity !== request.quantity ||
      summary.recipient !== recipient
    ) {
      throw idempotencyMismatch();
    }
  }

  private assertPaymentWithinCap(symbol: string, amount: string): void {
    const cap = this.dependencies.config.maxPaymentBySymbol[symbol];
    if (cap === undefined || compareNftDecimalStrings(amount, cap) > 0) {
      throw nftError("NFT payment exceeds the configured cap", "NFT_POLICY_DENIED", 403);
    }
  }

  private assertSnapshotContracts(
    providerSnapshotJson: string,
    context: NftWriteContext,
    operation?: NftDispatchOperation
  ): void {
    const snapshot = parsePublicRecord(providerSnapshotJson);
    const contracts = isRecord(snapshot.contracts) ? snapshot.contracts : undefined;
    if (operation === "NFT_SEED_PAYMENT_APPROVE" || operation === "TOKEN_SEED_PURCHASE") {
      if (
        snapshot.provider !== "eforest" ||
        snapshot.packageVersion !== eforestPackageVersion ||
        contracts === undefined ||
        Object.keys(contracts).length !== 2 ||
        contracts.multiToken !== context.multiTokenContract ||
        contracts.symbolRegister !== context.symbolRegister
      ) {
        throw nftError("NFT SEED snapshot no longer matches configured contracts", "NFT_SNAPSHOT_MISMATCH", 409);
      }
      return;
    }
    if (
      snapshot.provider !== "eforest" ||
      snapshot.packageVersion !== eforestPackageVersion ||
      contracts?.collection !== context.collectionContract ||
      contracts.multiToken !== context.multiTokenContract ||
      contracts.market !== context.marketContract
    ) {
      throw nftError("NFT provider snapshot no longer matches configured contracts", "NFT_SNAPSHOT_MISMATCH", 409);
    }
  }

  private toPublic(intent: TxIntent): NftIntentPublic {
    if (!isNftDispatchOperation(intent.operation)) {
      throw nftError("Persisted intent is not an NFT operation", "NFT_INTENT_INVALID", 500, true);
    }
    const metadata = assertDomainMetadata(intent);
    const result: NftIntentPublic = {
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
        summary: parsePublicRecord(metadata.summaryJson) as PublicJsonObject,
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

  private createWorkflowId(): string {
    return this.options.workflowIdFactory?.() ?? `nwf_${randomUUID()}`;
  }

  private buildApprovalUrl(approvalId: string): string | undefined {
    return buildSafeApprovalHistoryUrl(this.options.approvalBaseUrl, approvalId);
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private nftSeedQuoteTtlMs(): number {
    return this.dependencies.config.token?.quoteTtlMs ?? this.dependencies.config.quoteTtlMs;
  }
}

function validateNftSeedQuote(
  value: EforestNftCollectionSeedQuote,
  requestedSymbol: string,
  now: Date,
  quoteTtlMs: number
): EforestNftCollectionSeedQuote {
  const expectedKeys = [
    "assetType",
    "available",
    "contractSetHash",
    "expiresAt",
    "price",
    "priceRaw",
    "priceSymbol",
    "providerTokenType",
    "quoteDigest",
    "quotedAt",
    "symbol"
  ];
  if (
    Object.keys(value).sort().join("\0") !== expectedKeys.sort().join("\0") ||
    value.assetType !== "NFT_COLLECTION" ||
    value.providerTokenType !== "NFT" ||
    value.available !== true ||
    value.symbol !== requestedSymbol ||
    (value.symbol !== "NYXART-0" && value.symbol !== "NYXARTA-0") ||
    value.priceSymbol !== "ELF" ||
    typeof value.price !== "string" ||
    typeof value.priceRaw !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.contractSetHash) ||
    !/^[a-f0-9]{64}$/u.test(value.quoteDigest)
  ) {
    throw nftError("NFT collection SEED quote identity is invalid", "NFT_SEED_QUOTE_INVALID", 502);
  }
  if (
    !isFreshBoundedQuoteWindow(value, now, quoteTtlMs) ||
    decimalToAtomicAmount(value.price, 8, "quote.price") !== value.priceRaw
  ) {
    throw nftError("NFT collection SEED quote is stale or malformed", "NFT_SEED_QUOTE_INVALID", 502);
  }
  const { quoteDigest: _quoteDigest, ...digestInput } = value;
  if (computeEforestNftSeedQuoteDigest(digestInput) !== value.quoteDigest) {
    throw nftError("NFT collection SEED quote digest is invalid", "NFT_SEED_QUOTE_INVALID", 502);
  }
  return Object.freeze({ ...value });
}

function validateConfirmedSeedEvidence(
  value: ConfirmedSeedEvidence,
  expected: {
    owner: string;
    tokenSymbol: string;
    seedSymbol: string;
    purchasePrepareId: string;
    purchaseTxId: string;
    contractSetHash: string;
  },
  now: Date,
  freshnessMs: number
): ConfirmedSeedEvidence {
  const keys = [
    "assetType",
    "balanceRaw",
    "contractSetHash",
    "observedAt",
    "owner",
    "providerTokenType",
    "purchaseEffectDigest",
    "purchasePrepareId",
    "purchaseTxId",
    "seedSymbol",
    "tokenSymbol"
  ];
  const observedAt = Date.parse(value.observedAt);
  if (
    Object.keys(value).sort().join("\0") !== keys.sort().join("\0") ||
    value.assetType !== "NFT_COLLECTION" ||
    value.providerTokenType !== "NFT" ||
    value.tokenSymbol !== expected.tokenSymbol ||
    value.seedSymbol !== expected.seedSymbol ||
    value.owner !== expected.owner ||
    value.purchasePrepareId !== expected.purchasePrepareId ||
    value.purchaseTxId !== expected.purchaseTxId ||
    value.contractSetHash !== expected.contractSetHash ||
    value.balanceRaw !== "1" ||
    !/^[a-f0-9]{64}$/u.test(value.purchaseEffectDigest) ||
    !Number.isFinite(observedAt) ||
    observedAt > now.getTime() ||
    observedAt < now.getTime() - freshnessMs
  ) {
    throw nftError(
      "Confirmed NFT SEED evidence does not match the collection request",
      "NFT_SEED_EVIDENCE_MISMATCH",
      409
    );
  }
  return Object.freeze({ ...value });
}

function validateCollectionSyncEvidence(
  value: ConfirmedCollectionSyncEvidence,
  expected: { owner: string; symbol: string },
  now: Date,
  freshnessMs: number
): ConfirmedCollectionSyncEvidence {
  const keys = [
    "assetType",
    "chainId",
    "decimals",
    "observedAt",
    "owner",
    "symbol",
    "totalSupplyRaw"
  ];
  const observedAt = Date.parse(value.observedAt);
  if (
    Object.keys(value).sort().join("\0") !== keys.sort().join("\0") ||
    value.assetType !== "NFT_COLLECTION" ||
    value.chainId !== "tDVV" ||
    value.symbol !== expected.symbol ||
    value.owner !== expected.owner ||
    value.totalSupplyRaw !== "1" ||
    value.decimals !== 0 ||
    !Number.isFinite(observedAt) ||
    observedAt > now.getTime() ||
    observedAt < now.getTime() - freshnessMs
  ) {
    throw nftError(
      "tDVV NFT collection sync evidence does not match the item request",
      "NFT_COLLECTION_SYNC_MISMATCH",
      409
    );
  }
  return Object.freeze({ ...value });
}

function requiredNftSeedPriceRaw(value: EforestNftCollectionSeedQuote): string {
  if (value.priceRaw === undefined || !/^[1-9][0-9]*$/u.test(value.priceRaw)) {
    throw nftError("NFT collection SEED quote has no exact price", "NFT_SEED_QUOTE_INVALID", 502);
  }
  return value.priceRaw;
}

function isMissionNftCollectionSymbol(value: string): value is "NYXART-0" | "NYXARTA-0" {
  return value === "NYXART-0" || value === "NYXARTA-0";
}

function sameAelfOwner(candidate: unknown, expected: string): boolean {
  if (typeof candidate !== "string") return false;
  try {
    return parseAelfAddress(candidate).baseAddress === parseAelfAddress(expected).baseAddress;
  } catch {
    return false;
  }
}

function digestPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function buildNftApprovalEvidence(
  operation: NftOperationKind,
  summary: PublicJsonObject
): PublicJsonObject {
  const expiry = approvalText(summary.deadline, "deadline");
  switch (operation) {
    case "NFT_COLLECTION_CREATE_APPROVE":
      return {
        symbol: approvalText(summary.seedSymbol, "seedSymbol"),
        amount: approvalText(summary.requiredAllowance, "requiredAllowance"),
        allowanceTarget: approvalText(summary.spender, "spender"),
        tokenContract: approvalText(summary.tokenContract, "tokenContract"),
        expiry
      };
    case "NFT_COLLECTION_CREATE":
      return {
        symbol: approvalText(summary.symbol, "symbol"),
        totalSupply: approvalText(summary.totalSupply, "totalSupply"),
        owner: approvalText(summary.owner, "owner"),
        issuer: approvalText(summary.issuer, "issuer"),
        metadataDigest: approvalText(summary.metadataDigest, "metadataDigest"),
        fee: approvalFee(summary),
        expiry
      };
    case "NFT_ITEM_CREATE":
      return {
        symbol: approvalText(summary.symbol, "symbol"),
        parentSymbol: approvalText(summary.parentSymbol, "parentSymbol"),
        totalSupply: approvalText(summary.totalSupply, "totalSupply"),
        owner: approvalText(summary.owner, "owner"),
        metadataDigest: approvalText(summary.metadataDigest, "metadataDigest"),
        fee: approvalFee(summary),
        expiry
      };
    case "NFT_LIST_APPROVE":
      return {
        symbol: approvalText(summary.symbol, "symbol"),
        amount: approvalText(summary.targetAllowanceRaw, "targetAllowanceRaw"),
        allowanceTarget: approvalText(summary.spender, "spender"),
        expiry
      };
    case "NFT_LIST":
      return {
        symbol: approvalText(summary.symbol, "symbol"),
        quantity: approvalText(summary.quantity, "quantity"),
        price: approvalText(summary.paymentAmount, "paymentAmount"),
        paymentSymbol: approvalText(summary.paymentSymbol, "paymentSymbol"),
        seller: approvalText(summary.seller, "seller"),
        contract: approvalText(summary.marketplaceContract, "marketplaceContract"),
        expiry
      };
    case "NFT_BUY_APPROVE":
      return {
        symbol: approvalText(summary.paymentSymbol, "paymentSymbol"),
        amount: approvalText(summary.targetAllowanceRaw, "targetAllowanceRaw"),
        allowanceTarget: approvalText(summary.spender, "spender"),
        expiry
      };
    case "NFT_BUY":
      return {
        symbol: approvalText(summary.symbol, "symbol"),
        quantity: approvalText(summary.quantity, "quantity"),
        price: approvalText(summary.paymentAmount, "paymentAmount"),
        paymentSymbol: approvalText(summary.paymentSymbol, "paymentSymbol"),
        seller: approvalText(summary.seller, "seller"),
        recipient: approvalText(summary.buyer, "buyer"),
        contract: approvalText(summary.marketplaceContract, "marketplaceContract"),
        expiry
      };
    case "NFT_TRANSFER":
      return {
        symbol: approvalText(summary.symbol, "symbol"),
        quantity: approvalText(summary.quantity, "quantity"),
        recipient: approvalText(summary.recipient, "recipient"),
        fee: "network fee estimated at dispatch",
        expiry
      };
  }
}

function approvalFee(summary: PublicJsonObject): string {
  return `${approvalText(summary.maxFee, "maxFee")} ${approvalText(summary.feeSymbol, "feeSymbol")}`;
}

function approvalText(value: unknown, field: string): string {
  if ((typeof value !== "string" && typeof value !== "number") || String(value).length === 0) {
    throw nftError(`NFT approval evidence ${field} is missing`, "NFT_PROVIDER_RESPONSE_INVALID", 502);
  }
  return String(value);
}

export function compareNftDecimalStrings(left: string, right: string): -1 | 0 | 1 {
  const leftDecimal = parseUnsignedDecimal(left, "left");
  const rightDecimal = parseUnsignedDecimal(right, "right");
  const scale = Math.max(leftDecimal.scale, rightDecimal.scale);
  const leftUnits = leftDecimal.units * 10n ** BigInt(scale - leftDecimal.scale);
  const rightUnits = rightDecimal.units * 10n ** BigInt(scale - rightDecimal.scale);
  return leftUnits < rightUnits ? -1 : leftUnits > rightUnits ? 1 : 0;
}

export function normalizeNftQuantity(value: string, field: string): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maxDecimalLength || !/^[1-9][0-9]*$/u.test(normalized)) {
    throw nftError(`${field} must be a positive integer string`, "NFT_INVALID_QUANTITY", 400);
  }
  if (BigInt(normalized) > maxSignedInt64) {
    throw nftError(`${field} exceeds the signed int64 maximum`, "NFT_INVALID_QUANTITY", 400);
  }
  return normalized;
}

export function assertNftSupplyWithinLimit(value: string, maxSupply: string): string {
  const supply = normalizeNftQuantity(value, "totalSupply");
  const cap = normalizeConfiguredPositiveInteger(maxSupply, "maxSupply");
  if (compareNftDecimalStrings(supply, cap) > 0) {
    throw nftError("NFT supply exceeds the configured cap", "NFT_POLICY_DENIED", 403);
  }
  return supply;
}

export function normalizeNftCollectionSymbol(value: string, allowedPrefixes: readonly string[]): string {
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}-0$/u.test(symbol)) {
    throw nftError("NFT collection symbol must use PREFIX-0", "NFT_INVALID_SYMBOL", 400);
  }
  assertAllowedPrefix(symbol, allowedPrefixes);
  return symbol;
}

export function normalizeNftItemSymbol(value: string, allowedPrefixes: readonly string[]): string {
  const symbol = value.trim().toUpperCase();
  if (symbol.length > 32 || !/^[A-Z][A-Z0-9]{0,15}-[1-9][0-9]{0,15}$/u.test(symbol)) {
    throw nftError("NFT item symbol must use PREFIX-positiveInteger", "NFT_INVALID_SYMBOL", 400);
  }
  assertAllowedPrefix(symbol, allowedPrefixes);
  return symbol;
}

export function normalizeNftMetadata(
  value: Record<string, unknown>,
  maxMetadataBytes: number
): Record<string, string> {
  if (!Number.isSafeInteger(maxMetadataBytes) || maxMetadataBytes < 2 || maxMetadataBytes > 65_536) {
    throw new Error("NFT metadata byte limit must be an integer between 2 and 65536");
  }
  if (!isRecord(value) || Object.keys(value).length > maxMetadataProperties) {
    throw nftError(`NFT metadata must contain at most ${maxMetadataProperties} properties`, "NFT_INVALID_METADATA", 400);
  }
  if (findSecretMaterial(value).length > 0) {
    throw nftError("NFT metadata must not contain secret material", "NFT_INVALID_METADATA", 400);
  }
  const normalized: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = rawKey.trim();
    if (key !== rawKey || key.length === 0 || key.length > maxMetadataKeyLength) {
      throw nftError("NFT metadata keys are invalid", "NFT_INVALID_METADATA", 400);
    }
    if (key === "__ft_image_uri") {
      throw nftError("NFT metadata key __ft_image_uri is reserved", "NFT_INVALID_METADATA", 400);
    }
    if (typeof rawValue !== "string" || rawValue.length > maxMetadataValueLength) {
      throw nftError("NFT metadata accepts bounded string values only", "NFT_INVALID_METADATA", 400);
    }
    if (key === "image" && rawValue.trim() !== rawValue) {
      throw nftError("NFT image metadata must be canonical", "NFT_INVALID_METADATA", 400);
    }
    normalized[key] = rawValue;
  }
  let canonical: string;
  try {
    canonical = canonicalizePublicJson(normalized);
  } catch (error) {
    if (error instanceof Error) {
      throw nftError(error.message, "NFT_INVALID_METADATA", 400);
    }
    throw error;
  }
  if (Buffer.byteLength(canonical, "utf8") > maxMetadataBytes) {
    throw nftError("NFT metadata exceeds the configured byte limit", "NFT_POLICY_DENIED", 403);
  }
  return JSON.parse(canonical) as Record<string, string>;
}

export function digestNftMetadata(metadata: Record<string, string>): string {
  return createHash("sha256").update(canonicalizePublicJson(metadata)).digest("hex");
}

function digestCollectionTargetRequest(request: NormalizedCollectionRequest): string {
  return createHash("sha256").update(canonicalizePublicJson({
    walletId: request.walletId,
    executionChainId: request.chainId,
    issueChainId: request.issueChainId,
    symbol: request.symbol,
    seedSymbol: request.seedSymbol,
    name: request.name,
    totalSupply: request.totalSupply,
    burnable: request.burnable,
    metadataDigest: request.metadataDigest,
    feeSymbol: request.feeSymbol,
    maxFee: request.maxFee,
    ...(request.purchasePrepareId === undefined
      ? {}
      : { purchasePrepareId: request.purchasePrepareId }),
    ...(request.royaltyBps === undefined ? {} : { royaltyBps: request.royaltyBps })
  })).digest("hex");
}

function digestListingTargetRequest(request: NormalizedListingRequest): string {
  return createHash("sha256").update(canonicalizePublicJson({
    walletId: request.walletId,
    chainId: request.chainId,
    symbol: request.symbol,
    quantity: request.quantity,
    paymentSymbol: request.paymentSymbol,
    paymentAmount: request.paymentAmount,
    listingDurationSeconds: request.listingDurationSeconds
  })).digest("hex");
}

function digestPurchaseTargetRequest(request: NormalizedPurchaseRequest): string {
  return createHash("sha256").update(canonicalizePublicJson({
    walletId: request.walletId,
    chainId: request.chainId,
    symbol: request.symbol,
    listingId: request.listingId,
    quantity: request.quantity,
    paymentSymbol: request.paymentSymbol,
    maxPayment: request.maxPayment
  })).digest("hex");
}

export function normalizeNftRoyaltyBps(value: number, maxRoyaltyBps: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw nftError("NFT royaltyBps must be an integer between 0 and 10000", "NFT_INVALID_ROYALTY", 400);
  }
  if (!Number.isSafeInteger(maxRoyaltyBps) || maxRoyaltyBps < 0 || maxRoyaltyBps > 10_000) {
    throw new Error("NFT royalty limit must be an integer between 0 and 10000");
  }
  if (value > maxRoyaltyBps) {
    throw nftError("NFT royalty exceeds the configured limit", "NFT_POLICY_DENIED", 403);
  }
  return value;
}

export function calculateNftIntentExpiry(now: Date, ttlMs: number, providerExpiry?: string): string {
  if (
    Number.isNaN(now.getTime()) ||
    !Number.isSafeInteger(ttlMs) ||
    ttlMs < 1 ||
    ttlMs > maxIntentTtlMs
  ) {
    throw new Error(`NFT intent TTL must be an integer between 1 and ${maxIntentTtlMs} milliseconds`);
  }
  const configuredExpiry = now.getTime() + ttlMs;
  if (providerExpiry === undefined) {
    return new Date(configuredExpiry).toISOString();
  }
  const providerTime = Date.parse(providerExpiry);
  if (Number.isNaN(providerTime) || providerTime <= now.getTime()) {
    throw nftError("NFT provider expiry must be a future timestamp", "NFT_QUOTE_EXPIRED", 410);
  }
  return new Date(Math.min(configuredExpiry, providerTime)).toISOString();
}

function calculateListingExpiry(now: Date, durationSeconds: number): string {
  return new Date(now.getTime() + durationSeconds * 1_000).toISOString();
}

function normalizeListingDuration(value: number): number {
  if (!Number.isSafeInteger(value) || value < 60 || value > maxListingDurationSeconds || value % 60 !== 0) {
    throw nftError(
      `listingDurationSeconds must be whole minutes between 60 and ${maxListingDurationSeconds}`,
      "NFT_INVALID_LISTING_EXPIRY",
      400
    );
  }
  return value;
}

export function decimalToAtomicAmount(value: string, decimals: number, field: string): string {
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    throw nftError(`${field} decimals must be an integer between 0 and 18`, "NFT_INVALID_DECIMAL", 400);
  }
  const normalized = normalizePositiveDecimal(value, field);
  const [whole = "0", rawFraction = ""] = normalized.split(".");
  const fraction = rawFraction.replace(/0+$/u, "");
  if (fraction.length > decimals) {
    throw nftError(`${field} exceeds token decimals`, "NFT_INVALID_DECIMAL", 400);
  }
  const atomic = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (atomic > maxSignedInt64) {
    throw nftError(
      `${field} atomic amount exceeds signed int64`,
      field === "quantity" ? "NFT_INVALID_QUANTITY" : "NFT_INVALID_DECIMAL",
      400
    );
  }
  return atomic.toString();
}

export function buildTokenAdapterCreateInput(input: {
  symbol: string;
  tokenName: string;
  seedSymbol: string;
  totalSupply: string;
  issuer: string;
  isBurnable: boolean;
  issueChainId: number;
  owner: string;
  imageUri: string;
}): PublicJsonObject {
  return {
    symbol: input.symbol,
    tokenName: input.tokenName,
    seedSymbol: input.seedSymbol,
    totalSupply: input.totalSupply,
    decimals: 0,
    issuer: input.issuer,
    isBurnable: input.isBurnable,
    issueChainId: input.issueChainId,
    owner: input.owner,
    externalInfo: { value: { __ft_image_uri: input.imageUri } }
  };
}

export function buildNftListContractCall(input: {
  contract: string;
  symbol: string;
  quantityAtomic: string;
  paymentSymbol: string;
  paymentRawAmount: string;
  durationMinutes: number;
  startTime: string;
}): NftExactContractCall {
  const timestamp = toProtobufTimestamp(input.startTime);
  return {
    contract: input.contract,
    method: "ListWithFixedPrice",
    contractInput: {
      symbol: input.symbol,
      price: { symbol: input.paymentSymbol, amount: input.paymentRawAmount },
      quantity: input.quantityAtomic,
      duration: { startTime: timestamp, publicTime: timestamp, durationMinutes: input.durationMinutes },
      whitelists: { whitelists: [] },
      isWhitelistAvailable: false
    }
  };
}

export function buildNftBuyApproveContractCall(input: {
  contract: string;
  symbol: string;
  spender: string;
  amount: string;
}): NftExactContractCall {
  return {
    contract: input.contract,
    method: "Approve",
    contractInput: { symbol: input.symbol, spender: input.spender, amount: input.amount }
  };
}

export function buildNftBuyContractCall(input: {
  contract: string;
  symbol: string;
  seller: string;
  quantity: string;
  paymentSymbol: string;
  unitPriceRaw: string;
  listingStartTime: string;
}): NftExactContractCall {
  return {
    contract: input.contract,
    method: "BatchBuyNow",
    contractInput: {
      symbol: input.symbol,
      fixPriceList: [{
        offerTo: input.seller,
        quantity: input.quantity,
        price: { symbol: input.paymentSymbol, amount: input.unitPriceRaw },
        startTime: toProtobufTimestamp(input.listingStartTime)
      }]
    }
  };
}

export function buildNftTransferContractCall(input: {
  contract: string;
  symbol: string;
  recipient: string;
  amount: string;
}): NftExactContractCall {
  return {
    contract: input.contract,
    method: "Transfer",
    contractInput: { to: input.recipient, symbol: input.symbol, amount: input.amount, memo: "" }
  };
}

function toProtobufTimestamp(value: string): PublicJsonObject {
  const milliseconds = Date.parse(value);
  if (Number.isNaN(milliseconds) || new Date(milliseconds).toISOString() !== value) {
    throw nftError("NFT listing start time is invalid", "NFT_PROVIDER_INVALID_RESPONSE", 502);
  }
  return {
    seconds: Math.floor(milliseconds / 1_000).toString(),
    nanos: (milliseconds % 1_000) * 1_000_000
  };
}

function normalizeAtomicProviderAmount(value: string, field: string, allowZero: boolean): string {
  const normalized = normalizeUnsignedIntegerAmount(value, field);
  if ((!allowZero && normalized === "0") || BigInt(normalized) > maxSignedInt64) {
    throw nftError(`${field} must fit signed int64`, "NFT_PROVIDER_INVALID_RESPONSE", 502);
  }
  return normalized;
}

function addAtomicAmounts(left: string, right: string, field: string): string {
  const leftAmount = normalizeAtomicProviderAmount(left, `${field} left operand`, true);
  const rightAmount = normalizeAtomicProviderAmount(right, `${field} right operand`, true);
  const total = BigInt(leftAmount) + BigInt(rightAmount);
  if (total > maxSignedInt64) {
    throw nftError(`${field} exceeds signed int64`, "NFT_PROVIDER_INVALID_RESPONSE", 502);
  }
  return total.toString();
}

function multiplyDecimalByInteger(decimalValue: string, integerValue: string): string {
  const decimal = parseUnsignedDecimal(decimalValue, "decimalValue");
  const integer = normalizeNftQuantity(integerValue, "integerValue");
  return formatDecimal(decimal.units * BigInt(integer), decimal.scale);
}

function parseUnsignedDecimal(value: string, field: string): { units: bigint; scale: number } {
  const normalized = normalizeUnsignedDecimal(value, field);
  const [whole = "0", fraction = ""] = normalized.split(".");
  return { units: BigInt(`${whole}${fraction}`), scale: fraction.length };
}

function normalizeUnsignedDecimal(value: string, field: string): string {
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    normalized.length > maxDecimalLength ||
    !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(normalized)
  ) {
    throw nftError(`${field} must be an unsigned decimal string`, "NFT_INVALID_DECIMAL", 400);
  }
  return normalized;
}

function normalizeUnsignedIntegerAmount(value: string, field: string): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maxDecimalLength || !/^(?:0|[1-9][0-9]*)$/u.test(normalized)) {
    throw nftError(`${field} must be an unsigned integer string`, "NFT_PROVIDER_INVALID_RESPONSE", 502);
  }
  return normalized;
}

function normalizePositiveDecimal(value: string, field: string): string {
  const normalized = normalizeUnsignedDecimal(value, field);
  if (compareNftDecimalStrings(normalized, "0") === 0) {
    throw nftError(`${field} must be greater than zero`, "NFT_INVALID_DECIMAL", 400);
  }
  return normalized;
}

function normalizeConfiguredPositiveInteger(value: string, field: string): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maxDecimalLength || !/^[1-9][0-9]*$/u.test(normalized)) {
    throw new Error(`${field} must be a positive integer string`);
  }
  return normalized;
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

function assertAllowedPrefix(symbol: string, allowedPrefixes: readonly string[]): void {
  const prefix = symbolPrefix(symbol);
  if (!allowedPrefixes.includes(prefix)) {
    throw nftError("NFT symbol prefix is not allowlisted", "NFT_POLICY_DENIED", 403);
  }
}

function symbolPrefix(symbol: string): string {
  return symbol.slice(0, symbol.lastIndexOf("-"));
}

function normalizeTokenSymbol(value: string, field: string): string {
  const symbol = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}$/u.test(symbol)) {
    throw nftError(`${field} is invalid`, "NFT_INVALID_PAYMENT", 400);
  }
  return symbol;
}

function normalizeSeedSymbol(value: string): string {
  const symbol = value.trim().toUpperCase();
  if (!/^SEED-[1-9][0-9]{0,15}$/u.test(symbol)) {
    throw nftError("seedSymbol must use SEED-positiveInteger", "NFT_INVALID_SEED", 400);
  }
  return symbol;
}

function normalizeIdentifier(value: string, field: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(normalized)) {
    throw nftError(`${field} is invalid`, "NFT_INVALID_IDENTIFIER", 400);
  }
  return normalized;
}

function normalizeText(value: string, field: string, maxLength: number): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maxLength) {
    throw nftError(`${field} is invalid`, "NFT_INVALID_INPUT", 400);
  }
  return normalized;
}

function normalizeBoolean(value: boolean, field: string): boolean {
  if (typeof value !== "boolean") {
    throw nftError(`${field} must be boolean`, "NFT_INVALID_INPUT", 400);
  }
  return value;
}

function normalizeChainId(value: string): ChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw nftError("Unsupported aelf chainId", "INVALID_CHAIN", 400);
  }
  return value;
}

function resolveAddress(value: string, chainId: ChainId, field: string): string {
  try {
    return resolveAelfAddressForChain(value, chainId).address;
  } catch {
    throw nftError(`${field} is not a valid address for ${chainId}`, "NFT_INVALID_RECIPIENT", 400);
  }
}

function assertOwnedItem(
  item: EforestItem,
  chainId: ChainId,
  symbol: string,
  ownerAddress: string,
  quantity: string
): void {
  if (item.chainId !== chainId || item.symbol !== symbol || item.owner !== ownerAddress) {
    throw nftError("NFT item does not match the owned request", "NFT_ITEM_NOT_OWNED", 409);
  }
  let supply: string;
  try {
    supply = normalizeNftQuantity(item.supply, "item.supply");
  } catch {
    throw nftError("NFT item supply is invalid", "NFT_PROVIDER_INVALID_RESPONSE", 502);
  }
  if (compareNftDecimalStrings(supply, quantity) < 0) {
    throw nftError("NFT item quantity is insufficient", "NFT_INSUFFICIENT_QUANTITY", 409);
  }
}

function assertNftItemOwner(
  item: EforestItem,
  chainId: ChainId,
  symbol: string,
  ownerAddress: string
): void {
  if (item.chainId !== chainId || item.symbol !== symbol || item.owner !== ownerAddress) {
    throw nftError("NFT item does not match the owned request", "NFT_ITEM_NOT_OWNED", 409);
  }
}

function assertBoundMarket(market: NftMarketExecutionDetail, request: NormalizedPurchaseRequest): void {
  if (
    market.chainId !== request.chainId ||
    market.symbol !== request.symbol ||
    market.listingId !== request.listingId ||
    market.paymentSymbol !== request.paymentSymbol ||
    market.nftDecimals !== 0 ||
    !Number.isSafeInteger(market.paymentDecimals) ||
    market.status !== "ACTIVE"
  ) {
    throw nftError("NFT listing does not match the purchase request", "NFT_LISTING_INVALID", 409);
  }
  let listedQuantity: string;
  try {
    listedQuantity = normalizeNftQuantity(market.quantity, "market.quantity");
    normalizePositiveDecimal(market.price, "market.price");
    toProtobufTimestamp(market.startTime);
  } catch {
    throw nftError("NFT listing response is invalid", "NFT_PROVIDER_INVALID_RESPONSE", 502);
  }
  if (compareNftDecimalStrings(listedQuantity, request.quantity) < 0) {
    throw nftError("NFT listing quantity is insufficient", "NFT_INSUFFICIENT_QUANTITY", 409);
  }
}

function assertBoundPurchaseQuote(
  quote: NftPriceExecutionQuote,
  market: NftMarketExecutionDetail,
  request: NormalizedPurchaseRequest,
  now: Date
): void {
  if (
    quote.chainId !== request.chainId ||
    quote.symbol !== request.symbol ||
    quote.listingId !== request.listingId ||
    quote.quantity !== request.quantity ||
    quote.paymentSymbol !== request.paymentSymbol ||
    quote.seller !== market.seller ||
    quote.startTime !== market.startTime ||
    quote.nftDecimals !== market.nftDecimals ||
    quote.paymentDecimals !== market.paymentDecimals ||
    market.expiresAt === undefined ||
    Date.parse(quote.expiresAt) !== Date.parse(market.expiresAt)
  ) {
    throw nftError("NFT quote does not match the selected listing", "NFT_QUOTE_INVALID", 502);
  }
  try {
    const unitPrice = normalizePositiveDecimal(quote.unitPrice, "quote.unitPrice");
    const totalPrice = normalizePositiveDecimal(quote.totalPrice, "quote.totalPrice");
    if (compareNftDecimalStrings(unitPrice, market.price) !== 0) {
      throw new Error("unit price mismatch");
    }
    const expectedTotal = multiplyDecimalByInteger(unitPrice, request.quantity);
    if (compareNftDecimalStrings(totalPrice, expectedTotal) !== 0) {
      throw new Error("total mismatch");
    }
    const observed = Date.parse(quote.observedAt);
    const expires = Date.parse(quote.expiresAt);
    if (Number.isNaN(observed) || Number.isNaN(expires) || observed > now.getTime() || expires <= now.getTime()) {
      throw new Error("timestamp mismatch");
    }
  } catch {
    throw nftError("NFT quote amount or expiry is invalid", "NFT_QUOTE_INVALID", 502);
  }
}

function targetForOperation(operation: NftDispatchOperation, context: NftWriteContext): string {
  if (operation === "TOKEN_SEED_PURCHASE") {
    if (context.symbolRegister === undefined) throw new Error("NFT SEED symbol register is unavailable");
    return context.symbolRegister;
  }
  if (operation === "NFT_SEED_PAYMENT_APPROVE") {
    return context.multiTokenContract;
  }
  if (operation === "NFT_LIST" || operation === "NFT_BUY") {
    return context.marketContract;
  }
  if (operation === "NFT_COLLECTION_CREATE") {
    return context.collectionContract;
  }
  return context.multiTokenContract;
}

function assertNftCreateInputBinding(
  intent: TxIntent,
  metadata: ReturnType<typeof assertDomainMetadata>,
  context: NftWriteContext
): void {
  if (intent.operation === "NFT_COLLECTION_CREATE_APPROVE") {
    assertCollectionApproveBinding(intent, metadata, context);
    return;
  }
  if (intent.operation !== "NFT_COLLECTION_CREATE" && intent.operation !== "NFT_ITEM_CREATE") {
    return;
  }
  const payload = parsePublicRecord(metadata.domainPayloadJson);
  const summary = parsePublicRecord(metadata.summaryJson);
  const snapshot = parsePublicRecord(metadata.providerSnapshotJson);
  const metadataEnvelope = isRecord(payload.metadata) ? payload.metadata : undefined;
  const workflowPayload = isRecord(metadataEnvelope?.workflowPayload)
    ? metadataEnvelope.workflowPayload
    : undefined;
  const createInput = isRecord(metadataEnvelope?.createInput) ? metadataEnvelope.createInput : undefined;
  const executionPolicy = isRecord(metadataEnvelope?.executionPolicy)
    ? metadataEnvelope.executionPolicy
    : undefined;
  const summaryCreateInput = isRecord(summary.createInput) ? summary.createInput : undefined;
  const summaryExecutionPolicy = isRecord(summary.executionPolicy) ? summary.executionPolicy : undefined;
  const simulation = isRecord(snapshot.simulation) ? snapshot.simulation : undefined;
  const simulatedCreateInput = isRecord(simulation?.createInput) ? simulation.createInput : undefined;
  const externalInfo = isRecord(createInput?.externalInfo) ? createInput.externalInfo : undefined;
  const externalInfoValue = toStringMap(externalInfo?.value);
  const workflowMetadata = toStringMap(workflowPayload?.metadata);
  const expectedExternalInfo = intent.operation === "NFT_COLLECTION_CREATE"
    ? { __ft_image_uri: workflowMetadata?.image ?? "" }
    : workflowMetadata;
  const exactCreateKeys = [
    "decimals",
    "externalInfo",
    "isBurnable",
    "issueChainId",
    "issuer",
    "owner",
    ...(intent.operation === "NFT_COLLECTION_CREATE" ? ["seedSymbol"] : []),
    "symbol",
    "tokenName",
    "totalSupply"
  ];
  const fee = isRecord(executionPolicy?.fee) ? executionPolicy.fee : undefined;
  const issueChainId = payload.issueChainId === "AELF" || payload.issueChainId === "tDVV"
    ? payload.issueChainId
    : undefined;

  if (
    workflowPayload === undefined ||
    createInput === undefined ||
    executionPolicy === undefined ||
    summaryCreateInput === undefined ||
    summaryExecutionPolicy === undefined ||
    simulatedCreateInput === undefined ||
    externalInfo === undefined ||
    externalInfoValue === undefined ||
    workflowMetadata === undefined ||
    expectedExternalInfo === undefined ||
    !hasExactKeys(createInput, exactCreateKeys) ||
    !hasExactKeys(externalInfo, ["value"]) ||
    canonicalizePublicJson(createInput) !== canonicalizePublicJson(summaryCreateInput) ||
    canonicalizePublicJson(createInput) !== canonicalizePublicJson(simulatedCreateInput) ||
    canonicalizePublicJson(executionPolicy) !== canonicalizePublicJson(summaryExecutionPolicy) ||
    canonicalizePublicJson(externalInfoValue) !== canonicalizePublicJson(expectedExternalInfo) ||
    createInput.symbol !== payload.symbol ||
    createInput.symbol !== workflowPayload.symbol ||
    createInput.symbol !== summary.symbol ||
    createInput.tokenName !== payload.name ||
    createInput.tokenName !== workflowPayload.name ||
    createInput.owner !== context.ownerAddress ||
    createInput.owner !== payload.owner ||
    createInput.owner !== workflowPayload.owner ||
    createInput.issuer !== context.ownerAddress ||
    createInput.issuer !== payload.issuer ||
    createInput.issuer !== workflowPayload.issuer ||
    createInput.totalSupply !== payload.totalSupply ||
    createInput.totalSupply !== workflowPayload.totalSupply ||
    createInput.totalSupply !== summary.totalSupply ||
    !isSignedInt64String(createInput.totalSupply) ||
    createInput.isBurnable !== payload.burnable ||
    createInput.isBurnable !== workflowPayload.burnable ||
    createInput.isBurnable !== summary.burnable ||
    createInput.decimals !== 0 ||
    issueChainId === undefined ||
    createInput.issueChainId !== numericChainIds[issueChainId] ||
    workflowPayload.issueChainId !== issueChainId ||
    summary.issueChainId !== issueChainId ||
    metadataEnvelope?.metadataDigest !== digestNftMetadata(workflowMetadata) ||
    summary.metadataDigest !== metadataEnvelope?.metadataDigest ||
    fee?.symbol !== summary.feeSymbol ||
    fee?.maxAmount !== summary.maxFee
  ) {
    throw nftError("NFT Create input binding is invalid", "NFT_CREATE_INPUT_MISMATCH", 409);
  }

  if (intent.operation === "NFT_COLLECTION_CREATE") {
    const missionCollection = isMissionNftCollectionSymbol(String(createInput.symbol));
    const expectedExecutionChain = missionCollection ? "tDVV" : "AELF";
    const payloadSeedEvidence = isRecord(payload.confirmedSeedEvidence)
      ? payload.confirmedSeedEvidence
      : undefined;
    const summarySeedEvidence = isRecord(summary.confirmedSeedEvidence)
      ? summary.confirmedSeedEvidence
      : undefined;
    const simulatedSeedEvidence = isRecord(simulation?.confirmedSeedEvidence)
      ? simulation.confirmedSeedEvidence
      : undefined;
    const missionEvidenceBound =
      intent.workflowId !== null &&
      intent.workflowId !== undefined &&
      summary.workflowId === intent.workflowId &&
      typeof summary.purchasePrepareId === "string" &&
      payloadSeedEvidence !== undefined &&
      summarySeedEvidence !== undefined &&
      simulatedSeedEvidence !== undefined &&
      canonicalizePublicJson(payloadSeedEvidence as PublicJsonObject) ===
        canonicalizePublicJson(summarySeedEvidence as PublicJsonObject) &&
      canonicalizePublicJson(payloadSeedEvidence as PublicJsonObject) ===
        canonicalizePublicJson(simulatedSeedEvidence as PublicJsonObject) &&
      payloadSeedEvidence.purchasePrepareId === summary.purchasePrepareId &&
      payloadSeedEvidence.seedSymbol === createInput.seedSymbol &&
      payloadSeedEvidence.tokenSymbol === createInput.symbol &&
      sameAelfOwner(payloadSeedEvidence.owner, context.ownerAddress) &&
      payloadSeedEvidence.balanceRaw === "1";
    if (
      intent.chainId !== expectedExecutionChain ||
      payload.tokenAdapterContract !== context.collectionContract ||
      summary.tokenAdapterContract !== context.collectionContract ||
      summary.multiTokenContract !== context.multiTokenContract ||
      summary.tokenContract !== context.multiTokenContract ||
      summary.spender !== context.collectionContract ||
      summary.executionChainId !== expectedExecutionChain ||
      typeof createInput.seedSymbol !== "string" ||
      createInput.seedSymbol !== workflowPayload.seedSymbol ||
      createInput.seedSymbol !== summary.seedSymbol ||
      summary.requiredAllowance !== "1" ||
      (missionCollection
        ? !missionEvidenceBound
        : intent.workflowId === null || intent.workflowId === undefined
          ? summary.workflowId !== undefined || summary.prerequisitePrepareId !== undefined
          : summary.workflowId !== intent.workflowId || typeof summary.prerequisitePrepareId !== "string") ||
      workflowPayload.parentSymbol !== undefined ||
      executionPolicy.seedCost !== undefined ||
      simulation?.method !== "CreateToken" ||
      simulation.contract !== context.collectionContract
    ) {
      throw nftError("NFT collection seed binding is invalid", "NFT_CREATE_INPUT_MISMATCH", 409);
    }
    return;
  }

  const parentSymbol = typeof payload.parentSymbol === "string" ? payload.parentSymbol : undefined;
  const missionItem = parentSymbol !== undefined && isMissionNftCollectionSymbol(parentSymbol);
  const payloadSync = isRecord(payload.collectionSyncEvidence)
    ? payload.collectionSyncEvidence
    : undefined;
  const summarySync = isRecord(summary.collectionSyncEvidence)
    ? summary.collectionSyncEvidence
    : undefined;
  const simulatedSync = isRecord(simulation?.collectionSyncEvidence)
    ? simulation.collectionSyncEvidence
    : undefined;
  const missionSyncBound =
    payloadSync !== undefined &&
    summarySync !== undefined &&
    simulatedSync !== undefined &&
    canonicalizePublicJson(payloadSync as PublicJsonObject) ===
      canonicalizePublicJson(summarySync as PublicJsonObject) &&
    canonicalizePublicJson(payloadSync as PublicJsonObject) ===
      canonicalizePublicJson(simulatedSync as PublicJsonObject) &&
    payloadSync.assetType === "NFT_COLLECTION" &&
    payloadSync.chainId === "tDVV" &&
    payloadSync.symbol === parentSymbol &&
    payloadSync.owner === context.ownerAddress &&
    payloadSync.totalSupplyRaw === "1" &&
    payloadSync.decimals === 0;
  if (
    payload.nftContract !== context.multiTokenContract ||
    summary.nftContract !== context.multiTokenContract ||
    parentSymbol === undefined ||
    workflowPayload.parentSymbol !== parentSymbol ||
    summary.parentSymbol !== parentSymbol ||
    symbolPrefix(parentSymbol) !== symbolPrefix(String(createInput.symbol)) ||
    createInput.parentSymbol !== undefined ||
    createInput.seedSymbol !== undefined ||
    workflowPayload.seedSymbol !== undefined ||
    (missionItem
      ? !missionSyncBound
      : payloadSync !== undefined || summarySync !== undefined || simulatedSync !== undefined)
  ) {
    throw nftError("NFT item parent binding is invalid", "NFT_CREATE_INPUT_MISMATCH", 409);
  }
}

function assertCollectionApproveBinding(
  intent: TxIntent,
  metadata: ReturnType<typeof assertDomainMetadata>,
  context: NftWriteContext
): void {
  const payload = parsePublicRecord(metadata.domainPayloadJson);
  const summary = parsePublicRecord(metadata.summaryJson);
  const snapshot = parsePublicRecord(metadata.providerSnapshotJson);
  const simulation = isRecord(snapshot.simulation) ? snapshot.simulation : undefined;
  const summaryEvidence = isRecord(summary.confirmedSeedEvidence)
    ? summary.confirmedSeedEvidence
    : undefined;
  const simulationEvidence = isRecord(simulation?.confirmedSeedEvidence)
    ? simulation.confirmedSeedEvidence
    : undefined;
  const expectedExecutionChain = isMissionNftCollectionSymbol(String(summary.collectionSymbol))
    ? "tDVV"
    : "AELF";
  const missionEvidenceValid = summary.purchasePrepareId === undefined
    ? summaryEvidence === undefined && simulationEvidence === undefined
    : summaryEvidence !== undefined &&
      simulationEvidence !== undefined &&
      canonicalizePublicJson(summaryEvidence as PublicJsonObject) ===
        canonicalizePublicJson(simulationEvidence as PublicJsonObject) &&
      summaryEvidence.purchasePrepareId === summary.purchasePrepareId &&
      summaryEvidence.seedSymbol === summary.seedSymbol &&
      sameAelfOwner(summaryEvidence.owner, context.ownerAddress) &&
      summaryEvidence.balanceRaw === "1";
  if (
    intent.chainId !== expectedExecutionChain ||
    metadata.workflowStage !== "PREREQUISITE" ||
    intent.workflowId === null ||
    intent.workflowId === undefined ||
    summary.workflowId !== intent.workflowId ||
    summary.walletId !== intent.walletId ||
    summary.owner !== context.ownerAddress ||
    summary.executionChainId !== expectedExecutionChain ||
    payload.symbol !== summary.seedSymbol ||
    payload.amount !== "1" ||
    summary.requiredAllowance !== "1" ||
    payload.spender !== context.collectionContract ||
    payload.spender !== summary.spender ||
    summary.tokenAdapterContract !== context.collectionContract ||
    payload.tokenContract !== context.multiTokenContract ||
    payload.tokenContract !== summary.tokenContract ||
    payload.issueChainId !== summary.issueChainId ||
    simulation?.method !== "Approve" ||
    simulation.seedSymbol !== payload.symbol ||
    simulation.requiredAllowance !== "1" ||
    simulation.tokenContract !== payload.tokenContract ||
    simulation.spender !== payload.spender ||
    simulation.executionChainId !== expectedExecutionChain ||
    simulation.issueChainId !== payload.issueChainId ||
    simulation.targetRequestDigest !== summary.targetRequestDigest ||
    !missionEvidenceValid
  ) {
    throw nftError("NFT collection SEED approval binding is invalid", "NFT_CREATE_INPUT_MISMATCH", 409);
  }
}

function assertNftContractCallBinding(
  intent: TxIntent,
  metadata: ReturnType<typeof assertDomainMetadata>,
  context: NftWriteContext
): void {
  if (
    intent.operation !== "NFT_LIST_APPROVE" &&
    intent.operation !== "NFT_LIST" &&
    intent.operation !== "NFT_BUY_APPROVE" &&
    intent.operation !== "NFT_BUY" &&
    intent.operation !== "NFT_TRANSFER"
  ) {
    return;
  }
  const payload = parsePublicRecord(metadata.domainPayloadJson);
  const summary = parsePublicRecord(metadata.summaryJson);
  const snapshot = parsePublicRecord(metadata.providerSnapshotJson);
  const simulation = isRecord(snapshot.simulation) ? snapshot.simulation : undefined;
  const simulatedCall = isRecord(simulation?.contractCall) ? simulation.contractCall : undefined;
  let expected: NftExactContractCall;
  try {
    if (intent.operation === "NFT_LIST_APPROVE") {
      expected = buildNftBuyApproveContractCall({
        contract: boundString(summary.tokenContract),
        symbol: boundString(summary.symbol),
        spender: boundString(summary.spender),
        amount: boundString(summary.targetAllowanceRaw)
      });
    } else if (intent.operation === "NFT_LIST") {
      const durationSeconds = boundInteger(summary.listingDurationSeconds);
      expected = buildNftListContractCall({
        contract: boundString(summary.marketplaceContract),
        symbol: boundString(summary.symbol),
        quantityAtomic: boundString(summary.quantityAtomic),
        paymentSymbol: boundString(summary.paymentSymbol),
        paymentRawAmount: boundString(summary.paymentRawAmount),
        durationMinutes: durationSeconds / 60,
        startTime: boundString(summary.listingStartTime)
      });
    } else if (intent.operation === "NFT_BUY_APPROVE") {
      expected = buildNftBuyApproveContractCall({
        contract: boundString(summary.tokenContract),
        symbol: boundString(summary.paymentSymbol),
        spender: boundString(summary.spender),
        amount: boundString(summary.targetAllowanceRaw)
      });
    } else if (intent.operation === "NFT_BUY") {
      expected = buildNftBuyContractCall({
        contract: boundString(summary.marketplaceContract),
        symbol: boundString(summary.symbol),
        seller: boundString(summary.seller),
        quantity: "1",
        paymentSymbol: boundString(summary.paymentSymbol),
        unitPriceRaw: boundString(summary.unitPriceRaw),
        listingStartTime: boundString(summary.listingStartTime)
      });
    } else {
      expected = buildNftTransferContractCall({
        contract: boundString(summary.nftContract),
        symbol: boundString(summary.symbol),
        recipient: boundString(summary.recipient),
        amount: boundString(summary.quantity)
      });
    }
  } catch {
    throw nftError("NFT exact contract input binding is invalid", "NFT_CONTRACT_INPUT_MISMATCH", 409);
  }

  const summaryContractsValid = intent.operation === "NFT_TRANSFER"
    ? summary.nftContract === context.multiTokenContract
    : summary.marketplaceContract === context.marketContract &&
      summary.tokenContract === context.multiTokenContract &&
      summary.spender === context.marketContract;
  if (
    simulatedCall === undefined ||
    !summaryContractsValid ||
    payload.contract !== intent.toAddress ||
    canonicalizePublicJson(payload) !== canonicalizePublicJson(expected) ||
    canonicalizePublicJson(simulatedCall) !== canonicalizePublicJson(expected)
  ) {
    throw nftError("NFT exact contract input binding is invalid", "NFT_CONTRACT_INPUT_MISMATCH", 409);
  }
}

function boundString(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("bound string is missing");
  }
  return value;
}

function boundInteger(value: unknown): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error("bound integer is missing");
  }
  return value as number;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return actual.length === sortedExpected.length && actual.every((key, index) => key === sortedExpected[index]);
}

function toStringMap(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return Object.values(value).every((entry) => typeof entry === "string")
    ? value as Record<string, string>
    : undefined;
}

function isSignedInt64String(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]*$/u.test(value) && BigInt(value) <= maxSignedInt64;
}

function assertNftExpiryBinding(intent: TxIntent, metadata: ReturnType<typeof assertDomainMetadata>): void {
  const payload = parsePublicRecord(metadata.domainPayloadJson);
  const summary = parsePublicRecord(metadata.summaryJson);
  const snapshot = parsePublicRecord(metadata.providerSnapshotJson);
  const intentExpiry = canonicalTimestamp(intent.expiresAt);
  const snapshotExpiry = canonicalTimestamp(snapshot.expiresAt);
  const approvedDeadline = canonicalTimestamp(
    intent.operation === "NFT_SEED_PAYMENT_APPROVE" || intent.operation === "TOKEN_SEED_PURCHASE"
      ? summary.quoteExpiresAt
      : summary.deadline
  );
  if (snapshotExpiry !== intentExpiry || approvedDeadline !== intentExpiry) {
    throw nftError("NFT intent expiry binding is invalid", "NFT_EXPIRY_MISMATCH", 409);
  }

  if (intent.operation === "NFT_COLLECTION_CREATE" || intent.operation === "NFT_ITEM_CREATE") {
    const metadataEnvelope = isRecord(payload.metadata) ? payload.metadata : undefined;
    const executionPolicy = isRecord(metadataEnvelope?.executionPolicy)
      ? metadataEnvelope.executionPolicy
      : undefined;
    if (canonicalTimestamp(executionPolicy?.deadline) !== intentExpiry) {
      throw nftError("NFT create deadline binding is invalid", "NFT_EXPIRY_MISMATCH", 409);
    }
  }

  if (intent.operation === "NFT_BUY" || intent.operation === "NFT_BUY_APPROVE") {
    const quote = isRecord(snapshot.quote) ? snapshot.quote : undefined;
    const listingExpiry = canonicalTimestamp(summary.listingExpiry);
    if (
      listingExpiry !== canonicalTimestamp(quote?.expiresAt) ||
      Date.parse(listingExpiry) < Date.parse(intentExpiry)
    ) {
      throw nftError("NFT purchase expiry binding is invalid", "NFT_EXPIRY_MISMATCH", 409);
    }
  }

  if (intent.operation === "NFT_LIST" || intent.operation === "NFT_LIST_APPROVE") {
    const simulation = isRecord(snapshot.simulation) ? snapshot.simulation : undefined;
    if (canonicalTimestamp(summary.listingExpiresAt) !== canonicalTimestamp(simulation?.listingExpiresAt)) {
      throw nftError("NFT listing expiry binding is invalid", "NFT_EXPIRY_MISMATCH", 409);
    }
  }
}

function canonicalTimestamp(value: unknown): string {
  if (typeof value !== "string") {
    throw nftError("NFT expiry metadata is invalid", "NFT_EXPIRY_MISMATCH", 409);
  }
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    throw nftError("NFT expiry metadata is invalid", "NFT_EXPIRY_MISMATCH", 409);
  }
  return new Date(timestamp).toISOString();
}

function persistedSummary(intent: TxIntent): Record<string, unknown> {
  const metadata = assertDomainMetadata(intent);
  return parsePublicRecord(metadata.summaryJson);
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
    throw nftError("Persisted NFT intent metadata is incomplete", "NFT_INTENT_INVALID", 500, true);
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
    throw nftError("Persisted NFT intent failed integrity validation", "NFT_INTENT_INVALID", 500, true);
  }
}

function parsePublicRecord(json: string): Record<string, unknown> {
  const value: unknown = JSON.parse(json);
  if (!isRecord(value)) {
    throw nftError("Persisted NFT metadata is invalid", "NFT_INTENT_INVALID", 500, true);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLegacyNftOperation(value: NftDispatchOperation): value is NftOperationKind {
  return nftOperationValues.includes(value as NftOperationKind);
}

function isNftDispatchOperation(value: string): value is NftDispatchOperation {
  return value === "NFT_SEED_PAYMENT_APPROVE" ||
    value === "TOKEN_SEED_PURCHASE" ||
    nftOperationValues.includes(value as NftOperationKind);
}

const nftOperationValues: readonly NftOperationKind[] = [
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER"
] as const;

function assertSendStatus(status: TxIntentStatus): void {
  if (status === "DENIED") {
    throw nftError("NFT prepared transaction approval was denied", "APPROVAL_DENIED", 403);
  }
  if (status === "FAILED") {
    throw nftError("NFT prepared transaction has failed", "TRANSACTION_FAILED", 409);
  }
}

function toTerminalResult(intent: TxIntent): DispatchPublicResult | undefined {
  if (intent.status !== "SENT" && intent.status !== "TX_PENDING" && intent.status !== "CONFIRMED") {
    return undefined;
  }
  if (intent.txId === null || intent.txId === undefined) {
    throw nftError("Persisted NFT terminal intent has no transaction ID", "NFT_INTENT_INVALID", 500, true);
  }
  return {
    prepareId: intent.id,
    txId: intent.txId,
    status: intent.status,
    chainId: intent.chainId
  };
}

function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw nftError("NyxID user identity is required", "UNAUTHORIZED", 401);
  }
  return identity.userId;
}

function idempotencyMismatch(): GatewayHttpError {
  return nftError("Idempotency key is bound to a different payload", "IDEMPOTENCY_PAYLOAD_MISMATCH", 409);
}

function nftError(message: string, code: string, statusCode: number, retriable = false): GatewayHttpError {
  return new GatewayHttpError(message, { code, statusCode, retriable });
}
