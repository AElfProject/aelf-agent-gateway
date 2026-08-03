import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PrepareDispatchRequest,
  PreparedDispatchResult,
  ProviderWorkerRpc,
  WorkerMethod,
  WorkerRequestFor,
  WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import {
  WalletTypeSignerRouter,
  type WalletTypeSigner
} from "../../src/adapters/wallet-type-signer.js";
import type { PortkeyEoaProvider } from "../../src/adapters/portkey-eoa-adapter.js";
import { buildApp } from "../../src/app.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import {
  closeDatabaseClient,
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";

const gatewayToken = "ca-routing-token";
const ownerNyxUserId = "nyx_ca_routing";
const headers = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": ownerNyxUserId,
  "x-nyxid-agent-id": "agent_ca_routing"
};
const now = new Date("2030-01-01T00:00:00.000Z");

describe("HTTP integration boundary: persisted wallet-type write routing", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let bundle: RepositoryBundle;
  let worker: RoutingWorker;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "ca-write-routing-"));
    db = await bootstrapDatabase({
      filename: join(tempDir, "gateway.sqlite"),
      busyTimeoutMs: 2_000
    });
    bundle = createSqliteRepositoryBundle(db);
    worker = new RoutingWorker();
    app = await buildApp({
      config: {
        host: "127.0.0.1",
        port: 8787,
        logLevel: "silent",
        nodeEnv: "test",
        gatewayBearerToken: gatewayToken
      },
      policy: loadGatewayPolicyConfig({
        NODE_ENV: "test",
        PORTKEY_CA_ENABLED: "true",
        PORTKEY_CA_RECOVERY_ENABLED: "true",
        PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "true",
        CONTRACT_WRITE_ENABLED: "true",
        CONTRACT_ALLOWLIST_JSON: JSON.stringify([
          {
            chainId: "AELF",
            contractAddress: "ELF_ROUTINGCONTRACT_AELF",
            methodName: "SetValue",
            methodType: "write",
            riskLevel: "HIGH",
            paramsSchema: {
              type: "object",
              required: ["value"],
              properties: { value: { type: "string" } },
              additionalProperties: false
            }
          }
        ])
      }),
      database: db,
      portkeyEoaProvider: eoaProvider(),
      contractWriteProvider: {
        async prepareContractWrite(input) {
          return { ...input, policy: "ALLOWLISTED" as const };
        }
      },
      providerWorkerClient: worker,
      transferNow: () => now,
      caAuthServiceOptions: { now: () => now },
      dispatchServiceOptions: { now: () => now }
    });
    await seedWallets(bundle);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("routes a CA transfer from persisted wallet metadata without invoking the EOA signer", async () => {
    const prepareId = await createApprovedTransfer("wallet_ca", "ca-route-transfer-001");
    const intent = await bundle.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);
    expect(intent).toBeDefined();
    await createReadyCaSession(bundle, intent!);

    const sent = await sendTransfer(prepareId);

    expect(sent.statusCode).toBe(200);
    expect(worker.caPrepareCount).toBe(1);
    expect(worker.eoaPrepareCount).toBe(0);
    expect(worker.lastCaSessionRef).toBe("ca_worker_session_001");
  });

  it("routes an EOA transfer without invoking the CA signer", async () => {
    const prepareId = await createApprovedTransfer("wallet_eoa", "eoa-route-transfer-001");

    const sent = await sendTransfer(prepareId);

    expect(sent.statusCode).toBe(200);
    expect(worker.eoaPrepareCount).toBe(1);
    expect(worker.caPrepareCount).toBe(0);
    expect(worker.lastCaSessionRef).toBeUndefined();
  });

  it("routes a CA contract write through manager-forward without invoking the EOA signer", async () => {
    const prepareId = await createApprovedContractWrite(
      "wallet_ca",
      "ca-route-contract-write-001"
    );
    const intent = await bundle.txIntentRepository.getByOwner(ownerNyxUserId, prepareId);
    expect(intent).toBeDefined();
    await createReadyCaSession(bundle, intent!);

    const sent = await sendContractWrite(prepareId);

    expect(sent.statusCode).toBe(200);
    expect(worker.caPrepareCount).toBe(1);
    expect(worker.eoaPrepareCount).toBe(0);
    expect(worker.lastOperation).toBe("CONTRACT_WRITE");
    expect(worker.lastCaSessionRef).toBe("ca_worker_session_001");
    expect(
      (await bundle.caAuthSessionRepository.getByOwner(ownerNyxUserId, "ca_auth_routing_001"))
        ?.status
    ).toBe("CONSUMED");
  });

  it("routes an EOA contract write without invoking the CA signer", async () => {
    const prepareId = await createApprovedContractWrite(
      "wallet_eoa",
      "eoa-route-contract-write-001"
    );

    const sent = await sendContractWrite(prepareId);

    expect(sent.statusCode).toBe(200);
    expect(worker.eoaPrepareCount).toBe(1);
    expect(worker.caPrepareCount).toBe(0);
    expect(worker.lastOperation).toBe("CONTRACT_WRITE");
    expect(worker.lastCaSessionRef).toBeUndefined();
  });

  async function createApprovedTransfer(walletId: string, idempotencyKey: string): Promise<string> {
    const prepared = await app.inject({
      method: "POST",
      url: "/transfers/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        to: "ELF_ROUTEDESTINATION_AELF",
        symbol: "ELF",
        amount: "1",
        chainId: "AELF",
        idempotencyKey
      }
    });
    expect(prepared.statusCode).toBe(200);
    const body = prepared.json();
    const approval = await app.inject({
      method: "POST",
      url: `/approvals/${body.approvalId}`,
      headers,
      payload: { decision: "APPROVE" }
    });
    expect(approval.statusCode).toBe(200);
    return body.prepareId as string;
  }

  async function sendTransfer(prepareId: string) {
    return await app.inject({
      method: "POST",
      url: "/transfers/send",
      headers,
      payload: { prepareId }
    });
  }

  async function createApprovedContractWrite(
    walletId: string,
    idempotencyKey: string
  ): Promise<string> {
    const prepared = await app.inject({
      method: "POST",
      url: "/contracts/write/prepare",
      headers,
      payload: {
        fromWalletId: walletId,
        chainId: "AELF",
        contractAddress: "ELF_ROUTINGCONTRACT_AELF",
        methodName: "SetValue",
        params: { value: "routing-value" },
        idempotencyKey
      }
    });
    expect(prepared.statusCode).toBe(200);
    const body = prepared.json();
    const approval = await app.inject({
      method: "POST",
      url: `/approvals/${body.approvalId}`,
      headers,
      payload: { decision: "APPROVE" }
    });
    expect(approval.statusCode).toBe(200);
    return body.prepareId as string;
  }

  async function sendContractWrite(prepareId: string) {
    return await app.inject({
      method: "POST",
      url: "/contracts/write/send",
      headers,
      payload: { prepareId }
    });
  }
});

