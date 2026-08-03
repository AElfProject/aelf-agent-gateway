import { chainIdValues, type ChainId } from "../schemas/common.js";

export type AelfAddressErrorCode =
  | "AELF_ADDRESS_CHAIN_MISMATCH"
  | "AELF_ADDRESS_MALFORMED"
  | "AELF_ADDRESS_UNSUPPORTED_CHAIN_SUFFIX";

export interface ParsedAelfAddress {
  baseAddress: string;
  address: string;
  chainId?: ChainId;
}

export class AelfAddressError extends Error {
  readonly code: AelfAddressErrorCode;

  constructor(code: AelfAddressErrorCode, message: string) {
    super(message);
    this.name = "AelfAddressError";
    this.code = code;
  }
}

const baseAddressPattern = /^[A-Za-z0-9]{8,128}$/u;

export function parseAelfAddress(address: string): ParsedAelfAddress {
  const normalized = address.trim();

  if (normalized.startsWith("ELF_")) {
    return parseSuffixedAddress(normalized);
  }

  assertBaseAddress(normalized);
  return {
    baseAddress: normalized,
    address: normalized
  };
}

export function formatAelfAddress(baseAddress: string, chainId: ChainId): string {
  const parsed = parseAelfAddress(baseAddress);
  if (parsed.chainId !== undefined) {
    return resolveAelfAddressForChain(baseAddress, chainId).address;
  }

  return `ELF_${parsed.baseAddress}_${chainId}`;
}

export function resolveAelfAddressForChain(address: string, chainId: ChainId): Required<ParsedAelfAddress> {
  const parsed = parseAelfAddress(address);

  if (parsed.chainId !== undefined && parsed.chainId !== chainId) {
    throw new AelfAddressError(
      "AELF_ADDRESS_CHAIN_MISMATCH",
      `Address suffix ${parsed.chainId} does not match requested chain ${chainId}`
    );
  }

  return {
    baseAddress: parsed.baseAddress,
    chainId,
    address: formatAelfAddress(parsed.baseAddress, chainId)
  };
}

function parseSuffixedAddress(address: string): ParsedAelfAddress {
  const match = /^ELF_(?<base>[A-Za-z0-9]+)_(?<chain>[A-Za-z0-9]+)$/u.exec(address);
  if (match?.groups === undefined) {
    throw new AelfAddressError("AELF_ADDRESS_MALFORMED", "aelf address must be a base address or ELF_<base>_<chain>");
  }

  const baseAddress = match.groups.base;
  const chainId = match.groups.chain;
  if (baseAddress === undefined || chainId === undefined) {
    throw new AelfAddressError("AELF_ADDRESS_MALFORMED", "aelf address is missing base address or chain suffix");
  }

  assertBaseAddress(baseAddress);
  if (!isSupportedChainId(chainId)) {
    throw new AelfAddressError("AELF_ADDRESS_UNSUPPORTED_CHAIN_SUFFIX", `Unsupported aelf chain suffix ${chainId}`);
  }

  return {
    baseAddress,
    chainId,
    address
  };
}

function assertBaseAddress(baseAddress: string): void {
  if (!baseAddressPattern.test(baseAddress)) {
    throw new AelfAddressError("AELF_ADDRESS_MALFORMED", "aelf base address is malformed");
  }
}

function isSupportedChainId(value: string): value is ChainId {
  return (chainIdValues as readonly string[]).includes(value);
}
