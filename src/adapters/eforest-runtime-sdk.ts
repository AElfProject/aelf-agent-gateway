import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ChainId } from "../schemas/common.js";
import type { EforestReadSdk } from "./eforest-adapter.js";
import type { DomainChainReadAdapter } from "./domain-chain-read-adapter.js";

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
type TokenQuoteModuleLoader = () => Promise<unknown>;
type TokenSeedQuoteReader = (apiBaseUrl: string, symbol: string, tokenType: "FT") => Promise<unknown>;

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

  async getTokenSeedQuote(apiBaseUrl: string, symbol: string, tokenType: "FT"): Promise<unknown> {
    const reader = await this.loadTokenSeedQuoteReader();
    return await reader(normalizeQuoteApiBaseUrl(apiBaseUrl), symbol, tokenType);
  }

  async getCollection(apiBaseUrl: string, input: { chainId: ChainId; symbol: string }): Promise<unknown> {
    const item = await this.first(apiBaseUrl, "/api/app/nft/nft-collections", {
      chainId: input.chainId,
      symbol: input.symbol,
      skipCount: "0",
      maxResultCount: "1"
    });
    return {
      chainId: input.chainId,
      symbol: input.symbol,
      name: text(item, "name", "tokenName", "collectionName"),
      description: optionalText(item, "description"),
      owner: text(item, "owner", "creatorAddress", "issuer"),
      issuer: text(item, "issuer", "creatorAddress", "owner"),
      totalSupply: integerText(item, "totalSupply", "supply"),
      itemCount: integerNumber(item, "itemCount", "itemsCount", "nftCount"),
      imageUrl: optionalText(item, "imageUrl", "logoImage", "previewImage"),
      metadata: optionalMetadata(item.metadata)
    };
  }

  async getItem(apiBaseUrl: string, input: { chainId: ChainId; symbol: string }): Promise<unknown> {
    const item = await this.first(apiBaseUrl, "/api/app/nft/nft-infos-user-profile", {
      chainId: input.chainId,
      symbol: input.symbol,
      skipCount: "0",
      maxResultCount: "1"
    });
    return {
      chainId: input.chainId,
      symbol: input.symbol,
      collectionSymbol: text(item, "collectionSymbol"),
      name: text(item, "name", "tokenName", "nftName"),
      description: optionalText(item, "description"),
      owner: text(item, "owner", "ownerAddress", "creatorAddress", "issuer"),
      issuer: text(item, "issuer", "creatorAddress", "owner"),
      supply: integerText(item, "supply", "totalSupply", "issued"),
      burnable: booleanValue(item, "burnable", "isBurnable"),
      imageUrl: optionalText(item, "imageUrl", "previewImage"),
      metadata: optionalMetadata(item.metadata)
    };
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
    const unitPrice = integerText(normalized, "price");
    const totalPrice = multiplyIntegerText(unitPrice, input.quantity);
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
      paymentDecimals: integerNumber(normalized, "paymentDecimals"),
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
    return await this.first(apiBaseUrl, "/api/app/market/nft-listings", {
      chainId: input.chainId,
      symbol: input.symbol,
      skipCount: "0",
      maxResultCount: "1"
    });
  }

  private async first(
    apiBaseUrl: string,
    path: string,
    query: Record<string, string>
  ): Promise<Record<string, unknown>> {
    const payload = await this.get(apiBaseUrl, path, query);
    const record = unwrap(payload);
    const items = record.items ?? record.Items;
    if (!Array.isArray(items) || items.length !== 1 || !isRecord(items[0])) {
      throw new Error("eForest response must contain exactly one matching item");
    }
    return items[0];
  }

  private async get(apiBaseUrl: string, path: string, query: Record<string, string>): Promise<unknown> {
    const url = new URL(path.replace(/^\//u, ""), ensureTrailingSlash(apiBaseUrl));
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const response = await this.fetchFn(url, { method: "GET", headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`eForest HTTP ${response.status}`);
    return await response.json();
  }
}

function normalizeListing(
  input: { chainId: ChainId; symbol: string },
  listing: Record<string, unknown>
): Record<string, unknown> {
  const token = isRecord(listing.purchaseToken) ? listing.purchaseToken : {};
  return {
    chainId: input.chainId,
    symbol: input.symbol,
    listingId: text(listing, "listingId", "id", "whitelistId"),
    seller: text(listing, "seller", "owner", "ownerAddress"),
    quantity: integerText(listing, "quantity"),
    paymentSymbol: optionalText(listing, "paymentSymbol") ?? text(token, "symbol"),
    price: integerText(listing, "price", "prices", "amount"),
    startTime: text(listing, "startTime", "publicTime"),
    nftDecimals: optionalIntegerNumber(listing, "nftDecimals") ?? 0,
    paymentDecimals: optionalIntegerNumber(listing, "paymentDecimals") ?? optionalIntegerNumber(token, "decimals") ?? 8,
    expiresAt: optionalText(listing, "expiresAt", "expireTime"),
    status: optionalText(listing, "status") ?? "ACTIVE"
  };
}

function unwrap(value: unknown): Record<string, unknown> {
  let record = requireRecord(value);
  for (let depth = 0; depth < 3; depth += 1) {
    const nested = record.data ?? record.Data ?? record.result ?? record.Result;
    if (!isRecord(nested)) break;
    record = nested;
  }
  return record;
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
function ensureTrailingSlash(value: string): string { return value.endsWith("/") ? value : `${value}/`; }

function normalizeQuoteApiBaseUrl(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("eForest quote endpoint must use HTTP(S)");
  }
  if (parsed.username.length > 0 || parsed.password.length > 0 || parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new Error("eForest quote endpoint is not a safe provider URL");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  return parsed.href.replace(/\/+$/u, "");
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
