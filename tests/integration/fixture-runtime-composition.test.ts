import { describe, expect, it } from "vitest";
import type { AwakenReadSdk } from "../../src/adapters/awaken-adapter.js";
import {
  buildApp,
  composeFixtureCandidateRuntime,
  composeFixtureCandidateServices
} from "../../src/app.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import {
  createDisabledFixtureCandidateConfig
} from "../../src/config/fixture-closure.js";

describe("fixture candidate production composition", () => {
  it("derives an isolated LOCAL/no-Mobile runtime without mutating the normal Gateway config", () => {
    const normal = loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/fixture-candidate-home" });
    const original = structuredClone(normal);
    const composition = composeFixtureCandidateRuntime(
      normal,
      createDisabledFixtureCandidateConfig()
    );

    expect(normal).toEqual(original);
    expect(composition.state).toEqual({
      mode: "PREFLIGHT_ONLY",
      writeMode: "disabled",
      approvalProvider: "LOCAL",
      mobileDeliveryCount: 0,
      enabledDomains: [],
      fixtureOperations: {
        daoCreateWriteEnabled: false,
        nftSeedQuoteEnabled: false,
        nftSeedWriteEnabled: false
      }
    });
    expect(composition.runtimeConfig.writeMode).toBe("disabled");
    expect(composition.runtimeConfig.approval.provider).toBe("LOCAL");
    expect(composition.runtimeConfig.fixtureOperations).toMatchObject({
      daoCreateWriteEnabled: false,
      nftSeedQuoteEnabled: false,
      nftSeedWriteEnabled: false
    });
    expect(composition.runtimeConfig.domainProviders.awaken.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.awaken.chains.tDVV.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.tomorrowDao.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.tomorrowDao.chains.tDVV.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.chains.tDVV.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.token?.chains.AELF.writeEnabled).toBe(false);
    expect(composition.runtimeConfig.domainProviders.eforest.token?.chains.tDVV.writeEnabled).toBe(false);
  });

  it("fails closed when a candidate attempts to start with writes, NYXID, Mobile, or a domain enabled", () => {
    const config = createDisabledFixtureCandidateConfig();
    for (const candidate of [
      { ...config, writeMode: "enabled" },
      { ...config, approvalProvider: "NYXID" },
      { ...config, mobileDeliveryCount: 1 },
      { ...config, enabledDomains: ["DAO"] }
    ]) {
      expect(() => composeFixtureCandidateRuntime(
        loadRuntimeConfig({ NODE_ENV: "test", HOME: "/tmp/fixture-candidate-home" }),
        candidate as never
      )).toThrow(/disabled|LOCAL|Mobile|domain/iu);
    }
  });

  it("exposes READY only with both runner dependencies and otherwise returns typed degraded states", () => {
    expect(composeFixtureCandidateServices({})).toEqual({
      status: "DISABLED",
      blockerCode: "FIXTURE_CANDIDATE_DISABLED"
    });
    expect(composeFixtureCandidateServices({ gateway: {} as never })).toEqual({
      status: "DEGRADED",
      blockerCode: "FIXTURE_CANDIDATE_DEPENDENCY_MISSING"
    });
    const ready = composeFixtureCandidateServices({
      gateway: {} as never,
      readiness: {} as never
    });
    expect(ready.status).toBe("READY");
    if (ready.status !== "READY") throw new Error("Fixture candidate should be ready");
    expect(ready.createRunner({} as never)).toBeInstanceOf(Object);
  });

  it("composes an Awaken API base URL that cannot produce a double-slash provider path", async () => {
    const gatewayToken = "fixture-awaken-composition-token";
    const seenApiBaseUrls: string[] = [];
    const runtimeConfig = loadRuntimeConfig({
      NODE_ENV: "test",
      HOME: "/tmp/fixture-candidate-home",
      GATEWAY_BEARER_TOKEN: gatewayToken,
      AWAKEN_PROVIDER_ENABLED: "true",
      AWAKEN_API_BASE_URL: "https://awaken.example/provider-root///"
    });
    runtimeConfig.identity = { mode: "trusted_headers", adminSubjectIds: new Set() };
    const awakenReadSdk: AwakenReadSdk = {
      async getAwakenSwapQuote() {
        throw new Error("not used");
      },
      async getAwakenPair(config) {
        seenApiBaseUrls.push(config.apiBaseUrl);
        return {
          id: "fixture-awaken-pair",
          address: `ELF_${"B".repeat(48)}_tDVV`,
          token0: { symbol: "ELF", decimals: 8 },
          token1: { symbol: "USDT", decimals: 6 },
          feeRate: "0.003",
          price: "1",
          tvl: "1",
          valueLocked0: "1",
          valueLocked1: "1"
        };
      },
      async getAwakenLiquidityPositions() {
        throw new Error("not used");
      }
    };
    const app = await buildApp({ runtimeConfig, awakenReadSdk });

    try {
      const response = await app.inject({
        method: "GET",
        url: "/defi/awaken/pairs?chainId=tDVV&token0=ELF&token1=USDT",
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          "x-nyxid-user-id": "fixture-awaken-user"
        }
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(seenApiBaseUrls).toEqual(["https://awaken.example/provider-root"]);
      expect(new URL(`${seenApiBaseUrls[0]}/api/app/trade-pairs`).pathname)
        .toBe("/provider-root/api/app/trade-pairs");
    } finally {
      await app.close();
    }
  });
});
