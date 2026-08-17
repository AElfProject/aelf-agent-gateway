import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fromRawAmount } from "../domain/amount.js";
import type { ChainId } from "../schemas/common.js";
import type {
  EforestCollectionReadInput,
  EforestItemReadInput,
  EforestReadSdk
} from "./eforest-adapter.js";
import type { DomainChainReadAdapter } from "./domain-chain-read-adapter.js";
import { assertSafeProviderPayload, assignDefined } from "./domain-provider-types.js";

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
type TokenQuoteModuleLoader = () => Promise<unknown>;
type TokenSeedQuoteReader = (
  apiBaseUrl: string,
  symbol: string,
  tokenType: "FT" | "NFT"
) => Promise<unknown>;

const eforestLookupPageLimit = 20;

export interface EforestRuntimeSdkOptions {
  fetchFn?: FetchLike;
  chainReader: DomainChainReadAdapter;
  now?: () => Date;
  quoteTtlMs?: number;
  tokenQuoteModuleLoader?: TokenQuoteModuleLoader;
}

/** Curated eForest HTTP/view surface. It deliberately exposes no generic skill dispatcher. */
export class EforestRuntimeSdk implements EforestReadSdk {
  private readonly fetchFn: FetchLike;
  private readonly now: () => Date;
  private readonly quoteTtlMs: number;
  private readonly tokenQuoteModuleLoader: TokenQuoteModuleLoader;
  private tokenQuoteModulePromise?: Promise<TokenSeedQuoteReader>;

  constructor(private readonly options: EforestRuntimeSdkOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.quoteTtlMs = options.quoteTtlMs ?? 60_000;
    this.tokenQuoteModuleLoader = options.tokenQuoteModuleLoader ?? loadEforestQuoteModule;
  }

  async getTokenSeedQuote(
    apiBaseUrl: string,
    symbol: string,
    tokenType: "FT" | "NFT"
  ): Promise<unknown> {
    const reader = await this.loadTokenSeedQuoteReader();
    return await reader(normalizeApiBaseUrl(apiBaseUrl).href.replace(/\/+$/u, ""), symbol, tokenType);
  }

  async getCollection(apiBaseUrl: string, input: EforestCollectionReadInput): Promise<unknown> {
    const collectionId = optionalScope(input.collectionId, "collectionId");
    const owner = optionalScope(input.owner, "owner");
    if (collectionId === undefined && owner === undefined) {
      throw new Error("eForest collection fixture requires collectionId or owner");
    }
    const item = collectionId === undefined
      ? await this.exactlyOne(apiBaseUrl, "/app/nft/nft-collections", {
          chainId: input.chainId,
          symbol: input.symbol,
          addressList: owner!,
          skipCount: "0",
          maxResultCount: String(eforestLookupPageLimit)
        }, (candidate) => collectionMatches(candidate, input, owner))
      : await this.detail(apiBaseUrl, `/app/nft/nft-collection/${encodeURIComponent(collectionId)}`);
    const actualCollectionId = matchingIdentity(item, ["id", "collectionId", "nftCollectionId"], collectionId, "collectionId");
    const symbol = matchingText(item, ["symbol", "tokenSymbol"], input.symbol, "symbol");
    const actualOwner = matchingText(item, ["owner", "creatorAddress", "issuer"], owner, "owner");
    assertOptionalChain(item, input.chainId);
    const result: Record<string, unknown> = {
      chainId: input.chainId,
      collectionId: actualCollectionId,
      symbol,
      name: text(item, "name", "tokenName", "collectionName"),
      owner: actualOwner,
      issuer: text(item, "issuer", "creatorAddress", "owner"),
      totalSupply: integerText(item, "totalSupply", "supply"),
      itemCount: integerNumber(item, "itemCount", "itemsCount", "nftCount")
    };
    assignDefined(result, "description", optionalText(item, "description"));
    assignDefined(result, "imageUrl", optionalText(item, "imageUrl", "logoImage", "previewImage"));
    assignDefined(result, "metadata", optionalMetadata(item.metadata));
    return result;
  }

