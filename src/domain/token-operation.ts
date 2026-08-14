import { createHash } from "node:crypto";
import {
  assertExactKeys,
  assertIntegerInRange,
  assertRequiredText,
  isPublicJsonObject
} from "./awaken-swap.js";
import type { PublicJsonObject } from "./domain-intent.js";

export const tokenOperationKinds = [
  "TOKEN_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE",
  "TOKEN_SEED_APPROVE",
  "TOKEN_CREATE",
  "TOKEN_ISSUE"
] as const;

export type TokenOperationKind = (typeof tokenOperationKinds)[number];
export type TokenChainId = "AELF" | "tDVV";
export type TokenWorkflowStage = "PREREQUISITE" | "TARGET";

interface TokenApproveInput extends PublicJsonObject {
  symbol: string;
  spender: string;
  amount: string;
}

interface ConfirmedSeedEvidence extends PublicJsonObject {
  chainId: "AELF";
  purchasePrepareId: string;
  purchaseTxId: string;
  seedSymbol: string;
  tokenSymbol: string;
}

interface TokenCreateInput extends PublicJsonObject {
  symbol: string;
  tokenName: string;
  seedSymbol: string;
  totalSupply: string;
  decimals: number;
  owner: string;
  issuer: string;
  isBurnable: boolean;
  issueChainId: number;
  externalInfo: PublicJsonObject;
}

interface ConfirmedCreateEvidence extends PublicJsonObject {
  chainId: "tDVV";
  createPrepareId: string;
  createTxId: string;
  symbol: string;
  proxyIssuer: string;
  proxyAccountHash: string;
  totalSupply: string;
}

interface TokenIssueInput extends PublicJsonObject {
  symbol: string;
  amount: string;
  memo: string;
  to: string;
}

interface TokenIssueForwardCallInput extends PublicJsonObject {
  proxyAccountHash: string;
  contractAddress: string;
  methodName: "Issue";
  issueInput: TokenIssueInput;
}

export interface TokenSeedPaymentApprovePayload extends PublicJsonObject {
  contract: string;
  method: "Approve";
  contractInput: TokenApproveInput;
  symbol: "ELF";
  spender: string;
  amount: string;
  decimals: number;
  rawAmount: string;
  maxPayment: string;
  quoteId: string;
  quoteExpiresAt: string;
  contractSetHash: string;
}

export interface LegacyTokenSeedPurchasePayload extends PublicJsonObject {
  contract: string;
  method: "Buy";
  contractInput: PublicJsonObject;
  symbol: string;
  priceSymbol: "ELF";
  paymentAmount: string;
  paymentDecimals: number;
  maxPayment: string;
  issueTo: string;
  quoteId: string;
  quotedAt: string;
  quoteExpiresAt: string;
  contractSetHash: string;
  paymentApprovalPrepareId: string | null;
}

export interface NftCollectionSeedPurchasePayload extends PublicJsonObject {
  assetType: "NFT_COLLECTION";
  providerTokenType: "NFT";
  contract: string;
  method: "Buy";
  contractInput: PublicJsonObject;
  symbol: string;
  issueTo: string;
  priceRaw: string;
  maxPriceRaw: string;
  paymentApprovalPrepareId: string | null;
}

export type TokenSeedPurchasePayload =
  | LegacyTokenSeedPurchasePayload
  | NftCollectionSeedPurchasePayload;

export interface NftSeedPaymentApprovePayload extends PublicJsonObject {
  assetType: "NFT_COLLECTION";
  providerTokenType: "NFT";
  contract: string;
  method: "Approve";
  contractInput: TokenApproveInput;
  symbol: "ELF";
  spender: string;
  amountRaw: string;
  maxAmountRaw: string;
}

export interface TokenSeedApprovePayload extends PublicJsonObject {
  contract: string;
  method: "Approve";
  contractInput: TokenApproveInput;
  confirmedSeed: ConfirmedSeedEvidence;
  spender: string;
  maxSeedAmount: "1";
  contractSetHash: string;
}

export interface TokenCreatePayload extends PublicJsonObject {
  contract: string;
  method: "CreateToken";
  contractInput: TokenCreateInput;
  confirmedSeed: ConfirmedSeedEvidence;
  issueChain: "tDVV";
  contractSetHash: string;
}

export interface TokenIssuePayload extends PublicJsonObject {
  contract: string;
  method: "ForwardCall";
  contractInput: TokenIssueForwardCallInput;
  confirmedCreate: ConfirmedCreateEvidence;
  maxIssueAmount: string;
  contractSetHash: string;
}

export type TokenOperationPayload =
  | TokenSeedPaymentApprovePayload
  | TokenSeedPurchasePayload
  | TokenSeedApprovePayload
  | TokenCreatePayload
  | TokenIssuePayload;

