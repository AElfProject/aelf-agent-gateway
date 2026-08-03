import { mkdtemp, rm } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import type {
  PortkeyEoaBridgeInvocation,
  PortkeyEoaBridgeRunner
} from "../../src/adapters/portkey-eoa-runtime-provider.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import type { AelfTransferSigner } from "../../src/services/transfer-service.js";
import {
  providerWorkerProtocolVersion,
  parseWorkerRequest,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  workerMethodValues,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import {
  ProviderWorkerSupervisor,
  type WorkerProcessHandle
} from "../../src/workers/provider-worker-supervisor.js";

const gatewayToken = "test-gateway-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_alice",
  "x-nyxid-agent-id": "agent_transfer_1"
};
const bobHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_bob"
};
const adminHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_admin",
  "x-nyxid-scopes": "audit:read gateway:admin"
};
const baseAddress = "TRANSFERBASE1234567890";
const destination = "ELF_DESTINATION123456_AELF";
const txId = "d".repeat(64);
const realModePasswordEnv = "PORTKEY_TEST_WALLET_PASSWORD";

describe("HTTP integration boundary: transfer prepare approval send", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let currentTime: Date;
  let balanceRawAmount: string;
  let balanceReads: number;
  let signer: AelfTransferSigner;
  let dispatchWorker: TestDispatchWorker;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-wp06-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
    currentTime = new Date("2030-01-01T00:00:00.000Z");
    balanceRawAmount = "1000000000";
    balanceReads = 0;
    signer = {
      signAndBroadcastTransfer: vi.fn(async () => ({
        txId,
        status: "SENT" as const
      }))
    };
    dispatchWorker = createTestDispatchWorker();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      portkeyEoaProvider: createProvider(() => balanceRawAmount, () => {
        balanceReads += 1;
      }),
      transferSigner: signer,
      providerWorkerClient: dispatchWorker.rpc,
      transferNow: () => currentTime,
      approvalBaseUrl: "http://127.0.0.1:8787"
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("prepares, approves, sends, and deduplicates an approved transfer", async () => {
    const wallet = await createWallet(app);
    const prepared = await prepareTransfer(app, wallet.walletId, "idem-transfer-1");

    expect(prepared.statusCode).toBe(200);
    expect(prepared.body).toMatchObject({
      status: "PENDING_APPROVAL",
      from: `ELF_${baseAddress}_AELF`,
      to: destination,
      symbol: "ELF",
      amount: "1.25",
      rawAmount: "125000000",
      chainId: "AELF",
      riskLevel: "LOW",
      approvalRequired: true
    });
    expect(prepared.body.prepareId).toMatch(/^prep_/u);
    expect(prepared.body.approvalId).toMatch(/^appr_/u);
    expect(prepared.body.approvalUrl).toBe(`http://127.0.0.1:8787/approvals/${prepared.body.approvalId}`);
    expect(prepared.body.preview).toMatchObject({
      operation: "TRANSFER",
      chainId: "AELF",
      payloadHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      riskLevel: "LOW",
      expiresAt: prepared.body.expiresAt,
      summary: {
        from: `ELF_${baseAddress}_AELF`,
        to: destination,
        symbol: "ELF",
        amount: "1.25",
        rawAmount: "125000000",
        estimatedFee: {
          symbol: "ELF",
          amount: "0.01",
          rawAmount: "1000000",
          decimals: 8
        }
      }
    });
    expect(JSON.stringify(prepared.body.preview)).not.toMatch(
      /privateKey|mnemonic|walletPassword|rawSignedTransaction|storageRef|Bearer/iu
    );

    const samePrepare = await prepareTransfer(app, wallet.walletId, "idem-transfer-1");
    expect(samePrepare.statusCode).toBe(200);
    expect(samePrepare.body.prepareId).toBe(prepared.body.prepareId);

    const approval = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders
    });
    expect(approval.statusCode).toBe(200);
    expect(approval.json()).toMatchObject({
      approvalId: prepared.body.approvalId,
      prepareId: prepared.body.prepareId,
      status: "PENDING",
      walletId: wallet.walletId
    });

    const approved = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({
      status: "APPROVED",
      summary: {
        status: "APPROVED"
      }
    });

    const sent = await sendTransfer(app, prepared.body.prepareId);
    const duplicate = await sendTransfer(app, prepared.body.prepareId);

    expect(sent.statusCode).toBe(200);
    expect(sent.body).toEqual({
      prepareId: prepared.body.prepareId,
      txId,
      status: "SENT",
      chainId: "AELF"
    });
    expect(duplicate.body).toEqual(sent.body);
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(dispatchWorker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();

    const auditResponse = await app.inject({
      method: "GET",
      url: "/admin/audit-events",
      headers: adminHeaders
    });
    expect(auditResponse.statusCode).toBe(200);
    expect(auditResponse.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operationId: "sendAelfTransfer",
          txId,
          riskLevel: "HIGH",
          status: "SUCCESS"
        })
      ])
    );
  });

  it("wires real EOA runtime mode through app construction without explicit provider or signer injection", async () => {
    await app.close();
    const bridgeOperations: string[] = [];
    const workerEnvironment = {
      NODE_ENV: "test",
      GATEWAY_BEARER_TOKEN: gatewayToken,
      EOA_PROVIDER_MODE: "real",
      PORTKEY_EOA_NETWORK: "mainnet",
      PORTKEY_EOA_WALLET_DIR: join(tempDir, "runtime-wallets"),
      PORTKEY_EOA_WALLET_CONTEXT_PATH: join(tempDir, "runtime-context.json"),
      PORTKEY_EOA_WALLET_PASSWORD_SOURCE: `env:${realModePasswordEnv}`,
      [realModePasswordEnv]: "integration-runtime-password",
      PORTKEY_WORKER_MODE: "managed",
      PORTKEY_WORKER_SOCKET_PATH: join(tempDir, "worker.sock"),
      PORTKEY_WORKER_DATA_DIR: join(tempDir, "worker-data"),
      PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:INTEGRATION_WORKER_JOURNAL_KEY",
      INTEGRATION_WORKER_JOURNAL_KEY: "1".repeat(64),
      PORTKEY_WORKER_STARTUP_TIMEOUT_MS: "100",
      PORTKEY_WORKER_REQUEST_TIMEOUT_MS: "100"
    };
    const runtimeConfig = loadRuntimeConfig(workerEnvironment);
    const child = new AppWorkerProcess();
    let spawnedEnvironment: NodeJS.ProcessEnv | undefined;
    const supervisor = new ProviderWorkerSupervisor(
      runtimeConfig.providerWorker,
      dispatchWorker.rpc,
      {
        environment: workerEnvironment,
        retryIntervalMs: 5,
        shutdownTimeoutMs: 50,
        spawn: (_command, _args, options) => {
          spawnedEnvironment = options.env as NodeJS.ProcessEnv;
          return child;
        }
      }
    );
    const runtimeApp = await buildApp({
      runtimeConfig,
      database: db,
      portkeyEoaRuntimeProviderOptions: {
        env: { PATH: "/usr/bin:/bin" },
        runner: createRuntimeBridgeRunner(bridgeOperations)
      },
      providerWorkerClient: dispatchWorker.rpc,
      providerWorkerSupervisor: supervisor,
      transferNow: () => currentTime,
      approvalBaseUrl: "http://127.0.0.1:8787"
    });
    app = runtimeApp;
    await app.ready();

    const wallet = await createWallet(app);
    const prepared = await prepareTransfer(app, wallet.walletId, "idem-runtime-wired");
    await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });
    const sent = await sendTransfer(app, prepared.body.prepareId);
    const duplicate = await sendTransfer(app, prepared.body.prepareId);

    expect(prepared.statusCode).toBe(200);
    expect(prepared.body.estimatedFee).toEqual({
      symbol: "ELF",
      amount: "0.01",
      rawAmount: "1000000",
      decimals: 8
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.body).toEqual({
      prepareId: prepared.body.prepareId,
      txId,
      status: "SENT",
      chainId: "AELF"
    });
    expect(duplicate.body).toEqual(sent.body);
    expect(bridgeOperations).toEqual([]);
    expect(dispatchWorker.calls).toEqual(
      expect.arrayContaining([
        "provisionWallet",
        "getBalance",
        "estimateTransferFee",
        "prepareDispatch",
        "submitDispatch"
      ])
    );
    expect(supervisor.snapshot()).toEqual({
      mode: "managed",
      running: true,
      healthy: true
    });
    expect(spawnedEnvironment?.GATEWAY_BEARER_TOKEN).toBeUndefined();
    await app.close();
    expect(child.signals).toEqual(["SIGTERM"]);
  });

  it("keeps read-only routes available when the configured external worker is down", async () => {
    await app.close();
    const runtimeConfig = loadRuntimeConfig({
      NODE_ENV: "test",
      GATEWAY_BEARER_TOKEN: gatewayToken,
      EOA_PROVIDER_MODE: "real",
      PORTKEY_EOA_NETWORK: "mainnet",
      PORTKEY_EOA_WALLET_DIR: join(tempDir, "unavailable-wallets"),
      PORTKEY_EOA_WALLET_CONTEXT_PATH: join(tempDir, "unavailable-context.json"),
      PORTKEY_EOA_WALLET_PASSWORD_SOURCE: `env:${realModePasswordEnv}`,
      PORTKEY_WORKER_MODE: "external",
      PORTKEY_WORKER_SOCKET_PATH: join(tempDir, "unavailable-worker.sock"),
      PORTKEY_WORKER_DATA_DIR: join(tempDir, "unavailable-worker-data"),
      PORTKEY_WORKER_JOURNAL_KEY_SOURCE: "env:UNAVAILABLE_WORKER_JOURNAL_KEY",
      PORTKEY_WORKER_STARTUP_TIMEOUT_MS: "100",
      PORTKEY_WORKER_REQUEST_TIMEOUT_MS: "100"
    });
    const unavailableWorker = {
      request: vi.fn(async () => {
        throw new Error("worker unavailable");
      })
    } as unknown as ProviderWorkerRpc;
    app = await buildApp({
      runtimeConfig,
      database: db,
      providerWorkerClient: unavailableWorker
    });
    await app.ready();

    const chains = await app.inject({ method: "GET", url: "/chains", headers: aliceHeaders });
    const wallet = await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "EOA",
        label: "Unavailable worker",
        idempotencyKey: "unavailable-worker-wallet-001"
      }
    });
    expect(chains.statusCode).toBe(200);
    expect(wallet.statusCode).toBe(503);
    expect(wallet.json().error.code).toBe("WALLET_PROVIDER_UNAVAILABLE");
  });

  it("does not sign without approval, after denial, or after expiration", async () => {
    const wallet = await createWallet(app);
    const pending = await prepareTransfer(app, wallet.walletId, "idem-no-approval");

    const withoutApproval = await sendTransfer(app, pending.body.prepareId);
    expect(withoutApproval.statusCode).toBe(409);
    expect(withoutApproval.body.error.code).toBe("APPROVAL_REQUIRED");

    const denied = await prepareTransfer(app, wallet.walletId, "idem-denied");
    const denyResponse = await app.inject({
      method: "POST",
      url: `/approvals/${denied.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "DENY" }
    });
    expect(denyResponse.statusCode).toBe(200);
    const deniedSend = await sendTransfer(app, denied.body.prepareId);
    expect(deniedSend.statusCode).toBe(403);
    expect(deniedSend.body.error.code).toBe("APPROVAL_DENIED");

    const expired = await prepareTransfer(app, wallet.walletId, "idem-expired");
    currentTime = new Date("2030-01-01T00:06:00.000Z");
    const expiredSend = await sendTransfer(app, expired.body.prepareId);
    expect(expiredSend.statusCode).toBe(403);
    expect(expiredSend.body.error.code).toBe("APPROVAL_EXPIRED");
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });

  it("rejects wrong owner approval, insufficient balance, policy denial, and idempotency mismatch", async () => {
    const wallet = await createWallet(app);
    const prepared = await prepareTransfer(app, wallet.walletId, "idem-owner");

    const wrongOwner = await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: bobHeaders,
      payload: { decision: "APPROVE" }
    });
    expect(wrongOwner.statusCode).toBe(404);
    expect(wrongOwner.json().error.code).toBe("APPROVAL_NOT_FOUND");
    const wrongOwnerSend = await app.inject({
      method: "POST",
      url: "/transfers/send",
      headers: bobHeaders,
      payload: { prepareId: prepared.body.prepareId }
    });
    expect(wrongOwnerSend.statusCode).toBe(404);
    expect(wrongOwnerSend.json().error.code).toBe("TRANSFER_NOT_FOUND");
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();

    balanceRawAmount = "100";
    const insufficient = await prepareTransfer(app, wallet.walletId, "idem-insufficient");
    expect(insufficient.statusCode).toBe(409);
    expect(insufficient.body.error.code).toBe("INSUFFICIENT_BALANCE");

    balanceRawAmount = "1000000000";
    const overLimit = await prepareTransfer(app, wallet.walletId, "idem-over-limit", {
      amount: "6"
    });
    expect(overLimit.statusCode).toBe(403);
    expect(overLimit.body.error).toMatchObject({
      code: "POLICY_DENIED",
      details: {
        reasons: ["SINGLE_TRANSFER_LIMIT_EXCEEDED"]
      }
    });

    const first = await prepareTransfer(app, wallet.walletId, "idem-mismatch");
    const mismatch = await prepareTransfer(app, wallet.walletId, "idem-mismatch", {
      amount: "1.5"
    });
    expect(first.statusCode).toBe(200);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.body.error.code).toBe("IDEMPOTENCY_PAYLOAD_MISMATCH");
  });

  it("rejects mutable send parameters and payload mismatch before signing", async () => {
    const wallet = await createWallet(app);
    const prepared = await prepareTransfer(app, wallet.walletId, "idem-payload-mismatch");
    await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });

    const extraSendFields = await app.inject({
      method: "POST",
      url: "/transfers/send",
      headers: aliceHeaders,
      payload: {
        prepareId: prepared.body.prepareId,
        to: "ELF_ATTACKER123456_AELF",
        amount: "4"
      }
    });
    expect(extraSendFields.statusCode).toBe(400);
    expect(extraSendFields.json().error.code).toBe("VALIDATION_ERROR");

    await db.run("UPDATE tx_intents SET raw_amount = ? WHERE id = ?", ["200000000", prepared.body.prepareId]);
    const mismatch = await sendTransfer(app, prepared.body.prepareId);
    expect(mismatch.statusCode).toBe(403);
    expect(mismatch.body.error.code).toBe("PAYLOAD_MISMATCH");
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
  });

  it("enforces advanced approval controls before balance reads, tx intent creation, or approval creation", async () => {
    await app.close();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      policy: loadGatewayPolicyConfig({
        GATEWAY_ADVANCED_APPROVAL_POLICY_JSON: JSON.stringify({
          addressBook: {
            allow: ["ELF_SAFEDESTINATION123_AELF"],
            deny: [destination]
          },
          spendCaps: {
            dailyRaw: "200000000",
            weeklyRaw: "300000000",
            symbol: "ELF"
          },
          operationCaps: [
            {
              operation: "TRANSFER",
              chainId: "AELF",
              symbol: "ELF",
              maxRaw: "150000000"
            }
          ]
        })
      }),
      database: db,
      portkeyEoaProvider: createProvider(() => balanceRawAmount, () => {
        balanceReads += 1;
      }),
      transferSigner: signer,
      providerWorkerClient: dispatchWorker.rpc,
      transferNow: () => currentTime,
      approvalBaseUrl: "http://127.0.0.1:8787"
    });
    await app.ready();

    const wallet = await createWallet(app);
    const readsBeforeDenied = balanceReads;
    const addressDenied = await prepareTransfer(app, wallet.walletId, "idem-advanced-address-deny");
    const deniedCounts = await countPreparedRows(db, "idem-advanced-address-deny");

    expect(addressDenied.statusCode).toBe(403);
    expect(addressDenied.body.error).toMatchObject({
      code: "POLICY_DENIED",
      details: {
        reasons: ["ADDRESS_BOOK_DENIED"]
      }
    });
    expect(deniedCounts).toEqual({ intents: 0, approvals: 0 });
    expect(balanceReads).toBe(readsBeforeDenied);

    const allowed = await prepareTransfer(app, wallet.walletId, "idem-advanced-allowed", {
      amount: "1",
      to: "ELF_SAFEDESTINATION123_AELF"
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.body.status).toBe("PENDING_APPROVAL");

    currentTime = new Date("2030-01-01T00:01:00.000Z");
    const readsBeforeCapDenied = balanceReads;
    const capDenied = await prepareTransfer(app, wallet.walletId, "idem-advanced-daily-cap", {
      amount: "1.25",
      to: "ELF_SAFEDESTINATION123_AELF"
    });
    const capDeniedCounts = await countPreparedRows(db, "idem-advanced-daily-cap");

    expect(capDenied.statusCode).toBe(403);
    expect(capDenied.body.error).toMatchObject({
      code: "POLICY_DENIED",
      details: {
        reasons: ["DAILY_SPEND_CAP_EXCEEDED"]
      }
    });
    expect(capDeniedCounts).toEqual({ intents: 0, approvals: 0 });
    expect(balanceReads).toBe(readsBeforeCapDenied);
  });

  it("fails loudly when persisted fee estimate JSON is malformed", async () => {
    const wallet = await createWallet(app);
    const prepared = await prepareTransfer(app, wallet.walletId, "idem-malformed-fee");

    await db.run("UPDATE tx_intents SET estimated_fee_json = ? WHERE id = ?", [
      "not-json",
      prepared.body.prepareId
    ]);

    const response = await app.inject({
      method: "GET",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({
      error: {
        code: "TRANSFER_FEE_ESTIMATE_INVALID",
        retriable: true
      }
    });
  });

  it("keeps the intent unsent when signer fails before a transaction id is available", async () => {
    dispatchWorker = createTestDispatchWorker({ failPrepare: true });
    await app.close();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      database: db,
      portkeyEoaProvider: createProvider(() => balanceRawAmount),
      transferSigner: signer,
      providerWorkerClient: dispatchWorker.rpc,
      transferNow: () => currentTime,
      approvalBaseUrl: "http://127.0.0.1:8787"
    });
    await app.ready();
    const wallet = await createWallet(app);
    const prepared = await prepareTransfer(app, wallet.walletId, "idem-signer-fails");
    await app.inject({
      method: "POST",
      url: `/approvals/${prepared.body.approvalId}`,
      headers: aliceHeaders,
      payload: { decision: "APPROVE" }
    });

    const failedSend = await sendTransfer(app, prepared.body.prepareId);
    const persisted = await db.get<{ status: string; tx_id: string | null }>(
      "SELECT status, tx_id FROM tx_intents WHERE id = ?",
      [prepared.body.prepareId]
    );

    expect(failedSend.statusCode).toBe(503);
    expect(failedSend.body.error).toMatchObject({
      code: "PROVIDER_WORKER_UNAVAILABLE",
      retriable: true
    });
    expect(failedSend.body.error.message).not.toContain("/secret/wallet-dir");
    expect(dispatchWorker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(signer.signAndBroadcastTransfer).not.toHaveBeenCalled();
    expect(persisted).toEqual({
      status: "APPROVED",
      tx_id: null
    });
  });
});

function createProvider(readBalanceRawAmount: () => string, onBalanceRead: () => void = () => undefined): PortkeyEoaProvider {
  return {
    async createWallet() {
      return {
        providerWalletId: "provider-transfer-wallet",
        baseAddress,
        aelfAddress: `ELF_${baseAddress}_AELF`,
        tdvvAddress: `ELF_${baseAddress}_tDVV`,
        storageRef: "portkey-eoa://wallets/provider-transfer-wallet"
      };
    },
    async getBalance(input) {
      onBalanceRead();
      return {
        chainId: input.chainId,
        address: input.address,
        symbol: input.symbol,
        rawAmount: readBalanceRawAmount(),
        decimals: 8
      };
    }
  };
}

async function createWallet(app: Awaited<ReturnType<typeof buildApp>>) {
  const response = await app.inject({
    method: "POST",
    url: "/wallets",
    headers: aliceHeaders,
    payload: {
      walletType: "EOA",
      label: "Transfer wallet",
      idempotencyKey: `transfer-wallet-${crypto.randomUUID()}`
    }
  });

  expect(response.statusCode).toBe(201);
  return response.json();
}

async function prepareTransfer(
  app: Awaited<ReturnType<typeof buildApp>>,
  walletId: string,
  idempotencyKey: string,
  override: Partial<{ amount: string; to: string }> = {}
) {
  const response = await app.inject({
    method: "POST",
    url: "/transfers/prepare",
    headers: aliceHeaders,
    payload: {
      fromWalletId: walletId,
      to: override.to ?? destination,
      symbol: "ELF",
      amount: override.amount ?? "1.25",
      chainId: "AELF",
      memo: "test",
      idempotencyKey
    }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function sendTransfer(app: Awaited<ReturnType<typeof buildApp>>, prepareId: string) {
  const response = await app.inject({
    method: "POST",
    url: "/transfers/send",
    headers: aliceHeaders,
    payload: { prepareId }
  });

  return {
    statusCode: response.statusCode,
    body: response.json()
  };
}

async function countPreparedRows(db: SqliteDatabase, idempotencyKey: string) {
  return await db.get<{ intents: number; approvals: number }>(
    "SELECT (SELECT COUNT(*) FROM tx_intents WHERE idempotency_key = ?) AS intents, (SELECT COUNT(*) FROM approval_events WHERE tx_intent_id IN (SELECT id FROM tx_intents WHERE idempotency_key = ?)) AS approvals",
    [idempotencyKey, idempotencyKey]
  );
}

function createRuntimeBridgeRunner(operations: string[]): PortkeyEoaBridgeRunner {
  return {
    async run(invocation: PortkeyEoaBridgeInvocation) {
      operations.push(invocation.request.operation);
      expect(JSON.stringify(invocation.request)).not.toContain("integration-runtime-password");
      if (invocation.request.operation === "createWallet") {
        return {
          providerWalletId: "provider-transfer-wallet",
          baseAddress,
          aelfAddress: `ELF_${baseAddress}_AELF`,
          tdvvAddress: `ELF_${baseAddress}_tDVV`,
          storageRef: `portkey-eoa://wallets/${baseAddress}`
        };
      }
      if (invocation.request.operation === "getBalance") {
        return {
          rawAmount: "1000000000",
          decimals: 8
        };
      }
      if (invocation.request.operation === "estimateTransferFee") {
        return {
          fee: {
            ELF: 1000000
          }
        };
      }
      if (invocation.request.operation === "signAndBroadcastTransfer") {
        expect(invocation.request.payload).toMatchObject({
          prepareId: expect.stringMatching(/^prep_/u),
          storageRef: `portkey-eoa://wallets/${baseAddress}`,
          signerAddress: baseAddress
        });
        return {
          txId,
          status: "SENT"
        };
      }

      throw new Error("Unexpected runtime bridge operation");
    }
  };
}

