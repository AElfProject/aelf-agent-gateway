import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import type { NyxApprovalRequestSnapshot } from "../../src/adapters/nyxid-approval-client.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import type { RepositoryBundle, StorageBackendConfig } from "../../src/db/client.js";
import { migratePostgresDatabase } from "../../src/db/migrate.js";
import {
  createPostgresClient,
  createPostgresRepositoryBundle,
  type PostgresQueryClient
} from "../../src/db/postgres-client.js";
import type { ExternalApprovalDelivery } from "../../src/domain/external-approval.js";
import {
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection
} from "../../src/domain/approval-projection.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import {
  createApprovalDeliveryWorker,
  type ApprovalDeliveryWorker
} from "../../src/workers/approval-delivery-worker.js";

const requirePostgres = process.env.GATEWAY_REQUIRE_POSTGRES_TESTS === "true";
const testRealPostgres = requirePostgres ? it : it.skip;

describe("Postgres multi-instance NyxID approval worker", () => {
  testRealPostgres("keeps create and recovery single-owner across two Gateway instances", async () => {
    const dsn = process.env.GATEWAY_POSTGRES_TEST_DSN;
    expect(dsn).toBeTruthy();
    if (!dsn) throw new Error("GATEWAY_POSTGRES_TEST_DSN is required");

    const clients = [postgresClient(dsn), postgresClient(dsn)];
    const bundles: RepositoryBundle[] = [];
    const workers: ApprovalDeliveryWorker[] = [];
    const aggregates: ReturnType<typeof aggregateInput>[] = [];
    try {
      const migrationClient = clients[0];
      if (migrationClient === undefined) throw new Error("Postgres migration client was not created");
      await migratePostgresDatabase(migrationClient);
      bundles.push(...clients.map((client) =>
        createPostgresRepositoryBundle(client, storageConfig(dsn))
      ));
      const firstBundle = bundles[0];
      const secondBundle = bundles[1];
      if (firstBundle === undefined || secondBundle === undefined) {
        throw new Error("Postgres repository bundles were not created");
      }

      let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
      let createCalls = 0;
      let recoverySnapshots: NyxApprovalRequestSnapshot[] = [];
      const requestExpiries = new Map<string, string>();
      const session = {
        async createApproval(_owner: string, input: { toolCallId: string }) {
          createCalls += 1;
          const id = `nyx-${input.toolCallId}`;
          const expiresAt = "2030-01-01T00:02:00.000Z";
          requestExpiries.set(id, expiresAt);
          return { id, status: "pending" as const, expiresAt };
        },
        async listApprovalRequests(_owner: string, input: { status: string; page: number; perPage: number }) {
          const requests = recoverySnapshots.filter((snapshot) => snapshot.status === input.status);
          return { requests, total: requests.length, page: input.page, perPage: input.perPage };
        },
        async getApprovalStatus(_owner: string, requestId: string) {
          return {
            status: "pending" as const,
            expiresAt: requestExpiries.get(requestId) ?? "2030-01-01T00:02:00.000Z"
          };
        }
      } as unknown as NyxApprovalSession;

      const normal = aggregateInput(`${crypto.randomUUID().replaceAll("-", "")}-normal`);
      aggregates.push(normal);
      const normalDelivery = await seedAggregate(firstBundle, normal);
      const normalWorkers = workerPair(firstBundle, secondBundle, session, () => nowMs, "normal");
      workers.push(...normalWorkers);
      await Promise.all(normalWorkers.map(async (worker) => await worker.runOnce()));
      const normalPersisted = await firstBundle.externalApprovalDeliveryRepository.getByOwner(
        normalDelivery.ownerNyxUserId,
        normalDelivery.id
      );
      expect(createCalls).toBe(1);
      expect(normalPersisted).toMatchObject({
        status: "DELIVERED",
        attemptCount: 1,
        nyxRequestId: `nyx-${normalDelivery.subjectId}`
      });
      await stopWorkers(normalWorkers);

      const unique = aggregateInput(`${crypto.randomUUID().replaceAll("-", "")}-unique`);
      aggregates.push(unique);
      const uniqueDelivery = await seedAggregate(firstBundle, unique);
      await strandClaim(firstBundle, uniqueDelivery);
      const uniqueSnapshot = recoverySnapshot(uniqueDelivery, "nyx-unique-recovered");
      recoverySnapshots = [uniqueSnapshot];
      requestExpiries.set(uniqueSnapshot.id, uniqueSnapshot.expiresAt);
      nowMs = Date.parse("2030-01-01T00:00:11.000Z");
      const recoveryWorkers = workerPair(firstBundle, secondBundle, session, () => nowMs, "unique");
      workers.push(...recoveryWorkers);
      await Promise.all(recoveryWorkers.map(async (worker) => await worker.runOnce()));
      const uniquePersisted = await secondBundle.externalApprovalDeliveryRepository.getByOwner(
        uniqueDelivery.ownerNyxUserId,
        uniqueDelivery.id
      );
      expect(createCalls).toBe(1);
      expect(uniquePersisted).toMatchObject({
        status: "DELIVERED",
        attemptCount: 2,
        nyxRequestId: uniqueSnapshot.id
      });
      await stopWorkers(recoveryWorkers);

      const ambiguous = aggregateInput(`${crypto.randomUUID().replaceAll("-", "")}-ambiguous`);
      aggregates.push(ambiguous);
      const ambiguousDelivery = await seedAggregate(firstBundle, ambiguous);
      await strandClaim(firstBundle, ambiguousDelivery);
      recoverySnapshots = [
        recoverySnapshot(ambiguousDelivery, "nyx-ambiguous-a"),
        recoverySnapshot(ambiguousDelivery, "nyx-ambiguous-b")
      ];
      const ambiguityWorkers = workerPair(firstBundle, secondBundle, session, () => nowMs, "ambiguous");
      workers.push(...ambiguityWorkers);
      await Promise.all(ambiguityWorkers.map(async (worker) => await worker.runOnce()));
      const ambiguousPersisted = await firstBundle.externalApprovalDeliveryRepository.getByOwner(
        ambiguousDelivery.ownerNyxUserId,
        ambiguousDelivery.id
      );
      expect(createCalls).toBe(1);
      expect(ambiguousPersisted).toMatchObject({
        status: "AMBIGUOUS",
        externalDecision: "PENDING",
        leaseOwner: null,
        attemptCount: 2
      });
      await expect(firstBundle.approvalEventRepository.getById(ambiguousDelivery.approvalId))
        .resolves.toMatchObject({ status: "PENDING" });
      await expect(secondBundle.txIntentRepository.getByOwner(
        ambiguousDelivery.ownerNyxUserId,
        ambiguousDelivery.txIntentId
      )).resolves.toMatchObject({ status: "PENDING_APPROVAL" });
      await stopWorkers(ambiguityWorkers);
    } finally {
      await stopWorkers(workers);
      const cleanupClient = clients[0];
      if (cleanupClient !== undefined) {
        for (const aggregate of aggregates.reverse()) {
          await cleanupAggregate(cleanupClient, aggregate);
        }
      }
      await Promise.allSettled(bundles.map(async (bundle) => await bundle.close()));
      if (bundles.length === 0) {
        await Promise.allSettled(clients.map(async (client) => await client.close()));
      }
    }
  });
});