export interface TokenProviderBindingSnapshot {
  contracts: Record<string, string>;
  observedAt: string;
  expiresAt: string;
  quote?: PublicJsonObject;
  simulation?: PublicJsonObject;
}

const signedInt64Max = 9_223_372_036_854_775_807n;
const tdvvNumericChainId = 1_866_392;
const forbiddenPublicKeyFragments = [
  "apikey",
  "authorization",
  "cookie",
  "encryptedsignedtransaction",
  "guardianproof",
  "journalencryptionkey",
  "keystore",
  "managerkey",
  "mnemonic",
  "password",
  "privatekey",
  "providerpayload",
  "rawsignedtransaction",
  "refreshtoken",
  "signedbytes",
  "signedtransaction",
  "signature",
  "verificationcode",
  "verificationdocument"
] as const;
const forbiddenExactPublicKeys = new Set([
  "accesstoken",
  "authtoken",
  "credential",
  "credentials",
  "journal",
  "token"
]);

const operationContext = {
  TOKEN_SEED_PAYMENT_APPROVE: { chainId: "AELF", workflowStage: "PREREQUISITE" },
  TOKEN_SEED_PURCHASE: { chainId: "AELF", workflowStage: "TARGET" },
  TOKEN_SEED_APPROVE: { chainId: "AELF", workflowStage: "PREREQUISITE" },
  TOKEN_CREATE: { chainId: "AELF", workflowStage: "TARGET" },
  TOKEN_ISSUE: { chainId: "tDVV", workflowStage: "TARGET" }
} as const satisfies Record<TokenOperationKind, { chainId: TokenChainId; workflowStage: TokenWorkflowStage }>;

export function assertTokenOperationContext(
  kind: TokenOperationKind,
  chainId: TokenChainId,
  workflowStage: TokenWorkflowStage,
  workflowId?: string | null
): void {
  const policy = operationContext[kind];
  if (policy === undefined) {
    throw new Error("Unsupported Token operation");
  }
  if (chainId !== policy.chainId) {
    throw new Error(`${kind} must use ${policy.chainId} chain`);
  }
  if (workflowStage !== policy.workflowStage) {
    throw new Error(`${kind} must use ${policy.workflowStage} workflow stage`);
  }
  if (workflowStage === "PREREQUISITE") {
    assertRequiredText("workflowId", workflowId, 128);
  }
}

export function assertTokenOperationPayload(
  kind: TokenOperationKind,
  value: PublicJsonObject
): asserts value is TokenOperationPayload {
  assertNoSecretShapedPublicKeys(value);
  switch (kind) {
    case "TOKEN_SEED_PAYMENT_APPROVE":
      assertPaymentApprove(value);
      return;
    case "TOKEN_SEED_PURCHASE":
      assertSeedPurchase(value);
      return;
    case "TOKEN_SEED_APPROVE":
      assertSeedApprove(value);
      return;
    case "TOKEN_CREATE":
      assertTokenCreate(value);
      return;
    case "TOKEN_ISSUE":
      assertTokenIssue(value);
      return;
    default:
      throw new Error("Unsupported Token operation");
  }
}

export function assertNoSecretShapedPublicKeys(value: unknown): void {
  inspectPublicKeys(value, undefined, new WeakSet<object>());
}

function inspectPublicKeys(value: unknown, parentKey: string | undefined, seen: WeakSet<object>): void {
  if (value === null || typeof value !== "object") {
    return;
  }
  if (seen.has(value)) {
    throw new Error("Public JSON must not contain cyclic object references");
  }
  seen.add(value);
  if (Array.isArray(value)) {
    for (const entry of value) {
      inspectPublicKeys(entry, parentKey, seen);
    }
    seen.delete(value);
    return;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    assertPublicKeyAllowed(key, parentKey, value as Record<string, unknown>);
    inspectPublicKeys(entry, key, seen);
  }
  seen.delete(value);
}

function assertPublicKeyAllowed(
  key: string,
  parentKey: string | undefined,
  container: Readonly<Record<string, unknown>>
): void {
  const lowercaseKey = key.toLowerCase();
  const normalized = normalizePublicKey(key);
  if (lowercaseKey === "__proto__" || normalized === "prototype" || normalized === "constructor") {
    throw new Error(`${key} is forbidden in public JSON`);
  }
  const normalizedParent = parentKey === undefined ? undefined : normalizePublicKey(parentKey);
  const isReviewedPublicTokenIdentifier =
    normalized === "token" &&
    (
      normalizedParent === "contracts" ||
      normalizedParent === "params" ||
      normalizedParent === "summary" ||
      normalizedParent === "typedrequest" ||
      (parentKey === undefined &&
        container.proposalBasicInfo !== null &&
        typeof container.proposalBasicInfo === "object" &&
        (container.entrypoint === "CreateProposal" ||
          (container.transaction !== null && typeof container.transaction === "object")))
    );
  if (
    (!isReviewedPublicTokenIdentifier && forbiddenExactPublicKeys.has(normalized)) ||
    forbiddenPublicKeyFragments.some((fragment) => normalized.includes(fragment))
  ) {
    throw new Error(
      `${key} is forbidden in public JSON because it may contain secret material (${parentKey ?? "root"})`
    );
  }
}

