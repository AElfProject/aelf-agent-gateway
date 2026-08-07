import type {
  NyxApprovalDecisionSnapshot,
  NyxApprovalRequestSnapshot,
  NyxApprovalStatus
} from "../adapters/nyxid-approval-client.js";
import type { NyxApprovalSession } from "../adapters/nyxid-approval-session.js";
import { ProviderCircuitBreaker } from "../adapters/provider-circuit-breaker.js";
import type { ExternalApprovalDeliveryRepository } from "../db/repositories/external-approval-delivery-repository.js";
import type { GatewayUnitOfWork } from "../db/unit-of-work.js";
import { ApprovalProviderError } from "../domain/approval-provider.js";
import type { ExternalApprovalDelivery } from "../domain/external-approval.js";
import {
  resolveNyxTerminalDecision,
  type ApprovalCoordinatorOutcome
} from "./approval-coordinator.js";

export type ApprovalDeliveryWorkKind = "CREATE" | "RECOVER" | "POLL" | "SKIP";

export interface ClassifyApprovalDeliveryWorkInput {
  readonly leaseOwner: string;
  readonly now: string;
}

export function classifyApprovalDeliveryWork(
  delivery: ExternalApprovalDelivery,
  input: ClassifyApprovalDeliveryWorkInput
): ApprovalDeliveryWorkKind {
  const now = requireTimestamp(input.now);
  const leaseExpiresAt = delivery.leaseExpiresAt === null ? Number.NaN : Date.parse(delivery.leaseExpiresAt);
  const hasCurrentLease = delivery.leaseOwner === input.leaseOwner &&
    !Number.isNaN(leaseExpiresAt) &&
    leaseExpiresAt > now;
  if (!hasCurrentLease) {
    return "SKIP";
  }
  if (delivery.status === "DELIVERED" && delivery.externalDecision === "PENDING") {
    return "POLL";
  }
  if (delivery.status !== "CLAIMED") {
    return "SKIP";
  }
  if (delivery.lastErrorCode === "NYX_RECOVERY_NOT_FOUND") {
    return "CREATE";
  }
  return delivery.attemptCount > 1 || delivery.lastErrorCode === "NYX_CREATE_UNCERTAIN"
    ? "RECOVER"
    : "CREATE";
}

export interface ComputeApprovalRetryAtInput {
  readonly attemptCount: number;
  readonly nowMs: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
  readonly jitterRatio: number;
}

export function computeApprovalRetryAt(input: ComputeApprovalRetryAtInput): string {
  if (
    !Number.isSafeInteger(input.attemptCount) ||
    input.attemptCount < 1 ||
    !Number.isFinite(input.nowMs) ||
    !Number.isSafeInteger(input.baseDelayMs) ||
    input.baseDelayMs < 1 ||
    !Number.isSafeInteger(input.maxDelayMs) ||
    input.maxDelayMs < input.baseDelayMs ||
    !Number.isFinite(input.jitterRatio) ||
    input.jitterRatio < 0 ||
    input.jitterRatio > 1
  ) {
    throw new Error("Approval retry policy is invalid");
  }
  const exponent = Math.min(input.attemptCount - 1, 30);
  const exponential = Math.min(input.maxDelayMs, input.baseDelayMs * (2 ** exponent));
  const delay = Math.min(input.maxDelayMs, Math.round(exponential * (1 + input.jitterRatio)));
  return new Date(input.nowMs + delay).toISOString();
}

export type ApprovalDeliveryFailpoint =
  | "after-create-accepted"
  | "after-correlation-persisted"
  | "after-recovery-match"
  | "after-status-read"
  | "before-terminal-commit"
  | "after-terminal-commit";

export interface ApprovalDeliveryServiceConfig {
  readonly baseRetryDelayMs: number;
  readonly maxRetryDelayMs: number;
  readonly recoveryPages: number;
  readonly recoveryPageSize: number;
  readonly providerTimeoutMs?: number;
  readonly circuitFailureThreshold?: number;
  readonly circuitOpenDurationMs?: number;
  readonly sendRefreshLeaseMs?: number;
  readonly expiryGraceMs?: number;
}

