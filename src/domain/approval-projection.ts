import { createHash, timingSafeEqual } from "node:crypto";
import {
  ApprovalProviderError,
  assertLowercaseSha256,
  assertTxIntentSubject,
  type DeliveryProjection,
  type GovernedApprovalOperation as ExistingGovernedApprovalOperation,
  type PersistedApprovalContext as ExistingPersistedApprovalContext
} from "./approval-provider.js";
import { findSecretMaterial } from "./secret-redaction.js";
import type { TokenOperationKind } from "./token-operation.js";

export type GovernedApprovalOperation = ExistingGovernedApprovalOperation | TokenOperationKind;
export type AllGovernedApprovalOperation =
  | GovernedApprovalOperation
  | "DAO_CREATE"
  | "NFT_SEED_PAYMENT_APPROVE";
export type AllPersistedApprovalContext = Omit<ExistingPersistedApprovalContext, "operation"> & {
  readonly operation: AllGovernedApprovalOperation;
};

export const governedApprovalOperations = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  "AWAKEN_SWAP_APPROVE",
  "AWAKEN_SWAP",
  "DAO_PROPOSAL_CREATE",
  "DAO_VOTE",
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER",
  "TOKEN_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE",
  "TOKEN_SEED_APPROVE",
  "TOKEN_CREATE",
  "TOKEN_ISSUE"
] as const satisfies readonly GovernedApprovalOperation[];

export const allGovernedApprovalOperations = [
  ...governedApprovalOperations,
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE"
] as const satisfies readonly AllGovernedApprovalOperation[];

export function isAllGovernedApprovalOperation(
  value: string
): value is AllGovernedApprovalOperation {
  return allGovernedApprovalOperations.some((operation) => operation === value);
}

export const toolNameByGovernedOperation: Record<GovernedApprovalOperation, string> = {
  TRANSFER: "aelf.transfer",
  CONTRACT_WRITE: "aelf.contract.write",
  CA_RECOVER: "aelf.ca.recover",
  CA_GUARDIAN_MUTATION: "aelf.ca.guardian.mutation",
  AWAKEN_SWAP_APPROVE: "aelf.awaken.swap.approve",
  AWAKEN_SWAP: "aelf.awaken.swap",
  DAO_PROPOSAL_CREATE: "aelf.dao.proposal.create",
  DAO_VOTE: "aelf.dao.vote",
  NFT_COLLECTION_CREATE_APPROVE: "aelf.nft.collection.create.approve",
  NFT_COLLECTION_CREATE: "aelf.nft.collection.create",
  NFT_ITEM_CREATE: "aelf.nft.item.create",
  NFT_LIST_APPROVE: "aelf.nft.list.approve",
  NFT_LIST: "aelf.nft.list",
  NFT_BUY_APPROVE: "aelf.nft.buy.approve",
  NFT_BUY: "aelf.nft.buy",
  NFT_TRANSFER: "aelf.nft.transfer",
  TOKEN_SEED_PAYMENT_APPROVE: "aelf.token.seed.payment.approve",
  TOKEN_SEED_PURCHASE: "aelf.token.seed.purchase",
  TOKEN_SEED_APPROVE: "aelf.token.seed.approve",
  TOKEN_CREATE: "aelf.token.create",
  TOKEN_ISSUE: "aelf.token.issue"
};

export const allToolNameByGovernedOperation: Record<AllGovernedApprovalOperation, string> = {
  ...toolNameByGovernedOperation,
  DAO_CREATE: "aelf.dao.create",
  NFT_SEED_PAYMENT_APPROVE: "aelf.nft.seed.payment.approve"
};

export const projectionLimits = {
  maxBytes: 8_192,
  maxDepth: 4,
  maxArrayLength: 16,
  maxObjectKeys: 32,
  maxStringLength: 512,
  maxSummaryLength: 320
} as const;

export interface ApprovalAuthorizationBinding {
  readonly subjectType: "TX_INTENT" | "WORKFLOW_MANIFEST";
  readonly subjectId: string;
  readonly operation: AllGovernedApprovalOperation;
  readonly payloadHash: string;
  readonly projectionVersion: 1;
  readonly projectionHash: string;
}

