import { describe, expect, it, vi } from "vitest";
import { PortkeyEoaAdapter, PortkeyEoaAdapterError } from "../../src/adapters/portkey-eoa-adapter.js";
import type { PortkeyCaAdapter } from "../../src/adapters/portkey-ca-adapter.js";
import type {
  CreateWalletProfileInput,
  WalletProfile,
  WalletProfileRepository
} from "../../src/db/repositories/wallet-profile-repository.js";
import type { NyxIdentityContext } from "../../src/services/nyx-identity-service.js";
import { toPublicWallet, WalletService } from "../../src/services/wallet-service.js";

const owner = identity("nyx_wallet_owner");
const eoaMetadata = {
  providerWalletId: "provider_eoa_001",
  baseAddress: "EOABASEADDRESS001",
  aelfAddress: "ELF_EOABASEADDRESS001_AELF",
  tdvvAddress: "ELF_EOABASEADDRESS001_tDVV",
  storageRef: "portkey-eoa://wallets/provider_eoa_001"
};
const caMetadata = {
  baseAddress: "CABASEADDRESS001",
  aelfAddress: "ELF_CABASEADDRESS001_AELF",
  tdvvAddress: "ELF_CABASEADDRESS001_tDVV",
  storageRef: "portkey-ca://wallets/CABASEADDRESS001",
  caHash: "CAHASHPUBLIC001",
  caAddress: "ELF_CABASEADDRESS001_tDVV"
};