function normalizePublicKey(key: string): string {
  return key.replace(/[^a-z0-9]/giu, "").toLowerCase();
}

export function assertTokenProviderSnapshotBinding(
  kind: TokenOperationKind,
  payload: TokenOperationPayload,
  snapshot: TokenProviderBindingSnapshot
): void {
  if (kind === "TOKEN_SEED_PAYMENT_APPROVE") {
    const approval = payload as TokenSeedPaymentApprovePayload;
    assertReviewedContract("MultiToken", approval.contract, snapshot.contracts.multiToken);
    assertReviewedContract("SymbolRegister spender", approval.spender, snapshot.contracts.symbolRegister);
    const quote = assertTokenQuote(snapshot);
    assertQuoteBinding(approval, quote, snapshot);
    return;
  }
  if (kind === "TOKEN_SEED_PURCHASE") {
    const purchase = payload as TokenSeedPurchasePayload;
    assertReviewedContract("SymbolRegister", purchase.contract, snapshot.contracts.symbolRegister);
    if (isNftCollectionSeedPurchasePayload(purchase)) {
      const quote = assertNftCollectionQuote(snapshot);
      if (
        quote.symbol !== purchase.symbol ||
        quote.priceRaw !== purchase.priceRaw
      ) {
        throw new Error("NFT collection SEED purchase must match reviewed snapshot quote");
      }
      assertNftSimulationBinding(
        snapshot,
        purchase.contract,
        "Buy",
        purchase.contractInput
      );
      return;
    }
    const quote = assertTokenQuote(snapshot);
    assertQuoteBinding(purchase, quote, snapshot);
    if (
      quote.symbol !== purchase.symbol ||
      quote.priceSymbol !== purchase.priceSymbol ||
      quote.priceAmount !== purchase.paymentAmount
    ) {
      throw new Error("Token purchase must match reviewed snapshot quote");
    }
    return;
  }
  if (kind === "TOKEN_SEED_APPROVE") {
    const approval = payload as TokenSeedApprovePayload;
    assertReviewedContract("MultiToken", approval.contract, snapshot.contracts.multiToken);
    assertReviewedContract("TokenAdapter spender", approval.spender, snapshot.contracts.tokenAdapter);
    assertSimulationBinding(approval.contractSetHash, snapshot.simulation);
    return;
  }
  if (kind === "TOKEN_CREATE") {
    const create = payload as TokenCreatePayload;
    assertReviewedContract("TokenAdapter", create.contract, snapshot.contracts.tokenAdapter);
    assertSimulationBinding(create.contractSetHash, snapshot.simulation);
    return;
  }
  if (kind === "TOKEN_ISSUE") {
    const issue = payload as TokenIssuePayload;
    assertReviewedContract("ProxyAccount", issue.contract, snapshot.contracts.proxyAccount);
    assertReviewedContract(
      "MultiToken",
      issue.contractInput.contractAddress,
      snapshot.contracts.multiToken
    );
    assertSimulationBinding(issue.contractSetHash, snapshot.simulation);
    return;
  }
  throw new Error("Unsupported Token operation");
}

export function assertNftSeedPaymentApprovePayload(
  value: PublicJsonObject
): asserts value is NftSeedPaymentApprovePayload {
  assertNoSecretShapedPublicKeys(value);
  assertRequiredExactKeys(value, [
    "amountRaw",
    "assetType",
    "contract",
    "contractInput",
    "maxAmountRaw",
    "method",
    "providerTokenType",
    "spender",
    "symbol"
  ]);
  if (value.assetType !== "NFT_COLLECTION" || value.providerTokenType !== "NFT") {
    throw new Error("NFT collection assetType must bind to providerTokenType NFT");
  }
  assertContract(value.contract, value.method, "Approve");
  if (value.symbol !== "ELF") {
    throw new Error("NFT collection SEED payment approval symbol must be ELF");
  }
  assertRequiredText("spender", value.spender);
  assertPositiveSignedInt64("amountRaw", value.amountRaw);
  assertPositiveSignedInt64("maxAmountRaw", value.maxAmountRaw);
  if (value.amountRaw !== value.maxAmountRaw) {
    throw new Error("NFT collection SEED payment allowance must equal its reviewed cap");
  }
  const input = requireObject("contractInput", value.contractInput);
  assertApproveInput(input, value.symbol, value.spender, value.amountRaw);
}

