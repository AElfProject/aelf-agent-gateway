import type { GovernedApprovalOperation } from "./approval-provider.js";
import {
  createApprovalDeliveryProjection,
  projectionLimits
} from "./approval-projection.js";

export const externalApprovalDeliveryStatuses = ["QUEUED", "CLAIMED", "RETRY_WAIT", "DELIVERED", "AMBIGUOUS", "FAILED_TERMINAL"] as const;
export const externalApprovalDecisionStatuses = ["PENDING", "APPROVED", "REJECTED", "EXPIRED"] as const;
export const externalApprovalDecisionChannels = ["mobile", "web", "telegram", "unknown"] as const;

export type ExternalApprovalDeliveryStatus = (typeof externalApprovalDeliveryStatuses)[number];
export type ExternalApprovalDecisionStatus = (typeof externalApprovalDecisionStatuses)[number];
export type ExternalApprovalDecisionChannel = (typeof externalApprovalDecisionChannels)[number];

export interface ExternalApprovalDelivery {
  id: string;
  approvalId: string;
  txIntentId: string;
  ownerNyxUserId: string;
  provider: "NYXID";
  subjectType: "TX_INTENT";
  subjectId: string;
  authorizationHash: string;
  operation: GovernedApprovalOperation;
  payloadHash: string;
  projectionVersion: 1;
  projectionJson: string;
  projectionHash: string;
  toolName: string;
  toolCallId: string;
  status: ExternalApprovalDeliveryStatus;
  nyxRequestId: string | null;
  externalExpiresAt: string | null;
  externalDecision: ExternalApprovalDecisionStatus;
  externalDecisionChannel: ExternalApprovalDecisionChannel;
  externalDecidedAt: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  leaseVersion: number;
  attemptCount: number;
  nextAttemptAt: string | null;
  lastErrorCode: string | null;
  lastHttpStatus: number | null;
  lastCheckedAt: string | null;
  localExpiresAt: string;
  createdAt: string;
  updatedAt: string;
}

const mutableDeliveryFields = [
  "status",
  "nyxRequestId",
  "externalExpiresAt",
  "externalDecision",
  "externalDecisionChannel",
  "externalDecidedAt",
  "leaseOwner",
  "leaseExpiresAt",
  "leaseVersion",
  "attemptCount",
  "nextAttemptAt",
  "lastErrorCode",
  "lastHttpStatus",
  "lastCheckedAt"
] as const;

type MutableDeliveryField = (typeof mutableDeliveryFields)[number];

export type CreateExternalApprovalDeliveryInput = Omit<ExternalApprovalDelivery, MutableDeliveryField>;

export interface ClaimExternalApprovalDeliveryInput {
  ownerNyxUserId: string;
  deliveryId: string;
  leaseOwner: string;
  leaseExpiresAt: string;
  now?: string;
}

export interface ExternalApprovalLeaseInput {
  ownerNyxUserId: string;
  deliveryId: string;
  leaseOwner: string;
  leaseVersion: number;
  checkedAt?: string;
}

export interface MarkExternalApprovalDeliveredInput extends ExternalApprovalLeaseInput {
  nyxRequestId: string;
  externalExpiresAt: string;
}

export interface MarkExternalApprovalRetryInput extends ExternalApprovalLeaseInput {
  nextAttemptAt: string;
  errorCode: string;
  httpStatus?: number | null;
}

export interface MarkExternalApprovalDecisionRetryInput extends MarkExternalApprovalRetryInput {}

export interface ApplyExternalApprovalDecisionInput {
  ownerNyxUserId: string;
  deliveryId: string;
  decision: Exclude<ExternalApprovalDecisionStatus, "PENDING">;
  channel?: ExternalApprovalDecisionChannel;
  decidedAt: string;
  checkedAt?: string;
  leaseOwner: string;
  leaseVersion: number;
  nyxRequestId: string;
  subjectId: string;
  authorizationHash: string;
  toolName: string;
  toolCallId: string;
}

