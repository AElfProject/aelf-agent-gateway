import type { IncomingHttpHeaders } from "node:http";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload
} from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultNyxApprovalDoctorDependencies,
  renderNyxApprovalDoctorReport,
  runNyxApprovalDoctor,
  type NyxApprovalDoctorDependencies,
  type NyxApprovalDoctorRuntimeSnapshot
} from "../../scripts/nyxid-approval-doctor.js";
import { buildApp } from "../../src/app.js";
import type { NyxIdIdentityConfig } from "../../src/config/identity.js";
import { NyxIdentityService } from "../../src/services/nyx-identity-service.js";
import { nyxIdV030RequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";

const gatewayBackendToken = ["gateway", "backend", "token"].join("-");
const proxyCallerToken = ["nyx", "proxy", "caller", "token"].join("-");
const issuer = "https://nyx-doctor.example.test";
const audience = "aelf-agent-gateway";
const requiredScope = "wallet:gateway";
const adminSubject = "doctor-admin";
const keyId = "doctor-test-key";
type GeneratedPrivateKey = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => await app.close()));
});

describe("read-only NyxID approval doctor", () => {
  it("uses only bounded read probes and emits deterministic identifier-free JSON", async () => {
    const calls: string[] = [];
    const dependencies = healthyDependencies(calls);

    const result = await runNyxApprovalDoctor({
      traceId: "doctor-trace",
      config: approvalConfig(),
      dependencies
    });

    expect(calls).toEqual(["profile:read", "nyx:GET:/users/me", "nyx:GET:/notifications/settings", "runtime:read"]);
    expect(result.exitCode).toBe(0);
    expect(result.report.status).toBe("ready");
    expect(result.report.checks.map((check) => check.code)).toEqual([
      "CONFIG_PROVIDER",
      "PROFILE_SAFETY",
      "SESSION_REACHABILITY",
      "OWNER_MATCH",
      "PUSH_READY",
      "RUNTIME_WORKER",
      "RUNTIME_POLLER",
      "CATALOG_COVERAGE",
      "AMBIGUITY"
    ]);
    const output = renderNyxApprovalDoctorReport(result.report, "json");
    expect(JSON.parse(output)).toEqual(result.report);
    for (const forbidden of [
      "access-token-secret",
      "refresh-token-secret",
      "owner-identifier",
      "device-identifier",
      "/tmp/profile-selector",
      "https://nyx.example.test"
    ]) {
      expect(output).not.toContain(forbidden);
    }
  });

  it("does not refresh an expired session or invoke any remote mutation", async () => {
    const calls: string[] = [];
    const dependencies = healthyDependencies(calls);
    dependencies.readProfile = vi.fn(async () => ({
      safe: true,
      accessToken: "access-token-secret",
      expectedOwner: "owner-identifier",
      baseUrl: "https://nyx.example.test",
      accessTokenExpired: true
    }));

    const result = await runNyxApprovalDoctor({
      traceId: "doctor-expired",
      config: approvalConfig(),
      dependencies
    });

    expect(dependencies.createReadClient).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(2);
    expect(result.report.checks).toContainEqual(expect.objectContaining({
      code: "SESSION_REACHABILITY",
      status: "fail",
      remediation: "NYX_LOGIN_REQUIRED"
    }));
  });

  it("classifies timeouts and raw upstream failures without echoing their values", async () => {
    const dependencies = healthyDependencies([]);
    dependencies.createReadClient = vi.fn(() => ({
      async getCurrentUser() {
        throw new Error("Bearer raw-token https://host/path?access_token=secret");
      },
      async getNotificationSettings() {
        throw new Error("must not be called");
      }
    }));

    const result = await runNyxApprovalDoctor({
      traceId: "doctor-unreachable",
      config: approvalConfig(),
      dependencies
    });
    const output = renderNyxApprovalDoctorReport(result.report, "human");

    expect(result.exitCode).toBe(2);
    expect(output).toContain("SESSION_UNREACHABLE");
    expect(output).not.toContain("raw-token");
    expect(output).not.toContain("access_token");
    expect(output).not.toContain("https://host");
  });

  it("preserves direct root compatibility and inspects the actual outbound bearer header", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const dependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL: "https://gateway.example.test",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, async (input, init) => {
      calls.push(init === undefined ? { url: String(input) } : { url: String(input), init });
      return runtimeDoctorResponse(input);
    });

    const result = await runNyxApprovalDoctor({
      traceId: "doctor-direct-root",
      config: approvalConfig(),
      dependencies: { ...healthyDependencies([]), readRuntime: dependencies.readRuntime }
    });

    expect(result.exitCode).toBe(0);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe("https://gateway.example.test/admin/operator-readiness");
    expect(calls[1]?.url).toBe("https://gateway.example.test/openapi.json");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(new Headers(calls[0]?.init?.headers).get("authorization"))
      .toBe(`Bearer ${proxyCallerToken}`);
    expect(renderNyxApprovalDoctorReport(result.report, "json")).not.toContain(proxyCallerToken);
    expect(renderNyxApprovalDoctorReport(result.report, "human")).not.toContain(proxyCallerToken);
  });

  it("preserves an exact hosted proxy path ending in the fixed operator-readiness endpoint", async () => {
    const fetchSpy = vi.fn(async (
      _input: Parameters<typeof fetch>[0],
      _init?: RequestInit
    ) => runtimeDoctorResponse(_input));
    const dependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL:
        "https://proxy.example.test/nyx/gateway/admin/operator-readiness",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, fetchSpy);

    const snapshot = await dependencies.readRuntime();
    expect(snapshot).toMatchObject({
      worker: "ready",
      poller: "ready",
      catalogOperationCount: 75,
      catalogAttested: true,
      ambiguousCount: 0
    });
    expect(new Set(snapshot.catalogOperationIds)).toEqual(
      new Set(nyxIdV030RequiredCatalogOperations.map(({ operationId }) => operationId))
    );
    expect(String(fetchSpy.mock.calls[0]?.[0]))
      .toBe("https://proxy.example.test/nyx/gateway/admin/operator-readiness");
    expect(String(fetchSpy.mock.calls[1]?.[0]))
      .toBe("https://proxy.example.test/nyx/gateway/openapi.json");
  });

  it("allows exact loopback HTTP without relaxing non-loopback transport", async () => {
    const fetchSpy = vi.fn(async (
      _input: Parameters<typeof fetch>[0],
      _init?: RequestInit
    ) => runtimeDoctorResponse(_input));
    const dependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL:
        "http://127.0.0.1:8788/internal/admin/operator-readiness",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, fetchSpy);

    await expect(dependencies.readRuntime()).resolves.toMatchObject({ worker: "ready" });
    expect(String(fetchSpy.mock.calls[0]?.[0]))
      .toBe("http://127.0.0.1:8788/internal/admin/operator-readiness");
    expect(String(fetchSpy.mock.calls[1]?.[0]))
      .toBe("http://127.0.0.1:8788/internal/openapi.json");
  });

  it("proves bearer-only doctor traffic is rejected by a real JWT Gateway", async () => {
    const app = await createDoctorGateway(jwtIdentityConfig());
    let responseStatus = 0;
    let responseCode = "";
    const dependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL: "http://127.0.0.1:8787",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: gatewayBackendToken
    }, async (input, init) => {
      const response = await injectDoctorRequest(app, input, init);
      responseStatus = response.status;
      responseCode = String((await response.clone().json() as { error?: { code?: unknown } }).error?.code);
      return response;
    });

    await expect(dependencies.readRuntime()).rejects.toThrow("Runtime readiness source is unavailable");
    expect(responseStatus).toBe(401);
    expect(responseCode).toBe("NYXID_IDENTITY_REQUIRED");
  });

  it("proves bearer-only doctor traffic is rejected without a trusted-header user", async () => {
    const app = await createDoctorGateway({
      mode: "trusted_headers",
      adminSubjectIds: new Set([adminSubject])
    });
    let responseStatus = 0;
    const dependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL: "http://localhost:8787",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: gatewayBackendToken
    }, async (input, init) => {
      const response = await injectDoctorRequest(app, input, init);
      responseStatus = response.status;
      return response;
    });

    await expect(dependencies.readRuntime()).rejects.toThrow("Runtime readiness source is unavailable");
    expect(responseStatus).toBe(401);
  });

  it("becomes ready through a proxy that injects backend bearer and signed admin identity", async () => {
    const keyPair = await generateKeyPair("RS256");
    const publicJwk = await exportJWK(keyPair.publicKey);
    publicJwk.kid = keyId;
    publicJwk.alg = "RS256";
    const identityService = new NyxIdentityService(jwtIdentityConfig([adminSubject]), {
      verificationKey: createLocalJWKSet({ keys: [publicJwk] })
    });
    const app = await createDoctorGateway(jwtIdentityConfig([adminSubject]), identityService);
    const injectedIdentity = await issueAdminIdentityHeaders(keyPair.privateKey);
    const injectedHeaders = new Headers({ authorization: `Bearer ${gatewayBackendToken}` });
    for (const [name, value] of Object.entries(injectedIdentity)) {
      if (typeof value === "string") injectedHeaders.set(name, value);
    }
    let outerAuthorization: string | null = null;
    const runtimeDependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL:
        "https://proxy.example.test/edge/aelf/admin/operator-readiness",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, async (input, init) => {
      outerAuthorization = new Headers(init?.headers).get("authorization");
      const path = new URL(String(input)).pathname.endsWith("/openapi.json")
        ? "/openapi.json"
        : "/admin/operator-readiness";
      return await injectDoctorRequest(app, input, {
        ...init,
        headers: injectedHeaders
      }, path);
    });

    const result = await runNyxApprovalDoctor({
      traceId: "doctor-proxy-ready",
      config: approvalConfig(),
      dependencies: { ...healthyDependencies([]), readRuntime: runtimeDependencies.readRuntime }
    });

    expect(outerAuthorization).toBe(`Bearer ${proxyCallerToken}`);
    expect(result.exitCode, JSON.stringify(result.report)).toBe(0);
    expect(result.report.status).toBe("ready");
    const stdout = renderNyxApprovalDoctorReport(result.report, "human");
    expect(stdout).not.toContain(proxyCallerToken);
    expect(stdout).not.toContain(gatewayBackendToken);
    expect(stdout).not.toContain(String(injectedIdentity["x-nyxid-identity-token"]));
    expect(stdout).not.toContain(String(injectedIdentity["x-nyxid-delegation-token"]));
  });

  it("rejects a count-preserving catalog operation replacement", async () => {
    const operationIds = nyxIdV030RequiredCatalogOperations.map(({ operationId }, index) =>
      index === 0 ? "unexpectedReplacementOperation" : operationId
    );
    const dependencies = healthyDependencies([]);
    dependencies.readRuntime = vi.fn(async () => ({
      worker: "ready",
      poller: "ready",
      catalogOperationCount: 75,
      catalogOperationIds: operationIds,
      catalogAttested: true,
      ambiguousCount: 0
    } as NyxApprovalDoctorRuntimeSnapshot));

    const result = await runNyxApprovalDoctor({
      traceId: "doctor-catalog-mutation",
      config: approvalConfig(),
      dependencies
    });

    expect(operationIds).toHaveLength(75);
    expect(result.exitCode).toBe(2);
    expect(result.report.checks).toContainEqual({
      code: "CATALOG_COVERAGE",
      status: "fail",
      remediation: "CATALOG_SYNC_REQUIRED"
    });
  });

  it.each([
    "http://gateway.example.test/admin/operator-readiness",
    "https://user:password@proxy.example.test/admin/operator-readiness",
    "https://proxy.example.test/admin/operator-readiness?target=other",
    "https://proxy.example.test/admin/operator-readiness#fragment",
    "https://proxy.example.test/admin/not-readiness",
    "https://proxy.example.test/{path}",
    "https://proxy.example.test/%7Bpath%7D/admin/operator-readiness",
    "https://proxy.example.test/admin/\noperator-readiness"
  ])("rejects malformed exact operator-readiness URL %s", (url) => {
    expect(() => createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL: url,
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, vi.fn())).toThrow("Doctor runtime configuration is invalid");
  });

  it("rejects ambiguous exact and legacy runtime sources", () => {
    expect(() => createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL:
        "https://proxy.example.test/admin/operator-readiness",
      NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL: "https://gateway.example.test",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, vi.fn())).toThrow("Doctor runtime configuration is invalid");
  });

  it("rejects redirects without following them", async () => {
    const fetchSpy = vi.fn(async (
      _input: Parameters<typeof fetch>[0],
      _init?: RequestInit
    ) => new Response("", {
      status: 302,
      headers: { location: "https://attacker.example.test/admin/operator-readiness" }
    }));
    const dependencies = createDefaultNyxApprovalDoctorDependencies({
      NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL:
        "https://proxy.example.test/admin/operator-readiness",
      NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: proxyCallerToken
    }, fetchSpy);

    await expect(dependencies.readRuntime()).rejects.toThrow("Runtime readiness source is unavailable");
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe("error");
  });

  it("reports runtime checks unavailable when the GET-only runtime source is not configured", async () => {
    const dependencies = createDefaultNyxApprovalDoctorDependencies({}, vi.fn());
    const result = await runNyxApprovalDoctor({
      traceId: "doctor-unconfigured-runtime",
      config: approvalConfig(),
      dependencies: { ...healthyDependencies([]), readRuntime: dependencies.readRuntime }
    });

    expect(result.exitCode).toBe(2);
    expect(result.report.checks.filter((entry) => entry.remediation === "RUNTIME_READINESS_UNAVAILABLE"))
      .toHaveLength(4);
  });
});

