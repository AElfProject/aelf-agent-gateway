import { PortfolioProviderUnavailableError, type PortfolioProvider } from "../adapters/portfolio-adapter.js";
import { fromRawAmount } from "../domain/amount.js";
import { AelfAddressError, resolveAelfAddressForChain } from "../domain/address.js";
import { findSecretMaterial } from "../domain/secret-redaction.js";
import type { WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import { chainIdValues, type ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";

export interface GetAelfPortfolioInput {
  walletId: string;
  chainId: ChainId;
}

export type GetAelfTokenListInput = GetAelfPortfolioInput;

export interface PortfolioTokenPublic {
  symbol: string;
  balanceRaw: string;
  balance: string;
  decimals: number;
  contractAddress?: string;
}

export interface PortfolioNftPublic {
  collection: string;
  tokenId: string;
  amountRaw: string;
}

export interface PortfolioSummary {
  walletId: string;
  chainId: ChainId;
  address: string;
  tokens: PortfolioTokenPublic[];
  nfts: PortfolioNftPublic[];
  updatedAt: string;
}

export interface AelfTokenListSummary {
  walletId: string;
  chainId: ChainId;
  address: string;
  tokens: PortfolioTokenPublic[];
  updatedAt: string;
}

export interface PortfolioServiceOptions {
  now?: () => Date;
}

const maxPortfolioItems = 100;

export class PortfolioService {
  private readonly now: () => Date;

  constructor(
    private readonly walletRepository: WalletProfileRepository,
    private readonly provider: PortfolioProvider,
    options: PortfolioServiceOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
  }

  async getAelfPortfolio(identity: NyxIdentityContext, input: GetAelfPortfolioInput): Promise<PortfolioSummary> {
    const query = await this.getOwnedPortfolioPayload(identity, input, "portfolio");
    return normalizePortfolioSummary({
      walletId: query.walletId,
      chainId: query.chainId,
      address: query.address,
      payload: query.payload,
      now: this.now
    });
  }

  async getAelfTokenList(identity: NyxIdentityContext, input: GetAelfTokenListInput): Promise<AelfTokenListSummary> {
    const query = await this.getOwnedPortfolioPayload(identity, input, "token-list");
    return normalizeTokenListSummary({
      walletId: query.walletId,
      chainId: query.chainId,
      address: query.address,
      payload: query.payload,
      now: this.now
    });
  }

  private async getOwnedPortfolioPayload(
    identity: NyxIdentityContext,
    input: GetAelfPortfolioInput,
    capability: "portfolio" | "token-list"
  ): Promise<{ walletId: string; chainId: ChainId; address: string; payload: unknown }> {
    const ownerNyxUserId = requireOwner(identity);
    const walletId = normalizeWalletId(input.walletId);
    const chainId = normalizeRequiredChainId(input.chainId);
    const wallet = await this.walletRepository.getByOwner(ownerNyxUserId, walletId);

    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    const address = resolveWalletAddress(wallet, chainId);
    let payload: unknown;
    try {
      const providerInput = {
        walletId: wallet.id,
        chainId,
        address
      };
      payload =
        capability === "token-list" && this.provider.getTokenList !== undefined
          ? await this.provider.getTokenList(providerInput)
          : await this.provider.getPortfolio(providerInput);
    } catch (error) {
      throw mapPortfolioProviderError(error);
    }

    assertSafeProviderPayload(payload);
    return {
      walletId: wallet.id,
      chainId,
      address,
      payload
    };
  }
}

function normalizePortfolioSummary(input: {
  walletId: string;
  chainId: ChainId;
  address: string;
  payload: unknown;
  now: () => Date;
}): PortfolioSummary {
  const record = readPayloadRecord(input.payload);
  const tokens = readArray(record, "tokens", "Tokens", "tokenBalances", "TokenBalances").map(normalizeToken);
  const nfts = readArray(record, "nfts", "NFTs", "nftBalances", "NftBalances", "nftItems", "NftItems").map(normalizeNft);

  assertPortfolioItemLimit(tokens, "tokens");
  assertPortfolioItemLimit(nfts, "nfts");

  return {
    walletId: input.walletId,
    chainId: input.chainId,
    address: normalizePortfolioAddress(readString(record, "address", "Address") ?? input.address, input.chainId),
    tokens,
    nfts,
    updatedAt: normalizeUpdatedAt(readString(record, "updatedAt", "UpdatedAt", "timestamp", "Timestamp"), input.now)
  };
}

function normalizeTokenListSummary(input: {
  walletId: string;
  chainId: ChainId;
  address: string;
  payload: unknown;
  now: () => Date;
}): AelfTokenListSummary {
  const record = readPayloadRecord(input.payload);
  const tokens = readArray(record, "tokens", "Tokens", "tokenBalances", "TokenBalances").map(normalizeToken);

  assertPortfolioItemLimit(tokens, "tokens");

  return {
    walletId: input.walletId,
    chainId: input.chainId,
    address: normalizePortfolioAddress(readString(record, "address", "Address") ?? input.address, input.chainId),
    tokens,
    updatedAt: normalizeUpdatedAt(readString(record, "updatedAt", "UpdatedAt", "timestamp", "Timestamp"), input.now)
  };
}

function normalizeToken(value: unknown): PortfolioTokenPublic {
  const record = requireRecord(value, "Portfolio token must be an object");
  const symbol = normalizeSymbol(readString(record, "symbol", "Symbol"));
  const decimals = normalizeDecimals(readNumber(record, "decimals", "Decimals"));
  const balanceRaw = normalizeRawAmount(readString(record, "balanceRaw", "rawAmount", "amountRaw", "BalanceRaw", "RawAmount"));
  const contractAddress = normalizeOptionalPublicString(
    readString(record, "contractAddress", "ContractAddress", "tokenContractAddress", "TokenContractAddress"),
    "Token contractAddress"
  );

  const token: PortfolioTokenPublic = {
    symbol,
    balanceRaw,
    balance: fromRawAmount(balanceRaw, decimals),
    decimals
  };

  if (contractAddress !== undefined) {
    token.contractAddress = contractAddress;
  }

  return token;
}

function normalizeNft(value: unknown): PortfolioNftPublic {
  const record = requireRecord(value, "Portfolio NFT must be an object");
  return {
    collection: normalizePublicString(readString(record, "collection", "Collection", "collectionName", "CollectionName"), "NFT collection"),
    tokenId: normalizePublicString(readString(record, "tokenId", "TokenId", "id", "Id"), "NFT tokenId"),
    amountRaw: normalizeRawAmount(readString(record, "amountRaw", "AmountRaw", "quantity", "Quantity"))
  };
}

function assertSafeProviderPayload(payload: unknown): void {
  const secretFindings = findSecretMaterial(payload);
  const unsafeFindings = findUnsafePortfolioMaterial(payload);

  if (secretFindings.length > 0 || unsafeFindings.length > 0) {
    throw new GatewayHttpError("Portfolio provider response contains unsafe material", {
      code: "PORTFOLIO_PROVIDER_INVALID_RESPONSE",
      statusCode: 502,
      retriable: false
    });
  }
}

function findUnsafePortfolioMaterial(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findUnsafePortfolioMaterial(item, `${path}[${index}]`));
  }

  if (!isRecord(value)) {
    return [];
  }

  const findings: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    const entryPath = path.length > 0 ? `${path}.${key}` : key;
    if (isUnsafePortfolioKey(key)) {
      findings.push(entryPath);
      continue;
    }
    findings.push(...findUnsafePortfolioMaterial(entry, entryPath));
  }

  return findings;
}

function isUnsafePortfolioKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/giu, "").toLowerCase();
  return [
    "rawtx",
    "rawtransaction",
    "rawsignedtx",
    "signedtransaction",
    "transactionbytes",
    "signature",
    "signer"
  ].some((fragment) => normalized.includes(fragment));
}

function mapPortfolioProviderError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }

  return new GatewayHttpError(
    error instanceof PortfolioProviderUnavailableError ? error.message : "Portfolio provider unavailable",
    {
      code:
        error instanceof PortfolioProviderUnavailableError
          ? "PORTFOLIO_PROVIDER_UNAVAILABLE"
          : "PORTFOLIO_PROVIDER_INVALID_RESPONSE",
      statusCode: error instanceof PortfolioProviderUnavailableError ? 503 : 502,
      retriable: error instanceof PortfolioProviderUnavailableError
    }
  );
}

function normalizeWalletId(value: string): string {
  const walletId = value.trim();
  if (walletId.length === 0 || walletId.length > 128) {
    throw new GatewayHttpError("walletId must be between 1 and 128 characters", {
      code: "INVALID_WALLET_ID",
      statusCode: 400,
      retriable: false
    });
  }

  return walletId;
}

function normalizeRequiredChainId(value: string): ChainId {
  if ((chainIdValues as readonly string[]).includes(value)) {
    return value as ChainId;
  }

  throw new GatewayHttpError("Unsupported aelf chainId", {
    code: "INVALID_CHAIN",
    statusCode: 400,
    retriable: false
  });
}