function postgresClient(dsn: string): PostgresQueryClient {
  return createPostgresClient({
    connectionString: dsn,
    sslMode: "disable",
    maxPoolSize: 2,
    statementTimeoutMs: 5_000
  });
}

function storageConfig(dsn: string): StorageBackendConfig {
  return {
    backend: "postgres",
    sqlite: { filename: ":memory:", busyTimeoutMs: 1_000, readonly: false },
    postgres: {
      connectionString: dsn,
      sslMode: "disable",
      maxPoolSize: 2,
      statementTimeoutMs: 5_000
    }
  };
}

async function seedAggregate(
  bundle: RepositoryBundle,
  input: ReturnType<typeof aggregateInput>
): Promise<ExternalApprovalDelivery> {
  await bundle.walletRepository.create(input.wallet);
  const created = await bundle.unitOfWork.createIntentWithApproval(input);
  if (created.delivery === undefined) throw new Error("Postgres delivery was not persisted");
  return created.delivery;
}

async function strandClaim(bundle: RepositoryBundle, delivery: ExternalApprovalDelivery): Promise<void> {
  const claim = await bundle.externalApprovalDeliveryRepository.claim({
    ownerNyxUserId: delivery.ownerNyxUserId,
    deliveryId: delivery.id,
    leaseOwner: "crashed-postgres-worker",
    leaseExpiresAt: "2030-01-01T00:00:10.000Z",
    now: "2030-01-01T00:00:00.000Z"
  });
  if (claim.outcome !== "CLAIMED") throw new Error("Postgres crash setup claim did not win");
}

function workerPair(
  first: RepositoryBundle,
  second: RepositoryBundle,
  session: NyxApprovalSession,
  now: () => number,
  label: string
): [ApprovalDeliveryWorker, ApprovalDeliveryWorker] {
  return [
    durableWorker(first, session, `postgres-${label}-a`, now),
    durableWorker(second, session, `postgres-${label}-b`, now)
  ];
}

