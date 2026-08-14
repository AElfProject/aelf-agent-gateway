import {
  assertExactKeys,
  assertFutureCompatibleTimestamp,
  assertIntegerInRange,
  assertPositiveDecimalString,
  assertPositiveIntegerString,
  assertRequiredText,
  assertTokenSymbol
} from "./awaken-swap.js";
import type { PublicJsonObject } from "./domain-intent.js";

export const nftOperationKinds = [
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER"
] as const;

export type NftOperationKind = (typeof nftOperationKinds)[number];

export function isFreshBoundedQuoteWindow(
  value: { quotedAt: string; expiresAt: string },
  now: Date,
  quoteTtlMs: number
): boolean {
  const nowMs = now.getTime();
  const quotedAtMs = Date.parse(value.quotedAt);
  const expiresAtMs = Date.parse(value.expiresAt);
  const windowMs = expiresAtMs - quotedAtMs;
  return Number.isFinite(nowMs) &&
    Number.isFinite(quotedAtMs) &&
    Number.isFinite(expiresAtMs) &&
    Number.isSafeInteger(quoteTtlMs) &&
    quoteTtlMs > 0 &&
    quotedAtMs <= nowMs &&
    nowMs < expiresAtMs &&
    windowMs > 0 &&
    windowMs <= quoteTtlMs;
}

export function assertNftOperationPayload(kind: NftOperationKind, value: PublicJsonObject): void {
  if (kind === "NFT_COLLECTION_CREATE_APPROVE") {
    assertCollectionApprovePayload(value);
    return;
  }
  if (kind === "NFT_COLLECTION_CREATE") {
    assertCollectionCreatePayload(value);
    return;
  }
  if (kind === "NFT_ITEM_CREATE") {
    assertItemCreatePayload(value);
    return;
  }
  if (kind === "NFT_LIST") {
    const input = assertContractCall(value, "ListWithFixedPrice");
    assertRequiredExactKeys(input, ["duration", "isWhitelistAvailable", "price", "quantity", "symbol", "whitelists"]);
    assertTokenSymbol("contractInput.symbol", input.symbol);
    assertSignedInt64("contractInput.quantity", input.quantity);
    assertPrice(requireObject("contractInput.price", input.price), "contractInput.price");
    const duration = requireObject("contractInput.duration", input.duration);
    assertRequiredExactKeys(duration, ["durationMinutes", "publicTime", "startTime"]);
    assertTimestamp(requireObject("contractInput.duration.startTime", duration.startTime), "contractInput.duration.startTime");
    assertTimestamp(requireObject("contractInput.duration.publicTime", duration.publicTime), "contractInput.duration.publicTime");
    assertIntegerInRange("contractInput.duration.durationMinutes", duration.durationMinutes, 1, 525_600);
    const whitelists = requireObject("contractInput.whitelists", input.whitelists);
    assertRequiredExactKeys(whitelists, ["whitelists"]);
    if (!Array.isArray(whitelists.whitelists) || whitelists.whitelists.length !== 0) {
      throw new Error("contractInput.whitelists.whitelists must be empty");
    }
    if (input.isWhitelistAvailable !== false) {
      throw new Error("contractInput.isWhitelistAvailable must be false for curated NFT listing");
    }
    return;
  }
  if (kind === "NFT_LIST_APPROVE" || kind === "NFT_BUY_APPROVE") {
    const input = assertContractCall(value, "Approve");
    assertRequiredExactKeys(input, ["amount", "spender", "symbol"]);
    assertTokenSymbol("contractInput.symbol", input.symbol);
    assertRequiredText("contractInput.spender", input.spender);
    assertSignedInt64("contractInput.amount", input.amount);
    return;
  }
  if (kind === "NFT_BUY") {
    const input = assertContractCall(value, "BatchBuyNow");
    assertRequiredExactKeys(input, ["fixPriceList", "symbol"]);
    assertTokenSymbol("contractInput.symbol", input.symbol);
    if (!Array.isArray(input.fixPriceList) || input.fixPriceList.length !== 1) {
      throw new Error("contractInput.fixPriceList must contain exactly one curated item");
    }
    const item = requireObject("contractInput.fixPriceList[0]", input.fixPriceList[0]);
    assertRequiredExactKeys(item, ["offerTo", "price", "quantity", "startTime"]);
    assertRequiredText("contractInput.fixPriceList[0].offerTo", item.offerTo);
    assertSignedInt64("contractInput.fixPriceList[0].quantity", item.quantity);
    assertPrice(requireObject("contractInput.fixPriceList[0].price", item.price), "contractInput.fixPriceList[0].price");
    assertTimestamp(requireObject("contractInput.fixPriceList[0].startTime", item.startTime), "contractInput.fixPriceList[0].startTime");
    return;
  }

  const input = assertContractCall(value, "Transfer");
  assertRequiredExactKeys(input, ["amount", "memo", "symbol", "to"]);
  assertTokenSymbol("contractInput.symbol", input.symbol);
  assertSignedInt64("contractInput.amount", input.amount);
  assertRequiredText("contractInput.to", input.to);
  if (input.memo !== "") {
    throw new Error("contractInput.memo must be empty for curated NFT transfer");
  }
}