export function assertNftSeedPaymentApproveProviderSnapshotBinding(
  payload: NftSeedPaymentApprovePayload,
  snapshot: TokenProviderBindingSnapshot
): void {
  assertReviewedContract("MultiToken", payload.contract, snapshot.contracts.multiToken);
  assertReviewedContract(
    "SymbolRegister spender",
    payload.spender,
    snapshot.contracts.symbolRegister
  );
  const quote = assertNftCollectionQuote(snapshot);
  if (quote.priceRaw !== payload.amountRaw) {
    throw new Error("NFT collection SEED payment approval must match reviewed quote price");
  }
  assertNftSimulationBinding(
    snapshot,
    payload.contract,
    "Approve",
    payload.contractInput
  );
}

function assertPaymentApprove(value: PublicJsonObject): asserts value is TokenSeedPaymentApprovePayload {
  assertRequiredExactKeys(value, [
    "amount",
    "contract",
    "contractInput",
    "contractSetHash",
    "decimals",
    "maxPayment",
    "method",
    "quoteExpiresAt",
    "quoteId",
    "rawAmount",
    "spender",
    "symbol"
  ]);
  assertContract(value.contract, value.method, "Approve");
  if (value.symbol !== "ELF") {
    throw new Error("Token SEED payment approval symbol must be ELF");
  }
  assertRequiredText("spender", value.spender);
  assertIntegerInRange("decimals", value.decimals, 0, 18);
  assertCanonicalPositiveDecimal("amount", value.amount);
  assertCanonicalPositiveDecimal("maxPayment", value.maxPayment);
  assertAmountWithinCap("amount", value.amount, value.maxPayment, value.decimals);
  assertPositiveSignedInt64("rawAmount", value.rawAmount);
  if (decimalToAtomic(value.amount, value.decimals, "amount") !== value.rawAmount) {
    throw new Error("Token SEED payment approval rawAmount must exactly match amount");
  }
  assertQuoteReference(value.quoteId, value.quoteExpiresAt, value.contractSetHash);
  const input = requireObject("contractInput", value.contractInput);
  assertApproveInput(input, value.symbol, value.spender, value.rawAmount);
}

function assertSeedPurchase(value: PublicJsonObject): asserts value is TokenSeedPurchasePayload {
  const hasAssetType = Object.hasOwn(value, "assetType");
  const hasProviderTokenType = Object.hasOwn(value, "providerTokenType");
  if (hasAssetType || hasProviderTokenType) {
    assertNftCollectionSeedPurchase(value);
    return;
  }
  assertLegacyTokenSeedPurchase(value);
}

function assertLegacyTokenSeedPurchase(
  value: PublicJsonObject
): asserts value is LegacyTokenSeedPurchasePayload {
  assertRequiredExactKeys(value, [
    "contract",
    "contractInput",
    "contractSetHash",
    "issueTo",
    "maxPayment",
    "method",
    "paymentAmount",
    "paymentApprovalPrepareId",
    "paymentDecimals",
    "priceSymbol",
    "quoteExpiresAt",
    "quoteId",
    "quotedAt",
    "symbol"
  ]);
  assertContract(value.contract, value.method, "Buy");
  assertFtSymbol("symbol", value.symbol);
  if (value.priceSymbol !== "ELF") {
    throw new Error("Token SEED purchase priceSymbol must be ELF");
  }
  assertIntegerInRange("paymentDecimals", value.paymentDecimals, 0, 18);
  assertCanonicalPositiveDecimal("paymentAmount", value.paymentAmount);
  assertCanonicalPositiveDecimal("maxPayment", value.maxPayment);
  assertAmountWithinCap("paymentAmount", value.paymentAmount, value.maxPayment, value.paymentDecimals);
  decimalToAtomic(value.paymentAmount, value.paymentDecimals, "paymentAmount");
  decimalToAtomic(value.maxPayment, value.paymentDecimals, "maxPayment");
  assertRequiredText("issueTo", value.issueTo);
  assertCanonicalTimestamp("quotedAt", value.quotedAt);
  assertQuoteReference(value.quoteId, value.quoteExpiresAt, value.contractSetHash);
  assertCanonicalTimestamp("quoteExpiresAt", value.quoteExpiresAt);
  if (Date.parse(value.quoteExpiresAt) <= Date.parse(value.quotedAt)) {
    throw new Error("Token SEED quote expiry must be later than quotedAt");
  }
  assertOptionalReference("paymentApprovalPrepareId", value.paymentApprovalPrepareId);
  const input = requireObject("contractInput", value.contractInput);
  assertRequiredExactKeys(input, ["issueTo", "symbol"]);
  if (input.symbol !== value.symbol || input.issueTo !== value.issueTo) {
    throw new Error("Token SEED Buy input must match reviewed symbol and issueTo");
  }
}

