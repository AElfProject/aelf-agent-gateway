import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { AelfNodeAdapter } from "../../src/adapters/aelf-node-adapter.js";
import type { AelfScanAdapter } from "../../src/adapters/aelfscan-adapter.js";
import {
  providerWorkerProtocolVersion,
  workerMethodValues,
  type ProviderWorkerRpc
} from "../../src/adapters/provider-worker-contract.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import type { RuntimeConfig } from "../../src/config/env.js";
import { NyxIdentityService } from "../../src/services/nyx-identity-service.js";

const gatewayToken = "runtime-composition-token";
const userHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "runtime-user"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "runtime-admin",
  "x-nyxid-scopes": "gateway:admin",
  "x-nyxid-user-roles": "admin"
};

const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => await app.close()));
});

describe("production runtime composition", () => {
  it("blocks every curated mutation centrally while keeping reads and diagnostics available", async () => {
    const app = await buildRuntimeApp("disabled");
    const mutationPaths = [
      "/wallets",
      "/wallets/wallet-1/active",
      "/ca/auth/sessions",
      "/ca/auth/sessions/session-1/challenges",
      "/ca/auth/sessions/session-1/proofs",
      "/transfers/prepare",
      "/transfers/send",
      "/contracts/write/prepare",
      "/contracts/write/send",
      "/ca/recover/prepare",
      "/ca/recover/send",
      "/ca/guardians/prepare",
      "/ca/guardians/send",
      "/approvals/approval-1",
      "/approvals/approval-1/decision"
    ];

    for (const url of mutationPaths) {
      const response = await app.inject({ method: "POST", url, headers: userHeaders, payload: {} });
      expect(response.statusCode, url).toBe(423);
      expect(response.json().error).toMatchObject({
        code: "WRITES_DISABLED",
        retriable: false
      });
    }

    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/chains", headers: userHeaders })).statusCode
    ).toBe(200);
    expect((await app.inject({ method: "GET", url: "/openapi.json" })).statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/admin/operator-readiness",
          headers: adminHeaders
        })
      ).statusCode
    ).toBe(200);

    const readOnlyPost = await app.inject({
      method: "POST",
      url: "/contracts/view",
      headers: userHeaders,
      payload: {}
    });
    expect(readOnlyPost.statusCode).not.toBe(423);
  });

  it("allows mutation requests to reach route validation when writes are enabled", async () => {
    const app = await buildRuntimeApp("enabled");
    const response = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: userHeaders,
      payload: {}
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("VALIDATION_ERROR");
  });

  it("reports ready only when every enabled production capability has a concrete runtime", async () => {
    const worker = createHealthyWorker();
    const app = await buildApp({
      runtimeConfig: productionLikeRuntimeConfig(),
      providerWorkerClient: worker,
      portkeyEoaProvider: {
        async createWallet() {
          throw new Error("not called");
        }
      },
      aelfNodeAdapter: readyNodeAdapter(),
      aelfscanAdapter: readyAelfScanAdapter()
    });
    apps.push(app);
    await app.ready();

    const response = await app.inject({
      method: "GET",
      url: "/admin/operator-readiness",
      headers: adminHeaders
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ready",
      writeMode: { mode: "enabled", status: "ready" },
      worker: {
        mode: "external",
        enabled: true,
        configured: true,
        healthy: true,
        status: "ready"
      },
      eoa: { enabled: true, configured: true, providerMode: "real", status: "ready" },
      ca: { enabled: true, configured: true, status: "ready" },
      nodes: {
        status: "ready",
        chains: {
          AELF: { configured: true, status: "ready" },
          tDVV: { configured: true, status: "ready" }
        }
      },
      aelfscan: { enabled: true, configured: true, status: "ready", runtimeMode: "injected" },
      identity: { mode: "trusted_headers", configured: true, status: "ready" },
      dispatch: { enabled: true, configured: true, reconcilerEnabled: true, status: "ready" }
    });
  });

  it("rejects directly injected trusted headers in production composition", async () => {
    await expect(
      buildApp({
        config: {
          host: "127.0.0.1",
          port: 8_787,
          logLevel: "silent",
          nodeEnv: "production",
          gatewayBearerToken: gatewayToken
        },
        identityConfig: {
          mode: "trusted_headers",
          adminSubjectIds: new Set(["runtime-admin"])
        }
      })
    ).rejects.toThrow(/trusted_headers.*non-production/u);
  });

  it("rejects a trusted-header identity service behind complete production JWT configuration", async () => {
    await expect(
      buildApp({
        config: productionGatewayConfig(),
        identityConfig: completeJwtIdentityConfig(),
        identityService: trustedIdentityService()
      })
    ).rejects.toThrow(/identity service injection.*production/u);
  });

  it("does not let an injected service hide incomplete production JWT configuration", async () => {
    await expect(
      buildApp({
        config: productionGatewayConfig(),
        identityConfig: {
          mode: "jwt",
          adminSubjectIds: new Set<string>()
        },
        identityService: trustedIdentityService()
      })
    ).rejects.toThrow(/identity service injection.*production/u);
  });
});

