import type {
  DaoDiscussionList,
  DaoNetworkProposalDetail,
  DaoNetworkProposalList,
  DaoProposalContext,
  TomorrowDaoAdapter
} from "../adapters/tomorrowdao-adapter.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import type { WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import type { ChainId } from "../schemas/common.js";
import { GatewayHttpError } from "../schemas/errors.js";
import {
  callProvider,
  normalizeChainId,
  normalizeIdentifier,
  requireOwner
} from "./awaken-read-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";

export class DaoReadService {
  constructor(
    private readonly adapter: TomorrowDaoAdapter,
    private readonly walletRepository: WalletProfileRepository
  ) {}

  async listNetworkProposals(input: {
    chainId: ChainId;
    offset?: number;
    limit?: number;
    proposalType?: number;
  }): Promise<DaoNetworkProposalList> {
    const offset = normalizePageInteger(input.offset ?? 0, "offset", 0, 10_000);
    const limit = normalizePageInteger(input.limit ?? 20, "limit", 1, 100);
    const normalized = { chainId: normalizeChainId(input.chainId), offset, limit } as {
      chainId: ChainId;
      offset: number;
      limit: number;
      proposalType?: number;
    };
    if (input.proposalType !== undefined) {
      normalized.proposalType = normalizePageInteger(input.proposalType, "proposalType", 0, 100);
    }
    return await callProvider(() => this.adapter.listNetworkProposals(normalized));
  }

  async getNetworkProposal(input: { chainId: ChainId; proposalId: string }): Promise<DaoNetworkProposalDetail> {
    return await callProvider(() =>
      this.adapter.getNetworkProposal({
        chainId: normalizeChainId(input.chainId),
        proposalId: normalizeIdentifier(input.proposalId, "proposalId")
      })
    );
  }

  async getProposalContext(identity: NyxIdentityContext, input: {
    chainId: ChainId;
    proposalId: string;
    daoId: string;
    walletId: string;
  }): Promise<DaoProposalContext> {
    const chainId = normalizeChainId(input.chainId);
    const address = await this.getOwnedEoaAddress(identity, input.walletId, chainId);
    return await callProvider(() =>
      this.adapter.getProposalContext({
        chainId,
        proposalId: normalizeIdentifier(input.proposalId, "proposalId"),
        daoId: normalizeIdentifier(input.daoId, "daoId"),
        address
      })
    );
  }

  async listDiscussions(input: {
    chainId: ChainId;
    proposalId: string;
    offset?: number;
    limit?: number;
    alias?: string;
  }): Promise<DaoDiscussionList> {
    const normalized = {
      chainId: normalizeChainId(input.chainId),
      proposalId: normalizeIdentifier(input.proposalId, "proposalId"),
      offset: normalizePageInteger(input.offset ?? 0, "offset", 0, 10_000),
      limit: normalizePageInteger(input.limit ?? 20, "limit", 1, 100)
    } as {
      chainId: ChainId;
      proposalId: string;
      offset: number;
      limit: number;
      alias?: string;
    };
    if (input.alias !== undefined) {
      const alias = input.alias.trim();
      if (!/^[A-Za-z0-9._-]{1,128}$/u.test(alias)) {
        throw invalidDaoRead("alias is invalid");
      }
      normalized.alias = alias;
    }
    return await callProvider(() => this.adapter.listDiscussions(normalized));
  }

  private async getOwnedEoaAddress(identity: NyxIdentityContext, walletIdValue: string, chainId: ChainId): Promise<string> {
    const walletId = normalizeIdentifier(walletIdValue, "walletId");
    const wallet = await this.walletRepository.getByOwner(requireOwner(identity), walletId);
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

function normalizePageInteger(value: number, field: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw invalidDaoRead(`${field} is out of bounds`);
  }
  return value;
}

function invalidDaoRead(message: string): GatewayHttpError {
  return new GatewayHttpError(message, { code: "INVALID_DOMAIN_READ", statusCode: 400, retriable: false });
}