function resolveWalletAddress(wallet: WalletProfile, chainId: ChainId): string {
  const walletAddress = chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
  return normalizePortfolioAddress(walletAddress ?? wallet.baseAddress, chainId);
}

function normalizePortfolioAddress(value: string, chainId: ChainId): string {
  try {
    return resolveAelfAddressForChain(value, chainId).address;
  } catch (error) {
    if (error instanceof AelfAddressError) {
      throw new GatewayHttpError(error.message, {
        code: error.code,
        statusCode: 400,
        retriable: false
      });
    }

    throw error;
  }
}

function normalizeSymbol(value: string | undefined): string {
  const symbol = normalizePublicString(value, "Token symbol").toUpperCase();
  if (!/^[A-Z0-9._-]{1,32}$/u.test(symbol)) {
    throw invalidProviderResponse("Token symbol is invalid");
  }

  return symbol;
}

function normalizeDecimals(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 0 || value > 255) {
    throw invalidProviderResponse("Token decimals must be an integer between 0 and 255");
  }

  return value;
}

function normalizeRawAmount(value: string | undefined): string {
  if (value === undefined || !/^(0|[1-9][0-9]*)$/u.test(value.trim())) {
    throw invalidProviderResponse("Portfolio amount must be a non-negative integer string");
  }

  return BigInt(value.trim()).toString();
}

function normalizePublicString(value: string | undefined, fieldName: string): string {
  const normalized = value?.trim();
  if (normalized === undefined || normalized.length === 0 || normalized.length > 128) {
    throw invalidProviderResponse(`${fieldName} must be between 1 and 128 characters`);
  }

  return normalized;
}

function normalizeOptionalPublicString(value: string | undefined, fieldName: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  return normalizePublicString(value, fieldName);
}

function normalizeUpdatedAt(value: string | undefined, now: () => Date): string {
  if (value === undefined) {
    return now().toISOString();
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    throw invalidProviderResponse("Portfolio updatedAt must be an ISO-compatible date string");
  }

  return new Date(timestamp).toISOString();
}

function assertPortfolioItemLimit(items: readonly unknown[], fieldName: string): void {
  if (items.length > maxPortfolioItems) {
    throw invalidProviderResponse(`Portfolio ${fieldName} must contain at most ${maxPortfolioItems} items`);
  }
}

function readPayloadRecord(payload: unknown): Record<string, unknown> {
  const record = requireRecord(payload, "Portfolio provider response must be an object");
  const nested = record.data ?? record.Data ?? record.result ?? record.Result;
  return isRecord(nested) ? nested : record;
}

function readArray(record: Record<string, unknown>, ...keys: string[]): unknown[] {
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      return value;
    }
  }

  return [];
}

function readString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
}

function readNumber(record: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return undefined;
}

function requireRecord(value: unknown, message: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw invalidProviderResponse(message);
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidProviderResponse(message: string): GatewayHttpError {
  return new GatewayHttpError(message, {
    code: "PORTFOLIO_PROVIDER_INVALID_RESPONSE",
    statusCode: 502,
    retriable: false
  });
}

function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw new GatewayHttpError("NyxID user identity is required", {
      code: "UNAUTHORIZED",
      statusCode: 401,
      retriable: false
    });
  }

  return identity.userId;
}