export function assertExternalApprovalCreateInput(value: CreateExternalApprovalDeliveryInput): void {
  const candidate = value as unknown as Record<string, unknown>;
  if (mutableDeliveryFields.some((field) => Object.hasOwn(candidate, field))) {
    throw new Error("External approval create state must be initialized by the repository");
  }
  assertExternalApprovalDelivery({
    ...value,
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
  });
}

export function assertExternalApprovalDelivery(value: ExternalApprovalDelivery): void {
  const record = value as Partial<ExternalApprovalDelivery>;
  const requiredFields = ["id", "approvalId", "txIntentId", "ownerNyxUserId", "provider", "subjectType", "subjectId", "authorizationHash", "operation", "payloadHash", "projectionVersion", "projectionJson", "projectionHash", "toolName", "toolCallId", "localExpiresAt", "createdAt", "updatedAt"] as const;
  for (const field of requiredFields) {
    const fieldValue = record[field];
    if (fieldValue === null || fieldValue === undefined || (typeof fieldValue === "string" && fieldValue.length === 0)) throw new Error("External approval delivery identity is required");
  }
  if (record.provider !== "NYXID" || record.subjectType !== "TX_INTENT" || record.subjectId !== record.txIntentId || record.subjectId !== record.toolCallId) {
    throw new Error("External approval delivery subject binding is invalid");
  }
  for (const [field, hash] of [["authorizationHash", record.authorizationHash], ["payloadHash", record.payloadHash], ["projectionHash", record.projectionHash]]) {
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/u.test(hash)) throw new Error(`External approval ${field} must be lowercase SHA-256`);
  }
  for (const timestamp of [record.localExpiresAt, record.createdAt, record.updatedAt, record.externalExpiresAt, record.externalDecidedAt, record.leaseExpiresAt, record.nextAttemptAt, record.lastCheckedAt]) {
    if (timestamp !== null && timestamp !== undefined && Number.isNaN(Date.parse(timestamp))) throw new Error("External approval timestamp is invalid");
  }
  if (
    record.projectionVersion !== 1 ||
    typeof record.projectionJson !== "string" ||
    Buffer.byteLength(record.projectionJson, "utf8") === 0 ||
    Buffer.byteLength(record.projectionJson, "utf8") > projectionLimits.maxBytes
  ) {
    throw new Error("External approval projection is invalid");
  }
  assertCanonicalProjection(record as ExternalApprovalDelivery);
  if (!externalApprovalDeliveryStatuses.includes(record.status as ExternalApprovalDeliveryStatus)) throw new Error("External approval delivery status is invalid");
  if (!externalApprovalDecisionStatuses.includes(record.externalDecision as ExternalApprovalDecisionStatus)) throw new Error("External approval decision is invalid");
  if (!externalApprovalDecisionChannels.includes(record.externalDecisionChannel as ExternalApprovalDecisionChannel)) throw new Error("External approval decision channel is invalid");
  if ((record.attemptCount ?? 0) < 0 || !Number.isInteger(record.attemptCount ?? 0)) throw new Error("External approval attempt count is invalid");
  if ((record.leaseVersion ?? 0) < 0 || !Number.isInteger(record.leaseVersion ?? 0)) throw new Error("External approval lease version is invalid");
  if ((record.leaseOwner === null) !== (record.leaseExpiresAt === null)) throw new Error("External approval lease must be paired");
  if (record.status === "DELIVERED" && (!record.nyxRequestId || !record.externalExpiresAt)) throw new Error("Delivered approval requires external correlation");
  if (record.status === "AMBIGUOUS" && record.externalDecision === "APPROVED") throw new Error("Ambiguous approval cannot be approved");
  if ((record.externalDecision === "PENDING") !== (record.externalDecidedAt === null)) throw new Error("External approval decision timestamp is invalid");
  if (record.externalDecision !== "PENDING" && record.status !== "DELIVERED") throw new Error("External approval terminal decision state is invalid");
  if (record.lastHttpStatus !== null && record.lastHttpStatus !== undefined && (!Number.isInteger(record.lastHttpStatus) || record.lastHttpStatus < 100 || record.lastHttpStatus > 599)) throw new Error("External approval HTTP status is invalid");
  if (record.lastErrorCode !== null && record.lastErrorCode !== undefined && !/^[A-Z0-9_.:-]{1,96}$/u.test(record.lastErrorCode)) throw new Error("External approval error code is invalid");
}

