import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import {
  NyxIdCredentialNodeConfigError,
  validateNyxIdCredentialNodeProfile
} from "../../src/config/nyxid-credential-node.js";
import { validateNyxIdCatalogContract } from "../../src/domain/nyxid-catalog-contract.js";
import { createCredentialNodeHarness } from "../support/credential-node-harness.js";

describe("Credential Node local routing harness", () => {
  const gatewayToken = "node-local-gateway-token";
  const profile = validateNyxIdCredentialNodeProfile({
    serviceSlug: "aelf-wallet-gateway",
    gatewayBaseUrl: "http://127.0.0.1:8787",
    openApiUrl: "http://127.0.0.1:8787/openapi.json",
    credentialName: "GATEWAY_TOKEN_NAME",
    nodeId: "node-local-001"
  });
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8_787,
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

  it("validates loopback and private Credential Node profiles without real NyxID state", () => {
    expect(profile).toMatchObject({
      serviceSlug: "aelf-wallet-gateway",
      gatewayBaseUrl: "http://127.0.0.1:8787",
      openApiUrl: "http://127.0.0.1:8787/openapi.json",
      localPrivateGateway: true,
      credentialName: "GATEWAY_TOKEN_NAME"
    });
    expect(
      validateNyxIdCredentialNodeProfile({
        serviceSlug: "aelf-wallet-gateway",
        gatewayBaseUrl: "http://10.0.0.8:8787",
        openApiUrl: "http://10.0.0.8:8787/openapi.json",
        credentialName: "GATEWAY_TOKEN_NAME"
      }).localPrivateGateway
    ).toBe(true);
    expect(
      validateNyxIdCredentialNodeProfile({
        serviceSlug: "aelf-wallet-gateway",
        gatewayBaseUrl: "http://192.168.1.20:8787",
        openApiUrl: "http://192.168.1.20:8787/openapi.json",
        credentialName: "GATEWAY_TOKEN_NAME"
      }).localPrivateGateway
    ).toBe(true);
  });

  it("fails closed for public Gateway bindings unless explicitly overridden", () => {
    expect(() =>
      validateNyxIdCredentialNodeProfile({
        serviceSlug: "aelf-wallet-gateway",
        gatewayBaseUrl: "https://wallet.example.com",
        openApiUrl: "https://wallet.example.com/openapi.json",
        credentialName: "GATEWAY_TOKEN_NAME"
      })
    ).toThrow(NyxIdCredentialNodeConfigError);

    const publicProfile = validateNyxIdCredentialNodeProfile({
      serviceSlug: "aelf-wallet-gateway",
      gatewayBaseUrl: "https://wallet.example.com",
      openApiUrl: "https://wallet.example.com/openapi.json",
      credentialName: "GATEWAY_TOKEN_NAME",
      allowPublicGateway: true
    });

    expect(publicProfile.localPrivateGateway).toBe(false);
    expect(publicProfile.allowPublicGateway).toBe(true);
  });

  it("rejects credential names that imply wallet signing material without echoing values", () => {
    try {
      validateNyxIdCredentialNodeProfile({
        serviceSlug: "aelf-wallet-gateway",
        gatewayBaseUrl: "http://127.0.0.1:8787",
        openApiUrl: "http://127.0.0.1:8787/openapi.json",
        credentialName: "WALLET_PASSWORD_SOURCE"
      });
      throw new Error("Expected credential profile validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(NyxIdCredentialNodeConfigError);
      expect((error as NyxIdCredentialNodeConfigError).code).toBe("NYXID_NODE_CREDENTIAL_FORBIDDEN");
      expect((error as Error).message).not.toContain("WALLET_PASSWORD_SOURCE");
    }
  });

  it("routes health, OpenAPI, and chain registry requests with local Gateway bearer injection", async () => {
    const harness = createCredentialNodeHarness({
      app,
      profile,
      gatewayBearerCredential: gatewayToken,
      identity: {
        userId: "nyx-node-user",
        userEmail: "node-user@example.test",
        userName: "Node User"
      }
    });

    const health = await harness.forward({ path: "/health", headers: { "x-trace-id": "trace-node-health" } });
    const openApi = await harness.forward({ path: "/openapi.json" });
    const chains = await harness.forward({ path: "/chains" });

    expect(health.statusCode).toBe(200);
    expect(health.evidence).toMatchObject({
      routeMode: "credential-node-harness",
      serviceSlug: "aelf-wallet-gateway",
      nodeId: "node-local-001",
      requestPath: "/health",
      statusCode: 200,
      traceId: "trace-node-health",
      credentialInjected: true,
      containsWalletSigningCredential: false
    });
    expect(validateNyxIdCatalogContract(openApi.body).valid).toBe(true);
    expect(chains.statusCode).toBe(200);
    expect(chains.body).toMatchObject({ ok: true });
    expect(JSON.stringify([health.evidence, openApi.evidence, chains.evidence])).not.toContain(gatewayToken);
  });

  it("returns a safe auth error when Gateway bearer injection is missing", async () => {
    const harness = createCredentialNodeHarness({ app, profile });
    const result = await harness.forward({ path: "/chains" });
    const serialized = JSON.stringify(result);

    expect(result.statusCode).toBe(401);
    expect(result.evidence).toMatchObject({
      requestPath: "/chains",
      statusCode: 401,
      credentialInjected: false,
      containsWalletSigningCredential: false,
      errorCode: "UNAUTHORIZED"
    });
    expect(result.body).toMatchObject({
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        retriable: false
      }
    });
    expect(serialized).not.toContain(gatewayToken);
  });

  it("models unavailable Gateway and bad target path failures without secrets", async () => {
    const harness = createCredentialNodeHarness({ app, profile, gatewayBearerCredential: gatewayToken });
    const unavailable = await harness.forward({
      path: "/chains",
      simulateGatewayUnavailable: true,
      headers: { "x-trace-id": "trace-node-unavailable" }
    });
    const badPath = await harness.forward({ path: "/not-a-gateway-route" });
    const serialized = JSON.stringify([unavailable, badPath]);

    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.body).toMatchObject({
      ok: false,
      traceId: "trace-node-unavailable",
      error: {
        code: "GATEWAY_UNAVAILABLE",
        retriable: true
      }
    });
    expect(unavailable.evidence).toMatchObject({
      errorCode: "GATEWAY_UNAVAILABLE",
      credentialInjected: false
    });
    expect(badPath.statusCode).toBe(404);
    expect(badPath.evidence.traceId).toEqual(expect.any(String));
    expect(serialized).not.toContain(gatewayToken);
    expect(serialized).not.toContain("walletPassword");
    expect(serialized).not.toContain("mnemonic");
  });
});
