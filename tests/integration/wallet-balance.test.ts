import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  PortkeyEoaRuntimeProvider,
  type PortkeyEoaBridgeInvocation
} from "../../src/adapters/portkey-eoa-runtime-provider.js";
import type { EoaRuntimeConfig } from "../../src/config/eoa-runtime.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import {
  createWalletProfileRepository,
  type WalletProfileRepository
} from "../../src/db/repositories/wallet-profile-repository.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { createInMemoryAuditService } from "../../src/services/audit-service.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import type { ContractViewProviderInput } from "../../src/adapters/contract-view-adapter.js";

const gatewayToken = "test-gateway-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_alice",
  "x-nyxid-agent-id": "agent_wallet_1"
};
const bobHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_bob"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const baseAddress = "AELFBASEADDRESS1234567890";

describe("HTTP integration boundary: wallet and balance read path", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let walletRepository: WalletProfileRepository;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let provider: PortkeyEoaProvider;
  let bridgeOperations: string[];

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-wp04-"));
    bridgeOperations = [];
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    walletRepository = createWalletProfileRepository(db);
    provider = new PortkeyEoaRuntimeProvider(realRuntimeConfig(tempDir), {
      env: {
        PATH: "/usr/bin:/bin",
        PORTKEY_TEST_WALLET_PASSWORD: "integration-wallet-password"
      },
      runner: {
        async run(invocation: PortkeyEoaBridgeInvocation) {
          bridgeOperations.push(invocation.request.operation);
          if (invocation.request.operation === "createWallet") {
            return {
              providerWalletId: "provider-wallet-1",
              baseAddress,
              aelfAddress: `ELF_${baseAddress}_AELF`,
              tdvvAddress: `ELF_${baseAddress}_tDVV`,
              storageRef: "portkey-eoa://wallets/provider-wallet-1"
            };
          }

          if (invocation.request.operation === "getBalance") {
            return {
              chainId: invocation.request.payload.chainId,
              address: invocation.request.payload.address,
              symbol: invocation.request.payload.symbol,
              rawAmount: "125000000",
              decimals: 8
            };
          }

          throw new Error("Unexpected runtime bridge operation");
        }
      }
    });
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      walletRepository,
      auditService: createInMemoryAuditService(),
      portkeyEoaProvider: provider
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("creates, lists, and gets EOA wallets by Nyx identity owner without leaking provider secrets", async () => {
    const createResponse = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Alice primary",
        idempotencyKey: "alice-primary-wallet-001"
      }
    });
    const created = createResponse.json();

    expect(createResponse.statusCode).toBe(201);
    expect(createResponse.headers["x-trace-id"]).toBeDefined();
    expect(created).toMatchObject({
      walletType: "EOA",
      label: "Alice primary",
      baseAddress,
      addresses: {
        AELF: `ELF_${baseAddress}_AELF`,
        tDVV: `ELF_${baseAddress}_tDVV`
      },
      active: true,
      secretExported: false
    });
    expect(created.walletId).toMatch(/^wlt_/u);

    const aliceListResponse = await app.inject({ method: "GET", url: "/wallets", headers: aliceHeaders });
    const bobListResponse = await app.inject({ method: "GET", url: "/wallets", headers: bobHeaders });
    const getResponse = await app.inject({
      method: "GET",
      url: `/wallets/${created.walletId}`,
      headers: aliceHeaders
    });

    expect(aliceListResponse.statusCode).toBe(200);
    expect(aliceListResponse.json()).toEqual([created]);
    expect(bobListResponse.statusCode).toBe(200);
    expect(bobListResponse.json()).toEqual([]);
    expect(getResponse.statusCode).toBe(200);
    expect(getResponse.json()).toEqual(created);

    const persisted = await walletRepository.getByOwner("nyx_alice", created.walletId);
    expect(persisted).toMatchObject({
      ownerNyxUserId: "nyx_alice",
      storageRef: "portkey-eoa://wallets/provider-wallet-1"
    });
    expect(JSON.stringify({ created, list: aliceListResponse.json(), get: getResponse.json(), persisted })).not.toContain(
      "provider-wallet-private-material"
    );
    expect(bridgeOperations).toEqual(["createWallet"]);
  });

  it("sets the active wallet owner-scoped and records medium-risk audit metadata", async () => {
    const firstResponse = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Alice first",
        idempotencyKey: "alice-first-wallet-001"
      }
    });
    const secondResponse = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Alice second",
        idempotencyKey: "alice-second-wallet-001"
      }
    });
    const firstWallet = firstResponse.json();
    const secondWallet = secondResponse.json();

    const switchResponse = await app.inject({
      method: "POST",
      url: `/wallets/${secondWallet.walletId}/active`,
      headers: { ...aliceHeaders, "x-trace-id": "trace-active-switch" }
    });
    const bobSwitchResponse = await app.inject({
      method: "POST",
      url: `/wallets/${secondWallet.walletId}/active`,
      headers: { ...bobHeaders, "x-trace-id": "trace-active-bob" }
    });
    const listResponse = await app.inject({ method: "GET", url: "/wallets", headers: aliceHeaders });
    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events?operationId=setAelfActiveWallet",
      headers: adminHeaders
    });

    expect(switchResponse.statusCode).toBe(200);
    expect(switchResponse.json()).toMatchObject({
      walletId: secondWallet.walletId,
      active: true,
      secretExported: false
    });
    expect(bobSwitchResponse.statusCode).toBe(404);
    expect(bobSwitchResponse.json()).toMatchObject({
      error: {
        code: "WALLET_NOT_FOUND",
        retriable: false
      }
    });
    expect(listResponse.json()).toEqual([
      expect.objectContaining({ walletId: firstWallet.walletId, active: false }),
      expect.objectContaining({ walletId: secondWallet.walletId, active: true })
    ]);
    await expect(walletRepository.getByOwner("nyx_alice", firstWallet.walletId)).resolves.toMatchObject({
      active: false
    });
    await expect(walletRepository.getByOwner("nyx_alice", secondWallet.walletId)).resolves.toMatchObject({
      active: true
    });
    await expect(walletRepository.getByOwner("nyx_bob", secondWallet.walletId)).resolves.toBeUndefined();
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-active-switch",
          operationId: "setAelfActiveWallet",
          walletId: secondWallet.walletId,
          riskLevel: "MEDIUM",
          status: "SUCCESS"
        }),
        expect.objectContaining({
          traceId: "trace-active-bob",
          operationId: "setAelfActiveWallet",
          walletId: secondWallet.walletId,
          riskLevel: "MEDIUM",
          status: "FAILURE",
          errorCode: "WALLET_NOT_FOUND"
        })
      ])
    );
    expect(JSON.stringify({ switchResponse: switchResponse.json(), list: listResponse.json() })).not.toMatch(
      /privateKey|mnemonic|walletPassword|rawKeystore|signature/iu
    );
    expect(bridgeOperations).toEqual(["createWallet", "createWallet"]);
  });

  it("fails closed for CA wallet creation unless CA support is explicitly enabled", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: { ...aliceHeaders, "x-trace-id": "trace-ca-disabled" },
      payload: {
        walletType: "CA",
        label: "Alice CA",
        chainId: "tDVV",
        loginIdentifier: { type: "EMAIL", value: "alice@example.invalid" },
        idempotencyKey: "alice-disabled-ca-wallet-001"
      }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      ok: false,
      traceId: "trace-ca-disabled",
      error: {
        code: "CA_WALLET_DISABLED",
        retriable: false
      }
    });
  });

  it("lists and gets an active provisioned CA wallet as public metadata", async () => {
    await app.close();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      walletRepository,
      policy: loadGatewayPolicyConfig({ PORTKEY_CA_ENABLED: "true" }),
      portkeyEoaProvider: provider
    });
    await app.ready();
    await walletRepository.create({
      id: "wlt_ca_public_1",
      ownerNyxUserId: "nyx_alice",
      walletType: "CA",
      label: "Alice CA",
      baseAddress,
      aelfAddress: `ELF_${baseAddress}_AELF`,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      caHash: "ca_hash_public_1",
      caAddress: `ELF_${baseAddress}_AELF`,
      storageRef: "portkey-ca://wallets/ca-public-1",
      active: true
    });
    const listResponse = await app.inject({ method: "GET", url: "/wallets", headers: aliceHeaders });
    const created = listResponse.json()[0];
    expect(created).toMatchObject({
      walletType: "CA",
      label: "Alice CA",
      baseAddress,
      addresses: {
        AELF: `ELF_${baseAddress}_AELF`,
        tDVV: `ELF_${baseAddress}_tDVV`
      },
      caHash: "ca_hash_public_1",
      caAddress: `ELF_${baseAddress}_AELF`,
      active: true,
      secretExported: false
    });

    const getResponse = await app.inject({
      method: "GET",
      url: `/wallets/${created.walletId}`,
      headers: aliceHeaders
    });
    const persisted = await walletRepository.getByOwner("nyx_alice", created.walletId);

    expect(listResponse.json()).toEqual([created]);
    expect(getResponse.json()).toEqual(created);
    expect(persisted).toMatchObject({
      walletType: "CA",
      caHash: "ca_hash_public_1",
      caAddress: `ELF_${baseAddress}_AELF`,
      storageRef: "portkey-ca://wallets/ca-public-1"
    });
    expect(JSON.stringify({ created, persisted })).not.toMatch(/privateKey|managerKey|guardianSecret|rawKeystore/iu);
  });

  it("queries ELF balance by walletId or address with exact human and raw amounts", async () => {
    const createResponse = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: { label: "Balance wallet", idempotencyKey: "balance-wallet-create-001" }
    });
    const wallet = createResponse.json();

    const byWalletResponse = await app.inject({
      method: "GET",
      url: `/balances?walletId=${wallet.walletId}&chainId=AELF&symbol=ELF`,
      headers: aliceHeaders
    });
    const byAddressResponse = await app.inject({
      method: "GET",
      url: `/balances?address=${encodeURIComponent(`ELF_${baseAddress}_AELF`)}&chainId=AELF&symbol=ELF`,
      headers: aliceHeaders
    });

    expect(byWalletResponse.statusCode).toBe(200);
    expect(byWalletResponse.json()).toEqual({
      chainId: "AELF",
      address: `ELF_${baseAddress}_AELF`,
      symbol: "ELF",
      amount: "1.25",
      rawAmount: "125000000",
      decimals: 8
    });
    expect(byAddressResponse.statusCode).toBe(200);
    expect(byAddressResponse.json()).toEqual(byWalletResponse.json());
    expect(bridgeOperations).toEqual(["createWallet", "getBalance", "getBalance"]);
  });

  it("reads a public ELF balance without a signer credential or worker socket", async () => {
    await app.close();
    const signerCalls: string[] = [];
    const multiTokenContract = `ELF_${"C".repeat(48)}_AELF`;
    const contractCalls: ContractViewProviderInput[] = [];
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      walletRepository,
      auditService: createInMemoryAuditService(),
      domainProviderConfig: loadDomainProviderConfig({
        EFOREST_PROVIDER_ENABLED: "true",
        EFOREST_API_BASE_URL: "https://forest.example/api/",
        EFOREST_AELF_COLLECTION_CONTRACT: `ELF_${"D".repeat(48)}_AELF`,
        EFOREST_AELF_MULTITOKEN_CONTRACT: multiTokenContract,
        EFOREST_AELF_MARKET_CONTRACT: `ELF_${"E".repeat(48)}_AELF`
      }),
      portkeyEoaProvider: {
        async createWallet() {
          signerCalls.push("createWallet");
          throw new Error("signer credential unavailable");
        },
        async getBalance() {
          signerCalls.push("getBalance");
          throw new Error("signer credential unavailable");
        }
      },
      contractViewProvider: {
        async viewContract(input) {
          contractCalls.push(input);
          return { balance: "125000000" };
        }
      }
    });
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: `/balances?address=${encodeURIComponent(`ELF_${baseAddress}_AELF`)}&chainId=AELF&symbol=ELF`,
      headers: aliceHeaders
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      chainId: "AELF",
      address: `ELF_${baseAddress}_AELF`,
      symbol: "ELF",
      amount: "1.25",
      rawAmount: "125000000",
      decimals: 8
    });
    expect(contractCalls).toEqual([{
      chainId: "AELF",
      contractAddress: multiTokenContract,
      methodName: "GetBalance",
      params: { owner: `ELF_${baseAddress}_AELF`, symbol: "ELF" }
    }]);
    expect(signerCalls).toEqual([]);
  });

  it("maps unsupported symbol and provider unavailable failures to typed error envelopes", async () => {
    const unsupportedResponse = await app.inject({
      method: "GET",
      url: `/balances?address=${encodeURIComponent(`ELF_${baseAddress}_AELF`)}&chainId=AELF&symbol=USDT`,
      headers: { ...aliceHeaders, "x-trace-id": "trace-unsupported-symbol" }
    });

    expect(unsupportedResponse.statusCode).toBe(400);
    expect(unsupportedResponse.json()).toMatchObject({
      ok: false,
      traceId: "trace-unsupported-symbol",
      error: {
        code: "UNSUPPORTED_SYMBOL",
        retriable: false
      }
    });

    await app.close();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      walletRepository,
      portkeyEoaProvider: {
        async createWallet() {
          return {
            baseAddress,
            storageRef: "portkey-eoa://wallets/provider-wallet-2"
          };
        },
        async getBalance() {
          throw new Error("upstream offline");
        }
      }
    });
    await app.ready();

    const unavailableResponse = await app.inject({
      method: "GET",
      url: `/balances?address=${encodeURIComponent(`ELF_${baseAddress}_AELF`)}&chainId=AELF`,
      headers: { ...aliceHeaders, "x-trace-id": "trace-provider-unavailable" }
    });

    expect(unavailableResponse.statusCode).toBe(503);
    expect(unavailableResponse.json()).toMatchObject({
      ok: false,
      traceId: "trace-provider-unavailable",
      error: {
        code: "BALANCE_PROVIDER_UNAVAILABLE",
        retriable: true
      }
    });
  });

  it("publishes wallet and balance operationIds for NyxID discovery", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    const document = response.json();

    expect(response.statusCode).toBe(200);
    expect(document.paths["/wallets"].post.operationId).toBe("createAelfWallet");
    expect(document.paths["/wallets"].get.operationId).toBe("listAelfWallets");
    expect(document.paths["/wallets/{walletId}"].get.operationId).toBe("getAelfWallet");
    expect(document.paths["/wallets/{walletId}/active"].post.operationId).toBe("setAelfActiveWallet");
    expect(document.paths["/balances"].get.operationId).toBe("getAelfBalance");
  });
});

function realRuntimeConfig(tempDir: string): EoaRuntimeConfig {
  return {
    providerMode: "real",
    network: "mainnet",
    realModeConfigured: true,
    keystore: {
      network: "mainnet",
      walletDir: join(tempDir, "eoa-wallets"),
      walletContextPath: join(tempDir, "eoa-wallet-context.json"),
      passwordSource: "env:PORTKEY_TEST_WALLET_PASSWORD"
    }
  };
}