describe("worker boundary: wallet-type signer strategy", () => {
  it("selects exactly one signer from the persisted wallet type", async () => {
    const eoa = signer("eoa");
    const ca = signer("ca");
    const router = new WalletTypeSignerRouter({ EOA: eoa, CA: ca });

    await router.prepareDispatch(dispatchRequest("CA"));
    await router.prepareDispatch(dispatchRequest("EOA"));

    expect(ca.prepareDispatch).toHaveBeenCalledTimes(1);
    expect(eoa.prepareDispatch).toHaveBeenCalledTimes(1);
    expect(ca.prepareDispatch).toHaveBeenCalledWith(expect.objectContaining({ walletType: "CA" }));
    expect(eoa.prepareDispatch).toHaveBeenCalledWith(expect.objectContaining({ walletType: "EOA" }));
  });
});

class RoutingWorker implements ProviderWorkerRpc {
  eoaPrepareCount = 0;
  caPrepareCount = 0;
  lastCaSessionRef: string | undefined;
  lastOperation: PrepareDispatchRequest["operation"] | undefined;
  private readonly dispatches = new Map<string, PreparedDispatchResult>();

  async request<M extends WorkerMethod>(
    request: WorkerRequestFor<M>
  ): Promise<WorkerResponseFor<M>> {
    if (request.method === "prepareDispatch") {
      const payload = request.payload as PrepareDispatchRequest;
      this.lastOperation = payload.operation;
      if (payload.walletType === "CA") {
        this.caPrepareCount += 1;
        this.lastCaSessionRef = payload.caSessionRef;
      } else {
        this.eoaPrepareCount += 1;
      }
      const txId = createHash("sha256").update(`tx:${payload.prepareId}`).digest("hex");
      const result: PreparedDispatchResult = {
        dispatchRef: payload.dispatchRef,
        prepareId: payload.prepareId,
        payloadHash: payload.payloadHash,
        txId,
        signedDigest: createHash("sha256").update(`signed:${payload.prepareId}`).digest("hex"),
        state: "SIGNED"
      };
      this.dispatches.set(payload.dispatchRef, result);
      return success(request, result);
    }
    if (request.method === "submitDispatch") {
      const payload = request.payload as { dispatchRef: string };
      const prepared = this.dispatches.get(payload.dispatchRef);
      if (prepared === undefined) {
        return failure(request, "DISPATCH_NOT_FOUND");
      }
      return success(request, {
        dispatchRef: prepared.dispatchRef,
        txId: prepared.txId,
        signedDigest: prepared.signedDigest,
        state: "SUBMITTED"
      });
    }
    if (request.method === "getDispatch") {
      const payload = request.payload as { dispatchRef: string };
      const prepared = this.dispatches.get(payload.dispatchRef);
      return prepared === undefined
        ? failure(request, "DISPATCH_NOT_FOUND")
        : success(request, prepared);
    }
    if (request.method === "health") {
      return success(request, {
        healthy: true,
        protocolVersion: 1,
        journalReady: true,
        methods: []
      });
    }
    return failure(request, "METHOD_NOT_SUPPORTED");
  }
}