  async getItem(apiBaseUrl: string, input: EforestItemReadInput): Promise<unknown> {
    const itemId = optionalScope(input.itemId, "itemId");
    const owner = optionalScope(input.owner, "owner");
    if (itemId === undefined || owner === undefined) {
      throw new Error("eForest item fixture requires itemId and owner/address");
    }
    const item = await this.detail(apiBaseUrl, "/app/nft/nft-info", {
      id: itemId,
      address: owner
    });
    const actualItemId = matchingIdentity(item, ["id", "itemId", "nftInfoId"], itemId, "itemId");
    const symbol = matchingText(item, ["symbol", "tokenSymbol"], input.symbol, "symbol");
    const actualOwner = matchingText(item, ["owner", "ownerAddress", "creatorAddress", "issuer"], owner, "owner");
    assertOptionalChain(item, input.chainId);
    const result: Record<string, unknown> = {
      chainId: input.chainId,
      itemId: actualItemId,
      symbol,
      collectionSymbol: text(item, "collectionSymbol"),
      name: text(item, "name", "tokenName", "nftName"),
      owner: actualOwner,
      issuer: text(item, "issuer", "creatorAddress", "owner"),
      supply: integerText(item, "supply", "totalSupply", "issued"),
      burnable: booleanValue(item, "burnable", "isBurnable")
    };
    assignDefined(result, "description", optionalText(item, "description"));
    assignDefined(result, "imageUrl", optionalText(item, "imageUrl", "previewImage"));
    assignDefined(result, "metadata", optionalMetadata(item.metadata));
    return result;
  }

  async getMarketDetail(apiBaseUrl: string, input: { chainId: ChainId; symbol: string }): Promise<unknown> {
    const listing = await this.getListing(apiBaseUrl, input);
    return normalizeListing(input, listing);
  }

  async getPriceQuote(
    apiBaseUrl: string,
    input: { chainId: ChainId; symbol: string; quantity: string; paymentSymbol?: string }
  ): Promise<unknown> {
    const listing = await this.getListing(apiBaseUrl, input);
    const normalized = normalizeListing(input, listing);
    const paymentSymbol = input.paymentSymbol ?? text(normalized, "paymentSymbol");
    const paymentDecimals = integerNumber(normalized, "paymentDecimals");
    const priceRaw = integerText(normalized, "priceRaw");
    const unitPrice = fromRawAmount(priceRaw, paymentDecimals);
    const totalPrice = fromRawAmount(multiplyIntegerText(priceRaw, input.quantity), paymentDecimals);
    const observedAt = this.now();
    const listingExpiry = optionalText(normalized, "expiresAt");
    const boundedExpiry = new Date(observedAt.getTime() + this.quoteTtlMs);
    const expiresAt = listingExpiry === undefined || Date.parse(listingExpiry) > boundedExpiry.getTime()
      ? boundedExpiry.toISOString()
      : new Date(listingExpiry).toISOString();
    return {
      chainId: input.chainId,
      symbol: input.symbol,
      quantity: input.quantity,
      paymentSymbol,
      unitPrice,
      totalPrice,
      listingId: text(normalized, "listingId"),
      seller: text(normalized, "seller"),
      startTime: text(normalized, "startTime"),
      nftDecimals: integerNumber(normalized, "nftDecimals"),
      paymentDecimals,
      observedAt: observedAt.toISOString(),
      expiresAt
    };
  }

  async getActiveListingAllowance(
    _apiBaseUrl: string,
    input: { chainId: ChainId; symbol: string; owner: string }
  ): Promise<unknown> {
    return { ...input, ...await this.options.chainReader.getActiveListingAllowance(input) };
  }

  async getTotalOfferAmount(
    _apiBaseUrl: string,
    input: { chainId: ChainId; buyer: string; paymentSymbol: string }
  ): Promise<unknown> {
    return { ...input, ...await this.options.chainReader.getTotalOfferAmount(input) };
  }

  private async loadTokenSeedQuoteReader(): Promise<TokenSeedQuoteReader> {
    this.tokenQuoteModulePromise ??= this.tokenQuoteModuleLoader().then((loaded) => {
      if (!isRecord(loaded) || typeof loaded.getEforestTokenSeedQuote !== "function") {
        throw new Error("eForest quote runtime is missing getEforestTokenSeedQuote");
      }
      return loaded.getEforestTokenSeedQuote as TokenSeedQuoteReader;
    });
    return await this.tokenQuoteModulePromise;
  }

  private async getListing(
    apiBaseUrl: string,
    input: { chainId: ChainId; symbol: string }
  ): Promise<Record<string, unknown>> {
    return await this.exactlyOne(apiBaseUrl, "/app/market/nft-listings", {
      chainId: input.chainId,
      symbol: input.symbol,
      skipCount: "0",
      maxResultCount: String(eforestLookupPageLimit)
    }, (candidate) => listingMatches(candidate, input));
  }

