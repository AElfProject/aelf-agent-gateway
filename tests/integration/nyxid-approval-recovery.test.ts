import { describe, expect, it, vi } from "vitest";
import type { NyxApprovalRequestSnapshot } from "../../src/adapters/nyxid-approval-client.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import {
  createSqliteRepositoryBundle,
  type RepositoryBundle
} from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import type { ExternalApprovalDeliveryRepository } from "../../src/db/repositories/external-approval-delivery-repository.js";
import type { GatewayUnitOfWork } from "../../src/db/unit-of-work.js";
import { ApprovalProviderError } from "../../src/domain/approval-provider.js";
import type { ExternalApprovalDelivery } from "../../src/domain/external-approval.js";
import {
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection
} from "../../src/domain/approval-projection.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { createApprovalDeliveryWorker } from "../../src/workers/approval-delivery-worker.js";

describe("NyxID uncertain approval recovery", () => {
  it("adopts one exact persisted-subject match without another create", async () => {
    const delivery = uncertainDelivery();
    const { service, repository, session } = serviceFixture();
    vi.mocked(session.listApprovalRequests).mockImplementation(async (_owner, input) => ({
      requests: input.status === "pending" ? [snapshotFixture()] : [],
      total: input.status === "pending" ? 1 : 0,
      page: input.page,
      perPage: input.perPage
    }));

    await expect(service.processClaimedDelivery(delivery)).resolves.toEqual({ outcome: "RECOVERED" });
    expect(session.createApproval).not.toHaveBeenCalled();
    expect(repository.markDelivered).toHaveBeenCalledWith(expect.objectContaining({
      nyxRequestId: "nyx-recovered-1",
      externalExpiresAt: "2030-01-01T00:02:00.000Z"
    }));
  });

  it("schedules retry when bounded history has no compatible match", async () => {
    const { service, repository, session } = serviceFixture();
    vi.mocked(session.listApprovalRequests).mockImplementation(async (_owner, input) => ({
      requests: [snapshotFixture({ toolCallId: "other-intent" })],
      total: 1,
      page: input.page,
      perPage: input.perPage
    }));

    await expect(service.processClaimedDelivery(uncertainDelivery())).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_RECOVERY_NOT_FOUND"
    });
    expect(session.createApproval).not.toHaveBeenCalled();
    expect(repository.markRetry).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "NYX_RECOVERY_NOT_FOUND"
    }));
  });

  it.each([
    ["tool name", { toolName: "aelf.dao.vote" }],
    ["projection/authorization binding", { projectionHash: "d".repeat(64) }],
    ["stale creation", { createdAt: "2029-12-31T23:59:59.999Z" }],
    ["future creation", { createdAt: "2030-01-01T00:01:00.001Z" }],
    ["malformed creation", { createdAt: "not-a-timestamp" }],
    ["malformed expiry", { expiresAt: "not-a-timestamp" }],
    ["non-positive lifetime", {
      createdAt: "2030-01-01T00:00:00.500Z",
      expiresAt: "2030-01-01T00:00:00.500Z"
    }]
  ] as const)("ignores an exact-subject candidate with mismatched %s", async (_label, mismatch) => {
    const { service, repository, session, unitOfWork } = serviceFixture();
    vi.mocked(session.listApprovalRequests).mockImplementation(async (_owner, input) => ({
      requests: input.status === "pending" ? [snapshotFixture(mismatch)] : [],
      total: input.status === "pending" ? 1 : 0,
      page: input.page,
      perPage: input.perPage
    }));

    await expect(service.processClaimedDelivery(uncertainDelivery())).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_RECOVERY_NOT_FOUND"
    });
    expect(repository.markDelivered).not.toHaveBeenCalled();
    expect(repository.markRetry).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "NYX_RECOVERY_NOT_FOUND"
    }));
    expect(unitOfWork.applyExternalDecision).not.toHaveBeenCalled();
    expect(session.createApproval).not.toHaveBeenCalled();
  });

  it("quarantines multiple exact matches and never authorizes locally", async () => {
    const { service, repository, session, unitOfWork } = serviceFixture();
    vi.mocked(session.listApprovalRequests).mockImplementation(async (_owner, input) => ({
      requests: input.status === "pending"
        ? [snapshotFixture(), snapshotFixture({ id: "nyx-recovered-2" })]
        : [],
      total: input.status === "pending" ? 2 : 0,
      page: input.page,
      perPage: input.perPage
    }));

    await expect(service.processClaimedDelivery(uncertainDelivery())).resolves.toEqual({
      outcome: "AMBIGUOUS",
      errorCode: "NYX_RECOVERY_AMBIGUOUS"
    });
    expect(repository.markAmbiguous).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "NYX_RECOVERY_AMBIGUOUS"
    }));
    expect(session.createApproval).not.toHaveBeenCalled();
    expect(unitOfWork.applyExternalDecision).not.toHaveBeenCalled();
  });

  it("recovers an accepted create after restart without issuing a duplicate request", async () => {
    await withSqliteAggregate(async (bundle, delivery) => {
      let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
      let createCalls = 0;
      const recovered = snapshotFixture({
        toolCallId: delivery.subjectId,
        toolName: delivery.toolName,
        projectionHash: delivery.projectionHash
      });
      const session = durableSession({
        createApproval: async () => {
          createCalls += 1;
          return { id: recovered.id, status: recovered.status, expiresAt: recovered.expiresAt };
        },
        listApprovalRequests: async (_owner, input) => ({
          requests: input.status === recovered.status ? [recovered] : [],
          total: input.status === recovered.status ? 1 : 0,
          page: input.page,
          perPage: input.perPage
        })
      });
      const first = durableWorker(bundle, session, "crash-worker-a", () => nowMs, async (point) => {
        if (point === "after-create-accepted") throw new Error("injected create acceptance crash");
      });

      await expect(first.runOnce()).rejects.toThrow(/approval delivery worker/iu);
      const stranded = await bundle.externalApprovalDeliveryRepository.getByOwner(delivery.ownerNyxUserId, delivery.id);
      expect(stranded).toMatchObject({ status: "CLAIMED", attemptCount: 1, nyxRequestId: null });
      await first.stop();

      nowMs = Date.parse("2030-01-01T00:00:11.000Z");
      const restarted = durableWorker(bundle, session, "crash-worker-b", () => nowMs);
      await expect(restarted.runOnce()).resolves.toEqual([{ outcome: "RECOVERED" }]);
      expect(createCalls).toBe(1);
      await expect(bundle.externalApprovalDeliveryRepository.getByOwner(delivery.ownerNyxUserId, delivery.id))
        .resolves.toMatchObject({ status: "DELIVERED", nyxRequestId: recovered.id, attemptCount: 2 });
      await restarted.stop();
    });
  });

  it("recovers a lease-only crash before allowing a later create", async () => {
    await withSqliteAggregate(async (bundle, delivery) => {
      let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
      let createCalls = 0;
      const session = durableSession({
        createApproval: async () => {
          createCalls += 1;
          return { id: "nyx-created-after-recovery", status: "pending", expiresAt: "2030-01-01T00:02:00.000Z" };
        },
        listApprovalRequests: async (_owner, input) => ({
          requests: [], total: 0, page: input.page, perPage: input.perPage
        })
      });
      const first = durableWorker(bundle, session, "lease-worker-a", () => nowMs, undefined, async () => {
        throw new Error("injected post-claim crash");
      });

      await expect(first.runOnce()).rejects.toThrow(/approval delivery worker/iu);
      expect(createCalls).toBe(0);
      await first.stop();

      nowMs = Date.parse("2030-01-01T00:00:11.000Z");
      const recovery = durableWorker(bundle, session, "lease-worker-b", () => nowMs);
      await expect(recovery.runOnce()).resolves.toEqual([{
        outcome: "RETRY_SCHEDULED",
        errorCode: "NYX_RECOVERY_NOT_FOUND"
      }]);
      expect(createCalls).toBe(0);
      await recovery.stop();

      nowMs = Date.parse("2030-01-01T00:00:13.000Z");
      const create = durableWorker(bundle, session, "lease-worker-c", () => nowMs);
      await expect(create.runOnce()).resolves.toEqual([{ outcome: "DELIVERED" }]);
      expect(createCalls).toBe(1);
      await expect(bundle.externalApprovalDeliveryRepository.getByOwner(delivery.ownerNyxUserId, delivery.id))
        .resolves.toMatchObject({ status: "DELIVERED", nyxRequestId: "nyx-created-after-recovery" });
      await create.stop();
    });
  });

  it("reuses committed correlation after a post-persistence crash", async () => {
    await withSqliteAggregate(async (bundle, delivery) => {
      let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
      let createCalls = 0;
      const session = durableSession({
        createApproval: async () => {
          createCalls += 1;
          return { id: "nyx-persisted", status: "pending", expiresAt: "2030-01-01T00:02:00.000Z" };
        },
        getApprovalStatus: async () => ({
          status: "pending",
          expiresAt: "2030-01-01T00:02:00.000Z",
          decidedAt: null,
          decisionChannel: "unknown"
        })
      });
      const first = durableWorker(bundle, session, "persist-worker-a", () => nowMs, async (point) => {
        if (point === "after-correlation-persisted") throw new Error("injected persisted correlation crash");
      });

      await expect(first.runOnce()).rejects.toThrow(/approval delivery worker/iu);
      await expect(bundle.externalApprovalDeliveryRepository.getByOwner(delivery.ownerNyxUserId, delivery.id))
        .resolves.toMatchObject({ status: "DELIVERED", nyxRequestId: "nyx-persisted", leaseOwner: null });
      await first.stop();

      nowMs = Date.parse("2030-01-01T00:00:01.000Z");
      const restarted = durableWorker(bundle, session, "persist-worker-b", () => nowMs);
      await expect(restarted.runOnce()).resolves.toEqual([{
        outcome: "RETRY_SCHEDULED",
        errorCode: "NYX_DECISION_PENDING"
      }]);
      expect(createCalls).toBe(1);
      await restarted.stop();
    });
  });

  it.each(["after-status-read", "before-terminal-commit"] as const)(
    "replays safely after the %s failpoint",
    async (failpoint) => {
      await withSqliteAggregate(async (bundle, delivery) => {
        let nowMs = Date.parse("2030-01-01T00:00:02.000Z");
        await persistNyxCorrelation(bundle, delivery, "nyx-terminal");
        const session = durableSession({
          getApprovalStatus: async () => ({
            status: "approved",
            expiresAt: "2030-01-01T00:02:00.000Z",
            decidedAt: "2030-01-01T00:00:01.000Z",
            decisionChannel: "web"
          })
        });
        const first = durableWorker(bundle, session, "terminal-worker-a", () => nowMs, async (point) => {
          if (point === failpoint) throw new Error(`injected ${failpoint}`);
        });

        await expect(first.runOnce()).rejects.toThrow(/approval delivery worker/iu);
        await expect(bundle.approvalEventRepository.getById(delivery.approvalId))
          .resolves.toMatchObject({ status: "PENDING" });
        await expect(bundle.txIntentRepository.getByOwner(delivery.ownerNyxUserId, delivery.txIntentId))
          .resolves.toMatchObject({ status: "PENDING_APPROVAL" });
        await first.stop();

        nowMs = Date.parse("2030-01-01T00:00:13.000Z");
        const restarted = durableWorker(bundle, session, "terminal-worker-b", () => nowMs);
        await expect(restarted.runOnce()).resolves.toEqual([{ outcome: "APPROVED" }]);
        await expect(bundle.approvalEventRepository.getById(delivery.approvalId))
          .resolves.toMatchObject({ status: "APPROVED" });
        await expect(bundle.txIntentRepository.getByOwner(delivery.ownerNyxUserId, delivery.txIntentId))
          .resolves.toMatchObject({ status: "APPROVED" });
        await restarted.stop();
      });
    }
  );

  it("keeps an atomic terminal commit after the post-commit failpoint", async () => {
    await withSqliteAggregate(async (bundle, delivery) => {
      const nowMs = Date.parse("2030-01-01T00:00:02.000Z");
      await persistNyxCorrelation(bundle, delivery, "nyx-terminal-committed");
      let statusCalls = 0;
      const session = durableSession({
        getApprovalStatus: async () => {
          statusCalls += 1;
          return {
            status: "approved",
            expiresAt: "2030-01-01T00:02:00.000Z",
            decidedAt: "2030-01-01T00:00:01.000Z",
            decisionChannel: "web"
          };
        }
      });
      const first = durableWorker(bundle, session, "commit-worker-a", () => nowMs, async (point) => {
        if (point === "after-terminal-commit") throw new Error("injected post-commit crash");
      });

      await expect(first.runOnce()).rejects.toThrow(/approval delivery worker/iu);
      await expect(bundle.approvalEventRepository.getById(delivery.approvalId))
        .resolves.toMatchObject({ status: "APPROVED" });
      await expect(bundle.txIntentRepository.getByOwner(delivery.ownerNyxUserId, delivery.txIntentId))
        .resolves.toMatchObject({ status: "APPROVED" });
      await first.stop();

      const restarted = durableWorker(bundle, session, "commit-worker-b", () => nowMs);
      await expect(restarted.runOnce()).resolves.toEqual([]);
      expect(statusCalls).toBe(1);
      await restarted.stop();
    });
  });

  it("parks a non-retriable decision error until effective expiry without more HTTP", async () => {
    await withSqliteAggregate(async (bundle, delivery) => {
      let nowMs = Date.parse("2030-01-01T00:00:02.000Z");
      await persistNyxCorrelation(bundle, delivery, "nyx-remediation");
      let statusCalls = 0;
      const session = durableSession({
        getApprovalStatus: async () => {
          statusCalls += 1;
          throw new ApprovalProviderError("APPROVAL_OWNER_MISMATCH");
        }
      });
      const first = durableWorker(bundle, session, "remediation-worker-a", () => nowMs);

      await expect(first.runOnce()).resolves.toEqual([{
        outcome: "FAILED_TERMINAL",
        errorCode: "APPROVAL_OWNER_MISMATCH"
      }]);
      await expect(bundle.externalApprovalDeliveryRepository.getByOwner(delivery.ownerNyxUserId, delivery.id))
        .resolves.toMatchObject({
          status: "DELIVERED",
          externalDecision: "PENDING",
          nextAttemptAt: "2030-01-01T00:01:00.000Z",
          lastErrorCode: "APPROVAL_OWNER_MISMATCH",
          leaseOwner: null
        });
      expect(statusCalls).toBe(1);
      await first.stop();

      nowMs = Date.parse("2030-01-01T00:00:59.000Z");
      const parked = durableWorker(bundle, session, "remediation-worker-b", () => nowMs);
      await expect(parked.runOnce()).resolves.toEqual([]);
      expect(statusCalls).toBe(1);
      await parked.stop();

      nowMs = Date.parse("2030-01-01T00:01:00.000Z");
      const expired = durableWorker(bundle, session, "remediation-worker-c", () => nowMs);
      await expect(expired.runOnce()).resolves.toEqual([{ outcome: "EXPIRED" }]);
      expect(statusCalls).toBe(1);
      await expect(bundle.approvalEventRepository.getById(delivery.approvalId))
        .resolves.toMatchObject({ status: "EXPIRED" });
      await expect(bundle.txIntentRepository.getByOwner(delivery.ownerNyxUserId, delivery.txIntentId))
        .resolves.toMatchObject({ status: "EXPIRED" });
      await expired.stop();
    });
  });
});