describe("WalletService", () => {
  it("creates the first EOA wallet as active with default input", async () => {
    const repository = repositoryFixture();
    const eoa = { createWallet: vi.fn(async () => eoaMetadata) };
    const ca = { createWallet: vi.fn() };
    const service = new WalletService(repository, eoa as never, ca as never);

    const created = await service.createAelfWallet(owner);

    expect(eoa.createWallet).toHaveBeenCalledWith({ ownerNyxUserId: owner.userId });
    expect(ca.createWallet).not.toHaveBeenCalled();
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerNyxUserId: owner.userId,
        walletType: "EOA",
        baseAddress: eoaMetadata.baseAddress,
        storageRef: eoaMetadata.storageRef,
        active: true
      })
    );
    expect(created).toMatchObject({
      walletType: "EOA",
      active: true,
      secretExported: false,
      addresses: { AELF: eoaMetadata.aelfAddress, tDVV: eoaMetadata.tdvvAddress }
    });
    expect(created).not.toHaveProperty("label");
  });

  it("routes a labelled CA wallet and keeps later wallets inactive", async () => {
    const repository = repositoryFixture({
      existing: [walletProfile({ id: "wlt_existing", active: true })]
    });
    const eoa = { createWallet: vi.fn() };
    const ca = { createWallet: vi.fn(async () => caMetadata) };
    const service = new WalletService(repository, eoa as never, ca as unknown as PortkeyCaAdapter);

    const created = await service.createAelfWallet(owner, { walletType: "CA", label: "Recovery" });

    expect(ca.createWallet).toHaveBeenCalledWith({
      ownerNyxUserId: owner.userId,
      label: "Recovery"
    });
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        walletType: "CA",
        label: "Recovery",
        active: false,
        caHash: caMetadata.caHash,
        caAddress: caMetadata.caAddress
      })
    );
    expect(created).toMatchObject({
      walletType: "CA",
      label: "Recovery",
      active: false,
      caHash: caMetadata.caHash,
      caAddress: caMetadata.caAddress
    });
  });

  it("lists, reads, and activates only owner-scoped wallets", async () => {
    const primary = walletProfile({
      id: "wlt_primary",
      label: "Primary",
      aelfAddress: null,
      tdvvAddress: null,
      active: true
    });
    const ca = walletProfile({
      id: "wlt_ca",
      walletType: "CA",
      baseAddress: "CABASEADDRESS002",
      aelfAddress: "ELF_CABASEADDRESS002_AELF",
      tdvvAddress: "ELF_CABASEADDRESS002_tDVV",
      caHash: "CAHASHPUBLIC002",
      caAddress: "ELF_CABASEADDRESS002_tDVV",
      active: false
    });
    const repository = repositoryFixture({ existing: [primary, ca], selected: ca });
    const service = new WalletService(repository, {} as never, {} as never);

    await expect(service.listAelfWallets(owner)).resolves.toEqual([
      expect.objectContaining({
        walletId: "wlt_primary",
        label: "Primary",
        addresses: {
          AELF: `ELF_${primary.baseAddress}_AELF`,
          tDVV: `ELF_${primary.baseAddress}_tDVV`
        }
      }),
      expect.objectContaining({ walletId: "wlt_ca", caHash: "CAHASHPUBLIC002" })
    ]);
    await expect(service.getAelfWallet(owner, "wlt_ca")).resolves.toMatchObject({
      walletId: "wlt_ca"
    });
    await expect(service.setAelfActiveWallet(owner, "  wlt_ca  ")).resolves.toMatchObject({
      walletId: "wlt_ca"
    });
    expect(repository.getByOwner).toHaveBeenCalledWith(owner.userId, "wlt_ca");
    expect(repository.setActive).toHaveBeenCalledWith(owner.userId, "wlt_ca");
  });

  it("fails closed for anonymous, missing, and malformed wallet access", async () => {
    const repository = repositoryFixture({ selected: undefined });
    const service = new WalletService(repository, {} as never, {} as never);
    const anonymous = identity(undefined);

    await expect(service.createAelfWallet(anonymous)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(service.listAelfWallets(anonymous)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(service.getAelfWallet(anonymous, "wlt_missing")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(service.getAelfWallet(owner, "wlt_missing")).rejects.toMatchObject({
      code: "WALLET_NOT_FOUND",
      statusCode: 404
    });
    await expect(service.setAelfActiveWallet(owner, "wlt_missing")).rejects.toMatchObject({
      code: "WALLET_NOT_FOUND",
      statusCode: 404
    });
    for (const walletId of ["   ", "x".repeat(129)]) {
      await expect(service.setAelfActiveWallet(owner, walletId)).rejects.toMatchObject({
        code: "INVALID_WALLET_ID",
        statusCode: 400
      });
    }
  });

  it("maps EOA provider failures without exposing provider internals", async () => {
    const repository = repositoryFixture();
    const unavailable = new PortkeyEoaAdapterError(
      "PORTKEY_EOA_PROVIDER_UNAVAILABLE",
      "provider unavailable",
      true
    );
    const invalid = new PortkeyEoaAdapterError(
      "PORTKEY_EOA_INVALID_RESPONSE",
      "invalid provider response",
      false
    );

    for (const [error, code, statusCode] of [
      [unavailable, "WALLET_PROVIDER_UNAVAILABLE", 503],
      [invalid, "WALLET_PROVIDER_INVALID_RESPONSE", 502]
    ] as const) {
      const adapter = new PortkeyEoaAdapter({ createWallet: vi.fn(async () => Promise.reject(error)) });
      await expect(
        new WalletService(repository, adapter, {} as never).createAelfWallet(owner)
      ).rejects.toMatchObject({ code, statusCode, retriable: error.retriable });
    }

    const opaque = new Error("opaque service failure");
    const eoa = { createWallet: vi.fn(async () => Promise.reject(opaque)) };
    await expect(
      new WalletService(repository, eoa as never, {} as never).createAelfWallet(owner)
    ).rejects.toBe(opaque);
  });

  it("projects only non-null public wallet metadata", () => {
    const minimal = toPublicWallet(walletProfile());
    expect(minimal).not.toHaveProperty("label");
    expect(minimal).not.toHaveProperty("caHash");
    expect(minimal).not.toHaveProperty("caAddress");
    expect(minimal.secretExported).toBe(false);
  });
});

function repositoryFixture(options: {
  existing?: WalletProfile[];
  selected?: WalletProfile | undefined;
} = {}): WalletProfileRepository & {
  create: ReturnType<typeof vi.fn>;
  listByOwner: ReturnType<typeof vi.fn>;
  getByOwner: ReturnType<typeof vi.fn>;
  setActive: ReturnType<typeof vi.fn>;
} {
  const existing = options.existing ?? [];
  const hasSelected = Object.prototype.hasOwnProperty.call(options, "selected");
  const selected = hasSelected ? options.selected : existing[0];
  return {
    create: vi.fn(async (input: CreateWalletProfileInput) =>
      walletProfile({
        ...input,
        label: input.label ?? null,
        aelfAddress: input.aelfAddress ?? null,
        tdvvAddress: input.tdvvAddress ?? null,
        caHash: input.caHash ?? null,
        caAddress: input.caAddress ?? null,
        active: input.active ?? false,
        createdAt: dateString(input.createdAt),
        updatedAt: dateString(input.updatedAt)
      })
    ),
    listByOwner: vi.fn(async () => existing),
    getByOwner: vi.fn(async () => selected),
    setActive: vi.fn(async () => selected)
  };
}

function walletProfile(overrides: Partial<WalletProfile> = {}): WalletProfile {
  return {
    id: "wlt_fixture",
    ownerNyxUserId: "nyx_wallet_owner",
    walletType: "EOA",
    label: null,
    baseAddress: "WALLETBASEADDRESS001",
    aelfAddress: "ELF_WALLETBASEADDRESS001_AELF",
    tdvvAddress: "ELF_WALLETBASEADDRESS001_tDVV",
    caHash: null,
    caAddress: null,
    storageRef: "portkey-eoa://wallets/WALLETBASEADDRESS001",
    active: false,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
    ...overrides
  };
}

function identity(userId: string | undefined): NyxIdentityContext {
  return {
    ...(userId === undefined ? {} : { userId }),
    scopes: [],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: true
  };
}

function dateString(value: Date | string | undefined): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value ?? "2030-01-01T00:00:00.000Z";
}
