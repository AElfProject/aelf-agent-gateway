import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PortfolioProviderUnavailableError, type PortfolioProvider } from "../../src/adapters/portfolio-adapter.js";
import { buildApp } from "../../src/app.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";

const gatewayToken = "test-gateway-token";
const authHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_portfolio_owner",
  "x-nyxid-agent-id": "agent_portfolio"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_portfolio_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const walletId = "wlt_portfolio";
const aelfAddress = `ELF_${"P".repeat(48)}_AELF`;
const tdvvAddress = `ELF_${"T".repeat(48)}_tDVV`;

describe("HTTP integration boundary: portfolio read-only surface", () => {
  let db: SqliteDatabase;

  beforeEach(async () => {
    db = await bootstrapDatabase({ filename: ":memory:" });
    await createWalletProfileRepository(db).create({
      id: walletId,
      ownerNyxUserId: "nyx_portfolio_owner",
      walletType: "EOA",
      baseAddress: "PORTFOLIOBASEADDRESS",
      aelfAddress,
      tdvvAddress,
      storageRef: "portkey-eoa://wallets/portfolio",
      active: true,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    });
  });

  afterEach(async () => {
    await closeDatabaseClient(db);
  });

  it("returns normalized token and NFT holdings for an owned wallet without write-side effects", async () => {
    const provider = createPortfolioProvider({
      address: aelfAddress,
      updatedAt: "2030-01-01T00:01:00.000Z",
      tokens: [
        { symbol: "ELF", balanceRaw: "123456789", decimals: 8 },
        { symbol: "USDT", rawAmount: "2500000", decimals: 6 }
      ],
      nfts: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }]
    });
    const countsBefore = await tableCounts();
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/portfolio?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-portfolio-success" }
    });
    const countsAfter = await tableCounts();
    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { ...adminHeaders, "x-trace-id": "trace-portfolio-audit" }
    });

    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      walletId,
      chainId: "AELF",
      address: aelfAddress,
      tokens: [
        { symbol: "ELF", balanceRaw: "123456789", balance: "1.23456789", decimals: 8 },
        { symbol: "USDT", balanceRaw: "2500000", balance: "2.5", decimals: 6 }
      ],
      nfts: [{ collection: "Forest", tokenId: "42", amountRaw: "1" }],
      updatedAt: "2030-01-01T00:01:00.000Z"
    });
    expect(provider.getPortfolio).toHaveBeenCalledWith({
      walletId,
      chainId: "AELF",
      address: aelfAddress
    });
    expect(countsAfter).toEqual(countsBefore);
    expect(provider.signAndBroadcastTransfer).not.toHaveBeenCalled();
    expect(provider.broadcastTransaction).not.toHaveBeenCalled();
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-portfolio-success",
          operationId: "getAelfPortfolio",
          walletId,
          chainId: "AELF",
          riskLevel: "LOW",
          status: "SUCCESS"
        })
      ])
    );
  });

  it("returns an explicit token list for an owned wallet without NFT or write-side effects", async () => {
    const provider = createPortfolioProvider({
      address: tdvvAddress,
      updatedAt: "2030-01-01T00:02:00.000Z",
      tokens: [
        {
          symbol: "elf",
          amountRaw: "100000000",
          decimals: 8,
          tokenContractAddress: "ELF_TOKEN_CONTRACT_tDVV"
        }
      ],
      nfts: [{ collection: "Hidden", tokenId: "99", amountRaw: "1" }]
    });
    const countsBefore = await tableCounts();
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/tokens?chainId=tDVV`,
      headers: { ...authHeaders, "x-trace-id": "trace-token-list" }
    });
    const countsAfter = await tableCounts();
    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events?operationId=getAelfTokenList",
      headers: { ...adminHeaders, "x-trace-id": "trace-token-list-audit" }
    });

    await app.close();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      walletId,
      chainId: "tDVV",
      address: tdvvAddress,
      tokens: [
        {
          symbol: "ELF",
          balanceRaw: "100000000",
          balance: "1",
          decimals: 8,
          contractAddress: "ELF_TOKEN_CONTRACT_tDVV"
        }
      ],
      updatedAt: "2030-01-01T00:02:00.000Z"
    });
    expect(response.body).not.toContain("Hidden");
    expect(provider.getPortfolio).toHaveBeenCalledWith({
      walletId,
      chainId: "tDVV",
      address: tdvvAddress
    });
    expect(countsAfter).toEqual(countsBefore);
    expect(provider.signAndBroadcastTransfer).not.toHaveBeenCalled();
    expect(provider.broadcastTransaction).not.toHaveBeenCalled();
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-token-list",
          operationId: "getAelfTokenList",
          walletId,
          chainId: "tDVV",
          riskLevel: "LOW",
          status: "SUCCESS"
        })
      ])
    );
  });

  it("requires wallet ownership before calling the portfolio provider", async () => {
    const provider = createPortfolioProvider({ tokens: [], nfts: [] });
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/portfolio?chainId=AELF`,
      headers: {
        ...authHeaders,
        "x-nyxid-user-id": "nyx_other_owner",
        "x-trace-id": "trace-portfolio-owner"
      }
    });

    await app.close();

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: {
        code: "WALLET_NOT_FOUND",
        retriable: false
      }
    });
    expect(provider.getPortfolio).not.toHaveBeenCalled();
  });

  it("maps provider unavailable failures without creating intents or approvals", async () => {
    const provider = createPortfolioProvider(async () => {
      throw new PortfolioProviderUnavailableError("Portfolio provider unavailable");
    });
    const countsBefore = await tableCounts();
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/portfolio?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-portfolio-unavailable" }
    });

    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-portfolio-unavailable",
      error: {
        code: "PORTFOLIO_PROVIDER_UNAVAILABLE",
        message: "Portfolio provider unavailable",
        retriable: true
      }
    });
    expect(await tableCounts()).toEqual(countsBefore);
  });

  it("maps token-list provider unavailable failures without creating intents or approvals", async () => {
    const provider = createPortfolioProvider(async () => {
      throw new PortfolioProviderUnavailableError("Portfolio provider unavailable");
    });
    const countsBefore = await tableCounts();
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/tokens?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-token-list-unavailable" }
    });

    await app.close();

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      ok: false,
      traceId: "trace-token-list-unavailable",
      error: {
        code: "PORTFOLIO_PROVIDER_UNAVAILABLE",
        message: "Portfolio provider unavailable",
        retriable: true
      }
    });
    expect(await tableCounts()).toEqual(countsBefore);
    expect(provider.signAndBroadcastTransfer).not.toHaveBeenCalled();
    expect(provider.broadcastTransaction).not.toHaveBeenCalled();
  });

  it("fails closed when provider payload contains secrets or raw transaction internals", async () => {
    const provider = createPortfolioProvider({
      tokens: [],
      nfts: [],
      privateKey: "provider-private-key",
      nested: {
        rawTx: "raw-transaction-material"
      }
    });
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/portfolio?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-portfolio-unsafe" }
    });

    await app.close();

    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      error: {
        code: "PORTFOLIO_PROVIDER_INVALID_RESPONSE",
        message: "Portfolio provider response contains unsafe material",
        retriable: false
      }
    });
    expect(response.body).not.toContain("provider-private-key");
    expect(response.body).not.toContain("raw-transaction-material");
  });

  it("fails closed when token-list provider payload contains signer internals", async () => {
    const provider = createPortfolioProvider({
      tokens: [{ symbol: "ELF", balanceRaw: "1", decimals: 8 }],
      rawSignedTransaction: "raw-signed-transaction-material",
      signer: {
        signature: "signature-material"
      }
    });
    const app = await openApp(provider);

    const response = await app.inject({
      method: "GET",
      url: `/wallets/${walletId}/tokens?chainId=AELF`,
      headers: { ...authHeaders, "x-trace-id": "trace-token-list-unsafe" }
    });

    await app.close();

    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      error: {
        code: "PORTFOLIO_PROVIDER_INVALID_RESPONSE",
        message: "Portfolio provider response contains unsafe material",
        retriable: false
      }
    });
    expect(response.body).not.toContain("raw-signed-transaction-material");
    expect(response.body).not.toContain("signature-material");
  });

  async function openApp(provider: PortfolioProvider): Promise<Awaited<ReturnType<typeof buildApp>>> {
    const app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      portfolioProvider: provider
    });
    await app.ready();
    return app;
  }

  async function tableCounts(): Promise<{ txIntents: number; approvals: number }> {
    const txIntents = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM tx_intents");
    const approvals = await db.get<{ count: number }>("SELECT COUNT(*) AS count FROM approval_events");

    return {
      txIntents: txIntents?.count ?? 0,
      approvals: approvals?.count ?? 0
    };
  }
});

function createPortfolioProvider(
  payloadOrHandler: unknown | ((input: Parameters<PortfolioProvider["getPortfolio"]>[0]) => Promise<unknown>)
): PortfolioProvider & {
  getPortfolio: ReturnType<typeof vi.fn>;
  signAndBroadcastTransfer: ReturnType<typeof vi.fn>;
  broadcastTransaction: ReturnType<typeof vi.fn>;
} {
  const getPortfolio = vi.fn(async (input: Parameters<PortfolioProvider["getPortfolio"]>[0]) => {
    if (typeof payloadOrHandler === "function") {
      return await payloadOrHandler(input);
    }

    return payloadOrHandler;
  });

  return {
    getPortfolio,
    signAndBroadcastTransfer: vi.fn(),
    broadcastTransaction: vi.fn()
  };
}