export interface ApprovalDeliveryServiceOptions {
  readonly repository: ExternalApprovalDeliveryRepository;
  readonly unitOfWork: GatewayUnitOfWork;
  readonly session: NyxApprovalSession;
  readonly leaseOwner: string;
  readonly config: ApprovalDeliveryServiceConfig;
  readonly now?: () => number;
  readonly jitter?: () => number;
  readonly circuitBreaker?: ProviderCircuitBreaker;
  readonly faultInjector?: (point: ApprovalDeliveryFailpoint) => void | Promise<void>;
}

const recoveryStatuses: readonly NyxApprovalStatus[] = ["pending", "approved", "rejected", "expired"];

export class ApprovalDeliveryService {
  private readonly now: () => number;
  private readonly jitter: () => number;
  private readonly circuitBreaker: ProviderCircuitBreaker;
  private readonly ownsCircuitBreaker: boolean;

  constructor(private readonly options: ApprovalDeliveryServiceOptions) {
    assertServiceOptions(options);
    this.now = options.now ?? Date.now;
    this.jitter = options.jitter ?? Math.random;
    this.ownsCircuitBreaker = options.circuitBreaker === undefined;
    this.circuitBreaker = options.circuitBreaker ?? new ProviderCircuitBreaker({
      timeoutMs: options.config.providerTimeoutMs ?? 5_000,
      failureThreshold: options.config.circuitFailureThreshold ?? 3,
      openDurationMs: options.config.circuitOpenDurationMs ?? 30_000,
      now: this.now
    });
  }

  async processClaimedDelivery(delivery: ExternalApprovalDelivery): Promise<ApprovalCoordinatorOutcome> {
    const now = this.nowIso();
    const work = classifyApprovalDeliveryWork(delivery, {
      leaseOwner: this.options.leaseOwner,
      now
    });
    if (work === "CREATE") {
      return await this.createApproval(delivery, now);
    }
    if (work === "RECOVER") {
      return await this.recoverApproval(delivery, now);
    }
    return { outcome: "SKIPPED" };
  }

  async processClaimedDecision(delivery: ExternalApprovalDelivery): Promise<ApprovalCoordinatorOutcome> {
    const now = this.nowIso();
    if (classifyApprovalDeliveryWork(delivery, {
      leaseOwner: this.options.leaseOwner,
      now
    }) !== "POLL" || delivery.nyxRequestId === null || delivery.externalExpiresAt === null) {
      return { outcome: "SKIPPED" };
    }
    if (resolveNyxTerminalDecision({
      status: "pending",
      now,
      localExpiresAt: delivery.localExpiresAt,
      externalExpiresAt: delivery.externalExpiresAt,
      expiryGraceMs: this.expiryGraceMs()
    }) === "EXPIRED") {
      return await this.applyTerminalDecision(delivery, "EXPIRED", now);
    }

    let status: NyxApprovalDecisionSnapshot;
    try {
      status = await this.executeProvider("nyxid-approval-status", async () =>
        await this.options.session.getApprovalStatus(delivery.ownerNyxUserId, delivery.nyxRequestId ?? "")
      );
    } catch (error) {
      const failedAt = this.nowIso();
      if (this.isEffectivelyExpired(delivery, failedAt)) {
        return await this.applyTerminalDecision(delivery, "EXPIRED", failedAt);
      }
      const terminalErrorCode = nonRetriableProviderErrorCode(error);
      if (terminalErrorCode !== undefined) {
        return await this.parkDecisionForRemediation(delivery, failedAt, terminalErrorCode);
      }
      return await this.scheduleDecisionRetry(delivery, failedAt, "NYX_STATUS_UNAVAILABLE");
    }
    const completedAt = this.nowIso();
    await this.options.faultInjector?.("after-status-read");
    if (!recoveryStatuses.includes(status.status)) {
      return await this.scheduleDecisionRetry(delivery, completedAt, "NYX_STATUS_MALFORMED");
    }
    if (status.expiresAt !== delivery.externalExpiresAt) {
      return await this.scheduleDecisionRetry(delivery, completedAt, "NYX_STATUS_MISMATCH");
    }
    if (!hasValidTerminalEvidence(status)) {
      return await this.scheduleDecisionRetry(delivery, completedAt, "NYX_STATUS_MALFORMED");
    }
    const decision = resolveNyxTerminalDecision({
      status: status.status,
      now: completedAt,
      localExpiresAt: delivery.localExpiresAt,
      externalExpiresAt: delivery.externalExpiresAt,
      decidedAt: status.decidedAt,
      expiryGraceMs: this.expiryGraceMs()
    });
    if (decision === "PENDING") {
      const errorCode = status.status === "expired" || this.isInsideExpiryGrace(delivery, completedAt)
        ? "NYX_EXPIRY_GRACE"
        : "NYX_DECISION_PENDING";
      return await this.scheduleDecisionRetry(delivery, completedAt, errorCode);
    }
    return await this.applyTerminalDecision(delivery, decision, completedAt, status);
  }

