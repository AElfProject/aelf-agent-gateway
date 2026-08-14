import crypto from "node:crypto";
import { DataType, newDb } from "pg-mem";
import { describe, expect, it } from "vitest";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import {
  closeDatabaseClient,
  createDatabaseClient,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { migrateDatabase, migratePostgresDatabase } from "../../src/db/migrate.js";
import {
  postgresMigrationLedgerStatement,
  postgresV030SchemaMigrationStatements,
  postgresV031ExternalApprovalMigrationStatements,
  postgresV032ExternalApprovalFencingMigrationStatements
} from "../../src/db/schema.js";
import {
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection,
  computeApprovalAuthorizationHash
} from "../../src/domain/approval-projection.js";
import {
  createPostgresClient,
  createPostgresGatewayUnitOfWork,
  createPostgresRepositoryBundle,
  type PostgresQueryClient,
  type PostgresQueryResult
} from "../../src/db/postgres-client.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";

const requirePostgres = process.env.GATEWAY_REQUIRE_POSTGRES_TESTS === "true";
const testRealPostgres = requirePostgres ? it : it.skip;

describe("Postgres external approval delivery parity", () => {
  it("runs the mandatory two-instance delivery and decision fencing gate", async () => {
    const [firstBundle, secondBundle] = await openPostgresTestBundles(2);
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const input = postgresAggregateInput(suffix);
      await firstBundle.walletRepository.create(input.wallet);
      const created = await firstBundle.unitOfWork.createIntentWithApproval(input);
      if (!created.delivery) throw new Error("Postgres NYXID delivery was not persisted");

      const [firstClaim, secondClaim] = await Promise.all([
        firstBundle.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-worker-a", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:00.000Z" }),
        secondBundle.externalApprovalDeliveryRepository.claim({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-worker-b", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:00.000Z" })
      ]);
      expect([firstClaim.outcome, secondClaim.outcome].sort()).toEqual(["CLAIMED", "CONTENDED"]);
      const deliveryWinner = firstClaim.outcome === "CLAIMED" ? { bundle: firstBundle, delivery: firstClaim.delivery } : secondClaim.outcome === "CLAIMED" ? { bundle: secondBundle, delivery: secondClaim.delivery } : undefined;
      if (!deliveryWinner) throw new Error("Postgres delivery claim did not win");
      await deliveryWinner.bundle.externalApprovalDeliveryRepository.markDelivered({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: deliveryWinner.delivery.leaseOwner ?? "", leaseVersion: deliveryWinner.delivery.leaseVersion, nyxRequestId: `nyx-${suffix}`, externalExpiresAt: "2030-01-01T00:01:00.000Z", checkedAt: "2030-01-01T00:00:01.000Z" });

      const work = await secondBundle.externalApprovalDeliveryRepository.listDecisionWork({ now: "2030-01-01T00:00:02.000Z", limit: 100 });
      expect(work.some((delivery) => delivery.id === created.delivery?.id)).toBe(true);
      const [firstPoll, secondPoll] = await Promise.all([
        firstBundle.externalApprovalDeliveryRepository.claimDecision({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-poller-a", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:02.000Z" }),
        secondBundle.externalApprovalDeliveryRepository.claimDecision({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-poller-b", leaseExpiresAt: "2030-01-01T00:00:10.000Z", now: "2030-01-01T00:00:02.000Z" })
      ]);
      expect([firstPoll.outcome, secondPoll.outcome].sort()).toEqual(["CLAIMED", "CONTENDED"]);
      const firstPollWinner = firstPoll.outcome === "CLAIMED" ? firstPoll.delivery : secondPoll.outcome === "CLAIMED" ? secondPoll.delivery : undefined;
      if (!firstPollWinner) throw new Error("Postgres decision claim did not win");
      await expect(firstBundle.externalApprovalDeliveryRepository.claimDecisionForSend({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-send-active", leaseExpiresAt: "2030-01-01T00:00:12.000Z", now: "2030-01-01T00:00:02.000Z" })).resolves.toMatchObject({ outcome: "CONTENDED", delivery: { leaseOwner: firstPollWinner.leaseOwner, leaseVersion: firstPollWinner.leaseVersion } });
      await expect(firstBundle.externalApprovalDeliveryRepository.claimDecisionForSend({ ownerNyxUserId: "wrong-owner", deliveryId: created.delivery.id, leaseOwner: "postgres-send-wrong-owner", leaseExpiresAt: "2030-01-01T00:00:12.000Z", now: "2030-01-01T00:00:02.000Z" })).resolves.toEqual({ outcome: "NOT_FOUND" });
      const reclaimed = await secondBundle.externalApprovalDeliveryRepository.claimDecision({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-poller-c", leaseExpiresAt: "2030-01-01T00:00:20.000Z", now: "2030-01-01T00:00:11.000Z" });
      if (reclaimed.outcome !== "CLAIMED") throw new Error("Postgres stale poll lease was not reclaimed");
      await expect(firstBundle.externalApprovalDeliveryRepository.markDecisionRetry({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: firstPollWinner.leaseOwner ?? "", leaseVersion: firstPollWinner.leaseVersion, nextAttemptAt: "2030-01-01T00:00:30.000Z", errorCode: "STALE_POLL", checkedAt: "2030-01-01T00:00:12.000Z" })).rejects.toThrow(/lease/iu);
      await expect(secondBundle.externalApprovalDeliveryRepository.markDecisionRetry({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-poller-c", leaseVersion: reclaimed.delivery.leaseVersion, nextAttemptAt: "2030-01-01T00:00:30.000Z", errorCode: "unsafe error", checkedAt: "2030-01-01T00:00:12.000Z" })).rejects.toThrow(/error code/iu);
      await expect(secondBundle.externalApprovalDeliveryRepository.markDecisionRetry({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-poller-c", leaseVersion: reclaimed.delivery.leaseVersion, nextAttemptAt: "2030-01-01T00:00:30.000Z", errorCode: "PROVIDER_TIMEOUT", httpStatus: 99, checkedAt: "2030-01-01T00:00:12.000Z" })).rejects.toThrow(/HTTP status/iu);

      await secondBundle.externalApprovalDeliveryRepository.markDecisionRetry({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-poller-c", leaseVersion: reclaimed.delivery.leaseVersion, nextAttemptAt: "2030-01-01T00:00:30.000Z", errorCode: "PROVIDER_TIMEOUT", httpStatus: 503, checkedAt: "2030-01-01T00:00:12.000Z" });
      const [firstSendRefresh, secondSendRefresh] = await Promise.all([
        firstBundle.externalApprovalDeliveryRepository.claimDecisionForSend({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-send-a", leaseExpiresAt: "2030-01-01T00:00:25.000Z", now: "2030-01-01T00:00:13.000Z" }),
        secondBundle.externalApprovalDeliveryRepository.claimDecisionForSend({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, leaseOwner: "postgres-send-b", leaseExpiresAt: "2030-01-01T00:00:25.000Z", now: "2030-01-01T00:00:13.000Z" })
      ]);
      expect([firstSendRefresh.outcome, secondSendRefresh.outcome].sort()).toEqual(["CLAIMED", "CONTENDED"]);
      const sendWinner = firstSendRefresh.outcome === "CLAIMED" ? { bundle: firstBundle, delivery: firstSendRefresh.delivery } : secondSendRefresh.outcome === "CLAIMED" ? { bundle: secondBundle, delivery: secondSendRefresh.delivery } : undefined;
      if (!sendWinner) throw new Error("Postgres send refresh claim did not win");
      expect(sendWinner.delivery).toMatchObject({
        leaseOwner: expect.stringMatching(/^postgres-send-[ab]$/u),
        leaseVersion: reclaimed.delivery.leaseVersion + 1,
        attemptCount: reclaimed.delivery.attemptCount + 1
      });

      const applied = await sendWinner.bundle.unitOfWork.applyExternalDecision({ ownerNyxUserId: input.intent.ownerNyxUserId, deliveryId: created.delivery.id, decision: "APPROVED", decidedAt: "2030-01-01T00:00:14.000Z", checkedAt: "2030-01-01T00:00:14.000Z", decisionChannel: "mobile", leaseOwner: sendWinner.delivery.leaseOwner ?? "", leaseVersion: sendWinner.delivery.leaseVersion, nyxRequestId: `nyx-${suffix}`, subjectId: created.delivery.subjectId, authorizationHash: created.delivery.authorizationHash, toolName: created.delivery.toolName, toolCallId: created.delivery.toolCallId });
      expect(applied).toMatchObject({ delivery: { externalDecision: "APPROVED", leaseOwner: null }, approval: { status: "APPROVED" }, intent: { status: "APPROVED" } });
    } finally {
      await secondBundle.close();
      await firstBundle.close();
    }
  });

  testRealPostgres("restores identifier-free readiness counts from a new Postgres bundle", async () => {
    let resources = await openPostgresTestResources(2);
    const runPrefix = `readiness-${crypto.randomUUID()}`;
    const ownerPrefix = `postgres-owner-${runPrefix}`;
    try {
      const firstRepository = resources.bundles[0]?.externalApprovalDeliveryRepository;
      const client = resources.clients[0];
      if (!firstRepository || !client) throw new Error("Postgres readiness resources were not created");
      const baseline = await firstRepository.getReadinessSnapshot();
      const suffixes = {
        queued: `${runPrefix}-queued`,
        claimed: `${runPrefix}-claimed`,
        retry: `${runPrefix}-retry`,
        ambiguous: `${runPrefix}-ambiguous`,
        delivered: `${runPrefix}-delivered`
      };
      for (const suffix of Object.values(suffixes)) {
        await seedRawPostgresParents(client, suffix);
        await insertRawPostgresDelivery(client, { suffix });
      }
      await client.query(
        `UPDATE external_approval_deliveries
            SET status = 'CLAIMED', lease_owner = 'readiness-worker',
                lease_expires_at = '2035-01-01T00:00:00.000Z', lease_version = 1,
                attempt_count = 1
          WHERE id = $1`,
        [`postgres-delivery-${suffixes.claimed}`]
      );
      await client.query(
        `UPDATE external_approval_deliveries
            SET status = 'RETRY_WAIT', next_attempt_at = '2040-01-01T00:00:00.000Z',
                last_error_code = 'PROVIDER_TIMEOUT'
          WHERE id = $1`,
        [`postgres-delivery-${suffixes.retry}`]
      );
      await client.query(
        `UPDATE external_approval_deliveries
            SET status = 'AMBIGUOUS', last_error_code = 'UNCERTAIN_EXTERNAL_CREATE'
          WHERE id = $1`,
        [`postgres-delivery-${suffixes.ambiguous}`]
      );
      await client.query(
        `UPDATE external_approval_deliveries
            SET status = 'DELIVERED', nyx_request_id = $1,
                external_expires_at = '2035-01-01T00:00:00.000Z'
          WHERE id = $2`,
        [`nyx-${runPrefix}`, `postgres-delivery-${suffixes.delivered}`]
      );

      const expected = {
        queued: baseline.queued + 2,
        retry: baseline.retry + 1,
        ambiguous: baseline.ambiguous + 1
      };
      const first = await firstRepository.getReadinessSnapshot();
      expect(first).toEqual(expected);
      expect(Object.keys(first).sort()).toEqual(["ambiguous", "queued", "retry"]);

      await closePostgresTestResources(resources);
      resources = { clients: [], bundles: [] };
      resources = await openPostgresTestResources(2);
      await expect(
        resources.bundles[1]?.externalApprovalDeliveryRepository.getReadinessSnapshot()
      ).resolves.toEqual(expected);
    } finally {
      const cleanupClient = resources.clients[0];
      if (cleanupClient) await cleanupPostgresRows(cleanupClient, `${ownerPrefix}%`);
      await closePostgresTestResources(resources);
    }
  });

  testRealPostgres("accepts an in-window Nyx approval after an expired-status grace race", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres expiry-grace resources were not created");
    const suffix = `expiry_grace_${crypto.randomUUID().replaceAll("-", "")}`;
    const externalExpiresAt = "2030-01-01T00:02:00.000Z";
    let nowMs = Date.parse("2030-01-01T00:02:30.000Z");
    let providerCallCount = 0;
    const session = {
      createApproval: async () => { throw new Error("Unexpected approval creation"); },
      listApprovalRequests: async () => [],
      getApprovalStatus: async () => {
        providerCallCount += 1;
        if (providerCallCount === 1) {
          return {
            status: "expired" as const,
            expiresAt: externalExpiresAt,
            decidedAt: null,
            decisionChannel: "unknown" as const
          };
        }
        if (providerCallCount === 2) {
          return {
            status: "approved" as const,
            expiresAt: externalExpiresAt,
            decidedAt: "2030-01-01T00:01:59.000Z",
            decisionChannel: "web" as const
          };
        }
        throw new Error("Unexpected approval status poll");
      }
    } as unknown as NyxApprovalSession;
    const service = new ApprovalDeliveryService({
      repository: bundle.externalApprovalDeliveryRepository,
      unitOfWork: bundle.unitOfWork,
      session,
      leaseOwner: "postgres-expiry-grace-worker",
      now: () => nowMs,
      jitter: () => 0,
      config: {
        baseRetryDelayMs: 1_000,
        maxRetryDelayMs: 8_000,
        recoveryPages: 2,
        recoveryPageSize: 10,
        expiryGraceMs: 120_000
      }
    });
    const readState = async () => await client.query<{
      deliveryDecision: string;
      deliveryChannel: string;
      deliveryDecidedAt: string | null;
      lastErrorCode: string | null;
      approvalStatus: string;
      intentStatus: string;
      dispatchCount: number;
    }>(
      `SELECT delivery.external_decision AS "deliveryDecision",
              delivery.external_decision_channel AS "deliveryChannel",
              delivery.external_decided_at AS "deliveryDecidedAt",
              delivery.last_error_code AS "lastErrorCode",
              approval.status AS "approvalStatus",
              intent.status AS "intentStatus",
              (SELECT COUNT(*)::integer FROM tx_dispatches dispatch
                WHERE dispatch.prepare_id = intent.id) AS "dispatchCount"
         FROM external_approval_deliveries delivery
         JOIN approval_events approval ON approval.id = delivery.approval_id
         JOIN tx_intents intent ON intent.id = delivery.tx_intent_id
        WHERE delivery.id = $1`,
      [`postgres-delivery-${suffix}`]
    );

    try {
      const staged = await stagePostgresDecision(bundle, suffix, externalExpiresAt, {
        localExpiresAt: "2030-01-01T00:05:00.000Z"
      });
      const firstClaim = await bundle.externalApprovalDeliveryRepository.claimDecision({
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        deliveryId: staged.delivery.id,
        leaseOwner: "postgres-expiry-grace-worker",
        leaseExpiresAt: "2030-01-01T00:02:45.000Z",
        now: "2030-01-01T00:02:30.000Z"
      });
      if (firstClaim.outcome !== "CLAIMED") throw new Error("Postgres grace poll claim did not win");
      await expect(service.processClaimedDecision(firstClaim.delivery)).resolves.toEqual({
        outcome: "RETRY_SCHEDULED",
        errorCode: "NYX_EXPIRY_GRACE"
      });
      expect((await readState()).rows).toEqual([{
        deliveryDecision: "PENDING",
        deliveryChannel: "unknown",
        deliveryDecidedAt: null,
        lastErrorCode: "NYX_EXPIRY_GRACE",
        approvalStatus: "PENDING",
        intentStatus: "PENDING_APPROVAL",
        dispatchCount: 0
      }]);

      nowMs = Date.parse("2030-01-01T00:02:40.000Z");
      const secondClaim = await bundle.externalApprovalDeliveryRepository.claimDecision({
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        deliveryId: staged.delivery.id,
        leaseOwner: "postgres-expiry-grace-worker",
        leaseExpiresAt: "2030-01-01T00:02:55.000Z",
        now: "2030-01-01T00:02:40.000Z"
      });
      if (secondClaim.outcome !== "CLAIMED") throw new Error("Postgres delayed approval claim did not win");
      await expect(service.processClaimedDecision(secondClaim.delivery)).resolves.toEqual({
        outcome: "APPROVED"
      });
      expect((await readState()).rows).toEqual([{
        deliveryDecision: "APPROVED",
        deliveryChannel: "web",
        deliveryDecidedAt: "2030-01-01T00:01:59.000Z",
        lastErrorCode: null,
        approvalStatus: "APPROVED",
        intentStatus: "APPROVED",
        dispatchCount: 0
      }]);
      expect(providerCallCount).toBe(2);
    } finally {
      service.dispose();
      await cleanupPostgresRows(client, `postgres-owner-${suffix}`);
      await closePostgresTestResources(resources);
    }
  });

  testRealPostgres("claims 1,000 real Postgres deliveries once with bounded cross-instance concurrency", async () => {
    const resources = await openPostgresTestResources(2);
    const runPrefix = `load-${crypto.randomUUID()}`;
    const ownerPrefix = `postgres-owner-${runPrefix}`;
    const fixtures = Array.from({ length: 1_000 }, (_, index) => {
      const suffix = `${runPrefix}-${index.toString().padStart(4, "0")}`;
      return {
        suffix,
        deliveryId: `postgres-delivery-${suffix}`,
        ownerNyxUserId: `postgres-owner-${suffix}`
      };
    });
    const startedAt = performance.now();
    try {
      const firstClient = resources.clients[0];
      const secondClient = resources.clients[1];
      const firstRepository = resources.bundles[0]?.externalApprovalDeliveryRepository;
      const secondRepository = resources.bundles[1]?.externalApprovalDeliveryRepository;
      if (!firstClient || !secondClient || !firstRepository || !secondRepository) {
        throw new Error("Postgres load resources were not created");
      }

      await mapWithConcurrency(fixtures, 4, async (fixture, index) => {
        const client = index % 2 === 0 ? firstClient : secondClient;
        await seedRawPostgresParents(client, fixture.suffix);
        await insertRawPostgresDelivery(client, { suffix: fixture.suffix });
      });

      const winners = new Set<string>();
      let activeClaims = 0;
      let maxObservedConcurrency = 0;
      for (let offset = 0; offset < fixtures.length; offset += 25) {
        const batch = fixtures.slice(offset, offset + 25);
        expect(batch).toHaveLength(25);
        const attempts = batch.flatMap((fixture) => [
          { fixture, repository: firstRepository, ownerNyxUserId: fixture.ownerNyxUserId, leaseOwner: "load-worker-a" },
          { fixture, repository: secondRepository, ownerNyxUserId: fixture.ownerNyxUserId, leaseOwner: "load-worker-b" },
          { fixture, repository: firstRepository, ownerNyxUserId: `wrong-${fixture.ownerNyxUserId}`, leaseOwner: "load-worker-unauthorized" }
        ]);
        const outcomes = await mapWithConcurrency(attempts, 4, async (attempt) => {
          activeClaims += 1;
          maxObservedConcurrency = Math.max(maxObservedConcurrency, activeClaims);
          try {
            return await attempt.repository.claim({
              ownerNyxUserId: attempt.ownerNyxUserId,
              deliveryId: attempt.fixture.deliveryId,
              leaseOwner: attempt.leaseOwner,
              leaseExpiresAt: "2035-01-01T00:00:00.000Z",
              now: "2030-01-01T00:00:00.000Z"
            });
          } finally {
            activeClaims -= 1;
          }
        });

        for (let index = 0; index < batch.length; index += 1) {
          const fixtureOutcomes = outcomes.slice(index * 3, index * 3 + 3);
          expect(fixtureOutcomes.map((outcome) => outcome.outcome).sort()).toEqual([
            "CLAIMED",
            "CONTENDED",
            "NOT_FOUND"
          ]);
          const winner = fixtureOutcomes.find((outcome) => outcome.outcome === "CLAIMED");
          if (winner?.delivery === undefined) throw new Error("Postgres load claim winner was missing");
          expect(winner.delivery.ownerNyxUserId).toBe(batch[index]?.ownerNyxUserId);
          winners.add(winner.delivery.id);
        }
      }

      const persisted = await firstClient.query<{
        total: number;
        uniqueDeliveries: number;
        claimed: number;
        singleAttempt: number;
        authorizedLeases: number;
        unauthorizedLeases: number;
      }>(
        `SELECT COUNT(*)::integer AS total,
                COUNT(DISTINCT id)::integer AS "uniqueDeliveries",
                COUNT(*) FILTER (WHERE status = 'CLAIMED')::integer AS claimed,
                COUNT(*) FILTER (WHERE attempt_count = 1 AND lease_version = 1)::integer AS "singleAttempt",
                COUNT(*) FILTER (WHERE lease_owner IN ('load-worker-a', 'load-worker-b'))::integer AS "authorizedLeases",
                COUNT(*) FILTER (WHERE lease_owner NOT IN ('load-worker-a', 'load-worker-b'))::integer AS "unauthorizedLeases"
           FROM external_approval_deliveries
          WHERE owner_nyx_user_id LIKE $1`,
        [`${ownerPrefix}%`]
      );
      expect(winners.size).toBe(1_000);
      expect(maxObservedConcurrency).toBe(4);
      expect(persisted.rows).toEqual([{
        total: 1_000,
        uniqueDeliveries: 1_000,
        claimed: 1_000,
        singleAttempt: 1_000,
        authorizedLeases: 1_000,
        unauthorizedLeases: 0
      }]);
      const elapsedMs = Math.round(performance.now() - startedAt);
      expect(elapsedMs).toBeGreaterThanOrEqual(0);
      process.stdout.write(
        `[postgres-approval-load] rows=1000 batch=25 maxConcurrency=${maxObservedConcurrency} duplicates=0 unauthorized=0 elapsedMs=${elapsedMs}\n`
      );
    } finally {
      const cleanupClient = resources.clients[0];
      if (cleanupClient) await cleanupPostgresRows(cleanupClient, `${ownerPrefix}%`);
      await closePostgresTestResources(resources);
    }
  }, 180_000);

  it.each([
    ["external", "2030-01-01T00:00:30.000Z", "2030-01-01T00:00:30.000Z"],
    ["local", "2030-01-01T00:02:00.000Z", "2030-01-01T00:01:00.000Z"]
  ] as const)("atomically fences a Postgres dispatch claim at the %s approval expiry", async (_boundary, externalExpiresAt, claimedAt) => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres dispatch expiry resources were not created");
    try {
      const suffix = `dispatch_${_boundary}_${crypto.randomUUID().replaceAll("-", "")}`;
      const staged = await stagePostgresDecision(bundle, suffix, externalExpiresAt);
      await bundle.unitOfWork.applyExternalDecision(staged.decisionInput);
      const unitOfWork = createPostgresGatewayUnitOfWork(client, {
        transactionNow: () => claimedAt
      });
      await expect(unitOfWork.claimDispatch({
        prepareId: staged.input.intent.id,
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        walletId: staged.input.wallet.id,
        walletType: "EOA",
        operation: "TRANSFER",
        chainId: "AELF",
        payloadHash: staged.input.intent.payloadHash,
        workerDispatchRef: `postgres-dispatch-expiry-${_boundary}-${suffix}`,
        claimedAt: "2029-01-01T00:00:00.000Z",
        updatedAt: "2029-01-01T00:00:00.000Z"
      })).rejects.toMatchObject({ code: "INVALID_STATE_TRANSITION" });
      await expect(bundle.txDispatchRepository.getByOwner(
        staged.input.intent.ownerNyxUserId,
        staged.input.intent.id
      )).resolves.toBeUndefined();
    } finally {
      await bundle.close();
    }
  });

  it("recovers an existing Postgres dispatch after authorization expiry", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres recovery resources were not created");
    try {
      const suffix = `dispatch_recovery_${crypto.randomUUID().replaceAll("-", "")}`;
      const staged = await stagePostgresDecision(bundle, suffix);
      await bundle.unitOfWork.applyExternalDecision(staged.decisionInput);
      const input = {
        prepareId: staged.input.intent.id,
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        walletId: staged.input.wallet.id,
        walletType: "EOA" as const,
        operation: "TRANSFER" as const,
        chainId: "AELF" as const,
        payloadHash: staged.input.intent.payloadHash,
        workerDispatchRef: `postgres-dispatch-expired-recovery-${suffix}`,
        claimedAt: "2020-01-01T00:00:00.000Z",
        updatedAt: "2020-01-01T00:00:00.000Z"
      };
      const authorizedAt = "2030-01-01T00:00:59.999Z";
      const first = await createPostgresGatewayUnitOfWork(client, {
        transactionNow: () => authorizedAt
      }).claimDispatch(input);
      expect(first).toMatchObject({ outcome: "CLAIMED", dispatch: { claimedAt: authorizedAt } });

      await expect(createPostgresGatewayUnitOfWork(client, {
        transactionNow: () => "2030-01-01T00:01:00.000Z"
      }).claimDispatch(input)).resolves.toEqual({ outcome: "EXISTING", dispatch: first.dispatch });
    } finally {
      await bundle.close();
    }
  });

  it.each(["projection", "tool", "provider"] as const)(
    "fails closed when Postgres %s authorization evidence is tampered",
    async (tamper) => {
      const resources = await openPostgresTestResources(1);
      const client = resources.clients[0];
      const bundle = resources.bundles[0];
      if (!client || !bundle) throw new Error("Postgres tamper resources were not created");
      try {
        const suffix = `dispatch_tamper_${tamper}_${crypto.randomUUID().replaceAll("-", "")}`;
        const staged = await stagePostgresDecision(bundle, suffix);
        await bundle.unitOfWork.applyExternalDecision(staged.decisionInput);
        if (tamper === "projection") {
          await client.query("UPDATE external_approval_deliveries SET projection_json = $1 WHERE id = $2", [
            '{"version":1}',
            staged.delivery.id
          ]);
        } else if (tamper === "tool") {
          await client.query("UPDATE external_approval_deliveries SET tool_name = $1 WHERE id = $2", [
            "aelf.contract.write",
            staged.delivery.id
          ]);
        } else {
          await client.query("UPDATE approval_events SET provider = 'LOCAL' WHERE id = $1", [
            staged.input.approval.id
          ]);
          await client.query("UPDATE external_approval_deliveries SET owner_nyx_user_id = $1 WHERE id = $2", [
            "tampered-owner",
            staged.delivery.id
          ]);
        }

        await expect(createPostgresGatewayUnitOfWork(client, {
          transactionNow: () => "2030-01-01T00:00:04.000Z"
        }).claimDispatch({
          prepareId: staged.input.intent.id,
          ownerNyxUserId: staged.input.intent.ownerNyxUserId,
          walletId: staged.input.wallet.id,
          walletType: "EOA",
          operation: "TRANSFER",
          chainId: "AELF",
          payloadHash: staged.input.intent.payloadHash,
          workerDispatchRef: `postgres-dispatch-tamper-${tamper}-${suffix}`
        })).rejects.toMatchObject({
          code: "DISPATCH_INTEGRITY_ERROR",
          message: expect.not.stringMatching(/projection_json|aelf\.contract\.write|dispatch_tamper/iu)
        });
        await expect(bundle.txDispatchRepository.getByOwner(
          staged.input.intent.ownerNyxUserId,
          staged.input.intent.id
        )).resolves.toBeUndefined();
      } finally {
        await bundle.close();
      }
    }
  );

  it("persists the default Postgres database timestamp for a new dispatch", async () => {
    const resources = await openPostgresTestResources(1);
    const bundle = resources.bundles[0];
    if (!bundle) throw new Error("Postgres database clock resources were not created");
    try {
      const suffix = `dispatch_db_clock_${crypto.randomUUID().replaceAll("-", "")}`;
      const decidedAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 60_000).toISOString();
      const staged = await stagePostgresDecision(bundle, suffix, expiresAt, {
        localExpiresAt: expiresAt,
        decidedAt
      });
      await bundle.unitOfWork.applyExternalDecision(staged.decisionInput);
      const before = Date.now();
      const claimed = await bundle.unitOfWork.claimDispatch({
        prepareId: staged.input.intent.id,
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        walletId: staged.input.wallet.id,
        walletType: "EOA",
        operation: "TRANSFER",
        chainId: "AELF",
        payloadHash: staged.input.intent.payloadHash,
        workerDispatchRef: `postgres-dispatch-db-clock-${suffix}`,
        claimedAt: "2000-01-01T00:00:00.000Z",
        updatedAt: "2000-01-01T00:00:00.000Z"
      });
      const after = Date.now();
      expect(claimed.outcome).toBe("CLAIMED");
      expect(Date.parse(claimed.dispatch.claimedAt)).toBeGreaterThanOrEqual(before - 1_000);
      expect(Date.parse(claimed.dispatch.claimedAt)).toBeLessThanOrEqual(after + 1_000);
      expect(claimed.dispatch.updatedAt).toBe(claimed.dispatch.claimedAt);
    } finally {
      await bundle.close();
    }
  });

  it("does not consume a Postgres CA session at trusted-clock expiry", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres CA expiry resources were not created");
    try {
      const suffix = `ca_expiry_${crypto.randomUUID().replaceAll("-", "")}`;
      const staged = await stagePostgresDecision(bundle, suffix, "2030-01-01T00:01:00.000Z", {
        walletType: "CA"
      });
      await bundle.unitOfWork.applyExternalDecision(staged.decisionInput);
      const sessionId = `postgres-ca-session-${suffix}`;
      const expiresAt = "2030-01-01T00:00:30.000Z";
      await bundle.caAuthSessionRepository.create({
        id: sessionId,
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        purpose: "INTENT_SEND",
        targetId: staged.input.intent.id,
        walletId: staged.input.wallet.id,
        chainId: "AELF",
        payloadHash: staged.input.intent.payloadHash,
        idempotencyKey: `postgres-ca-session-${suffix}`,
        providerSessionRef: `postgres_ca_session_${suffix}`,
        requiredProofs: 1,
        maskedGuardiansJson: "[]",
        expiresAt,
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:00.000Z"
      });
      await bundle.caAuthSessionRepository.transition(staged.input.intent.ownerNyxUserId, sessionId, {
        expectedStatuses: ["CHALLENGE_REQUIRED"],
        status: "PROOF_PENDING",
        updatedAt: "2030-01-01T00:00:01.000Z"
      });
      await bundle.caAuthSessionRepository.transition(staged.input.intent.ownerNyxUserId, sessionId, {
        expectedStatuses: ["PROOF_PENDING"],
        status: "READY",
        requiredProofs: 1,
        acceptedProofs: 1,
        updatedAt: "2030-01-01T00:00:02.000Z"
      });
      const claimInput = {
        caSessionId: sessionId,
        prepareId: staged.input.intent.id,
        ownerNyxUserId: staged.input.intent.ownerNyxUserId,
        walletId: staged.input.wallet.id,
        walletType: "CA" as const,
        operation: "TRANSFER" as const,
        chainId: "AELF" as const,
        payloadHash: staged.input.intent.payloadHash,
        workerDispatchRef: `postgres-ca-dispatch-${suffix}`,
        claimedAt: "2029-01-01T00:00:00.000Z",
        updatedAt: "2029-01-01T00:00:00.000Z"
      };

      await expect(createPostgresGatewayUnitOfWork(client, {
        transactionNow: () => expiresAt
      }).consumeCaSessionAndClaimDispatch(claimInput)).rejects.toMatchObject({ code: "CA_AUTH_REQUIRED" });
      await expect(bundle.caAuthSessionRepository.getByOwner(
        staged.input.intent.ownerNyxUserId,
        sessionId
      )).resolves.toMatchObject({ status: "READY", consumedAt: null });
      await expect(bundle.txDispatchRepository.getByOwner(
        staged.input.intent.ownerNyxUserId,
        staged.input.intent.id
      )).resolves.toBeUndefined();

      const authorizedAt = "2030-01-01T00:00:29.999Z";
      await expect(createPostgresGatewayUnitOfWork(client, {
        transactionNow: () => authorizedAt
      }).consumeCaSessionAndClaimDispatch(claimInput)).resolves.toMatchObject({
        outcome: "CLAIMED",
        session: { status: "CONSUMED", consumedAt: authorizedAt, updatedAt: authorizedAt },
        dispatch: { claimedAt: authorizedAt, updatedAt: authorizedAt }
      });
    } finally {
      await bundle.close();
    }
  });

  it("rejects a Postgres delivery whose authorization does not match persisted parents", async () => {
    const [bundle] = await openPostgresTestBundles(1);
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const input = postgresAggregateInput(suffix);
      await bundle.walletRepository.create(input.wallet);
      await bundle.txIntentRepository.create({ ...input.intent, approvalId: null });
      await bundle.approvalEventRepository.create(input.approval);
      await expect(
        bundle.externalApprovalDeliveryRepository.create({
          ...input.delivery,
          authorizationHash: "f".repeat(64)
        })
      ).rejects.toThrow(/authorization binding|projection evidence/iu);
    } finally {
      await bundle.close();
    }
  });

  it("normalizes omitted providers and resolves distinct request-generated IDs", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres aggregate test resources were not created");
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const firstInput = postgresAggregateInput(suffix);
      await bundle.walletRepository.create(firstInput.wallet);
      const { provider, ...approvalWithoutProvider } = firstInput.approval;
      const { delivery, ...aggregateWithoutDelivery } = firstInput;
      void provider;
      void delivery;
      await expect(bundle.unitOfWork.createIntentWithApproval({
        ...aggregateWithoutDelivery,
        approval: approvalWithoutProvider
      })).rejects.toMatchObject({ code: "INVALID_ATOMIC_INPUT" });

      const first = await bundle.unitOfWork.createIntentWithApproval({
        ...firstInput,
        approval: approvalWithoutProvider
      });
      const generatedRetry = regeneratePostgresAggregateIds(firstInput, "retry");
      const { provider: retryProvider, ...retryApprovalWithoutProvider } = generatedRetry.approval;
      void retryProvider;
      const retry = await bundle.unitOfWork.createIntentWithApproval({
        ...generatedRetry,
        approval: retryApprovalWithoutProvider
      });
      expect(retry).toEqual(first);

      for (const channel of ["LOCAL", "MOBILE"] as const) {
        const localInput = postgresAggregateInput(`${suffix}${channel.toLowerCase()}`);
        await bundle.walletRepository.create(localInput.wallet);
        const { delivery, ...withoutDelivery } = localInput;
        const { provider, ...withoutProvider } = localInput.approval;
        void delivery;
        void provider;
        const localCreated = await bundle.unitOfWork.createIntentWithApproval({
          ...withoutDelivery,
          approval: { ...withoutProvider, channel }
        });
        expect(localCreated).toMatchObject({ approval: { provider: "LOCAL", channel } });
        expect(localCreated.delivery).toBeUndefined();
        const persisted = await client.query<{ provider: string; deliveries: number }>(
          `SELECT a.provider, COUNT(d.id)::integer AS deliveries
             FROM approval_events a
             LEFT JOIN external_approval_deliveries d ON d.approval_id = a.id
            WHERE a.id = $1
            GROUP BY a.provider`,
          [localInput.approval.id]
        );
        expect(persisted.rows).toEqual([{ provider: "LOCAL", deliveries: 0 }]);
      }

      const explicitLocal = postgresAggregateInput(`${suffix}explicitlocal`);
      await bundle.walletRepository.create(explicitLocal.wallet);
      const { delivery: externalDelivery, ...localWithoutDelivery } = explicitLocal;
      void externalDelivery;
      const localCreated = await bundle.unitOfWork.createIntentWithApproval({
        ...localWithoutDelivery,
        approval: { ...explicitLocal.approval, provider: "LOCAL", channel: "NYXID" }
      });
      expect(localCreated).toMatchObject({ approval: { provider: "LOCAL" } });
      expect(localCreated.delivery).toBeUndefined();
    } finally {
      await bundle.close();
    }
  });

  it("fails closed when a Postgres idempotency winner has a forged authorization hash", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres forged winner resources were not created");
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const input = postgresAggregateInput(suffix);
      await bundle.walletRepository.create(input.wallet);
      await bundle.unitOfWork.createIntentWithApproval(input);
      await client.query("UPDATE external_approval_deliveries SET authorization_hash = $1 WHERE id = $2", [
        "f".repeat(64),
        input.delivery.id
      ]);

      await expect(bundle.unitOfWork.createIntentWithApproval(
        regeneratePostgresAggregateIds(input, "retry")
      )).rejects.toMatchObject({ code: "ATOMIC_STATE_CONFLICT" });
    } finally {
      await bundle.close();
    }
  });

  it("fails closed when a Postgres idempotency winner has drifted projection material", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres projection drift resources were not created");
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const input = postgresAggregateInput(suffix);
      await bundle.walletRepository.create(input.wallet);
      await bundle.unitOfWork.createIntentWithApproval(input);
      await client.query("UPDATE external_approval_deliveries SET projection_json = $1 WHERE id = $2", [
        '{"version":1}',
        input.delivery.id
      ]);

      await expect(bundle.unitOfWork.createIntentWithApproval(
        regeneratePostgresAggregateIds(input, "retry")
      )).rejects.toMatchObject({ code: "ATOMIC_STATE_CONFLICT" });
      const persisted = await client.query<{ approvalStatus: string; intentStatus: string }>(
        `SELECT a.status AS "approvalStatus", i.status AS "intentStatus"
           FROM approval_events a
           JOIN tx_intents i ON i.id = a.tx_intent_id
          WHERE a.id = $1`,
        [input.approval.id]
      );
      expect(persisted.rows).toEqual([{
        approvalStatus: "PENDING",
        intentStatus: "PENDING_APPROVAL"
      }]);
    } finally {
      await bundle.close();
    }
  });

  testRealPostgres.each([
    "intent.inserted",
    "approval.inserted",
    "intent.approval-attached",
    "delivery.inserted"
  ] as const)("rolls back the real Postgres aggregate after %s", async (boundary) => {
    const resources = await openPostgresTestResources(2);
    const mutationClient = resources.clients[0];
    const observationClient = resources.clients[1];
    const mutationBundle = resources.bundles[0];
    const observationBundle = resources.bundles[1];
    if (!mutationClient || !observationClient || !mutationBundle || !observationBundle) {
      throw new Error("Postgres create failpoint resources were not created");
    }
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const input = postgresAggregateInput(suffix);
      await mutationBundle.walletRepository.create(input.wallet);
      const failing = createPostgresGatewayUnitOfWork(mutationClient, {
        onBoundary(point) {
          if (point === boundary) throw new Error(`injected Postgres create rollback at ${boundary}`);
        }
      });

      await expect(failing.createIntentWithApproval(input)).rejects.toThrow(/injected Postgres create rollback/iu);
      const rows = await observationClient.query<{ intents: number; approvals: number; deliveries: number }>(
        `SELECT
           (SELECT COUNT(*)::integer FROM tx_intents WHERE id = $1) AS intents,
           (SELECT COUNT(*)::integer FROM approval_events WHERE id = $2) AS approvals,
           (SELECT COUNT(*)::integer FROM external_approval_deliveries WHERE id = $3) AS deliveries`,
        [input.intent.id, input.approval.id, input.delivery.id]
      );
      expect(rows.rows).toEqual([{ intents: 0, approvals: 0, deliveries: 0 }]);
    } finally {
      await observationBundle.close();
      await mutationBundle.close();
    }
  });

  testRealPostgres.each([
    "delivery.decision-applied",
    "approval.external-decided",
    "intent.external-decision-applied"
  ] as const)("rolls back the real Postgres terminal aggregate after %s", async (boundary) => {
    const resources = await openPostgresTestResources(2);
    const mutationClient = resources.clients[0];
    const observationClient = resources.clients[1];
    const mutationBundle = resources.bundles[0];
    const observationBundle = resources.bundles[1];
    if (!mutationClient || !observationClient || !mutationBundle || !observationBundle) {
      throw new Error("Postgres terminal failpoint resources were not created");
    }
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const staged = await stagePostgresDecision(mutationBundle, suffix);
      const failing = createPostgresGatewayUnitOfWork(mutationClient, {
        onBoundary(point) {
          if (point === boundary) throw new Error(`injected Postgres terminal rollback at ${boundary}`);
        }
      });

      await expect(failing.applyExternalDecision(staged.decisionInput)).rejects.toThrow(
        /injected Postgres terminal rollback/iu
      );
      const rows = await observationClient.query<{
        deliveryStatus: string;
        approvalStatus: string;
        intentStatus: string;
        leaseOwner: string | null;
        leaseVersion: number;
        nyxRequestId: string | null;
        externalDecidedAt: string | null;
      }>(
        `SELECT d.external_decision AS "deliveryStatus", a.status AS "approvalStatus",
                i.status AS "intentStatus", d.lease_owner AS "leaseOwner",
                d.lease_version AS "leaseVersion", d.nyx_request_id AS "nyxRequestId",
                d.external_decided_at AS "externalDecidedAt"
           FROM external_approval_deliveries d
           JOIN approval_events a ON a.id = d.approval_id
           JOIN tx_intents i ON i.id = d.tx_intent_id
          WHERE d.id = $1`,
        [staged.delivery.id]
      );
      expect(rows.rows).toEqual([{
        deliveryStatus: "PENDING",
        approvalStatus: "PENDING",
        intentStatus: "PENDING_APPROVAL",
        leaseOwner: staged.decisionInput.leaseOwner,
        leaseVersion: staged.decisionInput.leaseVersion,
        nyxRequestId: staged.decisionInput.nyxRequestId,
        externalDecidedAt: null
      }]);
    } finally {
      await observationBundle.close();
      await mutationBundle.close();
    }
  });

  it("keeps the historical V031 migration immutable", () => {
    expect(postgresV031ExternalApprovalMigrationStatements).toHaveLength(5);
    expect(postgresV031ExternalApprovalMigrationStatements.join("\n")).not.toMatch(
      /lease_version|poll_work|owner_decision/iu
    );
    expect(postgresV031ExternalApprovalMigrationStatements.at(-1)).toBe(
      "CREATE INDEX IF NOT EXISTS external_approval_deliveries_owner_status_idx ON external_approval_deliveries(owner_nyx_user_id, status)"
    );
  });

  it("converges fresh and repeated Postgres migrations", async () => {
    const [client] = await createMemoryPostgresClients(1);
    if (!client) throw new Error("Postgres migration test client was not created");
    try {
      await migratePostgresDatabase(client);
      await migratePostgresDatabase(client);

      const ledgers = await client.query<{ id: string }>("SELECT id FROM schema_migrations ORDER BY id");
      expect(ledgers.rows.map((row) => row.id)).toEqual([
        "0001_wp03_persistence_repositories",
        "0002_wp02_atomic_persistence_unit_of_work",
        "0003_v030_domain_intent_metadata",
        "0004_m11_external_approval_delivery",
        "0005_m11_external_approval_poll_fencing",
        "0006_m11_approval_provider_convergence",
        "0007_m11_external_approval_constraint_convergence",
        "0008_m12_token_operation_inventory",
        "0009_m18_fixture_operation_inventory"
      ]);
      const columns = await client.query<{ columnName: string }>(
        `SELECT column_name AS "columnName"
           FROM information_schema.columns
          WHERE table_name = 'external_approval_deliveries'`
      );
      expect(columns.rows.map((row) => row.columnName)).toContain("lease_version");
    } finally {
      await client.close();
    }
  });

  it("upgrades a V031 Postgres row without changing durable state or timestamps", async () => {
    const [client] = await createMemoryPostgresClients(1);
    if (!client) throw new Error("Postgres legacy migration test client was not created");
    try {
      await installPostgresV031(client);
      const suffix = crypto.randomUUID().replaceAll("-", "");
      await seedRawPostgresParents(client, suffix);
      await insertRawPostgresDelivery(client, {
        suffix,
        status: "RETRY_WAIT",
        attemptCount: 3,
        nextAttemptAt: "2030-01-01T00:00:30.000Z",
        lastErrorCode: "PROVIDER_TIMEOUT",
        lastHttpStatus: 503,
        lastCheckedAt: "2030-01-01T00:00:10.000Z",
        updatedAt: "2030-01-01T00:00:11.000Z"
      });

      await migratePostgresDatabase(client);
      await migratePostgresDatabase(client);

      const migrated = await client.query<{
        status: string;
        attemptCount: number;
        leaseVersion: number;
        nextAttemptAt: string | null;
        lastErrorCode: string | null;
        lastHttpStatus: number | null;
        lastCheckedAt: string | null;
        createdAt: string;
        updatedAt: string;
      }>(
        `SELECT status,
                attempt_count AS "attemptCount",
                lease_version AS "leaseVersion",
                next_attempt_at AS "nextAttemptAt",
                last_error_code AS "lastErrorCode",
                last_http_status AS "lastHttpStatus",
                last_checked_at AS "lastCheckedAt",
                created_at AS "createdAt",
                updated_at AS "updatedAt"
           FROM external_approval_deliveries
          WHERE id = $1`,
        [`postgres-delivery-${suffix}`]
      );
      expect(migrated.rows).toEqual([
        {
          status: "RETRY_WAIT",
          attemptCount: 3,
          leaseVersion: 0,
          nextAttemptAt: "2030-01-01T00:00:30.000Z",
          lastErrorCode: "PROVIDER_TIMEOUT",
          lastHttpStatus: 503,
          lastCheckedAt: "2030-01-01T00:00:10.000Z",
          createdAt: "2030-01-01T00:00:00.000Z",
          updatedAt: "2030-01-01T00:00:11.000Z"
        }
      ]);
    } finally {
      await client.close();
    }
  });

  it("converges approval providers after V032 was already recorded", async () => {
    const [client] = await createMemoryPostgresClients(1);
    if (!client) throw new Error("Postgres provider convergence test client was not created");
    try {
      await installPostgresV031(client);
      for (const statement of postgresV032ExternalApprovalFencingMigrationStatements) {
        await client.query(statement);
      }
      await client.query(
        "INSERT INTO schema_migrations (id, applied_at) VALUES ('0005_m11_external_approval_poll_fencing', CURRENT_TIMESTAMP)"
      );
      await client.query("ALTER TABLE approval_events ALTER COLUMN provider DROP NOT NULL");
      await client.query("ALTER TABLE approval_events ALTER COLUMN provider DROP DEFAULT");

      const suffix = crypto.randomUUID().replaceAll("-", "");
      await seedRawPostgresParents(client, suffix);
      await client.query("UPDATE approval_events SET provider = NULL WHERE id = $1", [
        `postgres-approval-${suffix}`
      ]);

      await migratePostgresDatabase(client);
      const migrated = await client.query<{
        provider: string;
        status: string;
        expiresAt: string;
        createdAt: string;
      }>(
        `SELECT provider, status, expires_at AS "expiresAt", created_at AS "createdAt"
           FROM approval_events
          WHERE id = $1`,
        [`postgres-approval-${suffix}`]
      );
      expect(migrated.rows).toEqual([{
        provider: "LOCAL",
        status: "PENDING",
        expiresAt: "2030-01-01T00:01:00.000Z",
        createdAt: "2030-01-01T00:00:00.000Z"
      }]);
      await expect(
        client.query("UPDATE approval_events SET provider = 'BROKEN' WHERE id = $1", [
          `postgres-approval-${suffix}`
        ])
      ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });

  it("enforces the raw Postgres delivery constraint matrix", async () => {
    const resources = await openPostgresTestResources(1);
    const client = resources.clients[0];
    const bundle = resources.bundles[0];
    if (!client || !bundle) throw new Error("Postgres constraint test resources were not created");
    try {
      const suffix = crypto.randomUUID().replaceAll("-", "");
      const input = postgresAggregateInput(suffix);
      await bundle.walletRepository.create(input.wallet);
      const created = await bundle.unitOfWork.createIntentWithApproval(input);
      if (!created.delivery) throw new Error("Postgres constraint fixture was not persisted");
      const deliveryId = created.delivery.id;

      const invalidUpdates: ReadonlyArray<readonly [string, unknown]> = [
        ["provider", "LOCAL"],
        ["subject_type", "WORKFLOW_MANIFEST"],
        ["subject_id", `wrong-subject-${suffix}`],
        ["tool_call_id", `wrong-tool-call-${suffix}`],
        ["authorization_hash", `${"a".repeat(63)}z`],
        ["payload_hash", `${"b".repeat(63)}z`],
        ["projection_hash", `${"c".repeat(63)}z`],
        ["projection_version", 2],
        ["projection_json", `\"${"x".repeat(8_193)}\"`],
        ["lease_version", -1],
        ["attempt_count", -1],
        ["status", "UNKNOWN"],
        ["external_decision", "UNKNOWN"],
        ["external_decision_channel", "push"],
        ["last_http_status", 99],
        ["last_error_code", "unsafe error"]
      ];
      for (const [column, value] of invalidUpdates) {
        let rejected = false;
        try {
          await client.query(`UPDATE external_approval_deliveries SET ${column} = $1 WHERE id = $2`, [
            value,
            deliveryId
          ]);
        } catch {
          rejected = true;
        }
        expect(rejected, `constraint column ${column}`).toBe(true);
      }
      await expect(
        client.query("UPDATE approval_events SET provider = 'BROKEN' WHERE id = $1", [input.approval.id])
      ).rejects.toThrow();
      await expect(
        client.query(
          "UPDATE external_approval_deliveries SET lease_owner = 'worker', lease_expires_at = NULL WHERE id = $1",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        client.query(
          "UPDATE external_approval_deliveries SET status = 'DELIVERED', nyx_request_id = NULL, external_expires_at = NULL WHERE id = $1",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        client.query(
          "UPDATE external_approval_deliveries SET status = 'AMBIGUOUS', external_decision = 'APPROVED' WHERE id = $1",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        client.query(
          "UPDATE external_approval_deliveries SET external_decided_at = '2030-01-01T00:00:05.000Z' WHERE id = $1",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        client.query(
          "UPDATE external_approval_deliveries SET external_decision = 'APPROVED', external_decided_at = NULL WHERE id = $1",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        client.query(
          "UPDATE external_approval_deliveries SET external_decision = 'APPROVED', external_decided_at = '2030-01-01T00:00:05.000Z' WHERE id = $1",
          [deliveryId]
        )
      ).rejects.toThrow();

      const other = postgresAggregateInput(`${suffix}other`);
      await bundle.walletRepository.create(other.wallet);
      await bundle.txIntentRepository.create({ ...other.intent, approvalId: null });
      await bundle.approvalEventRepository.create(other.approval);
      await expect(
        client.query(
          `INSERT INTO external_approval_deliveries (
             id, approval_id, tx_intent_id, owner_nyx_user_id, provider, subject_type,
             subject_id, authorization_hash, operation, payload_hash, projection_version,
             projection_json, projection_hash, tool_name, tool_call_id, status,
             local_expires_at, created_at, updated_at
           )
           SELECT $1, $2, tx_intent_id, $3, provider, subject_type, subject_id,
                  authorization_hash, operation, payload_hash, projection_version,
                  projection_json, projection_hash, tool_name, tool_call_id, status,
                  local_expires_at, created_at, updated_at
             FROM external_approval_deliveries
            WHERE id = $4`,
          [`postgres-delivery-duplicate-${suffix}`, other.approval.id, other.intent.ownerNyxUserId, deliveryId]
        )
      ).rejects.toThrow();
      const otherDelivery = await bundle.externalApprovalDeliveryRepository.create(other.delivery);
      const duplicateRequestId = `nyx-duplicate-${suffix}`;
      await client.query(
        `UPDATE external_approval_deliveries
            SET status = 'DELIVERED', nyx_request_id = $1, external_expires_at = $2
          WHERE id = $3`,
        [duplicateRequestId, "2030-01-01T00:01:00.000Z", deliveryId]
      );
      await expect(
        client.query(
          `UPDATE external_approval_deliveries
              SET status = 'DELIVERED', nyx_request_id = $1, external_expires_at = $2
            WHERE id = $3`,
          [duplicateRequestId, "2030-01-01T00:01:00.000Z", otherDelivery.id]
        )
      ).rejects.toThrow();

      if (requirePostgres) {
        await expect(
          client.query("UPDATE external_approval_deliveries SET projection_json = $1 WHERE id = $2", [
            `\"${"é".repeat(4_096)}\"`,
            deliveryId
          ])
        ).rejects.toThrow();
      }
    } finally {
      await bundle.close();
    }
  });
});

describe("SQLite external approval delivery migration parity", () => {
  it("rebuilds a V031 delivery table without changing rows and is repeatable", async () => {
    const db = await createDatabaseClient({ filename: ":memory:" });
    try {
      await migrateDatabase(db);
      const ledgers = await db.all<Array<{ id: string; appliedAt: string }>>(
        "SELECT id, applied_at AS appliedAt FROM schema_migrations ORDER BY id"
      );
      expect(ledgers.map((ledger) => ledger.id)).toEqual([
        "0001_wp03_persistence_repositories",
        "0002_wp02_atomic_persistence_unit_of_work",
        "0003_v030_domain_intent_metadata",
        "0004_m11_external_approval_delivery",
        "0005_m11_external_approval_poll_fencing",
        "0006_m11_approval_provider_convergence",
        "0007_m11_external_approval_constraint_convergence",
        "0008_m12_token_operation_inventory",
        "0009_m18_fixture_operation_inventory"
      ]);
      const suffix = crypto.randomUUID().replaceAll("-", "");
      await seedRawSqliteParents(db, suffix);
      await db.exec("DROP TABLE external_approval_deliveries");
      await db.exec(sqliteV031ExternalApprovalTableSql);
      await db.run(
        `INSERT INTO external_approval_deliveries (
           id, approval_id, tx_intent_id, owner_nyx_user_id, provider, subject_type,
           subject_id, authorization_hash, operation, payload_hash, projection_version,
           projection_json, projection_hash, tool_name, tool_call_id, status,
           attempt_count, next_attempt_at, last_error_code, last_http_status, last_checked_at,
           local_expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'NYXID', 'TX_INTENT', ?, ?, 'TRANSFER', ?, 1, ?, ?,
                   'aelf.transfer', ?, 'RETRY_WAIT', 3, ?, 'PROVIDER_TIMEOUT', 503, ?, ?, ?, ?)`,
        [
          `sqlite-delivery-${suffix}`,
          `sqlite-approval-${suffix}`,
          `sqlite-intent-${suffix}`,
          `sqlite-owner-${suffix}`,
          `sqlite-intent-${suffix}`,
          "a".repeat(64),
          "b".repeat(64),
          '{"version":1}',
          "c".repeat(64),
          `sqlite-intent-${suffix}`,
          "2030-01-01T00:00:30.000Z",
          "2030-01-01T00:00:10.000Z",
          "2030-01-01T00:01:00.000Z",
          "2030-01-01T00:00:00.000Z",
          "2030-01-01T00:00:11.000Z"
        ]
      );
      await db.exec(
        `CREATE INDEX external_approval_deliveries_owner_decision_idx
           ON external_approval_deliveries(owner_nyx_user_id, external_decision)`
      );

      await migrateDatabase(db);
      await db.exec("DROP INDEX external_approval_deliveries_owner_decision_idx");
      await db.exec(
        `CREATE INDEX external_approval_deliveries_owner_decision_idx
           ON external_approval_deliveries(owner_nyx_user_id, external_decision)`
      );
      await migrateDatabase(db);
      const repeatedLedgers = await db.all<Array<{ id: string; appliedAt: string }>>(
        "SELECT id, applied_at AS appliedAt FROM schema_migrations ORDER BY id"
      );
      expect(repeatedLedgers).toEqual(ledgers);

      await expect(
        db.get(
          `SELECT status,
                  attempt_count AS attemptCount,
                  lease_version AS leaseVersion,
                  next_attempt_at AS nextAttemptAt,
                  last_error_code AS lastErrorCode,
                  last_http_status AS lastHttpStatus,
                  last_checked_at AS lastCheckedAt,
                  created_at AS createdAt,
                  updated_at AS updatedAt
             FROM external_approval_deliveries
            WHERE id = ?`,
          [`sqlite-delivery-${suffix}`]
        )
      ).resolves.toEqual({
        status: "RETRY_WAIT",
        attemptCount: 3,
        leaseVersion: 0,
        nextAttemptAt: "2030-01-01T00:00:30.000Z",
        lastErrorCode: "PROVIDER_TIMEOUT",
        lastHttpStatus: 503,
        lastCheckedAt: "2030-01-01T00:00:10.000Z",
        createdAt: "2030-01-01T00:00:00.000Z",
        updatedAt: "2030-01-01T00:00:11.000Z"
      });
      const foreignKeyViolations = await db.all("PRAGMA foreign_key_check");
      expect(foreignKeyViolations).toEqual([]);
      const deliveryId = `sqlite-delivery-${suffix}`;
      const invalidUpdates: ReadonlyArray<readonly [string, unknown]> = [
        ["provider", "LOCAL"],
        ["subject_type", "WORKFLOW_MANIFEST"],
        ["subject_id", `wrong-subject-${suffix}`],
        ["tool_call_id", `wrong-tool-call-${suffix}`],
        ["authorization_hash", `${"a".repeat(63)}z`],
        ["payload_hash", `${"b".repeat(63)}z`],
        ["projection_hash", `${"c".repeat(63)}z`],
        ["projection_version", 2],
        ["projection_json", `\"${"é".repeat(4_096)}\"`],
        ["lease_version", -1],
        ["attempt_count", -1],
        ["status", "UNKNOWN"],
        ["external_decision", "UNKNOWN"],
        ["external_decision_channel", "push"],
        ["last_http_status", 600],
        ["last_error_code", "unsafe error"]
      ];
      for (const [column, value] of invalidUpdates) {
        await expect(
          db.run(`UPDATE external_approval_deliveries SET ${column} = ? WHERE id = ?`, [value, deliveryId]),
          `constraint column ${column}`
        ).rejects.toThrow();
      }
      await expect(
        db.run(
          "UPDATE external_approval_deliveries SET lease_owner = 'worker', lease_expires_at = NULL WHERE id = ?",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        db.run(
          "UPDATE external_approval_deliveries SET external_decided_at = '2030-01-01T00:00:05.000Z' WHERE id = ?",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        db.run(
          "UPDATE external_approval_deliveries SET external_decision = 'APPROVED', external_decided_at = NULL WHERE id = ?",
          [deliveryId]
        )
      ).rejects.toThrow();
      await expect(
        db.run(
          "UPDATE external_approval_deliveries SET external_decision = 'APPROVED', external_decided_at = '2030-01-01T00:00:05.000Z' WHERE id = ?",
          [deliveryId]
        )
      ).rejects.toThrow();
      const ownerDecisionIndex = await db.all<Array<{ name: string }>>(
        "PRAGMA index_info(external_approval_deliveries_owner_decision_idx)"
      );
      expect(ownerDecisionIndex.map((column) => column.name)).toEqual([
        "owner_nyx_user_id",
        "external_decision",
        "updated_at"
      ]);
      const pollIndex = await db.all<Array<{ name: string }>>(
        "PRAGMA index_info(external_approval_deliveries_poll_work_idx)"
      );
      expect(pollIndex.map((column) => column.name)).toEqual([
        "status",
        "external_decision",
        "next_attempt_at",
        "lease_expires_at"
      ]);
    } finally {
      await closeDatabaseClient(db);
    }
  });
});

function openPostgresTestBundles(count: 1): Promise<[RepositoryBundle]>;
function openPostgresTestBundles(count: 2): Promise<[RepositoryBundle, RepositoryBundle]>;
async function openPostgresTestBundles(count: 1 | 2): Promise<RepositoryBundle[]> {
  const resources = await openPostgresTestResources(count);
  return resources.bundles;
}

interface PostgresTestResources {
  clients: PostgresQueryClient[];
  bundles: RepositoryBundle[];
}

async function openPostgresTestResources(count: 1 | 2): Promise<PostgresTestResources> {
  if (requirePostgres) {
    const dsn = process.env.GATEWAY_POSTGRES_TEST_DSN;
    expect(dsn).toBeTruthy();
    if (!dsn) throw new Error("GATEWAY_POSTGRES_TEST_DSN is required");
    const clients = Array.from({ length: count }, () =>
      createPostgresClient({
        connectionString: dsn,
        sslMode: "disable",
        maxPoolSize: 2,
        statementTimeoutMs: 5_000
      })
    );
    const migrationClient = clients[0];
    if (!migrationClient) throw new Error("Postgres migration client was not created");
    await migratePostgresDatabase(migrationClient);
    return {
      clients,
      bundles: clients.map((client) => createPostgresRepositoryBundle(client, postgresTestStorageConfig))
    };
  }

  expect(process.env.GATEWAY_POSTGRES_TEST_DSN).toBeUndefined();
  const clients = await createMemoryPostgresClients(count);
  const migrationClient = clients[0];
  if (!migrationClient) throw new Error("Postgres test client was not created");
  await migratePostgresDatabase(migrationClient);
  return {
    clients,
    bundles: clients.map((client) => createPostgresRepositoryBundle(client, postgresTestStorageConfig))
  };
}

async function closePostgresTestResources(resources: PostgresTestResources): Promise<void> {
  for (const bundle of resources.bundles) {
    await bundle.close();
  }
}

async function cleanupPostgresRows(client: PostgresQueryClient, ownerPattern: string): Promise<void> {
  await client.transaction(async (transaction) => {
    await transaction.query(
      "DELETE FROM external_approval_deliveries WHERE owner_nyx_user_id LIKE $1",
      [ownerPattern]
    );
    await transaction.query(
      "DELETE FROM approval_events WHERE approver_nyx_user_id LIKE $1",
      [ownerPattern]
    );
    await transaction.query("DELETE FROM tx_intents WHERE owner_nyx_user_id LIKE $1", [ownerPattern]);
    await transaction.query("DELETE FROM wallet_profiles WHERE owner_nyx_user_id LIKE $1", [ownerPattern]);
  });
}

async function mapWithConcurrency<Item, Result>(
  items: readonly Item[],
  concurrency: number,
  operation: (item: Item, index: number) => Promise<Result>
): Promise<Result[]> {
  const results = new Array<Result>(items.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        const item = items[index];
        if (item !== undefined) results[index] = await operation(item, index);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

async function createMemoryPostgresClients(count: number): Promise<PostgresQueryClient[]> {
  const memoryDb = newDb({ autoCreateForeignKeyIndices: true, noAstCoverageCheck: true });
  memoryDb.public.registerFunction({
    name: "length",
    args: [DataType.text],
    returns: DataType.integer,
    implementation: (value: string) => value.length
  });
  memoryDb.public.registerFunction({
    name: "pg_advisory_xact_lock",
    args: [DataType.integer, DataType.integer],
    returns: DataType.integer,
    implementation: () => 1
  });
  const adapter = memoryDb.adapters.createPg();
  return Array.from({ length: count }, () => createMemoryPostgresClient(adapter.Pool));
}

interface MemoryPool {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>;
  connect(): Promise<MemoryPoolClient>;
  end(): Promise<void>;
}

interface MemoryPoolClient {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>;
  release(): void;
}

function createMemoryPostgresClient(Pool: new () => MemoryPool): PostgresQueryClient {
  const pool = new Pool();
  return {
    async query<Row>(text: string, values: readonly unknown[] = []): Promise<PostgresQueryResult<Row>> {
      const result = await pool.query(text, values);
      return { rows: result.rows as Row[], rowCount: result.rowCount ?? null };
    },
    async transaction<Result>(callback: (client: PostgresQueryClient) => Promise<Result>): Promise<Result> {
      const connection = await pool.connect();
      const transactionClient: PostgresQueryClient = {
        async query<Row>(text: string, values: readonly unknown[] = []): Promise<PostgresQueryResult<Row>> {
          const result = await connection.query(text, values);
          return { rows: result.rows as Row[], rowCount: result.rowCount ?? null };
        },
        async transaction<NestedResult>(nested: (client: PostgresQueryClient) => Promise<NestedResult>) {
          return await nested(transactionClient);
        },
        async close() {
          connection.release();
        }
      };
      try {
        await connection.query("BEGIN");
        const result = await callback(transactionClient);
        await connection.query("COMMIT");
        return result;
      } catch (error) {
        await connection.query("ROLLBACK");
        throw error;
      } finally {
        connection.release();
      }
    },
    async close() {
      await pool.end();
    }
  };
}

async function installPostgresV031(client: PostgresQueryClient): Promise<void> {
  await client.query(postgresMigrationLedgerStatement);
  for (const statement of postgresV030SchemaMigrationStatements) {
    await client.query(statement);
  }
  for (const migrationId of [
    "0001_wp03_persistence_repositories",
    "0002_wp02_atomic_persistence_unit_of_work",
    "0003_v030_domain_intent_metadata"
  ]) {
    await client.query(
      "INSERT INTO schema_migrations (id, applied_at) VALUES ($1, CURRENT_TIMESTAMP)",
      [migrationId]
    );
  }
  for (const statement of postgresV031ExternalApprovalMigrationStatements) {
    await client.query(statement);
  }
  await client.query(
    "INSERT INTO schema_migrations (id, applied_at) VALUES ('0004_m11_external_approval_delivery', CURRENT_TIMESTAMP)"
  );
}

async function seedRawPostgresParents(client: PostgresQueryClient, suffix: string): Promise<void> {
  await client.query(
    `INSERT INTO wallet_profiles (
       id, owner_nyx_user_id, wallet_type, base_address, storage_ref, active, created_at, updated_at
     ) VALUES ($1, $2, 'EOA', $3, $4, FALSE, $5, $5)`,
    [
      `postgres-wallet-${suffix}`,
      `postgres-owner-${suffix}`,
      `POSTGRESBASE${suffix}`,
      `postgres-storage-${suffix}`,
      "2030-01-01T00:00:00.000Z"
    ]
  );
  await client.query(
    `INSERT INTO tx_intents (
       id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
       idempotency_key, status, risk_level, expires_at, created_at, updated_at
     ) VALUES ($1, $2, $3, 'TRANSFER', 'AELF', $4, $5, $6,
               'PENDING_APPROVAL', 'HIGH', $7, $8, $8)`,
    [
      `postgres-intent-${suffix}`,
      `postgres-owner-${suffix}`,
      `postgres-wallet-${suffix}`,
      `POSTGRESFROM${suffix}`,
      "b".repeat(64),
      `postgres-key-${suffix}`,
      "2030-01-01T00:01:00.000Z",
      "2030-01-01T00:00:00.000Z"
    ]
  );
  await client.query(
    `INSERT INTO approval_events (
       id, tx_intent_id, approver_nyx_user_id, provider, channel, status, expires_at, created_at
     ) VALUES ($1, $2, $3, 'NYXID', 'NYXID', 'PENDING', $4, $5)`,
    [
      `postgres-approval-${suffix}`,
      `postgres-intent-${suffix}`,
      `postgres-owner-${suffix}`,
      "2030-01-01T00:01:00.000Z",
      "2030-01-01T00:00:00.000Z"
    ]
  );
}

interface RawPostgresDeliveryOptions {
  suffix: string;
  status?: string;
  attemptCount?: number;
  nextAttemptAt?: string | null;
  lastErrorCode?: string | null;
  lastHttpStatus?: number | null;
  lastCheckedAt?: string | null;
  updatedAt?: string;
}

async function insertRawPostgresDelivery(
  client: PostgresQueryClient,
  options: RawPostgresDeliveryOptions
): Promise<void> {
  const intentId = `postgres-intent-${options.suffix}`;
  await client.query(
    `INSERT INTO external_approval_deliveries (
       id, approval_id, tx_intent_id, owner_nyx_user_id, provider, subject_type,
       subject_id, authorization_hash, operation, payload_hash, projection_version,
       projection_json, projection_hash, tool_name, tool_call_id, status,
       attempt_count, next_attempt_at, last_error_code, last_http_status, last_checked_at,
       local_expires_at, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, 'NYXID', 'TX_INTENT', $3, $5, 'TRANSFER', $6, 1,
               $7, $8, 'aelf.transfer', $3, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      `postgres-delivery-${options.suffix}`,
      `postgres-approval-${options.suffix}`,
      intentId,
      `postgres-owner-${options.suffix}`,
      "a".repeat(64),
      "b".repeat(64),
      '{"version":1}',
      "c".repeat(64),
      options.status ?? "QUEUED",
      options.attemptCount ?? 0,
      options.nextAttemptAt ?? null,
      options.lastErrorCode ?? null,
      options.lastHttpStatus ?? null,
      options.lastCheckedAt ?? null,
      "2030-01-01T00:01:00.000Z",
      "2030-01-01T00:00:00.000Z",
      options.updatedAt ?? "2030-01-01T00:00:00.000Z"
    ]
  );
}

async function seedRawSqliteParents(db: SqliteDatabase, suffix: string): Promise<void> {
  await db.run(
    `INSERT INTO wallet_profiles (
       id, owner_nyx_user_id, wallet_type, base_address, storage_ref, active, created_at, updated_at
     ) VALUES (?, ?, 'EOA', ?, ?, 0, ?, ?)`,
    [
      `sqlite-wallet-${suffix}`,
      `sqlite-owner-${suffix}`,
      `SQLITEBASE${suffix}`,
      `sqlite-storage-${suffix}`,
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z"
    ]
  );
  await db.run(
    `INSERT INTO tx_intents (
       id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, payload_hash,
       idempotency_key, status, risk_level, expires_at, created_at, updated_at
     ) VALUES (?, ?, ?, 'TRANSFER', 'AELF', ?, ?, ?, 'PENDING_APPROVAL', 'HIGH', ?, ?, ?)`,
    [
      `sqlite-intent-${suffix}`,
      `sqlite-owner-${suffix}`,
      `sqlite-wallet-${suffix}`,
      `SQLITEFROM${suffix}`,
      "b".repeat(64),
      `sqlite-key-${suffix}`,
      "2030-01-01T00:01:00.000Z",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z"
    ]
  );
  await db.run(
    `INSERT INTO approval_events (
       id, tx_intent_id, approver_nyx_user_id, provider, channel, status, expires_at, created_at
     ) VALUES (?, ?, ?, 'NYXID', 'NYXID', 'PENDING', ?, ?)`,
    [
      `sqlite-approval-${suffix}`,
      `sqlite-intent-${suffix}`,
      `sqlite-owner-${suffix}`,
      "2030-01-01T00:01:00.000Z",
      "2030-01-01T00:00:00.000Z"
    ]
  );
}

const sqliteV031ExternalApprovalTableSql = `CREATE TABLE external_approval_deliveries (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL UNIQUE REFERENCES approval_events(id) ON DELETE RESTRICT,
  tx_intent_id TEXT NOT NULL REFERENCES tx_intents(id) ON DELETE RESTRICT,
  owner_nyx_user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider = 'NYXID'),
  subject_type TEXT NOT NULL CHECK (subject_type = 'TX_INTENT'),
  subject_id TEXT NOT NULL,
  authorization_hash TEXT NOT NULL CHECK (length(authorization_hash) = 64),
  operation TEXT NOT NULL,
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
  projection_version INTEGER NOT NULL CHECK (projection_version = 1),
  projection_json TEXT NOT NULL,
  projection_hash TEXT NOT NULL CHECK (length(projection_hash) = 64),
  tool_name TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'CLAIMED', 'RETRY_WAIT', 'DELIVERED', 'AMBIGUOUS', 'FAILED_TERMINAL')),
  nyx_request_id TEXT,
  external_expires_at TEXT,
  external_decision TEXT NOT NULL DEFAULT 'PENDING' CHECK (external_decision IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
  external_decision_channel TEXT NOT NULL DEFAULT 'unknown' CHECK (external_decision_channel IN ('mobile', 'web', 'telegram', 'unknown')),
  external_decided_at TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TEXT,
  last_error_code TEXT,
  last_http_status INTEGER,
  last_checked_at TEXT,
  local_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (subject_id = tx_intent_id AND subject_id = tool_call_id),
  CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK (status <> 'DELIVERED' OR (nyx_request_id IS NOT NULL AND external_expires_at IS NOT NULL)),
  CHECK (status <> 'AMBIGUOUS' OR external_decision <> 'APPROVED'),
  UNIQUE (owner_nyx_user_id, provider, subject_type, subject_id)
)`;

const postgresTestStorageConfig = {
  backend: "postgres" as const,
  sqlite: { filename: ":memory:", busyTimeoutMs: 1_000, readonly: false },
  postgres: {
    connectionString: "postgres://gateway_user:TEST_ONLY_DSN_PASSWORD@memory.local/gateway",
    sslMode: "disable" as const,
    maxPoolSize: 2,
    statementTimeoutMs: 5_000
  }
};

function postgresAggregateInput(suffix: string, expiresAt = "2030-01-01T00:01:00.000Z") {
  const ownerNyxUserId = `postgres-owner-${suffix}`;
  const walletId = `postgres-wallet-${suffix}`;
  const intentId = `postgres-intent-${suffix}`;
  const approvalId = `postgres-approval-${suffix}`;
  const payloadHash = "1".repeat(64);
  const approvalContext = {
    ownerNyxUserId,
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
      from: `POSTGRESFROM${suffix}`,
      to: `POSTGRESTO${suffix}`,
      symbol: "ELF",
      humanAmount: "1",
      estimatedFee: "0.01"
    }
  };
  const authorizationHash = createApprovalAuthorizationHash(approvalContext);
  const projection = createApprovalDeliveryProjection({
    ...approvalContext,
    subject: { ...approvalContext.subject, authorizationHash }
  });
  return {
    wallet: { id: walletId, ownerNyxUserId, walletType: "EOA" as const, baseAddress: `POSTGRESBASE${suffix}`, storageRef: `postgres-storage-${suffix}`, createdAt: "2030-01-01T00:00:00.000Z", updatedAt: "2030-01-01T00:00:00.000Z" },
    intent: { id: intentId, ownerNyxUserId, walletId, operation: "TRANSFER" as const, chainId: "AELF" as const, fromAddress: `POSTGRESFROM${suffix}`, payloadHash, idempotencyKey: `postgres-key-${suffix}`, status: "PENDING_APPROVAL" as const, riskLevel: "HIGH" as const, expiresAt, createdAt: "2030-01-01T00:00:00.000Z", updatedAt: "2030-01-01T00:00:00.000Z" },
    approval: { id: approvalId, txIntentId: intentId, approverNyxUserId: ownerNyxUserId, provider: "NYXID" as const, channel: "NYXID" as const, status: "PENDING" as const, expiresAt, createdAt: "2030-01-01T00:00:00.000Z" },
    delivery: { id: `postgres-delivery-${suffix}`, approvalId, txIntentId: intentId, ownerNyxUserId, provider: "NYXID" as const, subjectType: "TX_INTENT" as const, subjectId: intentId, authorizationHash, operation: "TRANSFER" as const, payloadHash, projectionVersion: projection.projectionVersion, projectionJson: projection.arguments, projectionHash: projection.projectionHash, toolName: projection.toolName, toolCallId: projection.toolCallId, localExpiresAt: expiresAt, createdAt: "2030-01-01T00:00:00.000Z", updatedAt: "2030-01-01T00:00:00.000Z" }
  };
}

function regeneratePostgresAggregateIds(
  input: ReturnType<typeof postgresAggregateInput>,
  suffix: string
): ReturnType<typeof postgresAggregateInput> {
  const intentId = `${input.intent.id}-${suffix}`;
  const approvalId = `${input.approval.id}-${suffix}`;
  const authorizationHash = computeApprovalAuthorizationHash({
    subjectType: "TX_INTENT",
    subjectId: intentId,
    operation: input.intent.operation,
    payloadHash: input.intent.payloadHash,
    projectionVersion: input.delivery.projectionVersion,
    projectionHash: input.delivery.projectionHash
  });
  return {
    wallet: input.wallet,
    intent: { ...input.intent, id: intentId },
    approval: { ...input.approval, id: approvalId, txIntentId: intentId },
    delivery: {
      ...input.delivery,
      id: `${input.delivery.id}-${suffix}`,
      approvalId,
      txIntentId: intentId,
      subjectId: intentId,
      authorizationHash,
      toolCallId: intentId
    }
  };
}

async function stagePostgresDecision(
  bundle: RepositoryBundle,
  suffix: string,
  externalExpiresAt = "2030-01-01T00:01:00.000Z",
  options: {
    localExpiresAt?: string;
    decidedAt?: string;
    walletType?: "EOA" | "CA";
  } = {}
) {
  const baseInput = postgresAggregateInput(suffix, options.localExpiresAt);
  const input = options.walletType === "CA"
    ? {
        ...baseInput,
        wallet: {
          ...baseInput.wallet,
          walletType: "CA" as const,
          caHash: "a".repeat(64),
          caAddress: `POSTGRESCA${suffix}`
        }
      }
    : baseInput;
  await bundle.walletRepository.create(input.wallet);
  const created = await bundle.unitOfWork.createIntentWithApproval(input);
  if (created.delivery === undefined) throw new Error("Postgres delivery was not persisted");
  const deliveryClaim = await bundle.externalApprovalDeliveryRepository.claim({
    ownerNyxUserId: input.intent.ownerNyxUserId,
    deliveryId: created.delivery.id,
    leaseOwner: "postgres-delivery-worker",
    leaseExpiresAt: "2030-01-01T00:00:10.000Z",
    now: "2030-01-01T00:00:00.000Z"
  });
  if (deliveryClaim.outcome !== "CLAIMED") throw new Error("Postgres delivery claim did not win");
  const nyxRequestId = `nyx-${suffix}`;
  const delivered = await bundle.externalApprovalDeliveryRepository.markDelivered({
    ownerNyxUserId: input.intent.ownerNyxUserId,
    deliveryId: created.delivery.id,
    leaseOwner: "postgres-delivery-worker",
    leaseVersion: deliveryClaim.delivery.leaseVersion,
    nyxRequestId,
    externalExpiresAt,
    checkedAt: "2030-01-01T00:00:01.000Z"
  });
  const decisionClaim = await bundle.externalApprovalDeliveryRepository.claimDecision({
    ownerNyxUserId: input.intent.ownerNyxUserId,
    deliveryId: created.delivery.id,
    leaseOwner: "postgres-decision-worker",
    leaseExpiresAt: "2030-01-01T00:00:20.000Z",
    now: "2030-01-01T00:00:02.000Z"
  });
  if (decisionClaim.outcome !== "CLAIMED") throw new Error("Postgres decision claim did not win");
  return {
    input,
    delivery: delivered,
    decisionInput: {
      ownerNyxUserId: input.intent.ownerNyxUserId,
      deliveryId: created.delivery.id,
      decision: "APPROVED" as const,
      decidedAt: options.decidedAt ?? "2030-01-01T00:00:03.000Z",
      checkedAt: options.decidedAt ?? "2030-01-01T00:00:03.000Z",
      decisionChannel: "mobile" as const,
      leaseOwner: "postgres-decision-worker",
      leaseVersion: decisionClaim.delivery.leaseVersion,
      nyxRequestId,
      subjectId: created.delivery.subjectId,
      authorizationHash: created.delivery.authorizationHash,
      toolName: created.delivery.toolName,
      toolCallId: created.delivery.toolCallId
    }
  };
}
