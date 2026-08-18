import { createHash } from "node:crypto";
import type { ChainId } from "../schemas/common.js";
import { canonicalizePublicJson } from "../domain/domain-intent.js";
import type { EforestTokenLifecycleConfig } from "../config/domain-providers.js";
import {
  DomainReadProviderError,
  DomainProviderExecutor,
  assertSafeProviderPayload,
  assignDefined,
  copyBoundedMetadata,
  malformed,
  optionalProviderText,
  providerAddress,
  providerBoolean,
  providerDecimal,
  providerInteger,
  providerRecord,
  requiredProviderText,
  type DomainProviderExecutorOptions
} from "./domain-provider-types.js";

export interface EforestReadSdk {
  getCollection(apiBaseUrl: string, input: EforestCollectionReadInput): Promise<unknown>;
  getItem(apiBaseUrl: string, input: EforestItemReadInput): Promise<unknown>;
  getMarketDetail(apiBaseUrl: string, input: { chainId: ChainId; symbol: string }): Promise<unknown>;
  getPriceQuote(
    apiBaseUrl: string,
    input: { chainId: ChainId; symbol: string; quantity: string; paymentSymbol?: string }
  ): Promise<unknown>;
  getActiveListingAllowance?(
    apiBaseUrl: string,
    input: { chainId: ChainId; symbol: string; owner: string }
  ): Promise<unknown>;
  getTotalOfferAmount?(
    apiBaseUrl: string,
    input: { chainId: ChainId; buyer: string; paymentSymbol: string }
  ): Promise<unknown>;
  getTokenSeedQuote?(
    apiBaseUrl: string,
    symbol: string,
    tokenType: "FT" | "NFT"
  ): Promise<unknown>;
}

export interface EforestCollectionReadInput {
  chainId: ChainId;
  symbol: string;
  collectionId?: string;
  owner?: string;
}

export interface EforestItemReadInput {
  chainId: ChainId;
  symbol: string;
  itemId?: string;
  owner?: string;
}

export type EforestTokenSeedStatus = "AVAILABLE" | "AUCTION" | "REGISTERED" | "UNKNOWN";

export interface EforestTokenSeedQuote {
  symbol: string;
  tokenType: "FT";
  status: EforestTokenSeedStatus;
  priceSymbol?: "ELF";
  priceAmount?: string;
  quoteId: string;
  contractSetHash: string;
  quotedAt: string;
  expiresAt: string;
}

export interface EforestNftCollectionSeedQuote {
  assetType: "NFT_COLLECTION";
  providerTokenType: "NFT";
  symbol: "NYXART-0" | "NYXARTA-0";
  available: boolean;
  priceSymbol?: "ELF";
  price?: string;
  priceRaw?: string;
  quotedAt: string;
  expiresAt: string;
  contractSetHash: string;
  quoteDigest: string;
}

export type EforestNftCollectionSeedQuoteDigestInput = Omit<
  EforestNftCollectionSeedQuote,
  "quoteDigest"
>;

export function computeEforestNftSeedQuoteDigest(
  input: EforestNftCollectionSeedQuoteDigestInput
): string {
  return sha256(input);
}

export type EforestTokenQuoteReadinessStatus =
  | "missing"
  | "fresh"
  | "stale"
  | "expired"
  | "unknown";

export interface EforestTokenReadinessAttestation {
  status: "ready" | "degraded" | "disabled";
  quote: { status: EforestTokenQuoteReadinessStatus };
  contracts: { status: "ready" | "incomplete" };
}

export interface EforestCollection {
  chainId: ChainId;
  symbol: string;
  name: string;
  description?: string;
  owner: string;
  issuer: string;
  totalSupply: string;
  itemCount: number;
  imageUrl?: string;
  metadata?: Record<string, string>;
}

export interface EforestItem {
  chainId: ChainId;
  symbol: string;
  collectionSymbol: string;
  name: string;
  description?: string;
  owner: string;
  issuer: string;
  supply: string;
  burnable: boolean;
  imageUrl?: string;
  metadata?: Record<string, string>;
}