export function computeEffectiveApprovalExpiry(localExpiresAt: string, externalExpiresAt: string | null = null): string {
  const local = new Date(localExpiresAt).getTime();
  const external = externalExpiresAt === null ? Number.POSITIVE_INFINITY : new Date(externalExpiresAt).getTime();
  if (!Number.isFinite(local) || !Number.isFinite(external) && external !== Number.POSITIVE_INFINITY) throw new Error("External approval expiry is invalid");
  return new Date(Math.min(local, external)).toISOString();
}

export function assertExternalApprovalTransition(from: ExternalApprovalDeliveryStatus, to: ExternalApprovalDeliveryStatus): void {
  const allowed: Record<ExternalApprovalDeliveryStatus, readonly ExternalApprovalDeliveryStatus[]> = {
    QUEUED: ["CLAIMED", "RETRY_WAIT", "FAILED_TERMINAL"],
    CLAIMED: ["DELIVERED", "RETRY_WAIT", "AMBIGUOUS", "FAILED_TERMINAL"],
    RETRY_WAIT: ["CLAIMED", "FAILED_TERMINAL"],
    DELIVERED: [],
    AMBIGUOUS: [],
    FAILED_TERMINAL: []
  };
  if (from !== to && !allowed[from].includes(to)) throw new Error("External approval delivery transition is invalid");
}

function assertCanonicalProjection(record: ExternalApprovalDelivery): void {
  try {
    const parsed = JSON.parse(record.projectionJson) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Projection must be an object");
    }
    const projection = parsed as Record<string, unknown>;
    if (
      (projection.chainId !== "AELF" && projection.chainId !== "tDVV") ||
      !["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"].includes(String(projection.riskLevel)) ||
      typeof projection.expiresAt !== "string" ||
      Number.isNaN(Date.parse(projection.expiresAt)) ||
      new Date(projection.expiresAt).toISOString() !== projection.expiresAt ||
      projection.expiresAt !== record.localExpiresAt ||
      projection.payloadHash !== record.payloadHash ||
      projection.operation !== record.operation ||
      projection.details === null ||
      typeof projection.details !== "object" ||
      Array.isArray(projection.details)
    ) {
      throw new Error("Projection fields are invalid");
    }
    const expected = createApprovalDeliveryProjection({
      ownerNyxUserId: record.ownerNyxUserId,
      approvalId: record.approvalId,
      subject: {
        kind: "TX_INTENT",
        subjectId: record.subjectId,
        prepareId: record.txIntentId,
        authorizationHash: record.authorizationHash
      },
      operation: record.operation,
      chainId: projection.chainId,
      riskLevel: projection.riskLevel as "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "FORBIDDEN",
      expiresAt: projection.expiresAt,
      payloadHash: record.payloadHash,
      projectionEvidence: projection.details as Readonly<Record<string, unknown>>
    });
    if (
      expected.projectionVersion !== record.projectionVersion ||
      expected.arguments !== record.projectionJson ||
      expected.projectionHash !== record.projectionHash ||
      expected.toolName !== record.toolName ||
      expected.toolCallId !== record.toolCallId
    ) {
      throw new Error("Projection binding is invalid");
    }
  } catch {
    throw new Error("External approval projection evidence is invalid");
  }
}
