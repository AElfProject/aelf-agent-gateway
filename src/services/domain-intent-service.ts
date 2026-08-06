import { createHash, randomUUID } from "node:crypto";
import {
  buildDomainIntentMetadata,
  type DomainIntentKind,
  type DomainWorkflowStage,
  type ProviderSnapshot,
  type PublicJsonObject
} from "../domain/domain-intent.js";
import type {
  ApprovalEvent,
  CreateApprovalEventInput
} from "../db/repositories/approval-event-repository.js";
import type {
  CreateTxIntentInput,
  TxIntent
} from "../db/repositories/tx-intent-repository.js";
import {
  assertExternalApprovalDelivery,
  type CreateExternalApprovalDeliveryInput,
  type ExternalApprovalDelivery
} from "../domain/external-approval.js";
import {
  createApprovalAuthorizationHash,
  governedApprovalOperations
} from "../domain/approval-projection.js";
import {
  ApprovalProviderError,
  type ApprovalProvider,
  type GovernedApprovalOperation,
  type PersistedApprovalContext
} from "../domain/approval-provider.js";
import type { ApprovalChannel, ChainId, RiskLevel } from "../db/schema.js";
import type { GatewayUnitOfWork } from "../db/unit-of-work.js";
import { GatewayHttpError } from "../schemas/errors.js";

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
  approvalEvidence?: PublicJsonObject;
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
  createId?: (prefix: "prep" | "appr" | "delivery") => string;
  now?: () => Date;
  selectApprovalProvider?: () => ApprovalProvider;
}

export interface PersistPreparedIntentInput {
  intent: CreateTxIntentInput;
  approval: Omit<CreateApprovalEventInput, "channel" | "provider">;
  projectionEvidence: Readonly<Record<string, unknown>>;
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
    return await this.persistPreparedIntent({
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
        status: "PENDING",
        expiresAt: input.expiresAt,
        createdAt
      },
      projectionEvidence: input.approvalEvidence ?? input.summary
    });
  }

  async persistPreparedIntent(input: PersistPreparedIntentInput): Promise<PreparedDomainIntent> {
    const provider = this.options.selectApprovalProvider?.() ?? localApprovalProvider;
    if (provider.kind !== "LOCAL" && provider.kind !== "NYXID") {
      throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR"));
    }

    let delivery: CreateExternalApprovalDeliveryInput | undefined;
    if (provider.kind === "NYXID") {
      const context = buildPersistedApprovalContext(input);
      try {
        const projection = await provider.prepareDelivery(context);
        delivery = {
          id: this.createId("delivery"),
          approvalId: input.approval.id,
          txIntentId: input.intent.id,
          ownerNyxUserId: input.intent.ownerNyxUserId,
          provider: "NYXID",
          subjectType: "TX_INTENT",
          subjectId: input.intent.id,
          authorizationHash: context.subject.authorizationHash,
          operation: context.operation,
          payloadHash: input.intent.payloadHash,
          projectionVersion: projection.projectionVersion,
          projectionJson: projection.arguments,
          projectionHash: projection.projectionHash,
          toolName: projection.toolName,
          toolCallId: projection.toolCallId,
          localExpiresAt: context.expiresAt,
          createdAt: toIsoString(input.intent.createdAt ?? this.now()),
          updatedAt: toIsoString(input.intent.updatedAt ?? input.intent.createdAt ?? this.now())
        };
      } catch (error) {
        throw mapApprovalProviderError(error);
      }
    }

    const approvalChannel: ApprovalChannel = provider.kind === "NYXID" ? "NYXID" : "LOCAL";
    return await this.unitOfWork.createIntentWithApproval({
      intent: input.intent,
      approval: {
        ...input.approval,
        provider: provider.kind,
        channel: approvalChannel
      },
      ...(delivery === undefined ? {} : { delivery })
    });
  }

  private createId(prefix: "prep" | "appr" | "delivery"): string {
    return this.options.createId?.(prefix) ?? `${prefix}_${randomUUID()}`;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
}

