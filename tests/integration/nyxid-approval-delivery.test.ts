import { describe, expect, it, vi } from "vitest";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import { ProviderCircuitBreaker } from "../../src/adapters/provider-circuit-breaker.js";
import type { GatewayUnitOfWork } from "../../src/db/unit-of-work.js";
import type { ExternalApprovalDeliveryRepository } from "../../src/db/repositories/external-approval-delivery-repository.js";
import { ApprovalProviderError } from "../../src/domain/approval-provider.js";
import type { ExternalApprovalDelivery } from "../../src/domain/external-approval.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { createApprovalDeliveryWorker } from "../../src/workers/approval-delivery-worker.js";

describe("NyxID approval delivery service", () => {
  it("skips non-leased delivery and decision inputs without provider work", async () => {
    const fixture = serviceFixture();
    await expect(fixture.service.processClaimedDelivery(deliveryFixture())).resolves.toEqual({
      outcome: "SKIPPED"
    });
    await expect(fixture.service.processClaimedDecision(deliveryFixture())).resolves.toEqual({
      outcome: "SKIPPED"
    });
    expect(fixture.session.createApproval).not.toHaveBeenCalled();
    expect(fixture.session.getApprovalStatus).not.toHaveBeenCalled();
  });

  it("creates one curated approval and persists its correlation", async () => {
    const delivery = deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 1,
      attemptCount: 1
    });
    const { service, repository, session } = serviceFixture();
    vi.mocked(session.createApproval).mockResolvedValue({
      id: "nyx-request-1",
      status: "pending",
      expiresAt: "2030-01-01T00:02:00.000Z"
    });

    await expect(service.processClaimedDelivery(delivery)).resolves.toEqual({ outcome: "DELIVERED" });
    expect(session.createApproval).toHaveBeenCalledWith(delivery.ownerNyxUserId, {
      toolName: delivery.toolName,
      toolCallId: delivery.subjectId,
      arguments: delivery.projectionJson,
      isDestructive: true,
      approvalMode: "per_request"
    });
    expect(repository.markDelivered).toHaveBeenCalledWith({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: "worker-a",
      leaseVersion: 1,
      nyxRequestId: "nyx-request-1",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      checkedAt: "2030-01-01T00:00:00.000Z"
    });
  });

  it("records uncertain create without issuing a second request in the same pass", async () => {
    const delivery = deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 1,
      attemptCount: 1
    });
    const { service, repository, session } = serviceFixture();
    vi.mocked(session.createApproval).mockRejectedValue(new Error("upstream details must not persist"));

    await expect(service.processClaimedDelivery(delivery)).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_CREATE_UNCERTAIN"
    });
    expect(session.createApproval).toHaveBeenCalledTimes(1);
    expect(session.listApprovalRequests).not.toHaveBeenCalled();
    expect(repository.markRetry).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "NYX_CREATE_UNCERTAIN",
      nextAttemptAt: "2030-01-01T00:00:01.000Z"
    }));
    expect(JSON.stringify(vi.mocked(repository.markRetry).mock.calls)).not.toContain("upstream details");
  });

  it.each([
    ["approved", "APPROVED"],
    ["rejected", "REJECTED"]
  ] as const)("maps verified %s status through the atomic UoW", async (status, decision) => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-request-1",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 2,
      attemptCount: 2
    });
    const { service, session, unitOfWork } = serviceFixture();
    vi.mocked(session.getApprovalStatus).mockResolvedValue({
      status,
      expiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2029-12-31T23:59:59.000Z",
      decisionChannel: "web"
    });

    await expect(service.processClaimedDecision(delivery)).resolves.toEqual({ outcome: decision });
    expect(unitOfWork.applyExternalDecision).toHaveBeenCalledWith({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      decision,
      decidedAt: "2029-12-31T23:59:59.000Z",
      checkedAt: "2030-01-01T00:00:00.000Z",
      decisionChannel: "web",
      leaseOwner: "worker-a",
      leaseVersion: 2,
      nyxRequestId: "nyx-request-1",
      subjectId: delivery.subjectId,
      authorizationHash: delivery.authorizationHash,
      toolName: delivery.toolName,
      toolCallId: delivery.toolCallId
    });
  });

  it("retries a transient expired status and accepts the delayed in-window approval", async () => {
    let nowMs = Date.parse("2030-01-01T00:02:30.000Z");
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-delayed-approval",
      localExpiresAt: "2030-01-01T00:05:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:03:00.000Z",
      leaseVersion: 2,
      attemptCount: 2
    });
    const fixture = serviceFixture({ now: () => nowMs });
    vi.mocked(fixture.session.getApprovalStatus)
      .mockResolvedValueOnce({
        status: "expired",
        expiresAt: "2030-01-01T00:02:00.000Z",
        decidedAt: null,
        decisionChannel: "unknown"
      })
      .mockResolvedValueOnce({
        status: "approved",
        expiresAt: "2030-01-01T00:02:00.000Z",
        decidedAt: "2030-01-01T00:01:59.000Z",
        decisionChannel: "web"
      });

    await expect(fixture.service.processClaimedDecision(delivery)).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_EXPIRY_GRACE"
    });
    expect(fixture.unitOfWork.applyExternalDecision).not.toHaveBeenCalled();

    nowMs = Date.parse("2030-01-01T00:02:40.000Z");
    await expect(fixture.service.processClaimedDecision(delivery)).resolves.toEqual({
      outcome: "APPROVED"
    });
    expect(fixture.unitOfWork.applyExternalDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: "APPROVED",
        decidedAt: "2030-01-01T00:01:59.000Z",
        checkedAt: "2030-01-01T00:02:40.000Z",
        decisionChannel: "web"
      })
    );
  });

  it("forces a send-time decision claim despite background backoff before reading Nyx status", async () => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-send-refresh",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      nextAttemptAt: "2030-01-01T00:01:00.000Z"
    });
    const claimed = deliveryFixture({
      ...delivery,
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 3,
      attemptCount: 3
    });
    const { service, repository, session, unitOfWork } = serviceFixture();
    vi.mocked(repository.claimDecisionForSend).mockResolvedValue({ outcome: "CLAIMED", delivery: claimed });
    vi.mocked(session.getApprovalStatus).mockResolvedValue({
      status: "approved",
      expiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2029-12-31T23:59:59.000Z",
      decisionChannel: "web"
    });

    await expect(service.refreshDecisionForSend(delivery)).resolves.toEqual({ outcome: "APPROVED" });
    expect(repository.claimDecisionForSend).toHaveBeenCalledWith({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      now: "2030-01-01T00:00:00.000Z"
    });
    expect(session.getApprovalStatus).toHaveBeenCalledWith(delivery.ownerNyxUserId, "nyx-send-refresh");
    expect(unitOfWork.applyExternalDecision).toHaveBeenCalledWith(expect.objectContaining({
      decision: "APPROVED",
      leaseVersion: 3
    }));
  });

  it("revalidates an already terminal decision without attempting a state regression", async () => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-terminal-refresh",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      externalDecision: "APPROVED",
      externalDecidedAt: "2029-12-31T23:59:59.000Z"
    });
    const { service, repository, session, unitOfWork } = serviceFixture();
    vi.mocked(session.getApprovalStatus).mockResolvedValue({
      status: "approved",
      expiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2029-12-31T23:59:59.000Z",
      decisionChannel: "unknown"
    });

    await expect(service.refreshDecisionForSend(delivery)).resolves.toEqual({ outcome: "APPROVED" });
    expect(repository.claimDecisionForSend).not.toHaveBeenCalled();
    expect(unitOfWork.applyExternalDecision).not.toHaveBeenCalled();
    expect(session.getApprovalStatus).toHaveBeenCalledTimes(1);
  });

  it("fails closed when terminal Nyx evidence changes during send refresh", async () => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-terminal-mismatch",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      externalDecision: "APPROVED",
      externalDecidedAt: "2029-12-31T23:59:59.000Z"
    });
    const { service, session, unitOfWork } = serviceFixture();
    vi.mocked(session.getApprovalStatus).mockResolvedValue({
      status: "rejected",
      expiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: "2029-12-31T23:59:59.000Z",
      decisionChannel: "web"
    });

    await expect(service.refreshDecisionForSend(delivery)).resolves.toEqual({
      outcome: "FAILED_TERMINAL",
      errorCode: "NYX_TERMINAL_DECISION_MISMATCH"
    });
    expect(unitOfWork.applyExternalDecision).not.toHaveBeenCalled();
  });

  it("keeps the local expiry as a hard send boundary", async () => {
    let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-cross-local",
      localExpiresAt: "2030-01-01T00:00:01.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z"
    });
    const claimed = deliveryFixture({
      ...delivery,
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 4
    });
    const fixture = serviceFixture({ now: () => nowMs });
    vi.mocked(fixture.repository.claimDecisionForSend).mockResolvedValue({ outcome: "CLAIMED", delivery: claimed });
    vi.mocked(fixture.session.getApprovalStatus).mockImplementation(async () => {
      nowMs = Date.parse("2030-01-01T00:00:01.500Z");
      return {
        status: "approved",
        expiresAt: "2030-01-01T00:02:00.000Z",
        decidedAt: "2030-01-01T00:00:00.500Z",
        decisionChannel: "web"
      };
    });

    await expect(fixture.service.refreshDecisionForSend(delivery)).resolves.toEqual({ outcome: "EXPIRED" });
    expect(fixture.unitOfWork.applyExternalDecision).toHaveBeenCalledWith(expect.objectContaining({
      decision: "EXPIRED",
      decidedAt: "2030-01-01T00:00:01.500Z",
      checkedAt: "2030-01-01T00:00:01.500Z"
    }));
  });

  it("accepts an in-window decision that propagates after the shorter external expiry", async () => {
    let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-cross-external",
      localExpiresAt: "2030-01-01T00:02:00.000Z",
      externalExpiresAt: "2030-01-01T00:00:01.000Z"
    });
    const claimed = deliveryFixture({
      ...delivery,
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 4
    });
    const fixture = serviceFixture({ now: () => nowMs });
    vi.mocked(fixture.repository.claimDecisionForSend).mockResolvedValue({ outcome: "CLAIMED", delivery: claimed });
    vi.mocked(fixture.session.getApprovalStatus).mockImplementation(async () => {
      nowMs = Date.parse("2030-01-01T00:00:01.500Z");
      return {
        status: "approved",
        expiresAt: "2030-01-01T00:00:01.000Z",
        decidedAt: "2030-01-01T00:00:00.500Z",
        decisionChannel: "web"
      };
    });

    await expect(fixture.service.refreshDecisionForSend(delivery)).resolves.toEqual({
      outcome: "APPROVED"
    });
    expect(fixture.unitOfWork.applyExternalDecision).toHaveBeenCalledWith(expect.objectContaining({
      decision: "APPROVED",
      decidedAt: "2030-01-01T00:00:00.500Z",
      checkedAt: "2030-01-01T00:00:01.500Z",
      decisionChannel: "web"
    }));
  });

  it("returns deterministic expiry before provider work for an already expired terminal delivery", async () => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-terminal-expired",
      localExpiresAt: "2030-01-01T00:00:00.000Z",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      externalDecision: "APPROVED",
      externalDecidedAt: "2029-12-31T23:59:59.000Z"
    });
    const fixture = serviceFixture();
    vi.mocked(fixture.session.getApprovalStatus).mockRejectedValue(new Error("provider offline"));

    await expect(fixture.service.refreshDecisionForSend(delivery)).resolves.toEqual({ outcome: "EXPIRED" });
    expect(fixture.session.getApprovalStatus).not.toHaveBeenCalled();
  });

  it("keeps pending and unavailable status outside the terminal UoW", async () => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-request-1",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 2
    });
    const pending = serviceFixture();
    vi.mocked(pending.session.getApprovalStatus).mockResolvedValue({
      status: "pending",
      expiresAt: "2030-01-01T00:02:00.000Z",
      decidedAt: null,
      decisionChannel: "unknown"
    });
    await expect(pending.service.processClaimedDecision(delivery)).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_DECISION_PENDING"
    });
    expect(pending.unitOfWork.applyExternalDecision).not.toHaveBeenCalled();

    const unavailable = serviceFixture();
    vi.mocked(unavailable.session.getApprovalStatus).mockRejectedValue(new Error("raw provider body"));
    await expect(unavailable.service.processClaimedDecision(delivery)).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_STATUS_UNAVAILABLE"
    });
    expect(unavailable.unitOfWork.applyExternalDecision).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: "unknown", expiresAt: "2030-01-01T00:02:00.000Z" }, "NYX_STATUS_MALFORMED"],
    [{ status: "approved", expiresAt: "2030-01-01T00:03:00.000Z" }, "NYX_STATUS_MISMATCH"]
  ] as const)("keeps malformed or mismatched status fail-closed", async (snapshot, errorCode) => {
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-request-1",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 2
    });
    const { service, session, repository, unitOfWork } = serviceFixture();
    vi.mocked(session.getApprovalStatus).mockResolvedValue(snapshot as never);

    await expect(service.processClaimedDecision(delivery)).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode
    });
    expect(repository.markDecisionRetry).toHaveBeenCalledWith(expect.objectContaining({ errorCode }));
    expect(unitOfWork.applyExternalDecision).not.toHaveBeenCalled();
  });

  it("opens only for transient provider failures and recovers through one half-open probe", async () => {
    let nowMs = Date.parse("2030-01-01T00:00:00.000Z");
    const circuitBreaker = new ProviderCircuitBreaker({
      timeoutMs: 1_000,
      failureThreshold: 1,
      openDurationMs: 10_000,
      now: () => nowMs
    });
    const delivery = deliveryFixture({
      status: "DELIVERED",
      nyxRequestId: "nyx-circuit",
      externalExpiresAt: "2030-01-01T00:02:00.000Z",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:01:00.000Z",
      leaseVersion: 2
    });
    const fixture = serviceFixture({ circuitBreaker, now: () => nowMs });
    vi.mocked(fixture.session.getApprovalStatus)
      .mockRejectedValueOnce(new ApprovalProviderError("APPROVAL_OWNER_MISMATCH"))
      .mockRejectedValueOnce(new Error("transient transport failure"))
      .mockResolvedValue({
        status: "pending",
        expiresAt: "2030-01-01T00:02:00.000Z",
        decidedAt: null,
        decisionChannel: "unknown"
      });

    await fixture.service.processClaimedDecision(delivery);
    expect(circuitBreaker.getState("nyxid-approval-status")).toBe("CLOSED");
    await fixture.service.processClaimedDecision(delivery);
    expect(circuitBreaker.getState("nyxid-approval-status")).toBe("OPEN");
    await fixture.service.processClaimedDecision(delivery);
    expect(fixture.session.getApprovalStatus).toHaveBeenCalledTimes(2);

    nowMs += 10_000;
    await fixture.service.processClaimedDecision(delivery);
    expect(fixture.session.getApprovalStatus).toHaveBeenCalledTimes(3);
    expect(circuitBreaker.getState("nyxid-approval-status")).toBe("CLOSED");
    circuitBreaker.dispose();
  });

  it("persists a sanitized retry when recovery history is unavailable", async () => {
    const fixture = serviceFixture();
    vi.mocked(fixture.session.listApprovalRequests).mockRejectedValue(new Error("raw history failure"));
    const delivery = deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 2,
      attemptCount: 2
    });

    await expect(fixture.service.processClaimedDelivery(delivery)).resolves.toEqual({
      outcome: "RETRY_SCHEDULED",
      errorCode: "NYX_RECOVERY_UNAVAILABLE"
    });
    expect(fixture.repository.markRetry).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "NYX_RECOVERY_UNAVAILABLE"
    }));
    expect(JSON.stringify(vi.mocked(fixture.repository.markRetry).mock.calls)).not.toContain("raw history failure");
  });

  it.each([
    ["create", new ApprovalProviderError("APPROVAL_OWNER_MISMATCH")],
    ["recovery", new ApprovalProviderError("APPROVAL_SESSION_REQUIRED")]
  ] as const)("terminalizes non-retriable %s provider failures", async (phase, providerError) => {
    const fixture = serviceFixture();
    const delivery = deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: phase === "create" ? 1 : 2,
      attemptCount: phase === "create" ? 1 : 2
    });
    if (phase === "create") {
      vi.mocked(fixture.session.createApproval).mockRejectedValue(providerError);
    } else {
      vi.mocked(fixture.session.listApprovalRequests).mockRejectedValue(providerError);
    }

    await expect(fixture.service.processClaimedDelivery(delivery)).resolves.toEqual({
      outcome: "FAILED_TERMINAL",
      errorCode: providerError.code
    });
    expect(fixture.repository.markFailed).toHaveBeenCalledWith({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: "worker-a",
      leaseVersion: delivery.leaseVersion,
      errorCode: providerError.code,
      checkedAt: "2030-01-01T00:00:00.000Z"
    });
    expect(fixture.repository.markRetry).not.toHaveBeenCalled();

    await expect(fixture.service.processClaimedDelivery(deliveryFixture({
      status: "FAILED_TERMINAL",
      lastErrorCode: providerError.code
    }))).resolves.toEqual({ outcome: "SKIPPED" });
    expect(fixture.session.createApproval).toHaveBeenCalledTimes(phase === "create" ? 1 : 0);
  });

  it("rejects invalid service configuration before any provider call", () => {
    expect(() => serviceFixture({
      leaseOwner: "",
      config: {
        baseRetryDelayMs: 1_000,
        maxRetryDelayMs: 8_000,
        recoveryPages: 2,
        recoveryPageSize: 10
      }
    })).toThrow(/configuration/iu);
    expect(() => serviceFixture({
      config: {
        baseRetryDelayMs: 1_000,
        maxRetryDelayMs: 8_000,
        recoveryPages: 2,
        recoveryPageSize: 10,
        providerTimeoutMs: 5_000,
        sendRefreshLeaseMs: 4_999
      }
    })).toThrow(/configuration/iu);
  });
});

