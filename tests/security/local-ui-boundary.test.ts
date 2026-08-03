import { mkdtemp, rm } from "node:fs/promises";
import type { OutgoingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { buildApp } from "../../src/app.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createInMemoryAuditService } from "../../src/services/audit-service.js";
import type { AelfTransferSigner } from "../../src/services/transfer-service.js";

const gatewayToken = "test-gateway-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_alice",
  "x-nyxid-agent-id": "agent_local_ui"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const htmlHeaders = { ...aliceHeaders, accept: "text/html" };
const baseAddress = "LOCALUIBASE123456789";
const destination = "ELF_DESTINATION123456_AELF";
const rawPayloadHash = "a".repeat(64);

describe("local UI security boundary", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let signer: AelfTransferSigner;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-local-ui-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    signer = {
      signAndBroadcastTransfer: vi.fn(async () => ({
        txId: "f".repeat(64),
        status: "SENT" as const
      }))
    };
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      auditService: createInMemoryAuditService(),
      portkeyEoaProvider: createProvider(),
      transferSigner: signer,
      approvalBaseUrl: "http://127.0.0.1:8787"
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("renders approval HTML with defensive headers, escaped values, and no secret-looking memo", async () => {
    const wallet = await createWallet();
    const prepared = await prepareTransfer(wallet.walletId, {
      memo: `<script>Bearer local-ui-secret-123456789</script>`
    });

    const response = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.approvalId}`,
      headers: htmlHeaders
    });

    expect(response.statusCode).toBe(200);
    expectLocalHtmlPolicy(response);
    expect(response.body).toContain("Transfer Approval");
    expect(response.body).toContain("Preview Evidence");
    expect(response.body).toContain(prepared.preview.payloadHash);
    expect(response.body).toContain("[REDACTED]");
    expect(response.body).not.toContain("<script>");
    expect(response.body).not.toContain("local-ui-secret");
    expect(response.body).not.toMatch(/privateKey|mnemonic|walletPassword|rawSignedTransaction|storageRef|Bearer/iu);
    expect(response.body).not.toMatch(/\s(?:href|src)=["']https?:\/\//iu);
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });

  it("renders audit dashboard HTML without request/response hashes, delegation tokens, or raw provider internals", async () => {
    await app.auditService.record({
      traceId: "trace-local-ui-dashboard",
      nyxUserId: "nyx_<operator>",
      agentId: "agent_\"audit\"",
      operationId: "GET:/admin/audit-dashboard",
      status: "FAILURE",
      requestHash: rawPayloadHash,
      responseHash: rawPayloadHash,
      walletId: "wallet_<safe>",
      chainId: "AELF",
      txId: "tx_&dashboard",
      riskLevel: "HIGH",
      errorCode: "provider raw error dsn=postgres://dashboard-secret"
    });

    const response = await app.inject({
      method: "GET",
      url: "/admin/audit-dashboard?limit=5",
      headers: {
        ...adminHeaders,
        "x-nyxid-delegation-token": "delegation-token-should-not-render"
      }
    });

    expect(response.statusCode).toBe(200);
    expectLocalHtmlPolicy(response);
    expect(response.body).toContain("nyx_&lt;operator&gt;");
    expect(response.body).toContain("agent_&quot;audit&quot;");
    expect(response.body).toContain("wallet_&lt;safe&gt;");
    expect(response.body).toContain("tx_&amp;dashboard");
    expect(response.body).not.toContain("nyx_<operator>");
    expect(response.body).not.toContain(rawPayloadHash);
    expect(response.body).not.toContain("delegation-token-should-not-render");
    expect(response.body).not.toContain("postgres://dashboard-secret");
    expect(response.body).not.toContain("provider raw error");
    expect(response.body).not.toMatch(/\s(?:href|src)=["']https?:\/\//iu);
  });

  async function createWallet() {
    const response = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Local UI wallet",
        idempotencyKey: `local-ui-wallet-${crypto.randomUUID()}`
      }
    });

    expect(response.statusCode).toBe(201);
    return response.json();
  }

  async function prepareTransfer(walletId: string, override: { memo: string }) {
    const response = await app.inject({
      method: "POST",
      url: "/transfers/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: walletId,
        to: destination,
        symbol: "ELF",
        amount: "1",
        chainId: "AELF",
        memo: override.memo,
        idempotencyKey: "local-ui-secret-boundary"
      }
    });

    expect(response.statusCode).toBe(200);
    return response.json();
  }

  function createProvider(): PortkeyEoaProvider {
    return {
      async createWallet() {
        return {
          providerWalletId: "provider-local-ui-wallet",
          baseAddress,
          aelfAddress: `ELF_${baseAddress}_AELF`,
          tdvvAddress: `ELF_${baseAddress}_tDVV`,
          storageRef: `portkey-eoa://wallets/${baseAddress}`
        };
      },
      async getBalance(input) {
        return {
          chainId: input.chainId,
          address: input.address,
          symbol: input.symbol,
          rawAmount: "1000000000",
          decimals: 8
        };
      }
    };
  }
});

function expectLocalHtmlPolicy(response: { headers: OutgoingHttpHeaders }): void {
  expect(response.headers["content-type"]).toContain("text/html");
  expect(response.headers["content-security-policy"]).toBe(
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
  );
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers["x-content-type-options"]).toBe("nosniff");
  expect(response.headers["referrer-policy"]).toBe("no-referrer");
}
