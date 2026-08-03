import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ContractViewProvider } from "../../src/adapters/contract-view-adapter.js";
import type {
  ContractWritePreparedPayload,
  ContractWritePrepareInput
} from "../../src/adapters/contract-write-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { AelfTransferSigner } from "../../src/services/transfer-service.js";

const gatewayToken = "test-gateway-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_contract_view",
  "x-nyxid-agent-id": "agent_contract_view"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_contract_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const gatewayConfig = {
  host: "127.0.0.1",
  port: 8787,
  logLevel: "silent" as const,
  nodeEnv: "test" as const,
  gatewayBearerToken: gatewayToken
};
const contractAddress = "ELF_CONTRACT_ALLOWED_AELF";
const ownerAddress = `ELF_${"A".repeat(48)}_AELF`;

function createWriteProviderSpy() {
  return {
    prepareContractWrite: vi.fn(
      async (input: ContractWritePrepareInput): Promise<ContractWritePreparedPayload> => ({
        ...input,
        policy: "ALLOWLISTED"
      })
    ),
    signContractWrite: vi.fn(),
    broadcastContractWrite: vi.fn()
  };
}

describe("HTTP integration boundary: allowlisted contract view", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let viewProvider: ContractViewProvider;
  let writeProvider: ReturnType<typeof createWriteProviderSpy>;
  let signer: AelfTransferSigner;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-contract-view-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    viewProvider = {
      viewContract: vi.fn(async () => ({
        symbol: "ELF",
        balance: "100000000",
        decimals: 8,
        privateKey: "provider-private-key",
        nested: {
          Authorization: "Bearer provider-token",
          rawKeystore: "provider-keystore"
        }
      }))
    };
    writeProvider = createWriteProviderSpy();
    signer = {
      signAndBroadcastTransfer: vi.fn()
    };

    app = await buildApp({
      config: gatewayConfig,
      database: db,
      policy: loadGatewayPolicyConfig({
        CONTRACT_WRITE_ENABLED: "true",
        CONTRACT_ALLOWLIST_JSON: JSON.stringify([
          {
            chainId: "AELF",
            contractAddress,
            methodName: "GetBalance",
            methodType: "view",
            riskLevel: "LOW",
            paramsSchema: {
              type: "object",
              required: ["symbol", "owner"],
              properties: {
                symbol: { type: "string", enum: ["ELF"] },
                owner: { type: "string" }
              },
              additionalProperties: false
            }
          },
          {
            chainId: "AELF",
            contractAddress,
            methodName: "Transfer",
            methodType: "write",
            riskLevel: "HIGH"
          }
        ])
      }),
      contractViewProvider: viewProvider,
      contractWriteProvider: writeProvider,
      transferSigner: signer
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("executes an allowlisted view with redacted response and audit metadata", async () => {
    const response = await viewContract({
      methodName: "GetBalance",
      params: {
        symbol: "ELF",
        owner: ownerAddress
      },
      traceId: "trace-contract-view-success"
    });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body).toEqual({
      ok: true,
      traceId: "trace-contract-view-success",
      chainId: "AELF",
      contractAddress,
      methodName: "GetBalance",
      riskLevel: "LOW",
      result: {
        symbol: "ELF",
        balance: "100000000",
        decimals: 8,
        privateKey: "[REDACTED]",
        nested: {
          Authorization: "[REDACTED]",
          rawKeystore: "[REDACTED]"
        }
      }
    });
    expect(JSON.stringify(body)).not.toContain("provider-private-key");
    expect(JSON.stringify(body)).not.toContain("provider-token");
    expect(JSON.stringify(body)).not.toContain("provider-keystore");

    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: { ...adminHeaders, "x-trace-id": "trace-contract-view-audit" }
    });
    expect(auditResponse.statusCode).toBe(200);
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          traceId: "trace-contract-view-success",
          operationId: "viewAelfContract",
          chainId: "AELF",
          riskLevel: "LOW",
          status: "SUCCESS"
        })
      ])
    );
    expect(JSON.stringify(auditResponse.json())).not.toContain("provider-private-key");
  });

  it("fails closed for non-allowlisted view and invalid params before provider access", async () => {
    const writeOnlyMethod = await viewContract({
      methodName: "Transfer",
      params: {
        symbol: "ELF",
        owner: ownerAddress
      },
      traceId: "trace-contract-view-write-method"
    });
    expect(writeOnlyMethod.statusCode).toBe(403);
    expect(writeOnlyMethod.json()).toMatchObject({
      ok: false,
      traceId: "trace-contract-view-write-method",
      error: {
        code: "CONTRACT_NOT_ALLOWED",
        retriable: false
      }
    });

    const invalidParams = await viewContract({
      methodName: "GetBalance",
      params: {
        symbol: "ELF",
        owner: ownerAddress,
        rawKeystore: "should-not-pass"
      },
      traceId: "trace-contract-view-invalid-params"
    });
    expect(invalidParams.statusCode).toBe(403);
    expect(invalidParams.json()).toMatchObject({
      error: {
        code: "CONTRACT_PARAMS_INVALID",
        retriable: false
      }
    });
    expect(viewProvider.viewContract).not.toHaveBeenCalled();
  });

  it("maps provider failures to traceable redacted Gateway errors", async () => {
    await app.close();
    app = await buildApp({
      config: gatewayConfig,
      database: db,
      policy: loadGatewayPolicyConfig({
        CONTRACT_ALLOWLIST_JSON: JSON.stringify([
          {
            chainId: "AELF",
            contractAddress,
            methodName: "GetBalance",
            methodType: "view",
            riskLevel: "LOW"
          }
        ])
      }),
      contractViewProvider: {
        viewContract: vi.fn(async () => {
          throw new Error("provider leaked privateKey provider-private-key and Bearer provider-token");
        })
      },
      contractWriteProvider: writeProvider,
      transferSigner: signer
    });
    await app.ready();

    const response = await viewContract({
      methodName: "GetBalance",
      params: {
        symbol: "ELF",
        owner: ownerAddress
      },
      traceId: "trace-contract-view-provider-unavailable"
    });
    const body = response.json();

    expect(response.statusCode).toBe(503);
    expect(body).toEqual({
      ok: false,
      traceId: "trace-contract-view-provider-unavailable",
      error: {
        code: "CONTRACT_PROVIDER_UNAVAILABLE",
        message: "Contract view provider unavailable",
        retriable: true
      }
    });
    expect(JSON.stringify(body)).not.toContain("provider-private-key");
    expect(JSON.stringify(body)).not.toContain("provider-token");
  });

  it("does not create tx intents, approvals, signer calls, broadcast calls, or write provider calls", async () => {
    const response = await viewContract({
      methodName: "GetBalance",
      params: {
        symbol: "ELF",
        owner: ownerAddress
      },
      traceId: "trace-contract-view-readonly"
    });
    const txIntentCount = await db.get<{ count: number }>("SELECT COUNT(*) as count FROM tx_intents");
    const approvalCount = await db.get<{ count: number }>("SELECT COUNT(*) as count FROM approval_events");

    expect(response.statusCode).toBe(200);
    expect(txIntentCount?.count).toBe(0);
    expect(approvalCount?.count).toBe(0);
    expect(writeProvider.prepareContractWrite).not.toHaveBeenCalled();
    expect(writeProvider.signContractWrite).not.toHaveBeenCalled();
    expect(writeProvider.broadcastContractWrite).not.toHaveBeenCalled();
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });

  async function viewContract(input: {
    methodName: string;
    params: Record<string, unknown>;
    traceId: string;
  }) {
    return await app.inject({
      method: "POST",
      url: "/contracts/view",
      headers: { ...aliceHeaders, "x-trace-id": input.traceId },
      payload: {
        chainId: "AELF",
        contractAddress,
        methodName: input.methodName,
        params: input.params
      }
    });
  }
});
