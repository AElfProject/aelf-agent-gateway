import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, createSqliteRepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { CreateTxIntentInput } from "../../src/db/repositories/tx-intent-repository.js";
import type { CreateWalletProfileInput } from "../../src/db/repositories/wallet-profile-repository.js";
import {
  AtomicPersistenceError,
  createSqliteGatewayUnitOfWork,
  type UnitOfWorkBoundary
} from "../../src/db/unit-of-work.js";

describe("SQLite Gateway unit of work", () => {
  let tempDir: string;
  let db: SqliteDatabase;
  let activeFailure: UnitOfWorkBoundary | undefined;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-uow-"));
    db = await bootstrapDatabase({
      filename: join(tempDir, "gateway.sqlite"),
      busyTimeoutMs: 1_000,
      readonly: false
    });
    activeFailure = undefined;
  });

  afterEach(async () => {
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("rolls back intent, approval, and attachment at every write boundary", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const wallet = await bundle.walletRepository.create(walletInput("wlt_atomic_intent", "nyx_atomic", "EOA"));
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });

    for (const boundary of ["intent.inserted", "approval.inserted", "intent.approval-attached"] as const) {
      const suffix = boundary.replaceAll(/[^a-z]/gu, "_");
      const intent = intentInput(`prep_${suffix}`, wallet.id, wallet.ownerNyxUserId, wallet.aelfAddress ?? "");
      const approvalId = `appr_${suffix}`;
      activeFailure = boundary;

      await expect(
        unitOfWork.createIntentWithApproval({
          intent,
          approval: approvalInput(approvalId, intent.id, intent.ownerNyxUserId, intent.expiresAt)
        })
      ).rejects.toThrow(`TEST_FAILPOINT:${boundary}`);

      activeFailure = undefined;
      await expect(rowCount(db, "tx_intents", "id", intent.id)).resolves.toBe(0);
      await expect(rowCount(db, "approval_events", "id", approvalId)).resolves.toBe(0);
    }
  });

  it("does not expose an in-flight partial transaction through another repository call on the same bundle", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const wallet = await bundle.walletRepository.create(walletInput("wlt_visibility", "nyx_visibility", "EOA"));
    let signalInserted: (() => void) | undefined;
    let releaseTransaction: (() => void) | undefined;
    const inserted = new Promise<void>((resolve) => {
      signalInserted = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === "intent.inserted") {
          signalInserted?.();
          await release;
        }
      }
    });
    const intent = intentInput("prep_visibility", wallet.id, wallet.ownerNyxUserId, wallet.aelfAddress ?? "");
    const transaction = unitOfWork.createIntentWithApproval({
      intent,
      approval: approvalInput("appr_visibility", intent.id, intent.ownerNyxUserId, intent.expiresAt)
    });
    await inserted;

    const read = bundle.txIntentRepository.getByOwner(intent.ownerNyxUserId, intent.id);
    await expect(
      Promise.race([
        read.then(() => "READ_COMPLETED" as const),
        new Promise<"READ_BLOCKED">((resolve) => setTimeout(() => resolve("READ_BLOCKED"), 20))
      ])
    ).resolves.toBe("READ_BLOCKED");

    releaseTransaction?.();
    await expect(transaction).resolves.toMatchObject({ intent: { approvalId: "appr_visibility" } });
    await expect(read).resolves.toMatchObject({ approvalId: "appr_visibility" });
  });

  it("decides approval and intent atomically with terminal idempotency and expiry", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const wallet = await bundle.walletRepository.create(walletInput("wlt_atomic_decision", "nyx_atomic", "EOA"));
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });

    for (const boundary of ["approval.decided", "intent.decision-applied"] as const) {
      const suffix = boundary.replaceAll(/[^a-z]/gu, "_");
      const intent = intentInput(`prep_${suffix}`, wallet.id, wallet.ownerNyxUserId, wallet.aelfAddress ?? "");
      const approvalId = `appr_${suffix}`;
      await unitOfWork.createIntentWithApproval({
        intent,
        approval: approvalInput(approvalId, intent.id, intent.ownerNyxUserId, intent.expiresAt)
      });
      activeFailure = boundary;

      await expect(
        unitOfWork.decideApprovalAndIntent({
          ownerNyxUserId: intent.ownerNyxUserId,
          approvalId,
          decision: "APPROVE",
          decidedAt: "2030-01-01T00:01:00.000Z"
        })
      ).rejects.toThrow(`TEST_FAILPOINT:${boundary}`);

      activeFailure = undefined;
      await expect(bundle.approvalEventRepository.getById(approvalId)).resolves.toMatchObject({ status: "PENDING" });
      await expect(bundle.txIntentRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toMatchObject({
        status: "PENDING_APPROVAL"
      });
    }

    const successIntent = intentInput(
      "prep_decision_success",
      wallet.id,
      wallet.ownerNyxUserId,
      wallet.aelfAddress ?? ""
    );
    await unitOfWork.createIntentWithApproval({
      intent: successIntent,
      approval: approvalInput("appr_decision_success", successIntent.id, successIntent.ownerNyxUserId, successIntent.expiresAt)
    });
    const decision = {
      ownerNyxUserId: successIntent.ownerNyxUserId,
      approvalId: "appr_decision_success",
      decision: "APPROVE" as const,
      decidedAt: "2030-01-01T00:01:00.000Z"
    };
    const first = await unitOfWork.decideApprovalAndIntent(decision);
    const repeated = await unitOfWork.decideApprovalAndIntent(decision);
    const repeatedAfterExpiry = await unitOfWork.decideApprovalAndIntent({
      ...decision,
      decidedAt: "2030-01-01T00:20:00.000Z"
    });

    expect(first).toEqual(repeated);
    expect(repeatedAfterExpiry).toEqual(first);
    expect(first).toMatchObject({ approval: { status: "APPROVED" }, intent: { status: "APPROVED" } });
    await expect(
      unitOfWork.decideApprovalAndIntent({ ...decision, decision: "DENY" })
    ).rejects.toMatchObject({ code: "APPROVAL_ALREADY_DECIDED" } satisfies Partial<AtomicPersistenceError>);

    const earlyExpiryIntent = intentInput(
      "prep_early_expiry",
      wallet.id,
      wallet.ownerNyxUserId,
      wallet.aelfAddress ?? ""
    );
    await unitOfWork.createIntentWithApproval({
      intent: earlyExpiryIntent,
      approval: approvalInput(
        "appr_early_expiry",
        earlyExpiryIntent.id,
        earlyExpiryIntent.ownerNyxUserId,
        earlyExpiryIntent.expiresAt
      )
    });
    await expect(
      unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: earlyExpiryIntent.ownerNyxUserId,
        approvalId: "appr_early_expiry",
        decision: "EXPIRE",
        decidedAt: "2030-01-01T00:01:00.000Z"
      })
    ).rejects.toMatchObject({ code: "INVALID_STATE_TRANSITION" } satisfies Partial<AtomicPersistenceError>);

    const deniedIntent = intentInput(
      "prep_denied",
      wallet.id,
      wallet.ownerNyxUserId,
      wallet.aelfAddress ?? ""
    );
    await unitOfWork.createIntentWithApproval({
      intent: deniedIntent,
      approval: approvalInput("appr_denied", deniedIntent.id, deniedIntent.ownerNyxUserId, deniedIntent.expiresAt)
    });
    const denied = await unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: deniedIntent.ownerNyxUserId,
      approvalId: "appr_denied",
      decision: "DENY",
      decidedAt: "2030-01-01T00:01:00.000Z"
    });
    await expect(
      unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: deniedIntent.ownerNyxUserId,
        approvalId: "appr_denied",
        decision: "DENY",
        decidedAt: "2030-01-01T00:20:00.000Z"
      })
    ).resolves.toEqual(denied);
    expect(denied).toMatchObject({ approval: { status: "DENIED" }, intent: { status: "DENIED" } });

    const expiredIntent = {
      ...intentInput("prep_expired", wallet.id, wallet.ownerNyxUserId, wallet.aelfAddress ?? ""),
      expiresAt: "2029-12-31T23:59:00.000Z"
    };
    await unitOfWork.createIntentWithApproval({
      intent: expiredIntent,
      approval: approvalInput("appr_expired", expiredIntent.id, expiredIntent.ownerNyxUserId, expiredIntent.expiresAt)
    });
    const expired = await unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: expiredIntent.ownerNyxUserId,
      approvalId: "appr_expired",
      decision: "APPROVE",
      decidedAt: "2030-01-01T00:01:00.000Z"
    });
    expect(expired).toMatchObject({
      approval: { status: "EXPIRED" },
      intent: { status: "EXPIRED", errorCode: "APPROVAL_EXPIRED" }
    });
    await expect(
      unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: expiredIntent.ownerNyxUserId,
        approvalId: "appr_expired",
        decision: "EXPIRE",
        decidedAt: "2030-01-01T00:02:00.000Z"
      })
    ).resolves.toEqual(expired);
  });

  it("creates one idempotent provision and finalizes profile/provision atomically", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });
    const provisionInput = {
      id: "prov_idempotent",
      ownerNyxUserId: "nyx_provision",
      walletType: "EOA" as const,
      label: "Primary wallet",
      idempotencyKey: "provision-key-0001",
      payloadHash: sha256("normalized provision payload"),
      status: "PENDING" as const,
      expiresAt: "2030-01-01T01:00:00.000Z",
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    };

    activeFailure = "wallet-provision.inserted";
    await expect(
      unitOfWork.createOrGetWalletProvision({
        ...provisionInput,
        id: "prov_insert_rollback",
        idempotencyKey: "provision-key-insert-rollback"
      })
    ).rejects.toThrow("TEST_FAILPOINT:wallet-provision.inserted");
    activeFailure = undefined;
    await expect(
      bundle.walletProvisionRepository.getByOwner(provisionInput.ownerNyxUserId, "prov_insert_rollback")
    ).resolves.toBeUndefined();

    const first = await unitOfWork.createOrGetWalletProvision(provisionInput);
    const repeated = await unitOfWork.createOrGetWalletProvision({ ...provisionInput, id: "prov_ignored_retry_id" });
    expect(repeated).toEqual(first);
    await expect(
      unitOfWork.createOrGetWalletProvision({ ...provisionInput, payloadHash: sha256("different payload") })
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } satisfies Partial<AtomicPersistenceError>);

    for (const boundary of ["wallet-profile.inserted", "wallet-provision.activated"] as const) {
      const suffix = boundary.replaceAll(/[^a-z]/gu, "_");
      const provision = await unitOfWork.createOrGetWalletProvision({
        ...provisionInput,
        id: `prov_${suffix}`,
        idempotencyKey: `provision-key-${suffix}`,
        payloadHash: sha256(`payload:${suffix}`)
      });
      await expect(
        bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
          expectedStatuses: ["PENDING"],
          status: "PROVISIONING",
          providerRef: `provider-ref-${suffix}`,
          updatedAt: "2030-01-01T00:02:00.000Z"
        })
      ).resolves.toMatchObject({ outcome: "UPDATED" });

      activeFailure = boundary;
      const wallet = walletInput(`wlt_${suffix}`, provision.ownerNyxUserId, provision.walletType);
      await expect(
        unitOfWork.finalizeWalletProvision({
          ownerNyxUserId: provision.ownerNyxUserId,
          provisionId: provision.id,
          wallet,
          updatedAt: "2030-01-01T00:03:00.000Z"
        })
      ).rejects.toThrow(`TEST_FAILPOINT:${boundary}`);
      activeFailure = undefined;

      await expect(bundle.walletRepository.getByOwner(wallet.ownerNyxUserId, wallet.id)).resolves.toBeUndefined();
      await expect(bundle.walletProvisionRepository.getByOwner(provision.ownerNyxUserId, provision.id)).resolves.toMatchObject({
        status: "PROVISIONING",
        walletId: null
      });
    }
  });

  it("consumes WALLET_CREATE authorization in the same transaction that activates a CA provision", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });

    const setup = async (suffix: string) => {
      const provision = await unitOfWork.createOrGetWalletProvision({
        id: `prov_ca_${suffix}`,
        ownerNyxUserId: "nyx_ca_provision",
        walletType: "CA",
        idempotencyKey: `ca-provision-key-${suffix}`,
        payloadHash: sha256(`ca-provision:${suffix}`),
        expiresAt: "2030-01-01T01:00:00.000Z",
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:00.000Z"
      });
      await bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
        expectedStatuses: ["PENDING"],
        status: "AUTH_REQUIRED",
        updatedAt: "2030-01-01T00:00:30.000Z"
      });
      await bundle.walletProvisionRepository.transition(provision.ownerNyxUserId, provision.id, {
        expectedStatuses: ["AUTH_REQUIRED"],
        status: "PROVISIONING",
        providerRef: `ca-provider-ref-${suffix}`,
        updatedAt: "2030-01-01T00:01:00.000Z"
      });
      const session = await bundle.caAuthSessionRepository.create({
        id: `cas_wallet_${suffix}`,
        ownerNyxUserId: provision.ownerNyxUserId,
        purpose: "WALLET_CREATE",
        targetId: provision.id,
        chainId: "tDVV",
        payloadHash: provision.payloadHash,
        idempotencyKey: `ca-wallet-session-key-${suffix}`,
        providerSessionRef: `ca-wallet-session-ref-${suffix}`,
        requiredProofs: 1,
        acceptedProofs: 0,
        maskedGuardiansJson: JSON.stringify([
          {
            guardianRef: `guardian-${suffix}`,
            type: "EMAIL",
            display: "o***@example.invalid",
            verifierOptions: [{ verifierId: "verifier-public", name: "Public verifier" }]
          }
        ]),
        expiresAt: "2030-01-01T01:00:00.000Z",
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:00.000Z"
      });
      await bundle.caAuthSessionRepository.transition(provision.ownerNyxUserId, session.id, {
        expectedStatuses: ["CHALLENGE_REQUIRED"],
        status: "PROOF_PENDING",
        updatedAt: "2030-01-01T00:01:30.000Z"
      });
      await bundle.caAuthSessionRepository.transition(provision.ownerNyxUserId, session.id, {
        expectedStatuses: ["PROOF_PENDING"],
        status: "READY",
        requiredProofs: 1,
        acceptedProofs: 1,
        updatedAt: "2030-01-01T00:02:00.000Z"
      });
      return {
        provision,
        session,
        wallet: walletInput(`wlt_ca_${suffix}`, provision.ownerNyxUserId, "CA")
      };
    };

    for (const boundary of ["ca-session.consumed", "wallet-profile.inserted", "wallet-provision.activated"] as const) {
      const fixture = await setup(boundary.replaceAll(/[^a-z]/gu, "_"));
      activeFailure = boundary;
      await expect(
        unitOfWork.finalizeWalletProvision({
          ownerNyxUserId: fixture.provision.ownerNyxUserId,
          provisionId: fixture.provision.id,
          caSessionId: fixture.session.id,
          wallet: fixture.wallet,
          updatedAt: "2030-01-01T00:03:00.000Z"
        })
      ).rejects.toThrow(`TEST_FAILPOINT:${boundary}`);
      activeFailure = undefined;
      await expect(
        bundle.caAuthSessionRepository.getByOwner(fixture.provision.ownerNyxUserId, fixture.session.id)
      ).resolves.toMatchObject({ status: "READY", consumedAt: null });
      await expect(
        bundle.walletProvisionRepository.getByOwner(fixture.provision.ownerNyxUserId, fixture.provision.id)
      ).resolves.toMatchObject({ status: "PROVISIONING", walletId: null });
      await expect(
        bundle.walletRepository.getByOwner(fixture.provision.ownerNyxUserId, fixture.wallet.id)
      ).resolves.toBeUndefined();
    }

    const fixture = await setup("success");
    const finalized = await unitOfWork.finalizeWalletProvision({
      ownerNyxUserId: fixture.provision.ownerNyxUserId,
      provisionId: fixture.provision.id,
      caSessionId: fixture.session.id,
      wallet: fixture.wallet,
      updatedAt: "2030-01-01T00:03:00.000Z"
    });
    expect(finalized).toMatchObject({
      provision: { status: "ACTIVE", walletId: fixture.wallet.id },
      wallet: { id: fixture.wallet.id, walletType: "CA" }
    });
    await expect(
      bundle.caAuthSessionRepository.getByOwner(fixture.provision.ownerNyxUserId, fixture.session.id)
    ).resolves.toMatchObject({ status: "CONSUMED", consumedAt: "2030-01-01T00:03:00.000Z" });
    await expect(
      unitOfWork.finalizeWalletProvision({
        ownerNyxUserId: fixture.provision.ownerNyxUserId,
        provisionId: fixture.provision.id,
        caSessionId: fixture.session.id,
        wallet: fixture.wallet,
        updatedAt: "2030-01-01T00:03:00.000Z"
      })
    ).resolves.toEqual(finalized);
  });

  it("rolls back submitted dispatch finalization and enforces signed metadata integrity", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const wallet = await bundle.walletRepository.create(walletInput("wlt_dispatch", "nyx_dispatch", "EOA"));
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });

    for (const boundary of ["dispatch.submitted", "intent.submission-applied"] as const) {
      const suffix = boundary.replaceAll(/[^a-z]/gu, "_");
      const intent = intentInput(`prep_dispatch_${suffix}`, wallet.id, wallet.ownerNyxUserId, wallet.aelfAddress ?? "");
      const approvalId = `appr_dispatch_${suffix}`;
      await unitOfWork.createIntentWithApproval({
        intent,
        approval: approvalInput(approvalId, intent.id, intent.ownerNyxUserId, intent.expiresAt)
      });
      await unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: intent.ownerNyxUserId,
        approvalId,
        decision: "APPROVE",
        decidedAt: "2030-01-01T00:01:00.000Z"
      });
      const standaloneClaimInput = {
        prepareId: intent.id,
        ownerNyxUserId: intent.ownerNyxUserId,
        walletId: intent.walletId,
        walletType: "EOA" as const,
        operation: "TRANSFER" as const,
        chainId: intent.chainId,
        payloadHash: intent.payloadHash,
        workerDispatchRef: `dispatch-ref-${suffix}`,
        claimedAt: "2030-01-01T00:02:00.000Z"
      };
      activeFailure = "dispatch.claimed";
      await expect(unitOfWork.claimDispatch(standaloneClaimInput)).rejects.toThrow(
        "TEST_FAILPOINT:dispatch.claimed"
      );
      activeFailure = undefined;
      await expect(bundle.txDispatchRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toBeUndefined();
      const claimed = await unitOfWork.claimDispatch(standaloneClaimInput);
      expect(claimed.outcome).toBe("CLAIMED");
      activeFailure = "dispatch.signed";
      await expect(
        unitOfWork.markDispatchSigned({
          ownerNyxUserId: intent.ownerNyxUserId,
          prepareId: intent.id,
          txId: `tx-${suffix}`,
          signedDigest: sha256(`signed:${suffix}`),
          signedAt: "2030-01-01T00:03:00.000Z"
        })
      ).rejects.toThrow("TEST_FAILPOINT:dispatch.signed");
      activeFailure = undefined;
      await expect(bundle.txDispatchRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toMatchObject({
        state: "CLAIMED",
        txId: null,
        signedDigest: null
      });
      await unitOfWork.markDispatchSigned({
        ownerNyxUserId: intent.ownerNyxUserId,
        prepareId: intent.id,
        txId: `tx-${suffix}`,
        signedDigest: sha256(`signed:${suffix}`),
        signedAt: "2030-01-01T00:03:00.000Z"
      });
      await expect(
        unitOfWork.markDispatchSigned({
          ownerNyxUserId: intent.ownerNyxUserId,
          prepareId: intent.id,
          txId: `tx-${suffix}-mismatch`,
          signedDigest: sha256(`signed:${suffix}`),
          signedAt: "2030-01-01T00:03:00.000Z"
        })
      ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" } satisfies Partial<AtomicPersistenceError>);

      activeFailure = boundary;
      await expect(
        unitOfWork.markDispatchSubmitted({
          ownerNyxUserId: intent.ownerNyxUserId,
          prepareId: intent.id,
          txId: `tx-${suffix}`,
          signedDigest: sha256(`signed:${suffix}`),
          submittedAt: "2030-01-01T00:04:00.000Z"
        })
      ).rejects.toThrow(`TEST_FAILPOINT:${boundary}`);
      activeFailure = undefined;

      await expect(bundle.txDispatchRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toMatchObject({
        state: "SIGNED"
      });
      await expect(bundle.txIntentRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toMatchObject({
        status: "APPROVED",
        txId: null
      });
    }
  });

  it("atomically recovers a worker-submitted CLAIMED dispatch through legal transitions", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const wallet = await bundle.walletRepository.create(
      walletInput("wlt_recover_submitted", "nyx_recover_submitted", "EOA")
    );
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });

    for (const boundary of ["dispatch.signed", "dispatch.submitted", "intent.submission-applied"] as const) {
      const suffix = boundary.replaceAll(/[^a-z]/gu, "_");
      const intent = intentInput(
        `prep_recover_submitted_${suffix}`,
        wallet.id,
        wallet.ownerNyxUserId,
        wallet.aelfAddress ?? ""
      );
      const approvalId = `appr_recover_submitted_${suffix}`;
      await unitOfWork.createIntentWithApproval({
        intent,
        approval: approvalInput(approvalId, intent.id, intent.ownerNyxUserId, intent.expiresAt)
      });
      await unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: intent.ownerNyxUserId,
        approvalId,
        decision: "APPROVE",
        decidedAt: "2030-01-01T00:01:00.000Z"
      });
      const workerDispatchRef = `dispatch-recovery-${suffix}`;
      await unitOfWork.claimDispatch({
        prepareId: intent.id,
        ownerNyxUserId: intent.ownerNyxUserId,
        walletId: intent.walletId,
        walletType: "EOA",
        operation: "TRANSFER",
        chainId: intent.chainId,
        payloadHash: intent.payloadHash,
        workerDispatchRef
      });
      const recoveryInput = {
        ownerNyxUserId: intent.ownerNyxUserId,
        prepareId: intent.id,
        operation: "TRANSFER" as const,
        chainId: intent.chainId,
        payloadHash: intent.payloadHash,
        workerDispatchRef,
        txId: sha256(`tx:${suffix}`),
        signedDigest: sha256(`signed:${suffix}`),
        intentStatus: "SENT" as const
      };

      activeFailure = boundary;
      await expect(unitOfWork.recoverSubmittedDispatch(recoveryInput)).rejects.toThrow(
        `TEST_FAILPOINT:${boundary}`
      );
      activeFailure = undefined;
      await expect(bundle.txDispatchRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toMatchObject({
        state: "CLAIMED",
        txId: null,
        signedDigest: null,
        signedAt: null,
        submittedAt: null
      });
      await expect(bundle.txIntentRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toMatchObject({
        status: "APPROVED",
        txId: null
      });

      const recovered = await unitOfWork.recoverSubmittedDispatch(recoveryInput);
      expect(recovered).toMatchObject({
        dispatch: { state: "SUBMITTED", txId: recoveryInput.txId },
        intent: { status: "SENT", txId: recoveryInput.txId }
      });
      await expect(unitOfWork.recoverSubmittedDispatch(recoveryInput)).resolves.toEqual(recovered);
    }
  });

  it("consumes a READY CA session only in the transaction that claims its dispatch", async () => {
    const bundle = createSqliteRepositoryBundle(db);
    const wallet = await bundle.walletRepository.create(walletInput("wlt_ca_dispatch", "nyx_ca", "CA"));
    const unitOfWork = createSqliteGatewayUnitOfWork(db, {
      async onBoundary(boundary) {
        if (boundary === activeFailure) {
          throw new Error(`TEST_FAILPOINT:${boundary}`);
        }
      }
    });

    for (const boundary of ["ca-session.consumed", "dispatch.claimed"] as const) {
      const suffix = boundary.replaceAll(/[^a-z]/gu, "_");
      const intent = intentInput(`prep_ca_${suffix}`, wallet.id, wallet.ownerNyxUserId, wallet.aelfAddress ?? "");
      const approvalId = `appr_ca_${suffix}`;
      await unitOfWork.createIntentWithApproval({
        intent,
        approval: approvalInput(approvalId, intent.id, intent.ownerNyxUserId, intent.expiresAt)
      });
      await unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: intent.ownerNyxUserId,
        approvalId,
        decision: "APPROVE",
        decidedAt: "2030-01-01T00:01:00.000Z"
      });
      const session = await bundle.caAuthSessionRepository.create({
        id: `cas_${suffix}`,
        ownerNyxUserId: intent.ownerNyxUserId,
        purpose: "INTENT_SEND",
        targetId: intent.id,
        walletId: intent.walletId,
        chainId: intent.chainId,
        payloadHash: intent.payloadHash,
        idempotencyKey: `ca-session-key-${suffix}`,
        providerSessionRef: `ca-provider-session-${suffix}`,
        requiredProofs: 1,
        acceptedProofs: 0,
        maskedGuardiansJson: JSON.stringify([
          {
            guardianRef: `guardian-${suffix}`,
            type: "EMAIL",
            display: "o***@example.invalid",
            verifierOptions: [{ verifierId: "verifier-public", name: "Public verifier" }]
          }
        ]),
        expiresAt: "2030-01-01T01:00:00.000Z",
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:00.000Z"
      });
      await bundle.caAuthSessionRepository.transition(intent.ownerNyxUserId, session.id, {
        expectedStatuses: ["CHALLENGE_REQUIRED"],
        status: "PROOF_PENDING",
        updatedAt: "2030-01-01T00:00:30.000Z"
      });
      await bundle.caAuthSessionRepository.transition(intent.ownerNyxUserId, session.id, {
        expectedStatuses: ["PROOF_PENDING"],
        status: "READY",
        requiredProofs: 1,
        acceptedProofs: 1,
        updatedAt: "2030-01-01T00:01:30.000Z"
      });

      activeFailure = boundary;
      await expect(
        unitOfWork.consumeCaSessionAndClaimDispatch({
          caSessionId: session.id,
          prepareId: intent.id,
          ownerNyxUserId: intent.ownerNyxUserId,
          walletId: intent.walletId,
          walletType: "CA",
          operation: "TRANSFER",
          chainId: intent.chainId,
          payloadHash: intent.payloadHash,
          workerDispatchRef: `ca-dispatch-ref-${suffix}`,
          claimedAt: "2030-01-01T00:02:00.000Z"
        })
      ).rejects.toThrow(`TEST_FAILPOINT:${boundary}`);
      activeFailure = undefined;

      await expect(bundle.caAuthSessionRepository.getByOwner(intent.ownerNyxUserId, session.id)).resolves.toMatchObject({
        status: "READY",
        consumedAt: null
      });
      await expect(bundle.txDispatchRepository.getByOwner(intent.ownerNyxUserId, intent.id)).resolves.toBeUndefined();
    }
  });
});

