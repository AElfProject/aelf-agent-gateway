import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import { guardedMutationRouteKeys } from "../../src/plugins/write-mode.js";

const gatewayToken = "write-mode-completeness-token";
const userHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "write-mode-user"
};

const expectedGuardedMutationRouteKeys = [
  "POST /wallets",
  "POST /wallets/:walletId/active",
  "POST /ca/auth/sessions",
  "POST /ca/auth/sessions/:sessionId/challenges",
  "POST /ca/auth/sessions/:sessionId/proofs",
  "POST /transfers/prepare",
  "POST /transfers/send",
  "POST /contracts/write/prepare",
  "POST /contracts/write/send",
  "POST /ca/recover/prepare",
  "POST /ca/recover/send",
  "POST /ca/guardians/prepare",
  "POST /ca/guardians/send",
  "POST /approvals/:approvalId",
  "POST /approvals/:approvalId/decision",
  "POST /defi/awaken/swaps/prepare",
  "POST /defi/awaken/swaps/send",
  "POST /dao/organizations/prepare",
  "POST /dao/organizations/send",
  "POST /dao/proposals/prepare",
  "POST /dao/proposals/send",
  "POST /dao/votes/prepare",
  "POST /dao/votes/send",
  "POST /nfts/collections/prepare",
  "POST /nfts/collections/seeds/purchase/prepare",
  "POST /nfts/collections/seeds/purchase/send",
  "POST /nfts/collections/send",
  "POST /nfts/items/prepare",
  "POST /nfts/items/send",
  "POST /nfts/listings/prepare",
  "POST /nfts/listings/send",
  "POST /nfts/purchases/prepare",
  "POST /nfts/purchases/send",
  "POST /nfts/transfers/prepare",
  "POST /nfts/transfers/send",
  "POST /tokens/seeds/purchase/prepare",
  "POST /tokens/seeds/purchase/send",
  "POST /tokens/create/prepare",
  "POST /tokens/create/send",
  "POST /tokens/issues/prepare",
  "POST /tokens/issues/send"
] as const;

