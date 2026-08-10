import {
  LIVE_CASE_CATALOG,
  livePrerequisiteNextAction,
  type ExternalPrerequisiteCode,
  type LiveBudgetClass,
  type LiveCaseClassification,
  type LiveCaseId,
  type LiveChainId
} from "./live-acceptance.js";

const digestPattern = /^[0-9a-f]{64}$/u;
const tokenSymbolPattern = /^[A-Z]{1,10}$/u;

export type LiveCasePrerequisiteCode =
  | "ENDPOINT"
  | "ASSET"
  | "BALANCE"
  | "LIQUIDITY"
  | "STABLE_QUOTE"
  | "TOKEN_APPROVAL"
  | "CONTRACT_SET"
  | "CASE_IDENTITY"
  | "FRESHNESS"
  | "ALREADY_CONFIRMED"
  | "OWNER_WALLET"
  | "RECIPIENT"
  | "ALLOWANCE"
  | "HARMLESS_CONTRACT"
  | "PROPOSER_AUTHORITY"
  | "ACTIVE_PROPOSAL"
  | "VOTER_AUTHORITY"
  | "DISPOSABLE_SYMBOL"
  | "CREATOR_AUTHORITY"
  | "OWNED_COLLECTION"
  | "OWNED_ITEM"
  | "ACTIVE_LISTING"
  | "MAINCHAIN_FUNDING"
  | "TOKEN_CREATE_SYNC"
  | "ISSUE_AUTHORITY";

export type LiveCaseReadinessResult =
  | Readonly<{ status: "READY" }>
  | Readonly<{
      status: "BLOCKED_EXTERNAL";
      prerequisiteCode: LiveCasePrerequisiteCode;
      nextAction: string;
    }>;

export interface LiveCaseBinding {
  readonly caseId: LiveCaseId;
  readonly chainId: LiveChainId;
  readonly evaluatedAt: string;
  readonly observedAt: string;
  readonly expiresAt: string;
  readonly endpointReady: boolean;
  readonly configurationReady: boolean;
  readonly requestedIdentity: string;
  readonly observedIdentity: string;
  readonly reviewedCaseDigest: string;
  readonly observedCaseDigest: string;
  readonly expectedContractSetHash: string;
  readonly observedContractSetHash: string;
}

export interface WalletExposureFacts {
  readonly ownerWalletReady: boolean;
  readonly ownerAuthority: boolean;
  readonly recipientReady: boolean;
  readonly valueRaw: string;
  readonly allowanceExposureRaw: string;
  readonly feeRaw: string;
  readonly balanceRaw: string;
  readonly allowanceRaw: string;
  readonly requiredAllowanceRaw: string;
  readonly caseCapRaw: string;
  readonly operatorRemainingRaw: string;
}

export interface AwakenPairFacts {
  readonly chainId: "tDVV";
  readonly symbolIn: "ELF";
  readonly symbolOut: "USDT";
  readonly pairIdentityMatches: boolean;
  readonly routerContractsMatch: boolean;
  readonly liquidityRaw: string;
}

export interface AwakenQuoteFacts {
  readonly chainId: "tDVV";
  readonly symbolIn: "ELF";
  readonly symbolOut: "USDT";
  readonly amountInRaw: string;
  readonly amountOutRaw: string;
  readonly routeIdentityMatches: boolean;
  readonly quotedAt: string;
  readonly expiresAt: string;
}

export interface DaoProposalFacts {
  readonly chainId: "tDVV";
  readonly proposalIdMatches: boolean;
  readonly active: boolean;
  readonly targetAndMethodMatch: boolean;
  readonly expiresAt: string;
}

export interface NftListingFacts {
  readonly chainId: "tDVV";
  readonly listingIdMatches: boolean;
  readonly sellerMatches: boolean;
  readonly active: boolean;
  readonly quantity: number;
  readonly observedAt: string;
  readonly expiresAt: string;
}

export interface NftPriceQuoteFacts {
  readonly chainId: "tDVV";
  readonly listingIdMatches: boolean;
  readonly sellerMatches: boolean;
  readonly quantity: number;
  readonly totalPriceRaw: string;
  readonly observedAt: string;
  readonly expiresAt: string;
}