function uncertainDelivery() {
  return deliveryFixture({
    status: "CLAIMED",
    leaseOwner: "worker-a",
    leaseExpiresAt: "2030-01-01T00:00:10.000Z",
    leaseVersion: 2,
    attemptCount: 2,
    lastErrorCode: "NYX_CREATE_UNCERTAIN"
  });
}

function snapshotFixture(overrides: Partial<NyxApprovalRequestSnapshot> = {}): NyxApprovalRequestSnapshot {
  return {
    id: "nyx-recovered-1",
    toolCallId: "intent-1",
    toolName: "aelf.transfer",
    projectionHash: "c".repeat(64),
    status: "pending",
    createdAt: "2030-01-01T00:00:00.500Z",
    expiresAt: "2030-01-01T00:02:00.000Z",
    ...overrides
  };
}

function serviceFixture() {
  const repository = {
    markDelivered: vi.fn(async () => deliveryFixture()),
    markRetry: vi.fn(async () => deliveryFixture({ status: "RETRY_WAIT" })),
    markDecisionRetry: vi.fn(async () => deliveryFixture({ status: "DELIVERED" })),
    markAmbiguous: vi.fn(async () => deliveryFixture({ status: "AMBIGUOUS" })),
    markFailed: vi.fn(async () => deliveryFixture({ status: "FAILED_TERMINAL" }))
  } as unknown as ExternalApprovalDeliveryRepository;
  const unitOfWork = {
    applyExternalDecision: vi.fn(async () => ({
      intent: {},
      approval: {},
      delivery: deliveryFixture({ status: "DELIVERED" })
    }))
  } as unknown as GatewayUnitOfWork;
  const session = {
    createApproval: vi.fn(),
    listApprovalRequests: vi.fn(),
    getApprovalStatus: vi.fn()
  } as unknown as NyxApprovalSession;
  const service = new ApprovalDeliveryService({
    repository,
    unitOfWork,
    session,
    leaseOwner: "worker-a",
    now: () => Date.parse("2030-01-01T00:00:00.000Z"),
    jitter: () => 0,
    config: {
      baseRetryDelayMs: 1_000,
      maxRetryDelayMs: 8_000,
      recoveryPages: 2,
      recoveryPageSize: 10
    }
  });
  return { service, repository, unitOfWork, session };
}

