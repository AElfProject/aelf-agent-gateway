import { createHash, randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PrepareDispatchRequest } from "../../src/adapters/provider-worker-contract.js";
import { EncryptedDispatchJournal } from "../../provider-worker/journal.js";
import {
  CaWorkerProvider,
  CaWorkerStateStore,
  createPortkeyCaSdk,
  type CaWorkerSdk
} from "../../provider-worker/providers/ca.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const code = "654321";

describe("provider contract: isolated CA worker", () => {
  let tempDir: string;
  let stateKey: Buffer;
  let journalKey: Buffer;
  let state: CaWorkerStateStore;
  let journal: EncryptedDispatchJournal;
  let sdk: FakeCaSdk;
  let provider: CaWorkerProvider;
  let currentTime: Date;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "ca-worker-contract-"));
    stateKey = randomBytes(32);
    journalKey = randomBytes(32);
    state = await CaWorkerStateStore.open({
      dataDir: join(tempDir, "state"),
      key: stateKey,
      production: false
    });
    journal = await EncryptedDispatchJournal.open({
      dataDir: join(tempDir, "dispatch"),
      key: journalKey,
      production: false
    });
    sdk = new FakeCaSdk();
    currentTime = new Date(now);
    provider = new CaWorkerProvider({
      state,
      journal,
      sdk,
      now: () => currentTime,
      cleanupGraceMs: 0,
      cleanupIntervalMs: 60_000
    });
    await provider.start();
  });

  afterEach(async () => {
    await provider.close();
    await state.close();
    await journal.close();
    stateKey.fill(0);
    journalKey.fill(0);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("keeps provider lifecycle idempotent and validates cleanup timing", async () => {
    const lifecycle = new CaWorkerProvider({ state, journal, sdk });
    expect(lifecycle.isHealthy()).toBe(false);
    await lifecycle.start();
    expect(lifecycle.isHealthy()).toBe(true);
    await lifecycle.start();
    await lifecycle.close();
    expect(lifecycle.isHealthy()).toBe(false);
    await lifecycle.close();
    await expect(lifecycle.start()).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });

    for (const options of [
      { cleanupIntervalMs: 999 },
      { cleanupIntervalMs: 86_400_001 },
      { cleanupGraceMs: -1 },
      { cleanupGraceMs: 86_400_001 }
    ]) {
      expect(() => new CaWorkerProvider({ state, journal, sdk, ...options })).toThrow(
        "CA worker cleanup timing is invalid"
      );
    }
  });

  it("rejects malformed CA provisioning requests before provider access", async () => {
    for (const payload of [
      { provisioningId: "invalid_eoa", walletType: "EOA" },
      { provisioningId: "invalid_chain", walletType: "CA", loginIdentifier: { type: "EMAIL", value: "a@b.co" } },
      { provisioningId: "invalid_login", walletType: "CA", chainId: "AELF" },
      {
        provisioningId: "invalid_login_type",
        walletType: "CA",
        chainId: "AELF",
        loginIdentifier: { type: "PHONE", value: "12345678" }
      }
    ]) {
      await expect(provider.provisionWallet(payload as never)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    }
  });

  it("coalesces one in-flight CA provision and rejects a conflicting identity", async () => {
    const request = {
      provisioningId: "provision_ca_inflight",
      walletType: "CA" as const,
      chainId: "tDVV" as const,
      label: "Primary",
      loginIdentifier: { type: "EMAIL" as const, value: "alice@example.invalid" }
    };
    sdk.pauseAuthFlow();

    const first = provider.provisionWallet(request);
    await sdk.waitForAuthFlow();
    const duplicate = provider.provisionWallet(request);
    await expect(
      provider.provisionWallet({ ...request, label: "Different" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    sdk.resumeAuthFlow();
    const [firstResult, duplicateResult] = await Promise.all([first, duplicate]);
    expect(duplicateResult).toEqual(firstResult);
  });

  it("projects durable CA provision states through public metadata only", async () => {
    await state.write("provision_auth_required", provisionRecord("provision_auth_required", "AUTH_REQUIRED") as never);
    await state.write("provision_provisioning", provisionRecord("provision_provisioning", "PROVISIONING") as never);
    await state.write("provision_failed", provisionRecord("provision_failed", "FAILED") as never);
    await state.write(
      "provision_active",
      {
        ...provisionRecord("provision_active", "ACTIVE"),
        caHash: "CAHASHPUBLIC001",
        caAddress: "ELF_CAADDRESSPUBLIC001_AELF"
      } as never
    );

    await expect(provider.getProvision("provision_auth_required")).resolves.toMatchObject({
      status: "AUTH_REQUIRED",
      providerRef: "provision_auth_required"
    });
    await expect(provider.getProvision("provision_provisioning")).resolves.toEqual({
      provisioningId: "provision_provisioning",
      walletType: "CA",
      status: "PROVISIONING",
      maskedIdentifier: "a***@example.invalid",
      expiresAt: "2030-01-01T00:10:00.000Z"
    });
    await expect(provider.getProvision("provision_failed")).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    await expect(provider.getProvision("provision_active")).resolves.toMatchObject({
      status: "ACTIVE",
      baseAddress: "CAADDRESSPUBLIC001",
      aelfAddress: "ELF_CAADDRESSPUBLIC001_AELF",
      tdvvAddress: "ELF_CAADDRESSPUBLIC001_tDVV",
      caHash: "CAHASHPUBLIC001"
    });
  });

  it("projects terminal and expired authorization records and validates proof counters", async () => {
    await state.write("auth_failed", authRecord("auth_failed", "FAILED") as never);
    await state.write("auth_consumed", {
      ...authRecord("auth_consumed", "CONSUMED"),
      acceptedProofs: undefined,
      proofReceipts: undefined,
      proofs: [approvedProof("proof-consumed")]
    } as never);
    await state.write("auth_expired", {
      ...authRecord("auth_expired", "PROOF_PENDING"),
      expiresAt: "2029-01-01T00:00:00.000Z",
      challenges: [challengeRecord("challenge-expired")],
      proofs: [approvedProof("proof-expired")]
    } as never);
    await state.write("auth_invalid_count", {
      ...authRecord("auth_invalid_count", "CONSUMED"),
      requiredProofs: 1,
      acceptedProofs: 2
    } as never);

    await expect(provider.getCaAuthorization("auth_failed")).resolves.toMatchObject({
      status: "FAILED",
      ready: false
    });
    await expect(provider.getCaAuthorization("auth_consumed")).resolves.toMatchObject({
      status: "CONSUMED",
      acceptedProofs: 1,
      ready: false
    });
    await expect(provider.getCaAuthorization("auth_expired")).resolves.toMatchObject({
      status: "EXPIRED",
      acceptedProofs: 0,
      ready: false
    });
    await expect(state.read("auth_expired")).resolves.toMatchObject({ challenges: [], proofs: [] });
    await expect(provider.getCaAuthorization("auth_invalid_count")).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
  });

  it("binds reused challenge and proof keys to the exact verifier", async () => {
    await state.write("auth_key_binding", {
      ...authRecord("auth_key_binding", "PROOF_PENDING"),
      guardians: [privateGuardian()],
      challenges: [challengeRecord("shared-key")],
      proofReceipts: [
        { guardianRef: "guardian_one", verifierId: "verifier_1", idempotencyKey: "proof-shared-key" }
      ]
    } as never);

    await expect(
      provider.sendCaChallenge({
        sessionId: "auth_key_binding",
        guardianRef: "guardian_one",
        verifierId: "verifier_2",
        idempotencyKey: "shared-key"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    await expect(
      provider.submitCaProof({
        sessionId: "auth_key_binding",
        guardianRef: "guardian_one",
        verifierId: "verifier_2",
        verificationCode: code,
        idempotencyKey: "proof-shared-key"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
  });

  it("provisions through guardian proof and persists only encrypted secret-bearing state", async () => {
    const provision = await provider.provisionWallet({
      provisioningId: "provision_ca_001",
      walletType: "CA",
      chainId: "tDVV",
      loginIdentifier: { type: "EMAIL", value: "alice@example.invalid" }
    });
    expect(provision).toMatchObject({
      provisioningId: "provision_ca_001",
      walletType: "CA",
      status: "AUTH_REQUIRED",
      maskedIdentifier: "a***@example.invalid"
    });

    const session = await provider.startCaAuthorization({
      sessionId: "ca_session_001",
      purpose: "WALLET_CREATE",
      targetId: "provision_ca_001",
      chainId: "tDVV",
      payloadHash: createHash("sha256").update("wallet-create").digest("hex")
    });
    expect(session).toMatchObject({
      status: "CHALLENGE_REQUIRED",
      requiredProofs: 1,
      acceptedProofs: 0,
      ready: false
    });

    const challenge = await provider.sendCaChallenge({
      sessionId: "ca_session_001",
      guardianRef: session.guardians[0]!.guardianRef,
      verifierId: session.guardians[0]!.verifierOptions[0]!.verifierId,
      idempotencyKey: "challenge-key-001"
    });
    expect(challenge.status).toBe("CODE_SENT");
    await expect(
      provider.sendCaChallenge({
        sessionId: "ca_session_001",
        guardianRef: session.guardians[0]!.guardianRef,
        verifierId: session.guardians[0]!.verifierOptions[0]!.verifierId,
        idempotencyKey: "challenge-key-too-soon"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    expect(sdk.challengeCount).toBe(1);

    const ready = await provider.submitCaProof({
      sessionId: "ca_session_001",
      guardianRef: session.guardians[0]!.guardianRef,
      verifierId: session.guardians[0]!.verifierOptions[0]!.verifierId,
      verificationCode: code,
      idempotencyKey: "proof-key-001"
    });
    expect(ready).toMatchObject({ status: "READY", acceptedProofs: 1, ready: true });
    expect(sdk.verificationCodes).toEqual([code]);

    const active = await provider.getProvision("provision_ca_001");
    expect(active).toMatchObject({
      status: "ACTIVE",
      caHash: "CAHASHCONTRACT001",
      caAddress: "ELF_CAADDRESSCONTRACT001_tDVV"
    });

    const persisted = await readFile(join(tempDir, "state", state.fileNameForTest("ca_session_001")), "utf8");
    expect(persisted).not.toContain(code);
    expect(persisted).not.toContain("alice@example.invalid");
    expect(persisted).not.toContain("verification-document");
    expect(persisted).not.toContain("manager-private-key");
  });

  it("rejects a proof replay and reuses one journaled CA signed transaction", async () => {
    const { sessionId, guardianRef, verifierId } = await readyIntentSession();
    await expect(
      provider.submitCaProof({
        sessionId,
        guardianRef,
        verifierId,
        verificationCode: code,
        idempotencyKey: "different-proof-key"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });

    const request = dispatchRequest(sessionId);
    const first = await provider.prepareDispatch(request);
    await expect(state.read(sessionId)).resolves.toMatchObject({
      status: "CONSUMED",
      acceptedProofs: 1,
      challenges: [],
      proofs: []
    });
    const duplicate = await provider.prepareDispatch(request);
    const submitted = await provider.submitDispatch({
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash: request.payloadHash,
      txId: first.txId,
      signedDigest: first.signedDigest
    });
    const secondSubmit = await provider.submitDispatch({
      dispatchRef: request.dispatchRef,
      prepareId: request.prepareId,
      payloadHash: request.payloadHash,
      txId: first.txId,
      signedDigest: first.signedDigest
    });

    expect(duplicate).toEqual(first);
    expect(secondSubmit).toEqual(submitted);
    expect(sdk.signCount).toBe(1);
    expect(sdk.submitCount).toBe(1);
  });

  it("rejects a dispatch operation that differs from the authorized intent", async () => {
    const { sessionId } = await readyIntentSession();
    const request = dispatchRequest(sessionId);

    await expect(
      provider.prepareDispatch({
        ...request,
        dispatchRef: "dispatch_ca_operation_mismatch",
        operation: "CONTRACT_WRITE"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    expect(sdk.signCount).toBe(0);
  });

  it("binds an encrypted authorization record to purpose, target, and payload hash", async () => {
    await readyIntentSession();
    const request = {
      sessionId: "ca_session_immutable_binding",
      purpose: "INTENT_SEND" as const,
      targetId: "prepare_immutable_binding",
      chainId: "AELF" as const,
      payloadHash: createHash("sha256").update("immutable-binding").digest("hex"),
      walletRef: "provision_ca_intent",
      operation: "TRANSFER" as const
    };
    await provider.startCaAuthorization(request);

    await expect(
      provider.startCaAuthorization({ ...request, purpose: "WALLET_CREATE" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    await expect(
      provider.startCaAuthorization({ ...request, targetId: "prepare_other_target" })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    await expect(
      provider.startCaAuthorization({
        ...request,
        payloadHash: createHash("sha256").update("other-payload").digest("hex")
      })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
  });

  it("binds every persisted authorization identity field", async () => {
    const sessionId = "ca_session_identity_matrix";
    const base = {
      sessionId,
      purpose: "INTENT_SEND" as const,
      targetId: "prepare_target",
      chainId: "AELF" as const,
      payloadHash: "b".repeat(64),
      walletRef: "wallet_ref",
      operation: "TRANSFER" as const
    };
    await state.write(sessionId, authRecord(sessionId, "CHALLENGE_REQUIRED") as never);
    await expect(provider.startCaAuthorization(base)).resolves.toMatchObject({ sessionId });

    for (const mismatch of [
      { chainId: "tDVV" as const },
      { walletRef: "different_wallet" },
      { operation: "CONTRACT_WRITE" as const },
      { guardianAction: "add" as const },
      {
        guardianTarget: {
          type: "EMAIL",
          identifier: "different@example.invalid",
          verifierId: "verifier_2"
        }
      }
    ]) {
      await expect(provider.startCaAuthorization({ ...base, ...mismatch })).rejects.toMatchObject({
        code: "DISPATCH_INTEGRITY_ERROR"
      });
    }
  });

  it("rejects active authorization when Portkey account metadata drifts", async () => {
    await readyIntentSession();
    sdk.flowCaHash = "DIFFERENTCAHASH001";

    await expect(
      provider.startCaAuthorization({
        sessionId: "ca_session_account_drift",
        purpose: "INTENT_SEND",
        targetId: "prepare_account_drift",
        chainId: "AELF",
        payloadHash: createHash("sha256").update("account-drift").digest("hex"),
        walletRef: "provision_ca_intent",
        operation: "TRANSFER"
      })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
  });

  it("rejects a CA dispatch whose source address differs from the local provision", async () => {
    const { sessionId } = await readyIntentSession();
    const request = dispatchRequest(sessionId);

    await expect(
      provider.prepareDispatch({
        ...request,
        immutablePayload: {
          ...request.immutablePayload,
          fromAddress: "ELF_DIFFERENTCAADDRESS_AELF"
        }
      })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    expect(sdk.signCount).toBe(0);
  });

  it("assigns distinct guardian references to verifier-specific login guardians", async () => {
    await readyIntentSession();
    sdk.guardians = [
      {
        identifier: "alice@example.invalid",
        type: "EMAIL",
        verifierId: "verifier_1",
        isLoginGuardian: true
      },
      {
        identifier: "alice@example.invalid",
        type: "EMAIL",
        verifierId: "verifier_2",
        isLoginGuardian: true
      }
    ];

    const session = await provider.startCaAuthorization({
      sessionId: "ca_session_verifier_specific_guardians",
      purpose: "INTENT_SEND",
      targetId: "prepare_verifier_specific_guardians",
      chainId: "AELF",
      payloadHash: createHash("sha256").update("verifier-specific").digest("hex"),
      walletRef: "provision_ca_intent",
      operation: "TRANSFER"
    });

    expect(new Set(session.guardians.map((guardian) => guardian.guardianRef)).size).toBe(2);
  });

  it.each([
    ["add", 3],
    ["remove", 4],
    ["update", 5]
  ] as const)("binds guardian %s authorization to Portkey operation type %i", async (action, operationType) => {
    await readyIntentSession({
      sessionId: `ca_session_guardian_${action}`,
      targetId: `prepare_guardian_${action}`,
      payloadSeed: `ca-guardian-${action}`,
      operation: "CA_GUARDIAN_MUTATION",
      guardianAction: action
    });

    expect(sdk.challengeOperationTypes.at(-1)).toBe(operationType);
    expect(sdk.proofOperationTypes.at(-1)).toBe(operationType);
  });

  it("separates an added guardian proof from existing guardian approvals", async () => {
    const target = {
      type: "EMAIL",
      identifier: "new@example.invalid",
      verifierId: "verifier_2"
    };
    const { sessionId, targetId, payloadHash } = await readyIntentSession({
      sessionId: "ca_session_guardian_add_dispatch",
      targetId: "prepare_guardian_add_dispatch",
      payloadSeed: "ca-guardian-add-dispatch",
      operation: "CA_GUARDIAN_MUTATION",
      guardianAction: "add",
      guardianTarget: target,
      proveAll: true
    });
    const request: PrepareDispatchRequest = {
      dispatchRef: "dispatch_guardian_add",
      prepareId: targetId,
      payloadHash,
      walletType: "CA",
      walletRef: "provision_ca_intent",
      operation: "CA_GUARDIAN_MUTATION",
      chainId: "AELF",
      immutablePayload: {
        ownerNyxUserId: "nyx_alice",
        walletId: "wallet_ca_intent",
        operation: "CA_GUARDIAN_MUTATION",
        chainId: "AELF",
        fromAddress: "ELF_CAADDRESSCONTRACT001_AELF",
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        action: "add",
        guardian: target
      },
      caSessionRef: sessionId
    };

    await provider.prepareDispatch(request);

    expect(sdk.lastSignedInput?.guardiansApproved.map((proof) => proof.identifier)).toEqual([
      "alice@example.invalid",
      "bob@example.invalid"
    ]);
    expect(sdk.lastSignedInput?.guardianMutationTarget).toMatchObject({
      action: "add",
      identifier: "new@example.invalid",
      newVerifierId: "verifier_2",
      proof: { identifier: "new@example.invalid", verifierId: "verifier_2" }
    });
  });

  it("rejects a guardian dispatch whose immutable target differs from its authorization", async () => {
    const { sessionId, targetId, payloadHash } = await readyIntentSession({
      sessionId: "ca_session_guardian_remove_dispatch",
      targetId: "prepare_guardian_remove_dispatch",
      payloadSeed: "ca-guardian-remove-dispatch",
      operation: "CA_GUARDIAN_MUTATION",
      guardianAction: "remove",
      guardianTarget: { type: "EMAIL", identifier: "bob@example.invalid" },
      proveAll: true
    });

    await expect(
      provider.prepareDispatch({
        dispatchRef: "dispatch_guardian_remove_mismatch",
        prepareId: targetId,
        payloadHash,
        walletType: "CA",
        walletRef: "provision_ca_intent",
        operation: "CA_GUARDIAN_MUTATION",
        chainId: "AELF",
        immutablePayload: {
          ownerNyxUserId: "nyx_alice",
          walletId: "wallet_ca_intent",
          operation: "CA_GUARDIAN_MUTATION",
          chainId: "AELF",
          fromAddress: "ELF_CAADDRESSCONTRACT001_AELF",
          caHash: "CAHASHCONTRACT001",
          caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
          action: "remove",
          guardian: { type: "EMAIL", identifier: "alice@example.invalid" }
        },
        caSessionRef: sessionId
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    expect(sdk.signCount).toBe(0);
  });

  it("serializes concurrent proof keys so the verifier code is consumed once", async () => {
    await provider.provisionWallet({
      provisioningId: "provision_ca_concurrent",
      walletType: "CA",
      chainId: "tDVV",
      loginIdentifier: { type: "EMAIL", value: "alice@example.invalid" }
    });
    const session = await provider.startCaAuthorization({
      sessionId: "ca_session_concurrent",
      purpose: "WALLET_CREATE",
      targetId: "provision_ca_concurrent",
      chainId: "tDVV",
      payloadHash: createHash("sha256").update("concurrent-proof").digest("hex")
    });
    const guardianRef = session.guardians[0]!.guardianRef;
    const verifierId = session.guardians[0]!.verifierOptions[0]!.verifierId;
    await provider.sendCaChallenge({
      sessionId: session.sessionId,
      guardianRef,
      verifierId,
      idempotencyKey: "challenge-concurrent-001"
    });

    const results = await Promise.allSettled([
      provider.submitCaProof({
        sessionId: session.sessionId,
        guardianRef,
        verifierId,
        verificationCode: code,
        idempotencyKey: "proof-concurrent-a"
      }),
      provider.submitCaProof({
        sessionId: session.sessionId,
        guardianRef,
        verifierId,
        verificationCode: code,
        idempotencyKey: "proof-concurrent-b"
      })
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(sdk.verificationCodes).toEqual([code]);
  });

  it("binds challenge and proof idempotency keys to one guardian across a session", async () => {
    await readyIntentSession();
    sdk.guardians = [
      { identifier: "alice@example.invalid", type: "EMAIL", verifierId: "verifier_1" },
      { identifier: "bob@example.invalid", type: "EMAIL", verifierId: "verifier_1" }
    ];
    const session = await provider.startCaAuthorization({
      sessionId: "ca_session_multi_guardian",
      purpose: "INTENT_SEND",
      targetId: "prepare_multi_guardian",
      chainId: "AELF",
      payloadHash: createHash("sha256").update("multi-guardian").digest("hex"),
      walletRef: "provision_ca_intent",
      operation: "TRANSFER"
    });
    const [first, second] = session.guardians;
    if (first === undefined || second === undefined) {
      throw new Error("Expected two guardians");
    }
    const verifierId = first.verifierOptions[0]!.verifierId;
    const challengeCount = sdk.challengeCount;
    await provider.sendCaChallenge({
      sessionId: session.sessionId,
      guardianRef: first.guardianRef,
      verifierId,
      idempotencyKey: "challenge-session-global-key"
    });
    await expect(
      provider.sendCaChallenge({
        sessionId: session.sessionId,
        guardianRef: second.guardianRef,
        verifierId,
        idempotencyKey: "challenge-session-global-key"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    expect(sdk.challengeCount).toBe(challengeCount + 1);

    await provider.sendCaChallenge({
      sessionId: session.sessionId,
      guardianRef: second.guardianRef,
      verifierId,
      idempotencyKey: "challenge-second-guardian-key"
    });
    const verifiedCount = sdk.verificationCodes.length;
    await provider.submitCaProof({
      sessionId: session.sessionId,
      guardianRef: first.guardianRef,
      verifierId,
      verificationCode: code,
      idempotencyKey: "proof-session-global-key"
    });
    await expect(
      provider.submitCaProof({
        sessionId: session.sessionId,
        guardianRef: second.guardianRef,
        verifierId,
        verificationCode: code,
        idempotencyKey: "proof-session-global-key"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    expect(sdk.verificationCodes).toHaveLength(verifiedCount + 1);
  });

  it("expires a session before another provider call", async () => {
    await provider.provisionWallet({
      provisioningId: "provision_ca_expiry",
      walletType: "CA",
      chainId: "tDVV",
      loginIdentifier: { type: "EMAIL", value: "alice@example.invalid" }
    });
    const session = await provider.startCaAuthorization({
      sessionId: "ca_session_expiry",
      purpose: "WALLET_CREATE",
      targetId: "provision_ca_expiry",
      chainId: "tDVV",
      payloadHash: createHash("sha256").update("expiry-proof").digest("hex")
    });
    currentTime = new Date(now.getTime() + 11 * 60_000);

    await expect(
      provider.sendCaChallenge({
        sessionId: session.sessionId,
        guardianRef: session.guardians[0]!.guardianRef,
        verifierId: session.guardians[0]!.verifierOptions[0]!.verifierId,
        idempotencyKey: "challenge-expired-001"
      })
    ).rejects.toMatchObject({ code: "CA_AUTH_INVALID" });
    expect(sdk.challengeCount).toBe(0);
  });

  it("removes encrypted challenge and proof material when a ready session expires", async () => {
    const { sessionId } = await readyIntentSession();
    currentTime = new Date(now.getTime() + 11 * 60_000);

    await expect(provider.getCaAuthorization(sessionId)).resolves.toMatchObject({
      status: "EXPIRED",
      acceptedProofs: 1,
      ready: false
    });
    await expect(state.read(sessionId)).resolves.toMatchObject({
      status: "EXPIRED",
      acceptedProofs: 1,
      challenges: [],
      proofs: []
    });
  });

  it("scrubs an expired proof session during worker restart cleanup", async () => {
    const { sessionId } = await readyIntentSession();
    currentTime = new Date(now.getTime() + 11 * 60_000);
    await provider.close();

    provider = new CaWorkerProvider({
      state,
      journal,
      sdk,
      now: () => currentTime,
      cleanupGraceMs: 0,
      cleanupIntervalMs: 60_000
    });
    await provider.start();

    expect(provider.isHealthy()).toBe(true);
    await expect(state.read(sessionId)).resolves.toMatchObject({
      status: "EXPIRED",
      acceptedProofs: 1,
      challenges: [],
      proofs: []
    });
  });

  it("rejects a conflicting in-flight dispatch identity before reusing its signer promise", async () => {
    const { sessionId } = await readyIntentSession();
    const request = dispatchRequest(sessionId);
    sdk.pauseSigning();
    const first = provider.prepareDispatch(request);
    await sdk.waitForSigning();
    const duplicate = provider.prepareDispatch(request);

    await expect(
      provider.prepareDispatch({
        ...request,
        payloadHash: createHash("sha256").update("different-intent").digest("hex")
      })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    sdk.resumeSigning();
    const [prepared, duplicatePrepared] = await Promise.all([first, duplicate]);
    expect(duplicatePrepared).toEqual(prepared);
    expect(sdk.signCount).toBe(1);
  });

  it("coalesces one in-flight submit and rejects a conflicting submission identity", async () => {
    const { sessionId } = await readyIntentSession();
    const prepared = await provider.prepareDispatch(dispatchRequest(sessionId));
    const request = {
      dispatchRef: prepared.dispatchRef,
      prepareId: prepared.prepareId,
      payloadHash: prepared.payloadHash,
      txId: prepared.txId,
      signedDigest: prepared.signedDigest
    };
    sdk.pauseSubmit();

    const first = provider.submitDispatch(request);
    await sdk.waitForSubmit();
    const duplicate = provider.submitDispatch(request);
    await expect(
      provider.submitDispatch({ ...request, txId: "f".repeat(64) })
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    sdk.resumeSubmit();
    const [submitted, duplicateSubmitted] = await Promise.all([first, duplicate]);
    expect(duplicateSubmitted).toEqual(submitted);
    expect(sdk.submitCount).toBe(1);
  });

  it("fails closed across encrypted CA state lifecycle and tamper boundaries", async () => {
    await expect(
      CaWorkerStateStore.open({ dataDir: join(tempDir, "bad-key"), key: randomBytes(31) })
    ).rejects.toMatchObject({ code: "JOURNAL_UNAVAILABLE" });

    const symlinkTarget = join(tempDir, "state-target");
    const symlinkPath = join(tempDir, "state-link");
    await mkdir(symlinkTarget);
    await symlink(symlinkTarget, symlinkPath);
    await expect(
      CaWorkerStateStore.open({ dataDir: symlinkPath, key: randomBytes(32) })
    ).rejects.toMatchObject({ code: "JOURNAL_UNAVAILABLE" });

    await expect(state.read("missing_state_record")).resolves.toBeUndefined();
    await expect(
      state.write("wrong_record_id", provisionRecord("actual_record_id", "AUTH_REQUIRED") as never)
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    const sourceId = "state_source_record";
    const targetId = "state_target_record";
    await state.write(sourceId, provisionRecord(sourceId, "AUTH_REQUIRED") as never);
    await copyFile(
      join(tempDir, "state", state.fileNameForTest(sourceId)),
      join(tempDir, "state", state.fileNameForTest(targetId))
    );
    await expect(state.read(targetId)).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    const malformedId = "state_malformed_record";
    await writeFile(join(tempDir, "state", state.fileNameForTest(malformedId)), "{}");
    await expect(state.read(malformedId)).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });

    const productionId = "state_public_permissions";
    await state.write(productionId, provisionRecord(productionId, "AUTH_REQUIRED") as never);
    const productionPath = join(tempDir, "state", state.fileNameForTest(productionId));
    await chmod(productionPath, 0o644);
    const productionStore = await CaWorkerStateStore.open({
      dataDir: join(tempDir, "state"),
      key: stateKey,
      production: true
    });
    await expect(productionStore.read(productionId)).rejects.toMatchObject({
      code: "JOURNAL_UNAVAILABLE"
    });
    await productionStore.close();
    await productionStore.close();
    await expect(productionStore.read(productionId)).rejects.toMatchObject({
      code: "JOURNAL_UNAVAILABLE"
    });
  });

  it("replays registration with the same encrypted manager identity after a provider interruption", async () => {
    await provider.provisionWallet({
      provisioningId: "provision_ca_registration_retry",
      walletType: "CA",
      chainId: "tDVV",
      loginIdentifier: { type: "EMAIL", value: "alice@example.invalid" }
    });
    const session = await provider.startCaAuthorization({
      sessionId: "ca_session_registration_retry",
      purpose: "WALLET_CREATE",
      targetId: "provision_ca_registration_retry",
      chainId: "tDVV",
      payloadHash: createHash("sha256").update("registration-retry").digest("hex")
    });
    const guardianRef = session.guardians[0]!.guardianRef;
    const verifierId = session.guardians[0]!.verifierOptions[0]!.verifierId;
    await provider.sendCaChallenge({
      sessionId: session.sessionId,
      guardianRef,
      verifierId,
      idempotencyKey: "challenge-registration-retry"
    });
    sdk.failNextBegin = true;
    const proof = {
      sessionId: session.sessionId,
      guardianRef,
      verifierId,
      verificationCode: code,
      idempotencyKey: "proof-registration-retry"
    };

    await expect(provider.submitCaProof(proof)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE"
    });
    await expect(provider.submitCaProof(proof)).resolves.toMatchObject({ status: "READY" });

    expect(sdk.managerCreateCount).toBe(1);
    expect(sdk.beginManagerAddresses).toEqual(["MANAGERADDRESS001", "MANAGERADDRESS001"]);
  });

  async function readyIntentSession(
    input: {
      sessionId?: string;
      targetId?: string;
      payloadSeed?: string;
      operation?: PrepareDispatchRequest["operation"];
      guardianAction?: "add" | "update" | "remove";
      guardianTarget?: { type: string; identifier: string; verifierId?: string };
      proveAll?: boolean;
    } = {}
  ) {
    await provider.provisionWallet({
      provisioningId: "provision_ca_intent",
      walletType: "CA",
      chainId: "tDVV",
      loginIdentifier: { type: "EMAIL", value: "alice@example.invalid" }
    });
    const createSession = await provider.startCaAuthorization({
      sessionId: "ca_create_intent_wallet",
      purpose: "WALLET_CREATE",
      targetId: "provision_ca_intent",
      chainId: "tDVV",
      payloadHash: createHash("sha256").update("create-intent-wallet").digest("hex")
    });
    const createGuardian = createSession.guardians[0]!;
    await provider.sendCaChallenge({
      sessionId: createSession.sessionId,
      guardianRef: createGuardian.guardianRef,
      verifierId: createGuardian.verifierOptions[0]!.verifierId,
      idempotencyKey: "challenge-create-intent"
    });
    await provider.submitCaProof({
      sessionId: createSession.sessionId,
      guardianRef: createGuardian.guardianRef,
      verifierId: createGuardian.verifierOptions[0]!.verifierId,
      verificationCode: code,
      idempotencyKey: "proof-create-intent"
    });

    const sessionId = input.sessionId ?? "ca_session_intent_001";
    const targetId = input.targetId ?? "prepare_ca_001";
    const payloadHash = createHash("sha256")
      .update(input.payloadSeed ?? "ca-intent")
      .digest("hex");
    if (input.guardianAction !== undefined) {
      sdk.guardians = [
        {
          identifier: "alice@example.invalid",
          type: "EMAIL",
          verifierId: "verifier_1",
          isLoginGuardian: true
        },
        {
          identifier: "bob@example.invalid",
          type: "EMAIL",
          verifierId: "verifier_old",
          isLoginGuardian: false
        }
      ];
    }
    const guardianTarget =
      input.guardianTarget ??
      (input.guardianAction === "add"
        ? { type: "EMAIL", identifier: "new@example.invalid", verifierId: "verifier_2" }
        : input.guardianAction === "update"
          ? { type: "EMAIL", identifier: "bob@example.invalid", verifierId: "verifier_2" }
          : input.guardianAction === "remove"
            ? { type: "EMAIL", identifier: "bob@example.invalid" }
            : undefined);
    const session = await provider.startCaAuthorization({
      sessionId,
      purpose: "INTENT_SEND",
      targetId,
      chainId: "AELF",
      payloadHash,
      walletRef: "provision_ca_intent",
      operation: input.operation ?? "TRANSFER",
      ...(input.guardianAction === undefined ? {} : { guardianAction: input.guardianAction }),
      ...(guardianTarget === undefined ? {} : { guardianTarget })
    });
    const guardians = input.proveAll ? session.guardians : session.guardians.slice(0, 1);
    for (const [index, guardian] of guardians.entries()) {
      const verifierId = guardian.verifierOptions[0]!.verifierId;
      await provider.sendCaChallenge({
        sessionId,
        guardianRef: guardian.guardianRef,
        verifierId,
        idempotencyKey: `challenge-intent-${index + 1}`
      });
      await provider.submitCaProof({
        sessionId,
        guardianRef: guardian.guardianRef,
        verifierId,
        verificationCode: code,
        idempotencyKey: `proof-intent-${index + 1}`
      });
    }
    const guardianRef = session.guardians[0]!.guardianRef;
    const verifierId = session.guardians[0]!.verifierOptions[0]!.verifierId;
    return { sessionId, guardianRef, verifierId, targetId, payloadHash };
  }
});

describe("provider contract: official Portkey CA SDK adapter", () => {
  it("keeps the resolved manager signer inside the worker while producing raw signed bytes", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "ca-sdk-home-"));
    const managerWallet = { address: "MANAGERADDRESS001", privateKey: "private-in-worker" };
    let signerPassedToContract: unknown;
    let signedParams: unknown;
    let configInput: unknown;
    const module = {
      getConfig: (input: unknown) => {
        configInput = input;
        return {};
      },
      resolveManagerWallet: () => ({
        wallet: managerWallet,
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        originChainId: "tDVV"
      }),
      checkManagerSyncState: async () => ({ isManagerSynced: true }),
      getChainInfoByChainId: async () => ({
        caContractAddress: "CACONTRACTADDRESS001",
        defaultToken: { address: "TOKENCONTRACTADDRESS001" }
      })
    };
    class FakeAElf {
      static providers = { HttpProvider: class {} };
      static utils = {
        transaction: { getTransactionId: () => "c".repeat(64) }
      };
      static pbjs = { Root: { fromDescriptor: () => ({ nestedArray: [] }) } };
      chain = {
        contractAt: async (_address: string, wallet: unknown) => {
          signerPassedToContract = wallet;
          return {
            SocialRecovery: {
              getSignedTx: async (params: unknown) => {
                signedParams = params;
                return "ab".repeat(16);
              }
            }
          };
        },
        getChainStatus: async () => ({ BestChainHeight: 100, BestChainHash: "best-chain-hash" }),
        getContractFileDescriptorSet: async () => ({}),
        sendTransaction: async () => ({ TransactionId: "c".repeat(64) })
      };
    }
    try {
      const sdk = await createPortkeyCaSdk({
        network: "mainnet",
        walletPasswordSource: "env:CA_TEST_PASSWORD",
        homeDir,
        rpcUrls: { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid" },
        environment: { CA_TEST_PASSWORD: "worker-only-password" },
        moduleImporter: async (specifier) =>
          specifier === "aelf-sdk" ? { default: FakeAElf } : module
      });
      const request: PrepareDispatchRequest = {
        dispatchRef: "dispatch_sdk_adapter",
        prepareId: "prepare_sdk_adapter",
        payloadHash: createHash("sha256").update("sdk-adapter").digest("hex"),
        walletType: "CA",
        walletRef: "wallet_sdk_adapter",
        operation: "CA_RECOVER",
        chainId: "tDVV",
        immutablePayload: {
          recoverTarget: { type: "manager", identifier: "NEWMANAGERADDRESS001" }
        },
        caSessionRef: "ca_session_sdk_adapter"
      };
      const signed = await sdk.prepareSignedTransaction({
        request,
        wallet: {
          email: "alice@example.invalid",
          caHash: "CAHASHCONTRACT001",
          caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
          originChainId: "tDVV"
        },
        guardiansApproved: [
          {
            guardianRef: "guardian_1",
            identifier: "alice@example.invalid",
            identifierHash: "identifier-hash",
            type: 0,
            verifierId: "verifier_1",
            signature: "aa",
            verificationDoc: "verification-document"
          }
        ],
        loginGuardianIdentifierHash: "d".repeat(64)
      });
      const submitted = await sdk.submitSignedTransaction({
        chainId: "tDVV",
        signedTransaction: signed.signedTransaction,
        txId: signed.txId
      });

      expect(signerPassedToContract).toBe(managerWallet);
      expect(configInput).toEqual({ network: "mainnet" });
      expect(signedParams).toMatchObject({
        loginGuardianIdentifierHash: "d".repeat(64),
        managerInfo: {
          address: "NEWMANAGERADDRESS001",
          extraData: "prepare_sdk_adapter"
        }
      });
      expect(signedParams).not.toHaveProperty("caHash");
      expect(signed).toMatchObject({ txId: "c".repeat(64) });
      expect(submitted).toEqual({ txId: "c".repeat(64) });
      expect(JSON.stringify({ signed: { txId: signed.txId }, submitted })).not.toContain(
        managerWallet.privateKey
      );
    } finally {
      await rm(homeDir, { recursive: true, force: true });
    }
  });

  it("builds the official add, remove, and update guardian contract inputs", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "ca-guardian-sdk-home-"));
    const signedParams = new Map<string, Record<string, unknown>>();
    const module = {
      getConfig: () => ({}),
      resolveManagerWallet: () => ({
        wallet: { address: "MANAGERADDRESS001", privateKey: "private-in-worker" },
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        originChainId: "tDVV"
      }),
      checkManagerSyncState: async () => ({ isManagerSynced: true }),
      getChainInfoByChainId: async () => ({
        caContractAddress: "CACONTRACTADDRESS001",
        defaultToken: { address: "TOKENCONTRACTADDRESS001" }
      })
    };
    class FakeAElf {
      static providers = { HttpProvider: class {} };
      static utils = {
        transaction: { getTransactionId: () => "c".repeat(64) }
      };
      static pbjs = { Root: { fromDescriptor: () => ({ nestedArray: [] }) } };
      chain = {
        contractAt: async () =>
          Object.fromEntries(
            ["AddGuardian", "RemoveGuardian", "UpdateGuardian"].map((methodName) => [
              methodName,
              {
                getSignedTx: async (params: Record<string, unknown>) => {
                  signedParams.set(methodName, params);
                  return "ab".repeat(16);
                }
              }
            ])
          ),
        getChainStatus: async () => ({ BestChainHeight: 100, BestChainHash: "best-chain-hash" }),
        getContractFileDescriptorSet: async () => ({}),
        sendTransaction: async () => ({ TransactionId: "c".repeat(64) })
      };
    }
    try {
      const sdk = await createPortkeyCaSdk({
        network: "mainnet",
        walletPasswordSource: "env:CA_TEST_PASSWORD",
        homeDir,
        rpcUrls: { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid" },
        environment: { CA_TEST_PASSWORD: "worker-only-password" },
        moduleImporter: async (specifier) =>
          specifier === "aelf-sdk" ? { default: FakeAElf } : module
      });
      const wallet = {
        email: "alice@example.invalid",
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        originChainId: "tDVV" as const
      };
      const approval = {
        guardianRef: "guardian_approval",
        identifier: "alice@example.invalid",
        identifierHash: "a".repeat(64),
        type: 0,
        verifierId: "verifier_1",
        signature: "aa",
        verificationDoc: "approval-document"
      };
      const targetProof = {
        guardianRef: "guardian_target",
        identifier: "new@example.invalid",
        identifierHash: "b".repeat(64),
        type: 0,
        verifierId: "verifier_2",
        signature: "bb",
        verificationDoc: "target-document"
      };
      const createRequest = (
        action: "add" | "remove" | "update",
        verifierId?: string
      ): PrepareDispatchRequest => ({
        dispatchRef: `dispatch_guardian_sdk_${action}`,
        prepareId: `prepare_guardian_sdk_${action}`,
        payloadHash: createHash("sha256").update(`guardian-sdk-${action}`).digest("hex"),
        walletType: "CA",
        walletRef: "wallet_sdk_adapter",
        operation: "CA_GUARDIAN_MUTATION",
        chainId: "tDVV",
        immutablePayload: {
          action,
          guardian: {
            type: "EMAIL",
            identifier: action === "add" ? "new@example.invalid" : "old@example.invalid",
            ...(verifierId === undefined ? {} : { verifierId })
          }
        },
        caSessionRef: `ca_session_guardian_sdk_${action}`
      });

      await sdk.prepareSignedTransaction({
        request: createRequest("add", "verifier_2"),
        wallet,
        guardiansApproved: [approval],
        guardianMutationTarget: {
          action: "add",
          identifier: "new@example.invalid",
          identifierHash: "b".repeat(64),
          type: 0,
          guardianRef: "guardian_target",
          newVerifierId: "verifier_2",
          proof: targetProof
        }
      });
      await sdk.prepareSignedTransaction({
        request: createRequest("remove"),
        wallet,
        guardiansApproved: [approval],
        guardianMutationTarget: {
          action: "remove",
          identifier: "old@example.invalid",
          identifierHash: "d".repeat(64),
          type: 0,
          guardianRef: "guardian_old",
          previousVerifierId: "verifier_old"
        }
      });
      await sdk.prepareSignedTransaction({
        request: createRequest("update", "verifier_2"),
        wallet,
        guardiansApproved: [approval],
        guardianMutationTarget: {
          action: "update",
          identifier: "old@example.invalid",
          identifierHash: "d".repeat(64),
          type: 0,
          guardianRef: "guardian_old",
          previousVerifierId: "verifier_old",
          newVerifierId: "verifier_2"
        }
      });

      expect(signedParams.get("AddGuardian")).toMatchObject({
        guardianToAdd: {
          identifierHash: "b".repeat(64),
          type: 0,
          verificationInfo: {
            id: "verifier_2",
            signature: Buffer.from("bb", "hex"),
            verificationDoc: "target-document"
          }
        },
        guardiansApproved: [{ verificationInfo: { id: "verifier_1" } }]
      });
      expect(signedParams.get("RemoveGuardian")).toMatchObject({
        guardianToRemove: {
          identifierHash: "d".repeat(64),
          type: 0,
          verificationInfo: { id: "verifier_old" }
        },
        guardiansApproved: [{ verificationInfo: { id: "verifier_1" } }]
      });
      expect(signedParams.get("UpdateGuardian")).toMatchObject({
        guardianToUpdatePre: {
          identifierHash: "d".repeat(64),
          type: 0,
          verificationInfo: { id: "verifier_old" }
        },
        guardianToUpdateNew: {
          identifierHash: "d".repeat(64),
          type: 0,
          verificationInfo: { id: "verifier_2" }
        },
        guardiansApproved: [{ verificationInfo: { id: "verifier_1" } }]
      });
      expect(signedParams.get("UpdateGuardian")).not.toHaveProperty("guardianToUpdate");
    } finally {
      await rm(homeDir, { recursive: true, force: true });
    }
  });

  it("encodes transfer and contract writes through the official ManagerForwardCall boundary", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "ca-manager-forward-sdk-home-"));
    const encodedInputs = new Map<string, Record<string, unknown>>();
    const signedCalls: Array<Record<string, unknown>> = [];
    const descriptorTargets: string[] = [];
    const module = {
      getConfig: () => ({}),
      resolveManagerWallet: () => ({
        wallet: { address: "MANAGERADDRESS001", privateKey: "private-in-worker" },
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        originChainId: "tDVV"
      }),
      checkManagerSyncState: async () => ({ isManagerSynced: true }),
      getChainInfoByChainId: async () => ({
        caContractAddress: "CACONTRACTADDRESS001",
        defaultToken: { address: "TOKENCONTRACTADDRESS001" }
      })
    };
    const resolvedType = (methodName: string) => ({
      fromObject: (value: Record<string, unknown>) => {
        encodedInputs.set(methodName, value);
        return value;
      },
      encode: () => ({ finish: () => Buffer.from(`encoded:${methodName}`) })
    });
    class FakeAElf {
      static providers = { HttpProvider: class {} };
      static utils = {
        transaction: { getTransactionId: () => "c".repeat(64) }
      };
      static pbjs = {
        Root: {
          fromDescriptor: () => ({
            resolveAll: () => undefined,
            nestedArray: [
              {
                methods: {
                  Transfer: { resolvedRequestType: resolvedType("Transfer") },
                  SetValue: { resolvedRequestType: resolvedType("SetValue") }
                }
              }
            ]
          })
        }
      };
      chain = {
        contractAt: async () => ({
          ManagerForwardCall: {
            getSignedTx: async (params: Record<string, unknown>) => {
              signedCalls.push(params);
              return "ab".repeat(16);
            }
          }
        }),
        getChainStatus: async () => ({ BestChainHeight: 100, BestChainHash: "best-chain-hash" }),
        getContractFileDescriptorSet: async (address: string) => {
          descriptorTargets.push(address);
          return {};
        },
        sendTransaction: async () => ({ TransactionId: "c".repeat(64) })
      };
    }
    try {
      const sdk = await createPortkeyCaSdk({
        network: "mainnet",
        walletPasswordSource: "env:CA_TEST_PASSWORD",
        homeDir,
        rpcUrls: { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid" },
        environment: { CA_TEST_PASSWORD: "worker-only-password" },
        moduleImporter: async (specifier) =>
          specifier === "aelf-sdk" ? { default: FakeAElf } : module
      });
      const wallet = {
        email: "alice@example.invalid",
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        originChainId: "tDVV" as const
      };
      const approval = {
        guardianRef: "guardian_approval",
        identifier: "alice@example.invalid",
        identifierHash: "a".repeat(64),
        type: 0,
        verifierId: "verifier_1",
        signature: "aa",
        verificationDoc: "approval-document"
      };
      const baseRequest = {
        payloadHash: createHash("sha256").update("manager-forward-sdk").digest("hex"),
        walletType: "CA" as const,
        walletRef: "wallet_sdk_adapter",
        chainId: "AELF" as const,
        caSessionRef: "ca_session_manager_forward"
      };

      const transfer = await sdk.prepareSignedTransaction({
        request: {
          ...baseRequest,
          dispatchRef: "dispatch_manager_forward_transfer",
          prepareId: "prepare_manager_forward_transfer",
          operation: "TRANSFER",
          immutablePayload: {
            toAddress: "ELF_DESTINATION_AELF",
            symbol: "ELF",
            rawAmount: "100000000",
            memo: "manager-forward"
          }
        },
        wallet,
        guardiansApproved: [approval]
      });
      const contractWrite = await sdk.prepareSignedTransaction({
        request: {
          ...baseRequest,
          dispatchRef: "dispatch_manager_forward_contract",
          prepareId: "prepare_manager_forward_contract",
          operation: "CONTRACT_WRITE",
          immutablePayload: {
            contractAddress: "ELF_ROUTINGCONTRACT_AELF",
            methodName: "SetValue",
            params: { value: "expected" }
          }
        },
        wallet,
        guardiansApproved: [approval]
      });

      expect(encodedInputs.get("Transfer")).toEqual({
        symbol: "ELF",
        to: "DESTINATION",
        amount: "100000000",
        memo: "manager-forward"
      });
      expect(encodedInputs.get("SetValue")).toEqual({ value: "expected" });
      expect(descriptorTargets).toEqual(["TOKENCONTRACTADDRESS001", "ROUTINGCONTRACT"]);
      expect(signedCalls).toEqual([
        expect.objectContaining({
          caHash: "CAHASHCONTRACT001",
          contractAddress: "TOKENCONTRACTADDRESS001",
          methodName: "Transfer",
          args: Buffer.from("encoded:Transfer"),
          guardiansApproved: [expect.objectContaining({ verificationInfo: { id: "verifier_1", signature: Buffer.from("aa", "hex"), verificationDoc: "approval-document" } })]
        }),
        expect.objectContaining({
          caHash: "CAHASHCONTRACT001",
          contractAddress: "ROUTINGCONTRACT",
          methodName: "SetValue",
          args: Buffer.from("encoded:SetValue")
        })
      ]);
      expect(transfer.txId).toBe("c".repeat(64));
      expect(contractWrite.txId).toBe("c".repeat(64));
    } finally {
      await rm(homeDir, { recursive: true, force: true });
    }
  });

  it("maps official registration and recovery calls while retaining manager secrets inside the worker", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "ca-provision-sdk-home-"));
    let registerInput: Record<string, unknown> | undefined;
    let recoverInput: Record<string, unknown> | undefined;
    let savedKeystore: Record<string, unknown> | undefined;
    const module = {
      getConfig: () => ({}),
      registerWallet: async (_config: unknown, input: Record<string, unknown>) => {
        registerInput = input;
        return { sessionId: "register_session_001" };
      },
      recoverWallet: async (_config: unknown, input: Record<string, unknown>) => {
        recoverInput = input;
        return { sessionId: "recovery_session_001" };
      },
      saveKeystore: (input: Record<string, unknown>) => {
        savedKeystore = input;
      }
    };
    class FakeAElf {
      static providers = { HttpProvider: class {} };
    }
    const manager = {
      address: "MANAGERADDRESS001",
      privateKey: "manager-private-key",
      mnemonic: "manager mnemonic"
    };
    const approval = {
      guardianRef: "guardian_approval",
      identifier: "alice@example.invalid",
      identifierHash: "a".repeat(64),
      type: 0,
      verifierId: "verifier_1",
      signature: "aa",
      verificationDoc: "approval-document"
    };
    try {
      const sdk = await createPortkeyCaSdk({
        network: "mainnet",
        walletPasswordSource: "env:CA_TEST_PASSWORD",
        homeDir,
        rpcUrls: { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid" },
        environment: { CA_TEST_PASSWORD: "worker-only-password" },
        moduleImporter: async (specifier) =>
          specifier === "aelf-sdk" ? { default: FakeAElf } : module
      });

      const registered = await sdk.beginWalletProvision({
        flow: "register",
        email: "alice@example.invalid",
        chainId: "tDVV",
        manager,
        guardiansApproved: [approval],
        requestId: "register_request_001"
      });
      const recovered = await sdk.beginWalletProvision({
        flow: "recovery",
        email: "alice@example.invalid",
        chainId: "tDVV",
        manager,
        guardiansApproved: [approval],
        requestId: "recovery_request_001"
      });
      const saved = await sdk.saveManagerWallet({
        email: "alice@example.invalid",
        chainId: "tDVV",
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        manager
      });

      expect(registered).toEqual({ sessionId: "register_session_001" });
      expect(recovered).toEqual({ sessionId: "recovery_session_001" });
      expect(registerInput).toMatchObject({
        email: "alice@example.invalid",
        manager: "MANAGERADDRESS001",
        verifierId: "verifier_1",
        verificationDoc: "approval-document",
        signature: "aa",
        chainId: "tDVV",
        context: { clientId: "MANAGERADDRESS001", requestId: "register_request_001" }
      });
      expect(recoverInput).toMatchObject({
        email: "alice@example.invalid",
        manager: "MANAGERADDRESS001",
        chainId: "tDVV",
        context: { clientId: "MANAGERADDRESS001", requestId: "recovery_request_001" },
        guardiansApproved: [expect.objectContaining({ verifierId: "verifier_1" })]
      });
      expect(JSON.stringify({ registered, recovered, registerInput, recoverInput })).not.toMatch(
        /manager-private-key|manager mnemonic|worker-only-password/u
      );
      expect(saved).toBeUndefined();
      expect(savedKeystore).toMatchObject({
        password: "worker-only-password",
        privateKey: "manager-private-key",
        mnemonic: "manager mnemonic",
        caHash: "CAHASHCONTRACT001",
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        originChainId: "tDVV",
        network: "mainnet",
        loginEmail: "alice@example.invalid"
      });
    } finally {
      await rm(homeDir, { recursive: true, force: true });
    }
  });
});

class FakeCaSdk implements CaWorkerSdk {
  verificationCodes: string[] = [];
  challengeCount = 0;
  signCount = 0;
  submitCount = 0;
  managerCreateCount = 0;
  failNextBegin = false;
  beginManagerAddresses: string[] = [];
  challengeOperationTypes: number[] = [];
  proofOperationTypes: number[] = [];
  guardians: Array<{
    identifier: string;
    type: string;
    verifierId: string;
    isLoginGuardian?: boolean;
  }> = [];
  lastSignedInput: Parameters<CaWorkerSdk["prepareSignedTransaction"]>[0] | undefined;
  flowCaHash = "CAHASHCONTRACT001";
  private walletActive = false;
  private signingStarted: (() => void) | undefined;
  private signingStartedPromise: Promise<void> = Promise.resolve();
  private signingRelease: (() => void) | undefined;
  private signingGate: Promise<void> | undefined;
  private authFlowStarted: (() => void) | undefined;
  private authFlowStartedPromise: Promise<void> = Promise.resolve();
  private authFlowRelease: (() => void) | undefined;
  private authFlowGate: Promise<void> | undefined;
  private submitStarted: (() => void) | undefined;
  private submitStartedPromise: Promise<void> = Promise.resolve();
  private submitRelease: (() => void) | undefined;
  private submitGate: Promise<void> | undefined;

  pauseAuthFlow(): void {
    this.authFlowStartedPromise = new Promise<void>((resolve) => {
      this.authFlowStarted = resolve;
    });
    this.authFlowGate = new Promise<void>((resolve) => {
      this.authFlowRelease = resolve;
    });
  }

  async waitForAuthFlow(): Promise<void> {
    await this.authFlowStartedPromise;
  }

  resumeAuthFlow(): void {
    this.authFlowRelease?.();
    this.authFlowGate = undefined;
    this.authFlowRelease = undefined;
  }

  pauseSubmit(): void {
    this.submitStartedPromise = new Promise<void>((resolve) => {
      this.submitStarted = resolve;
    });
    this.submitGate = new Promise<void>((resolve) => {
      this.submitRelease = resolve;
    });
  }

  async waitForSubmit(): Promise<void> {
    await this.submitStartedPromise;
  }

  resumeSubmit(): void {
    this.submitRelease?.();
    this.submitGate = undefined;
    this.submitRelease = undefined;
  }

  pauseSigning(): void {
    this.signingStartedPromise = new Promise<void>((resolve) => {
      this.signingStarted = resolve;
    });
    this.signingGate = new Promise<void>((resolve) => {
      this.signingRelease = resolve;
    });
  }

  async waitForSigning(): Promise<void> {
    await this.signingStartedPromise;
  }

  resumeSigning(): void {
    this.signingRelease?.();
    this.signingGate = undefined;
    this.signingRelease = undefined;
  }

  async prepareAuthFlow(input: { email: string; chainId: "AELF" | "tDVV" }) {
    this.authFlowStarted?.();
    await this.authFlowGate;
    if (this.walletActive) {
      return {
        email: input.email,
        recommendedFlow: "recovery" as const,
        resolvedChainId: "tDVV" as const,
        originChainId: "tDVV" as const,
        caHash: this.flowCaHash,
        caAddress: "ELF_CAADDRESSCONTRACT001_tDVV",
        guardians: this.guardians
      };
    }
    return {
      email: input.email,
      recommendedFlow: "register" as const,
      resolvedChainId: input.chainId,
      originChainId: null,
      guardians: this.guardians
    };
  }

  async getVerifier() {
    return { id: "verifier_1", name: "Email verifier" };
  }

  async sendVerificationCode(input: { operationType: number }) {
    this.challengeCount += 1;
    this.challengeOperationTypes.push(input.operationType);
    return { verifierSessionId: "verifier_session_1" };
  }

  async verifyCode(input: { verificationCode: string; operationType: number }) {
    this.verificationCodes.push(input.verificationCode);
    this.proofOperationTypes.push(input.operationType);
    return { signature: "verification-signature", verificationDoc: "verification-document" };
  }

  async createManagerWallet() {
    this.managerCreateCount += 1;
    return {
      address: `MANAGERADDRESS00${this.managerCreateCount}`,
      privateKey: `manager-private-key-${this.managerCreateCount}`,
      mnemonic: `manager mnemonic ${this.managerCreateCount}`
    };
  }

  async beginWalletProvision(input: { manager: { address: string } }) {
    this.beginManagerAddresses.push(input.manager.address);
    if (this.failNextBegin) {
      this.failNextBegin = false;
      throw new Error("simulated provider interruption");
    }
    return { sessionId: "provider_registration_001" };
  }

  async checkWalletProvision() {
    return {
      status: "pass" as const,
      caHash: "CAHASHCONTRACT001",
      caAddress: "ELF_CAADDRESSCONTRACT001_tDVV"
    };
  }

  async saveManagerWallet() {
    this.walletActive = true;
  }

  async prepareSignedTransaction(input: Parameters<CaWorkerSdk["prepareSignedTransaction"]>[0]) {
    this.signCount += 1;
    this.lastSignedInput = input;
    this.signingStarted?.();
    await this.signingGate;
    const signedTransaction = Buffer.from(`ca-signed-${this.signCount}`);
    return {
      txId: createHash("sha256").update(signedTransaction).digest("hex"),
      signedTransaction
    };
  }

  async submitSignedTransaction(input: { txId: string }) {
    this.submitCount += 1;
    this.submitStarted?.();
    await this.submitGate;
    return { txId: input.txId };
  }
}

function provisionRecord(
  provisioningId: string,
  status: "AUTH_REQUIRED" | "PROVISIONING" | "ACTIVE" | "FAILED"
) {
  return {
    version: 1,
    kind: "PROVISION",
    provisioningId,
    identityHash: createHash("sha256").update(provisioningId).digest("hex"),
    email: "alice@example.invalid",
    maskedIdentifier: "a***@example.invalid",
    chainId: "AELF",
    flow: "register",
    originChainId: "AELF",
    status,
    expiresAt: "2030-01-01T00:10:00.000Z"
  };
}

function privateGuardian() {
  return {
    guardianRef: "guardian_one",
    type: "EMAIL",
    display: "a***@example.invalid",
    verifierOptions: [
      { verifierId: "verifier_1", name: "Verifier 1" },
      { verifierId: "verifier_2", name: "Verifier 2" }
    ],
    identifier: "alice@example.invalid",
    identifierHash: "a".repeat(64),
    loginType: "EMAIL",
    isLoginGuardian: true
  };
}

function challengeRecord(idempotencyKey: string) {
  return {
    guardianRef: "guardian_one",
    verifierId: "verifier_1",
    idempotencyKey,
    verifierSessionId: "verifier_session_one",
    sentAt: "2030-01-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:05:00.000Z"
  };
}

function approvedProof(idempotencyKey: string) {
  return {
    guardianRef: "guardian_one",
    identifier: "alice@example.invalid",
    identifierHash: "a".repeat(64),
    type: 0,
    verifierId: "verifier_1",
    signature: "aa",
    verificationDoc: "proof-document",
    idempotencyKey
  };
}

function authRecord(
  sessionId: string,
  status: "CHALLENGE_REQUIRED" | "PROOF_PENDING" | "READY" | "CONSUMED" | "EXPIRED" | "FAILED"
) {
  return {
    version: 1,
    kind: "AUTH",
    sessionId,
    purpose: "INTENT_SEND",
    targetId: "prepare_target",
    chainId: "AELF",
    payloadHash: "b".repeat(64),
    walletRef: "wallet_ref",
    operation: "TRANSFER",
    email: "alice@example.invalid",
    operationType: 2,
    status,
    requiredProofs: 1,
    acceptedProofs: 0,
    guardians: [privateGuardian()],
    challenges: [],
    proofs: [],
    proofReceipts: [],
    expiresAt: "2030-01-01T00:10:00.000Z"
  };
}

function dispatchRequest(sessionId: string): PrepareDispatchRequest {
  return {
    dispatchRef: "dispatch_ca_001",
    prepareId: "prepare_ca_001",
    payloadHash: createHash("sha256").update("ca-intent").digest("hex"),
    walletType: "CA",
    walletRef: "provision_ca_intent",
    operation: "TRANSFER",
    chainId: "AELF",
    immutablePayload: {
      ownerNyxUserId: "nyx_alice",
      walletId: "wallet_ca_intent",
      operation: "TRANSFER",
      chainId: "AELF",
      fromAddress: "ELF_CAADDRESSCONTRACT001_AELF",
      toAddress: "ELF_DESTINATION_AELF",
      symbol: "ELF",
      rawAmount: "100000000",
      memo: ""
    },
    caSessionRef: sessionId
  };
}