export interface EforestMarketDetail {
  chainId: ChainId;
  symbol: string;
  listingId: string;
  seller: string;
  quantity: string;
  paymentSymbol: string;
  priceRaw: string;
  price?: string;
  startTime?: string;
  nftDecimals?: number;
  paymentDecimals?: number;
  expiresAt?: string;
  status?: string;
}

export interface EforestPriceQuote {
  chainId: ChainId;
  symbol: string;
  quantity: string;
  paymentSymbol: string;
  unitPrice: string;
  totalPrice: string;
  listingId: string;
  seller: string;
  startTime?: string;
  nftDecimals?: number;
  paymentDecimals?: number;
  observedAt: string;
  expiresAt: string;
}

export interface EforestActiveListingAllowance {
  chainId: ChainId;
  symbol: string;
  owner: string;
  allowance: string;
  totalAmount: string;
}

export interface EforestTotalOfferAmount {
  chainId: ChainId;
  buyer: string;
  paymentSymbol: string;
  allowance: string;
  totalAmount: string;
}

export interface EforestAdapterOptions extends DomainProviderExecutorOptions {
  apiBaseUrl: string;
  sdk: EforestReadSdk;
  tokenLifecycle?: EforestTokenLifecycleConfig;
  nftSeedQuoteEnabled?: boolean;
  now?: () => Date;
}

export class EforestAdapter {
  private readonly executor: DomainProviderExecutor;
  private tokenQuoteReadiness: {
    status: Exclude<EforestTokenQuoteReadinessStatus, "expired">;
    expiresAtMs?: number;
    contractSetHash?: string;
  } = { status: "missing" };

  constructor(private readonly options: EforestAdapterOptions) {
    this.executor = new DomainProviderExecutor("eforest", options);
  }

  async getCollection(input: EforestCollectionReadInput): Promise<EforestCollection> {
    const record = await this.call("collection", input.chainId, () =>
      this.options.sdk.getCollection(this.options.apiBaseUrl, input)
    );
    const symbol = matchingSymbol(record, input.symbol);
    const owner = providerAddress("eforest", record.owner, "owner", input.chainId);
    assertRequestedIdentity(record, "collectionId", input.collectionId);
    assertRequestedOwner(owner, input.owner);
    const result: EforestCollection = {
      chainId: input.chainId,
      symbol,
      name: requiredProviderText("eforest", record.name, "name", 256),
      owner,
      issuer: providerAddress("eforest", record.issuer, "issuer", input.chainId),
      totalSupply: requiredDecimal(record.totalSupply, "totalSupply"),
      itemCount: requiredInteger(record.itemCount, "itemCount")
    };
    assignDefined(result, "description", optionalProviderText("eforest", record.description, "description", 4_096));
    assignDefined(result, "imageUrl", optionalProviderText("eforest", record.imageUrl, "imageUrl", 2_048));
    assignDefined(result, "metadata", copyBoundedMetadata("eforest", record.metadata));
    return result;
  }

  async getItem(input: EforestItemReadInput): Promise<EforestItem> {
    const record = await this.call("item", input.chainId, () =>
      this.options.sdk.getItem(this.options.apiBaseUrl, input)
    );
    const symbol = matchingSymbol(record, input.symbol);
    const owner = providerAddress("eforest", record.owner, "owner", input.chainId);
    assertRequestedIdentity(record, "itemId", input.itemId);
    assertRequestedOwner(owner, input.owner);
    const result: EforestItem = {
      chainId: input.chainId,
      symbol,
      collectionSymbol: requiredProviderText("eforest", record.collectionSymbol, "collectionSymbol", 64),
      name: requiredProviderText("eforest", record.name, "name", 256),
      owner,
      issuer: providerAddress("eforest", record.issuer, "issuer", input.chainId),
      supply: requiredDecimal(record.supply, "supply"),
      burnable: requiredBoolean(record.burnable, "burnable")
    };
    assignDefined(result, "description", optionalProviderText("eforest", record.description, "description", 4_096));
    assignDefined(result, "imageUrl", optionalProviderText("eforest", record.imageUrl, "imageUrl", 2_048));
    assignDefined(result, "metadata", copyBoundedMetadata("eforest", record.metadata));
    return result;
  }

