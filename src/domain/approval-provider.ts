import type { TokenOperationKind } from "./token-operation.js";

export const approvalProviderKinds = ["LOCAL", "NYXID"] as const;
export const approvalDecisionStatuses = ["PENDING", "APPROVED", "REJECTED", "EXPIRED"] as const;
export const approvalDecisionChannels = ["mobile", "web", "telegram", "unknown"] as const;
export const approvalReadinessStatuses = ["ready", "degraded"] as const;

export type ApprovalProviderKind = (typeof approvalProviderKinds)[number];
export type ApprovalDecisionStatus = (typeof approvalDecisionStatuses)[number];
export type ApprovalDecisionChannel = (typeof approvalDecisionChannels)[number];
export type ApprovalReadinessStatus = (typeof approvalReadinessStatuses)[number];
export type GovernedApprovalOperation =
  | "TRANSFER"
  | "CONTRACT_WRITE"
  | "CA_RECOVER"
  | "CA_GUARDIAN_MUTATION"
  | "AWAKEN_SWAP_APPROVE"
  | "AWAKEN_SWAP"
  | "DAO_PROPOSAL_CREATE"
  | "DAO_VOTE"
  | "NFT_COLLECTION_CREATE_APPROVE"
  | "NFT_COLLECTION_CREATE"
  | "NFT_ITEM_CREATE"
  | "NFT_LIST_APPROVE"
  | "NFT_LIST"
  | "NFT_BUY_APPROVE"
  | "NFT_BUY"
  | "NFT_TRANSFER"
  | TokenOperationKind;

export type ApprovalSubject =
  | Readonly<{
      kind: "TX_INTENT";
      subjectId: string;
      prepareId: string;
      authorizationHash: string;
    }>
  | Readonly<{
      kind: "WORKFLOW_MANIFEST";
      subjectId: string;
      workflowId: string;
      authorizationHash: string;
    }>;

export interface PersistedApprovalContext {
  readonly ownerNyxUserId: string;
  readonly approvalId: string;
  readonly subject: ApprovalSubject;
  readonly operation: GovernedApprovalOperation;
  readonly chainId: "AELF" | "tDVV";
  readonly riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "FORBIDDEN";
  readonly expiresAt: string;
  readonly payloadHash: string;
  readonly projectionEvidence: Readonly<Record<string, unknown>>;
}

export interface DeliveryProjection {
  readonly projectionVersion: 1;
  readonly projectionHash: string;
  readonly toolName: string;
  readonly toolCallId: string;
  readonly arguments: string;
  readonly isDestructive: true;
  readonly approvalMode: "per_request";
}

export interface ApprovalDecisionSnapshot {
  readonly status: ApprovalDecisionStatus;
  readonly channel: ApprovalDecisionChannel;
  readonly decidedAt?: string;
}

export interface ApprovalProviderReadiness {
  readonly kind: ApprovalProviderKind;
  readonly status: ApprovalReadinessStatus;
  readonly reasons: readonly ApprovalProviderErrorCode[];
}

export interface ApprovalProvider {
  readonly kind: ApprovalProviderKind;
  prepareDelivery(input: PersistedApprovalContext): Promise<DeliveryProjection>;
  refreshDecision(input: PersistedApprovalContext): Promise<ApprovalDecisionSnapshot>;
  readReadiness(): Promise<ApprovalProviderReadiness>;
}

export const approvalProviderErrorMetadata = {
  APPROVAL_PROVIDER_UNAVAILABLE: { httpStatus: 503, retriable: true },
  APPROVAL_SESSION_REQUIRED: { httpStatus: 503, retriable: false },
  APPROVAL_PUSH_NOT_READY: { httpStatus: 503, retriable: false },
  APPROVAL_OWNER_MISMATCH: { httpStatus: 403, retriable: false },
  APPROVAL_SUBJECT_UNSUPPORTED: { httpStatus: 409, retriable: false },
  APPROVAL_DELIVERY_PENDING: { httpStatus: 409, retriable: true },
  APPROVAL_DELIVERY_AMBIGUOUS: { httpStatus: 409, retriable: false },
  APPROVAL_EXTERNALLY_MANAGED: { httpStatus: 409, retriable: false },
  APPROVAL_REJECTED: { httpStatus: 409, retriable: false },
  APPROVAL_EXPIRED: { httpStatus: 409, retriable: false },
  APPROVAL_PROVIDER_PROTOCOL_ERROR: { httpStatus: 502, retriable: "by_class" }
} as const satisfies Record<string, Readonly<{
  httpStatus: number;
  retriable: boolean | "by_class";
}>>;

export type ApprovalProviderErrorCode = keyof typeof approvalProviderErrorMetadata;

const safeErrorMessages: Record<ApprovalProviderErrorCode, string> = {
  APPROVAL_PROVIDER_UNAVAILABLE: "Approval provider is temporarily unavailable.",
  APPROVAL_SESSION_REQUIRED: "Approval provider session is unavailable.",
  APPROVAL_PUSH_NOT_READY: "Approval provider push is not ready.",
  APPROVAL_OWNER_MISMATCH: "Approval provider owner does not match.",
  APPROVAL_SUBJECT_UNSUPPORTED: "Approval subject is unsupported.",
  APPROVAL_DELIVERY_PENDING: "Approval delivery is pending.",
  APPROVAL_DELIVERY_AMBIGUOUS: "Approval delivery is ambiguous.",
  APPROVAL_EXTERNALLY_MANAGED: "Approval is externally managed.",
  APPROVAL_REJECTED: "Approval was rejected.",
  APPROVAL_EXPIRED: "Approval has expired.",
  APPROVAL_PROVIDER_PROTOCOL_ERROR: "Approval provider response is invalid."
};

export class ApprovalProviderError extends Error {
  readonly code: ApprovalProviderErrorCode;
  readonly httpStatus: number;
  readonly retriable: boolean;

  constructor(code: ApprovalProviderErrorCode, options: Readonly<{ retriable?: boolean }> = {}) {
    super(`${code}: ${safeErrorMessages[code]}`);
    this.name = "ApprovalProviderError";
    this.code = code;
    const metadata = approvalProviderErrorMetadata[code];
    this.httpStatus = metadata.httpStatus;
    if (metadata.retriable === "by_class") {
      this.retriable = options.retriable ?? false;
    } else {
      if (options.retriable !== undefined) {
        throw new Error("Retriable override is only supported for class-dependent approval errors.");
      }
      this.retriable = metadata.retriable;
    }
  }
}

export function assertTxIntentSubject(subject: ApprovalSubject): asserts subject is Extract<ApprovalSubject, { kind: "TX_INTENT" }> {
  if (subject.kind !== "TX_INTENT" || subject.subjectId !== subject.prepareId) {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  }
  assertLowercaseSha256(subject.authorizationHash, "authorizationHash");
}

export function assertLowercaseSha256(value: string, field: string): void {
  if (!/^[a-f0-9]{64}$/u.test(value)) {
    throw new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
  }
}