  async refreshDecisionForSend(delivery: ExternalApprovalDelivery): Promise<ApprovalCoordinatorOutcome> {
    const now = this.nowIso();
    if (
      delivery.status !== "DELIVERED" ||
      delivery.nyxRequestId === null ||
      delivery.externalExpiresAt === null
    ) {
      return { outcome: "SKIPPED" };
    }
    if (delivery.externalDecision !== "PENDING") {
      return await this.refreshTerminalDecisionForSend(delivery, now);
    }

    const claim = await this.options.repository.claimDecisionForSend({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseExpiresAt: new Date(this.now() + (this.options.config.sendRefreshLeaseMs ?? 10_000)).toISOString(),
      now
    });
    if (claim.outcome === "CONTENDED") {
      return { outcome: "CONTENDED" };
    }
    if (claim.outcome === "NOT_FOUND") {
      return { outcome: "SKIPPED" };
    }
    return await this.processClaimedDecision(claim.delivery);
  }

  private async refreshTerminalDecisionForSend(
    delivery: ExternalApprovalDelivery,
    now: string
  ): Promise<ApprovalCoordinatorOutcome> {
    if (this.isEffectivelyExpired(delivery, now)) {
      return { outcome: "EXPIRED" };
    }
    let status: NyxApprovalDecisionSnapshot;
    try {
      status = await this.executeProvider("nyxid-approval-status", async () =>
        await this.options.session.getApprovalStatus(delivery.ownerNyxUserId, delivery.nyxRequestId ?? "")
      );
    } catch (error) {
      if (this.isEffectivelyExpired(delivery, this.nowIso())) {
        return { outcome: "EXPIRED" };
      }
      const terminalErrorCode = nonRetriableProviderErrorCode(error);
      return terminalErrorCode === undefined
        ? { outcome: "RETRY_SCHEDULED", errorCode: "NYX_STATUS_UNAVAILABLE" }
        : { outcome: "FAILED_TERMINAL", errorCode: terminalErrorCode };
    }
    const completedAt = this.nowIso();
    await this.options.faultInjector?.("after-status-read");
    if (!recoveryStatuses.includes(status.status) || status.expiresAt !== delivery.externalExpiresAt) {
      return { outcome: "FAILED_TERMINAL", errorCode: "NYX_STATUS_MISMATCH" };
    }
    if (!hasValidTerminalEvidence(status)) {
      return { outcome: "FAILED_TERMINAL", errorCode: "NYX_STATUS_MALFORMED" };
    }
    const decision = resolveNyxTerminalDecision({
      status: status.status,
      now: completedAt,
      localExpiresAt: delivery.localExpiresAt,
      externalExpiresAt: delivery.externalExpiresAt,
      decidedAt: status.decidedAt,
      expiryGraceMs: this.expiryGraceMs()
    });
    if (decision === "EXPIRED") {
      return { outcome: "EXPIRED" };
    }
    if (decision === delivery.externalDecision) {
      return { outcome: decision };
    }
    return { outcome: "FAILED_TERMINAL", errorCode: "NYX_TERMINAL_DECISION_MISMATCH" };
  }

