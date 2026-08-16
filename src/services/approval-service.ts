import {
  ApprovalStateError,
  type ApprovalDecision
} from "../domain/approval-state.js";
import type {
  ApprovalEvent,
  ApprovalEventRepository
} from "../db/repositories/approval-event-repository.js";
import type { TxIntent, TxIntentRepository } from "../db/repositories/tx-intent-repository.js";
import type { ExternalApprovalDeliveryRepository } from "../db/repositories/external-approval-delivery-repository.js";
import type { ExternalApprovalDelivery } from "../domain/external-approval.js";
import {
  createApprovalProjection,
  type ApprovalProjectionV1
} from "../domain/approval-projection.js";
import type { GatewayUnitOfWork } from "../db/unit-of-work.js";
import { ApprovalProviderError } from "../domain/approval-provider.js";
import { GatewayHttpError } from "../schemas/errors.js";
import { toCaOperationIntentPublic, type CaOperationIntentPublic } from "./ca-operation-service.js";
import { toContractWriteIntentPublic, type ContractWriteIntentPublic } from "./contract-write-service.js";
import type { NyxIdentityContext } from "./nyx-identity-service.js";
import { mapApprovalStateError, toTransferIntentPublic, type TransferIntentPublic } from "./transfer-service.js";
import { mapAtomicPersistenceError } from "./dispatch-service.js";
import {
  buildSafeApprovalHistoryUrl,
  mapApprovalProviderError,
  rehydrateApprovalContext
} from "./domain-intent-service.js";

export interface ApprovalDecisionInput {
  decision: ApprovalDecision;
}

export type ApprovalIntentPublic =
  | ApprovalTransferIntentPublic
  | ContractWriteIntentPublic
  | CaOperationIntentPublic;
export type ApprovalSummaryPublic = ApprovalIntentPublic | ApprovalProjectionV1;

export interface ApprovalSummary<Summary extends ApprovalSummaryPublic = ApprovalSummaryPublic> {
  approvalId: string;
  prepareId: string;
  status: ApprovalEvent["status"];
  expiresAt: string;
  decidedAt?: string;
  summary: Summary;
  riskLevel: TxIntent["riskLevel"];
  chainId: TxIntent["chainId"];
  walletId: string;
  provider?: ApprovalEvent["provider"];
  deliveryStatus?: "QUEUED" | "CLAIMED" | "RETRY_WAIT" | "DELIVERED" | "AMBIGUOUS" | "FAILED_TERMINAL";
  externalExpiresAt?: string;
  approvalUrl?: string;
}

export interface ApprovalTransferIntentPublic extends TransferIntentPublic {
  memo?: string;
}

export interface ApprovalServiceOptions {
  now?: () => Date;
  approvalBaseUrl?: string;
  externalApprovalUrl?: string;
  externalApprovalDeliveryRepository?: ExternalApprovalDeliveryRepository;
  unitOfWork?: GatewayUnitOfWork;
}

export class ApprovalService {
  constructor(
    private readonly txIntentRepository: TxIntentRepository,
    private readonly approvalEventRepository: ApprovalEventRepository,
    private readonly options: ApprovalServiceOptions = {}
  ) {}

  async getAelfApproval(identity: NyxIdentityContext, approvalId: string): Promise<ApprovalSummary> {
    const ownerNyxUserId = requireOwner(identity);
    const { approval, intent } = await this.getApprovalForOwner(ownerNyxUserId, approvalId);
    const current = await this.expireIfNeeded(ownerNyxUserId, approval, intent);

    return await this.toApprovalSummary(current.approval, current.intent);
  }

  async decideAelfApproval(
    identity: NyxIdentityContext,
    approvalId: string,
    input: ApprovalDecisionInput
  ): Promise<ApprovalSummary> {
    const ownerNyxUserId = requireOwner(identity);
    const { approval, intent } = await this.getApprovalForOwner(ownerNyxUserId, approvalId);
    if (approval.provider === "NYXID") {
      throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_EXTERNALLY_MANAGED"));
    }
    const now = this.now();
    try {
      const transitioned = await this.requireUnitOfWork().decideApprovalAndIntent({
        ownerNyxUserId,
        approvalId: approval.id,
        decision: input.decision,
        decidedAt: now
      });
      if (transitioned.approval.status === "EXPIRED") {
        throw mapApprovalStateError(new ApprovalStateError("APPROVAL_EXPIRED", "Approval is expired"));
      }
      return await this.toApprovalSummary(transitioned.approval, transitioned.intent);
    } catch (error) {
      if (error instanceof GatewayHttpError) {
        throw error;
      }
      throw mapAtomicPersistenceError(error);
    }
  }