  async getMarketDetail(input: { chainId: ChainId; symbol: string }): Promise<EforestMarketDetail> {
    const record = await this.call("market-detail", input.chainId, () =>
      this.options.sdk.getMarketDetail(this.options.apiBaseUrl, input)
    );
    const result: EforestMarketDetail = {
      chainId: input.chainId,
      symbol: matchingSymbol(record, input.symbol),
      listingId: requiredProviderText("eforest", record.listingId, "listingId", 128),
      seller: providerAddress("eforest", record.seller, "seller", input.chainId),
      quantity: requiredDecimal(record.quantity, "quantity"),
      paymentSymbol: requiredProviderText("eforest", record.paymentSymbol, "paymentSymbol", 32),
      priceRaw: requiredAtomicAmount(record.priceRaw, "priceRaw")
    };
    assignDefined(result, "price", providerDecimal("eforest", record.price, "price", { optional: true }));
    assignDefined(result, "status", optionalProviderText("eforest", record.status, "status", 64));
    assignDefined(result, "expiresAt", optionalProviderText("eforest", record.expiresAt, "expiresAt", 64));
    assignDefined(result, "startTime", optionalProviderText("eforest", record.startTime, "startTime", 64));
    assignDefined(result, "nftDecimals", optionalDecimals(record.nftDecimals, "nftDecimals"));
    assignDefined(result, "paymentDecimals", optionalDecimals(record.paymentDecimals, "paymentDecimals"));
    return result;
  }

  async getPriceQuote(input: {
    chainId: ChainId;
    symbol: string;
    quantity: string;
    paymentSymbol?: string;
  }): Promise<EforestPriceQuote> {
    const record = await this.call("price-quote", input.chainId, () =>
      this.options.sdk.getPriceQuote(this.options.apiBaseUrl, input)
    );
    const quantity = requiredDecimal(record.quantity, "quantity");
    if (quantity !== input.quantity) {
      throw malformed("eforest", "Quote quantity does not match the request");
    }
    const paymentSymbol = requiredProviderText("eforest", record.paymentSymbol, "paymentSymbol", 32);
    if (input.paymentSymbol !== undefined && paymentSymbol !== input.paymentSymbol) {
      throw malformed("eforest", "Quote paymentSymbol does not match the request");
    }
    const result: EforestPriceQuote = {
      chainId: input.chainId,
      symbol: matchingSymbol(record, input.symbol),
      quantity,
      paymentSymbol,
      unitPrice: requiredDecimal(record.unitPrice, "unitPrice"),
      totalPrice: requiredDecimal(record.totalPrice, "totalPrice"),
      listingId: requiredProviderText("eforest", record.listingId, "listingId", 128),
      seller: providerAddress("eforest", record.seller, "seller", input.chainId),
      observedAt: requiredProviderText("eforest", record.observedAt, "observedAt", 64),
      expiresAt: requiredProviderText("eforest", record.expiresAt, "expiresAt", 64)
    };
    assignDefined(result, "startTime", optionalProviderText("eforest", record.startTime, "startTime", 64));
    assignDefined(result, "nftDecimals", optionalDecimals(record.nftDecimals, "nftDecimals"));
    assignDefined(result, "paymentDecimals", optionalDecimals(record.paymentDecimals, "paymentDecimals"));
    return result;
  }

