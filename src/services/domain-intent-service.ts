import { randomUUID } from "node:crypto";
import {
  buildDomainIntentMetadata,
  type DomainIntentKind,
  type DomainWorkflowStage,
  type ProviderSnapshot,
  type PublicJsonObject
} from "../domain/domain-intent.js";
import type { TxIntent } from "../db/repositories/tx-intent-repository.js";
import type { ApprovalChannel, ChainId, RiskLevel } from "../db/schema.js";
import type { GatewayUnitOfWork } from "../db/unit-of-work.js";

export interface PrepareDomainIntentInput {
  ownerNyxUserId: string;
  walletId: string;
  chainId: ChainId;
  fromAddress: string;
  toAddress: string;
  kind: DomainIntentKind;
  idempotencyKey: string;
  workflowId?: string;
  workflowStage: DomainWorkflowStage;
  payload: PublicJsonObject;
  summary: PublicJsonObject;
  providerSnapshot: ProviderSnapshot;
  riskLevel: RiskLevel;
  expiresAt: Date | string;
  estimatedFeeJson?: string | null;
  approvalChannel?: ApprovalChannel;
  createdAt?: Date | string;
}

export interface PreparedDomainIntent {
  intent: TxIntent;
  approval: {
    id: string;
    channel: ApprovalChannel;
    status: string;
    expiresAt: string;
  };
}

export interface DomainIntentServiceOptions {
  createId?: (prefix: "prep" | "appr") => string;
  now?: () => Date;
}

export class DomainIntentService {
  constructor(
    private readonly unitOfWork: GatewayUnitOfWork,
    private readonly options: DomainIntentServiceOptions = {}
  ) {}

  async prepare(input: PrepareDomainIntentInput): Promise<PreparedDomainIntent> {
    const ownerNyxUserId = normalizeRequiredText("ownerNyxUserId", input.ownerNyxUserId);
    const walletId = normalizeRequiredText("walletId", input.walletId);
    const fromAddress = normalizeRequiredText("fromAddress", input.fromAddress);
    const toAddress = normalizeRequiredText("toAddress", input.toAddress);
    const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
    const metadata = buildDomainIntentMetadata({
      kind: input.kind,
      chainId: input.chainId,
      ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
      workflowStage: input.workflowStage,
      payload: input.payload,
      summary: input.summary,
      providerSnapshot: input.providerSnapshot
    });
    const createdAt = input.createdAt ?? this.now();
    const intentId = this.createId("prep");
    const approvalId = this.createId("appr");
    const approvalChannel = input.approvalChannel ?? "LOCAL";

    return await this.unitOfWork.createIntentWithApproval({
      intent: {
        id: intentId,
        ownerNyxUserId,
        walletId,
        operation: metadata.domainKind,
        chainId: input.chainId,
        fromAddress,
        toAddress,
        symbol: null,
        humanAmount: null,
        rawAmount: null,
        memo: null,
        payloadHash: metadata.payloadHash,
        idempotencyKey,
        status: "PENDING_APPROVAL",
        riskLevel: input.riskLevel,
        estimatedFeeJson: input.estimatedFeeJson ?? null,
        domainKind: metadata.domainKind,
        workflowId: metadata.workflowId,
        workflowStage: metadata.workflowStage,
        domainPayloadJson: metadata.domainPayloadJson,
        providerSnapshotJson: metadata.providerSnapshotJson,
        summaryJson: metadata.summaryJson,
        expiresAt: input.expiresAt,
        createdAt,
        updatedAt: createdAt
      },
      approval: {
        id: approvalId,
        txIntentId: intentId,
        approverNyxUserId: ownerNyxUserId,
        channel: approvalChannel,
        status: "PENDING",
        expiresAt: input.expiresAt,
        createdAt
      }
    });
  }

  private createId(prefix: "prep" | "appr"): string {
    return this.options.createId?.(prefix) ?? `${prefix}_${randomUUID()}`;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

function normalizeRequiredText(field: string, value: string): string {
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 512) {
    throw new Error(`${field} must be non-empty text no longer than 512 characters`);
  }
  return normalized;
}

function normalizeIdempotencyKey(value: string): string {
  const normalized = value.trim();
  if (!/^[\x21-\x7e]{8,128}$/u.test(normalized)) {
    throw new Error("idempotencyKey must contain 8-128 visible ASCII characters");
  }
  return normalized;
}