function healthyDependencies(calls: string[]): NyxApprovalDoctorDependencies {
  return {
    readProfile: vi.fn(async () => {
      calls.push("profile:read");
      return {
        safe: true,
        accessToken: "access-token-secret",
        expectedOwner: "owner-identifier",
        baseUrl: "https://nyx.example.test",
        accessTokenExpired: false
      };
    }),
    createReadClient: vi.fn(() => ({
      async getCurrentUser() {
        calls.push("nyx:GET:/users/me");
        return { id: "owner-identifier" };
      },
      async getNotificationSettings() {
        calls.push("nyx:GET:/notifications/settings");
        return { pushEnabled: true, pushDeviceCount: 1 };
      }
    })),
    readRuntime: vi.fn(async () => {
      calls.push("runtime:read");
      return {
        worker: "ready" as const,
        poller: "ready" as const,
        catalogOperationCount: 75,
        catalogOperationIds: nyxIdV030RequiredCatalogOperations.map(({ operationId }) => operationId),
        catalogAttested: true,
        ambiguousCount: 0
      } as NyxApprovalDoctorRuntimeSnapshot;
    })
  };
}

function approvalConfig() {
  return {
    provider: "NYXID" as const,
    profileDir: "/tmp/profile-selector",
    requirePush: true,
    timeoutMs: 1_000,
    pollIntervalMs: 1_000,
    pollBatchSize: 10,
    recoveryPageLimit: 2,
    circuitFailureThreshold: 2,
    circuitOpenMs: 1_000
  };
}