export function buildSafeApprovalHistoryUrl(
  configured: string | undefined,
  approvalId?: string
): string | undefined {
  if (configured === undefined) {
    return approvalId === undefined ? undefined : `/approvals/${encodeURIComponent(approvalId)}`;
  }
  try {
    const url = new URL(configured);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return undefined;
    }
    if (approvalId !== undefined) {
      const basePath = url.pathname.replace(/\/+$/u, "");
      url.pathname = `${basePath}/approvals/${encodeURIComponent(approvalId)}`;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

const localApprovalProvider: ApprovalProvider = {
  kind: "LOCAL",
  async prepareDelivery() {
    throw new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED");
  },
  async refreshDecision() {
    return { status: "PENDING", channel: "unknown" };
  },
  async readReadiness() {
    return { kind: "LOCAL", status: "ready", reasons: [] };
  }
};

function buildPersistedApprovalContext(input: PersistPreparedIntentInput): PersistedApprovalContext {
  if (!governedApprovalOperations.includes(input.intent.operation as GovernedApprovalOperation)) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  const prepareId = normalizeRequiredText("prepareId", input.intent.id);
  const base = {
    ownerNyxUserId: normalizeRequiredText("ownerNyxUserId", input.intent.ownerNyxUserId),
    approvalId: normalizeRequiredText("approvalId", input.approval.id),
    subject: {
      kind: "TX_INTENT" as const,
      subjectId: prepareId,
      prepareId,
      authorizationHash: "0".repeat(64)
    },
    operation: input.intent.operation as GovernedApprovalOperation,
    chainId: input.intent.chainId,
    riskLevel: input.intent.riskLevel,
    expiresAt: toIsoString(input.intent.expiresAt),
    payloadHash: input.intent.payloadHash,
    projectionEvidence: input.projectionEvidence
  } satisfies PersistedApprovalContext;
  const authorizationHash = createApprovalAuthorizationHash(base);
  return { ...base, subject: { ...base.subject, authorizationHash } };
}

export function mapApprovalProviderError(error: unknown): GatewayHttpError {
  if (error instanceof GatewayHttpError) {
    return error;
  }
  const providerError = error instanceof ApprovalProviderError
    ? error
    : new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
  return new GatewayHttpError(providerError.message, {
    code: providerError.code,
    statusCode: providerError.httpStatus,
    retriable: providerError.retriable
  });
}

function toIsoString(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR"));
  }
  return parsed.toISOString();
}

export function rehydrateApprovalContext(
  intent: TxIntent,
  approval: ApprovalEvent,
  delivery?: ExternalApprovalDelivery
): PersistedApprovalContext {
  if (
    approval.txIntentId !== intent.id ||
    approval.approverNyxUserId !== intent.ownerNyxUserId ||
    intent.approvalId !== approval.id ||
    !governedApprovalOperations.includes(intent.operation as GovernedApprovalOperation)
  ) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  const evidence = delivery === undefined
    ? derivePersistedApprovalEvidence(intent)
    : readDeliveryEvidence(intent, approval, delivery);
  const base = {
    ownerNyxUserId: intent.ownerNyxUserId,
    approvalId: approval.id,
    subject: {
      kind: "TX_INTENT" as const,
      subjectId: intent.id,
      prepareId: intent.id,
      authorizationHash: delivery?.authorizationHash ?? "0".repeat(64)
    },
    operation: intent.operation as GovernedApprovalOperation,
    chainId: intent.chainId,
    riskLevel: intent.riskLevel,
    expiresAt: toIsoString(intent.expiresAt),
    payloadHash: intent.payloadHash,
    projectionEvidence: evidence
  } satisfies PersistedApprovalContext;
  if (delivery !== undefined) {
    return base;
  }
  return {
    ...base,
    subject: { ...base.subject, authorizationHash: createApprovalAuthorizationHash(base) }
  };
}

function readDeliveryEvidence(
  intent: TxIntent,
  approval: ApprovalEvent,
  delivery: ExternalApprovalDelivery
): Readonly<Record<string, unknown>> {
  try {
    assertExternalApprovalDelivery(delivery);
    if (
      delivery.approvalId !== approval.id ||
      delivery.txIntentId !== intent.id ||
      delivery.ownerNyxUserId !== intent.ownerNyxUserId ||
      delivery.operation !== intent.operation ||
      delivery.payloadHash !== intent.payloadHash ||
      delivery.localExpiresAt !== toIsoString(intent.expiresAt)
    ) {
      throw new Error("binding mismatch");
    }
    const projection = JSON.parse(delivery.projectionJson) as Record<string, unknown>;
    if (projection.details === null || typeof projection.details !== "object" || Array.isArray(projection.details)) {
      throw new Error("projection details missing");
    }
    return projection.details as Readonly<Record<string, unknown>>;
  } catch {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
}

function derivePersistedApprovalEvidence(intent: TxIntent): Readonly<Record<string, unknown>> {
  if (intent.operation === "TRANSFER") {
    const fee = parseRecord(intent.estimatedFeeJson, "estimatedFeeJson");
    return {
      from: intent.fromAddress,
      to: requiredText(intent.toAddress, "toAddress"),
      symbol: requiredText(intent.symbol, "symbol"),
      humanAmount: requiredText(intent.humanAmount, "humanAmount"),
      estimatedFee: `${requiredText(fee.amount, "fee.amount")} ${requiredText(fee.symbol, "fee.symbol")}`
    };
  }
  if (intent.operation === "CONTRACT_WRITE") {
    return {
      from: intent.fromAddress,
      contract: requiredText(intent.toAddress, "contract"),
      method: requiredText(intent.symbol, "method"),
      paramsHash: hashStableJson(parseRecord(intent.memo, "params"))
    };
  }
  if (intent.operation === "CA_RECOVER" || intent.operation === "CA_GUARDIAN_MUTATION") {
    const payload = parseRecord(intent.memo, "ca payload");
    return intent.operation === "CA_RECOVER"
      ? {
          from: intent.fromAddress,
          caAddress: requiredText(payload.caAddress, "caAddress"),
          recoverTarget: JSON.stringify(payload.recoverTarget)
        }
      : {
          from: intent.fromAddress,
          caAddress: requiredText(payload.caAddress, "caAddress"),
          action: requiredText(payload.action, "action"),
          guardianTarget: JSON.stringify(payload.guardian)
        };
  }

  const summary = parseRecord(intent.summaryJson, "summaryJson");
  const payload = parseRecord(intent.domainPayloadJson, "domainPayloadJson");
  switch (intent.operation) {
    case "AWAKEN_SWAP_APPROVE":
      return {
        symbol: requiredText(summary.symbolIn, "symbolIn"),
        amount: requiredText(summary.amountIn, "amountIn"),
        requiredAllowance: requiredText(summary.requiredAllowance, "requiredAllowance"),
        spender: requiredText(summary.swapContract, "swapContract"),
        tokenContract: requiredText(summary.tokenContract, "tokenContract"),
        deadline: requiredText(summary.deadline, "deadline")
      };
    case "AWAKEN_SWAP":
      return {
        symbolIn: requiredText(summary.symbolIn, "symbolIn"),
        symbolOut: requiredText(summary.symbolOut, "symbolOut"),
        amountIn: requiredText(summary.amountIn, "amountIn"),
        minReceive: requiredText(summary.minAmountOut, "minAmountOut"),
        slippageBps: requiredInteger(summary.slippageBps, "slippageBps"),
        recipient: requiredText(summary.recipient, "recipient"),
        path: requiredTextArray(summary.path, "path"),
        deadline: requiredText(summary.deadline, "deadline")
      };
    case "DAO_PROPOSAL_CREATE":
      return {
        daoId: `dao:${requiredText(payload.daoId, "daoId")}`,
        proposalType: requiredText(payload.proposalType, "proposalType"),
        target: requiredText(payload.targetContract, "targetContract"),
        method: requiredText(payload.methodName, "methodName"),
        titleDigest: requiredText(payload.titleDigest, "titleDigest"),
        descriptionDigest: requiredText(payload.descriptionDigest, "descriptionDigest"),
        paramsDigest: requiredText(summary.contractInputDigest, "contractInputDigest"),
        expiry: requiredText(payload.expiry, "expiry")
      };
    case "DAO_VOTE":
      return {
        daoId: `dao:${requiredText(payload.daoId, "daoId")}`,
        proposalId: `proposal:${requiredText(payload.proposalId, "proposalId")}`,
        votingItemId: `voting-item:${requiredText(payload.votingItemId, "votingItemId")}`,
        choice: requiredText(payload.option, "option"),
        amount: requiredText(payload.voteAmount, "voteAmount"),
        token: requiredText(payload.votingToken, "votingToken"),
        voteContract: requiredText(payload.voteContract, "voteContract"),
        expiry: requiredText(payload.expiry, "expiry")
      };
    default:
      return derivePersistedNftEvidence(intent.operation as GovernedApprovalOperation, summary);
  }
}

function derivePersistedNftEvidence(
  operation: GovernedApprovalOperation,
  summary: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const expiry = requiredText(summary.deadline, "deadline");
  switch (operation) {
    case "NFT_COLLECTION_CREATE_APPROVE":
      return { symbol: requiredText(summary.seedSymbol, "seedSymbol"), amount: requiredText(summary.requiredAllowance, "requiredAllowance"), allowanceTarget: requiredText(summary.spender, "spender"), tokenContract: requiredText(summary.tokenContract, "tokenContract"), expiry };
    case "NFT_COLLECTION_CREATE":
      return { symbol: requiredText(summary.symbol, "symbol"), totalSupply: requiredText(summary.totalSupply, "totalSupply"), owner: requiredText(summary.owner, "owner"), issuer: requiredText(summary.issuer, "issuer"), metadataDigest: requiredText(summary.metadataDigest, "metadataDigest"), fee: approvalFee(summary), expiry };
    case "NFT_ITEM_CREATE":
      return { symbol: requiredText(summary.symbol, "symbol"), parentSymbol: requiredText(summary.parentSymbol, "parentSymbol"), totalSupply: requiredText(summary.totalSupply, "totalSupply"), owner: requiredText(summary.owner, "owner"), metadataDigest: requiredText(summary.metadataDigest, "metadataDigest"), fee: approvalFee(summary), expiry };
    case "NFT_LIST_APPROVE":
      return { symbol: requiredText(summary.symbol, "symbol"), amount: requiredText(summary.targetAllowanceRaw, "targetAllowanceRaw"), allowanceTarget: requiredText(summary.spender, "spender"), expiry };
    case "NFT_LIST":
      return { symbol: requiredText(summary.symbol, "symbol"), quantity: requiredText(summary.quantity, "quantity"), price: requiredText(summary.paymentAmount, "paymentAmount"), paymentSymbol: requiredText(summary.paymentSymbol, "paymentSymbol"), seller: requiredText(summary.seller, "seller"), contract: requiredText(summary.marketplaceContract, "marketplaceContract"), expiry };
    case "NFT_BUY_APPROVE":
      return { symbol: requiredText(summary.paymentSymbol, "paymentSymbol"), amount: requiredText(summary.targetAllowanceRaw, "targetAllowanceRaw"), allowanceTarget: requiredText(summary.spender, "spender"), expiry };
    case "NFT_BUY":
      return { symbol: requiredText(summary.symbol, "symbol"), quantity: requiredText(summary.quantity, "quantity"), price: requiredText(summary.paymentAmount, "paymentAmount"), paymentSymbol: requiredText(summary.paymentSymbol, "paymentSymbol"), seller: requiredText(summary.seller, "seller"), recipient: requiredText(summary.buyer, "buyer"), contract: requiredText(summary.marketplaceContract, "marketplaceContract"), expiry };
    case "NFT_TRANSFER":
      return { symbol: requiredText(summary.symbol, "symbol"), quantity: requiredText(summary.quantity, "quantity"), recipient: requiredText(summary.recipient, "recipient"), fee: "network fee estimated at dispatch", expiry };
    default:
      throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
}

function approvalFee(summary: Readonly<Record<string, unknown>>): string {
  return `${requiredText(summary.maxFee, "maxFee")} ${requiredText(summary.feeSymbol, "feeSymbol")}`;
}

function parseRecord(value: string | null | undefined, field: string): Readonly<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(requiredText(value, field)) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not a record");
    }
    return parsed as Readonly<Record<string, unknown>>;
  } catch {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  return value;
}

function requiredInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  return value;
}

function requiredTextArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  return value.map((entry) => requiredText(entry, field));
}

function hashStableJson(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(sortStable(value))).digest("hex");
}

function sortStable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortStable);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortStable(entry)])
    );
  }
  return value;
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
