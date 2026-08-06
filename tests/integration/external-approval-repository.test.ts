import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, createSqliteRepositoryBundle, type RepositoryBundle, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import {
  assertExternalApprovalDelivery,
  assertExternalApprovalTransition,
  computeEffectiveApprovalExpiry,
  type CreateExternalApprovalDeliveryInput,
  type ExternalApprovalDelivery
} from "../../src/domain/external-approval.js";
import {
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection
} from "../../src/domain/approval-projection.js";
import { createExternalApprovalDeliveryRepository } from "../../src/db/repositories/external-approval-delivery-repository.js";

const owner = "owner-external-repository";
const payloadHash = "1".repeat(64);
let tempDir: string;
let db: SqliteDatabase;
let repositories: RepositoryBundle;

describe("external approval delivery repository", () => {
  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-external-approval-repository-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite") });
    repositories = createSqliteRepositoryBundle(db);
    await db.run(`INSERT INTO wallet_profiles (id, owner_nyx_user_id, wallet_type, base_address, storage_ref, active, created_at, updated_at) VALUES ('wallet-external', ?, 'EOA', 'EXTERNALBASE', 'external-storage', 0, ?, ?)`, [owner, "2030-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]);
    await db.run(`INSERT INTO tx_intents (id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash, status, risk_level, expires_at, created_at, updated_at) VALUES ('intent-external-1', ?, 'wallet-external', 'TRANSFER', 'AELF', 'EXTERNALFROM', ?, 'PENDING_APPROVAL', 'HIGH', ?, ?, ?)`, [owner, payloadHash, "2030-01-01T00:01:00.000Z", "2030-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z"]);
    await db.run(`INSERT INTO approval_events (id, tx_intent_id, approver_nyx_user_id, provider, channel, status, expires_at, created_at) VALUES ('approval-external-1', 'intent-external-1', ?, 'NYXID', 'NYXID', 'PENDING', ?, ?)`, [owner, "2030-01-01T00:01:00.000Z", "2030-01-01T00:00:00.000Z"]);
  });

  afterEach(async () => {
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("persists one canonical TX_INTENT delivery and scopes reads by owner", async () => {
    const input = deliveryInput();
    const created = await repositories.externalApprovalDeliveryRepository.create(input);
    expect(created).toMatchObject({
      id: input.id,
      provider: "NYXID",
      status: "QUEUED",
      subjectType: "TX_INTENT",
      subjectId: input.txIntentId,
      toolCallId: input.subjectId,
      attemptCount: 0,
      leaseVersion: 0,
      leaseOwner: null,
      leaseExpiresAt: null
    });
    await expect(repositories.externalApprovalDeliveryRepository.getByOwner(owner, input.id)).resolves.toEqual(created);
    await expect(repositories.externalApprovalDeliveryRepository.getByOwner("other-owner", input.id)).resolves.toBeUndefined();
    await expect(repositories.externalApprovalDeliveryRepository.getByApproval(owner, input.approvalId)).resolves.toEqual(created);
  });

  it("resolves an exact create replay and rejects constraint and validation conflicts", async () => {
    const repository = repositories.externalApprovalDeliveryRepository;
    const input = deliveryInput();
    const first = await repository.createOrResolve(input);

    await expect(repository.createOrResolve(input)).resolves.toEqual(first);
    await expect(repository.createOrResolve({ ...input, id: "delivery-conflicting-unique-subject" }))
      .rejects.toThrow(/identity conflict/iu);
    await expect(repository.createOrResolve(deliveryInput("2030-01-01T00:01:00.000Z", "2")))
      .rejects.toThrow(/identity conflict/iu);
    await expect(repository.createOrResolve({ ...input, projectionJson: "not-json" }))
      .rejects.toThrow(/projection/iu);
  });

  it("bounds delivery work and covers missing, retry, reclaimed, and failed lifecycles", async () => {
    const repository = repositories.externalApprovalDeliveryRepository;
    await expect(repository.claim({
      ownerNyxUserId: owner,
      deliveryId: "missing-delivery",
      leaseOwner: "worker-missing",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    })).resolves.toEqual({ outcome: "NOT_FOUND" });
    for (const invalid of [
      { leaseOwner: "", ownerNyxUserId: owner, leaseExpiresAt: "2030-01-01T00:00:10.000Z" },
      { leaseOwner: "worker", ownerNyxUserId: "", leaseExpiresAt: "2030-01-01T00:00:10.000Z" },
      { leaseOwner: "worker", ownerNyxUserId: owner, leaseExpiresAt: "2030-01-01T00:00:00.000Z" }
    ]) {
      await expect(repository.claim({
        ...invalid,
        deliveryId: "missing-delivery",
        now: "2030-01-01T00:00:00.000Z"
      })).rejects.toThrow(/lease/iu);
    }

    const input = deliveryInput();
    await repository.create(input);
    await expect(repository.listWork({ limit: 0 })).resolves.toHaveLength(1);
    await expect(repository.listWork({ now: "2030-01-01T00:00:00.000Z", limit: 1_000 })).resolves.toHaveLength(1);
    const first = await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "worker-retry",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (first.outcome !== "CLAIMED") throw new Error("retry worker did not claim delivery");
    await expect(repository.markRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "worker-retry",
      leaseVersion: first.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:20.000Z",
      errorCode: "unsafe error",
      checkedAt: "2030-01-01T00:00:01.000Z"
    })).rejects.toThrow(/error code/iu);
    await expect(repository.markRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "worker-retry",
      leaseVersion: first.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:20.000Z",
      errorCode: "PROVIDER_TIMEOUT",
      httpStatus: 99,
      checkedAt: "2030-01-01T00:00:01.000Z"
    })).rejects.toThrow(/HTTP status/iu);
    const retried = await repository.markRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "worker-retry",
      leaseVersion: first.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:20.000Z",
      errorCode: "PROVIDER_TIMEOUT",
      checkedAt: "2030-01-01T00:00:01.000Z"
    });
    expect(retried).toMatchObject({ status: "RETRY_WAIT", lastHttpStatus: null });
    await expect(repository.listWork({ now: "2030-01-01T00:00:19.000Z", limit: 10 })).resolves.toEqual([]);
    await expect(repository.listWork({ now: "2030-01-01T00:00:20.000Z", limit: 10 })).resolves.toHaveLength(1);

    const reclaimed = await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "worker-failed",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: "2030-01-01T00:00:20.000Z"
    });
    if (reclaimed.outcome !== "CLAIMED") throw new Error("failed worker did not reclaim delivery");
    await expect(repository.markFailed({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "worker-failed",
      leaseVersion: reclaimed.delivery.leaseVersion,
      errorCode: "FAILED_TERMINAL",
      httpStatus: null,
      checkedAt: "2030-01-01T00:00:21.000Z"
    })).resolves.toMatchObject({ status: "FAILED_TERMINAL", leaseOwner: null });
  });

  it("reports identifier-free readiness counts across all pending delivery states after restart", async () => {
    const repository = repositories.externalApprovalDeliveryRepository;
    const queued = await createReadinessDelivery("readiness-queued");
    const claimed = await createReadinessDelivery("readiness-claimed");
    const retry = await createReadinessDelivery("readiness-retry");
    const ambiguous = await createReadinessDelivery("readiness-ambiguous");
    const delivered = await createReadinessDelivery("readiness-delivered");

    await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: claimed.id,
      leaseOwner: "readiness-claimed-worker",
      leaseExpiresAt: "2035-01-01T00:00:00.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    const retryClaim = await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: retry.id,
      leaseOwner: "readiness-retry-worker",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (retryClaim.outcome !== "CLAIMED") throw new Error("readiness retry claim did not win");
    await repository.markRetry({
      ownerNyxUserId: owner,
      deliveryId: retry.id,
      leaseOwner: "readiness-retry-worker",
      leaseVersion: retryClaim.delivery.leaseVersion,
      nextAttemptAt: "2040-01-01T00:00:00.000Z",
      errorCode: "PROVIDER_TIMEOUT",
      checkedAt: "2030-01-01T00:00:01.000Z"
    });
    const ambiguousClaim = await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: ambiguous.id,
      leaseOwner: "readiness-ambiguous-worker",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (ambiguousClaim.outcome !== "CLAIMED") throw new Error("readiness ambiguous claim did not win");
    await repository.markAmbiguous({
      ownerNyxUserId: owner,
      deliveryId: ambiguous.id,
      leaseOwner: "readiness-ambiguous-worker",
      leaseVersion: ambiguousClaim.delivery.leaseVersion,
      errorCode: "UNCERTAIN_EXTERNAL_CREATE",
      checkedAt: "2030-01-01T00:00:01.000Z"
    });
    const deliveredClaim = await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: delivered.id,
      leaseOwner: "readiness-delivered-worker",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (deliveredClaim.outcome !== "CLAIMED") throw new Error("readiness delivered claim did not win");
    await repository.markDelivered({
      ownerNyxUserId: owner,
      deliveryId: delivered.id,
      leaseOwner: "readiness-delivered-worker",
      leaseVersion: deliveredClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-readiness-delivered",
      externalExpiresAt: "2035-01-01T00:00:00.000Z",
      checkedAt: "2030-01-01T00:00:01.000Z"
    });

    const expected = { queued: 2, retry: 1, ambiguous: 1 };
    const first = await repository.getReadinessSnapshot();
    expect(first).toEqual(expected);
    expect(Object.keys(first).sort()).toEqual(["ambiguous", "queued", "retry"]);

    await closeDatabaseClient(db);
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite") });
    repositories = createSqliteRepositoryBundle(db);
    await expect(repositories.externalApprovalDeliveryRepository.getReadinessSnapshot()).resolves.toEqual(expected);
    await expect(repositories.externalApprovalDeliveryRepository.getByOwner(owner, queued.id)).resolves.toBeDefined();
  });

  it("requires exact pending decision correlation and fences concurrent decision claims", async () => {
    const repository = repositories.externalApprovalDeliveryRepository;
    await expect(repository.claimDecision({
      ownerNyxUserId: owner,
      deliveryId: "missing-delivery",
      leaseOwner: "poller",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    })).resolves.toEqual({ outcome: "NOT_FOUND" });

    const input = deliveryInput();
    await repository.create(input);
    const deliveryClaim = await repository.claim({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "delivery-worker",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("delivery claim did not win");
    const delivered = await repository.markDelivered({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-decision-exact",
      externalExpiresAt: "2030-01-01T00:01:00.000Z",
      checkedAt: "2030-01-01T00:00:01.000Z"
    });
    await expect(repository.listDecisionWork({ limit: 0 })).resolves.toHaveLength(1);
    const decisionClaim = await repository.claimDecision({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "decision-worker",
      leaseExpiresAt: "2030-01-01T00:00:20.000Z",
      now: "2030-01-01T00:00:02.000Z"
    });
    if (decisionClaim.outcome !== "CLAIMED") throw new Error("decision claim did not win");
    await expect(repository.claimDecision({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "other-poller",
      leaseExpiresAt: "2030-01-01T00:00:20.000Z",
      now: "2030-01-01T00:00:02.000Z"
    })).resolves.toMatchObject({ outcome: "CONTENDED" });

    const decisionInput = {
      ownerNyxUserId: owner,
      deliveryId: input.id,
      decision: "REJECTED" as const,
      decidedAt: "2030-01-01T00:00:03.000Z",
      checkedAt: "2030-01-01T00:00:03.000Z",
      leaseOwner: "decision-worker",
      leaseVersion: decisionClaim.delivery.leaseVersion,
      nyxRequestId: delivered.nyxRequestId ?? "",
      subjectId: delivered.subjectId,
      authorizationHash: delivered.authorizationHash,
      toolName: delivered.toolName,
      toolCallId: delivered.toolCallId
    };
    for (const mismatch of [
      { nyxRequestId: "wrong-request" },
      { subjectId: "wrong-subject" },
      { authorizationHash: "f".repeat(64) },
      { toolName: "wrong.tool" },
      { toolCallId: "wrong-call" }
    ]) {
      await expect(repository.applyDecision({ ...decisionInput, ...mismatch })).rejects.toThrow(/correlation/iu);
    }
    await expect(repository.applyDecision(decisionInput)).resolves.toMatchObject({
      externalDecision: "REJECTED",
      externalDecisionChannel: "unknown",
      leaseOwner: null
    });
    await expect(repository.applyDecision(decisionInput)).rejects.toThrow(/not pending/iu);
  });

  it("surfaces insert and compare-and-set persistence anomalies", async () => {
    const input = deliveryInput();
    const disappearingInsert = createExternalApprovalDeliveryRepository(proxyRun(async (sql, params) => {
      const result = await db.run(sql, params);
      if (sql.includes("INSERT INTO external_approval_deliveries")) {
        await db.run("DELETE FROM external_approval_deliveries WHERE id = ?", [input.id]);
      }
      return result;
    }));
    await expect(disappearingInsert.create(input)).rejects.toThrow(/did not return/iu);

    await repositories.externalApprovalDeliveryRepository.create(input);
    const claim = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "cas-worker",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (claim.outcome !== "CLAIMED") throw new Error("CAS worker did not claim delivery");
    const lostCas = createExternalApprovalDeliveryRepository(proxyRun(async (sql, params) => {
      if (sql.startsWith("UPDATE external_approval_deliveries SET")) return { changes: 0 };
      return await db.run(sql, params);
    }));
    await expect(lostCas.markRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "cas-worker",
      leaseVersion: claim.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:20.000Z",
      errorCode: "CAS_LOST",
      checkedAt: "2030-01-01T00:00:01.000Z"
    })).rejects.toThrow(/transition lost/iu);

    const disappearingTransition = createExternalApprovalDeliveryRepository(proxyRun(async (sql, params) => {
      const result = await db.run(sql, params);
      if (sql.startsWith("UPDATE external_approval_deliveries SET")) {
        await db.run("DELETE FROM external_approval_deliveries WHERE id = ?", [input.id]);
      }
      return result;
    }));
    await expect(disappearingTransition.markRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "cas-worker",
      leaseVersion: claim.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:20.000Z",
      errorCode: "ROW_DISAPPEARED",
      checkedAt: "2030-01-01T00:00:01.000Z"
    })).rejects.toThrow(/disappeared/iu);
  });

  it("allows exactly one claimant, reclaims stale leases, and increments attempts once", async () => {
    const input = deliveryInput();
    await repositories.externalApprovalDeliveryRepository.create(input);
    const [first, second] = await Promise.all([
      repositories.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "worker-a", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:00.000Z" }),
      repositories.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "worker-b", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:00.000Z" })
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(["CLAIMED", "CONTENDED"]);
    const winner = first.outcome === "CLAIMED" ? first : second;
    expect(winner.delivery).toBeDefined();
    if (!winner.delivery) throw new Error("claim winner did not return a delivery");
    expect(winner.delivery.attemptCount).toBe(1);
    expect(winner.delivery.leaseVersion).toBe(1);
    const reclaimed = await repositories.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "worker-c", leaseExpiresAt: "2030-01-01T00:00:20.000Z", now: "2030-01-01T00:00:11.000Z" });
    expect(reclaimed).toMatchObject({ outcome: "CLAIMED", delivery: { leaseVersion: 2 } });
    await expect(repositories.externalApprovalDeliveryRepository.markRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: winner.delivery.leaseOwner ?? "",
      leaseVersion: winner.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:30.000Z",
      errorCode: "STALE_WORKER",
      checkedAt: "2030-01-01T00:00:12.000Z"
    })).rejects.toThrow(/lease/iu);
  });

  it("leases delivered pending decisions across restart and fences stale pollers", async () => {
    const input = deliveryInput();
    await repositories.externalApprovalDeliveryRepository.create(input);
    const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "delivery-worker",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("delivery claim did not win");
    await repositories.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-request-1",
      externalExpiresAt: "2030-01-01T00:01:00.000Z",
      checkedAt: "2030-01-01T00:00:01.000Z"
    });

    await closeDatabaseClient(db);
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite") });
    repositories = createSqliteRepositoryBundle(db);
    await expect(repositories.externalApprovalDeliveryRepository.listDecisionWork({
      now: "2030-01-01T00:00:02.000Z",
      limit: 10
    })).resolves.toMatchObject([{ id: input.id, status: "DELIVERED", externalDecision: "PENDING" }]);

    const [first, second] = await Promise.all([
      repositories.externalApprovalDeliveryRepository.claimDecision({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "poller-a", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:02.000Z" }),
      repositories.externalApprovalDeliveryRepository.claimDecision({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "poller-b", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:02.000Z" })
    ]);
    expect([first.outcome, second.outcome].sort()).toEqual(["CLAIMED", "CONTENDED"]);
    const firstWinner = first.outcome === "CLAIMED" ? first.delivery : second.outcome === "CLAIMED" ? second.delivery : undefined;
    if (!firstWinner) throw new Error("decision claim did not win");
    await expect(repositories.externalApprovalDeliveryRepository.claimDecisionForSend({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "send-during-active-poll",
      leaseExpiresAt: "2030-01-01T00:00:12.000Z",
      now: "2030-01-01T00:00:02.000Z"
    })).resolves.toMatchObject({
      outcome: "CONTENDED",
      delivery: { leaseOwner: firstWinner.leaseOwner, leaseVersion: firstWinner.leaseVersion }
    });
    await expect(repositories.externalApprovalDeliveryRepository.claimDecisionForSend({
      ownerNyxUserId: "wrong-owner",
      deliveryId: input.id,
      leaseOwner: "wrong-owner-send",
      leaseExpiresAt: "2030-01-01T00:00:12.000Z",
      now: "2030-01-01T00:00:02.000Z"
    })).resolves.toEqual({ outcome: "NOT_FOUND" });
    const reclaimed = await repositories.externalApprovalDeliveryRepository.claimDecision({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "poller-c",
      leaseExpiresAt: "2030-01-01T00:00:20.000Z",
      now: "2030-01-01T00:00:11.000Z"
    });
    if (reclaimed.outcome !== "CLAIMED") throw new Error("stale decision lease was not reclaimed");
    expect(reclaimed.delivery.leaseVersion).toBe(firstWinner.leaseVersion + 1);

    await expect(repositories.externalApprovalDeliveryRepository.markDecisionRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: firstWinner.leaseOwner ?? "",
      leaseVersion: firstWinner.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:30.000Z",
      errorCode: "STALE_POLL",
      checkedAt: "2030-01-01T00:00:12.000Z"
    })).rejects.toThrow(/lease/iu);

    const retried = await repositories.externalApprovalDeliveryRepository.markDecisionRetry({
      ownerNyxUserId: owner,
      deliveryId: input.id,
      leaseOwner: "poller-c",
      leaseVersion: reclaimed.delivery.leaseVersion,
      nextAttemptAt: "2030-01-01T00:00:30.000Z",
      errorCode: "PROVIDER_TIMEOUT",
      httpStatus: 503,
      checkedAt: "2030-01-01T00:00:12.000Z"
    });
    expect(retried).toMatchObject({ status: "DELIVERED", externalDecision: "PENDING", leaseOwner: null, lastErrorCode: "PROVIDER_TIMEOUT" });
    await expect(repositories.externalApprovalDeliveryRepository.listDecisionWork({
      now: "2030-01-01T00:00:13.000Z",
      limit: 10
    })).resolves.toEqual([]);

    const [sendClaim, competingSendClaim] = await Promise.all([
      repositories.externalApprovalDeliveryRepository.claimDecisionForSend({
        ownerNyxUserId: owner,
        deliveryId: input.id,
        leaseOwner: "send-refresh-a",
        leaseExpiresAt: "2030-01-01T00:00:25.000Z",
        now: "2030-01-01T00:00:13.000Z"
      }),
      repositories.externalApprovalDeliveryRepository.claimDecisionForSend({
        ownerNyxUserId: owner,
        deliveryId: input.id,
        leaseOwner: "send-refresh-b",
        leaseExpiresAt: "2030-01-01T00:00:25.000Z",
        now: "2030-01-01T00:00:13.000Z"
      })
    ]);
    expect([sendClaim.outcome, competingSendClaim.outcome].sort()).toEqual(["CLAIMED", "CONTENDED"]);
    const sendWinner = sendClaim.outcome === "CLAIMED" ? sendClaim.delivery : competingSendClaim.outcome === "CLAIMED" ? competingSendClaim.delivery : undefined;
    expect(sendWinner).toMatchObject({
      status: "DELIVERED",
      externalDecision: "PENDING",
      nextAttemptAt: "2030-01-01T00:00:30.000Z",
      leaseOwner: expect.stringMatching(/^send-refresh-[ab]$/u),
      leaseVersion: reclaimed.delivery.leaseVersion + 1,
      attemptCount: reclaimed.delivery.attemptCount + 1
    });
    await expect(repositories.externalApprovalDeliveryRepository.listDecisionWork({ now: "2030-01-01T00:00:29.000Z", limit: 10 })).resolves.toEqual([]);
    await expect(repositories.externalApprovalDeliveryRepository.listDecisionWork({ now: "2030-01-01T00:00:30.000Z", limit: 10 })).resolves.toHaveLength(1);
  });

  it("quarantines ambiguous evidence and stores only sanitized error metadata", async () => {
    const input = deliveryInput();
    await repositories.externalApprovalDeliveryRepository.create(input);
    const claim = await repositories.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "worker-a", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:00.000Z" });
    if (claim.outcome !== "CLAIMED") throw new Error("claim did not win");
    const ambiguous = await repositories.externalApprovalDeliveryRepository.markAmbiguous({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "worker-a", leaseVersion: claim.delivery.leaseVersion, errorCode: "UNCERTAIN_EXTERNAL_CREATE", httpStatus: 502, checkedAt: "2030-01-01T00:00:01.000Z" });
    expect(ambiguous.status).toBe("AMBIGUOUS");
    expect(ambiguous.lastErrorCode).toBe("UNCERTAIN_EXTERNAL_CREATE");
    expect(ambiguous).not.toHaveProperty("rawBody");
    await expect(repositories.externalApprovalDeliveryRepository.markDelivered({ ownerNyxUserId: owner, deliveryId: input.id, leaseOwner: "worker-a", leaseVersion: claim.delivery.leaseVersion, nyxRequestId: "request-after-ambiguity", externalExpiresAt: "2030-01-01T00:01:00.000Z", checkedAt: "2030-01-01T00:00:02.000Z" })).rejects.toThrow();
  });

  it("rejects drift, malformed hashes, half leases, and boundary expiry", () => {
    const valid = deliveryRecord();
    expect(() => assertExternalApprovalDelivery({ ...valid, toolCallId: "different-subject" })).toThrow();
    expect(() => assertExternalApprovalDelivery({ ...valid, projectionHash: "not-a-sha" })).toThrow();
    expect(() => assertExternalApprovalDelivery({ ...valid, attemptCount: -1 })).toThrow();
    expect(() => assertExternalApprovalDelivery({ ...valid, leaseVersion: -1 })).toThrow();
    expect(() => assertExternalApprovalDelivery({ ...valid, leaseOwner: "worker-a", leaseExpiresAt: null })).toThrow();
    expect(computeEffectiveApprovalExpiry("2030-01-01T00:00:00.000Z", "2030-01-01T00:00:01.000Z")).toBe("2030-01-01T00:00:00.000Z");
  });

  it("recomputes canonical projection evidence and rejects mutable create state", async () => {
    const input = deliveryInput();
    const projection = JSON.parse(input.projectionJson) as Record<string, unknown>;
    const nonCanonical = JSON.stringify(projection, null, 2);
    const secretProjection = JSON.stringify({
      ...projection,
      details: { ...(projection.details as Record<string, unknown>), privateKey: "synthetic-secret" }
    });

    await expect(repositories.externalApprovalDeliveryRepository.create({
      ...input,
      projectionJson: nonCanonical
    })).rejects.toThrow(/projection/iu);
    await expect(repositories.externalApprovalDeliveryRepository.create({
      ...input,
      projectionHash: "f".repeat(64)
    })).rejects.toThrow(/projection|authorization/iu);
    await expect(repositories.externalApprovalDeliveryRepository.create({
      ...input,
      projectionJson: secretProjection
    })).rejects.toThrow(/projection/iu);
    await expect(repositories.externalApprovalDeliveryRepository.create({
      ...input,
      toolName: "aelf.contract.write"
    })).rejects.toThrow(/projection/iu);
    await expect(repositories.externalApprovalDeliveryRepository.create({
      ...input,
      status: "DELIVERED"
    } as unknown as CreateExternalApprovalDeliveryInput)).rejects.toThrow(/create state/iu);
    await expect(repositories.externalApprovalDeliveryRepository.create({
      ...input,
      nyxRequestId: "caller-controlled-request"
    } as unknown as CreateExternalApprovalDeliveryInput)).rejects.toThrow(/create state/iu);
  });

  it("requires pending parent state and the same effective local expiry", async () => {
    const input = deliveryInput();
    await db.run("UPDATE approval_events SET status = 'APPROVED' WHERE id = ?", [input.approvalId]);
    await expect(repositories.externalApprovalDeliveryRepository.create(input)).rejects.toThrow(/binding/iu);

    await db.run("UPDATE approval_events SET status = 'PENDING' WHERE id = ?", [input.approvalId]);
    await expect(repositories.externalApprovalDeliveryRepository.create(
      deliveryInput("2030-01-01T00:00:59.000Z")
    )).rejects.toThrow(/binding/iu);

    await db.run("UPDATE tx_intents SET status = 'APPROVED' WHERE id = ?", [input.txIntentId]);
    await expect(repositories.externalApprovalDeliveryRepository.create(input)).rejects.toThrow(/binding/iu);
  });

  it("enforces the raw SQLite delivery constraint matrix and tx-intent uniqueness", async () => {
    const input = deliveryInput();
    await repositories.externalApprovalDeliveryRepository.create(input);
    const rejectedUpdates = [
      ["authorization_hash", `a${"z".repeat(63)}`],
      ["payload_hash", `a${"z".repeat(63)}`],
      ["projection_hash", `a${"z".repeat(63)}`],
      ["projection_json", "\u754c".repeat(3_000)],
      ["projection_version", 2],
      ["attempt_count", -1],
      ["lease_version", -1],
      ["lease_owner", "half-lease"],
      ["status", "UNKNOWN"],
      ["external_decision", "UNKNOWN"],
      ["external_decision_channel", "email"],
      ["last_http_status", 99],
      ["last_http_status", 600],
      ["last_error_code", "lowercase-error"],
      ["tool_call_id", "different-subject"]
    ] as const;
    for (const [column, value] of rejectedUpdates) {
      await expect(db.run(
        `UPDATE external_approval_deliveries SET ${column} = ? WHERE id = ?`,
        [value, input.id]
      )).rejects.toThrow();
    }
    await expect(db.run(
      `UPDATE external_approval_deliveries
          SET status = 'DELIVERED', nyx_request_id = NULL, external_expires_at = NULL
        WHERE id = ?`,
      [input.id]
    )).rejects.toThrow();
    await expect(db.run(
      `UPDATE external_approval_deliveries
          SET external_decision = 'REJECTED', external_decided_at = NULL
        WHERE id = ?`,
      [input.id]
    )).rejects.toThrow();
    await expect(db.run(
      `UPDATE external_approval_deliveries
          SET external_decision = 'REJECTED', external_decided_at = updated_at
        WHERE id = ?`,
      [input.id]
    )).rejects.toThrow();

    const indexes = await db.all<Array<{ name: string; unique: number }>>(
      "PRAGMA index_list(external_approval_deliveries)"
    );
    const uniqueColumnSets = await Promise.all(indexes
      .filter((index) => index.unique === 1)
      .map(async (index) => (await db.all<Array<{ name: string }>>(
        `PRAGMA index_info(${JSON.stringify(index.name)})`
      )).map((column) => column.name)));
    expect(uniqueColumnSets).toContainEqual(["tx_intent_id"]);
  });

  it("fails closed across malformed delivery metadata and invalid state transitions", () => {
    const valid = deliveryRecord();
    const projection = JSON.parse(valid.projectionJson) as Record<string, unknown>;
    expect(() => assertExternalApprovalDelivery({ ...valid, id: "" })).toThrow(/identity/iu);
    expect(() => assertExternalApprovalDelivery({
      ...valid,
      projectionJson: "x".repeat(8_193)
    })).toThrow(/projection/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, projectionJson: "[]" })).toThrow(/projection evidence/iu);
    expect(() => assertExternalApprovalDelivery({
      ...valid,
      projectionJson: JSON.stringify({ ...projection, chainId: "OTHER" })
    })).toThrow(/projection evidence/iu);
    expect(() => assertExternalApprovalDelivery({
      ...valid,
      projectionJson: JSON.stringify({ ...projection, details: null })
    })).toThrow(/projection evidence/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, attemptCount: 1.5 })).toThrow(/attempt count/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, leaseVersion: 1.5 })).toThrow(/lease version/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, externalDecision: "UNKNOWN" as never })).toThrow(/decision is invalid/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, externalDecisionChannel: "email" as never })).toThrow(/channel/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, status: "DELIVERED" })).toThrow(/external correlation/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, status: "AMBIGUOUS", externalDecision: "APPROVED" })).toThrow(/ambiguous/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, externalDecidedAt: valid.updatedAt })).toThrow(/decision timestamp/iu);
    expect(() => assertExternalApprovalDelivery({
      ...valid,
      externalDecision: "REJECTED",
      externalDecidedAt: valid.updatedAt
    })).toThrow(/terminal decision state/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, localExpiresAt: "not-a-date" })).toThrow(/timestamp/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, lastHttpStatus: 99 })).toThrow(/HTTP status/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, lastHttpStatus: 600 })).toThrow(/HTTP status/iu);
    expect(() => assertExternalApprovalDelivery({ ...valid, lastErrorCode: "unsafe error" })).toThrow(/error code/iu);
    expect(() => computeEffectiveApprovalExpiry("not-a-date")).toThrow(/expiry/iu);
    expect(() => computeEffectiveApprovalExpiry("2030-01-01T00:00:00.000Z", "not-a-date")).toThrow(/expiry/iu);
    expect(() => assertExternalApprovalTransition("DELIVERED", "CLAIMED")).toThrow(/transition/iu);
    expect(() => assertExternalApprovalTransition("QUEUED", "CLAIMED")).not.toThrow();
    expect(() => assertExternalApprovalTransition("QUEUED", "QUEUED")).not.toThrow();
  });
});