  async getTokenSeedQuote(input: { symbol: string }): Promise<EforestTokenSeedQuote> {
    if (!/^[A-Z]{1,10}$/u.test(input.symbol)) {
      throw new Error("Token symbol must be an uppercase FT symbol between 1 and 10 letters");
    }
    const token = this.requireTokenQuoteConfig();
    if (this.options.sdk.getTokenSeedQuote === undefined) {
      throw tokenQuoteUnavailable("eForest Token quote reader is unavailable");
    }
    this.tokenQuoteReadiness = { status: "unknown" };

    const record = await this.call("token-seed-quote", "AELF", async () => {
      try {
        return await this.options.sdk.getTokenSeedQuote!(this.options.apiBaseUrl, input.symbol, "FT");
      } catch (error) {
        if (error instanceof DomainReadProviderError) throw error;
        throw new Error("eForest Token quote request failed");
      }
    });
    const quotedAtDate = this.options.now?.() ?? new Date();
    if (!Number.isFinite(quotedAtDate.getTime())) {
      throw malformed("eforest", "Token quote clock is invalid");
    }
    const symbol = matchingSymbol(record, input.symbol);
    if (record.tokenType !== undefined && record.tokenType !== "FT") {
      throw malformed("eforest", "Provider tokenType does not match FT");
    }

    const status = normalizeTokenSeedStatus(record.status);
    const quotedAt = quotedAtDate.toISOString();
    if (providerQuoteIsStale(record.expiresAt, quotedAtDate)) {
      this.tokenQuoteReadiness = { status: "stale" };
    }
    const expiresAt = boundedQuoteExpiry(record.expiresAt, quotedAtDate, token.quoteTtlMs);
    const contractSetHash = sha256(token.contractSet);

    let priceSymbol: "ELF" | undefined;
    let priceAmount: string | undefined;
    if (status === "AVAILABLE") {
      const tokenPrice = providerRecord("eforest", record.tokenPrice, "tokenPrice");
      const providerPriceSymbol = requiredProviderText(
        "eforest",
        tokenPrice.symbol,
        "tokenPrice.symbol",
        16
      );
      if (providerPriceSymbol !== token.paymentSymbol) {
        throw malformed("eforest", "Token quote payment symbol does not match configured ELF");
      }
      priceSymbol = "ELF";
      priceAmount = canonicalPositivePrice(tokenPrice.amount);
    }

    const quoteId = sha256({
      symbol,
      tokenType: "FT",
      status,
      priceSymbol: priceSymbol ?? null,
      priceAmount: priceAmount ?? null,
      contractSetHash,
      quotedAt,
      expiresAt
    });
    const quote: EforestTokenSeedQuote = {
      symbol,
      tokenType: "FT",
      status,
      ...(priceSymbol === undefined ? {} : { priceSymbol }),
      ...(priceAmount === undefined ? {} : { priceAmount }),
      quoteId,
      contractSetHash,
      quotedAt,
      expiresAt
    };
    this.tokenQuoteReadiness = status === "UNKNOWN"
      ? { status: "unknown", contractSetHash }
      : { status: "fresh", expiresAtMs: Date.parse(expiresAt), contractSetHash };
    return Object.freeze(quote);
  }

  async getNftCollectionSeedQuote(input: {
    symbol: string;
  }): Promise<EforestNftCollectionSeedQuote> {
    let providerSymbol: "NYXART" | "NYXARTA";
    if (input.symbol === "NYXART-0") {
      providerSymbol = "NYXART";
    } else if (input.symbol === "NYXARTA-0") {
      providerSymbol = "NYXARTA";
    } else {
      throw new Error("NFT collection symbol must use the NYXART-0, NYXARTA-0 fallback set");
    }
    const token = this.requireNftSeedQuoteConfig();
    if (this.options.sdk.getTokenSeedQuote === undefined) {
      throw tokenQuoteUnavailable("eForest NFT collection SEED quote reader is unavailable");
    }
    const record = await this.call("nft-collection-seed-quote", "AELF", async () => {
      try {
        return await this.options.sdk.getTokenSeedQuote!(
          this.options.apiBaseUrl,
          providerSymbol,
          "NFT"
        );
      } catch (error) {
        if (error instanceof DomainReadProviderError) throw error;
        throw new Error("eForest NFT collection SEED quote request failed");
      }
    });
    const quotedAtDate = this.options.now?.() ?? new Date();
    if (!Number.isFinite(quotedAtDate.getTime())) {
      throw malformed("eforest", "NFT collection SEED quote clock is invalid");
    }
    const symbol = matchingSymbol(record, input.symbol) as EforestNftCollectionSeedQuote["symbol"];
    if (record.tokenType !== "NFT") {
      throw malformed("eforest", "Provider tokenType must explicitly equal NFT");
    }
    const quotedAt = quotedAtDate.toISOString();
    const expiresAt = boundedQuoteExpiry(undefined, quotedAtDate, token.quoteTtlMs);
    const available = record.status === 0;
    const contractSetHash = sha256({
      ...token.contractSet,
      assetType: "NFT_COLLECTION",
      tokenType: "NFT"
    });

    let priceSymbol: "ELF" | undefined;
    let price: string | undefined;
    let priceRaw: string | undefined;
    if (available) {
      const providerPrice = providerRecord("eforest", record.tokenPrice, "tokenPrice");
      if (requiredProviderText("eforest", providerPrice.symbol, "tokenPrice.symbol", 16) !== "ELF") {
        throw malformed("eforest", "NFT collection SEED quote payment symbol must be ELF");
      }
      priceSymbol = "ELF";
      price = canonicalPositivePrice(providerPrice.amount);
      priceRaw = decimalPriceToAtomic(price, 8);
    }
    const normalized = {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol,
      available,
      ...(priceSymbol === undefined ? {} : { priceSymbol }),
      ...(price === undefined ? {} : { price }),
      ...(priceRaw === undefined ? {} : { priceRaw }),
      quotedAt,
      expiresAt,
      contractSetHash
    } as const;
    return Object.freeze({
      ...normalized,
      quoteDigest: computeEforestNftSeedQuoteDigest(normalized)
    });
  }

