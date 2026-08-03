import { describe, expect, it } from "vitest";
import {
  PortkeyEoaAdapter,
  PortkeyEoaAdapterError,
  type PortkeyEoaProvider
} from "../../src/adapters/portkey-eoa-adapter.js";

const baseAddress = "ADAPTERBASEADDRESS123456";
const publicWalletResponse = {
  providerWalletId: "provider-wallet-1",
  baseAddress,
  aelfAddress: `ELF_${baseAddress}_AELF`,
  tdvvAddress: `ELF_${baseAddress}_tDVV`,
  storageRef: "portkey-eoa://wallets/provider-wallet-1"
};

describe("Portkey EOA adapter sanitizer", () => {
  it("returns only public wallet metadata from a clean provider response", async () => {
    const adapter = new PortkeyEoaAdapter(providerWithWallet(publicWalletResponse));

    await expect(adapter.createWallet({ ownerNyxUserId: "nyx_adapter_user" })).resolves.toEqual(
      publicWalletResponse
    );
  });

  it("rejects nested secret-bearing wallet responses before metadata extraction", async () => {
    const secretValue = "provider-private-key";
    const adapter = new PortkeyEoaAdapter(
      providerWithWallet({
        ...publicWalletResponse,
        nested: {
          credentials: {
            privateKey: secretValue
          }
        }
      })
    );

    await expect(adapter.createWallet({ ownerNyxUserId: "nyx_adapter_user" })).rejects.toMatchObject({
      code: "PORTKEY_EOA_SECRET_RESPONSE",
      retriable: false
    });
    await expect(adapter.createWallet({ ownerNyxUserId: "nyx_adapter_user" })).rejects.not.toThrow(secretValue);
  });

  it("rejects secret-looking 64-byte hex values even under harmless field names", async () => {
    const adapter = new PortkeyEoaAdapter(
      providerWithWallet({
        ...publicWalletResponse,
        metadata: {
          cacheId: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        }
      })
    );

    await expect(adapter.createWallet({ ownerNyxUserId: "nyx_adapter_user" })).rejects.toMatchObject({
      code: "PORTKEY_EOA_SECRET_RESPONSE"
    });
  });

  it("keeps malformed public metadata distinct from secret-bearing payloads", async () => {
    const adapter = new PortkeyEoaAdapter(
      providerWithWallet({
        ...publicWalletResponse,
        storageRef: ""
      })
    );

    await expect(adapter.createWallet({ ownerNyxUserId: "nyx_adapter_user" })).rejects.toMatchObject({
      code: "PORTKEY_EOA_INVALID_RESPONSE",
      retriable: false
    });
  });

  it("rejects secret-bearing balance responses", async () => {
    const adapter = new PortkeyEoaAdapter({
      async createWallet() {
        return publicWalletResponse;
      },
      async getBalance() {
        return {
          rawAmount: "100000000",
          decimals: 8,
          nested: {
            walletPassword: "test-wallet-password"
          }
        };
      }
    });

    await expect(
      adapter.getBalance({
        chainId: "AELF",
        address: `ELF_${baseAddress}_AELF`,
        symbol: "ELF"
      })
    ).rejects.toMatchObject({
      code: "PORTKEY_EOA_SECRET_RESPONSE"
    });
  });

  it("supports public aliases, address maps, and generated chain addresses", async () => {
    await expect(new PortkeyEoaAdapter(providerWithWallet({
      baseAddress,
      addresses: {
        AELF: `ELF_${baseAddress}_AELF`,
        tDVV: `ELF_${baseAddress}_tDVV`
      },
      storage_ref: "portkey-eoa://wallets/public-alias",
      id: "public-alias"
    })).createWallet({ ownerNyxUserId: "nyx_adapter_user" })).resolves.toEqual({
      providerWalletId: "public-alias",
      baseAddress,
      aelfAddress: `ELF_${baseAddress}_AELF`,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      storageRef: "portkey-eoa://wallets/public-alias"
    });

    await expect(new PortkeyEoaAdapter(providerWithWallet({
      baseAddress,
      storageRef: "portkey-eoa://wallets/generated-addresses",
      walletId: "generated-addresses"
    })).createWallet({ ownerNyxUserId: "nyx_adapter_user" })).resolves.toEqual({
      providerWalletId: "generated-addresses",
      baseAddress,
      aelfAddress: `ELF_${baseAddress}_AELF`,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      storageRef: "portkey-eoa://wallets/generated-addresses"
    });

    for (const addresses of [null, [], { AELF: 42, tDVV: "" }]) {
      await expect(new PortkeyEoaAdapter(providerWithWallet({
        baseAddress,
        addresses,
        storageRef: "portkey-eoa://wallets/no-public-id"
      })).createWallet({ ownerNyxUserId: "nyx_adapter_user" })).resolves.toEqual({
        baseAddress,
        aelfAddress: `ELF_${baseAddress}_AELF`,
        tdvvAddress: `ELF_${baseAddress}_tDVV`,
        storageRef: "portkey-eoa://wallets/no-public-id"
      });
    }
  });

  it("rejects malformed wallet shapes, addresses, and unsafe storage references", async () => {
    for (const response of [
      null,
      [],
      {},
      { ...publicWalletResponse, baseAddress: "invalid address" },
      { ...publicWalletResponse, aelfAddress: "ELF_DIFFERENTBASE_AELF" },
      { ...publicWalletResponse, tdvvAddress: "ELF_DIFFERENTBASE_tDVV" },
      { ...publicWalletResponse, storageRef: "portkey-eoa://wallets/private_key" }
    ]) {
      await expect(
        new PortkeyEoaAdapter(providerWithWallet(response)).createWallet({ ownerNyxUserId: "nyx_adapter_user" })
      ).rejects.toMatchObject({ code: "PORTKEY_EOA_INVALID_RESPONSE" });
    }
  });

  it("maps provider availability failures while preserving typed adapter errors", async () => {
    await expect(
      new PortkeyEoaAdapter().createWallet({ ownerNyxUserId: "nyx_adapter_user" })
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_PROVIDER_UNAVAILABLE", retriable: true });
    await expect(
      new PortkeyEoaAdapter().getBalance({ chainId: "AELF", address: baseAddress, symbol: "ELF" })
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_PROVIDER_UNAVAILABLE", retriable: true });

    const typed = new PortkeyEoaAdapterError("PORTKEY_EOA_INVALID_RESPONSE", "typed failure", false);
    for (const method of ["createWallet", "getBalance"] as const) {
      const provider: PortkeyEoaProvider = {
        createWallet: async () => method === "createWallet" ? Promise.reject(typed) : publicWalletResponse,
        getBalance: async () => method === "getBalance" ? Promise.reject(typed) : { rawAmount: "0", decimals: 8 }
      };
      const adapter = new PortkeyEoaAdapter(provider);
      const call = method === "createWallet"
        ? adapter.createWallet({ ownerNyxUserId: "nyx_adapter_user" })
        : adapter.getBalance({ chainId: "AELF", address: baseAddress, symbol: "ELF" });
      await expect(call).rejects.toBe(typed);
    }

    const opaqueProvider: PortkeyEoaProvider = {
      createWallet: async () => Promise.reject(new Error("private create failure")),
      getBalance: async () => Promise.reject(new Error("private balance failure"))
    };
    await expect(
      new PortkeyEoaAdapter(opaqueProvider).createWallet({ ownerNyxUserId: "nyx_adapter_user" })
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_PROVIDER_UNAVAILABLE" });
    await expect(
      new PortkeyEoaAdapter(opaqueProvider).getBalance({ chainId: "AELF", address: baseAddress, symbol: "ELF" })
    ).rejects.toMatchObject({ code: "PORTKEY_EOA_PROVIDER_UNAVAILABLE" });
  });

  it("normalizes balance aliases and rejects malformed numeric metadata", async () => {
    const input = { chainId: "AELF" as const, address: `ELF_${baseAddress}_AELF`, symbol: "ELF" };
    const adapter = new PortkeyEoaAdapter({
      async createWallet() {
        return publicWalletResponse;
      },
      async getBalance() {
        return { raw_amount: "0", decimals: 0 };
      }
    });
    await expect(adapter.getBalance(input)).resolves.toEqual({ ...input, rawAmount: "0", decimals: 0 });

    for (const response of [
      null,
      {},
      { rawAmount: "01", decimals: 8 },
      { rawAmount: "1", decimals: 1.5 },
      { rawAmount: "1", decimals: -1 },
      { rawAmount: "1", decimals: 256 }
    ]) {
      const invalid = new PortkeyEoaAdapter({
        async createWallet() {
          return publicWalletResponse;
        },
        async getBalance() {
          return response;
        }
      });
      await expect(invalid.getBalance(input)).rejects.toMatchObject({ code: "PORTKEY_EOA_INVALID_RESPONSE" });
    }
  });
});

function providerWithWallet(walletResponse: unknown): PortkeyEoaProvider {
  return {
    async createWallet() {
      return walletResponse;
    }
  };
}
