import { randomUUID } from "node:crypto";
import { PortkeyCaAdapter } from "../adapters/portkey-ca-adapter.js";
import { PortkeyEoaAdapter, PortkeyEoaAdapterError } from "../adapters/portkey-eoa-adapter.js";
import { formatAelfAddress } from "../domain/address.js";
import type { CreateWalletProfileInput, WalletProfile, WalletProfileRepository } from "../db/repositories/wallet-profile-repository.js";
import { GatewayHttpError } from "../schemas/errors.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";

export interface CreateAelfWalletInput {
  walletType?: "EOA" | "CA";
  label?: string;
}

export interface AelfWalletPublic {
  walletId: string;
  walletType: "EOA" | "CA";
  label?: string;
  baseAddress: string;
  addresses: {
    AELF: string;
    tDVV: string;
  };
  active: boolean;
  secretExported: false;
  caHash?: string;
  caAddress?: string;
}

export class WalletService {
  constructor(
    private readonly walletRepository: WalletProfileRepository,
    private readonly eoaAdapter: PortkeyEoaAdapter,
    private readonly caAdapter: PortkeyCaAdapter
  ) {}

  async createAelfWallet(identity: NyxIdentityContext, input: CreateAelfWalletInput = {}): Promise<AelfWalletPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const walletType = input.walletType ?? "EOA";

    const walletMetadata =
      walletType === "CA"
        ? await this.createCaProviderWallet(ownerNyxUserId, input.label)
        : await this.createEoaProviderWallet(ownerNyxUserId, input.label);
    const existingWallets = await this.walletRepository.listByOwner(ownerNyxUserId);
    const now = new Date();
    const createInput: CreateWalletProfileInput = {
      id: `wlt_${randomUUID()}`,
      ownerNyxUserId,
      walletType,
      baseAddress: walletMetadata.baseAddress,
      aelfAddress: walletMetadata.aelfAddress,
      tdvvAddress: walletMetadata.tdvvAddress,
      storageRef: walletMetadata.storageRef,
      active: existingWallets.length === 0,
      createdAt: now,
      updatedAt: now
    };

    if (input.label !== undefined) {
      createInput.label = input.label;
    }
    if ("caHash" in walletMetadata) {
      createInput.caHash = walletMetadata.caHash;
      createInput.caAddress = walletMetadata.caAddress;
    }

    const wallet = await this.walletRepository.create(createInput);
    return toPublicWallet(wallet);
  }

  async listAelfWallets(identity: NyxIdentityContext): Promise<AelfWalletPublic[]> {
    const ownerNyxUserId = requireOwner(identity);
    const wallets = await this.walletRepository.listByOwner(ownerNyxUserId);
    return wallets.map(toPublicWallet);
  }

  async getAelfWallet(identity: NyxIdentityContext, walletId: string): Promise<AelfWalletPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const wallet = await this.walletRepository.getByOwner(ownerNyxUserId, walletId);

    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    return toPublicWallet(wallet);
  }

  async setAelfActiveWallet(identity: NyxIdentityContext, walletId: string): Promise<AelfWalletPublic> {
    const ownerNyxUserId = requireOwner(identity);
    const normalizedWalletId = normalizeWalletId(walletId);
    const wallet = await this.walletRepository.setActive(ownerNyxUserId, normalizedWalletId);

    if (wallet === undefined) {
      throw new GatewayHttpError("Wallet was not found for NyxID owner", {
        code: "WALLET_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    return toPublicWallet(wallet);
  }

  private async createEoaProviderWallet(ownerNyxUserId: string, label: string | undefined) {
    try {
      return await this.eoaAdapter.createWallet(label === undefined ? { ownerNyxUserId } : { ownerNyxUserId, label });
    } catch (error) {
      if (error instanceof PortkeyEoaAdapterError) {
        throw new GatewayHttpError(error.message, {
          code:
            error.code === "PORTKEY_EOA_PROVIDER_UNAVAILABLE"
              ? "WALLET_PROVIDER_UNAVAILABLE"
              : "WALLET_PROVIDER_INVALID_RESPONSE",
          statusCode: error.retriable ? 503 : 502,
          retriable: error.retriable
        });
      }

      throw error;
    }
  }

  private async createCaProviderWallet(ownerNyxUserId: string, label: string | undefined) {
    return await this.caAdapter.createWallet(label === undefined ? { ownerNyxUserId } : { ownerNyxUserId, label });
  }
}

export function toPublicWallet(wallet: WalletProfile): AelfWalletPublic {
  const publicWallet: AelfWalletPublic = {
    walletId: wallet.id,
    walletType: wallet.walletType,
    baseAddress: wallet.baseAddress,
    addresses: {
      AELF: wallet.aelfAddress ?? formatAelfAddress(wallet.baseAddress, "AELF"),
      tDVV: wallet.tdvvAddress ?? formatAelfAddress(wallet.baseAddress, "tDVV")
    },
    active: wallet.active,
    secretExported: false
  };

  if (wallet.label !== null) {
    publicWallet.label = wallet.label;
  }
  if (wallet.caHash !== null) {
    publicWallet.caHash = wallet.caHash;
  }
  if (wallet.caAddress !== null) {
    publicWallet.caAddress = wallet.caAddress;
  }

  return publicWallet;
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