describe("NyxID approval delivery worker", () => {
  it("commits the lease before invoking external delivery work", async () => {
    const events: string[] = [];
    const queued = deliveryFixture();
    const claimed = deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 1
    });
    const repository = workerRepository({
      listWork: vi.fn(async () => [queued]),
      claim: vi.fn(async () => {
        events.push("claim");
        return { outcome: "CLAIMED" as const, delivery: claimed };
      })
    });
    const service = {
      processClaimedDelivery: vi.fn(async () => {
        events.push("external");
        return { outcome: "DELIVERED" as const };
      }),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    const worker = createApprovalDeliveryWorker({
      repository,
      service,
      leaseOwner: "worker-a",
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      config: workerConfig()
    });

    await expect(worker.runOnce()).resolves.toEqual([{ outcome: "DELIVERED" }]);
    expect(events).toEqual(["claim", "external"]);
    await worker.stop();
  });

  it("coalesces overlapping runs and waits for in-flight work during stop", async () => {
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const claimed = deliveryFixture({
      status: "CLAIMED",
      leaseOwner: "worker-a",
      leaseExpiresAt: "2030-01-01T00:00:10.000Z",
      leaseVersion: 1
    });
    const repository = workerRepository({
      listWork: vi.fn(async () => [deliveryFixture()]),
      claim: vi.fn(async () => ({ outcome: "CLAIMED" as const, delivery: claimed }))
    });
    const service = {
      processClaimedDelivery: vi.fn(async () => {
        await blocked;
        return { outcome: "DELIVERED" as const };
      }),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    const worker = createApprovalDeliveryWorker({
      repository,
      service,
      leaseOwner: "worker-a",
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      config: workerConfig()
    });

    const first = worker.runOnce();
    const second = worker.runOnce();
    await vi.waitFor(() => {
      expect(vi.mocked(service.processClaimedDelivery)).toHaveBeenCalledTimes(1);
    });
    const stopping = worker.stop();
    release?.();
    await expect(Promise.all([first, second, stopping])).resolves.toBeDefined();
    await expect(worker.runOnce()).resolves.toEqual([]);
    expect(service.dispose).toHaveBeenCalledTimes(1);
    await expect(worker.stop()).resolves.toBeUndefined();
    expect(service.dispose).toHaveBeenCalledTimes(1);
  });

  it("bounds per-run concurrency", async () => {
    const queued = Array.from({ length: 8 }, (_, index) => deliveryFixture({ id: `delivery-${index}` }));
    let active = 0;
    let maximum = 0;
    const repository = workerRepository({
      listWork: vi.fn(async () => queued),
      claim: vi.fn(async (input) => ({
        outcome: "CLAIMED" as const,
        delivery: deliveryFixture({
          id: input.deliveryId,
          status: "CLAIMED",
          leaseOwner: "worker-a",
          leaseExpiresAt: "2030-01-01T00:00:10.000Z",
          leaseVersion: 1
        })
      }))
    });
    const service = {
      processClaimedDelivery: vi.fn(async () => {
        active += 1;
        maximum = Math.max(maximum, active);
        await Promise.resolve();
        active -= 1;
        return { outcome: "DELIVERED" as const };
      }),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    const worker = createApprovalDeliveryWorker({
      repository,
      service,
      leaseOwner: "worker-a",
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      config: { ...workerConfig(), batchSize: 8, concurrency: 2 }
    });

    await worker.runOnce();
    expect(maximum).toBe(2);
    await worker.stop();
  });

  it("isolates row failures while draining the bounded batch", async () => {
    const queued = [deliveryFixture({ id: "delivery-failed" }), deliveryFixture({ id: "delivery-ok" })];
    const repository = workerRepository({
      listWork: vi.fn(async () => queued),
      claim: vi.fn(async (input) => ({
        outcome: "CLAIMED" as const,
        delivery: deliveryFixture({
          id: input.deliveryId,
          status: "CLAIMED",
          leaseOwner: "worker-a",
          leaseExpiresAt: "2030-01-01T00:00:10.000Z",
          leaseVersion: 1
        })
      }))
    });
    const service = {
      processClaimedDelivery: vi.fn(async (delivery: ExternalApprovalDelivery) => {
        if (delivery.id === "delivery-failed") throw new Error("poisoned row");
        return { outcome: "DELIVERED" as const };
      }),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    const worker = createApprovalDeliveryWorker({
      repository,
      service,
      leaseOwner: "worker-a",
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      config: workerConfig()
    });

    await expect(worker.runOnce()).rejects.toThrow(/one or more work items/iu);
    expect(service.processClaimedDelivery).toHaveBeenCalledTimes(2);
    await worker.stop();
    expect(service.dispose).toHaveBeenCalledTimes(1);
  });

  it("returns sanitized outcomes for contended and disappeared rows", async () => {
    const queued = [deliveryFixture({ id: "delivery-contended" }), deliveryFixture({ id: "delivery-missing" })];
    const repository = workerRepository({
      listWork: vi.fn(async () => queued),
      claim: vi.fn(async (input) => input.deliveryId === "delivery-contended"
        ? { outcome: "CONTENDED" as const, delivery: deliveryFixture({ id: input.deliveryId }) }
        : { outcome: "NOT_FOUND" as const })
    });
    const service = {
      processClaimedDelivery: vi.fn(),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    const worker = createApprovalDeliveryWorker({
      repository,
      service,
      leaseOwner: "worker-a",
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      config: workerConfig()
    });

    await expect(worker.runOnce()).resolves.toEqual([
      { outcome: "CONTENDED" },
      { outcome: "SKIPPED" }
    ]);
    expect(service.processClaimedDelivery).not.toHaveBeenCalled();
    await worker.stop();
  });

  it("reports scheduled failures without arguments and clears its timer", async () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      const repository = workerRepository({
        listWork: vi.fn(async () => {
          throw new Error("scheduled repository failure");
        })
      });
      const service = {
        processClaimedDelivery: vi.fn(),
        processClaimedDecision: vi.fn(),
        dispose: vi.fn()
      } as unknown as ApprovalDeliveryService;
      const worker = createApprovalDeliveryWorker({
        repository,
        service,
        leaseOwner: "worker-a",
        now: () => Date.parse("2030-01-01T00:00:00.000Z"),
        onError,
        config: { ...workerConfig(), enabled: true, intervalMs: 1_000 }
      });

      await vi.advanceTimersByTimeAsync(1_000);
      expect(onError).toHaveBeenCalledWith();
      await worker.stop();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(service.dispose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects invalid worker configuration synchronously", () => {
    const service = {
      processClaimedDelivery: vi.fn(),
      processClaimedDecision: vi.fn(),
      dispose: vi.fn()
    } as unknown as ApprovalDeliveryService;
    expect(() => createApprovalDeliveryWorker({
      repository: workerRepository(),
      service,
      leaseOwner: "",
      config: workerConfig()
    })).toThrow(/configuration/iu);
  });
});

function serviceFixture(overrides: Partial<ConstructorParameters<typeof ApprovalDeliveryService>[0]> = {}) {
  const repository = {
    claimDecisionForSend: vi.fn(),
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
      recoveryPageSize: 10,
      expiryGraceMs: 120_000
    },
    ...overrides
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

function workerConfig() {
  return {
    enabled: false,
    intervalMs: 5_000,
    batchSize: 10,
    concurrency: 2,
    leaseDurationMs: 10_000
  };
}

function workerRepository(
  overrides: Partial<ExternalApprovalDeliveryRepository> = {}
): ExternalApprovalDeliveryRepository {
  return {
    listWork: vi.fn(async () => []),
    claim: vi.fn(async () => ({ outcome: "NOT_FOUND" as const })),
    listDecisionWork: vi.fn(async () => []),
    claimDecision: vi.fn(async () => ({ outcome: "NOT_FOUND" as const })),
    ...overrides
  } as unknown as ExternalApprovalDeliveryRepository;
}
