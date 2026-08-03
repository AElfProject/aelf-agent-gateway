import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { createInMemoryAuditService } from "../../src/services/audit-service.js";

const gatewayToken = "test-gateway-token";
const authHeader = { authorization: `Bearer ${gatewayToken}` };
const adminHeaders = {
  ...authHeader,
  "x-nyxid-user-id": "nyx_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const userHeaders = {
  ...authHeader,
  "x-nyxid-user-id": "nyx_regular"
};
const payloadHash = "b".repeat(64);

describe("HTTP integration boundary: admin audit dashboard", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      auditService: createInMemoryAuditService()
    });
    await app.ready();
  });

  afterEach(async () => {
    await app?.close();
  });

  it("fails closed without a bearer token or without admin identity", async () => {
    const missingBearer = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard",
      headers: { "x-trace-id": "trace-dashboard-missing-bearer" }
    });
    const normalUser = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard",
      headers: { ...userHeaders, "x-trace-id": "trace-dashboard-forbidden" }
    });

    expect(missingBearer.statusCode).toBe(401);
    expect(normalUser.statusCode).toBe(403);
    expect(normalUser.json()).toMatchObject({
      ok: false,
      traceId: "trace-dashboard-forbidden",
      error: {
        code: "FORBIDDEN",
        retriable: false
      }
    });
  });

  it("renders escaped, secret-safe audit rows for admins with local HTML headers", async () => {
    await app.auditService.record({
      traceId: "trace-dashboard-escaped",
      nyxUserId: "nyx_<admin>",
      agentId: "agent_\"browser\"",
      operationId: "prepareAelfTransfer",
      status: "SUCCESS",
      requestHash: payloadHash,
      responseHash: payloadHash,
      walletId: "wallet_<one>",
      chainId: "AELF",
      txId: "tx_&hash",
      riskLevel: "HIGH"
    });
    await app.auditService.record({
      traceId: "trace-dashboard-secret-internals",
      nyxUserId: "nyx_secret_holder",
      agentId: "agent_secret_holder",
      operationId: "sendAelfTransfer",
      status: "FAILURE",
      errorCode: "provider raw error dsn=postgres://dashboard-secret",
      requestHash: payloadHash,
      responseHash: payloadHash,
      walletId: "wallet_secret",
      chainId: "tDVV",
      txId: "tx_secret",
      riskLevel: "CRITICAL"
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard?limit=5&offset=0",
      headers: {
        ...adminHeaders,
        "x-trace-id": "trace-dashboard-admin",
        authorization: `Bearer ${gatewayToken}`,
        "x-nyxid-delegation-token": "delegation-token-should-not-render"
      }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/html; charset=utf-8");
    expect(response.headers["content-security-policy"]).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");

    expect(response.body).toContain("<th>Time</th>");
    expect(response.body).toContain("<th>User</th>");
    expect(response.body).toContain("<th>Agent / Session</th>");
    expect(response.body).toContain("<th>Operation</th>");
    expect(response.body).toContain("<th>Wallet</th>");
    expect(response.body).toContain("<th>Chain</th>");
    expect(response.body).toContain("<th>Amount</th>");
    expect(response.body).toContain("<th>Risk</th>");
    expect(response.body).toContain("<th>Approval</th>");
    expect(response.body).toContain("<th>Tx ID</th>");
    expect(response.body).toContain("<th>Status</th>");
    expect(response.body).toContain("<th>Trace ID</th>");
    expect(response.body).toContain("nyx_&lt;admin&gt;");
    expect(response.body).toContain("agent_&quot;browser&quot;");
    expect(response.body).toContain("wallet_&lt;one&gt;");
    expect(response.body).toContain("tx_&amp;hash");
    expect(response.body).toContain("prepareAelfTransfer");
    expect(response.body).toContain("&mdash;");
    expect(response.body).not.toContain("nyx_<admin>");
    expect(response.body).not.toContain("wallet_<one>");
    expect(response.body).not.toContain(payloadHash);
    expect(response.body).not.toContain("delegation-token-should-not-render");
    expect(response.body).not.toContain("postgres://dashboard-secret");
    expect(response.body).not.toContain("provider raw error");
    expect(response.body).not.toMatch(/\s(?:href|src)=["']https?:\/\//u);
  });

  it("applies bounded filters and preserves them in pagination links", async () => {
    await app.auditService.record({
      traceId: "trace-dashboard-success-one",
      nyxUserId: "nyx_filter",
      agentId: "agent_filter",
      operationId: "prepareAelfTransfer",
      status: "SUCCESS",
      walletId: "wallet_filter",
      chainId: "AELF",
      riskLevel: "MEDIUM"
    });
    await app.auditService.record({
      traceId: "trace-dashboard-failure",
      nyxUserId: "nyx_filter",
      agentId: "agent_filter",
      operationId: "sendAelfTransfer",
      status: "FAILURE",
      walletId: "wallet_filter",
      chainId: "AELF",
      riskLevel: "CRITICAL"
    });
    await app.auditService.record({
      traceId: "trace-dashboard-success-two",
      nyxUserId: "nyx_filter",
      agentId: "agent_filter",
      operationId: "prepareAelfTransfer",
      status: "SUCCESS",
      walletId: "wallet_filter",
      chainId: "AELF",
      riskLevel: "LOW"
    });

    const filtered = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard?limit=1&offset=0&status=SUCCESS&operationId=prepareAelfTransfer&walletId=wallet_filter",
      headers: { ...adminHeaders, "x-trace-id": "trace-dashboard-filtered" }
    });

    expect(filtered.statusCode).toBe(200);
    expect(filtered.body).toContain("trace-dashboard-success-two");
    expect(filtered.body).not.toContain("trace-dashboard-failure");
    expect(filtered.body).toContain(
      "/admin/audit-dashboard?limit=1&amp;offset=1&amp;status=SUCCESS&amp;operationId=prepareAelfTransfer&amp;walletId=wallet_filter"
    );

    const nextPage = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard?limit=1&offset=1&status=SUCCESS&operationId=prepareAelfTransfer&walletId=wallet_filter",
      headers: { ...adminHeaders, "x-trace-id": "trace-dashboard-filtered-next" }
    });

    expect(nextPage.statusCode).toBe(200);
    expect(nextPage.body).toContain("trace-dashboard-success-one");
    expect(nextPage.body).toContain(
      "/admin/audit-dashboard?limit=1&amp;offset=0&amp;status=SUCCESS&amp;operationId=prepareAelfTransfer&amp;walletId=wallet_filter"
    );
  });

  it.each([
    "/admin/audit-dashboard?limit=0",
    "/admin/audit-dashboard?limit=501",
    "/admin/audit-dashboard?limit=2abc",
    "/admin/audit-dashboard?offset=-1",
    "/admin/audit-dashboard?status=PENDING",
    "/admin/audit-dashboard?operationId=",
    "/admin/audit-dashboard?walletId=",
    "/admin/audit-dashboard?unexpected=value"
  ])("rejects malformed dashboard query %s", async (url) => {
    const response = await app.inject({
      method: "GET",
      url,
      headers: { ...adminHeaders, "x-trace-id": "trace-dashboard-invalid-query" }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      ok: false,
      traceId: "trace-dashboard-invalid-query",
      error: {
        code: "VALIDATION_ERROR",
        retriable: false
      }
    });
  });

  it("does not publish the HTML dashboard as an OpenAPI operation", async () => {
    const response = await app.inject({ method: "GET", url: "/openapi.json", headers: authHeader });
    const document = response.json();
    const dashboardGet = document.paths["/admin/audit-dashboard"]?.get;

    expect(dashboardGet?.operationId).toBeUndefined();
    expect(dashboardGet?.summary).toBeUndefined();
    expect(dashboardGet?.tags).toBeUndefined();
    expect(dashboardGet?.security).toBeUndefined();
    expect(dashboardGet?.parameters).toBeUndefined();
    expect(JSON.stringify(document)).not.toContain("getAelfAuditDashboard");
    expect(JSON.stringify(document)).not.toContain("renderAelfAuditUi");
  });
});