export interface TokenSeedQuoteFacts {
  readonly symbol: string;
  readonly tokenType: "FT";
  readonly status: "AVAILABLE" | "AUCTION" | "REGISTERED" | "UNKNOWN";
  readonly priceSymbol?: "ELF";
  readonly priceAmount?: string;
  readonly quoteId: string;
  readonly contractSetHash: string;
  readonly quotedAt: string;
  readonly expiresAt: string;
}

interface BoundFacts<Classification extends string> {
  readonly classification: Classification;
  readonly binding: LiveCaseBinding;
}

export interface CoreTransferFacts extends BoundFacts<"CORE_TRANSFER"> {
  readonly wallet: WalletExposureFacts;
  readonly tokenSymbol: "ELF";
  readonly recipientReady: boolean;
  readonly alreadyConfirmed: boolean;
}

export interface CoreContractFacts extends BoundFacts<"CORE_CONTRACT"> {
  readonly wallet: WalletExposureFacts;
  readonly harmlessContractReady: boolean;
  readonly reviewedMethodReady: boolean;
  readonly callerAuthority: boolean;
}

export interface AwakenSwapFacts extends BoundFacts<"AWAKEN_SWAP"> {
  readonly wallet: WalletExposureFacts;
  readonly pair: AwakenPairFacts;
  readonly quote: AwakenQuoteFacts;
}

export interface DaoProposalCreateFacts extends BoundFacts<"DAO_PROPOSAL_CREATE"> {
  readonly wallet: WalletExposureFacts;
  readonly proposerAuthority: boolean;
  readonly harmlessTargetReady: boolean;
  readonly proposalFixtureReady: boolean;
}

export interface DaoVoteFacts extends BoundFacts<"DAO_VOTE"> {
  readonly wallet: WalletExposureFacts;
  readonly proposal: DaoProposalFacts;
  readonly voterAuthority: boolean;
  readonly votingPowerRaw: string;
}

export interface NftCollectionCreateFacts extends BoundFacts<"NFT_COLLECTION_CREATE"> {
  readonly wallet: WalletExposureFacts;
  readonly symbol: string;
  readonly disposableSymbol: boolean;
  readonly creatorAuthority: boolean;
  readonly seedAvailable: boolean;
  readonly quantity: number;
}

export interface NftItemCreateFacts extends BoundFacts<"NFT_ITEM_CREATE"> {
  readonly wallet: WalletExposureFacts;
  readonly collectionScopeReady: boolean;
  readonly collectionMatchCount: number;
  readonly ownedCollection: boolean;
  readonly creatorAuthority: boolean;
  readonly metadataDigestMatches: boolean;
  readonly recipientReady: boolean;
  readonly quantity: number;
}

export interface NftListingGateFacts extends BoundFacts<"NFT_LISTING"> {
  readonly wallet: WalletExposureFacts;
  readonly itemScopeReady: boolean;
  readonly itemMatchCount: number;
  readonly ownedItem: boolean;
  readonly marketplaceReady: boolean;
  readonly listingTermsBounded: boolean;
  readonly listingExpiresAt: string;
  readonly quantity: number;
}

export interface NftPurchaseFacts extends BoundFacts<"NFT_PURCHASE"> {
  readonly wallet: WalletExposureFacts;
  readonly listingScopeReady: boolean;
  readonly listingMatchCount: number;
  readonly listing: NftListingFacts;
  readonly quote: NftPriceQuoteFacts;
  readonly quantity: number;
}

export interface NftTransferFacts extends BoundFacts<"NFT_TRANSFER"> {
  readonly wallet: WalletExposureFacts;
  readonly itemScopeReady: boolean;
  readonly itemMatchCount: number;
  readonly ownedItem: boolean;
  readonly recipientReady: boolean;
  readonly quantity: number;
}

export interface TokenQuoteGateFacts extends BoundFacts<"TOKEN_QUOTE"> {
  readonly symbol: string;
  readonly quote: TokenSeedQuoteFacts;
  readonly providerPackageVersion: string;
  readonly expectedProviderPackageVersion: string;
  readonly valueRaw: "0";
  readonly allowanceRaw: "0";
  readonly effectCount: 0;
  readonly tokenBudgetStatus: "UNAPPROVED";
}