async function seedWallets(bundle: RepositoryBundle): Promise<void> {
  await bundle.walletRepository.create({
    id: "wallet_eoa",
    ownerNyxUserId,
    walletType: "EOA",
    label: "EOA",
    baseAddress: "EOAROUTINGADDRESS",
    aelfAddress: "ELF_EOAROUTINGADDRESS_AELF",
    tdvvAddress: "ELF_EOAROUTINGADDRESS_tDVV",
    storageRef: "portkey-eoa://wallets/eoa_routing_ref",
    active: true,
    createdAt: now,
    updatedAt: now
  });
  await bundle.walletRepository.create({
    id: "wallet_ca",
    ownerNyxUserId,
    walletType: "CA",
    label: "CA",
    baseAddress: "CAROUTINGADDRESS",
    aelfAddress: "ELF_CAROUTINGADDRESS_AELF",
    tdvvAddress: "ELF_CAROUTINGADDRESS_tDVV",
    caHash: "CAROUTINGHASH",
    caAddress: "ELF_CAROUTINGADDRESS_tDVV",
    storageRef: "portkey-ca://wallets/ca_routing_ref",
    active: false,
    createdAt: now,
    updatedAt: now
  });
}

async function createReadyCaSession(
  bundle: RepositoryBundle,
  intent: NonNullable<Awaited<ReturnType<RepositoryBundle["txIntentRepository"]["getByOwner"]>>>
): Promise<void> {
  await bundle.caAuthSessionRepository.create({
    id: "ca_auth_routing_001",
    ownerNyxUserId,
    purpose: "INTENT_SEND",
    targetId: intent.id,
    walletId: intent.walletId,
    chainId: intent.chainId,
    payloadHash: intent.payloadHash,
    idempotencyKey: "ca-auth-routing-session-001",
    providerSessionRef: "ca_worker_session_001",
    requiredProofs: 1,
    acceptedProofs: 0,
    maskedGuardiansJson: JSON.stringify([
      {
        guardianRef: "guardian_1",
        type: "EMAIL",
        display: "r***@example.invalid",
        verifierOptions: [{ verifierId: "verifier_1", name: "Email verifier" }]
      }
    ]),
    expiresAt: "2030-01-01T00:10:00.000Z",
    createdAt: now,
    updatedAt: now
  });
  await bundle.caAuthSessionRepository.transition(ownerNyxUserId, "ca_auth_routing_001", {
    expectedStatuses: ["CHALLENGE_REQUIRED"],
    status: "PROOF_PENDING",
    updatedAt: now
  });
  await bundle.caAuthSessionRepository.transition(ownerNyxUserId, "ca_auth_routing_001", {
    expectedStatuses: ["PROOF_PENDING"],
    status: "READY",
    requiredProofs: 1,
    acceptedProofs: 1,
    updatedAt: now
  });
}

function eoaProvider(): PortkeyEoaProvider {
  return {
    async createWallet() {
      throw new Error("not used");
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

function signer(label: string): WalletTypeSigner {
  return {
    prepareDispatch: vi.fn(async (request: PrepareDispatchRequest) => ({
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash: request.payloadHash,
      txId: createHash("sha256").update(`${label}:${request.prepareId}`).digest("hex"),
      signedDigest: createHash("sha256").update(`${label}:signed:${request.prepareId}`).digest("hex"),
      state: "SIGNED" as const
    }))
  };
}

function dispatchRequest(walletType: "EOA" | "CA"): PrepareDispatchRequest {
  return {
    dispatchRef: `dispatch_${walletType.toLowerCase()}`,
    prepareId: `prepare_${walletType.toLowerCase()}`,
    payloadHash: createHash("sha256").update(walletType).digest("hex"),
    walletType,
    walletRef: `${walletType.toLowerCase()}_wallet_ref`,
    operation: "TRANSFER",
    chainId: "AELF",
    immutablePayload: {}
  };
}

function success<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  result: unknown
): WorkerResponseFor<M> {
  return { version: 1, requestId: request.requestId, ok: true, result } as WorkerResponseFor<M>;
}

function failure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "DISPATCH_NOT_FOUND" | "METHOD_NOT_SUPPORTED"
): WorkerResponseFor<M> {
  const messages = {
    DISPATCH_NOT_FOUND: "Dispatch was not found",
    METHOD_NOT_SUPPORTED: "Worker method is not supported"
  } as const;
  return {
    version: 1,
    requestId: request.requestId,
    ok: false,
    error: { code, message: messages[code], retriable: false }
  } as WorkerResponseFor<M>;
}