  private async exactlyOne(
    apiBaseUrl: string,
    path: string,
    query: Record<string, string>,
    matches: (candidate: Record<string, unknown>) => boolean
  ): Promise<Record<string, unknown>> {
    const payload = await this.get(apiBaseUrl, path, query);
    const record = unwrapReviewed(payload);
    const items = record.items ?? record.Items;
    const totalCount = responseTotalCount(record);
    if (
      !Array.isArray(items) ||
      items.length !== 1 ||
      (totalCount !== undefined && totalCount !== 1) ||
      !isRecord(items[0]) ||
      !matches(items[0])
    ) {
      throw new Error("eForest response must contain exactly one matching item");
    }
    return items[0];
  }

  private async detail(
    apiBaseUrl: string,
    path: string,
    query: Record<string, string> = {}
  ): Promise<Record<string, unknown>> {
    return unwrapReviewed(await this.get(apiBaseUrl, path, query));
  }

  private async get(apiBaseUrl: string, path: string, query: Record<string, string>): Promise<unknown> {
    const url = joinProviderUrl(apiBaseUrl, path);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await this.fetchFn(url, { method: "GET", headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`eForest HTTP ${response.status}`);
    const payload: unknown = await response.json();
    assertSafeProviderPayload("eforest", payload);
    return payload;
  }
}

function normalizeListing(
  input: { chainId: ChainId; symbol: string },
  listing: Record<string, unknown>
): Record<string, unknown> {
  const token = isRecord(listing.purchaseToken) ? listing.purchaseToken : {};
  const symbol = listingSymbol(listing);
  if (symbol !== input.symbol) throw new Error("eForest listing symbol does not match the request");
  assertOptionalChain(listing, input.chainId);
  const priceRaw = integerText(listing, "price", "prices", "amount");
  const nftDecimals = optionalIntegerNumber(listing, "nftDecimals");
  const paymentDecimals = optionalIntegerNumber(listing, "paymentDecimals") ??
    optionalIntegerNumber(token, "decimals");
  const result: Record<string, unknown> = {
    chainId: input.chainId,
    symbol,
    listingId: text(listing, "listingId", "id", "whitelistId"),
    seller: text(listing, "seller", "owner", "ownerAddress"),
    quantity: integerText(listing, "quantity"),
    paymentSymbol: optionalText(listing, "paymentSymbol") ?? text(token, "symbol"),
    priceRaw
  };
  assignDefined(result, "price", paymentDecimals === undefined ? undefined : fromRawAmount(priceRaw, paymentDecimals));
  assignDefined(result, "startTime", optionalText(listing, "startTime", "publicTime"));
  assignDefined(result, "nftDecimals", nftDecimals);
  assignDefined(result, "paymentDecimals", paymentDecimals);
  assignDefined(result, "status", optionalText(listing, "status"));
  assignDefined(result, "expiresAt", optionalText(listing, "expiresAt", "expireTime"));
  return result;
}

function unwrapReviewed(value: unknown): Record<string, unknown> {
  const record = requireRecord(value);
  const wrapperKeys = ["data", "Data", "result", "Result"].filter((key) => key in record);
  if (wrapperKeys.length === 0) return record;
  if (wrapperKeys.length !== 1) throw new Error("eForest response wrapper is ambiguous");
  const nested = requireRecord(record[wrapperKeys[0]!]);
  if (["data", "Data", "result", "Result"].some((key) => key in nested)) {
    throw new Error("eForest response wrapper is too deep");
  }
  return nested;
}
function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("eForest response must be an object");
  return value;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(record: Record<string, unknown>, ...keys: string[]): string {
  const value = optionalText(record, ...keys);
  if (value === undefined) throw new Error(`${keys[0]} is missing`);
  return value;
}
function optionalText(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}
function integerText(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    const normalized = typeof value === "number" || typeof value === "bigint" ? String(value) : value;
    if (typeof normalized === "string" && /^(?:0|[1-9][0-9]*)$/u.test(normalized)) return normalized;
  }
  throw new Error(`${keys[0]} is not an integer amount`);
}
function optionalIntegerNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  const parsed = typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  return Number.isSafeInteger(parsed) && (parsed as number) >= 0 ? parsed as number : undefined;
}