export interface TokenSeedPurchaseFacts extends BoundFacts<"TOKEN_SEED_PURCHASE"> {
  readonly mainChainFundingCurrent: boolean;
  readonly tdvvFundingCurrent: boolean;
  readonly tokenBudgetStatus: "UNAPPROVED" | "APPROVED";
  readonly completeTokenCap: boolean;
}

export interface TokenCreateFacts extends BoundFacts<"TOKEN_CREATE"> {
  readonly seedPurchaseConfirmed: boolean;
  readonly quoteAvailable: boolean;
  readonly createAuthority: boolean;
  readonly createConfigurationCurrent: boolean;
}

export interface TokenIssueFacts extends BoundFacts<"TOKEN_ISSUE"> {
  readonly wallet: WalletExposureFacts;
  readonly createSyncedOnTdvv: boolean;
  readonly issueAuthority: boolean;
  readonly recipientReady: boolean;
  readonly issueAmountBounded: boolean;
}

export interface LiveCaseFactsByCaseId {
  readonly "CORE-01": CoreTransferFacts;
  readonly "CORE-02": CoreContractFacts;
  readonly "AWAKEN-01": AwakenSwapFacts;
  readonly "DAO-01": DaoProposalCreateFacts;
  readonly "DAO-02": DaoVoteFacts;
  readonly "NFT-01": NftCollectionCreateFacts;
  readonly "NFT-02": NftItemCreateFacts;
  readonly "NFT-03": NftListingGateFacts;
  readonly "NFT-04": NftPurchaseFacts;
  readonly "NFT-05": NftTransferFacts;
  readonly "TOKEN-01": TokenQuoteGateFacts;
  readonly "TOKEN-02": TokenSeedPurchaseFacts;
  readonly "TOKEN-03": TokenCreateFacts;
  readonly "TOKEN-04": TokenIssueFacts;
}

export type LiveCaseFacts = LiveCaseFactsByCaseId[LiveCaseId];

export interface TokenQuoteBinding {
  readonly caseId: "TOKEN-01";
  readonly symbol: string;
  readonly status: "AVAILABLE";
  readonly priceSymbol: "ELF";
  readonly priceAmount: string;
  readonly quoteId: string;
  readonly contractSetHash: string;
  readonly quotedAt: string;
  readonly expiresAt: string;
  readonly providerPackageVersion: string;
  readonly authorization: "UNAPPROVED";
  readonly effectCount: 0;
}

export interface LiveCaseGateDefinition {
  readonly caseId: LiveCaseId;
  readonly chainId: LiveChainId;
  readonly classification: LiveCaseClassification;
  readonly budgetClass: LiveBudgetClass;
  readonly scenarioCapRaw?: string;
  readonly quantityCap?: string;
  readonly requiredFacts: readonly string[];
  readonly revalidateBeforePrepare: boolean;
  readonly evaluate: (facts: LiveCaseFacts) => LiveCaseReadinessResult;
}

function definition(
  caseId: LiveCaseId,
  requiredFacts: readonly string[],
  evaluate: LiveCaseGateDefinition["evaluate"]
): LiveCaseGateDefinition {
  const descriptor = LIVE_CASE_CATALOG.find((entry) => entry.caseId === caseId);
  if (descriptor === undefined) throw new Error(`Unknown live case definition: ${caseId}`);
  return Object.freeze({
    caseId,
    chainId: descriptor.chainId,
    classification: descriptor.classification,
    budgetClass: descriptor.budgetClass,
    ...(descriptor.scenarioCapRaw === undefined ? {} : { scenarioCapRaw: descriptor.scenarioCapRaw }),
    ...(descriptor.quantityCap === undefined ? {} : { quantityCap: descriptor.quantityCap }),
    requiredFacts: Object.freeze([...requiredFacts]),
    revalidateBeforePrepare: descriptor.classification === "WRITE",
    evaluate
  });
}