function readyRuntimeResponse(): Response {
  return new Response(JSON.stringify({
    approvalProvider: {
      worker: { status: "ready" },
      poller: { status: "ready", freshness: "fresh" },
      queue: { ambiguous: 0 }
    },
    catalog: { requiredOperationIds: 75 }
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function readyOpenApiResponse(): Response {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of nyxIdV030RequiredCatalogOperations) {
    paths[operation.path] ??= {};
    paths[operation.path]![operation.method] = {
      operationId: operation.operationId,
      ...(operation.operationId.startsWith("sendAelf")
        ? {
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    additionalProperties: false,
                    required: ["prepareId"],
                    properties: { prepareId: { type: "string" } }
                  }
                }
              }
            }
          }
        : {})
    };
  }
  return new Response(JSON.stringify({ paths }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function runtimeDoctorResponse(input: Parameters<typeof fetch>[0]): Response {
  return new URL(String(input)).pathname.endsWith("/openapi.json")
    ? readyOpenApiResponse()
    : readyRuntimeResponse();
}

async function createDoctorGateway(
  identityConfig: NyxIdIdentityConfig,
  identityService?: NyxIdentityService
) {
  const app = await buildApp({
    config: {
      host: "127.0.0.1",
      port: 8_787,
      logLevel: "silent",
      nodeEnv: "test",
      gatewayBearerToken: gatewayBackendToken
    },
    identityConfig,
    ...(identityService === undefined ? {} : { identityService }),
    approvalProviderConfig: approvalConfig(),
    approvalReadinessSource: async () => ({
      provider: "NYXID",
      status: "ready",
      readOnlyReady: true,
      writeReady: true,
      session: { status: "ready", ownerMatch: "verified" },
      push: { required: true, status: "ready", deviceRegistered: true },
      worker: { status: "ready" },
      poller: { status: "ready", freshness: "fresh" },
      queue: { status: "ready", queued: 0, retry: 0, ambiguous: 0 },
      remediationCodes: []
    }),
    approvalDeliveryWorkerFactory: () => ({
      enabled: true,
      async runOnce() { return []; },
      async stop() {}
    })
  });
  apps.push(app);
  await app.ready();
  return app;
}

async function injectDoctorRequest(
  app: Awaited<ReturnType<typeof buildApp>>,
  input: Parameters<typeof fetch>[0],
  init: RequestInit | undefined,
  pathOverride?: string
): Promise<Response> {
  const response = await app.inject({
    method: "GET",
    url: pathOverride ?? new URL(String(input)).pathname,
    headers: Object.fromEntries(new Headers(init?.headers).entries())
  });
  return new Response(response.body, {
    status: response.statusCode,
    headers: { "content-type": String(response.headers["content-type"] ?? "application/json") }
  });
}

function jwtIdentityConfig(admins: readonly string[] = []): NyxIdIdentityConfig {
  return {
    mode: "jwt",
    jwksUrl: `${issuer}/.well-known/jwks.json`,
    issuer,
    audience,
    requiredDelegationScope: requiredScope,
    adminSubjectIds: new Set(admins)
  };
}

async function issueAdminIdentityHeaders(signingKey: GeneratedPrivateKey): Promise<IncomingHttpHeaders> {
  const issuedAt = Math.floor(Date.now() / 1_000);
  const identity: JWTPayload = {
    iss: issuer,
    aud: audience,
    sub: adminSubject,
    iat: issuedAt,
    exp: issuedAt + 300
  };
  const delegation: JWTPayload & Record<string, unknown> = {
    iss: issuer,
    aud: audience,
    sub: adminSubject,
    iat: issuedAt,
    exp: issuedAt + 300,
    jti: "doctor-delegation-session",
    delegated: true,
    scope: requiredScope,
    act: { sub: "doctor-agent" }
  };
  return {
    "x-nyxid-identity-token": await signDoctorJwt(identity, signingKey),
    "x-nyxid-delegation-token": await signDoctorJwt(delegation, signingKey)
  };
}

async function signDoctorJwt(payload: JWTPayload, signingKey: GeneratedPrivateKey): Promise<string> {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: keyId, typ: "JWT" })
    .sign(signingKey);
}
