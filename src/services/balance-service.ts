import { PortkeyEoaAdapterError } from "../adapters/portkey-eoa-adapter.js";
import {
  PublicNodeBalanceProviderError,
  type PublicNodeBalanceInput,
  type PublicNodeBalanceResult
} from "../adapters/public-node-balance-provider.js";
import { fromRawAmount } from "../domain/amount.js";
import { AelfAddressError, resolveAelfAddressForChain } from "../domain/address.js";
import type { WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";

export interface GetAelfBalanceInput {
  walletId?: string;
  address?: string;
  chainId: ChainId;
  symbol?: string;
}

export interface AelfBalancePublic {
  chainId: ChainId;
  address: string;
  symbol: string;
  amount: string;
  rawAmount: string;
  decimals: number;
}

export interface AelfBalanceProvider {
  getBalance(input: PublicNodeBalanceInput): Promise<PublicNodeBalanceResult>;
}

export class BalanceService {
  constructor(
    private readonly walletRepository: WalletProfileRepository,
    private readonly balanceProvider: AelfBalanceProvider
  ) {}

  async getAelfBalance(identity: NyxIdentityContext, input: GetAelfBalanceInput): Promise<AelfBalancePublic> {
    const ownerNyxUserId = requireOwner(identity);
    const symbol = normalizeSymbol(input.symbol);
    const address = await this.resolveBalanceAddress(ownerNyxUserId, input);

    try {
      const balance = await this.balanceProvider.getBalance({
        chainId: input.chainId,
        address,
        symbol
      });

      return {
        chainId: balance.chainId,
        address: balance.address,
        symbol: balance.symbol,
        amount: fromRawAmount(balance.rawAmount, balance.decimals),
        rawAmount: balance.rawAmount,
        decimals: balance.decimals
      };
    } catch (error) {
      if (error instanceof PortkeyEoaAdapterError) {
        throw new GatewayHttpError(error.message, {
          code:
            error.code === "PORTKEY_EOA_PROVIDER_UNAVAILABLE"
              ? "BALANCE_PROVIDER_UNAVAILABLE"
              : "BALANCE_PROVIDER_INVALID_RESPONSE",
          statusCode: error.retriable ? 503 : 502,
          retriable: error.retriable
        });
      }

      if (error instanceof PublicNodeBalanceProviderError) {
        throw new GatewayHttpError(error.message, {
          code: error.code === "PUBLIC_NODE_BALANCE_UNAVAILABLE"
            ? "BALANCE_PROVIDER_UNAVAILABLE"
            : "BALANCE_PROVIDER_INVALID_RESPONSE",
          statusCode: error.retriable ? 503 : 502,
          retriable: error.retriable
        });
      }

      throw error;
    }
  }

  private async resolveBalanceAddress(ownerNyxUserId: string, input: GetAelfBalanceInput): Promise<string> {
    const walletId = input.walletId?.trim();
    const address = input.address?.trim();

    if ((walletId === undefined || walletId.length === 0) && (address === undefined || address.length === 0)) {
      throw new GatewayHttpError("walletId or address is required", {
        code: "BALANCE_TARGET_REQUIRED",
        statusCode: 400,
        retriable: false
      });
    }

    if (walletId !== undefined && walletId.length > 0 && address !== undefined && address.length > 0) {
      throw new GatewayHttpError("Use walletId or address, not both", {
        code: "BALANCE_TARGET_AMBIGUOUS",
        statusCode: 400,
        retriable: false
      });
    }

    if (walletId !== undefined && walletId.length > 0) {
      const wallet = await this.walletRepository.getByOwner(ownerNyxUserId, walletId);
      if (wallet === undefined) {
        throw new GatewayHttpError("Wallet was not found for NyxID owner", {
          code: "WALLET_NOT_FOUND",
          statusCode: 404,
          retriable: false
        });
      }

      const walletAddress = input.chainId === "AELF" ? wallet.aelfAddress : wallet.tdvvAddress;
      return resolvePublicAddress(walletAddress ?? wallet.baseAddress, input.chainId);
    }

    return resolvePublicAddress(address ?? "", input.chainId);
  }
}

function normalizeSymbol(symbol: string | undefined): string {
  const normalized = symbol?.trim().toUpperCase() ?? "ELF";
  if (normalized !== "ELF") {
    throw new GatewayHttpError("Only ELF balance queries are supported in MVP", {
      code: "UNSUPPORTED_SYMBOL",
      statusCode: 400,
      retriable: false
    });
  }

  return normalized;
}

function resolvePublicAddress(address: string, chainId: ChainId): string {
  try {
    return resolveAelfAddressForChain(address, chainId).address;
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