  private async getApprovalForOwner(
    ownerNyxUserId: string,
    approvalId: string
  ): Promise<{ approval: ApprovalEvent; intent: TxIntent }> {
    const approval = await this.approvalEventRepository.getById(approvalId.trim());
    if (approval === undefined) {
      throw new GatewayHttpError("Approval was not found", {
        code: "APPROVAL_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    const intent = await this.txIntentRepository.getByOwner(ownerNyxUserId, approval.txIntentId);
    if (intent === undefined || approval.approverNyxUserId !== ownerNyxUserId) {
      throw new GatewayHttpError("Approval was not found for NyxID owner", {
        code: "APPROVAL_NOT_FOUND",
        statusCode: 404,
        retriable: false
      });
    }

    return { approval, intent };
  }

  private async expireIfNeeded(
    ownerNyxUserId: string,
    approval: ApprovalEvent,
    intent: TxIntent
  ): Promise<{ approval: ApprovalEvent; intent: TxIntent }> {
    if (approval.status !== "PENDING" || this.now().getTime() <= new Date(approval.expiresAt).getTime()) {
      return { approval, intent };
    }

    try {
      return await this.requireUnitOfWork().decideApprovalAndIntent({
        ownerNyxUserId,
        approvalId: approval.id,
        decision: "EXPIRE",
        decidedAt: this.now()
      });
    } catch (error) {
      throw mapAtomicPersistenceError(error);
    }
  }

  private async toApprovalSummary(approval: ApprovalEvent, intent: TxIntent): Promise<ApprovalSummary> {
    let delivery: ExternalApprovalDelivery | undefined;
    if (approval.provider === "NYXID" && this.options.externalApprovalDeliveryRepository !== undefined) {
      delivery = await this.options.externalApprovalDeliveryRepository.getByApproval(
        intent.ownerNyxUserId,
        approval.id
      );
    }
    const summary: ApprovalSummary = {
      approvalId: approval.id,
      prepareId: intent.id,
      status: approval.status,
      expiresAt: approval.expiresAt,
      summary: toApprovalIntentPublic(intent, approval, delivery, this.buildApprovalUrl(approval.id)),
      riskLevel: intent.riskLevel,
      chainId: intent.chainId,
      walletId: intent.walletId,
      provider: approval.provider
    };
    const approvalUrl = this.buildPublicApprovalUrl(approval);
    if (approvalUrl !== undefined) {
      summary.approvalUrl = approvalUrl;
    }
    if (delivery !== undefined) {
      summary.deliveryStatus = delivery.status;
      if (delivery.externalExpiresAt !== null) {
        summary.externalExpiresAt = delivery.externalExpiresAt;
      }
    }
    const decidedAt = approval.approvedAt ?? approval.deniedAt;
    if (decidedAt !== null) {
      summary.decidedAt = decidedAt;
    }

    return summary;
  }

  private buildApprovalUrl(approvalId: string): string | undefined {
    return buildSafeApprovalHistoryUrl(this.options.approvalBaseUrl, approvalId);
  }

  private buildPublicApprovalUrl(approval: ApprovalEvent): string | undefined {
    const configured = approval.provider === "NYXID"
      ? this.options.externalApprovalUrl
      : this.options.approvalBaseUrl === undefined
        ? undefined
        : this.buildApprovalUrl(approval.id);
    if (configured === undefined) {
      return undefined;
    }
    return approval.provider === "NYXID"
      ? buildSafeApprovalHistoryUrl(configured)
      : buildSafeApprovalHistoryUrl(this.options.approvalBaseUrl, approval.id);
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private requireUnitOfWork(): GatewayUnitOfWork {
    if (this.options.unitOfWork === undefined) {
      throw new Error("ApprovalService requires GatewayUnitOfWork");
    }
    return this.options.unitOfWork;
  }
}

function toApprovalIntentPublic(
  intent: TxIntent,
  approval: ApprovalEvent,
  delivery: ExternalApprovalDelivery | undefined,
  approvalUrl: string | undefined
): ApprovalSummaryPublic {
  if (intent.operation === "CONTRACT_WRITE") {
    return toContractWriteIntentPublic(intent, approvalUrl);
  }
  if (intent.operation === "CA_RECOVER" || intent.operation === "CA_GUARDIAN_MUTATION") {
    return toCaOperationIntentPublic(intent, approvalUrl);
  }
  if (intent.operation !== "TRANSFER") {
    return createApprovalProjection(
      rehydrateApprovalContext(intent, approval, delivery)
    );
  }

  const publicIntent: ApprovalTransferIntentPublic = toTransferIntentPublic(intent, approvalUrl);
  if (intent.memo !== null) {
    publicIntent.memo = intent.memo;
  }

  return publicIntent;
}

function requireOwner(identity: NyxIdentityContext): string {
  if (identity.userId === undefined) {
    throw new GatewayHttpError("NyxID user identity is required", {
      code: "UNAUTHORIZED",
      statusCode: 401,
      retriable: false
    });
  }

  return identity.userId;
}
