import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ProviderWorkerRpc,
  WorkerMethod,
  WorkerRequestFor,
  WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import { buildApp } from "../../src/app.js";
import type { EoaRuntimeConfig } from "../../src/config/eoa-runtime.js";
import { loadGatewayPolicyConfig } from "../../src/config/policy.js";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { walletProfiles } from "../../src/db/schema.js";

const gatewayToken = "ca-auth-session-token";
const aliceHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_alice",
  "x-nyxid-agent-id": "agent_ca_auth"
};
const bobHeaders = {
  authorization: `Bearer ${gatewayToken}`,
  "x-nyxid-user-id": "nyx_bob"
};
const verificationCode = "654321";

describe("HTTP integration boundary: curated CA authorization", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let worker: CaFlowWorker;
  let currentTime: Date;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "ca-auth-session-"));
    db = await bootstrapDatabase({
      filename: join(tempDir, "gateway.sqlite"),
      busyTimeoutMs: 2_000
    });
    worker = new CaFlowWorker();
    currentTime = new Date("2030-01-01T00:00:00.000Z");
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
        PORTKEY_CA_GUARDIAN_MUTATION_ENABLED: "true"
      }),
      database: db,
      eoaRuntimeConfig: realEoaRuntimeConfig(tempDir),
      providerWorkerClient: worker,
      caAuthServiceOptions: { now: () => currentTime }
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("moves a CA provision through proof to ACTIVE without exposing the login or proof", async () => {
    const provisionResponse = await createCaProvision();
    const provision = provisionResponse.json();
    expect(provisionResponse.statusCode).toBe(202);
    expect(provision).toMatchObject({
      walletType: "CA",
      status: "AUTH_REQUIRED",
      maskedIdentifier: "a***@example.invalid"
    });
    expect(JSON.stringify(provision)).not.toContain("alice@example.invalid");

    const start = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: provision.provisioningId,
        chainId: "tDVV",
        idempotencyKey: "ca-auth-start-wallet-001"
      }
    });
    const started = start.json();
    expect(start.statusCode).toBe(201);
    expect(started).toMatchObject({
      purpose: "WALLET_CREATE",
      targetId: provision.provisioningId,
      chainId: "tDVV",
      status: "CHALLENGE_REQUIRED",
      ready: false,
      guardians: [
        expect.objectContaining({
          guardianRef: "guardian_email_1",
          display: "a***@example.invalid"
        })
      ]
    });

    const duplicateStart = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: provision.provisioningId,
        chainId: "tDVV",
        idempotencyKey: "ca-auth-start-wallet-001"
      }
    });
    expect(duplicateStart.statusCode).toBe(200);
    expect(duplicateStart.json()).toEqual(started);
    expect(worker.authStarts).toBe(1);

    const competingStart = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: provision.provisioningId,
        chainId: "tDVV",
        idempotencyKey: "ca-auth-start-wallet-002"
      }
    });
    expect(competingStart.statusCode).toBe(409);
    expect(competingStart.json()).toMatchObject({
      error: { code: "CA_AUTH_ALREADY_ACTIVE", retriable: false }
    });
    expect(worker.authStarts).toBe(1);

    const challenge = await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.sessionId}/challenges`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        idempotencyKey: "ca-auth-challenge-001"
      }
    });
    expect(challenge.statusCode).toBe(202);
    expect(challenge.json()).toEqual({
      sessionId: started.sessionId,
      guardianRef: "guardian_email_1",
      status: "CODE_SENT",
      expiresAt: "2030-01-01T00:10:00.000Z"
    });

    const proof = await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.sessionId}/proofs`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        verificationCode,
        idempotencyKey: "ca-auth-proof-001"
      }
    });
    const proofBody = proof.json();
    expect(proof.statusCode).toBe(200);
    expect(proofBody).toMatchObject({
      sessionId: started.sessionId,
      status: "CONSUMED",
      ready: false,
      acceptedProofs: 1,
      requiredProofs: 1
    });
    expect(worker.verificationCodes).toEqual([verificationCode]);
    expect(JSON.stringify(proofBody)).not.toContain(verificationCode);

    const active = await app.inject({
      method: "GET",
      url: `/wallet-provisions/${provision.provisioningId}`,
      headers: aliceHeaders
    });
    expect(active.statusCode).toBe(200);
    expect(active.json()).toMatchObject({
      provisioningId: provision.provisioningId,
      walletType: "CA",
      status: "ACTIVE"
    });
    expect(active.json().walletId).toMatch(/^wlt_/u);

    const bobSession = await app.inject({
      method: "GET",
      url: `/ca/auth/sessions/${started.sessionId}`,
      headers: bobHeaders
    });
    expect(bobSession.statusCode).toBe(404);
    expect(JSON.stringify({ provision, started, proofBody, active: active.json() })).not.toMatch(
      /alice@example\.invalid|654321|verificationDoc|signature|privateKey|mnemonic/iu
    );
  });

  it("fails closed for cross-owner targets and a proof replay under another key", async () => {
    const provision = (await createCaProvision()).json();
    const crossOwner = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: bobHeaders,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: provision.provisioningId,
        chainId: "tDVV",
        idempotencyKey: "ca-auth-cross-owner-001"
      }
    });
    expect(crossOwner.statusCode).toBe(404);
    expect(worker.authStarts).toBe(0);

    const started = (
      await app.inject({
        method: "POST",
        url: "/ca/auth/sessions",
        headers: aliceHeaders,
        payload: {
          purpose: "WALLET_CREATE",
          targetId: provision.provisioningId,
          chainId: "tDVV",
          idempotencyKey: "ca-auth-replay-start-001"
        }
      })
    ).json();
    await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.sessionId}/challenges`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        idempotencyKey: "ca-auth-replay-challenge-001"
      }
    });
    await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.sessionId}/proofs`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        verificationCode,
        idempotencyKey: "ca-auth-replay-proof-001"
      }
    });
    const replay = await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${started.sessionId}/proofs`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        verificationCode,
        idempotencyKey: "ca-auth-replay-proof-002"
      }
    });

    expect(replay.statusCode).toBe(409);
    expect(replay.json()).toMatchObject({
      error: { code: "CA_AUTH_INVALID", retriable: false }
    });
  });

  it("derives guardian authorization action from the persisted immutable intent", async () => {
    const timestamp = "2030-01-01T00:00:00.000Z";
    await db.orm.insert(walletProfiles).values({
      id: "wallet_ca_guardian_auth",
      ownerNyxUserId: "nyx_alice",
      walletType: "CA",
      label: "Guardian auth wallet",
      baseAddress: "CAADDRESSGUARDIANAUTH",
      aelfAddress: "ELF_CAADDRESSGUARDIANAUTH_AELF",
      tdvvAddress: "ELF_CAADDRESSGUARDIANAUTH_tDVV",
      caHash: "CAHASHGUARDIANAUTH",
      caAddress: "ELF_CAADDRESSGUARDIANAUTH_tDVV",
      storageRef: "portkey-ca://wallets/provision_guardian_auth",
      active: true,
      createdAt: timestamp,
      updatedAt: timestamp
    });
    const prepared = await app.inject({
      method: "POST",
      url: "/ca/guardians/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: "wallet_ca_guardian_auth",
        chainId: "tDVV",
        action: "remove",
        guardian: { type: "email", identifier: "guardian-public-id" },
        idempotencyKey: "guardian-auth-prepare-001"
      }
    });
    expect(prepared.statusCode).toBe(200);

    const started = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "INTENT_SEND",
        targetId: prepared.json().prepareId,
        chainId: "tDVV",
        idempotencyKey: "guardian-auth-start-001"
      }
    });

    expect(started.statusCode).toBe(201);
    expect(worker.lastStartPayload).toMatchObject({
      operation: "CA_GUARDIAN_MUTATION",
      guardianAction: "remove"
    });
  });

  it("binds one start key to its original target and purpose before another worker call", async () => {
    const firstProvision = (await createCaProvision()).json();
    const secondProvision = (
      await createCaProvision({
        label: "Alice secondary CA",
        email: "alice.secondary@example.invalid",
        idempotencyKey: "ca-wallet-create-binding-002"
      })
    ).json();
    const startKey = "ca-auth-binding-session-001";
    const started = await startWalletSession(firstProvision.provisioningId, startKey);
    expect(started.statusCode).toBe(201);
    expect(worker.authStarts).toBe(1);

    const chainMismatch = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: secondProvision.provisioningId,
        chainId: "AELF",
        idempotencyKey: "ca-auth-chain-mismatch-001"
      }
    });
    expect(chainMismatch.statusCode).toBe(409);
    expect(chainMismatch.json()).toMatchObject({ error: { code: "CA_AUTH_INVALID" } });
    expect(worker.authStarts).toBe(1);

    const targetMismatch = await startWalletSession(secondProvision.provisioningId, startKey);
    expect(targetMismatch.statusCode).toBe(409);
    expect(targetMismatch.json()).toMatchObject({
      error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH", retriable: false }
    });
    expect(worker.authStarts).toBe(1);

    const session = started.json();
    await sendChallenge(session.sessionId, "ca-auth-binding-challenge-001");
    const proof = await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${session.sessionId}/proofs`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        verificationCode,
        idempotencyKey: "ca-auth-binding-proof-001"
      }
    });
    expect(proof.statusCode).toBe(200);
    const active = await app.inject({
      method: "GET",
      url: `/wallet-provisions/${firstProvision.provisioningId}`,
      headers: aliceHeaders
    });
    const prepared = await app.inject({
      method: "POST",
      url: "/ca/guardians/prepare",
      headers: aliceHeaders,
      payload: {
        fromWalletId: active.json().walletId,
        chainId: "tDVV",
        action: "remove",
        guardian: { type: "EMAIL", identifier: "guardian-public-id" },
        idempotencyKey: "ca-guardian-purpose-binding-001"
      }
    });
    expect(prepared.statusCode).toBe(200);

    const purposeMismatch = await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "INTENT_SEND",
        targetId: prepared.json().prepareId,
        chainId: "tDVV",
        idempotencyKey: startKey
      }
    });
    expect(purposeMismatch.statusCode).toBe(409);
    expect(purposeMismatch.json()).toMatchObject({
      error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH", retriable: false }
    });
    expect(worker.authStarts).toBe(1);
  });

  it("maps challenge idempotency, cooldown, and TTL expiry without extra provider calls", async () => {
    const provision = (await createCaProvision()).json();
    const started = await startWalletSession(
      provision.provisioningId,
      "ca-auth-cooldown-session-001"
    );
    const sessionId = started.json().sessionId as string;
    const first = await sendChallenge(sessionId, "ca-auth-cooldown-challenge-001");
    const duplicate = await sendChallenge(sessionId, "ca-auth-cooldown-challenge-001");
    const cooldown = await sendChallenge(sessionId, "ca-auth-cooldown-challenge-002");

    expect(first.statusCode).toBe(202);
    expect(duplicate.statusCode).toBe(202);
    expect(duplicate.json()).toEqual(first.json());
    expect(cooldown.statusCode).toBe(409);
    expect(cooldown.json()).toMatchObject({ error: { code: "CA_AUTH_INVALID" } });
    expect(worker.challengeProviderCalls).toBe(1);

    const expiringProvision = (
      await createCaProvision({
        label: "Alice expiring CA",
        email: "alice.expiring@example.invalid",
        idempotencyKey: "ca-wallet-create-expiring-002"
      })
    ).json();
    const expiring = await startWalletSession(
      expiringProvision.provisioningId,
      "ca-auth-expiring-session-002"
    );
    currentTime = new Date("2030-01-01T00:10:00.000Z");
    const expired = await sendChallenge(
      expiring.json().sessionId,
      "ca-auth-expiring-challenge-002"
    );

    expect(expired.statusCode).toBe(409);
    expect(expired.json()).toMatchObject({
      error: { code: "CA_AUTH_EXPIRED", retriable: false }
    });
    expect(worker.challengeProviderCalls).toBe(1);
    const status = await app.inject({
      method: "GET",
      url: `/ca/auth/sessions/${expiring.json().sessionId}`,
      headers: aliceHeaders
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ status: "EXPIRED", ready: false });
  });

  async function createCaProvision(
    input: {
      label?: string;
      email?: string;
      idempotencyKey?: string;
    } = {}
  ) {
    return await app.inject({
      method: "POST",
      url: "/wallets",
      headers: aliceHeaders,
      payload: {
        walletType: "CA",
        label: input.label ?? "Alice CA",
        chainId: "tDVV",
        loginIdentifier: {
          type: "EMAIL",
          value: input.email ?? "alice@example.invalid"
        },
        idempotencyKey: input.idempotencyKey ?? "ca-wallet-create-001"
      }
    });
  }

  async function startWalletSession(provisioningId: string, idempotencyKey: string) {
    return await app.inject({
      method: "POST",
      url: "/ca/auth/sessions",
      headers: aliceHeaders,
      payload: {
        purpose: "WALLET_CREATE",
        targetId: provisioningId,
        chainId: "tDVV",
        idempotencyKey
      }
    });
  }

  async function sendChallenge(sessionId: string, idempotencyKey: string) {
    return await app.inject({
      method: "POST",
      url: `/ca/auth/sessions/${sessionId}/challenges`,
      headers: aliceHeaders,
      payload: {
        guardianRef: "guardian_email_1",
        verifierId: "verifier_1",
        idempotencyKey
      }
    });
  }
});