type ProjectionDetails = Readonly<Record<string, unknown>>;
export interface ApprovalProjectionV1 {
  readonly version: 1;
  readonly operation: AllGovernedApprovalOperation;
  readonly chainId: "AELF" | "tDVV";
  readonly riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "FORBIDDEN";
  readonly expiresAt: string;
  readonly payloadHash: string;
  readonly summary: string;
  readonly details: ProjectionDetails;
}

export type ApprovalProjector = (context: AllPersistedApprovalContext) => ApprovalProjectionV1;

export const approvalProjectors: Record<GovernedApprovalOperation, ApprovalProjector> = {
  TRANSFER: projectTransfer,
  CONTRACT_WRITE: projectContractWrite,
  CA_RECOVER: projectCaRecover,
  CA_GUARDIAN_MUTATION: projectCaGuardianMutation,
  AWAKEN_SWAP_APPROVE: projectAwakenSwapApprove,
  AWAKEN_SWAP: projectAwakenSwap,
  DAO_PROPOSAL_CREATE: projectDaoProposalCreate,
  DAO_VOTE: projectDaoVote,
  NFT_COLLECTION_CREATE_APPROVE: projectNftCollectionCreateApprove,
  NFT_COLLECTION_CREATE: projectNftCollectionCreate,
  NFT_ITEM_CREATE: projectNftItemCreate,
  NFT_LIST_APPROVE: projectNftListApprove,
  NFT_LIST: projectNftList,
  NFT_BUY_APPROVE: projectNftBuyApprove,
  NFT_BUY: projectNftBuy,
  NFT_TRANSFER: projectNftTransfer,
  TOKEN_SEED_PAYMENT_APPROVE: projectTokenSeedPaymentApprove,
  TOKEN_SEED_PURCHASE: projectTokenSeedPurchase,
  TOKEN_SEED_APPROVE: projectTokenSeedApprove,
  TOKEN_CREATE: projectTokenCreate,
  TOKEN_ISSUE: projectTokenIssue
};

export const allApprovalProjectors: Record<AllGovernedApprovalOperation, ApprovalProjector> = {
  ...approvalProjectors,
  DAO_CREATE: projectDaoCreate,
  NFT_SEED_PAYMENT_APPROVE: projectNftSeedPaymentApprove
};

export function createApprovalProjectionRegistry(
  projectors: Readonly<Partial<Record<GovernedApprovalOperation, ApprovalProjector>>>
): Readonly<Record<GovernedApprovalOperation, ApprovalProjector>> {
  const keys = Object.keys(projectors);
  if (
    keys.length !== governedApprovalOperations.length ||
    keys.some((key) => !governedApprovalOperations.includes(key as GovernedApprovalOperation)) ||
    governedApprovalOperations.some((operation) => projectors[operation] === undefined)
  ) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return projectors as Readonly<Record<GovernedApprovalOperation, ApprovalProjector>>;
}

export function createAllApprovalProjectionRegistry(
  projectors: Readonly<Partial<Record<AllGovernedApprovalOperation, ApprovalProjector>>>
): Readonly<Record<AllGovernedApprovalOperation, ApprovalProjector>> {
  const keys = Object.keys(projectors);
  if (
    keys.length !== allGovernedApprovalOperations.length ||
    keys.some((key) => !isAllGovernedApprovalOperation(key)) ||
    allGovernedApprovalOperations.some((operation) => projectors[operation] === undefined)
  ) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return projectors as Readonly<Record<AllGovernedApprovalOperation, ApprovalProjector>>;
}

const installedApprovalProjectors = createAllApprovalProjectionRegistry(allApprovalProjectors);

export function createApprovalDeliveryProjection(context: AllPersistedApprovalContext): DeliveryProjection {
  const prepared = prepareAuthorizedProjection(context);
  return {
    projectionVersion: 1,
    projectionHash: prepared.projectionHash,
    toolName: allToolNameByGovernedOperation[context.operation],
    toolCallId: context.subject.subjectId,
    arguments: prepared.argumentsJson,
    isDestructive: true,
    approvalMode: "per_request"
  };
}