export const LIVE_CASE_GATE_REGISTRY = Object.freeze({
  "CORE-01": definition("CORE-01", ["binding", "owner", "recipient", "balance", "fee"], evaluateCoreTransfer),
  "CORE-02": definition("CORE-02", ["binding", "harmless-contract", "caller", "balance", "fee"], evaluateCoreContract),
  "AWAKEN-01": definition("AWAKEN-01", ["binding", "pair", "quote", "balance", "allowance"], evaluateAwakenSwap),
  "DAO-01": definition("DAO-01", ["binding", "proposer", "target", "deposit", "fee"], evaluateDaoProposalCreate),
  "DAO-02": definition("DAO-02", ["binding", "proposal", "voter", "balance", "allowance"], evaluateDaoVote),
  "NFT-01": definition("NFT-01", ["binding", "symbol", "creator", "seed", "fee"], evaluateNftCollectionCreate),
  "NFT-02": definition("NFT-02", ["binding", "collection", "creator", "metadata", "recipient"], evaluateNftItemCreate),
  "NFT-03": definition("NFT-03", ["binding", "item", "market", "terms", "allowance"], evaluateNftListing),
  "NFT-04": definition("NFT-04", ["binding", "listing", "quote", "balance", "allowance"], evaluateNftPurchase),
  "NFT-05": definition("NFT-05", ["binding", "item", "recipient", "fee"], evaluateNftTransfer),
  "TOKEN-01": definition("TOKEN-01", ["binding", "quote", "package-version", "zero-effect"], evaluateTokenQuote),
  "TOKEN-02": definition("TOKEN-02", ["binding", "mainchain-funding", "token-cap"], evaluateTokenSeedPurchase),
  "TOKEN-03": definition("TOKEN-03", ["binding", "confirmed-seed", "create-authority", "contracts"], evaluateTokenCreate),
  "TOKEN-04": definition("TOKEN-04", ["binding", "create-sync", "issue-authority", "recipient", "amount"], evaluateTokenIssue)
} satisfies Record<LiveCaseId, LiveCaseGateDefinition>);

export function assertCompleteLiveCaseGateRegistry(
  candidate: Readonly<Partial<Record<string, LiveCaseGateDefinition>>> | readonly LiveCaseGateDefinition[]
): void {
  const definitions = Array.isArray(candidate) ? candidate : Object.values(candidate);
  const candidateKeys = Array.isArray(candidate) ? definitions.map(({ caseId }) => caseId) : Object.keys(candidate);
  const expectedIds = LIVE_CASE_CATALOG.map(({ caseId }) => caseId);
  const actualIds = definitions.map(({ caseId }) => caseId);
  const exact = definitions.length === expectedIds.length &&
    candidateKeys.length === expectedIds.length &&
    new Set(candidateKeys).size === expectedIds.length &&
    new Set(actualIds).size === expectedIds.length &&
    expectedIds.every((caseId) => candidateKeys.includes(caseId) && actualIds.includes(caseId));
  if (!exact) throw new Error("Live case gate registry must contain every catalog case exactly once");
}

assertCompleteLiveCaseGateRegistry(LIVE_CASE_GATE_REGISTRY);

export function evaluateLiveCaseReadiness(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (!isLiveCaseId(facts.binding.caseId)) return blocked("CASE_IDENTITY");
  const definition = LIVE_CASE_GATE_REGISTRY[facts.binding.caseId];
  const commonBlock = commonPrerequisite(definition, facts.binding);
  return commonBlock ?? definition.evaluate(facts);
}

export function createTokenQuoteBinding(facts: TokenQuoteGateFacts): TokenQuoteBinding | undefined {
  if (evaluateLiveCaseReadiness(facts).status !== "READY") return undefined;
  return Object.freeze({
    caseId: "TOKEN-01",
    symbol: facts.symbol,
    status: "AVAILABLE",
    priceSymbol: "ELF",
    priceAmount: facts.quote.priceAmount!,
    quoteId: facts.quote.quoteId,
    contractSetHash: facts.quote.contractSetHash,
    quotedAt: facts.quote.quotedAt,
    expiresAt: facts.quote.expiresAt,
    providerPackageVersion: facts.providerPackageVersion,
    authorization: "UNAPPROVED",
    effectCount: 0
  });
}