function assertContractCall(value: PublicJsonObject, method: string): PublicJsonObject {
  assertRequiredExactKeys(value, ["contract", "contractInput", "method"]);
  assertRequiredText("contract", value.contract);
  if (value.method !== method) {
    throw new Error(`NFT contract method must be ${method}`);
  }
  return requireObject("contractInput", value.contractInput);
}

function assertPrice(value: PublicJsonObject, field: string): void {
  assertRequiredExactKeys(value, ["amount", "symbol"]);
  assertTokenSymbol(`${field}.symbol`, value.symbol);
  assertSignedInt64(`${field}.amount`, value.amount);
}

function assertTimestamp(value: PublicJsonObject, field: string): void {
  assertRequiredExactKeys(value, ["nanos", "seconds"]);
  assertPositiveIntegerString(`${field}.seconds`, value.seconds);
  assertIntegerInRange(`${field}.nanos`, value.nanos, 0, 999_999_999);
}

function assertSignedInt64(field: string, value: unknown): void {
  assertPositiveIntegerString(field, value);
  if (BigInt(value) > 9_223_372_036_854_775_807n) {
    throw new Error(`${field} must fit signed int64`);
  }
}

function assertRequiredExactKeys(value: PublicJsonObject, keys: readonly string[]): void {
  assertExactKeys(value, keys);
  const missing = keys.find((key) => !(key in value));
  if (missing !== undefined) {
    throw new Error(`${missing} is required`);
  }
}

function assertCollectionApprovePayload(value: PublicJsonObject): void {
  assertExactKeys(value, ["amount", "issueChainId", "spender", "symbol", "tokenContract"]);
  if (typeof value.symbol !== "string" || !/^SEED-[1-9][0-9]{0,15}$/u.test(value.symbol)) {
    throw new Error("symbol must be an exact SEED-positiveInteger symbol");
  }
  if (value.amount !== "1") {
    throw new Error("NFT collection SEED approval amount must be 1");
  }
  assertIssueChainId(value.issueChainId);
  assertRequiredText("spender", value.spender);
  assertRequiredText("tokenContract", value.tokenContract);
}

function assertCollectionCreatePayload(value: PublicJsonObject): void {
  assertExactKeys(value, [
    "burnable",
    "confirmedSeedEvidence",
    "issueChainId",
    "issuer",
    "metadata",
    "name",
    "owner",
    "royaltyBps",
    "symbol",
    "tokenAdapterContract",
    "totalSupply"
  ]);
  assertCommonCreatePayload(value);
  assertRequiredText("tokenAdapterContract", value.tokenAdapterContract);
  if (value.confirmedSeedEvidence !== undefined) {
    assertConfirmedSeedEvidence(requireObject("confirmedSeedEvidence", value.confirmedSeedEvidence));
  }
  assertCreateMetadataEnvelope(value.metadata, "NFT_COLLECTION_CREATE");
}

function assertItemCreatePayload(value: PublicJsonObject): void {
  assertExactKeys(value, [
    "burnable",
    "collectionSyncEvidence",
    "issueChainId",
    "issuer",
    "metadata",
    "name",
    "nftContract",
    "owner",
    "parentSymbol",
    "royaltyBps",
    "symbol",
    "totalSupply"
  ]);
  assertCommonCreatePayload(value);
  assertTokenSymbol("parentSymbol", value.parentSymbol);
  assertRequiredText("nftContract", value.nftContract);
  if (value.collectionSyncEvidence !== undefined) {
    assertCollectionSyncEvidence(requireObject("collectionSyncEvidence", value.collectionSyncEvidence));
  }
  assertCreateMetadataEnvelope(value.metadata, "NFT_ITEM_CREATE");
}