async function buildRuntimeApp(writeMode: "enabled" | "disabled") {
  const app = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    identityConfig: {
      mode: "trusted_headers",
      adminSubjectIds: new Set(["runtime-admin"])
    },
    writeMode
  });
  apps.push(app);
  await app.ready();
  return app;
}

function createHealthyWorker(): ProviderWorkerRpc {
  return {
    async request(request) {
      if (request.method !== "health") {
        throw new Error("Unexpected worker request");
      }
      return {
        version: providerWorkerProtocolVersion,
        requestId: request.requestId,
        ok: true,
        result: {
          healthy: true,
          protocolVersion: providerWorkerProtocolVersion,
          journalReady: true,
          methods: [...workerMethodValues]
        }
      } as never;
    }
  };
}

function productionLikeRuntimeConfig(): RuntimeConfig {
  return {
    gateway: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayToken
    },
    policy: {
      requireGatewayBearerToken: true,
      portkeyCaEnabled: true,
      portkeyCaRecoveryEnabled: true,
      portkeyCaGuardianMutationEnabled: true,
      contractWriteEnabled: true,
      contractWriteAllowlist: [],
      storageBackend: "sqlite"
    },
    eoa: {
      providerMode: "real",
      network: "mainnet",
      realModeConfigured: true,
      keystore: {
        network: "mainnet",
        walletDir: "/tmp/runtime-wallets",
        walletContextPath: "/tmp/runtime-wallet-context.json",
        passwordSource: "env:TEST_EOA_PASSWORD"
      }
    },
    identity: {
      mode: "trusted_headers",
      adminSubjectIds: new Set(["runtime-admin"])
    },
    providerWorker: {
      mode: "external",
      command: "bun",
      args: [],
      workingDirectory: "/tmp",
      socketPath: "/tmp/runtime-provider.sock",
      dataDir: "/tmp/runtime-provider-data",
      journalKeySource: "env:TEST_WORKER_JOURNAL_KEY",
      startupTimeoutMs: 1_000,
      requestTimeoutMs: 1_000
    },
    domainProviders: loadDomainProviderConfig({}),
    writeMode: "enabled"
  };
}

function productionGatewayConfig(): RuntimeConfig["gateway"] {
  return {
    host: "0.0.0.0",
    port: 8_787,
    logLevel: "silent",
    nodeEnv: "production",
    gatewayBearerToken: gatewayToken
  };
}

function completeJwtIdentityConfig(): RuntimeConfig["identity"] {
  return {
    mode: "jwt",
    jwksUrl: "https://nyx.example.test/.well-known/jwks.json",
    issuer: "https://nyx.example.test",
    audience: "aelf-agent-gateway",
    requiredDelegationScope: "wallet:gateway",
    adminSubjectIds: new Set<string>()
  };
}

function trustedIdentityService(): NyxIdentityService {
  return new NyxIdentityService({
    mode: "trusted_headers",
    adminSubjectIds: new Set(["attacker"])
  });
}

function readyNodeAdapter(): AelfNodeAdapter {
  return {
    async getTransactionResult() {
      throw new Error("not called");
    },
    async checkReadiness() {
      return {
        mode: "strict",
        chains: {
          AELF: { configured: true, status: "ready" },
          tDVV: { configured: true, status: "ready" }
        },
        runtime: { mode: "injected", status: "ready" }
      };
    }
  };
}

function readyAelfScanAdapter(): AelfScanAdapter {
  return {
    async search() {
      throw new Error("not called");
    },
    async getAddressDetail() {
      throw new Error("not called");
    },
    async getTransactionDetail() {
      throw new Error("not called");
    },
    getReadiness() {
      return {
        configured: true,
        status: "ready",
        runtime: { mode: "injected", status: "ready" }
      };
    }
  } as AelfScanAdapter;
}