function deliveryFixture(overrides: Partial<ExternalApprovalDelivery> = {}): ExternalApprovalDelivery {
  return {
    id: "delivery-1",
    approvalId: "approval-1",
    txIntentId: "intent-1",
    ownerNyxUserId: "owner-1",
    provider: "NYXID",
    subjectType: "TX_INTENT",
    subjectId: "intent-1",
    authorizationHash: "a".repeat(64),
    operation: "TRANSFER",
    payloadHash: "b".repeat(64),
    projectionVersion: 1,
    projectionJson: '{"amount":"1","chainId":"AELF","from":"FROM","memo":null,"riskLevel":"HIGH","symbol":"ELF","to":"TO"}',
    projectionHash: "c".repeat(64),
    toolName: "aelf.transfer",
    toolCallId: "intent-1",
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
    lastCheckedAt: null,
    localExpiresAt: "2030-01-01T00:01:00.000Z",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z",
    ...overrides
  };
}

async function withSqliteAggregate(
  run: (bundle: RepositoryBundle, delivery: ExternalApprovalDelivery) => Promise<void>
): Promise<void> {
  const db = await bootstrapDatabase({ filename: ":memory:" });
  const bundle = createSqliteRepositoryBundle(db, { closeClient: true });
  try {
    const input = aggregateInput("sqlite");
    await bundle.walletRepository.create(input.wallet);
    const created = await bundle.unitOfWork.createIntentWithApproval(input);
    if (created.delivery === undefined) throw new Error("SQLite delivery was not persisted");
    await run(bundle, created.delivery);
  } finally {
    await bundle.close();
  }
}

