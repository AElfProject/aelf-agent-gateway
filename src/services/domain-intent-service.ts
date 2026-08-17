import { createHash, randomUUID } from "node:crypto";
import {
  assertPersistedDomainIntentMetadata,
  buildDomainIntentMetadata,
  isAllDomainIntentKind,
  type AllDomainIntentKind,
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
  governedApprovalOperations,
  isAllGovernedApprovalOperation,
  type AllPersistedApprovalContext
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
  kind: AllDomainIntentKind;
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
    assertCanonicalPersistedIntent(input.intent);
    const provider = this.options.selectApprovalProvider?.() ?? localApprovalProvider;
    if (provider.kind !== "LOCAL" && provider.kind !== "NYXID") {
      throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR"));
    }

    let delivery: CreateExternalApprovalDeliveryInput | undefined;
    if (provider.kind === "NYXID") {
      if (!isLegacyGovernedApprovalOperation(input.intent.operation)) {
        throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
      }
      const context = buildProviderApprovalContext(input, input.intent.operation);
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

function buildProviderApprovalContext(
  input: PersistPreparedIntentInput,
  operation: GovernedApprovalOperation
): PersistedApprovalContext {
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
    operation,
    chainId: input.intent.chainId,
    riskLevel: input.intent.riskLevel,
    expiresAt: toIsoString(input.intent.expiresAt),
    payloadHash: input.intent.payloadHash,
    projectionEvidence: input.projectionEvidence
  } satisfies PersistedApprovalContext;
  const authorizationHash = createApprovalAuthorizationHash(base);
  return { ...base, subject: { ...base.subject, authorizationHash } };
}

function isLegacyGovernedApprovalOperation(
  value: string
): value is GovernedApprovalOperation {
  return governedApprovalOperations.some((operation) => operation === value);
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
): AllPersistedApprovalContext {
  const operation = intent.operation;
  if (
    approval.txIntentId !== intent.id ||
    approval.approverNyxUserId !== intent.ownerNyxUserId ||
    intent.approvalId !== approval.id ||
    !isAllGovernedApprovalOperation(operation)
  ) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  assertCanonicalPersistedIntent(intent);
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
    operation,
    chainId: intent.chainId,
    riskLevel: intent.riskLevel,
    expiresAt: toIsoString(intent.expiresAt),
    payloadHash: intent.payloadHash,
    projectionEvidence: evidence
  } satisfies AllPersistedApprovalContext;
  if (delivery !== undefined) {
    return base;
  }
  return {
    ...base,
    subject: { ...base.subject, authorizationHash: createApprovalAuthorizationHash(base) }
  };
}

function assertCanonicalPersistedIntent(
  intent: TxIntent | CreateTxIntentInput
): void {
  const operation = intent.operation;
  if (!isAllDomainIntentKind(operation)) {
    return;
  }
  if (
    intent.domainKind === undefined ||
    intent.domainKind === null ||
    intent.workflowStage === undefined ||
    intent.workflowStage === null ||
    intent.domainPayloadJson === undefined ||
    intent.domainPayloadJson === null ||
    intent.providerSnapshotJson === undefined ||
    intent.providerSnapshotJson === null ||
    intent.summaryJson === undefined ||
    intent.summaryJson === null ||
    intent.domainKind !== operation
  ) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  try {
    assertPersistedDomainIntentMetadata({
      domainKind: intent.domainKind,
      chainId: intent.chainId,
      workflowId: intent.workflowId ?? null,
      workflowStage: intent.workflowStage,
      domainPayloadJson: intent.domainPayloadJson,
      providerSnapshotJson: intent.providerSnapshotJson,
      summaryJson: intent.summaryJson,
      payloadHash: intent.payloadHash
    });
  } catch {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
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
    const parsed: unknown = JSON.parse(delivery.projectionJson);
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.details)) {
      throw new Error("projection details missing");
    }
    return parsed.details;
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
    case "DAO_CREATE":
      return derivePersistedFixtureEvidence(intent, "DAO_CREATE", summary, {
        chainId: "tDVV",
        workflowStage: "TARGET",
        identityField: "creator"
      });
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
    case "NFT_SEED_PAYMENT_APPROVE":
      return derivePersistedFixtureEvidence(intent, "NFT_SEED_PAYMENT_APPROVE", summary, {
        chainId: "AELF",
        workflowStage: "PREREQUISITE"
      });
    case "TOKEN_SEED_PAYMENT_APPROVE":
      return derivePersistedTokenSeedPaymentApproveEvidence(intent, payload);
    case "TOKEN_SEED_PURCHASE":
      return derivePersistedTokenSeedPurchaseEvidence(intent, payload, summary);
  }
  if (!isLegacyGovernedApprovalOperation(intent.operation)) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  return derivePersistedNftEvidence(intent.operation, summary);
}