describe("global write mode completeness", () => {
  let disabledApp: FastifyInstance;
  let enabledApp: FastifyInstance;

  beforeAll(async () => {
    [disabledApp, enabledApp] = await Promise.all([
      buildRuntimeApp("disabled"),
      buildRuntimeApp("enabled")
    ]);
  });

  afterAll(async () => {
    await Promise.all([disabledApp.close(), enabledApp.close()]);
  });

  it("freezes an exact, unique and well-formed inventory of 39 mutation route keys", async () => {
    expect(guardedMutationRouteKeys).toEqual(expectedGuardedMutationRouteKeys);
    expect(guardedMutationRouteKeys).toHaveLength(39);
    expect(new Set(guardedMutationRouteKeys)).toHaveLength(39);
    expect(Object.isFrozen(guardedMutationRouteKeys)).toBe(true);

    for (const routeKey of guardedMutationRouteKeys) {
      expect(routeKey, routeKey).toMatch(/^POST \/[A-Za-z0-9:/-]+$/u);
      expect(routeKey, routeKey).not.toContain("//");
    }

    const document = (
      await disabledApp.inject({ method: "GET", url: "/openapi.json" })
    ).json() as { paths: Record<string, { post?: unknown }> };
    const registeredMutationRouteKeys = Object.entries(document.paths)
      .filter(([path, operations]) => operations.post !== undefined && path !== "/contracts/view")
      .map(([path]) => `POST ${path.replace(/\{([^}]+)\}/gu, ":$1")}`)
      .sort();

    expect([...guardedMutationRouteKeys].sort()).toEqual(registeredMutationRouteKeys);
  });

  it("fails closed with the stable response for every current mutation", async () => {
    for (const routeKey of expectedGuardedMutationRouteKeys) {
      const response = await disabledApp.inject({
        method: "POST",
        url: materializeRoutePath(routeKey),
        headers: userHeaders,
        payload: {}
      });

      expect(response.statusCode, routeKey).toBe(423);
      expect(response.json(), routeKey).toMatchObject({
        ok: false,
        traceId: expect.any(String),
        error: {
          code: "WRITES_DISABLED",
          message: "Gateway writes are temporarily disabled",
          retriable: false
        }
      });
    }
  });

  it("keeps diagnostics, catalog and read-only operations outside the disabled guard", async () => {
    const reads = [
      { method: "GET", url: "/health" },
      { method: "GET", url: "/chains", headers: userHeaders },
      { method: "GET", url: "/openapi.json" },
      { method: "GET", url: "/defi/awaken/quotes", headers: userHeaders },
      { method: "GET", url: "/dao/network/proposals", headers: userHeaders },
      { method: "GET", url: "/nfts/collections/FOREST-0", headers: userHeaders },
      { method: "POST", url: "/contracts/view", headers: userHeaders, payload: {} }
    ] as const;

    for (const request of reads) {
      const response = await disabledApp.inject(request);
      expect(response.statusCode, `${request.method} ${request.url}`).not.toBe(423);
      expect(response.json().error?.code, `${request.method} ${request.url}`).not.toBe(
        "WRITES_DISABLED"
      );
    }

    expect((await disabledApp.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect(
      (
        await disabledApp.inject({ method: "GET", url: "/chains", headers: userHeaders })
      ).statusCode
    ).toBe(200);
    expect(
      (await disabledApp.inject({ method: "GET", url: "/openapi.json" })).statusCode
    ).toBe(200);
  });

  it("keeps the default enabled window CORE-only", async () => {
    const coreResponse = await enabledApp.inject({
      method: "POST",
      url: "/wallets",
      headers: userHeaders,
      payload: {}
    });
    expect(coreResponse.statusCode).not.toBe(423);
    expect(coreResponse.json().error?.code).not.toBe("WRITES_DISABLED");

    for (const url of [
      "/defi/awaken/swaps/prepare",
      "/dao/proposals/prepare",
      "/nfts/collections/prepare",
      "/tokens/create/prepare"
    ]) {
      const response = await enabledApp.inject({
        method: "POST",
        url,
        headers: userHeaders,
        payload: {}
      });

      expect(response.statusCode, url).toBe(423);
      expect(response.json().error?.code, url).toBe("WRITES_DISABLED");
    }
  });

  it("opens only the selected provider write domain and keeps CORE mutations locked", async () => {
    const providerConfig = structuredClone(loadDomainProviderConfig({}));
    providerConfig.awaken.enabled = true;
    providerConfig.awaken.chains.tDVV.writeEnabled = true;
    const runtimeConfig = loadRuntimeConfig({
      NODE_ENV: "test",
      GATEWAY_BEARER_TOKEN: gatewayToken
    });
    runtimeConfig.domainProviders = providerConfig;
    runtimeConfig.writeMode = "enabled";
    runtimeConfig.identity = { mode: "trusted_headers", adminSubjectIds: new Set() };
    const providerApp = await buildApp({ runtimeConfig });
    await providerApp.ready();

    try {
      const providerMutation = await providerApp.inject({
        method: "POST",
        url: "/defi/awaken/swaps/prepare",
        headers: userHeaders,
        payload: {}
      });
      const coreMutation = await providerApp.inject({
        method: "POST",
        url: "/transfers/prepare",
        headers: userHeaders,
        payload: {}
      });

      expect(providerMutation.statusCode).not.toBe(423);
      expect(coreMutation.statusCode).toBe(423);
      expect(coreMutation.json()).toMatchObject({ error: { code: "WRITES_DISABLED" } });
    } finally {
      await providerApp.close();
    }
  });
});

async function buildRuntimeApp(writeMode: "enabled" | "disabled"): Promise<FastifyInstance> {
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
      adminSubjectIds: new Set()
    },
    domainProviderConfig: loadDomainProviderConfig({}),
    writeMode
  });
  await app.ready();
  return app;
}

function materializeRoutePath(routeKey: string): string {
  return routeKey.slice("POST ".length).replace(/:[^/]+/gu, "test-id");
}