function commonPrerequisite(
  definition: LiveCaseGateDefinition,
  binding: LiveCaseBinding
): LiveCaseReadinessResult | undefined {
  if (!binding.endpointReady) return blocked("ENDPOINT");
  if (!binding.configurationReady) return blocked("CONTRACT_SET");
  if (
    binding.caseId !== definition.caseId ||
    binding.chainId !== definition.chainId ||
    !boundedIdentity(binding.requestedIdentity) ||
    binding.requestedIdentity !== binding.observedIdentity ||
    !digestPattern.test(binding.reviewedCaseDigest) ||
    binding.reviewedCaseDigest !== binding.observedCaseDigest
  ) return blocked("CASE_IDENTITY");
  if (
    !digestPattern.test(binding.expectedContractSetHash) ||
    binding.expectedContractSetHash !== binding.observedContractSetHash
  ) return blocked("CONTRACT_SET");
  if (!freshAt(binding.observedAt, binding.expiresAt, binding.evaluatedAt)) return blocked("FRESHNESS");
  return undefined;
}

function evaluateCoreTransfer(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "CORE_TRANSFER") return blocked("CASE_IDENTITY");
  if (facts.alreadyConfirmed) return blocked("ALREADY_CONFIRMED");
  if (facts.tokenSymbol !== "ELF") return blocked("CASE_IDENTITY");
  if (!facts.recipientReady) return blocked("RECIPIENT");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateCoreContract(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "CORE_CONTRACT") return blocked("CASE_IDENTITY");
  if (!facts.harmlessContractReady || !facts.reviewedMethodReady) return blocked("HARMLESS_CONTRACT");
  if (!facts.callerAuthority) return blocked("OWNER_WALLET");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateAwakenSwap(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "AWAKEN_SWAP") return blocked("CASE_IDENTITY");
  if (
    facts.pair.chainId !== "tDVV" ||
    facts.pair.symbolIn !== "ELF" ||
    facts.pair.symbolOut !== "USDT" ||
    !facts.pair.pairIdentityMatches
  ) return blocked("CASE_IDENTITY");
  if (!facts.pair.routerContractsMatch) return blocked("CONTRACT_SET");
  if (!positiveRaw(facts.pair.liquidityRaw)) return blocked("LIQUIDITY");
  if (
    facts.quote.chainId !== "tDVV" ||
    facts.quote.symbolIn !== "ELF" ||
    facts.quote.symbolOut !== "USDT" ||
    !facts.quote.routeIdentityMatches ||
    facts.quote.amountInRaw !== facts.wallet.valueRaw ||
    !positiveRawAtMost(facts.quote.amountInRaw, 100_000n)
  ) return blocked("CASE_IDENTITY");
  if (!freshAt(facts.quote.quotedAt, facts.quote.expiresAt, facts.binding.evaluatedAt)) return blocked("FRESHNESS");
  if (!positiveRaw(facts.quote.amountOutRaw)) return blocked("LIQUIDITY");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateDaoProposalCreate(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "DAO_PROPOSAL_CREATE") return blocked("CASE_IDENTITY");
  if (!facts.harmlessTargetReady || !facts.proposalFixtureReady) return blocked("HARMLESS_CONTRACT");
  if (!facts.proposerAuthority) return blocked("PROPOSER_AUTHORITY");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateDaoVote(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "DAO_VOTE") return blocked("CASE_IDENTITY");
  if (
    facts.proposal.chainId !== "tDVV" ||
    !facts.proposal.proposalIdMatches ||
    !facts.proposal.active ||
    !facts.proposal.targetAndMethodMatch ||
    !futureAt(facts.proposal.expiresAt, facts.binding.evaluatedAt)
  ) return blocked("ACTIVE_PROPOSAL");
  if (!facts.voterAuthority || !positiveRaw(facts.votingPowerRaw)) return blocked("VOTER_AUTHORITY");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateNftCollectionCreate(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "NFT_COLLECTION_CREATE") return blocked("CASE_IDENTITY");
  if (!tokenSymbolPattern.test(facts.symbol) || !facts.disposableSymbol) return blocked("DISPOSABLE_SYMBOL");
  if (!facts.creatorAuthority) return blocked("CREATOR_AUTHORITY");
  if (!facts.seedAvailable) return blocked("ASSET");
  if (facts.quantity !== 1) return blocked("CASE_IDENTITY");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateNftItemCreate(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "NFT_ITEM_CREATE") return blocked("CASE_IDENTITY");
  if (!facts.collectionScopeReady || facts.collectionMatchCount !== 1 || !facts.ownedCollection) {
    return blocked("OWNED_COLLECTION");
  }
  if (!facts.creatorAuthority) return blocked("CREATOR_AUTHORITY");
  if (!facts.metadataDigestMatches || facts.quantity !== 1) return blocked("CASE_IDENTITY");
  if (!facts.recipientReady) return blocked("RECIPIENT");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateNftListing(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "NFT_LISTING") return blocked("CASE_IDENTITY");
  if (!facts.itemScopeReady || facts.itemMatchCount !== 1 || !facts.ownedItem) return blocked("OWNED_ITEM");
  if (!facts.marketplaceReady) return blocked("CONTRACT_SET");
  if (!facts.listingTermsBounded || facts.quantity !== 1) return blocked("CASE_IDENTITY");
  if (!futureAt(facts.listingExpiresAt, facts.binding.evaluatedAt)) return blocked("FRESHNESS");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateNftPurchase(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "NFT_PURCHASE") return blocked("CASE_IDENTITY");
  if (!facts.listingScopeReady || facts.listingMatchCount !== 1) return blocked("ACTIVE_LISTING");
  if (
    facts.listing.chainId !== "tDVV" ||
    !facts.listing.listingIdMatches ||
    !facts.listing.sellerMatches ||
    !facts.listing.active ||
    facts.listing.quantity !== 1 ||
    !freshAt(facts.listing.observedAt, facts.listing.expiresAt, facts.binding.evaluatedAt)
  ) return blocked("ACTIVE_LISTING");
  if (
    facts.quote.chainId !== "tDVV" ||
    !facts.quote.listingIdMatches ||
    !facts.quote.sellerMatches ||
    facts.quote.quantity !== 1 ||
    facts.quantity !== 1 ||
    !freshAt(facts.quote.observedAt, facts.quote.expiresAt, facts.binding.evaluatedAt) ||
    facts.quote.totalPriceRaw !== facts.wallet.valueRaw
  ) return blocked("STABLE_QUOTE");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateNftTransfer(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "NFT_TRANSFER") return blocked("CASE_IDENTITY");
  if (!facts.itemScopeReady || facts.itemMatchCount !== 1 || !facts.ownedItem) return blocked("OWNED_ITEM");
  if (!facts.recipientReady) return blocked("RECIPIENT");
  if (facts.quantity !== 1) return blocked("CASE_IDENTITY");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function evaluateTokenQuote(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "TOKEN_QUOTE") return blocked("CASE_IDENTITY");
  if (
    !tokenSymbolPattern.test(facts.symbol) ||
    facts.quote.symbol !== facts.symbol ||
    facts.quote.tokenType !== "FT"
  ) return blocked("CASE_IDENTITY");
  if (
    facts.quote.contractSetHash !== facts.binding.expectedContractSetHash ||
    facts.providerPackageVersion !== facts.expectedProviderPackageVersion
  ) return blocked("CONTRACT_SET");
  if (
    facts.quote.status !== "AVAILABLE" ||
    facts.quote.priceSymbol !== "ELF" ||
    facts.quote.priceAmount === undefined ||
    !positiveDecimal(facts.quote.priceAmount) ||
    !digestPattern.test(facts.quote.quoteId)
  ) return blocked("STABLE_QUOTE");
  if (!freshAt(facts.quote.quotedAt, facts.quote.expiresAt, facts.binding.evaluatedAt)) return blocked("FRESHNESS");
  if (
    facts.valueRaw !== "0" ||
    facts.allowanceRaw !== "0" ||
    facts.effectCount !== 0 ||
    facts.tokenBudgetStatus !== "UNAPPROVED"
  ) return blocked("TOKEN_APPROVAL");
  return ready();
}

