import { describe, expect, it } from "vitest";
import {
  loadEoaRuntimeConfig,
  toSafeEoaRuntimeDiagnostics
} from "../../src/config/eoa-runtime.js";
import { loadRuntimeConfig } from "../../src/config/env.js";

const realModeConfig = {
  EOA_PROVIDER_MODE: "real",
  PORTKEY_EOA_NETWORK: "mainnet",
  PORTKEY_EOA_WALLET_DIR: "/var/lib/aelf-wallet-gateway/eoa-wallets",
  PORTKEY_EOA_WALLET_CONTEXT_PATH: "/var/lib/aelf-wallet-gateway/eoa-wallet-context.json",
  PORTKEY_EOA_WALLET_PASSWORD_SOURCE: "env:PORTKEY_EOA_WALLET_PASSWORD"
} as const;

describe("EOA runtime configuration boundary", () => {
  it("defaults to safe mock mode without local signer material", () => {
    const config = loadEoaRuntimeConfig({});

    expect(config).toEqual({
      providerMode: "mock",
      network: "mainnet",
      realModeConfigured: false
    });
    expect(toSafeEoaRuntimeDiagnostics(config)).toEqual({
      providerMode: "mock",
      network: "mainnet",
      realModeConfigured: false
    });
  });

  it("accepts explicit real mode only with complete local keystore source configuration", () => {
    const config = loadEoaRuntimeConfig(realModeConfig);

    expect(config).toMatchObject({
      providerMode: "real",
      network: "mainnet",
      realModeConfigured: true,
      keystore: {
        walletDir: realModeConfig.PORTKEY_EOA_WALLET_DIR,
        walletContextPath: realModeConfig.PORTKEY_EOA_WALLET_CONTEXT_PATH,
        passwordSource: realModeConfig.PORTKEY_EOA_WALLET_PASSWORD_SOURCE
      }
    });

    const diagnostics = toSafeEoaRuntimeDiagnostics(config);
    const serialized = JSON.stringify(diagnostics);

    expect(diagnostics).toEqual({
      providerMode: "real",
      network: "mainnet",
      realModeConfigured: true
    });
    expect(serialized).not.toContain(realModeConfig.PORTKEY_EOA_WALLET_DIR);
    expect(serialized).not.toContain(realModeConfig.PORTKEY_EOA_WALLET_CONTEXT_PATH);
    expect(serialized).not.toContain(realModeConfig.PORTKEY_EOA_WALLET_PASSWORD_SOURCE);
  });

  it("rejects testnet in real mode because the pinned EOA SDK supports mainnet only", () => {
    expect(() =>
      loadEoaRuntimeConfig({
        ...realModeConfig,
        PORTKEY_EOA_NETWORK: "testnet"
      })
    ).toThrow(/pinned.*mainnet|mainnet.*only/iu);

    expect(loadEoaRuntimeConfig({ PORTKEY_EOA_NETWORK: "testnet" })).toEqual({
      providerMode: "mock",
      network: "testnet",
      realModeConfigured: false
    });
  });

  it("fails closed for real mode when local keystore settings are missing", () => {
    expect(() =>
      loadEoaRuntimeConfig({
        EOA_PROVIDER_MODE: "real"
      })
    ).toThrow(
      /PORTKEY_EOA_WALLET_DIR is required.*PORTKEY_EOA_WALLET_CONTEXT_PATH is required.*PORTKEY_EOA_WALLET_PASSWORD_SOURCE is required/su
    );
  });

  it("rejects unsafe paths and never echoes the supplied password source value", () => {
    const unsafeSource = "literal:super-sensitive-wallet-passphrase";

    expect(() =>
      loadEoaRuntimeConfig({
        ...realModeConfig,
        PORTKEY_EOA_WALLET_DIR: "relative-wallets",
        PORTKEY_EOA_WALLET_PASSWORD_SOURCE: unsafeSource
      })
    ).toThrow(/PORTKEY_EOA_WALLET_DIR must be an absolute path.*PORTKEY_EOA_WALLET_PASSWORD_SOURCE must use env:<ENV_VAR_NAME>/su);

    try {
      loadEoaRuntimeConfig({
        ...realModeConfig,
        PORTKEY_EOA_WALLET_PASSWORD_SOURCE: unsafeSource
      });
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain(unsafeSource);
    }
  });

  it("rejects invalid provider modes before runtime wiring", () => {
    expect(() =>
      loadEoaRuntimeConfig({
        EOA_PROVIDER_MODE: "sdk"
      })
    ).toThrow(/EOA_PROVIDER_MODE/);
  });

  it("enforces production real-mode configuration through the composed runtime config", () => {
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
});