function assertNftCollectionSeedPurchase(
  value: PublicJsonObject
): asserts value is NftCollectionSeedPurchasePayload {
  assertRequiredExactKeys(value, [
    "assetType",
    "contract",
    "contractInput",
    "issueTo",
    "maxPriceRaw",
    "method",
    "paymentApprovalPrepareId",
    "priceRaw",
    "providerTokenType",
    "symbol"
  ]);
  if (value.assetType !== "NFT_COLLECTION" || value.providerTokenType !== "NFT") {
    throw new Error("NFT collection assetType must bind to providerTokenType NFT");
  }
  assertContract(value.contract, value.method, "Buy");
  assertNftCollectionSymbol("symbol", value.symbol);
  assertRequiredText("issueTo", value.issueTo);
  assertPositiveSignedInt64("priceRaw", value.priceRaw);
  assertPositiveSignedInt64("maxPriceRaw", value.maxPriceRaw);
  if (BigInt(value.priceRaw) > BigInt(value.maxPriceRaw)) {
    throw new Error("NFT collection SEED price exceeds reviewed cap");
  }
  assertOptionalReference("paymentApprovalPrepareId", value.paymentApprovalPrepareId);
  const input = requireObject("contractInput", value.contractInput);
  assertRequiredExactKeys(input, ["issueTo", "symbol"]);
  if (input.symbol !== value.symbol || input.issueTo !== value.issueTo) {
    throw new Error("NFT collection SEED Buy input must match reviewed symbol and issueTo");
  }
}

function assertSeedApprove(value: PublicJsonObject): asserts value is TokenSeedApprovePayload {
  assertRequiredExactKeys(value, [
    "confirmedSeed",
    "contract",
    "contractInput",
    "contractSetHash",
    "maxSeedAmount",
    "method",
    "spender"
  ]);
  assertContract(value.contract, value.method, "Approve");
  assertRequiredText("spender", value.spender);
  if (value.maxSeedAmount !== "1") {
    throw new Error("Token SEED approval cap must be exactly 1");
  }
  assertSha256("contractSetHash", value.contractSetHash);
  const evidence = assertConfirmedSeed(value.confirmedSeed);
  const input = requireObject("contractInput", value.contractInput);
  assertApproveInput(input, evidence.seedSymbol, value.spender, "1");
}

function assertTokenCreate(value: PublicJsonObject): asserts value is TokenCreatePayload {
  assertRequiredExactKeys(value, [
    "confirmedSeed",
    "contract",
    "contractInput",
    "contractSetHash",
    "issueChain",
    "method"
  ]);
  assertContract(value.contract, value.method, "CreateToken");
  if (value.issueChain !== "tDVV") {
    throw new Error("Token create issueChain must be tDVV for Mission 12");
  }
  assertSha256("contractSetHash", value.contractSetHash);
  const evidence = assertConfirmedSeed(value.confirmedSeed);
  const input = requireObject("contractInput", value.contractInput);
  assertRequiredExactKeys(input, [
    "decimals",
    "externalInfo",
    "isBurnable",
    "issueChainId",
    "issuer",
    "owner",
    "seedSymbol",
    "symbol",
    "tokenName",
    "totalSupply"
  ]);
  assertFtSymbol("contractInput.symbol", input.symbol);
  assertSeedSymbol("contractInput.seedSymbol", input.seedSymbol);
  if (input.symbol !== evidence.tokenSymbol || input.seedSymbol !== evidence.seedSymbol) {
    throw new Error("Token create input must match confirmed SEED evidence");
  }
  assertRequiredText("contractInput.tokenName", input.tokenName, 128);
  assertPositiveSignedInt64("contractInput.totalSupply", input.totalSupply);
  assertIntegerInRange("contractInput.decimals", input.decimals, 0, 18);
  assertRequiredText("contractInput.owner", input.owner);
  assertRequiredText("contractInput.issuer", input.issuer);
  if (typeof input.isBurnable !== "boolean") {
    throw new Error("contractInput.isBurnable must be boolean");
  }
  if (input.issueChainId !== tdvvNumericChainId) {
    throw new Error("Token create issueChainId must identify tDVV");
  }
  assertExternalInfo(input.externalInfo);
}