  getTokenReadinessAttestation(): EforestTokenReadinessAttestation {
    const enabled = this.options.tokenLifecycle?.quoteEnabled === true;
    const contractsStatus = this.tokenContractsStatus();
    const quoteStatus = this.currentTokenQuoteStatus();
    const status = !enabled
      ? "disabled"
      : quoteStatus === "fresh" && contractsStatus === "ready"
        ? "ready"
        : "degraded";
    return Object.freeze({
      status,
      quote: Object.freeze({ status: quoteStatus }),
      contracts: Object.freeze({ status: contractsStatus })
    });
  }

  async getActiveListingAllowance(input: {
    chainId: ChainId;
    symbol: string;
    owner: string;
  }): Promise<EforestActiveListingAllowance> {
    if (this.options.sdk.getActiveListingAllowance === undefined) {
      throw malformed("eforest", "Active listing allowance reader is unavailable");
    }
    const record = await this.call("active-listing-allowance", input.chainId, () =>
      this.options.sdk.getActiveListingAllowance!(this.options.apiBaseUrl, input)
    );
    return {
      ...input,
      allowance: requiredAtomicAmount(record.allowance, "allowance"),
      totalAmount: requiredAtomicAmount(record.totalAmount, "totalAmount")
    };
  }

  async getTotalOfferAmount(input: {
    chainId: ChainId;
    buyer: string;
    paymentSymbol: string;
  }): Promise<EforestTotalOfferAmount> {
    if (this.options.sdk.getTotalOfferAmount === undefined) {
      throw malformed("eforest", "Total offer amount reader is unavailable");
    }
    const record = await this.call("total-offer-amount", input.chainId, () =>
      this.options.sdk.getTotalOfferAmount!(this.options.apiBaseUrl, input)
    );
    return {
      ...input,
      allowance: requiredAtomicAmount(record.allowance, "allowance"),
      totalAmount: requiredAtomicAmount(record.totalAmount, "totalAmount")
    };
  }

  dispose(): void {
    this.executor.dispose();
  }