  private async applyTerminalDecision(
    delivery: ExternalApprovalDelivery,
    decision: "APPROVED" | "REJECTED" | "EXPIRED",
    now: string,
    status?: NyxApprovalDecisionSnapshot
  ): Promise<ApprovalCoordinatorOutcome> {
    if (delivery.nyxRequestId === null) {
      return { outcome: "SKIPPED" };
    }
    await this.options.faultInjector?.("before-terminal-commit");
    await this.options.unitOfWork.applyExternalDecision({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      decision,
      decidedAt: decision === "EXPIRED" ? now : requireTerminalDecidedAt(status),
      checkedAt: now,
      decisionChannel: decision === "EXPIRED" ? "unknown" : requireTerminalDecisionChannel(status),
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      nyxRequestId: delivery.nyxRequestId,
      subjectId: delivery.subjectId,
      authorizationHash: delivery.authorizationHash,
      toolName: delivery.toolName,
      toolCallId: delivery.toolCallId
    });
    await this.options.faultInjector?.("after-terminal-commit");
    return { outcome: decision };
  }

  dispose(): void {
    if (this.ownsCircuitBreaker) {
      this.circuitBreaker.dispose();
    }
  }

  private async createApproval(
    delivery: ExternalApprovalDelivery,
    now: string
  ): Promise<ApprovalCoordinatorOutcome> {
    let created: Readonly<{ id: string; status: NyxApprovalStatus; expiresAt: string }>;
    try {
      created = await this.executeProvider("nyxid-approval-create", async () =>
        await this.options.session.createApproval(delivery.ownerNyxUserId, {
          toolName: delivery.toolName,
          toolCallId: delivery.subjectId,
          arguments: delivery.projectionJson,
          isDestructive: true,
          approvalMode: "per_request"
        })
      );
    } catch (error) {
      const terminalErrorCode = nonRetriableProviderErrorCode(error);
      if (terminalErrorCode !== undefined) {
        return await this.failDelivery(delivery, now, terminalErrorCode);
      }
      return await this.scheduleDeliveryRetry(delivery, now, "NYX_CREATE_UNCERTAIN");
    }
    await this.options.faultInjector?.("after-create-accepted");
    await this.options.repository.markDelivered({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      nyxRequestId: created.id,
      externalExpiresAt: created.expiresAt,
      checkedAt: now
    });
    await this.options.faultInjector?.("after-correlation-persisted");
    return { outcome: "DELIVERED" };
  }

  private async recoverApproval(
    delivery: ExternalApprovalDelivery,
    now: string
  ): Promise<ApprovalCoordinatorOutcome> {
    let snapshots: NyxApprovalRequestSnapshot[];
    try {
      snapshots = await this.listRecoverySnapshots(delivery.ownerNyxUserId);
    } catch (error) {
      const terminalErrorCode = nonRetriableProviderErrorCode(error);
      if (terminalErrorCode !== undefined) {
        return await this.failDelivery(delivery, now, terminalErrorCode);
      }
      return await this.scheduleDeliveryRetry(delivery, now, "NYX_RECOVERY_UNAVAILABLE");
    }
    const matches = uniqueSnapshots(snapshots.filter((snapshot) =>
      isRecoveryMatch(delivery, snapshot, this.now())
    ));
    if (matches.length > 1) {
      await this.options.repository.markAmbiguous({
        ownerNyxUserId: delivery.ownerNyxUserId,
        deliveryId: delivery.id,
        leaseOwner: this.options.leaseOwner,
        leaseVersion: delivery.leaseVersion,
        errorCode: "NYX_RECOVERY_AMBIGUOUS",
        checkedAt: now
      });
      return { outcome: "AMBIGUOUS", errorCode: "NYX_RECOVERY_AMBIGUOUS" };
    }
    const match = matches[0];
    if (match === undefined) {
      return await this.scheduleDeliveryRetry(delivery, now, "NYX_RECOVERY_NOT_FOUND");
    }
    await this.options.faultInjector?.("after-recovery-match");
    await this.options.repository.markDelivered({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      nyxRequestId: match.id,
      externalExpiresAt: match.expiresAt,
      checkedAt: now
    });
    await this.options.faultInjector?.("after-correlation-persisted");
    return { outcome: "RECOVERED" };
  }

