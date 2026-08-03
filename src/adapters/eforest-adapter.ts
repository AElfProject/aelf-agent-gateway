import type { ChainId } from "../schemas/common.js";
import {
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
  getCollection(apiBaseUrl: string, input: { chainId: ChainId; symbol: string }): Promise<unknown>;
  getItem(apiBaseUrl: string, input: { chainId: ChainId; symbol: string }): Promise<unknown>;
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
  price: string;
  startTime?: string;
  nftDecimals?: number;
  paymentDecimals?: number;
  expiresAt?: string;
  status: string;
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
}

export class EforestAdapter {
  private readonly executor: DomainProviderExecutor;

  constructor(private readonly options: EforestAdapterOptions) {
    this.executor = new DomainProviderExecutor("eforest", options);
  }

  async getCollection(input: { chainId: ChainId; symbol: string }): Promise<EforestCollection> {
    const record = await this.call("collection", input.chainId, () =>
      this.options.sdk.getCollection(this.options.apiBaseUrl, input)
    );
    const symbol = matchingSymbol(record, input.symbol);
    const result: EforestCollection = {
      chainId: input.chainId,
      symbol,
      name: requiredProviderText("eforest", record.name, "name", 256),
      owner: providerAddress("eforest", record.owner, "owner", input.chainId),
      issuer: providerAddress("eforest", record.issuer, "issuer", input.chainId),
      totalSupply: requiredDecimal(record.totalSupply, "totalSupply"),
      itemCount: requiredInteger(record.itemCount, "itemCount")
    };
    assignDefined(result, "description", optionalProviderText("eforest", record.description, "description", 4_096));
    assignDefined(result, "imageUrl", optionalProviderText("eforest", record.imageUrl, "imageUrl", 2_048));
    assignDefined(result, "metadata", copyBoundedMetadata("eforest", record.metadata));
    return result;
  }

  async getItem(input: { chainId: ChainId; symbol: string }): Promise<EforestItem> {
    const record = await this.call("item", input.chainId, () =>
      this.options.sdk.getItem(this.options.apiBaseUrl, input)
    );
    const symbol = matchingSymbol(record, input.symbol);
    const result: EforestItem = {
      chainId: input.chainId,
      symbol,
      collectionSymbol: requiredProviderText("eforest", record.collectionSymbol, "collectionSymbol", 64),
      name: requiredProviderText("eforest", record.name, "name", 256),
      owner: providerAddress("eforest", record.owner, "owner", input.chainId),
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
      price: requiredDecimal(record.price, "price"),
      status: requiredProviderText("eforest", record.status, "status", 64)
    };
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