  private requireTokenQuoteConfig(): EforestTokenLifecycleConfig & {
    contractSet: NonNullable<EforestTokenLifecycleConfig["contractSet"]>;
  } {
    const token = this.options.tokenLifecycle;
    if (token?.quoteEnabled !== true || token.contractSet === undefined) {
      throw tokenQuoteUnavailable("eForest Token quote configuration is unavailable");
    }
    if (
      token.tokenType !== "FT" ||
      token.paymentSymbol !== "ELF" ||
      token.providerPackageVersion !== "0.4.3" ||
      !Number.isSafeInteger(token.quoteTtlMs) ||
      token.quoteTtlMs < 1_000 ||
      token.quoteTtlMs > 300_000 ||
      token.contractSet.schemaVersion !== 1 ||
      token.contractSet.provider !== "eforest" ||
      token.contractSet.providerPackageVersion !== token.providerPackageVersion ||
      token.contractSet.tokenType !== token.tokenType ||
      token.contractSet.paymentSymbol !== token.paymentSymbol ||
      token.contractSet.quoteTtlMs !== token.quoteTtlMs ||
      canonicalEndpoint(this.options.apiBaseUrl) !== token.contractSet.apiBaseUrl
    ) {
      throw tokenQuoteUnavailable("eForest Token quote configuration is inconsistent");
    }
    return token as EforestTokenLifecycleConfig & {
      contractSet: NonNullable<EforestTokenLifecycleConfig["contractSet"]>;
    };
  }

  private requireNftSeedQuoteConfig(): EforestTokenLifecycleConfig & {
    contractSet: NonNullable<EforestTokenLifecycleConfig["contractSet"]>;
  } {
    if (this.options.nftSeedQuoteEnabled !== true) {
      throw tokenQuoteUnavailable("eForest NFT collection SEED quotes are disabled");
    }
    return this.requireTokenQuoteConfig();
  }

  private tokenContractsStatus(): EforestTokenReadinessAttestation["contracts"]["status"] {
    try {
      const token = this.requireTokenQuoteConfig();
      const quoteContractSetHash = this.tokenQuoteReadiness.contractSetHash;
      return quoteContractSetHash === undefined || quoteContractSetHash === sha256(token.contractSet)
        ? "ready"
        : "incomplete";
    } catch {
      return "incomplete";
    }
  }

  private currentTokenQuoteStatus(): EforestTokenQuoteReadinessStatus {
    if (this.tokenQuoteReadiness.status !== "fresh") {
      return this.tokenQuoteReadiness.status;
    }
    const now = (this.options.now?.() ?? new Date()).getTime();
    return Number.isFinite(now) &&
      this.tokenQuoteReadiness.expiresAtMs !== undefined &&
      this.tokenQuoteReadiness.expiresAtMs > now
      ? "fresh"
      : "expired";
  }

  private async call(
    capability: string,
    chainId: ChainId,
    operation: () => Promise<unknown>
  ): Promise<Record<string, unknown>> {
    const raw = await this.executor.execute(capability, chainId, async (signal) => {
      signal.throwIfAborted();
      const value = await operation();
      signal.throwIfAborted();
      assertSafeProviderPayload("eforest", value);
      return value;
    });
    return providerRecord("eforest", raw);
  }
}

function matchingSymbol(record: Record<string, unknown>, expected: string): string {
  const symbol = requiredProviderText("eforest", record.symbol, "symbol", 64);
  if (symbol !== expected) {
    throw malformed("eforest", "Provider symbol does not match the request");
  }
  return symbol;
}

function assertRequestedIdentity(
  record: Record<string, unknown>,
  field: "collectionId" | "itemId",
  expected: string | undefined
): void {
  if (expected === undefined) {
    return;
  }
  const identity = requiredProviderText("eforest", record[field], field, 128);
  if (identity !== expected) {
    throw malformed("eforest", `Provider ${field} does not match the request`);
  }
}

function assertRequestedOwner(owner: string, expected: string | undefined): void {
  if (expected !== undefined && owner !== expected) {
    throw malformed("eforest", "Provider owner does not match the request");
  }
}

function requiredDecimal(value: unknown, field: string): string {
  const result = providerDecimal("eforest", value, field);
  if (result === undefined) {
    throw malformed("eforest", `${field} is required`);
  }
  return result;
}

function requiredInteger(value: unknown, field: string): number {
  const result = providerInteger("eforest", value, field, { minimum: 0, maximum: 100_000 });
  if (result === undefined) {
    throw malformed("eforest", `${field} is required`);
  }
  return result;
}

function optionalDecimals(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return providerInteger("eforest", value, field, { minimum: 0, maximum: 18 });
}

