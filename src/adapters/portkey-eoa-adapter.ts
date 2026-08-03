import { AelfAddressError, formatAelfAddress, resolveAelfAddressForChain } from "../domain/address.js";
import { containsSecretMaterial } from "../domain/secret-redaction.js";
import type { ChainId } from "../schemas/common.js";

export interface PortkeyEoaCreateWalletInput {
  ownerNyxUserId: string;
  provisioningId?: string;
  label?: string;
}

export interface PortkeyEoaBalanceInput {
  chainId: ChainId;
  address: string;
  symbol: string;
}

export interface PortkeyEoaProvider {
  createWallet(input: PortkeyEoaCreateWalletInput): Promise<unknown>;
  getBalance?(input: PortkeyEoaBalanceInput): Promise<unknown>;
}

export interface PortkeyEoaWalletPublicMetadata {
  providerWalletId?: string;
  baseAddress: string;
  aelfAddress: string;
  tdvvAddress: string;
  storageRef: string;
}

export interface PortkeyEoaBalanceResult {
  chainId: ChainId;
  address: string;
  symbol: string;
  rawAmount: string;
  decimals: number;
}

export type PortkeyEoaAdapterErrorCode =
  | "PORTKEY_EOA_INVALID_RESPONSE"
  | "PORTKEY_EOA_PROVIDER_UNAVAILABLE"
  | "PORTKEY_EOA_SECRET_RESPONSE";

export class PortkeyEoaAdapterError extends Error {
  readonly code: PortkeyEoaAdapterErrorCode;
  readonly retriable: boolean;

  constructor(code: PortkeyEoaAdapterErrorCode, message: string, retriable: boolean) {
    super(message);
    this.name = "PortkeyEoaAdapterError";
    this.code = code;
    this.retriable = retriable;
  }
}

export class PortkeyEoaAdapter {
  constructor(private readonly provider?: PortkeyEoaProvider) {}

  async createWallet(input: PortkeyEoaCreateWalletInput): Promise<PortkeyEoaWalletPublicMetadata> {
    if (this.provider === undefined) {
      throw providerUnavailable("Portkey EOA provider is not configured");
    }

    let response: unknown;
    try {
      response = await this.provider.createWallet(input);
    } catch (error) {
      if (error instanceof PortkeyEoaAdapterError) {
        throw error;
      }
      throw providerUnavailable("Portkey EOA provider failed to create wallet");
    }

    return sanitizeWalletResponse(response);
  }

  async getBalance(input: PortkeyEoaBalanceInput): Promise<PortkeyEoaBalanceResult> {
    if (this.provider?.getBalance === undefined) {
      throw providerUnavailable("Portkey EOA balance provider is not configured");
    }

    let response: unknown;
    try {
      response = await this.provider.getBalance(input);
    } catch (error) {
      if (error instanceof PortkeyEoaAdapterError) {
        throw error;
      }
      throw providerUnavailable("Portkey EOA balance provider failed");
    }

    return sanitizeBalanceResponse(response, input);
  }
}

function sanitizeWalletResponse(response: unknown): PortkeyEoaWalletPublicMetadata {
  try {
    return sanitizeWalletResponseUnsafe(response);
  } catch (error) {
    if (error instanceof PortkeyEoaAdapterError) {
      throw error;
    }
    if (error instanceof AelfAddressError) {
      throw invalidResponse(error.message);
    }
    throw error;
  }
}