export function createApprovalProjection(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  return prepareAuthorizedProjection(context).projection;
}

export function createApprovalAuthorizationHash(context: AllPersistedApprovalContext): string {
  const prepared = prepareProjection(context);
  return computeApprovalAuthorizationHash({
    subjectType: context.subject.kind,
    subjectId: context.subject.subjectId,
    operation: context.operation,
    payloadHash: context.payloadHash,
    projectionVersion: 1,
    projectionHash: prepared.projectionHash
  });
}

export function computeApprovalAuthorizationHash(binding: ApprovalAuthorizationBinding): string {
  if (
    (binding.subjectType !== "TX_INTENT" && binding.subjectType !== "WORKFLOW_MANIFEST") ||
    typeof binding.subjectId !== "string" ||
    binding.subjectId.length === 0 ||
    binding.subjectId.length > projectionLimits.maxStringLength ||
    !allGovernedApprovalOperations.includes(binding.operation) ||
    binding.projectionVersion !== 1
  ) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  assertLowercaseSha256(binding.payloadHash, "payloadHash");
  assertLowercaseSha256(binding.projectionHash, "projectionHash");
  return sha256(canonicalizeApprovalProjection(binding));
}

export function normalizeApprovalSummary(summary: string): string {
  if (summary.length === 0 || summary.length > projectionLimits.maxSummaryLength) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return summary;
}

function prepareProjection(context: AllPersistedApprovalContext): Readonly<{
  projection: ApprovalProjectionV1;
  argumentsJson: string;
  projectionHash: string;
}> {
  assertTxIntentSubject(context.subject);
  assertLowercaseSha256(context.payloadHash, "payloadHash");
  const projector = installedApprovalProjectors[context.operation];
  if (projector === undefined) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  const projection = projector(context);
  const argumentsJson = canonicalizeApprovalProjection(projection);
  return {
    projection,
    projectionHash: sha256(argumentsJson),
    argumentsJson
  };
}

function prepareAuthorizedProjection(context: AllPersistedApprovalContext): ReturnType<typeof prepareProjection> {
  const prepared = prepareProjection(context);
  const expectedAuthorizationHash = computeApprovalAuthorizationHash({
    subjectType: context.subject.kind,
    subjectId: context.subject.subjectId,
    operation: context.operation,
    payloadHash: context.payloadHash,
    projectionVersion: prepared.projection.version,
    projectionHash: prepared.projectionHash
  });
  assertAuthorizationHashMatches(context.subject.authorizationHash, expectedAuthorizationHash);
  return prepared;
}

export function canonicalizeApprovalProjection(value: unknown): string {
  const normalized = normalize(value, "$", 0);
  const json = JSON.stringify(normalized);
  if (Buffer.byteLength(json, "utf8") > projectionLimits.maxBytes) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return json;
}

function projectTransfer(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["from", "to", "symbol", "humanAmount", "estimatedFee"]);
  return buildProjection(context, "Transfer", { from: text(value.from), to: text(value.to), symbol: text(value.symbol), humanAmount: text(value.humanAmount), estimatedFee: text(value.estimatedFee) });
}

function projectContractWrite(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["from", "contract", "method", "paramsHash"]);
  return buildProjection(context, "Contract write", { from: text(value.from), contract: text(value.contract), method: text(value.method), paramsHash: digest(value.paramsHash) });
}

function projectCaRecover(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["from", "caAddress", "recoverTarget"]);
  return buildProjection(context, "CA recovery", { from: text(value.from), caAddress: text(value.caAddress), recoverTarget: text(value.recoverTarget) });
}

function projectCaGuardianMutation(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["from", "caAddress", "action", "guardianTarget"]);
  return buildProjection(context, "CA guardian mutation", { from: text(value.from), caAddress: text(value.caAddress), action: text(value.action), guardianTarget: text(value.guardianTarget) });
}