interface TestDispatchWorker {
  rpc: ProviderWorkerRpc;
  calls: WorkerMethod[];
}

function createTestDispatchWorker(options: { failPrepare?: boolean } = {}): TestDispatchWorker {
  const calls: WorkerMethod[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    request: vi.fn(async <M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> => {
      parseWorkerRequest(request);
      calls.push(request.method);
      if (request.method === "health") {
        return workerSuccess(request, {
          healthy: true,
          protocolVersion: providerWorkerProtocolVersion,
          journalReady: true,
          methods: [...workerMethodValues]
        });
      }
      if (request.method === "provisionWallet") {
        const payload = request.payload as { provisioningId: string };
        return workerSuccess(request, {
          provisioningId: payload.provisioningId,
          walletType: "EOA",
          status: "ACTIVE",
          providerRef: baseAddress,
          baseAddress,
          aelfAddress: `ELF_${baseAddress}_AELF`,
          tdvvAddress: `ELF_${baseAddress}_tDVV`,
          expiresAt: "2030-01-01T00:00:00.000Z"
        });
      }
      if (request.method === "getBalance") {
        const payload = request.payload as { chainId: "AELF" | "tDVV"; address: string; symbol: string };
        return workerSuccess(request, {
          ...payload,
          rawAmount: "1000000000",
          decimals: 8
        });
      }
      if (request.method === "estimateTransferFee") {
        return workerSuccess(request, {
          symbol: "ELF",
          amount: "0.01",
          rawAmount: "1000000",
          decimals: 8
        });
      }
      if (request.method === "prepareDispatch") {
        if (options.failPrepare === true) {
          throw new Error("provider worker unavailable");
        }
        const payload = request.payload as {
          dispatchRef: string;
          prepareId: string;
          payloadHash: string;
        };
        const prepared = records.get(payload.prepareId) ?? {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId,
          payloadHash: payload.payloadHash,
          txId,
          signedDigest: "c".repeat(64),
          state: "SIGNED" as const
        };
        records.set(payload.prepareId, prepared);
        return workerSuccess(request, prepared);
      }
      if (request.method === "getDispatch") {
        const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
        const prepared = Array.from(records.values()).find((record) => record.dispatchRef === dispatchRef);
        return prepared === undefined
          ? workerFailure(request, "DISPATCH_NOT_FOUND")
          : workerSuccess(request, prepared);
      }
      if (request.method === "submitDispatch") {
        const payload = request.payload as { prepareId: string };
        const prepared = records.get(payload.prepareId);
        if (prepared === undefined) {
          return workerFailure(request, "DISPATCH_NOT_FOUND");
        }
        records.set(payload.prepareId, { ...prepared, state: "SUBMITTED" });
        return workerSuccess(request, {
          dispatchRef: prepared.dispatchRef,
          txId: prepared.txId,
          signedDigest: prepared.signedDigest,
          state: "SUBMITTED"
        });
      }
      return workerFailure(request, "METHOD_NOT_SUPPORTED");
    }) as ProviderWorkerRpc["request"]
  };
  return { rpc, calls };
}

class AppWorkerProcess extends EventEmitter implements WorkerProcessHandle {
  readonly signals: NodeJS.Signals[] = [];
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;

  kill(signal: NodeJS.Signals): boolean {
    this.signals.push(signal);
    this.signalCode = signal;
    return true;
  }
}

function workerSuccess<M extends WorkerMethod>(request: WorkerRequestFor<M>, result: unknown): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function workerFailure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "DISPATCH_NOT_FOUND" | "METHOD_NOT_SUPPORTED"
): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: false,
    error: {
      code,
      message: code === "DISPATCH_NOT_FOUND" ? "Dispatch was not found" : "Method not supported",
      retriable: false
    }
  } as WorkerResponseFor<M>;
}