function assertConfirmedSeedEvidence(value: PublicJsonObject): void {
  assertRequiredExactKeys(value, [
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
  ]);
  if (value.assetType !== "NFT_COLLECTION" || value.providerTokenType !== "NFT") {
    throw new Error("confirmedSeedEvidence must preserve NFT_COLLECTION/NFT identity");
  }
  assertCollectionSymbol("confirmedSeedEvidence.tokenSymbol", value.tokenSymbol);
  assertSeedSymbol("confirmedSeedEvidence.seedSymbol", value.seedSymbol);
  assertRequiredText("confirmedSeedEvidence.owner", value.owner);
  assertIdentifier("confirmedSeedEvidence.purchasePrepareId", value.purchasePrepareId);
  assertSha256("confirmedSeedEvidence.purchaseTxId", value.purchaseTxId);
  assertSha256("confirmedSeedEvidence.purchaseEffectDigest", value.purchaseEffectDigest);
  if (value.balanceRaw !== "1") {
    throw new Error("confirmedSeedEvidence.balanceRaw must be 1");
  }
  assertFutureCompatibleTimestamp("confirmedSeedEvidence.observedAt", value.observedAt);
  assertSha256("confirmedSeedEvidence.contractSetHash", value.contractSetHash);
}

function assertCollectionSyncEvidence(value: PublicJsonObject): void {
  assertRequiredExactKeys(value, [
    "assetType",
    "chainId",
    "decimals",
    "observedAt",
    "owner",
    "symbol",
    "totalSupplyRaw"
  ]);
  if (
    value.assetType !== "NFT_COLLECTION" ||
    value.chainId !== "tDVV" ||
    value.totalSupplyRaw !== "1" ||
    value.decimals !== 0
  ) {
    throw new Error("collectionSyncEvidence must preserve synchronized NFT collection identity");
  }
  assertCollectionSymbol("collectionSyncEvidence.symbol", value.symbol);
  assertRequiredText("collectionSyncEvidence.owner", value.owner);
  assertFutureCompatibleTimestamp("collectionSyncEvidence.observedAt", value.observedAt);
}

function assertCollectionSymbol(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Z][A-Z0-9]{0,15}-0$/u.test(value)) {
    throw new Error(`${field} must be an NFT collection symbol`);
  }
}

function assertIdentifier(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/u.test(value)) {
    throw new Error(`${field} must be an identifier`);
  }
}

function assertSha256(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value)) {
    throw new Error(`${field} must be a lowercase SHA-256 value`);
  }
}

function assertCommonCreatePayload(value: PublicJsonObject): void {
  assertTokenSymbol("symbol", value.symbol);
  assertRequiredText("name", value.name, 128);
  assertRequiredText("owner", value.owner);
  assertRequiredText("issuer", value.issuer);
  assertIssueChainId(value.issueChainId);
  assertPositiveIntegerString("totalSupply", value.totalSupply);
  if (typeof value.burnable !== "boolean") {
    throw new Error("burnable must be boolean");
  }
  if (value.royaltyBps !== undefined) {
    assertIntegerInRange("royaltyBps", value.royaltyBps, 0, 10_000);
  }
}

function assertCreateMetadataEnvelope(
  value: unknown,
  kind: "NFT_COLLECTION_CREATE" | "NFT_ITEM_CREATE"
): void {
  const envelope = requireObject("metadata", value);
  assertExactKeys(envelope, ["createInput", "executionPolicy", "metadataDigest", "workflowPayload"]);
  if (typeof envelope.metadataDigest !== "string" || !/^[a-f0-9]{64}$/u.test(envelope.metadataDigest)) {
    throw new Error("metadataDigest must be a lowercase SHA-256 digest");
  }
  assertExecutionPolicy(requireObject("executionPolicy", envelope.executionPolicy));
  assertWorkflowPayload(requireObject("workflowPayload", envelope.workflowPayload), kind);
  assertCreateInput(requireObject("createInput", envelope.createInput), kind);
}

function assertExecutionPolicy(value: PublicJsonObject): void {
  assertExactKeys(value, ["deadline", "fee"]);
  assertFutureCompatibleTimestamp("deadline", value.deadline);
  const fee = requireObject("fee", value.fee);
  assertExactKeys(fee, ["maxAmount", "symbol"]);
  assertTokenSymbol("fee.symbol", fee.symbol);
  assertPositiveDecimalString("fee.maxAmount", fee.maxAmount);
}