function projectAwakenSwapApprove(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "amount", "requiredAllowance", "spender", "tokenContract", "deadline"]);
  return buildProjection(context, "Awaken swap approval", { symbol: text(value.symbol), amount: text(value.amount), requiredAllowance: text(value.requiredAllowance), spender: text(value.spender), tokenContract: text(value.tokenContract), deadline: text(value.deadline) });
}

function projectAwakenSwap(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbolIn", "symbolOut", "amountIn", "minReceive", "slippageBps", "recipient", "path", "deadline"]);
  return buildProjection(context, "Awaken swap", { symbolIn: text(value.symbolIn), symbolOut: text(value.symbolOut), amountIn: text(value.amountIn), minReceive: text(value.minReceive), slippageBps: integer(value.slippageBps), recipient: text(value.recipient), path: textArray(value.path), deadline: text(value.deadline) });
}

function projectDaoCreate(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  assertFixtureProjectionPlacement(context, "tDVV", "TARGET");
  const value = exactEvidence(context, [
    "workflowStage",
    "creator",
    "daoName",
    "governanceToken",
    "governanceMechanism",
    "voteMechanism",
    "proposalTokenAmount",
    "voteTokenAmount",
    "daoContract",
    "descriptorHash",
    "contractSetHash",
    "expiry"
  ]);
  const proposalTokenAmount = positiveAtomic(value.proposalTokenAmount);
  const voteTokenAmount = positiveAtomic(value.voteTokenAmount);
  if (value.governanceMechanism !== "REFERENDUM" || value.voteMechanism !== "TOKEN_BALLOT") {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return buildProjection(context, "DAO creation", {
    workflowStage: "TARGET",
    creator: text(value.creator),
    daoName: text(value.daoName),
    governanceToken: text(value.governanceToken),
    governanceMechanism: "REFERENDUM",
    voteMechanism: "TOKEN_BALLOT",
    proposalTokenAmount,
    voteTokenAmount,
    daoContract: text(value.daoContract),
    descriptorHash: digest(value.descriptorHash),
    contractSetHash: digest(value.contractSetHash),
    expiry: text(value.expiry)
  });
}

function projectDaoProposalCreate(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["daoId", "proposalType", "target", "method", "titleDigest", "descriptionDigest", "paramsDigest", "expiry"]);
  return buildProjection(context, "DAO proposal", { daoId: text(value.daoId), proposalType: text(value.proposalType), target: text(value.target), method: text(value.method), titleDigest: digest(value.titleDigest), descriptionDigest: digest(value.descriptionDigest), paramsDigest: digest(value.paramsDigest), expiry: text(value.expiry) });
}

function projectDaoVote(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["daoId", "proposalId", "votingItemId", "choice", "amount", "token", "voteContract", "expiry"]);
  return buildProjection(context, "DAO vote", { daoId: text(value.daoId), proposalId: text(value.proposalId), votingItemId: text(value.votingItemId), choice: text(value.choice), amount: text(value.amount), token: text(value.token), voteContract: text(value.voteContract), expiry: text(value.expiry) });
}

function projectNftCollectionCreateApprove(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "amount", "allowanceTarget", "tokenContract", "expiry"]);
  return buildProjection(context, "NFT collection creation approval", { symbol: text(value.symbol), amount: text(value.amount), allowanceTarget: text(value.allowanceTarget), tokenContract: text(value.tokenContract), expiry: text(value.expiry) });
}

function projectNftCollectionCreate(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "totalSupply", "owner", "issuer", "metadataDigest", "fee", "expiry"]);
  return buildProjection(context, "NFT collection creation", { symbol: text(value.symbol), totalSupply: text(value.totalSupply), owner: text(value.owner), issuer: text(value.issuer), metadataDigest: digest(value.metadataDigest), fee: text(value.fee), expiry: text(value.expiry) });
}

function projectNftItemCreate(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "parentSymbol", "totalSupply", "owner", "metadataDigest", "fee", "expiry"]);
  return buildProjection(context, "NFT item creation", { symbol: text(value.symbol), parentSymbol: text(value.parentSymbol), totalSupply: text(value.totalSupply), owner: text(value.owner), metadataDigest: digest(value.metadataDigest), fee: text(value.fee), expiry: text(value.expiry) });
}