function sanitizeWalletResponseUnsafe(response: unknown): PortkeyEoaWalletPublicMetadata {
  assertProviderResponseHasNoSecretMaterial(response);
  const record = assertRecord(response, "Wallet provider response must be an object");
  const baseAddress = readRequiredString(record, "baseAddress");
  const aelfAddress = readOptionalAddress(record, "aelfAddress", "AELF") ?? readAddressFromMap(record, "AELF");
  const tdvvAddress = readOptionalAddress(record, "tdvvAddress", "tDVV") ?? readAddressFromMap(record, "tDVV");
  const storageRef = readRequiredString(record, "storageRef", "storage_ref");
  assertPublicStorageRef(storageRef);
  formatAelfAddress(baseAddress, "AELF");

  const normalizedAelfAddress = aelfAddress ?? formatAelfAddress(baseAddress, "AELF");
  const normalizedTdvvAddress = tdvvAddress ?? formatAelfAddress(baseAddress, "tDVV");
  const aelfParsed = resolveAelfAddressForChain(normalizedAelfAddress, "AELF");
  const tdvvParsed = resolveAelfAddressForChain(normalizedTdvvAddress, "tDVV");
  if (aelfParsed.baseAddress !== baseAddress || tdvvParsed.baseAddress !== baseAddress) {
    throw invalidResponse("Provider chain addresses must match baseAddress");
  }

  const metadata: PortkeyEoaWalletPublicMetadata = {
    baseAddress,
    aelfAddress: normalizedAelfAddress,
    tdvvAddress: normalizedTdvvAddress,
    storageRef
  };

  const providerWalletId = readOptionalString(record, "providerWalletId", "id", "walletId");
  if (providerWalletId !== undefined) {
    metadata.providerWalletId = providerWalletId;
  }

  return metadata;
}

function sanitizeBalanceResponse(response: unknown, input: PortkeyEoaBalanceInput): PortkeyEoaBalanceResult {
  assertProviderResponseHasNoSecretMaterial(response);
  const record = assertRecord(response, "Balance provider response must be an object");
  const rawAmount = readRequiredString(record, "rawAmount", "raw_amount");
  const decimals = readRequiredInteger(record, "decimals");
  if (!/^(0|[1-9][0-9]*)$/u.test(rawAmount)) {
    throw invalidResponse("Balance provider rawAmount must be an integer string");
  }
  if (decimals < 0 || decimals > 255) {
    throw invalidResponse("Balance provider decimals must be between 0 and 255");
  }

  return {
    chainId: input.chainId,
    address: input.address,
    symbol: input.symbol,
    rawAmount,
    decimals
  };
}

function assertProviderResponseHasNoSecretMaterial(response: unknown): void {
  if (containsSecretMaterial(response)) {
    throw secretResponse();
  }
}

function readAddressFromMap(record: Record<string, unknown>, chainId: ChainId): string | undefined {
  const addresses = record.addresses;
  if (addresses === null || typeof addresses !== "object" || Array.isArray(addresses)) {
    return undefined;
  }

  const value = (addresses as Record<string, unknown>)[chainId];
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }

  return resolveAelfAddressForChain(value, chainId).address;
}

function readOptionalAddress(record: Record<string, unknown>, key: string, chainId: ChainId): string | undefined {
  const value = record[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    return undefined;
  }

  return resolveAelfAddressForChain(value, chainId).address;
}

function assertRecord(value: unknown, message: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidResponse(message);
  }

  return value as Record<string, unknown>;
}

function readRequiredString(record: Record<string, unknown>, ...keys: string[]): string {
  const value = readOptionalString(record, ...keys);
  if (value === undefined) {
    throw invalidResponse(`Provider response is missing ${keys[0]}`);
  }

  return value;
}

function readOptionalString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

function readRequiredInteger(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw invalidResponse(`Provider response ${key} must be an integer`);
  }

  return value;
}

function assertPublicStorageRef(storageRef: string): void {
  const forbiddenPatterns = [
    /private[_-]?key/i,
    /mnemonic/i,
    /wallet[_-]?password/i,
    /raw[_-]?keystore/i,
    /authorization/i,
    /delegation[_-]?token/i,
    /provider[_-]?secret/i,
    /"crypto"\s*:/i,
    /\b(?:0x)?[a-f0-9]{64}\b/i
  ];

  if (forbiddenPatterns.some((pattern) => pattern.test(storageRef))) {
    throw invalidResponse("Provider storageRef must reference public metadata only");
  }
}

function providerUnavailable(message: string): PortkeyEoaAdapterError {
  return new PortkeyEoaAdapterError("PORTKEY_EOA_PROVIDER_UNAVAILABLE", message, true);
}

function invalidResponse(message: string): PortkeyEoaAdapterError {
  return new PortkeyEoaAdapterError("PORTKEY_EOA_INVALID_RESPONSE", message, false);
}

function secretResponse(): PortkeyEoaAdapterError {
  return new PortkeyEoaAdapterError("PORTKEY_EOA_SECRET_RESPONSE", "Provider response contains secret material", false);
}