function aggregateInput(suffix: string) {
  const ownerNyxUserId = `owner-${suffix}`;
  const walletId = `wallet-${suffix}`;
  const intentId = `intent-${suffix}`;
  const approvalId = `approval-${suffix}`;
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
      id: `delivery-${suffix}`,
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

function durableSession(overrides: Partial<NyxApprovalSession>): NyxApprovalSession {
  return {
    createApproval: vi.fn(),
    listApprovalRequests: vi.fn(async (_owner, input) => ({
      requests: [], total: 0, page: input.page, perPage: input.perPage
    })),
    getApprovalStatus: vi.fn(),
    ...overrides
  } as unknown as NyxApprovalSession;
}

function durableWorker(
  bundle: RepositoryBundle,
  session: NyxApprovalSession,
  leaseOwner: string,
  now: () => number,
  serviceFault?: ConstructorParameters<typeof ApprovalDeliveryService>[0]["faultInjector"],
  workerFault?: Parameters<typeof createApprovalDeliveryWorker>[0]["faultInjector"]
) {
  const service = new ApprovalDeliveryService({
    repository: bundle.externalApprovalDeliveryRepository,
    unitOfWork: bundle.unitOfWork,
    session,
    leaseOwner,
    now,
    jitter: () => 0,
    ...(serviceFault === undefined ? {} : { faultInjector: serviceFault }),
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
    ...(workerFault === undefined ? {} : { faultInjector: workerFault }),
    config: {
      enabled: false,
      intervalMs: 5_000,
      batchSize: 10,
      concurrency: 2,
      leaseDurationMs: 10_000
    }
  });
}

async function persistNyxCorrelation(
  bundle: RepositoryBundle,
  delivery: ExternalApprovalDelivery,
  nyxRequestId: string
): Promise<void> {
  const claimed = await bundle.externalApprovalDeliveryRepository.claim({
    ownerNyxUserId: delivery.ownerNyxUserId,
    deliveryId: delivery.id,
    leaseOwner: "setup-worker",
    leaseExpiresAt: "2030-01-01T00:00:10.000Z",
    now: "2030-01-01T00:00:00.000Z"
  });
  if (claimed.outcome !== "CLAIMED") throw new Error("Setup delivery claim did not win");
  await bundle.externalApprovalDeliveryRepository.markDelivered({
    ownerNyxUserId: delivery.ownerNyxUserId,
    deliveryId: delivery.id,
    leaseOwner: "setup-worker",
    leaseVersion: claimed.delivery.leaseVersion,
    nyxRequestId,
    externalExpiresAt: "2030-01-01T00:02:00.000Z",
    checkedAt: "2030-01-01T00:00:01.000Z"
  });
}