function responseTotalCount(record: Record<string, unknown>): number | undefined {
  const value = record.totalCount ?? record.TotalCount;
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(parsed) || (parsed as number) < 0) {
    throw new Error("eForest totalCount is not a non-negative integer");
  }
  return parsed as number;
}
function integerNumber(record: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = optionalIntegerNumber(record, key);
    if (value !== undefined) return value;
  }
  throw new Error(`${keys[0]} is not an integer`);
}
function booleanValue(record: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) if (typeof record[key] === "boolean") return record[key] as boolean;
  throw new Error(`${keys[0]} is not boolean`);
}
function optionalMetadata(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.some(([, entry]) => typeof entry !== "string")) throw new Error("eForest metadata is invalid");
  return Object.fromEntries(entries) as Record<string, string>;
}
function multiplyIntegerText(left: string, right: string): string {
  if (!/^\d+$/u.test(left) || !/^\d+$/u.test(right)) throw new Error("eForest quote amounts must be atomic integers");
  return (BigInt(left) * BigInt(right)).toString();
}
function normalizeApiBaseUrl(value: string): URL {
  assertNoRawTraversal(value);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("eForest endpoint is not a safe provider URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("eForest endpoint must use HTTP(S)");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0 || parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new Error("eForest endpoint is not a safe provider URL");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  return parsed;
}

function joinProviderUrl(apiBaseUrl: string, providerPath: string): URL {
  if (!/^\/app\//u.test(providerPath) || /[?#]/u.test(providerPath)) {
    throw new Error("eForest provider path is not safe");
  }
  assertNoPathTraversal(providerPath);
  const parsed = normalizeApiBaseUrl(apiBaseUrl);
  parsed.pathname = `${parsed.pathname}${providerPath}`.replace(/\/{2,}/gu, "/");
  return parsed;
}

function assertNoRawTraversal(value: string): void {
  const scheme = value.indexOf("://");
  const pathStart = scheme < 0 ? 0 : value.indexOf("/", scheme + 3);
  if (pathStart < 0) return;
  const rawPath = value.slice(pathStart).split(/[?#]/u, 1)[0]!;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    throw new Error("eForest endpoint is not a safe provider URL");
  }
  assertNoPathTraversal(decoded);
}

function assertNoPathTraversal(path: string): void {
  if (path.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new Error("eForest endpoint path traversal is not allowed");
  }
}

function optionalScope(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 160 || !/^[A-Za-z0-9_.:-]+$/u.test(normalized)) {
    throw new Error(`eForest ${field} fixture scope is invalid`);
  }
  return normalized;
}

function collectionMatches(
  candidate: Record<string, unknown>,
  input: EforestCollectionReadInput,
  owner: string | undefined
): boolean {
  return optionalText(candidate, "symbol", "tokenSymbol") === input.symbol &&
    optionalText(candidate, "owner", "creatorAddress", "issuer") === owner;
}

function listingMatches(candidate: Record<string, unknown>, input: { chainId: ChainId; symbol: string }): boolean {
  return listingSymbol(candidate) === input.symbol && optionalChainMatches(candidate, input.chainId);
}

function listingSymbol(record: Record<string, unknown>): string {
  const direct = optionalText(record, "symbol", "nftSymbol");
  if (direct !== undefined) return direct;
  const nftInfo = isRecord(record.nftInfo) ? record.nftInfo : undefined;
  if (nftInfo !== undefined) return text(nftInfo, "symbol", "nftSymbol");
  throw new Error("eForest listing symbol is missing");
}

function matchingIdentity(
  record: Record<string, unknown>,
  keys: string[],
  expected: string | undefined,
  field: string
): string {
  const actual = text(record, ...keys);
  if (expected !== undefined && actual !== expected) {
    throw new Error(`eForest ${field} does not match the request`);
  }
  return actual;
}

function matchingText(
  record: Record<string, unknown>,
  keys: string[],
  expected: string | undefined,
  field: string
): string {
  const actual = text(record, ...keys);
  if (expected !== undefined && actual !== expected) {
    throw new Error(`eForest ${field} does not match the request`);
  }
  return actual;
}

function optionalChainMatches(record: Record<string, unknown>, expected: ChainId): boolean {
  const actual = optionalText(record, "chainId", "chain");
  return actual === undefined || actual === expected;
}

function assertOptionalChain(record: Record<string, unknown>, expected: ChainId): void {
  if (!optionalChainMatches(record, expected)) {
    throw new Error("eForest chain does not match the request");
  }
}

async function loadEforestQuoteModule(): Promise<unknown> {
  return await import(resolveEforestBundle().href);
}

function resolveEforestBundle(): URL {
  const compiled = new URL("../../provider-skills/eforest-agent-skills.mjs", import.meta.url);
  if (existsSync(fileURLToPath(compiled))) {
    return compiled;
  }
  return new URL("../../dist/provider-skills/eforest-agent-skills.mjs", import.meta.url);
}
