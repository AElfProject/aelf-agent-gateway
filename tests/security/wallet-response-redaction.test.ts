import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PortkeyCaAdapter } from "../../src/adapters/portkey-ca-adapter.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import type { AuditEventInput, AuditEventPublic, AuditEventStored, AuditService } from "../../src/services/audit-service.js";

const gatewayToken = "test-gateway-token";
const headers = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_security_user"
};
const baseAddress = "SECURITYBASEADDRESS123456";
const forbiddenValues = [
  "priv-key-value",
  "seed words",
  "wallet-password",
  "raw-keystore-json",
  "keystore-ciphertext",
  "provider-token-value",
  "manager-private-material"
] as const;

describe("Wallet provider secret boundary", () => {
  let tempDir: string;
  let dbPath: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auditService: CapturingAuditService;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-security-"));
    dbPath = join(tempDir, "gateway.sqlite");
    db = await bootstrapDatabase({ filename: dbPath, busyTimeoutMs: 1_000 });
    auditService = createCapturingAuditService();
  });

  afterEach(async () => {
    await app?.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("rejects secret-bearing wallet creation responses without returning or persisting provider material", async () => {
    app = await openApp({
      async createWallet() {
        return {
          ...publicWalletResponse("security-wallet"),
          privateKey: forbiddenValues[0],
          nested: {
            mnemonic: forbiddenValues[1],
            keystore: {
              crypto: forbiddenValues[4]
            }
          }
        };
      }
    });

    const response = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: { ...headers, "x-trace-id": "trace-secret-wallet" },
      payload: { label: "Security wallet", idempotencyKey: "security-wallet-create-001" }
    });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      ok: false,
      traceId: "trace-secret-wallet",
      error: {
        code: "WALLET_PROVIDER_INVALID_RESPONSE",
        message: "Provider response contains secret material",
        retriable: false
      }
    });
    expect(await db.all("SELECT * FROM wallet_profiles")).toEqual([]);
    await expectNoForbiddenValuesPersistedOrReturned(response.body);
  });

  it("rejects secret-bearing balance responses without leaking provider material into API or audit", async () => {
    app = await openApp({
      async createWallet() {
        return publicWalletResponse("balance-wallet");
      },
      async getBalance() {
        return {
          rawAmount: "100000000",
          decimals: 8,
          headers: {
            Authorization: `Bearer ${forbiddenValues[5]}`
          },
          nested: {
            walletPassword: forbiddenValues[2],
            rawKeystore: forbiddenValues[3]
          }
        };
      }
    });

    const createResponse = await app.inject({
      method: "POST",
      url: "/wallets",
      headers,
      payload: { label: "Balance wallet", idempotencyKey: "security-balance-wallet-001" }
    });
    const walletId = createResponse.json().walletId;
    const balanceResponse = await app.inject({
      method: "GET",
      url: `/balances?walletId=${walletId}&chainId=AELF&symbol=ELF`,
      headers: { ...headers, "x-trace-id": "trace-secret-balance" }
    });

    expect(createResponse.statusCode).toBe(201);
    expect(balanceResponse.statusCode).toBe(502);
    expect(balanceResponse.json()).toMatchObject({
      ok: false,
      traceId: "trace-secret-balance",
      error: {
        code: "BALANCE_PROVIDER_INVALID_RESPONSE",
        message: "Provider response contains secret material",
        retriable: false
      }
    });
    await expectNoForbiddenValuesPersistedOrReturned(balanceResponse.body);
  });

  it("rejects secret-bearing CA wallet responses without returning or persisting guardian material", async () => {
    const adapter = new PortkeyCaAdapter(
      loadGatewayPolicyConfig({ PORTKEY_CA_ENABLED: "true" }),
      {
        async createWallet() {
          return {
            baseAddress,
            aelfAddress: `ELF_${baseAddress}_AELF`,
            tdvvAddress: `ELF_${baseAddress}_tDVV`,
            caHash: "ca_hash_public_2",
            caAddress: `ELF_${baseAddress}_AELF`,
            storageRef: "portkey-ca://wallets/ca-public-2",
            managerKey: forbiddenValues[6]
          };
        }
      }
    );

    await expect(
      adapter.createWallet({ ownerNyxUserId: "nyx_security_user", label: "CA security wallet" })
    ).rejects.toMatchObject({
      code: "CA_PROVIDER_SECRET_EXPOSURE",
      statusCode: 502,
      retriable: false
    });
    expect(await db.all("SELECT * FROM wallet_profiles")).toEqual([]);
    await expectNoForbiddenValuesPersistedOrReturned("");
  });

  async function openApp(provider: PortkeyEoaProvider, options: Partial<Parameters<typeof buildApp>[0]> = {}) {
    const nextApp = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      auditService,
      walletRepository: createWalletProfileRepository(db),
      portkeyEoaProvider: provider,
      ...options
    });
    await nextApp.ready();
    return nextApp;
  }

  async function expectNoForbiddenValuesPersistedOrReturned(responseBody: string): Promise<void> {
    await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const dbBytes = (await readFile(dbPath)).toString("utf8");
    const auditJson = JSON.stringify(auditService.events);

    for (const forbiddenValue of forbiddenValues) {
      expect(responseBody).not.toContain(forbiddenValue);
      expect(dbBytes).not.toContain(forbiddenValue);
      expect(auditJson).not.toContain(forbiddenValue);
    }
  }
});

function publicWalletResponse(id: string) {
  return {
    providerWalletId: id,
    baseAddress,
    aelfAddress: `ELF_${baseAddress}_AELF`,
    tdvvAddress: `ELF_${baseAddress}_tDVV`,
    storageRef: `portkey-eoa://wallets/${id}`
  };
}

interface CapturingAuditService extends AuditService {
  events: AuditEventStored[];
}

function createCapturingAuditService(): CapturingAuditService {
  const events: AuditEventStored[] = [];

  return {
    events,
    record(input: AuditEventInput) {
      const event: AuditEventStored = {
        ...input,
        id: `aud_${events.length + 1}`,
        createdAt: new Date("2030-01-01T00:00:00.000Z").toISOString()
      };
      events.push(event);
      return event;
    },
    list(limit = 100): AuditEventPublic[] {
      return events.slice(-limit).reverse().map((event) => ({
        id: event.id,
        traceId: event.traceId,
        operationId: event.operationId,
        status: event.status,
        createdAt: event.createdAt
      }));
    }
  };
}
