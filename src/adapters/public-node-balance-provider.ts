import type { DomainProviderConfig } from "../config/domain-providers.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { DomainChainReadAdapter } from "./domain-chain-read-adapter.js";

export interface PublicNodeBalanceInput {
  readonly chainId: ChainId;
  readonly address: string;
  readonly symbol: string;
}

export interface PublicNodeBalanceResult extends PublicNodeBalanceInput {
  readonly rawAmount: string;
  readonly decimals: number;
}

export class PublicNodeBalanceProviderError extends Error {
  constructor(
    readonly code: "PUBLIC_NODE_BALANCE_UNAVAILABLE" | "PUBLIC_NODE_BALANCE_INVALID_RESPONSE",
    readonly retriable: boolean
  ) {
    super(
      code === "PUBLIC_NODE_BALANCE_UNAVAILABLE"
        ? "Public-node balance provider unavailable"
        : "Public-node balance provider returned an invalid response"
    );
    this.name = "PublicNodeBalanceProviderError";
  }
}

/** Signer-independent ELF balance reader backed by configured MultiToken views. */
export class PublicNodeBalanceProvider {
  constructor(
    private readonly chainReader: Pick<DomainChainReadAdapter, "getBalance">,
    private readonly config: DomainProviderConfig
  ) {}

  async getBalance(input: PublicNodeBalanceInput): Promise<PublicNodeBalanceResult> {
    const tokenContract = this.configuredMultiToken(input.chainId);
    if (tokenContract === undefined) {
      throw new PublicNodeBalanceProviderError("PUBLIC_NODE_BALANCE_UNAVAILABLE", true);
    }

    try {
      const balance = await this.chainReader.getBalance({
        chainId: input.chainId,
        owner: input.address,
        symbol: input.symbol,
        tokenContract
      });
      if (
        balance.chainId !== input.chainId ||
        balance.owner !== input.address ||
        balance.symbol !== input.symbol ||
        balance.tokenContract !== tokenContract
      ) {
        throw new PublicNodeBalanceProviderError("PUBLIC_NODE_BALANCE_INVALID_RESPONSE", false);
      }
      return Object.freeze({
        ...input,
        rawAmount: balance.amount,
        decimals: 8
      });
    } catch (error) {
      if (error instanceof PublicNodeBalanceProviderError) throw error;
      if (error instanceof GatewayHttpError && error.retriable) {
        throw new PublicNodeBalanceProviderError("PUBLIC_NODE_BALANCE_UNAVAILABLE", true);
      }
      throw new PublicNodeBalanceProviderError("PUBLIC_NODE_BALANCE_INVALID_RESPONSE", false);
    }
  }

  private configuredMultiToken(chainId: ChainId): string | undefined {
    const domainContract = this.config.eforest.chains[chainId].contracts?.multiToken;
    const tokenContract = this.config.eforest.token?.chains[chainId].contracts?.multiToken;
    if (domainContract !== undefined && tokenContract !== undefined && domainContract !== tokenContract) {
      return undefined;
    }
    return domainContract ?? tokenContract;
  }
}