function assertTokenIssue(value: PublicJsonObject): asserts value is TokenIssuePayload {
  assertRequiredExactKeys(value, [
    "confirmedCreate",
    "contract",
    "contractInput",
    "contractSetHash",
    "maxIssueAmount",
    "method"
  ]);
  assertContract(value.contract, value.method, "ForwardCall");
  assertSha256("contractSetHash", value.contractSetHash);
  assertPositiveSignedInt64("maxIssueAmount", value.maxIssueAmount);
  const evidence = assertConfirmedCreate(value.confirmedCreate);
  const input = requireObject("contractInput", value.contractInput);
  assertRequiredExactKeys(input, ["contractAddress", "issueInput", "methodName", "proxyAccountHash"]);
  assertRequiredText("contractInput.contractAddress", input.contractAddress);
  assertSha256("contractInput.proxyAccountHash", input.proxyAccountHash);
  if (input.methodName !== "Issue") {
    throw new Error("Token proxy ForwardCall inner method must be Issue");
  }
  if (input.proxyAccountHash !== evidence.proxyAccountHash) {
    throw new Error("Token issue proxy account must match confirmed create evidence");
  }
  const issue = requireObject("contractInput.issueInput", input.issueInput);
  assertRequiredExactKeys(issue, ["amount", "memo", "symbol", "to"]);
  assertFtSymbol("contractInput.issueInput.symbol", issue.symbol);
  if (issue.symbol !== evidence.symbol) {
    throw new Error("Token issue symbol must match confirmed create evidence");
  }
  assertPositiveSignedInt64("contractInput.issueInput.amount", issue.amount);
  if (BigInt(issue.amount) > BigInt(value.maxIssueAmount) || BigInt(issue.amount) > BigInt(evidence.totalSupply)) {
    throw new Error("Token issue amount exceeds reviewed issue cap or confirmed supply");
  }
  assertRequiredText("contractInput.issueInput.to", issue.to);
  assertBoundedMemo(issue.memo);
}

function assertConfirmedSeed(value: unknown): ConfirmedSeedEvidence {
  const evidence = requireObject("confirmedSeed", value);
  assertRequiredExactKeys(evidence, [
    "chainId",
    "purchasePrepareId",
    "purchaseTxId",
    "seedSymbol",
    "tokenSymbol"
  ]);
  if (evidence.chainId !== "AELF") {
    throw new Error("Confirmed SEED evidence must use AELF chain");
  }
  assertRequiredText("confirmedSeed.purchasePrepareId", evidence.purchasePrepareId, 128);
  assertRequiredText("confirmedSeed.purchaseTxId", evidence.purchaseTxId, 128);
  assertSeedSymbol("confirmedSeed.seedSymbol", evidence.seedSymbol);
  assertFtSymbol("confirmedSeed.tokenSymbol", evidence.tokenSymbol);
  return evidence as ConfirmedSeedEvidence;
}

function assertConfirmedCreate(value: unknown): ConfirmedCreateEvidence {
  const evidence = requireObject("confirmedCreate", value);
  assertRequiredExactKeys(evidence, [
    "chainId",
    "createPrepareId",
    "createTxId",
    "proxyAccountHash",
    "proxyIssuer",
    "symbol",
    "totalSupply"
  ]);
  if (evidence.chainId !== "tDVV") {
    throw new Error("Confirmed create evidence must use tDVV chain");
  }
  assertRequiredText("confirmedCreate.createPrepareId", evidence.createPrepareId, 128);
  assertRequiredText("confirmedCreate.createTxId", evidence.createTxId, 128);
  assertFtSymbol("confirmedCreate.symbol", evidence.symbol);
  assertRequiredText("confirmedCreate.proxyIssuer", evidence.proxyIssuer);
  assertSha256("confirmedCreate.proxyAccountHash", evidence.proxyAccountHash);
  assertPositiveSignedInt64("confirmedCreate.totalSupply", evidence.totalSupply);
  return evidence as ConfirmedCreateEvidence;
}

function assertApproveInput(
  value: PublicJsonObject,
  symbol: string,
  spender: string,
  amount: string
): asserts value is TokenApproveInput {
  assertRequiredExactKeys(value, ["amount", "spender", "symbol"]);
  if (value.symbol !== symbol || value.spender !== spender || value.amount !== amount) {
    throw new Error("Token Approve input must match reviewed symbol, spender, and exact amount");
  }
}

function assertExternalInfo(value: unknown): void {
  const externalInfo = requireObject("contractInput.externalInfo", value);
  assertRequiredExactKeys(externalInfo, ["value"]);
  const entries = requireObject("contractInput.externalInfo.value", externalInfo.value);
  if (Object.keys(entries).length > 16) {
    throw new Error("contractInput.externalInfo.value exceeds entry limit");
  }
  for (const [key, entry] of Object.entries(entries)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(key) || typeof entry !== "string" || entry.length > 512) {
      throw new Error("contractInput.externalInfo.value must be a bounded public string map");
    }
  }
}

