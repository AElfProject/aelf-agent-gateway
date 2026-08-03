import { afterEach, describe, expect, it } from "vitest";
import { AelfNodeProviderUnavailableError, type AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import { ExplorerProviderUnavailableError, type AelfScanAdapter } from "../../src/adapters/aelfscan-adapter.js";
import { ContractWriteAdapter } from "../../src/adapters/contract-write-adapter.js";
import { PortkeyCaAdapter } from "../../src/adapters/portkey-ca-adapter.js";
import { buildApp, type BuildAppOptions } from "../../src/app.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import { assertPolicyContractAllowlistRequest, loadGatewayPolicyConfig } from "../../src/config/policy.js";
import type { WalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";

const gatewayToken = "test-gateway-token";
const userHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_ops_user",
  "x-nyxid-agent-id": "agent_ops"
};
const gatewayConfig = {
  host: "127.0.0.1",
  port: 8787,
  logLevel: "silent" as const,
  nodeEnv: "test" as const,
  gatewayBearerToken: gatewayToken
};
const txId = "e".repeat(64);

describe("Operational graceful degradation and extension seams", () => {
  const apps: Awaited<ReturnType<typeof buildApp>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => app.close()));
  });

  it("fails fast when production runtime config omits the local Gateway bearer token", () => {
    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: "production",
        GATEWAY_HOST: "127.0.0.1",
        GATEWAY_PORT: "8787",
        LOG_LEVEL: "info"
      })
    ).toThrow(/GATEWAY_BEARER_TOKEN/);

    expect(loadRuntimeConfig({ NODE_ENV: "development" }).gateway.host).toBe("127.0.0.1");
  });

  it("fails closed when production real EOA mode is missing the local password source", () => {
    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: "production",
        GATEWAY_BEARER_TOKEN: "local-dev-token",
        EOA_PROVIDER_MODE: "real",
        PORTKEY_EOA_NETWORK: "mainnet",
        PORTKEY_EOA_WALLET_DIR: "/var/lib/aelf-wallet-gateway/eoa-wallets",
        PORTKEY_EOA_WALLET_CONTEXT_PATH: "/var/lib/aelf-wallet-gateway/eoa-wallet-context.json"
      })
    ).toThrow(/PORTKEY_EOA_WALLET_PASSWORD_SOURCE is required/);
  });

  it("maps wallet, Explorer, aelf node, and DB outages to retriable typed envelopes without crashing health", async () => {
    const walletApp = await openApp(apps, {
      portkeyEoaProvider: {
        async createWallet() {
          throw new Error("Portkey EOA offline");
        }
      }
    });
    const walletFailure = await walletApp.inject({
      method: "POST",
      url: "/wallets",
      headers: { ...userHeaders, "x-trace-id": "trace-wallet-unavailable" },
      payload: { label: "offline wallet", idempotencyKey: "offline-wallet-create-001" }
    });

    expect(walletFailure.statusCode).toBe(503);
    expect(walletFailure.json()).toMatchObject({
      ok: false,
      traceId: "trace-wallet-unavailable",
      error: {
        code: "WALLET_PROVIDER_UNAVAILABLE",
        retriable: true
      }
    });
    expect((await walletApp.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);

    const explorerAdapter: AelfScanAdapter = {
      search: async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      },
      getAddressDetail: async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      },
      getTransactionDetail: async () => {
        throw new ExplorerProviderUnavailableError("AelfScan provider unavailable");
      }
    };
    const explorerApp = await openApp(apps, { aelfscanAdapter: explorerAdapter });
    const explorerFailure = await explorerApp.inject({
      method: "GET",
      url: `/explorer/search?query=${txId}&chainId=AELF`,
      headers: { ...userHeaders, "x-trace-id": "trace-explorer-unavailable" }
    });

    expect(explorerFailure.statusCode).toBe(503);
    expect(explorerFailure.json()).toMatchObject({
      traceId: "trace-explorer-unavailable",
      error: { code: "EXPLORER_UNAVAILABLE", retriable: true }
    });

    const nodeAdapter: AelfNodeAdapter = {
      getTransactionResult: async () => {
        throw new AelfNodeProviderUnavailableError("aelf node provider unavailable");
      }
    };
    const nodeApp = await openApp(apps, { aelfNodeAdapter: nodeAdapter });
    const nodeFailure = await nodeApp.inject({
      method: "GET",
      url: `/transactions/${txId}?chainId=AELF`,
      headers: { ...userHeaders, "x-trace-id": "trace-node-unavailable" }
    });

    expect(nodeFailure.statusCode).toBe(503);
    expect(nodeFailure.json()).toMatchObject({
      traceId: "trace-node-unavailable",
      error: { code: "AELF_NODE_UNAVAILABLE", retriable: true }
    });

    const dbApp = await openApp(apps, { walletRepository: createUnavailableWalletRepository() });
    const dbFailure = await dbApp.inject({
      method: "GET",
      url: "/wallets",
      headers: { ...userHeaders, "x-trace-id": "trace-db-unavailable" }
    });

    expect(dbFailure.statusCode).toBe(503);
    expect(dbFailure.json()).toEqual({
      ok: false,
      traceId: "trace-db-unavailable",
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "Database unavailable",
        retriable: true
      }
    });
  });

  it("keeps CA and arbitrary contract writes default-off behind explicit policy gates", async () => {
    const disabledPolicy = loadGatewayPolicyConfig({});
    const caAdapter = new PortkeyCaAdapter(disabledPolicy);
    const contractAdapter = new ContractWriteAdapter(disabledPolicy);

    await expect(caAdapter.createWallet({ ownerNyxUserId: "nyx_ops_user" })).rejects.toMatchObject({
      code: "CA_WALLET_DISABLED",
      statusCode: 403,
      retriable: false
    });
    await expect(
      contractAdapter.prepareContractWrite({
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Approve",
        params: {}
      })
    ).rejects.toMatchObject({
      code: "CONTRACT_WRITE_DISABLED",
      statusCode: 403,
      retriable: false
    });

    const allowlistPolicy = loadGatewayPolicyConfig({
      CONTRACT_WRITE_ENABLED: "true",
      CONTRACT_WRITE_ALLOWLIST: "ELF_CONTRACT_ALLOWED_AELF"
    });
    let legacyProviderCalled = false;
    const allowlistAdapter = new ContractWriteAdapter(allowlistPolicy, {
      async prepareContractWrite(input) {
        legacyProviderCalled = true;
        return { ...input, policy: "ALLOWLISTED" };
      }
    });

    await expect(
      allowlistAdapter.prepareContractWrite({
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_BLOCKED_AELF",
        methodName: "Approve",
        params: {}
      })
    ).rejects.toMatchObject({
      code: "CONTRACT_NOT_ALLOWLISTED",
      statusCode: 403,
      retriable: false
    });
    await expect(
      allowlistAdapter.prepareContractWrite({
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Approve",
        params: { amount: "1" }
      })
    ).rejects.toMatchObject({
      code: "CONTRACT_NOT_ALLOWLISTED",
      statusCode: 403,
      retriable: false
    });
    expect(legacyProviderCalled).toBe(false);

    const structuredPolicy = loadGatewayPolicyConfig({
      CONTRACT_WRITE_ENABLED: "true",
      CONTRACT_WRITE_ALLOWLIST: "ELF_CONTRACT_ALLOWED_AELF",
      CONTRACT_ALLOWLIST_JSON: JSON.stringify([
        {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Transfer",
          methodType: "write",
          riskLevel: "HIGH"
        }
      ])
    });
    let structuredProviderCalls = 0;
    const structuredAdapter = new ContractWriteAdapter(structuredPolicy, {
      async prepareContractWrite(input) {
        structuredProviderCalls += 1;
        return { ...input, policy: "ALLOWLISTED" };
      }
    });

    await expect(
      structuredAdapter.prepareContractWrite({
        chainId: "AELF",
        contractAddress: " ELF_CONTRACT_ALLOWED_AELF ",
        methodName: " Transfer ",
        params: { amount: "1" }
      })
    ).resolves.toMatchObject({
      chainId: "AELF",
      contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
      methodName: "Transfer",
      policy: "ALLOWLISTED"
    });
    expect(structuredProviderCalls).toBe(1);

    const approvePolicy = loadGatewayPolicyConfig({
      CONTRACT_WRITE_ENABLED: "true",
      CONTRACT_ALLOWLIST_JSON: JSON.stringify([
        {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Approve",
          methodType: "approve",
          riskLevel: "CRITICAL",
          approveCapRaw: "100"
        }
      ])
    });
    let approveProviderCalled = false;
    const approveAdapter = new ContractWriteAdapter(approvePolicy, {
      async prepareContractWrite(input) {
        approveProviderCalled = true;
        return { ...input, policy: "ALLOWLISTED" };
      }
    });

    await expect(
      approveAdapter.prepareContractWrite({
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Approve",
        params: { amount: "101" }
      })
    ).rejects.toMatchObject({
      code: "APPROVE_CAP_EXCEEDED",
      statusCode: 403,
      retriable: false
    });
    expect(approveProviderCalled).toBe(false);
  });

  it("fails closed for malformed or non-matching structured contract allowlist policy", () => {
    expect(() =>
      loadGatewayPolicyConfig({
        CONTRACT_ALLOWLIST_JSON: "{malformed"
      })
    ).toThrow(/Invalid gateway policy configuration: CONTRACT_ALLOWLIST_JSON: malformed JSON/u);

    const policy = loadGatewayPolicyConfig({
      CONTRACT_ALLOWLIST_JSON: JSON.stringify([
        {
          chainId: "AELF",
          contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
          methodName: "Approve",
          methodType: "approve",
          riskLevel: "CRITICAL",
          approveCapRaw: "100"
        }
      ])
    });

    expect(() =>
      assertPolicyContractAllowlistRequest(policy, {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Transfer",
        methodType: "write",
        params: { amount: "1" }
      })
    ).toThrow(/Contract method is not allowlisted/u);
    expect(() =>
      assertPolicyContractAllowlistRequest(policy, {
        chainId: "AELF",
        contractAddress: "ELF_CONTRACT_ALLOWED_AELF",
        methodName: "Approve",
        methodType: "approve",
        params: { amount: "101" }
      })
    ).toThrow(/Approve cap exceeded/u);
  });
});

async function openApp(apps: Awaited<ReturnType<typeof buildApp>>[], options: BuildAppOptions) {
  const app = await buildApp({
    config: gatewayConfig,
    ...options
  });
  await app.ready();
  apps.push(app);
  return app;
}

function createUnavailableWalletRepository(): WalletProfileRepository {
  const unavailable = Object.assign(new Error("sqlite database is locked"), { code: "SQLITE_BUSY" });

  return {
    async create() {
      throw unavailable;
    },
    async listByOwner() {
      throw unavailable;
    },
    async getByOwner() {
      throw unavailable;
    },
    async setActive() {
      throw unavailable;
    }
  };
}