  private async listRecoverySnapshots(ownerNyxUserId: string): Promise<NyxApprovalRequestSnapshot[]> {
    const snapshots: NyxApprovalRequestSnapshot[] = [];
    for (const status of recoveryStatuses) {
      for (let page = 1; page <= this.options.config.recoveryPages; page += 1) {
        const result = await this.executeProvider("nyxid-approval-list", async () =>
          await this.options.session.listApprovalRequests(ownerNyxUserId, {
            status,
            page,
            perPage: this.options.config.recoveryPageSize
          })
        );
        snapshots.push(...result.requests);
        if (result.requests.length < this.options.config.recoveryPageSize) {
          break;
        }
      }
    }
    return snapshots;
  }

  private async scheduleDeliveryRetry(
    delivery: ExternalApprovalDelivery,
    now: string,
    errorCode: string
  ): Promise<ApprovalCoordinatorOutcome> {
    await this.options.repository.markRetry({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      nextAttemptAt: this.retryAt(delivery),
      errorCode,
      checkedAt: now
    });
    return { outcome: "RETRY_SCHEDULED", errorCode };
  }

  private async failDelivery(
    delivery: ExternalApprovalDelivery,
    now: string,
    errorCode: string
  ): Promise<ApprovalCoordinatorOutcome> {
    await this.options.repository.markFailed({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      errorCode,
      checkedAt: now
    });
    return { outcome: "FAILED_TERMINAL", errorCode };
  }

  private async scheduleDecisionRetry(
    delivery: ExternalApprovalDelivery,
    now: string,
    errorCode: string
  ): Promise<ApprovalCoordinatorOutcome> {
    await this.options.repository.markDecisionRetry({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      nextAttemptAt: this.retryAt(delivery),
      errorCode,
      checkedAt: now
    });
    return { outcome: "RETRY_SCHEDULED", errorCode };
  }

  private async parkDecisionForRemediation(
    delivery: ExternalApprovalDelivery,
    now: string,
    errorCode: string
  ): Promise<ApprovalCoordinatorOutcome> {
    if (delivery.externalExpiresAt === null) {
      return { outcome: "SKIPPED" };
    }
    const nextAttemptAt = new Date(Math.min(
      requireTimestamp(delivery.localExpiresAt),
      requireTimestamp(delivery.externalExpiresAt)
    )).toISOString();
    await this.options.repository.markDecisionRetry({
      ownerNyxUserId: delivery.ownerNyxUserId,
      deliveryId: delivery.id,
      leaseOwner: this.options.leaseOwner,
      leaseVersion: delivery.leaseVersion,
      nextAttemptAt,
      errorCode,
      checkedAt: now
    });
    return { outcome: "FAILED_TERMINAL", errorCode };
  }