class CaFlowWorker implements ProviderWorkerRpc {
  authStarts = 0;
  verificationCodes: string[] = [];
  lastStartPayload: Record<string, unknown> | undefined;
  challengeProviderCalls = 0;
  private readonly provisions = new Map<string, Record<string, unknown>>();
  private readonly sessions = new Map<
    string,
    {
      targetId: string;
      challenged: boolean;
      challengeKey?: string;
      challengeGuardianRef?: string;
      challengeVerifierId?: string;
      usedProofKey?: string;
      public: Record<string, unknown>;
    }
  >();

  async request<M extends WorkerMethod>(
    request: WorkerRequestFor<M>
  ): Promise<WorkerResponseFor<M>> {
    if (request.method === "provisionWallet") {
      const payload = request.payload as {
        provisioningId: string;
        walletType: "CA";
      };
      let result = this.provisions.get(payload.provisioningId);
      if (result === undefined) {
        result = {
          provisioningId: payload.provisioningId,
          walletType: "CA",
          status: "AUTH_REQUIRED",
          providerRef: payload.provisioningId,
          maskedIdentifier: "a***@example.invalid",
          expiresAt: "2030-01-01T00:15:00.000Z"
        };
        this.provisions.set(payload.provisioningId, result);
      }
      return success(request, result);
    }
    if (request.method === "getProvision") {
      const id = (request.payload as { provisioningId: string }).provisioningId;
      const result = this.provisions.get(id);
      return result === undefined
        ? failure(request, "RESOURCE_NOT_FOUND", false)
        : success(request, result);
    }
    if (request.method === "startCaAuthorization") {
      const payload = request.payload as {
        sessionId: string;
        purpose: "WALLET_CREATE" | "INTENT_SEND";
        targetId: string;
        chainId: "AELF" | "tDVV";
      };
      this.lastStartPayload = request.payload as Record<string, unknown>;
      let session = this.sessions.get(payload.sessionId);
      if (session === undefined) {
        this.authStarts += 1;
        session = {
          targetId: payload.targetId,
          challenged: false,
          public: publicSession(payload, "CHALLENGE_REQUIRED", 0)
        };
        this.sessions.set(payload.sessionId, session);
      }
      return success(request, session.public);
    }
    if (request.method === "sendCaChallenge") {
      const payload = request.payload as {
        sessionId: string;
        guardianRef: string;
        verifierId: string;
        idempotencyKey: string;
      };
      const session = this.sessions.get(payload.sessionId);
      if (session === undefined) {
        return failure(request, "RESOURCE_NOT_FOUND", false);
      }
      if (session.challengeKey !== undefined) {
        if (
          session.challengeKey !== payload.idempotencyKey ||
          session.challengeGuardianRef !== payload.guardianRef ||
          session.challengeVerifierId !== payload.verifierId
        ) {
          return failure(request, "CA_AUTH_INVALID", false);
        }
        return success(request, {
          sessionId: payload.sessionId,
          guardianRef: payload.guardianRef,
          status: "CODE_SENT",
          expiresAt: "2030-01-01T00:10:00.000Z"
        });
      }
      this.challengeProviderCalls += 1;
      session.challengeKey = payload.idempotencyKey;
      session.challengeGuardianRef = payload.guardianRef;
      session.challengeVerifierId = payload.verifierId;
      session.challenged = true;
      session.public = { ...session.public, status: "PROOF_PENDING" };
      return success(request, {
        sessionId: payload.sessionId,
        guardianRef: payload.guardianRef,
        status: "CODE_SENT",
        expiresAt: "2030-01-01T00:10:00.000Z"
      });
    }
    if (request.method === "submitCaProof") {
      const payload = request.payload as {
        sessionId: string;
        verificationCode: string;
        idempotencyKey: string;
      };
      const session = this.sessions.get(payload.sessionId);
      if (session === undefined) {
        return failure(request, "RESOURCE_NOT_FOUND", false);
      }
      if (!session.challenged || (session.usedProofKey !== undefined && session.usedProofKey !== payload.idempotencyKey)) {
        return failure(request, "CA_AUTH_INVALID", false);
      }
      if (session.usedProofKey === undefined) {
        this.verificationCodes.push(payload.verificationCode);
        session.usedProofKey = payload.idempotencyKey;
        session.public = { ...session.public, status: "READY", acceptedProofs: 1, ready: true };
        this.provisions.set(session.targetId, {
          provisioningId: session.targetId,
          walletType: "CA",
          status: "ACTIVE",
          providerRef: session.targetId,
          baseAddress: "CAADDRESSPROVISIONING",
          aelfAddress: "ELF_CAADDRESSPROVISIONING_AELF",
          tdvvAddress: "ELF_CAADDRESSPROVISIONING_tDVV",
          caHash: "CAHASHPROVISIONING",
          caAddress: "ELF_CAADDRESSPROVISIONING_tDVV",
          maskedIdentifier: "a***@example.invalid",
          expiresAt: "2030-01-01T00:15:00.000Z"
        });
      }
      return success(request, session.public);
    }
    if (request.method === "getCaAuthorization") {
      const id = (request.payload as { sessionId: string }).sessionId;
      const session = this.sessions.get(id);
      return session === undefined
        ? failure(request, "RESOURCE_NOT_FOUND", false)
        : success(request, session.public);
    }
    if (request.method === "health") {
      return success(request, {
        healthy: true,
        protocolVersion: 1,
        journalReady: true,
        methods: workerMethods
      });
    }
    return failure(request, "METHOD_NOT_SUPPORTED", false);
  }
}