function deliveryInput(
  expiresAt = "2030-01-01T00:01:00.000Z",
  humanAmount = "1",
  suffix = "1"
): CreateExternalApprovalDeliveryInput {
  const intentId = `intent-external-${suffix}`;
  const approvalId = `approval-external-${suffix}`;
  const context = {
    ownerNyxUserId: owner,
    approvalId,
    subject: {
      kind: "TX_INTENT" as const,
      subjectId: intentId,
      prepareId: intentId,
      authorizationHash: "0".repeat(64)
    },
    operation: "TRANSFER" as const,
    chainId: "AELF" as const,
    riskLevel: "HIGH" as const,
    expiresAt,
    payloadHash,
    projectionEvidence: {
      from: "EXTERNALFROM",
      to: "ELF_EXTERNALDEST_AELF",
      symbol: "ELF",
      humanAmount,
      estimatedFee: "0.01"
    }
  };
  const authorizationHash = createApprovalAuthorizationHash(context);
  const projection = createApprovalDeliveryProjection({
    ...context,
    subject: { ...context.subject, authorizationHash }
  });
  return {
    id: `delivery-external-${suffix}`,
    approvalId,
    txIntentId: intentId,
    ownerNyxUserId: owner,
    provider: "NYXID",
    subjectType: "TX_INTENT",
    subjectId: intentId,
    authorizationHash,
    operation: "TRANSFER",
    payloadHash,
    projectionVersion: 1,
    projectionJson: projection.arguments,
    projectionHash: projection.projectionHash,
    toolName: projection.toolName,
    toolCallId: projection.toolCallId,
    localExpiresAt: expiresAt,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  };
}