function projectNftListApprove(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "amount", "allowanceTarget", "expiry"]);
  return buildProjection(context, "NFT listing approval", { symbol: text(value.symbol), amount: text(value.amount), allowanceTarget: text(value.allowanceTarget), expiry: text(value.expiry) });
}

function projectNftList(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "quantity", "price", "paymentSymbol", "seller", "contract", "expiry"]);
  return buildProjection(context, "NFT listing", { symbol: text(value.symbol), quantity: text(value.quantity), price: text(value.price), paymentSymbol: text(value.paymentSymbol), seller: text(value.seller), contract: text(value.contract), expiry: text(value.expiry) });
}

function projectNftBuyApprove(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "amount", "allowanceTarget", "expiry"]);
  return buildProjection(context, "NFT purchase approval", { symbol: text(value.symbol), amount: text(value.amount), allowanceTarget: text(value.allowanceTarget), expiry: text(value.expiry) });
}

function projectNftBuy(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "quantity", "price", "paymentSymbol", "seller", "recipient", "contract", "expiry"]);
  return buildProjection(context, "NFT purchase", { symbol: text(value.symbol), quantity: text(value.quantity), price: text(value.price), paymentSymbol: text(value.paymentSymbol), seller: text(value.seller), recipient: text(value.recipient), contract: text(value.contract), expiry: text(value.expiry) });
}

function projectNftTransfer(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, ["symbol", "quantity", "recipient", "fee", "expiry"]);
  return buildProjection(context, "NFT transfer", { symbol: text(value.symbol), quantity: text(value.quantity), recipient: text(value.recipient), fee: text(value.fee), expiry: text(value.expiry) });
}

function projectNftSeedPaymentApprove(
  context: AllPersistedApprovalContext
): ApprovalProjectionV1 {
  assertFixtureProjectionPlacement(context, "AELF", "PREREQUISITE");
  const value = exactEvidence(context, [
    "workflowStage",
    "assetType",
    "providerTokenType",
    "symbol",
    "priceSymbol",
    "amountAtomic",
    "maxAmountAtomic",
    "spender",
    "tokenContract",
    "quoteDigest",
    "quoteExpiresAt",
    "contractSetHash"
  ]);
  assertNftSeedAssetBinding(value);
  const amountAtomic = positiveAtomic(value.amountAtomic);
  const maxAmountAtomic = positiveAtomic(value.maxAmountAtomic);
  if (amountAtomic !== maxAmountAtomic || value.priceSymbol !== "ELF") {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return buildProjection(context, "NFT collection SEED payment approval", {
    workflowStage: "PREREQUISITE",
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    symbol: text(value.symbol),
    priceSymbol: "ELF",
    amountAtomic,
    maxAmountAtomic,
    spender: text(value.spender),
    tokenContract: text(value.tokenContract),
    quoteDigest: digest(value.quoteDigest),
    quoteExpiresAt: text(value.quoteExpiresAt),
    contractSetHash: digest(value.contractSetHash)
  });
}

function projectTokenSeedPaymentApprove(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, [
    "symbol", "amount", "maxPayment", "spender", "tokenContract", "quoteId", "quoteExpiresAt",
    "contractSetHash"
  ]);
  return buildProjection(context, "Token SEED payment approval", {
    symbol: text(value.symbol),
    amount: text(value.amount),
    maxPayment: text(value.maxPayment),
    spender: text(value.spender),
    tokenContract: text(value.tokenContract),
    quoteId: digest(value.quoteId),
    quoteExpiresAt: text(value.quoteExpiresAt),
    contractSetHash: digest(value.contractSetHash)
  });
}

