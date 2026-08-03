import { DomainReadProviderError } from "../adapters/domain-provider-types.js";
import type {
  AwakenAdapter,
  AwakenLiquidityPositionsInput,
  AwakenLiquidityPositions,
  AwakenPair,
  AwakenPairInput,
  AwakenQuote,
  AwakenQuoteInput
} from "../adapters/awaken-adapter.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import type { WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import { chainIdValues, type ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";

export interface GetAwakenPositionsInput {
  walletId: string;
  chainId: ChainId;
  token0?: string;
  token1?: string;
}

export class AwakenReadService {
  constructor(
    private readonly adapter: AwakenAdapter,
    private readonly walletRepository: WalletProfileRepository
  ) {}

  async getQuote(input: AwakenQuoteInput): Promise<AwakenQuote> {
    const normalized: AwakenQuoteInput = {
      chainId: normalizeChainId(input.chainId),
      symbolIn: normalizeTokenSymbol(input.symbolIn, "symbolIn"),
      symbolOut: normalizeTokenSymbol(input.symbolOut, "symbolOut"),
      amountIn: normalizePositiveDecimal(input.amountIn, "amountIn")
    };
    if (normalized.symbolIn === normalized.symbolOut) {
      throw invalidInput("symbolIn and symbolOut must differ");
    }
    return await callProvider(() => this.adapter.getQuote(normalized));
  }

  async getPair(input: AwakenPairInput): Promise<AwakenPair> {
    const normalized: AwakenPairInput = {
      chainId: normalizeChainId(input.chainId),
      token0: normalizeTokenSymbol(input.token0, "token0"),
      token1: normalizeTokenSymbol(input.token1, "token1")
    };
    if (input.feeRate !== undefined) {
      normalized.feeRate = normalizePositiveDecimal(input.feeRate, "feeRate");
    }
    if (normalized.token0 === normalized.token1) {
      throw invalidInput("token0 and token1 must differ");
    }
    return await callProvider(() => this.adapter.getPair(normalized));
  }

  async getPositions(identity: NyxIdentityContext, input: GetAwakenPositionsInput): Promise<AwakenLiquidityPositions> {
    const chainId = normalizeChainId(input.chainId);
    const address = await this.getOwnedEoaAddress(identity, input.walletId, chainId);
    const providerInput: AwakenLiquidityPositionsInput = { chainId, address };
    if (input.token0 !== undefined) {
      providerInput.token0 = normalizeTokenSymbol(input.token0, "token0");
    }
    if (input.token1 !== undefined) {
      providerInput.token1 = normalizeTokenSymbol(input.token1, "token1");
    }
    return await callProvider(() => this.adapter.getLiquidityPositions(providerInput));
  }

  private async getOwnedEoaAddress(identity: NyxIdentityContext, walletIdValue: string, chainId: ChainId): Promise<string> {
    const owner = requireOwner(identity);
    const walletId = normalizeIdentifier(walletIdValue, "walletId");
    const wallet = await this.walletRepository.getByOwner(owner, walletId);
    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }
    if (wallet.walletType !== "EOA") {
      throw new GatewayHttpError("This domain read requires an EOA wallet", {
        code: "UNSUPPORTED_WALLET_TYPE",
        statusCode: 409,
        retriable: false
      });
    }
    return resolveAelfAddressForChain(
      chainId === "AELF" ? wallet.aelfAddress ?? wallet.baseAddress : wallet.tdvvAddress ?? wallet.baseAddress,
      chainId
    ).address;
  }
}

export async function callProvider<Result>(operation: () => Promise<Result>): Promise<Result> {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof DomainReadProviderError)) {
      throw error;
    }
    const unavailable = error.code === "UNAVAILABLE" || error.code === "CIRCUIT_OPEN";
    const timeout = error.code === "TIMEOUT";
    throw new GatewayHttpError(
      timeout ? "Domain provider timed out" : unavailable ? "Domain provider is unavailable" : "Domain provider returned an invalid response",
      {
        code: timeout
          ? "DOMAIN_PROVIDER_TIMEOUT"
          : unavailable
            ? "DOMAIN_PROVIDER_UNAVAILABLE"
            : "DOMAIN_PROVIDER_INVALID_RESPONSE",
        statusCode: timeout ? 504 : unavailable ? 503 : 502,
        retriable: timeout || unavailable
      }
    );
  }
}

export function normalizeChainId(value: string): ChainId {
  if (!(chainIdValues as readonly string[]).includes(value)) {
    throw invalidInput("Unsupported aelf chainId");
  }
  return value as ChainId;
}

export function normalizeTokenSymbol(value: string, field: string): string {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,15}$/u.test(normalized)) {
    throw invalidInput(`${field} is invalid`);
  }
  return normalized;
}

export function normalizePositiveDecimal(value: string, field: string): string {
  const normalized = value.trim();
  if (
    normalized.length > 80 ||
    !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(normalized) ||
    /^0(?:\.0+)?$/u.test(normalized)
  ) {
    throw invalidInput(`${field} must be a positive decimal string`);
  }
  return normalized;
}

export function normalizeIdentifier(value: string, field: string): string {
  const normalized = value.trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/u.test(normalized)) {
    throw invalidInput(`${field} is invalid`);
  }
  return normalized;
}

export function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw new GatewayHttpError("NyxID user identity is required", {
      code: "UNAUTHORIZED",
      statusCode: 401,
      retriable: false
    });
  }
  return identity.userId;
}

function invalidInput(message: string): GatewayHttpError {
  return new GatewayHttpError(message, { code: "INVALID_DOMAIN_READ", statusCode: 400, retriable: false });
}