function derivePersistedTokenSeedPaymentApproveEvidence(
  intent: TxIntent,
  payload: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  try {
    if (!isPlainRecord(payload.contractInput)) {
      throw new Error("Token SEED payment approval input is invalid");
    }
    const contractInput = payload.contractInput;
    if (
      intent.chainId !== "AELF" ||
      intent.workflowStage !== "PREREQUISITE" ||
      payload.contract !== intent.toAddress ||
      payload.method !== "Approve" ||
      contractInput.symbol !== payload.symbol ||
      contractInput.spender !== payload.spender ||
      contractInput.amount !== payload.rawAmount
    ) {
      throw new Error("Token SEED payment approval binding mismatch");
    }
    return {
      symbol: requiredText(payload.symbol, "symbol"),
      amount: requiredText(payload.amount, "amount"),
      maxPayment: requiredText(payload.maxPayment, "maxPayment"),
      spender: requiredText(payload.spender, "spender"),
      tokenContract: requiredText(payload.contract, "contract"),
      quoteId: requiredText(payload.quoteId, "quoteId"),
      quoteExpiresAt: requiredText(payload.quoteExpiresAt, "quoteExpiresAt"),
      contractSetHash: requiredText(payload.contractSetHash, "contractSetHash")
    };
  } catch {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
}

const fixtureEvidenceKeys = {
  DAO_CREATE: [
    "workflowStage",
    "creator",
    "daoName",
    "governanceToken",
    "governanceMechanism",
    "voteMechanism",
    "proposalTokenAmount",
    "voteTokenAmount",
    "daoContract",
    "descriptorHash",
    "contractSetHash",
    "expiry"
  ],
  NFT_SEED_PAYMENT_APPROVE: [
    "workflowStage",
    "assetType",
    "providerTokenType",
    "symbol",
    "priceSymbol",
    "amountAtomic",
    "maxAmountAtomic",
    "spender",
    "tokenContract",
    "quoteDigest",
    "quoteExpiresAt",
    "contractSetHash"
  ],
} as const satisfies Readonly<Record<
  "DAO_CREATE" | "NFT_SEED_PAYMENT_APPROVE",
  readonly string[]
>>;

function derivePersistedFixtureEvidence(
  intent: TxIntent,
  operation: keyof typeof fixtureEvidenceKeys,
  summary: Readonly<Record<string, unknown>>,
  policy: Readonly<{
    chainId: "AELF" | "tDVV";
    workflowStage: "PREREQUISITE" | "TARGET";
    identityField?: "creator";
  }>
): Readonly<Record<string, unknown>> {
  try {
    const keys = fixtureEvidenceKeys[operation];
    if (
      intent.operation !== operation ||
      intent.chainId !== policy.chainId ||
      intent.domainKind !== operation ||
      intent.workflowStage !== policy.workflowStage ||
      summary.workflowStage !== policy.workflowStage ||
      intent.workflowId === null ||
      intent.workflowId === undefined ||
      intent.workflowId.length === 0 ||
      intent.walletId.length === 0 ||
      intent.fromAddress.length === 0
    ) {
      throw new Error("fixture binding mismatch");
    }
    assertExactRecordKeys(summary, keys);
    if (
      policy.identityField !== undefined &&
      summary[policy.identityField] !== intent.fromAddress
    ) {
      throw new Error("fixture wallet identity mismatch");
    }
    if (operation === "DAO_CREATE") {
      if (
        summary.daoContract !== intent.toAddress ||
        summary.expiry !== toIsoString(intent.expiresAt)
      ) {
        throw new Error("DAO create immutable intent mismatch");
      }
    } else {
      if (
        summary.assetType !== "NFT_COLLECTION" ||
        summary.providerTokenType !== "NFT" ||
        summary.quoteExpiresAt !== toIsoString(intent.expiresAt)
      ) {
        throw new Error("NFT SEED immutable identity mismatch");
      }
      assertPositiveAtomic(summary.amountAtomic, "amountAtomic");
      assertPositiveAtomic(summary.maxAmountAtomic, "maxAmountAtomic");
      if (summary.amountAtomic !== summary.maxAmountAtomic) {
        throw new Error("NFT SEED allowance must be exact");
      }
      if (
        operation === "NFT_SEED_PAYMENT_APPROVE" &&
        summary.spender !== intent.toAddress
      ) {
        throw new Error("NFT SEED allowance target mismatch");
      }
    }
    return summary;
  } catch {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
}

function derivePersistedTokenSeedPurchaseEvidence(
  intent: TxIntent,
  payload: Readonly<Record<string, unknown>>,
  summary: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  const hasAssetType = Object.hasOwn(summary, "assetType") || Object.hasOwn(payload, "assetType");
  const hasProviderTokenType =
    Object.hasOwn(summary, "providerTokenType") || Object.hasOwn(payload, "providerTokenType");
  if (!hasAssetType && !hasProviderTokenType) {
    return derivePersistedLegacyTokenSeedPurchaseEvidence(payload, summary);
  }
  try {
    const keys = [
      "workflowStage",
      "assetType",
      "providerTokenType",
      "symbol",
      "priceSymbol",
      "priceAtomic",
      "maxPriceAtomic",
      "issueTo",
      "quoteDigest",
      "quoteExpiresAt",
      "contractSetHash"
    ] as const;
    if (
      intent.chainId !== "AELF" ||
      intent.workflowStage !== "TARGET" ||
      intent.domainKind !== "TOKEN_SEED_PURCHASE" ||
      intent.workflowId === null ||
      intent.workflowId === undefined ||
      intent.workflowId.length === 0 ||
      intent.walletId.length === 0 ||
      summary.workflowStage !== "TARGET" ||
      summary.assetType !== "NFT_COLLECTION" ||
      summary.providerTokenType !== "NFT" ||
      payload.assetType !== "NFT_COLLECTION" ||
      payload.providerTokenType !== "NFT" ||
      summary.symbol !== payload.symbol ||
      summary.issueTo !== intent.fromAddress ||
      summary.issueTo !== payload.issueTo ||
      summary.priceSymbol !== "ELF" ||
      summary.quoteExpiresAt !== toIsoString(intent.expiresAt) ||
      payload.contract !== intent.toAddress
    ) {
      throw new Error("NFT collection SEED purchase binding mismatch");
    }
    assertExactRecordKeys(summary, keys);
    assertPositiveAtomic(payload.priceRaw, "priceRaw");
    assertPositiveAtomic(payload.maxPriceRaw, "maxPriceRaw");
    if (
      summary.priceAtomic !== payload.priceRaw ||
      summary.maxPriceAtomic !== payload.maxPriceRaw ||
      BigInt(payload.priceRaw) > BigInt(payload.maxPriceRaw)
    ) {
      throw new Error("NFT collection SEED purchase atomic cap mismatch");
    }
    return summary;
  } catch {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
}

function derivePersistedLegacyTokenSeedPurchaseEvidence(
  payload: Readonly<Record<string, unknown>>,
  summary: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> {
  return {
    symbol: requiredText(summary.symbol ?? payload.symbol, "symbol"),
    priceSymbol: requiredText(summary.priceSymbol ?? payload.priceSymbol, "priceSymbol"),
    paymentAmount: requiredText(summary.paymentAmount ?? payload.paymentAmount, "paymentAmount"),
    maxPayment: requiredText(summary.maxPayment ?? payload.maxPayment, "maxPayment"),
    issueTo: requiredText(summary.issueTo ?? payload.issueTo, "issueTo"),
    quoteId: requiredText(summary.quoteId ?? payload.quoteId, "quoteId"),
    quoteExpiresAt: requiredText(summary.quoteExpiresAt ?? payload.quoteExpiresAt, "quoteExpiresAt"),
    contractSetHash: requiredText(
      summary.contractSetHash ?? payload.contractSetHash,
      "contractSetHash"
    ),
    paymentApprovalPrepareId: requiredText(
      summary.paymentApprovalPrepareId ?? payload.paymentApprovalPrepareId ?? "NONE",
      "paymentApprovalPrepareId"
    )
  };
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
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`${field} is required`);
    }
    const parsed: unknown = JSON.parse(value);
    if (!isPlainRecord(parsed)) {
      throw new Error("not a record");
    }
    return parsed;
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

function assertPositiveAtomic(value: unknown, field: string): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[1-9][0-9]*$/u.test(value) ||
    BigInt(value) > 9_223_372_036_854_775_807n
  ) {
    throw new Error(`${field} must be a positive signed-int64 atomic string`);
  }
}

function requiredTextArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw mapApprovalProviderError(new ApprovalProviderError("APPROVAL_SUBJECT_UNSUPPORTED"));
  }
  return value.map((entry) => requiredText(entry, field));
}

function assertExactRecordKeys(
  value: Readonly<Record<string, unknown>>,
  expectedKeys: readonly string[]
): void {
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error("evidence must be a plain object");
  }
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new Error("fixture evidence keys do not match the reviewed allowlist");
  }
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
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
