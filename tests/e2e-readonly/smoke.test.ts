import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import type { AelfScanAdapter, AelfScanSearchResponse } from "../../src/adapters/aelfscan-adapter.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { buildApp } from "../../src/app.js";

const gatewayToken = "test-gateway-token";
const authHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_smoke_user",
  "x-nyxid-agent-id": "agent_smoke"
};
const baseAddress = "SMOKEBASEADDRESS1234567890";
const address = `ELF_${baseAddress}_AELF`;
const tdvvAddress = `ELF_${baseAddress}_tDVV`;
const txId = "d".repeat(64);
const toAddress = `ELF_${"SMOKEDESTINATION1234567890"}_AELF`;
const leakedValues = [
  "provider-private-key",
  "seed words should not leak",
  "raw-keystore-secret",
  "Bearer provider-token",
  "node-private-key"
] as const;

describe("E2E readonly smoke: NyxID to aelf Gateway discovery and reads", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const signer = {
    loadPrivateKey: vi.fn(),
    signTransaction: vi.fn(),
    broadcastTransaction: vi.fn()
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      portkeyEoaProvider: createProvider(),
      aelfscanAdapter: createAelfScanAdapter(signer),
      aelfNodeAdapter: createAelfNodeAdapter(signer)
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("discovers operationIds and completes the readonly wallet, balance, explorer, and transaction path", async () => {
    const openApiResponse = await app.inject({ method: "GET", url: "/openapi.json" });
    expect(openApiResponse.statusCode).toBe(200);
    expect(openApiResponse.json().paths["/wallets"].post.operationId).toBe("createAelfWallet");
    expect(openApiResponse.json().paths["/balances"].get.operationId).toBe("getAelfBalance");
    expect(openApiResponse.json().paths["/explorer/search"].get.operationId).toBe("searchAelfscan");
    expect(openApiResponse.json().paths["/transactions/{txId}"].get.operationId).toBe(
      "getAelfTransactionResult"
    );

    const healthResponse = await app.inject({ method: "GET", url: "/health" });
    const chainsResponse = await app.inject({ method: "GET", url: "/chains", headers: authHeaders });
    expect(healthResponse.statusCode).toBe(200);
    expect(chainsResponse.statusCode).toBe(200);
    expect(chainsResponse.json().chains.map((chain: { chainId: string }) => chain.chainId)).toEqual(["AELF", "tDVV"]);

    const createWalletResponse = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: authHeaders,
      payload: {
        walletType: "EOA",
        label: "Smoke wallet",
        idempotencyKey: "smoke-wallet-create-001"
      }
    });
    const wallet = createWalletResponse.json();
    expect(createWalletResponse.statusCode).toBe(201);
    expect(wallet).toMatchObject({
      walletType: "EOA",
      baseAddress,
      addresses: { AELF: address, tDVV: tdvvAddress },
      secretExported: false
    });

    const walletListResponse = await app.inject({ method: "GET", url: "/wallets", headers: authHeaders });
    expect(walletListResponse.statusCode).toBe(200);
    expect(walletListResponse.json()).toHaveLength(1);

    const balanceResponse = await app.inject({
      method: "GET",
      url: `/balances?walletId=${wallet.walletId}&chainId=AELF&symbol=ELF`,
      headers: authHeaders
    });
    expect(balanceResponse.statusCode).toBe(200);
    expect(balanceResponse.json()).toMatchObject({
      chainId: "AELF",
      address,
      symbol: "ELF",
      amount: "42",
      rawAmount: "4200000000",
      decimals: 8
    });

    const searchResponse = await app.inject({
      method: "GET",
      url: `/explorer/search?query=${encodeURIComponent(address)}&chainId=AELF`,
      headers: authHeaders
    });
    expect(searchResponse.statusCode).toBe(200);
    expect(searchResponse.json()).toMatchObject({
      ok: true,
      chainId: "AELF",
      query: address,
      results: [expect.objectContaining({ type: "ADDRESS", id: address, address })]
    });

    const addressResponse = await app.inject({
      method: "GET",
      url: `/explorer/address/${address}?chainId=AELF`,
      headers: authHeaders
    });
    expect(addressResponse.statusCode).toBe(200);
    expect(addressResponse.json().detail).toMatchObject({
      chainId: "AELF",
      address,
      balance: "42"
    });

    const transactionResponse = await app.inject({
      method: "GET",
      url: `/transactions/${txId}?chainId=AELF`,
      headers: authHeaders
    });
    expect(transactionResponse.statusCode).toBe(200);
    expect(transactionResponse.json()).toMatchObject({
      ok: true,
      chainId: "AELF",
      txId,
      status: "CONFIRMED",
      blockHeight: 123456,
      from: address,
      to: toAddress
    });

    const serializedResponses = JSON.stringify([
      openApiResponse.json(),
      healthResponse.json(),
      chainsResponse.json(),
      wallet,
      walletListResponse.json(),
      balanceResponse.json(),
      searchResponse.json(),
      addressResponse.json(),
      transactionResponse.json()
    ]);
    for (const leakedValue of leakedValues) {
      expect(serializedResponses).not.toContain(leakedValue);
    }
    expect(signer.loadPrivateKey).not.toHaveBeenCalled();
    expect(signer.signTransaction).not.toHaveBeenCalled();
    expect(signer.broadcastTransaction).not.toHaveBeenCalled();
  });
});

function createProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "smoke-provider-wallet",
        baseAddress,
        aelfAddress: address,
        tdvvAddress,
        storageRef: "portkey-eoa://wallets/smoke-provider-wallet"
      };
    },
    async getBalance(input) {
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: "4200000000",
        decimals: 8
      };
    }
  };
}

function createAelfScanAdapter(signer: Record<string, unknown>): AelfScanAdapter {
  return {
    async search(input) {
      const response: AelfScanSearchResponse = {
        query: input.query,
        results: [
          {
            type: "ADDRESS",
            id: address,
            label: "Smoke wallet",
            address,
            metadata: {
              authorization: leakedValues[3]
            }
          }
        ],
        rawDetails: {
          privateKey: leakedValues[0],
          signer
        }
      };
      if (input.chainId !== undefined) {
        response.chainId = input.chainId;
      }

      return response;
    },
    async getAddressDetail(input) {
      return {
        chainId: input.chainId,
        address: input.address,
        balance: "42",
        transactionCount: 3,
        rawDetails: {
          rawKeystore: leakedValues[2],
          signer
        }
      };
    },
    async getTransactionDetail(input) {
      return {
        chainId: input.chainId,
        txId: input.txId,
        status: "CONFIRMED",
        from: address,
        to: toAddress,
        method: "Transfer",
        blockHeight: 123456,
        rawDetails: {
          mnemonic: leakedValues[1],
          signer
        }
      };
    }
  };
}

function createAelfNodeAdapter(signer: Record<string, unknown>): AelfNodeAdapter {
  return {
    async getTransactionResult(input) {
      return {
        chainId: input.chainId,
        txId: input.txId,
        status: "CONFIRMED",
        blockHeight: 123456,
        from: address,
        to: toAddress,
        rawDetails: {
          privateKey: leakedValues[4],
          signer
        }
      };
    }
  };
}