function evaluateTokenSeedPurchase(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "TOKEN_SEED_PURCHASE") return blocked("CASE_IDENTITY");
  if (!facts.mainChainFundingCurrent) return blocked("MAINCHAIN_FUNDING");
  if (facts.tokenBudgetStatus !== "APPROVED" || !facts.completeTokenCap) return blocked("TOKEN_APPROVAL");
  return ready();
}

function evaluateTokenCreate(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "TOKEN_CREATE") return blocked("CASE_IDENTITY");
  if (!facts.seedPurchaseConfirmed) return blocked("TOKEN_CREATE_SYNC");
  if (!facts.createConfigurationCurrent) return blocked("CONTRACT_SET");
  if (!facts.createAuthority) return blocked("CREATOR_AUTHORITY");
  return ready();
}

function evaluateTokenIssue(facts: LiveCaseFacts): LiveCaseReadinessResult {
  if (facts.classification !== "TOKEN_ISSUE") return blocked("CASE_IDENTITY");
  if (!facts.createSyncedOnTdvv) return blocked("TOKEN_CREATE_SYNC");
  if (!facts.issueAuthority || !facts.issueAmountBounded) return blocked("ISSUE_AUTHORITY");
  if (!facts.recipientReady) return blocked("RECIPIENT");
  return walletPrerequisite(facts.wallet, facts.binding.caseId);
}

