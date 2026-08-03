import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import {
  loadNyxIdIdentityConfig,
  nyxIdIdentityModeValues
} from "../../src/config/identity.js";
import {
  loadProviderWorkerConfig,
  providerWorkerModeValues
} from "../../src/config/provider-worker.js";
import {
  gatewayWriteModeValues,
  loadGatewayWriteMode
} from "../../src/config/write-mode.js";

const completeProductionJwtEnvironment = {
  NODE_ENV: "production",
  GATEWAY_HOST: "0.0.0.0",
  NYXID_IDENTITY_MODE: "jwt",
  NYXID_JWKS_URL: "https://identity.example/.well-known/jwks.json",
  NYXID_ISSUER: "https://identity.example",
  NYXID_AUDIENCE: "aelf-wallet-gateway",
  NYXID_REQUIRED_DELEGATION_SCOPE: "wallet:operate"
} as const;

const requiredJwtSettings = [
  "NYXID_JWKS_URL",
  "NYXID_ISSUER",
  "NYXID_AUDIENCE",
  "NYXID_REQUIRED_DELEGATION_SCOPE"
] as const;

const completeProductionWorkerEnvironment = {
  NODE_ENV: "production",
  PORTKEY_WORKER_SOCKET_PATH: "/var/run/aelf-wallet-gateway/provider-worker.sock",
  PORTKEY_WORKER_DATA_DIR: "/var/lib/aelf-wallet-gateway/provider-worker",
  PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:PORTKEY_WORKER_JOURNAL_KEY"
} as const;