function assertWorkflowPayload(
  value: PublicJsonObject,
  kind: "NFT_COLLECTION_CREATE" | "NFT_ITEM_CREATE"
): void {
  assertExactKeys(value, [
    "burnable",
    "issueChainId",
    "issuer",
    "metadata",
    "name",
    "owner",
    ...(kind === "NFT_COLLECTION_CREATE" ? ["seedSymbol"] : ["parentSymbol"]),
    "symbol",
    "totalSupply"
  ]);
  assertTokenSymbol("workflowPayload.symbol", value.symbol);
  assertRequiredText("workflowPayload.name", value.name, 128);
  assertRequiredText("workflowPayload.owner", value.owner);
  assertRequiredText("workflowPayload.issuer", value.issuer);
  assertIssueChainId(value.issueChainId);
  assertPositiveIntegerString("workflowPayload.totalSupply", value.totalSupply);
  if (typeof value.burnable !== "boolean") {
    throw new Error("workflowPayload.burnable must be boolean");
  }
  assertStringMap("workflowPayload.metadata", value.metadata);
  if (kind === "NFT_COLLECTION_CREATE") {
    assertSeedSymbol("workflowPayload.seedSymbol", value.seedSymbol);
  } else {
    assertTokenSymbol("workflowPayload.parentSymbol", value.parentSymbol);
  }
}

function assertCreateInput(
  value: PublicJsonObject,
  kind: "NFT_COLLECTION_CREATE" | "NFT_ITEM_CREATE"
): void {
  assertExactKeys(value, [
    "decimals",
    "externalInfo",
    "isBurnable",
    "issueChainId",
    "issuer",
    "owner",
    ...(kind === "NFT_COLLECTION_CREATE" ? ["seedSymbol"] : []),
    "symbol",
    "tokenName",
    "totalSupply"
  ]);
  assertTokenSymbol("createInput.symbol", value.symbol);
  assertRequiredText("createInput.tokenName", value.tokenName, 128);
  assertPositiveIntegerString("createInput.totalSupply", value.totalSupply);
  if (value.decimals !== 0) {
    throw new Error("createInput.decimals must be 0 for NFT creation");
  }
  assertRequiredText("createInput.owner", value.owner);
  assertRequiredText("createInput.issuer", value.issuer);
  if (typeof value.isBurnable !== "boolean") {
    throw new Error("createInput.isBurnable must be boolean");
  }
  if (value.issueChainId !== 9_992_731 && value.issueChainId !== 1_866_392) {
    throw new Error("createInput.issueChainId must be an exact supported numeric chain id");
  }
  if (kind === "NFT_COLLECTION_CREATE") {
    assertSeedSymbol("createInput.seedSymbol", value.seedSymbol);
  }
  const externalInfo = requireObject("createInput.externalInfo", value.externalInfo);
  assertExactKeys(externalInfo, ["value"]);
  const externalInfoValue = requireObject("createInput.externalInfo.value", externalInfo.value);
  if (kind === "NFT_COLLECTION_CREATE") {
    assertRequiredExactKeys(externalInfoValue, ["__ft_image_uri"]);
    if (typeof externalInfoValue.__ft_image_uri !== "string") {
      throw new Error("createInput.externalInfo.value.__ft_image_uri must be a string");
    }
  } else {
    assertStringMap("createInput.externalInfo.value", externalInfoValue);
  }
}

function assertIssueChainId(value: unknown): asserts value is "AELF" | "tDVV" {
  if (value !== "AELF" && value !== "tDVV") {
    throw new Error("issueChainId must be AELF or tDVV");
  }
}

function assertSeedSymbol(field: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^SEED-[1-9][0-9]{0,15}$/u.test(value)) {
    throw new Error(`${field} must use SEED-positiveInteger`);
  }
}

function assertStringMap(field: string, value: unknown): asserts value is Record<string, string> {
  if (!isPlainObject(value) || !Object.values(value).every((entry) => typeof entry === "string")) {
    throw new Error(`${field} must be a public string map`);
  }
}

function requireObject(field: string, value: unknown): PublicJsonObject {
  if (!isPlainObject(value)) {
    throw new Error(`${field} must be a public JSON object`);
  }
  return value;
}

function assertNftIdentity(value: PublicJsonObject): void {
  assertTokenSymbol("symbol", value.symbol);
  assertPositiveIntegerString("quantity", value.quantity);
}

function isPlainObject(value: unknown): value is PublicJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