  private retryAt(delivery: ExternalApprovalDelivery): string {
    return computeApprovalRetryAt({
      attemptCount: Math.max(1, delivery.attemptCount),
      nowMs: this.now(),
      baseDelayMs: this.options.config.baseRetryDelayMs,
      maxDelayMs: this.options.config.maxRetryDelayMs,
      jitterRatio: this.jitter()
    });
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private isEffectivelyExpired(delivery: ExternalApprovalDelivery, now: string): boolean {
    if (delivery.externalExpiresAt === null) {
      return false;
    }
    return resolveNyxTerminalDecision({
      status: "pending",
      now,
      localExpiresAt: delivery.localExpiresAt,
      externalExpiresAt: delivery.externalExpiresAt,
      expiryGraceMs: this.expiryGraceMs()
    }) === "EXPIRED";
  }

  private isInsideExpiryGrace(delivery: ExternalApprovalDelivery, now: string): boolean {
    if (delivery.externalExpiresAt === null) {
      return false;
    }
    const nowMs = requireTimestamp(now);
    const localExpiry = requireTimestamp(delivery.localExpiresAt);
    const externalExpiry = requireTimestamp(delivery.externalExpiresAt);
    return externalExpiry <= localExpiry &&
      nowMs >= externalExpiry &&
      nowMs < Math.min(localExpiry, externalExpiry + this.expiryGraceMs());
  }

  private expiryGraceMs(): number {
    return this.options.config.expiryGraceMs ?? 0;
  }

  private async executeProvider<T>(circuitKey: string, operation: () => Promise<T>): Promise<T> {
    const result = await this.circuitBreaker.execute(circuitKey, async () => {
      try {
        return { ok: true as const, value: await operation() };
      } catch (error) {
        if (error instanceof ApprovalProviderError && !error.retriable) {
          return { ok: false as const, error };
        }
        throw error;
      }
    });
    if (!result.ok) {
      throw result.error;
    }
    return result.value;
  }
}

function assertServiceOptions(options: ApprovalDeliveryServiceOptions): void {
  if (
    options.leaseOwner.length === 0 ||
    !Number.isSafeInteger(options.config.baseRetryDelayMs) ||
    options.config.baseRetryDelayMs < 1 ||
    !Number.isSafeInteger(options.config.maxRetryDelayMs) ||
    options.config.maxRetryDelayMs < options.config.baseRetryDelayMs ||
    !Number.isSafeInteger(options.config.recoveryPages) ||
    options.config.recoveryPages < 1 ||
    options.config.recoveryPages > 10 ||
    !Number.isSafeInteger(options.config.recoveryPageSize) ||
    options.config.recoveryPageSize < 1 ||
    options.config.recoveryPageSize > 100 ||
    (options.config.sendRefreshLeaseMs !== undefined && (
      !Number.isSafeInteger(options.config.sendRefreshLeaseMs) ||
      options.config.sendRefreshLeaseMs < 1
    )) ||
    (options.config.sendRefreshLeaseMs ?? 10_000) <= (options.config.providerTimeoutMs ?? 5_000)
    || (options.config.expiryGraceMs !== undefined && (
      !Number.isSafeInteger(options.config.expiryGraceMs) ||
      options.config.expiryGraceMs < 0 ||
      options.config.expiryGraceMs > 300_000
    ))
  ) {
    throw new Error("Approval delivery service configuration is invalid");
  }
}

function hasValidTerminalEvidence(status: NyxApprovalDecisionSnapshot): boolean {
  if (status.status !== "approved" && status.status !== "rejected") {
    return true;
  }
  return status.decidedAt !== null &&
    !Number.isNaN(Date.parse(status.decidedAt)) &&
    ["mobile", "web", "telegram", "unknown"].includes(status.decisionChannel);
}

function requireTerminalDecidedAt(status: NyxApprovalDecisionSnapshot | undefined): string {
  if (
    status === undefined ||
    status.decidedAt === null ||
    Number.isNaN(Date.parse(status.decidedAt))
  ) {
    throw new Error("Nyx terminal decision timestamp is required");
  }
  return status.decidedAt;
}

function requireTerminalDecisionChannel(
  status: NyxApprovalDecisionSnapshot | undefined
): "mobile" | "web" | "telegram" | "unknown" {
  if (
    status === undefined ||
    !["mobile", "web", "telegram", "unknown"].includes(status.decisionChannel)
  ) {
    throw new Error("Nyx terminal decision channel is required");
  }
  return status.decisionChannel;
}

function isRecoveryMatch(
  delivery: ExternalApprovalDelivery,
  snapshot: NyxApprovalRequestSnapshot,
  nowMs: number
): boolean {
  const createdAt = Date.parse(snapshot.createdAt);
  const expiresAt = Date.parse(snapshot.expiresAt);
  const deliveryCreatedAt = Date.parse(delivery.createdAt);
  return snapshot.toolCallId === delivery.subjectId &&
    snapshot.toolName === delivery.toolName &&
    snapshot.projectionHash === delivery.projectionHash &&
    !Number.isNaN(createdAt) &&
    !Number.isNaN(expiresAt) &&
    createdAt >= deliveryCreatedAt &&
    createdAt <= nowMs + 60_000 &&
    expiresAt > createdAt;
}

function uniqueSnapshots(snapshots: readonly NyxApprovalRequestSnapshot[]): NyxApprovalRequestSnapshot[] {
  const byId = new Map<string, NyxApprovalRequestSnapshot>();
  for (const snapshot of snapshots) {
    byId.set(snapshot.id, snapshot);
  }
  return [...byId.values()];
}

function requireTimestamp(value: string): number {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error("Approval delivery timestamp is invalid");
  }
  return parsed;
}

function nonRetriableProviderErrorCode(error: unknown): string | undefined {
  return error instanceof ApprovalProviderError && !error.retriable
    ? error.code
    : undefined;
}