function requiredAtomicAmount(value: unknown, field: string): string {
  const amount = requiredDecimal(value, field);
  if (!/^(?:0|[1-9][0-9]*)$/u.test(amount)) {
    throw malformed("eforest", `${field} must be an atomic integer string`);
  }
  return amount;
}

function requiredBoolean(value: unknown, field: string): boolean {
  const result = providerBoolean("eforest", value, field);
  if (result === undefined) {
    throw malformed("eforest", `${field} is required`);
  }
  return result;
}

function normalizeTokenSeedStatus(value: unknown): EforestTokenSeedStatus {
  if (value === 0) return "AVAILABLE";
  if (value === 1) return "AUCTION";
  if (value === 2) return "REGISTERED";
  return "UNKNOWN";
}

function canonicalPositivePrice(value: unknown): string {
  let decimal: string;
  if (typeof value === "number") {
    if (
      !Number.isFinite(value) ||
      value <= 0 ||
      !Number.isSafeInteger(value * 100_000_000)
    ) {
      throw malformed("eforest", "tokenPrice.amount must be an exact positive decimal");
    }
    decimal = String(value);
  } else if (typeof value === "string") {
    decimal = value;
  } else {
    throw malformed("eforest", "tokenPrice.amount must be an exact positive decimal");
  }
  if (decimal.length > 80 || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(decimal)) {
    throw malformed("eforest", "tokenPrice.amount must be an exact positive decimal");
  }
  const [whole, fraction = ""] = decimal.split(".");
  const canonicalFraction = fraction.replace(/0+$/u, "");
  const canonical = canonicalFraction.length === 0 ? whole! : `${whole!}.${canonicalFraction}`;
  if (!/[1-9]/u.test(canonical)) {
    throw malformed("eforest", "tokenPrice.amount must be greater than zero");
  }
  return canonical;
}

function decimalPriceToAtomic(value: string, decimals: number): string {
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) {
    throw malformed("eforest", "NFT collection SEED price exceeds ELF precision");
  }
  const raw = `${whole!}${fraction.padEnd(decimals, "0")}`.replace(/^0+(?=\d)/u, "");
  if (!/^[1-9][0-9]*$/u.test(raw) || BigInt(raw) > 9_223_372_036_854_775_807n) {
    throw malformed("eforest", "NFT collection SEED price must fit signed int64");
  }
  return raw;
}

function boundedQuoteExpiry(value: unknown, quotedAt: Date, quoteTtlMs: number): string {
  const gatewayExpiry = quotedAt.getTime() + quoteTtlMs;
  if (!Number.isSafeInteger(gatewayExpiry) || gatewayExpiry <= quotedAt.getTime()) {
    throw malformed("eforest", "Token quote expiry is invalid");
  }
  if (value === undefined || value === null || value === "") {
    return new Date(gatewayExpiry).toISOString();
  }
  const providerExpiryText = requiredProviderText("eforest", value, "expiresAt", 64);
  const providerExpiry = Date.parse(providerExpiryText);
  if (!Number.isFinite(providerExpiry) || providerExpiry <= quotedAt.getTime()) {
    throw malformed("eforest", "Provider Token quote is stale");
  }
  return new Date(Math.min(providerExpiry, gatewayExpiry)).toISOString();
}

function providerQuoteIsStale(value: unknown, quotedAt: Date): boolean {
  if (typeof value !== "string") return false;
  const providerExpiry = Date.parse(value);
  return Number.isFinite(providerExpiry) && providerExpiry <= quotedAt.getTime();
}

function sha256(value: unknown): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function canonicalEndpoint(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw tokenQuoteUnavailable("eForest Token quote endpoint is invalid");
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw tokenQuoteUnavailable("eForest Token quote endpoint is invalid");
  }
  parsed.pathname = `${parsed.pathname.replace(/\/+$/u, "")}/`;
  return parsed.href;
}

function tokenQuoteUnavailable(message: string): DomainReadProviderError {
  return new DomainReadProviderError("eforest", "UNAVAILABLE", message);
}