function assertQuoteReference(quoteId: unknown, quoteExpiresAt: unknown, contractSetHash: unknown): void {
  assertSha256("quoteId", quoteId);
  assertCanonicalTimestamp("quoteExpiresAt", quoteExpiresAt);
  assertSha256("contractSetHash", contractSetHash);
}

function assertContract(contract: unknown, actualMethod: unknown, expectedMethod: string): void {
  assertRequiredText("contract", contract);
  if (actualMethod !== expectedMethod) {
    throw new Error(`Token contract method must be ${expectedMethod}`);
  }
}

function assertRequiredExactKeys(value: PublicJsonObject, keys: readonly string[]): void {
  assertExactKeys(value, keys);
  const missing = keys.find((key) => !(key in value));
  if (missing !== undefined) {
    throw new Error(`${missing} is required`);
  }
}

function requireObject(field: string, value: unknown): PublicJsonObject {
  if (!isPublicJsonObject(value)) {
    throw new Error(`${field} must be a public JSON object`);
  }
  return value;
}

function assertFtSymbol(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Z][A-Z0-9]{0,15}$/u.test(value)) {
    throw new Error(`${field} must use bounded uppercase FT format`);
  }
}

function assertNftCollectionSymbol(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Z][A-Z0-9]{0,31}-0$/u.test(value)) {
    throw new Error(`${field} must use the NFT collection symbol format`);
  }
}

function assertSeedSymbol(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^SEED-[1-9][0-9]{0,15}$/u.test(value)) {
    throw new Error(`${field} must come from confirmed SEED evidence`);
  }
}

function assertCanonicalPositiveDecimal(field: string, value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^(?:[1-9][0-9]*|0\.[0-9]*[1-9]|[1-9][0-9]*\.[0-9]*[1-9])$/u.test(value)
  ) {
    throw new Error(`${field} must be a positive canonical decimal string`);
  }
}

function assertPositiveSignedInt64(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/u.test(value)) {
    throw new Error(`${field} must be a positive canonical integer string`);
  }
  if (BigInt(value) > signedInt64Max) {
    throw new Error(`${field} must fit signed int64`);
  }
}

function decimalToAtomic(value: string, decimals: number, field: string): string {
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) {
    throw new Error(`${field} precision exceeds configured decimals`);
  }
  const atomic = BigInt(`${whole}${fraction.padEnd(decimals, "0")}`);
  if (atomic > signedInt64Max) {
    throw new Error(`${field} must fit signed int64`);
  }
  return atomic.toString();
}

function assertAmountWithinCap(field: string, amount: string, cap: string, decimals: number): void {
  if (BigInt(decimalToAtomic(amount, decimals, field)) > BigInt(decimalToAtomic(cap, decimals, "cap"))) {
    throw new Error(`${field} exceeds reviewed cap`);
  }
}

function assertCanonicalTimestamp(field: string, value: unknown): asserts value is string {
  assertRequiredText(field, value);
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp) || new Date(timestamp).toISOString() !== value) {
    throw new Error(`${field} must be a canonical ISO timestamp`);
  }
}

function assertSha256(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) {
    throw new Error(`${field} must be a lowercase SHA-256 digest`);
  }
}

function assertOptionalReference(field: string, value: unknown): void {
  if (value !== null) {
    assertRequiredText(field, value, 128);
  }
}

function assertBoundedMemo(value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length > 256) {
    throw new Error("Token issue memo must be text no longer than 256 characters");
  }
}

function assertTokenQuote(snapshot: TokenProviderBindingSnapshot): PublicJsonObject {
  const quote = requireObject("providerSnapshot.quote", snapshot.quote);
  assertRequiredExactKeys(quote, [
    "contractSetHash",
    "expiresAt",
    "maxPayment",
    "priceAmount",
    "priceSymbol",
    "quoteId",
    "quotedAt",
    "status",
    "symbol",
    "tokenType"
  ]);
  if (quote.tokenType !== "FT" || quote.status !== "AVAILABLE") {
    throw new Error("Token snapshot quote must describe an available FT symbol");
  }
  assertFtSymbol("providerSnapshot.quote.symbol", quote.symbol);
  if (quote.priceSymbol !== "ELF") {
    throw new Error("Token snapshot quote priceSymbol must be ELF");
  }
  assertCanonicalPositiveDecimal("providerSnapshot.quote.priceAmount", quote.priceAmount);
  assertCanonicalPositiveDecimal("providerSnapshot.quote.maxPayment", quote.maxPayment);
  assertSha256("providerSnapshot.quote.quoteId", quote.quoteId);
  assertSha256("providerSnapshot.quote.contractSetHash", quote.contractSetHash);
  assertCanonicalTimestamp("providerSnapshot.quote.quotedAt", quote.quotedAt);
  assertCanonicalTimestamp("providerSnapshot.quote.expiresAt", quote.expiresAt);
  return quote;
}