function durableWorker(
  bundle: RepositoryBundle,
  session: NyxApprovalSession,
  leaseOwner: string,
  now: () => number
): ApprovalDeliveryWorker {
  const service = new ApprovalDeliveryService({
    repository: bundle.externalApprovalDeliveryRepository,
    unitOfWork: bundle.unitOfWork,
    session,
    leaseOwner,
    now,
    jitter: () => 0,
    config: {
      baseRetryDelayMs: 1_000,
      maxRetryDelayMs: 8_000,
      recoveryPages: 2,
      recoveryPageSize: 10
    }
  });
  return createApprovalDeliveryWorker({
    repository: bundle.externalApprovalDeliveryRepository,
    service,
    leaseOwner,
    now,
    config: {
      enabled: false,
      intervalMs: 5_000,
      batchSize: 10,
      concurrency: 2,
      leaseDurationMs: 10_000
    }
  });
}

async function stopWorkers(workers: readonly ApprovalDeliveryWorker[]): Promise<void> {
  await Promise.allSettled(workers.map(async (worker) => await worker.stop()));
}

function recoverySnapshot(
  delivery: ExternalApprovalDelivery,
  id: string
): NyxApprovalRequestSnapshot {
  return {
    id,
    toolCallId: delivery.subjectId,
    toolName: delivery.toolName,
    projectionHash: delivery.projectionHash,
    status: "pending",
    createdAt: "2030-01-01T00:00:00.500Z",
    expiresAt: "2030-01-01T00:02:00.000Z"
  };
}

function aggregateInput(suffix: string) {
  const ownerNyxUserId = `postgres-owner-${suffix}`;
  const walletId = `postgres-wallet-${suffix}`;
  const intentId = `postgres-intent-${suffix}`;
  const approvalId = `postgres-approval-${suffix}`;
  const payloadHash = "1".repeat(64);
  const context = {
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
    expiresAt: "2030-01-01T00:01:00.000Z",
    payloadHash,
    projectionEvidence: {
      from: `FROM-${suffix}`,
      to: `TO-${suffix}`,
      symbol: "ELF",
      humanAmount: "1",
      estimatedFee: "0.01"
    }
  };
  const authorizationHash = createApprovalAuthorizationHash(context);
  const projection = createApprovalDeliveryProjection({
    ...context,
    subject: { ...context.subject, authorizationHash }
  });
  return {
    wallet: {
      id: walletId,
      ownerNyxUserId,
      walletType: "EOA" as const,
      baseAddress: `BASE-${suffix}`,
      storageRef: `storage-${suffix}`,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    },
    intent: {
      id: intentId,
      ownerNyxUserId,
      walletId,
      operation: "TRANSFER" as const,
      chainId: "AELF" as const,
      fromAddress: `FROM-${suffix}`,
      payloadHash,
      idempotencyKey: `key-${suffix}`,
      status: "PENDING_APPROVAL" as const,
      riskLevel: "HIGH" as const,
      expiresAt: "2030-01-01T00:01:00.000Z",
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    },
    approval: {
      id: approvalId,
      txIntentId: intentId,
      approverNyxUserId: ownerNyxUserId,
      provider: "NYXID" as const,
      channel: "NYXID" as const,
      status: "PENDING" as const,
      expiresAt: "2030-01-01T00:01:00.000Z",
      createdAt: "2030-01-01T00:00:00.000Z"
    },
    delivery: {
      id: `postgres-delivery-${suffix}`,
      approvalId,
      txIntentId: intentId,
      ownerNyxUserId,
      provider: "NYXID" as const,
      subjectType: "TX_INTENT" as const,
      subjectId: intentId,
      authorizationHash,
      operation: "TRANSFER" as const,
      payloadHash,
      projectionVersion: projection.projectionVersion,
      projectionJson: projection.arguments,
      projectionHash: projection.projectionHash,
      toolName: projection.toolName,
      toolCallId: projection.toolCallId,
      localExpiresAt: "2030-01-01T00:01:00.000Z",
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z"
    }
  };
}

async function cleanupAggregate(
  client: PostgresQueryClient,
  input: ReturnType<typeof aggregateInput>
): Promise<void> {
  await client.query("DELETE FROM external_approval_deliveries WHERE owner_nyx_user_id = $1", [input.intent.ownerNyxUserId]);
  await client.query("DELETE FROM approval_events WHERE id = $1", [input.approval.id]);
  await client.query("DELETE FROM tx_intents WHERE owner_nyx_user_id = $1", [input.intent.ownerNyxUserId]);
  await client.query("DELETE FROM wallet_profiles WHERE owner_nyx_user_id = $1", [input.intent.ownerNyxUserId]);
}