function projectTokenSeedPurchase(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  if (Object.hasOwn(context.projectionEvidence, "assetType")) {
    assertFixtureProjectionPlacement(context, "AELF", "TARGET");
    const value = exactEvidence(context, [
      "workflowStage",
      "assetType",
      "providerTokenType",
      "symbol",
      "priceSymbol",
      "priceAtomic",
      "maxPriceAtomic",
      "issueTo",
      "quoteDigest",
      "quoteExpiresAt",
      "contractSetHash"
    ]);
    assertNftSeedAssetBinding(value);
    const priceAtomic = positiveAtomic(value.priceAtomic);
    const maxPriceAtomic = positiveAtomic(value.maxPriceAtomic);
    if (BigInt(priceAtomic) > BigInt(maxPriceAtomic) || value.priceSymbol !== "ELF") {
      throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
    }
    return buildProjection(context, "NFT collection SEED purchase", {
      workflowStage: "TARGET",
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol: text(value.symbol),
      priceSymbol: "ELF",
      priceAtomic,
      maxPriceAtomic,
      issueTo: text(value.issueTo),
      quoteDigest: digest(value.quoteDigest),
      quoteExpiresAt: text(value.quoteExpiresAt),
      contractSetHash: digest(value.contractSetHash)
    });
  }
  const value = exactEvidence(context, [
    "symbol", "priceSymbol", "paymentAmount", "maxPayment", "issueTo", "quoteId", "quoteExpiresAt",
    "contractSetHash", "paymentApprovalPrepareId"
  ]);
  return buildProjection(context, "Token SEED purchase", {
    symbol: text(value.symbol),
    priceSymbol: text(value.priceSymbol),
    paymentAmount: text(value.paymentAmount),
    maxPayment: text(value.maxPayment),
    issueTo: text(value.issueTo),
    quoteId: digest(value.quoteId),
    quoteExpiresAt: text(value.quoteExpiresAt),
    contractSetHash: digest(value.contractSetHash),
    paymentApprovalPrepareId: text(value.paymentApprovalPrepareId)
  });
}

function projectTokenSeedApprove(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, [
    "seedSymbol", "amount", "maxSeedAmount", "spender", "tokenContract", "purchasePrepareId",
    "contractSetHash"
  ]);
  return buildProjection(context, "Token SEED approval", {
    seedSymbol: text(value.seedSymbol),
    amount: text(value.amount),
    maxSeedAmount: text(value.maxSeedAmount),
    spender: text(value.spender),
    tokenContract: text(value.tokenContract),
    purchasePrepareId: text(value.purchasePrepareId),
    contractSetHash: digest(value.contractSetHash)
  });
}

function projectTokenCreate(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, [
    "symbol", "tokenName", "seedSymbol", "totalSupply", "decimals", "owner", "issuer", "issueChain",
    "purchasePrepareId", "contractSetHash"
  ]);
  return buildProjection(context, "Token creation", {
    symbol: text(value.symbol),
    tokenName: text(value.tokenName),
    seedSymbol: text(value.seedSymbol),
    totalSupply: text(value.totalSupply),
    decimals: integer(value.decimals),
    owner: text(value.owner),
    issuer: text(value.issuer),
    issueChain: text(value.issueChain),
    purchasePrepareId: text(value.purchasePrepareId),
    contractSetHash: digest(value.contractSetHash)
  });
}

function projectTokenIssue(context: AllPersistedApprovalContext): ApprovalProjectionV1 {
  const value = exactEvidence(context, [
    "symbol", "amount", "maxIssueAmount", "recipient", "proxyIssuer", "issueChain", "createPrepareId",
    "contractSetHash"
  ]);
  return buildProjection(context, "Token issue", {
    symbol: text(value.symbol),
    amount: text(value.amount),
    maxIssueAmount: text(value.maxIssueAmount),
    recipient: text(value.recipient),
    proxyIssuer: text(value.proxyIssuer),
    issueChain: text(value.issueChain),
    createPrepareId: text(value.createPrepareId),
    contractSetHash: digest(value.contractSetHash)
  });
}

