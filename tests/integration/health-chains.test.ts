import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadGatewayConfig } from "../../src/schemas/common.js";

describe("HTTP integration boundary: health, chain registry, and error envelopes", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const gatewayToken = "test-gateway-token";

  beforeAll(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns localhost gateway health with a response traceId", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-trace-id"]).toEqual(body.traceId);
    expect(body).toMatchObject({
      ok: true,
      service: "aelf-wallet-gateway",
      status: "ok",
      host: "127.0.0.1",
      eoa: {
        providerMode: "mock",
        network: "mainnet",
        realModeConfigured: false
      }
    });
  });

  it("exposes only non-sensitive EOA diagnostics in health", async () => {
    const previousEnv = snapshotEoaEnv();
    process.env.EOA_PROVIDER_MODE = "real";
    process.env.PORTKEY_EOA_NETWORK = "mainnet";
    process.env.PORTKEY_EOA_WALLET_DIR = "/var/lib/aelf-wallet-gateway/eoa-wallets";
    process.env.PORTKEY_EOA_WALLET_CONTEXT_PATH = "/var/lib/aelf-wallet-gateway/eoa-wallet-context.json";
    process.env.PORTKEY_EOA_WALLET_PASSWORD_SOURCE = "env:PORTKEY_EOA_WALLET_PASSWORD";
    const realModeApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      }
    });

    try {
      await realModeApp.ready();
      const response = await realModeApp.inject({ method: "GET", url: "/health" });
      const body = response.json();
      const serialized = JSON.stringify(body);

      expect(response.statusCode).toBe(200);
      expect(body.eoa).toEqual({
        providerMode: "real",
        network: "mainnet",
        realModeConfigured: true
      });
      expect(serialized).not.toContain("/var/lib/aelf-wallet-gateway");
      expect(serialized).not.toContain("PORTKEY_EOA_WALLET_PASSWORD");
    } finally {
      restoreEoaEnv(previousEnv);
      await realModeApp.close();
    }
  });

  it("fails app construction when real-mode health diagnostics would be underconfigured", async () => {
    const previousEnv = snapshotEoaEnv();
    process.env.EOA_PROVIDER_MODE = "real";
    process.env.PORTKEY_EOA_NETWORK = "mainnet";
    delete process.env.PORTKEY_EOA_WALLET_DIR;
    delete process.env.PORTKEY_EOA_WALLET_CONTEXT_PATH;
    delete process.env.PORTKEY_EOA_WALLET_PASSWORD_SOURCE;

    try {
      await expect(
        buildApp({
          config: {
            host: "127.0.0.1",
            port: 8787,
            logLevel: "silent",
            nodeEnv: "test",
            gatewayBearerToken: gatewayToken
          }
        })
      ).rejects.toThrow(/PORTKEY_EOA_WALLET_DIR is required/);
    } finally {
      restoreEoaEnv(previousEnv);
    }
  });

  it("forwards an incoming traceId to the health response", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/health",
      headers: { "x-trace-id": "trace-from-nyxid" }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().traceId).toBe("trace-from-nyxid");
    expect(response.headers["x-trace-id"]).toBe("trace-from-nyxid");
  });

  it("returns the configured aelf chain registry with AELF and tDVV", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/chains",
      headers: { authorization: `Bearer ${gatewayToken}` }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.traceId).toEqual(response.headers["x-trace-id"]);
    expect(body.chains).toEqual([
      {
        chainId: "AELF",
        name: "aelf MainChain",
        network: "mainnet",
        explorer: "AelfScan",
        nativeSymbol: "ELF",
        decimals: 8,
        enabled: true
      },
      {
        chainId: "tDVV",
        name: "aelf Testnet tDVV",
        network: "testnet",
        explorer: "AelfScan",
        nativeSymbol: "ELF",
        decimals: 8,
        enabled: true
      }
    ]);
  });

  it("returns the standard error envelope with traceId for invalid routes", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/not-found",
      headers: { authorization: `Bearer ${gatewayToken}`, "x-trace-id": "trace-error" }
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-error",
      error: {
        code: "NOT_FOUND",
        message: "Route GET:/not-found not found",
        retriable: false
      }
    });
  });
});

const eoaEnvKeys = [
  "EOA_PROVIDER_MODE",
  "PORTKEY_EOA_NETWORK",
  "PORTKEY_EOA_WALLET_DIR",
  "PORTKEY_EOA_WALLET_CONTEXT_PATH",
  "PORTKEY_EOA_WALLET_PASSWORD_SOURCE"
] as const;

type EoaEnvSnapshot = Record<(typeof eoaEnvKeys)[number], string | undefined>;

function snapshotEoaEnv(): EoaEnvSnapshot {
  return Object.fromEntries(eoaEnvKeys.map((key) => [key, process.env[key]])) as EoaEnvSnapshot;
}

function restoreEoaEnv(snapshot: EoaEnvSnapshot): void {
  for (const key of eoaEnvKeys) {
    const value = snapshot[key];
    if (value === undefined) {
      delete process.env[key];
      continue;
    }

    process.env[key] = value;
  }
}

describe("Configuration schema boundary: service defaults and secret hygiene", () => {
  it("defaults to a loopback host and rejects invalid ports", () => {
    expect(loadGatewayConfig({}).host).toBe("127.0.0.1");
    expect(() => loadGatewayConfig({ GATEWAY_PORT: "70000" })).toThrow(/Invalid gateway configuration/);
  });

  it("keeps .env.example free of secret-looking material", () => {
    const envExample = readFileSync(".env.example", "utf8");

    expect(envExample).not.toMatch(/\bprivate[_-]?key\b\s*=/iu);
    expect(envExample).not.toMatch(/\bmnemonic\b\s*=/iu);
    expect(envExample).not.toMatch(/\bwallet[_-]?password\b\s*=/iu);
    expect(envExample).not.toMatch(/\braw[_-]?keystore\b\s*=/iu);
    expect(envExample).not.toMatch(/\bauthorization\b\s*=\s*Bearer\s+\S+/iu);
    expect(envExample).not.toMatch(/\bprovider[_-]?secret\b\s*=/iu);
    expect(envExample).not.toMatch(/\b(?:0x)?[a-f0-9]{64}\b/iu);
  });
});