async function createReadinessDelivery(suffix: string): Promise<ExternalApprovalDelivery> {
  const input = deliveryInput("2035-01-01T00:00:00.000Z", "1", suffix);
  await db.run(
    `INSERT INTO tx_intents (
       id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
       idempotency_key, status, risk_level, expires_at, created_at, updated_at
     ) VALUES (?, ?, 'wallet-external', 'TRANSFER', 'AELF', 'EXTERNALFROM', ?, ?,
               'PENDING_APPROVAL', 'HIGH', ?, ?, ?)`,
    [
      input.txIntentId,
      owner,
      payloadHash,
      `readiness-key-${suffix}`,
      input.localExpiresAt,
      input.createdAt,
      input.updatedAt
    ]
  );
  await db.run(
    `INSERT INTO approval_events (
       id, tx_intent_id, approver_nyx_user_id, provider, channel, status, expires_at, created_at
     ) VALUES (?, ?, ?, 'NYXID', 'NYXID', 'PENDING', ?, ?)`,
    [input.approvalId, input.txIntentId, owner, input.localExpiresAt, input.createdAt]
  );
  return await repositories.externalApprovalDeliveryRepository.create(input);
}

function proxyRun(
  run: (sql: string, params?: readonly unknown[]) => Promise<{ changes?: number }>
): SqliteDatabase {
  return new Proxy(db, {
    get(target, property, receiver) {
      if (property === "run") return run;
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

function deliveryRecord(): ExternalApprovalDelivery {
  return {
    ...deliveryInput(),
    status: "QUEUED",
    nyxRequestId: null,
    externalExpiresAt: null,
    externalDecision: "PENDING",
    externalDecisionChannel: "unknown",
    externalDecidedAt: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    leaseVersion: 0,
    attemptCount: 0,
    nextAttemptAt: null,
    lastErrorCode: null,
    lastHttpStatus: null,
    lastCheckedAt: null
  };
}