function buildProjection(context: AllPersistedApprovalContext, summary: string, details: ProjectionDetails): ApprovalProjectionV1 {
  assertTxIntentSubject(context.subject);
  assertLowercaseSha256(context.payloadHash, "payloadHash");
  assertNoSecretMaterial({ payloadHash: context.payloadHash, details });
  return {
    version: 1,
    operation: context.operation,
    chainId: context.chainId,
    riskLevel: context.riskLevel,
    expiresAt: text(context.expiresAt),
    payloadHash: context.payloadHash,
    summary: normalizeApprovalSummary(summary),
    details
  };
}

function exactEvidence(context: AllPersistedApprovalContext, expected: readonly string[]): Readonly<Record<string, unknown>> {
  const evidence = context.projectionEvidence;
  if (Object.getPrototypeOf(evidence) !== Object.prototype && Object.getPrototypeOf(evidence) !== null) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  const actual = Object.keys(evidence).sort();
  const required = [...expected].sort();
  if (actual.length !== required.length || actual.some((key, index) => key !== required[index])) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return evidence;
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > projectionLimits.maxStringLength) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return value;
}

function digest(value: unknown): string {
  const result = text(value);
  assertLowercaseSha256(result, "digest");
  return result;
}

function integer(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return value;
}

function positiveAtomic(value: unknown): string {
  const result = text(value);
  if (!/^[1-9][0-9]*$/u.test(result) || BigInt(result) > 9_223_372_036_854_775_807n) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return result;
}

function assertFixtureProjectionPlacement(
  context: AllPersistedApprovalContext,
  chainId: "AELF" | "tDVV",
  workflowStage: "PREREQUISITE" | "TARGET"
): void {
  if (
    context.chainId !== chainId ||
    context.projectionEvidence.workflowStage !== workflowStage
  ) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
}

function assertNftSeedAssetBinding(value: Readonly<Record<string, unknown>>): void {
  if (value.assetType !== "NFT_COLLECTION" || value.providerTokenType !== "NFT") {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
}

function textArray(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > projectionLimits.maxArrayLength) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  return value.map(text);
}

function normalize(value: unknown, location: string, depth: number): unknown {
  if (depth > projectionLimits.maxDepth || value === undefined || typeof value === "bigint" || typeof value === "function" || typeof value === "symbol") {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return text(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > projectionLimits.maxArrayLength) throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
    return value.map((entry, index) => normalize(entry, `${location}[${index}]`, depth + 1));
  }
  if (typeof value !== "object" || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  const entries = Object.entries(value);
  if (entries.length > projectionLimits.maxObjectKeys || entries.some(([key]) => key === "__proto__" || key === "constructor" || key === "prototype")) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  const normalized = Object.create(null) as Record<string, unknown>;
  for (const [key, entry] of entries.sort(([left], [right]) => left.localeCompare(right))) {
    normalized[key] = normalize(entry, `${location}.${key}`, depth + 1);
  }
  return normalized;
}

function assertNoSecretMaterial(candidate: unknown): void {
  const allowedDigestPaths = new Set([
    "payloadHash",
    "details.paramsHash",
    "details.titleDigest",
    "details.descriptionDigest",
    "details.paramsDigest",
    "details.metadataDigest",
    "details.quoteId",
    "details.quoteDigest",
    "details.descriptorHash",
    "details.contractSetHash"
  ]);
  for (const finding of findSecretMaterial(candidate)) {
    const candidateValue = readPath(candidate, finding.path);
    if (
      finding.reason === "forbidden key" &&
      finding.path === "details.providerTokenType" &&
      candidateValue === "NFT"
    ) {
      continue;
    }
    if (
      finding.reason !== "secret-looking value" ||
      !allowedDigestPaths.has(finding.path) ||
      typeof candidateValue !== "string" ||
      !/^[a-f0-9]{64}$/u.test(candidateValue)
    ) {
      throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
    }
  }
}

function readPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (current === null || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[segment];
  }, value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function assertAuthorizationHashMatches(actual: string, expected: string): void {
  assertLowercaseSha256(actual, "authorizationHash");
  const actualBytes = Buffer.from(actual, "hex");
  const expectedBytes = Buffer.from(expected, "hex");
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
}