function publicSession(
  payload: {
    sessionId: string;
    purpose: "WALLET_CREATE" | "INTENT_SEND";
    targetId: string;
    chainId: "AELF" | "tDVV";
  },
  status: "CHALLENGE_REQUIRED" | "PROOF_PENDING" | "READY",
  acceptedProofs: number
) {
  return {
    sessionId: payload.sessionId,
    purpose: payload.purpose,
    targetId: payload.targetId,
    chainId: payload.chainId,
    status,
    requiredProofs: 1,
    acceptedProofs,
    ready: status === "READY",
    guardians: [
      {
        guardianRef: "guardian_email_1",
        type: "EMAIL",
        display: "a***@example.invalid",
        verifierOptions: [{ verifierId: "verifier_1", name: "Email verifier" }]
      }
    ],
    expiresAt: "2030-01-01T00:10:00.000Z"
  };
}

const workerMethods = [
  "health",
  "provisionWallet",
  "getProvision",
  "getBalance",
  "getPortfolio",
  "getTokenList",
  "estimateTransferFee",
  "viewContract",
  "startCaAuthorization",
  "sendCaChallenge",
  "submitCaProof",
  "getCaAuthorization",
  "prepareDispatch",
  "submitDispatch",
  "getDispatch"
] as const;

function success<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  result: unknown
): WorkerResponseFor<M> {
  return {
    version: 1,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function failure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code:
    | "RESOURCE_NOT_FOUND"
    | "METHOD_NOT_SUPPORTED"
    | "CA_AUTH_INVALID",
  retriable: boolean
): WorkerResponseFor<M> {
  const messages = {
    RESOURCE_NOT_FOUND: "Worker resource was not found",
    METHOD_NOT_SUPPORTED: "Worker method is not supported",
    CA_AUTH_INVALID: "CA authorization is invalid"
  } as const;
  return {
    version: 1,
    requestId: request.requestId,
    ok: false,
    error: { code, message: messages[code], retriable }
  } as WorkerResponseFor<M>;
}

function realEoaRuntimeConfig(tempDir: string): EoaRuntimeConfig {
  return {
    providerMode: "real",
    network: "mainnet",
    realModeConfigured: true,
    keystore: {
      network: "mainnet",
      walletDir: join(tempDir, "eoa-wallets"),
      walletContextPath: join(tempDir, "eoa-wallet-context.json"),
      passwordSource: "env:UNUSED_TEST_PASSWORD"
    }
  };
}