function assertNftCollectionQuote(snapshot: TokenProviderBindingSnapshot): PublicJsonObject {
  const quote = requireObject("providerSnapshot.quote", snapshot.quote);
  assertRequiredExactKeys(quote, [
    "assetType",
    "available",
    "contractSetHash",
    "expiresAt",
    "priceRaw",
    "priceSymbol",
    "providerTokenType",
    "quotedAt",
    "symbol"
  ]);
  if (quote.assetType !== "NFT_COLLECTION" || quote.providerTokenType !== "NFT") {
    throw new Error("NFT collection quote must bind assetType to providerTokenType NFT");
  }
  if (quote.available !== true) {
    throw new Error("NFT collection quote must describe an available symbol");
  }
  assertNftCollectionSymbol("providerSnapshot.quote.symbol", quote.symbol);
  if (quote.priceSymbol !== "ELF") {
    throw new Error("NFT collection quote priceSymbol must be ELF");
  }
  assertPositiveSignedInt64("providerSnapshot.quote.priceRaw", quote.priceRaw);
  assertSha256("providerSnapshot.quote.contractSetHash", quote.contractSetHash);
  assertCanonicalTimestamp("providerSnapshot.quote.quotedAt", quote.quotedAt);
  assertCanonicalTimestamp("providerSnapshot.quote.expiresAt", quote.expiresAt);
  if (
    quote.quotedAt !== snapshot.observedAt ||
    quote.expiresAt !== snapshot.expiresAt
  ) {
    throw new Error("NFT collection quote window must match the provider snapshot");
  }
  return quote;
}

function assertQuoteBinding(
  payload: TokenSeedPaymentApprovePayload | TokenSeedPurchasePayload,
  quote: PublicJsonObject,
  snapshot: TokenProviderBindingSnapshot
): void {
  if (
    quote.quoteId !== payload.quoteId ||
    quote.contractSetHash !== payload.contractSetHash ||
    quote.maxPayment !== payload.maxPayment ||
    quote.expiresAt !== payload.quoteExpiresAt ||
    quote.quotedAt !== snapshot.observedAt ||
    quote.expiresAt !== snapshot.expiresAt
  ) {
    throw new Error("Token quote and cap must match reviewed provider snapshot");
  }
}

function assertSimulationBinding(contractSetHash: string, value: unknown): void {
  const simulation = requireObject("providerSnapshot.simulation", value);
  assertRequiredExactKeys(simulation, ["contractSetHash", "succeeded"]);
  assertSha256("providerSnapshot.simulation.contractSetHash", simulation.contractSetHash);
  if (simulation.contractSetHash !== contractSetHash || simulation.succeeded !== true) {
    throw new Error("Token contract set must match successful reviewed snapshot simulation");
  }
}

function assertNftSimulationBinding(
  snapshot: TokenProviderBindingSnapshot,
  contractAddress: string,
  methodName: "Approve" | "Buy",
  params: PublicJsonObject
): void {
  const simulation = requireObject("providerSnapshot.simulation", snapshot.simulation);
  assertRequiredExactKeys(simulation, [
    "chainId",
    "contractAddress",
    "methodName",
    "paramsDigest"
  ]);
  if (
    simulation.chainId !== "AELF" ||
    simulation.contractAddress !== contractAddress ||
    simulation.methodName !== methodName
  ) {
    throw new Error("NFT collection SEED call must match reviewed simulation");
  }
  assertSha256("providerSnapshot.simulation.paramsDigest", simulation.paramsDigest);
  if (simulation.paramsDigest !== sha256(canonicalizeForDigest(params))) {
    throw new Error("NFT collection SEED params must match reviewed simulation digest");
  }
}

function isNftCollectionSeedPurchasePayload(
  payload: TokenSeedPurchasePayload
): payload is NftCollectionSeedPurchasePayload {
  return Object.hasOwn(payload, "assetType") || Object.hasOwn(payload, "providerTokenType");
}

function canonicalizeForDigest(value: PublicJsonObject): string {
  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) {
      return entry.map(normalize);
    }
    if (entry !== null && typeof entry === "object") {
      return Object.fromEntries(
        Object.entries(entry as Record<string, unknown>)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, nested]) => [key, normalize(nested)])
      );
    }
    return entry;
  };
  return JSON.stringify(normalize(value));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function assertReviewedContract(field: string, actual: string, expected: string | undefined): void {
  if (expected === undefined || actual !== expected) {
    throw new Error(`${field} must match reviewed snapshot contract`);
  }
}