function walletInput(
  id: string,
  ownerNyxUserId: string,
  walletType: "EOA" | "CA"
): CreateWalletProfileInput {
  const baseAddress = `BASE_${id}`;
  return {
    id,
    ownerNyxUserId,
    walletType,
    label: `${ownerNyxUserId} ${id}`,
    baseAddress,
    aelfAddress: `ELF_${baseAddress}_AELF`,
    tdvvAddress: `ELF_${baseAddress}_tDVV`,
    ...(walletType === "CA"
      ? { caHash: `ca_hash_${id}`, caAddress: `ELF_${baseAddress}_AELF` }
      : {}),
    storageRef: `wallet-store://${ownerNyxUserId}/${id}`,
    active: false,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  };
}

function intentInput(
  id: string,
  walletId: string,
  ownerNyxUserId: string,
  fromAddress: string
): CreateTxIntentInput {
  return {
    id,
    ownerNyxUserId,
    walletId,
    operation: "TRANSFER",
    chainId: "AELF",
    fromAddress,
    toAddress: "ELF_DESTINATION_AELF",
    symbol: "ELF",
    humanAmount: "1",
    rawAmount: "100000000",
    memo: "atomic-test",
    payloadHash: sha256(`${id}:payload`),
    idempotencyKey: `${id}:idempotency`,
    status: "PENDING_APPROVAL",
    riskLevel: "LOW",
    expiresAt: "2030-01-01T00:10:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  };
}

function approvalInput(id: string, txIntentId: string, ownerNyxUserId: string, expiresAt: Date | string) {
  return {
    id,
    txIntentId,
    approverNyxUserId: ownerNyxUserId,
    channel: "LOCAL" as const,
    status: "PENDING" as const,
    expiresAt,
    createdAt: "2030-01-01T00:00:00.000Z"
  };
}

async function rowCount(db: SqliteDatabase, table: string, column: string, value: string): Promise<number> {
  const row = await db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = ?`, value);
  return row?.count ?? 0;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
