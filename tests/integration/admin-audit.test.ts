import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";

const authHeader = { authorization: "Bearer test-gateway-token" };
const userHeaders = {
  ...authHeader,
  "x-nyxid-user-id": "user_normal",
  "x-nyxid-user-email": "normal@example.com"
};
const adminHeaders = {
  ...authHeader,
  "x-nyxid-user-id": "user_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};

describe("HTTP integration boundary: admin audit listing and identity-aware auth", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: "test-gateway-token"
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("requires the local bearer token and returns a traceable UNAUTHORIZED envelope", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { "x-trace-id": "trace-unauthorized" }
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-unauthorized",
      error: {
        code: "UNAUTHORIZED",
        message: "Gateway bearer token is required",
        retriable: false
      }
    });
  });

  it("fails closed for protected routes when the bearer token is not configured", async () => {
    const unconfiguredApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test"
      }
    });
    await unconfiguredApp.ready();

    const response = await unconfiguredApp.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: {
        "x-trace-id": "trace-missing-token-config",
        "x-nyxid-user-id": "user_admin",
        "x-nyxid-scopes": "audit:read"
      }
    });

    await unconfiguredApp.close();

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-missing-token-config",
      error: {
        code: "UNAUTHORIZED",
        message: "Gateway bearer token is not configured",
        retriable: false
      }
    });
  });

  it("blocks normal users from admin audit listing", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { ...userHeaders, "x-trace-id": "trace-forbidden" }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      ok: false,
      traceId: "trace-forbidden",
      error: {
        code: "FORBIDDEN",
        retriable: false
      }
    });
  });

  it("blocks normal users from admin audit export", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-events/export?format=jsonl",
      headers: { ...userHeaders, "x-trace-id": "trace-export-forbidden" }
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      ok: false,
      traceId: "trace-export-forbidden",
      error: {
        code: "FORBIDDEN",
        retriable: false
      }
    });
  });

  it("lists redacted audit evidence for admin users only", async () => {
    await app.inject({
      method: "GET",
      url: "/chains",
      headers: {
        ...userHeaders,
        "x-trace-id": "trace-chain-read",
        "x-nyxid-delegation-token": "delegation-should-not-leak"
      }
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { ...adminHeaders, "x-trace-id": "trace-admin-list" }
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-trace-id"]).toBe("trace-admin-list");
    expect(body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-chain-read",
          operationId: "getAelfChains",
          status: "SUCCESS"
        })
      ])
    );
    expect(JSON.stringify(body)).not.toContain("user_normal");
    expect(JSON.stringify(body)).not.toContain("agent_");
    expect(JSON.stringify(body)).not.toContain("delegation-should-not-leak");
  });

  it("exports bounded redacted audit evidence as JSONL and CSV", async () => {
    await app.auditService.record({
      traceId: "trace-export-unsafe",
      operationId: "prepareAelfTransfer",
      chainId: "AELF",
      txId: "b".repeat(64),
      riskLevel: "HIGH",
      status: "FAILURE",
      errorCode: "provider raw error dsn=postgres://audit-export-secret"
    });

    const jsonl = await app.inject({
      method: "GET",
      url: "/admin/audit-events/export?format=jsonl&operationId=prepareAelfTransfer&limit=5",
      headers: { ...adminHeaders, "x-trace-id": "trace-admin-export-jsonl" }
    });
    const csv = await app.inject({
      method: "GET",
      url: "/admin/audit-events/export?format=csv&operationId=prepareAelfTransfer&limit=5",
      headers: { ...adminHeaders, "x-trace-id": "trace-admin-export-csv" }
    });
    const empty = await app.inject({
      method: "GET",
      url: "/admin/audit-events/export?format=jsonl&operationId=missingOperation&limit=5",
      headers: adminHeaders
    });
    const rows = jsonl.body
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(jsonl.statusCode).toBe(200);
    expect(jsonl.headers["content-type"]).toContain("application/x-ndjson");
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-export-unsafe",
          operationId: "prepareAelfTransfer",
          chainId: "AELF",
          riskLevel: "HIGH",
          status: "FAILURE",
          errorCode: "[REDACTED]"
        })
      ])
    );
    expect(csv.statusCode).toBe(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\n")[0]).toBe(
      "id,traceId,operationId,walletId,chainId,txId,riskLevel,status,errorCode,createdAt"
    );
    expect(csv.body).toContain("trace-export-unsafe");
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toBe("");
    for (const body of [JSON.stringify(rows), csv.body]) {
      expect(body).not.toContain("user_normal");
      expect(body).not.toContain("delegation-should-not-leak");
      expect(body).not.toContain("postgres://audit-export-secret");
      expect(body).not.toContain("provider raw error");
    }
  });

  it("publishes admin audit operationIds for NyxID discovery", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json", headers: authHeader });
    const document = response.json();

    expect(document.paths["/admin/audit-events"].get.operationId).toBe("listAelfAuditEvents");
    expect(document.paths["/admin/audit-events/export"].get.operationId).toBe("exportAelfAuditEvents");
  });
});
