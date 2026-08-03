import type { IncomingHttpHeaders } from "node:http";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload,
  type JWTVerifyGetKey
} from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import type { NyxIdIdentityConfig } from "../../src/config/identity.js";
import { pinoRedactionPaths } from "../../src/config/policy.js";
import { GatewayHttpError } from "../../src/schemas/errors.js";
import { NyxIdentityService } from "../../src/services/nyx-identity-service.js";

const issuer = "https://nyx.example.test";
const audience = "aelf-wallet-gateway";
const requiredScope = "wallet:gateway";
const keyId = "nyx-test-key";
const gatewayToken = "gateway-jwt-boundary-token";
type GeneratedPrivateKey = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];

let privateKey: GeneratedPrivateKey;
let attackerPrivateKey: GeneratedPrivateKey;
let verificationKey: JWTVerifyGetKey;
let identityService: NyxIdentityService;

beforeAll(async () => {
  const trustedPair = await generateKeyPair("RS256");
  const attackerPair = await generateKeyPair("RS256");
  privateKey = trustedPair.privateKey;
  attackerPrivateKey = attackerPair.privateKey;
  const publicJwk = await exportJWK(trustedPair.publicKey);
  publicJwk.kid = keyId;
  publicJwk.alg = "RS256";
  verificationKey = createLocalJWKSet({ keys: [publicJwk] });
  identityService = new NyxIdentityService(jwtConfig(), {
    verificationKey
  });
});

describe("NyxID JWT security boundary", () => {
  it("derives owner and delegation context only from verified claims", async () => {
    const headers = await issueHeaders();
    headers["x-nyxid-user-id"] = "spoofed-owner";
    headers["x-nyxid-user-roles"] = "admin";
    headers["x-nyxid-scopes"] = "gateway:admin";

    await expect(identityService.authenticate(headers)).resolves.toMatchObject({
      userId: "verified-user",
      email: "verified@example.test",
      name: "Verified User",
      agentId: "nyx-agent",
      sessionId: "delegation-jti",
      scopes: [requiredScope],
      roles: [],
      isAdmin: false,
      hasIdentityToken: true,
      hasDelegationToken: true
    });
  });

  it.each([
    ["signature", async () => await issueHeaders({}, {}, attackerPrivateKey)],
    ["issuer", async () => await issueHeaders({ iss: "https://attacker.example.test" })],
    ["audience", async () => await issueHeaders({ aud: "wrong-audience" })],
    ["expiry", async () => await issueHeaders({ exp: nowSeconds() - 30 })],
    ["not-before", async () => await issueHeaders({}, { nbf: nowSeconds() + 120 })],
    ["scope", async () => await issueHeaders({}, { scope: "wallet:read" })],
    ["subject mismatch", async () => await issueHeaders({}, { sub: "different-user" })],
    ["delegated marker", async () => await issueHeaders({}, { delegated: false })]
  ])("fails closed for invalid %s claims without echoing tokens", async (_name, buildHeaders) => {
    const headers = await buildHeaders();
    const identityToken = String(headers["x-nyxid-identity-token"]);
    const delegationToken = String(headers["x-nyxid-delegation-token"]);

    try {
      await identityService.authenticate(headers);
      throw new Error("Expected identity verification to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(GatewayHttpError);
      expect(error).toMatchObject({ code: "NYXID_IDENTITY_INVALID", statusCode: 401 });
      expect(JSON.stringify(error)).not.toContain(identityToken);
      expect(JSON.stringify(error)).not.toContain(delegationToken);
    }
  });

  it("requires both identity and delegation JWTs", async () => {
    const headers = await issueHeaders();
    delete headers["x-nyxid-delegation-token"];

    await expect(identityService.authenticate(headers)).rejects.toMatchObject({
      code: "NYXID_IDENTITY_REQUIRED",
      statusCode: 401
    });
  });

  it("redacts both NyxID token headers from structured logs", () => {
    expect(pinoRedactionPaths).toEqual(
      expect.arrayContaining([
        "req.headers['x-nyxid-identity-token']",
        "req.headers['x-nyxid-delegation-token']"
      ])
    );
  });

  it("keeps bearer auth as defense-in-depth and rejects spoofed admin headers", async () => {
    const adminService = new NyxIdentityService(jwtConfig(["verified-admin"]), {
      verificationKey
    });
    const app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8_787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      identityConfig: jwtConfig(["verified-admin"]),
      identityService: adminService
    });

    try {
      await app.ready();
      const noBearer = await app.inject({ method: "GET", url: "/chains" });
      expect(noBearer.statusCode).toBe(401);

      const spoofed = await app.inject({
        method: "GET",
        url: "/admin/operator-readiness",
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          ...(await issueHeaders()),
          "x-nyxid-user-id": "verified-admin",
          "x-nyxid-user-roles": "admin",
          "x-nyxid-scopes": "gateway:admin"
        }
      });
      expect(spoofed.statusCode).toBe(403);

      const verified = await app.inject({
        method: "GET",
        url: "/admin/operator-readiness",
        headers: {
          authorization: `Bearer ${gatewayToken}`,
          ...(await issueHeaders({ sub: "verified-admin" }, { sub: "verified-admin" }))
        }
      });
      expect(verified.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});

function jwtConfig(adminSubjectIds: readonly string[] = []): NyxIdIdentityConfig {
  return {
    mode: "jwt",
    jwksUrl: "https://nyx.example.test/.well-known/jwks.json",
    issuer,
    audience,
    requiredDelegationScope: requiredScope,
    adminSubjectIds: new Set(adminSubjectIds)
  };
}

async function issueHeaders(
  identityOverrides: JWTPayload = {},
  delegationOverrides: JWTPayload & Record<string, unknown> = {},
  signingKey: GeneratedPrivateKey = privateKey
): Promise<IncomingHttpHeaders> {
  const issuedAt = nowSeconds();
  const identityClaims: JWTPayload = {
    iss: issuer,
    aud: audience,
    sub: "verified-user",
    iat: issuedAt,
    exp: issuedAt + 300,
    email: "verified@example.test",
    name: "Verified User",
    ...identityOverrides
  };
  const delegationClaims: JWTPayload & Record<string, unknown> = {
    iss: issuer,
    aud: audience,
    sub: "verified-user",
    iat: issuedAt,
    exp: issuedAt + 300,
    jti: "delegation-jti",
    delegated: true,
    scope: requiredScope,
    act: { sub: "nyx-agent" },
    ...delegationOverrides
  };

  return {
    "x-nyxid-identity-token": await sign(identityClaims, signingKey),
    "x-nyxid-delegation-token": await sign(delegationClaims, signingKey)
  };
}

async function sign(payload: JWTPayload, signingKey: GeneratedPrivateKey): Promise<string> {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: keyId, typ: "JWT" })
    .sign(signingKey);
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1_000);
}