function walletPrerequisite(wallet: WalletExposureFacts, caseId: LiveCaseId): LiveCaseReadinessResult {
  if (!wallet.ownerWalletReady || !wallet.ownerAuthority) return blocked("OWNER_WALLET");
  const values = [
    wallet.valueRaw,
    wallet.allowanceExposureRaw,
    wallet.feeRaw,
    wallet.balanceRaw,
    wallet.allowanceRaw,
    wallet.requiredAllowanceRaw,
    wallet.caseCapRaw,
    wallet.operatorRemainingRaw
  ].map(parseRaw);
  if (values.some((value) => value === undefined)) return blocked("BALANCE");
  const value = values[0]!;
  const allowanceExposure = values[1]!;
  const fee = values[2]!;
  const balance = values[3]!;
  const allowance = values[4]!;
  const requiredAllowance = values[5]!;
  const caseCap = values[6]!;
  const remaining = values[7]!;
  const definition = LIVE_CASE_GATE_REGISTRY[caseId];
  const scenarioCap = definition.scenarioCapRaw === undefined ? undefined : parseRaw(definition.scenarioCapRaw);
  if (
    scenarioCap === undefined ||
    caseCap > scenarioCap ||
    (definition.budgetClass === "NORMAL" && remaining > 200_000_000n)
  ) return blocked("BALANCE");
  const exposure = value + allowanceExposure + fee;
  if (exposure > caseCap || exposure > remaining || value + fee > balance) return blocked("BALANCE");
  if (allowance < requiredAllowance) return blocked("ALLOWANCE");
  return ready();
}

function blocked(prerequisiteCode: LiveCasePrerequisiteCode): LiveCaseReadinessResult {
  return Object.freeze({
    status: "BLOCKED_EXTERNAL",
    prerequisiteCode,
    nextAction: livePrerequisiteNextAction(prerequisiteCode satisfies ExternalPrerequisiteCode)
  });
}

function ready(): LiveCaseReadinessResult {
  return Object.freeze({ status: "READY" });
}

function parseRaw(value: string): bigint | undefined {
  if (!/^(?:0|[1-9][0-9]{0,79})$/u.test(value)) return undefined;
  try {
    return BigInt(value);
  } catch {
    return undefined;
  }
}

function positiveRaw(value: string): boolean {
  const parsed = parseRaw(value);
  return parsed !== undefined && parsed > 0n;
}

function positiveRawAtMost(value: string, maximum: bigint): boolean {
  const parsed = parseRaw(value);
  return parsed !== undefined && parsed > 0n && parsed <= maximum;
}

function positiveDecimal(value: string): boolean {
  if (!/^(?:0|[1-9][0-9]{0,79})(?:[.][0-9]{1,80})?$/u.test(value)) return false;
  return Number(value) > 0;
}

function boundedIdentity(value: string): boolean {
  return value.length >= 1 && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isLiveCaseId(value: string): value is LiveCaseId {
  return LIVE_CASE_CATALOG.some(({ caseId }) => caseId === value);
}

function freshAt(observedAt: string, expiresAt: string, evaluatedAt: string): boolean {
  const observed = Date.parse(observedAt);
  const expires = Date.parse(expiresAt);
  const evaluated = Date.parse(evaluatedAt);
  return Number.isFinite(observed) && Number.isFinite(expires) && Number.isFinite(evaluated) &&
    observed <= evaluated && evaluated < expires;
}

function futureAt(expiresAt: string, evaluatedAt: string): boolean {
  const expires = Date.parse(expiresAt);
  const evaluated = Date.parse(evaluatedAt);
  return Number.isFinite(expires) && Number.isFinite(evaluated) && evaluated < expires;
}