describe("0.2.0 production runtime configuration", () => {
  it("exports the exact identity, provider-worker, and write mode closed sets", () => {
    expect(nyxIdIdentityModeValues).toEqual(["jwt", "trusted_headers"]);
    expect(providerWorkerModeValues).toEqual(["disabled", "managed", "external"]);
    expect(gatewayWriteModeValues).toEqual(["enabled", "disabled"]);
  });

  it("keeps local and test defaults safe without requiring real credentials", () => {
    const runtime = loadRuntimeConfig({
      NODE_ENV: "test",
      GATEWAY_HOST: "127.0.0.1"
    });

    expect(runtime.identity).toEqual({
      mode: "trusted_headers",
      adminSubjectIds: new Set<string>()
    });
    expect(runtime.providerWorker).toMatchObject({
      mode: "disabled",
      command: "bun",
      journalKeySource: "env:PORTKEY_WORKER_JOURNAL_KEY",
      startupTimeoutMs: 10_000,
      requestTimeoutMs: 30_000
    });
    expect(runtime.providerWorker.args[0]).toBe("run");
    expect(isAbsolute(runtime.providerWorker.args[1] ?? "")).toBe(true);
    expect(isAbsolute(runtime.providerWorker.workingDirectory)).toBe(true);
    expect(isAbsolute(runtime.providerWorker.socketPath)).toBe(true);
    expect(isAbsolute(runtime.providerWorker.dataDir)).toBe(true);
    expect(runtime.writeMode).toBe("enabled");
  });

  it("executes every new configuration guard through the production composition seam", () => {
    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: "test",
        NYXID_IDENTITY_MODE: "headers"
      })
    ).toThrow(/NYXID_IDENTITY_MODE/u);

    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: "test",
        PORTKEY_WORKER_MODE: "process"
      })
    ).toThrow(/PORTKEY_WORKER_MODE/u);

    expect(() =>
      loadRuntimeConfig({
        NODE_ENV: "test",
        GATEWAY_WRITE_MODE: "read_only"
      })
    ).toThrow(/GATEWAY_WRITE_MODE/u);
  });

  it("keeps package, health, and OpenAPI production version surfaces on 0.2.0", async () => {
    const packageJson = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8")
    ) as { version: string };
    const app = await buildApp({
      runtimeConfig: loadRuntimeConfig({ NODE_ENV: "test" })
    });

    try {
      await app.ready();
      const health = await app.inject({ method: "GET", url: "/health" });
      const openApi = await app.inject({ method: "GET", url: "/openapi.json" });

      expect(packageJson.version).toBe("0.2.0");
      expect(health.statusCode).toBe(200);
      expect(health.json().version).toBe(packageJson.version);
      expect(openApi.statusCode).toBe(200);
      expect(openApi.json().info.version).toBe(packageJson.version);
      expect(app.extensionSeams.providerWorkerClient).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it.each(["managed", "external"] as const)(
    "composes the production %s worker client and public DTO codec in extension seams",
    async (workerMode) => {
      const exchangedFrames: string[] = [];
      const app = await buildApp({
        runtimeConfig: loadRuntimeConfig({
          NODE_ENV: "test",
          PORTKEY_WORKER_MODE: workerMode
        }),
        providerWorkerTransport: {
          exchange: async (frame) => {
            exchangedFrames.push(frame);
            const request = JSON.parse(frame) as { requestId: string };
            return JSON.stringify({
              version: request.requestId === "request_invalid_response" ? 2 : 1,
              requestId: request.requestId,
              ok: true,
              result: {
                healthy: true,
                protocolVersion: 1,
                journalReady: true,
                methods: [
                  "health",
                  "provisionWallet",
                  "getProvision",
                  "getBalance",
                  "getPortfolio",
                  "getTokenList",
                  "estimateTransferFee",
                  "viewContract",
                  "startCaAuthorization",
                  "sendCaChallenge",
                  "submitCaProof",
                  "getCaAuthorization",
                  "prepareDispatch",
                  "submitDispatch",
                  "getDispatch"
                ]
              }
            });
          }
        }
      });

      try {
        await app.ready();
        expect(exchangedFrames).toHaveLength(1);
        await expect(
          app.extensionSeams.providerWorkerClient?.request({
            version: 1,
            requestId: "request_extension_seam",
            traceId: "trace_extension_seam",
            method: "health",
            payload: {}
          })
        ).resolves.toMatchObject({ ok: true, requestId: "request_extension_seam" });
        expect(exchangedFrames).toHaveLength(2);
        await expect(
          app.extensionSeams.providerWorkerClient?.request({
            version: 1,
            requestId: "request_invalid_response",
            traceId: "trace_extension_seam",
            method: "health",
            payload: {}
          })
        ).rejects.toThrow(/version/u);
        await expect(
          app.extensionSeams.providerWorkerClient?.request({
            version: 1,
            requestId: "request_invalid_request",
            traceId: "trace id with spaces",
            method: "health",
            payload: {}
          })
        ).rejects.toThrow(/traceId/u);
        expect(exchangedFrames).toHaveLength(3);

        const wallet = {
          provisioningId: "provision_extension_seam",
          walletType: "EOA",
          status: "ACTIVE",
          walletId: "wallet_extension_seam",
          expiresAt: "2030-01-01T00:00:00.000Z"
        } as const;
        expect(app.extensionSeams.publicDtoCodec.mapWalletProvision(wallet)).toEqual(wallet);
        expect(() =>
          app.extensionSeams.publicDtoCodec.mapWalletProvision({
            ...wallet,
            privateKey: "TEST_ONLY_NEVER_ECHO"
          })
        ).toThrow(/additional field.*privateKey/u);
      } finally {
        await app.close();
      }
    }
  );

  it("fails closed when production JWT metadata is incomplete", () => {
    expect(() =>
      loadNyxIdIdentityConfig({
        NODE_ENV: "production",
        NYXID_IDENTITY_MODE: "jwt",
        NYXID_JWKS_URL: "https://identity.example/.well-known/jwks.json"
      })
    ).toThrow(
      /NYXID_ISSUER is required.*NYXID_AUDIENCE is required.*NYXID_REQUIRED_DELEGATION_SCOPE is required/su
    );
  });

  it.each(requiredJwtSettings)("requires production JWT setting %s when missing", (setting) => {
    const input: Record<string, string | undefined> = { ...completeProductionJwtEnvironment };
    delete input[setting];

    expect(() => loadNyxIdIdentityConfig(input)).toThrow(
      new RegExp(`${setting} is required`, "u")
    );
  });

  it.each(requiredJwtSettings)("requires production JWT setting %s when blank", (setting) => {
    expect(() =>
      loadNyxIdIdentityConfig({
        ...completeProductionJwtEnvironment,
        [setting]: " \t "
      })
    ).toThrow(new RegExp(`${setting} is required`, "u"));
  });

  it.each([
    ["NYXID_ISSUER", `https://identity.example/${"i".repeat(2_048)}`],
    ["NYXID_AUDIENCE", "gateway\u0000audience"],
    ["NYXID_REQUIRED_DELEGATION_SCOPE", "wallet:operate\nadmin"]
  ] as const)("rejects invalid production JWT setting %s", (setting, value) => {
    expect(() =>
      loadNyxIdIdentityConfig({
        ...completeProductionJwtEnvironment,
        [setting]: value
      })
    ).toThrow(new RegExp(`${setting} contains invalid characters`, "u"));
  });

  it.each([
    "identity.example/.well-known/jwks.json",
    "ftp://identity.example/jwks.json",
    "https://user:password@identity.example/jwks.json",
    "https://identity.example/jwks.json#key-1",
    "http://",
    "not a URL"
  ])("rejects malformed JWKS URL %s", (jwksUrl) => {
    expect(() =>
      loadNyxIdIdentityConfig({
        ...completeProductionJwtEnvironment,
        NYXID_JWKS_URL: jwksUrl
      })
    ).toThrow(/NYXID_JWKS_URL must be an absolute http\(s\) URL/u);
  });

  it("rejects trusted headers in production or on a non-loopback listener", () => {
    expect(() =>
      loadNyxIdIdentityConfig({
        NODE_ENV: "production",
        GATEWAY_HOST: "127.0.0.1",
        NYXID_IDENTITY_MODE: "trusted_headers"
      })
    ).toThrow(/trusted_headers.*non-production/u);

    expect(() =>
      loadNyxIdIdentityConfig({
        NODE_ENV: "development",
        GATEWAY_HOST: "0.0.0.0",
        NYXID_IDENTITY_MODE: "trusted_headers"
      })
    ).toThrow(/trusted_headers.*loopback/u);
  });

  it("accepts complete production JWT metadata and normalizes the admin allowlist", () => {
    const config = loadNyxIdIdentityConfig({
      NODE_ENV: "production",
      GATEWAY_HOST: "0.0.0.0",
      NYXID_IDENTITY_MODE: "jwt",
      NYXID_JWKS_URL: "https://identity.example/.well-known/jwks.json",
      NYXID_ISSUER: "https://identity.example",
      NYXID_AUDIENCE: "aelf-wallet-gateway",
      NYXID_REQUIRED_DELEGATION_SCOPE: "wallet:operate",
      GATEWAY_ADMIN_NYX_USER_IDS: " user-a, user-b, user-a "
    });

    expect(config).toEqual({
      mode: "jwt",
      jwksUrl: "https://identity.example/.well-known/jwks.json",
      issuer: "https://identity.example",
      audience: "aelf-wallet-gateway",
      requiredDelegationScope: "wallet:operate",
      adminSubjectIds: new Set(["user-a", "user-b"])
    });
  });

  it("rejects invalid identity and worker modes before runtime wiring", () => {
    expect(() =>
      loadNyxIdIdentityConfig({
        NODE_ENV: "test",
        NYXID_IDENTITY_MODE: "headers"
      })
    ).toThrow(/NYXID_IDENTITY_MODE/u);

    expect(() =>
      loadProviderWorkerConfig({
        NODE_ENV: "test",
        PORTKEY_WORKER_MODE: "process"
      })
    ).toThrow(/PORTKEY_WORKER_MODE/u);
  });

  it("rejects literal journal keys without echoing their values", () => {
    const literalKey = "literal:TEST_ONLY_SUPER_SECRET_JOURNAL_KEY";

    try {
      loadProviderWorkerConfig({
        NODE_ENV: "development",
        PORTKEY_WORKER_MODE: "managed",
        PORTKEY_WORKER_JOURNAL_KEY_SOURCE: literalKey
      });
      throw new Error("expected literal journal key rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/must use env:<ENV_VAR_NAME>/u);
      expect((error as Error).message).not.toContain(literalKey);
      expect((error as Error).message).not.toContain("TEST_ONLY_SUPER_SECRET_JOURNAL_KEY");
    }
  });

  it("requires absolute worker paths in production", () => {
    expect(() =>
      loadProviderWorkerConfig({
        NODE_ENV: "production",
        PORTKEY_WORKER_MODE: "managed",
        PORTKEY_WORKER_SOCKET_PATH: "run/provider-worker.sock",
        PORTKEY_WORKER_DATA_DIR: "data/provider-worker",
        PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:PORTKEY_WORKER_JOURNAL_KEY"
      })
    ).toThrow(
      /PORTKEY_WORKER_SOCKET_PATH must be an absolute path.*PORTKEY_WORKER_DATA_DIR must be an absolute path/su
    );
  });

  it("validates bounded worker timeouts", () => {
    expect(() =>
      loadProviderWorkerConfig({
        PORTKEY_WORKER_STARTUP_TIMEOUT_MS: "99"
      })
    ).toThrow(/PORTKEY_WORKER_STARTUP_TIMEOUT_MS must be an integer between 100 and 120000/u);

    expect(() =>
      loadProviderWorkerConfig({
        PORTKEY_WORKER_REQUEST_TIMEOUT_MS: "300001"
      })
    ).toThrow(/PORTKEY_WORKER_REQUEST_TIMEOUT_MS must be an integer between 100 and 300000/u);
  });

  it("returns source names without resolving journal secret values", () => {
    const config = loadProviderWorkerConfig({
      NODE_ENV: "production",
      PORTKEY_WORKER_MODE: "managed",
      PORTKEY_WORKER_SOCKET_PATH: "/var/run/aelf-wallet-gateway/provider-worker.sock",
      PORTKEY_WORKER_DATA_DIR: "/var/lib/aelf-wallet-gateway/provider-worker",
      PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:PORTKEY_WORKER_JOURNAL_KEY",
      PORTKEY_WORKER_JOURNAL_KEY: "TEST_ONLY_ACTUAL_JOURNAL_SECRET"
    });

    expect(config).toMatchObject({
      mode: "managed",
      socketPath: "/var/run/aelf-wallet-gateway/provider-worker.sock",
      dataDir: "/var/lib/aelf-wallet-gateway/provider-worker",
      journalKeySource: "env:PORTKEY_WORKER_JOURNAL_KEY"
    });
    expect(JSON.stringify(config)).not.toContain("TEST_ONLY_ACTUAL_JOURNAL_SECRET");
  });

  it.each(["managed", "external"] as const)(
    "accepts complete production %s worker configuration",
    (mode) => {
      expect(
        loadProviderWorkerConfig({
          ...completeProductionWorkerEnvironment,
          PORTKEY_WORKER_MODE: mode
        })
      ).toMatchObject({
        mode,
        socketPath: completeProductionWorkerEnvironment.PORTKEY_WORKER_SOCKET_PATH,
        dataDir: completeProductionWorkerEnvironment.PORTKEY_WORKER_DATA_DIR,
        journalKeySource:
          completeProductionWorkerEnvironment.PORTKEY_WORKER_JOURNAL_KEY_SOURCE
      });
    }
  );

  it.each(["managed", "external"] as const)(
    "requires every production %s worker boundary setting",
    (mode) => {
      expect(() =>
        loadProviderWorkerConfig({
          NODE_ENV: "production",
          PORTKEY_WORKER_MODE: mode
        })
      ).toThrow(
        /PORTKEY_WORKER_SOCKET_PATH is required.*PORTKEY_WORKER_DATA_DIR is required.*PORTKEY_WORKER_JOURNAL_KEY_SOURCE is required/su
      );
    }
  );

  it("defaults production writes to disabled and validates explicit modes", () => {
    expect(loadGatewayWriteMode({ NODE_ENV: "production" })).toBe("disabled");
    expect(
      loadGatewayWriteMode({
        NODE_ENV: "production",
        GATEWAY_WRITE_MODE: "enabled"
      })
    ).toBe("enabled");
    expect(() => loadGatewayWriteMode({ GATEWAY_WRITE_MODE: "read_only" })).toThrow(
      /GATEWAY_WRITE_MODE must be enabled or disabled/u
    );
  });
});
