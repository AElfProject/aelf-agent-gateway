import { describe, expect, it } from "vitest";
import type { PersistedApprovalContext as ExistingPersistedApprovalContext } from "../../src/domain/approval-provider.js";
import {
  approvalProjectors,
  createApprovalAuthorizationHash,
  canonicalizeApprovalProjection,
  createApprovalDeliveryProjection,
  createApprovalProjectionRegistry,
  governedApprovalOperations,
  normalizeApprovalSummary,
  projectionLimits,
  toolNameByGovernedOperation,
  type GovernedApprovalOperation
} from "../../src/domain/approval-projection.js";

const digest = "a".repeat(64);
const payloadDigest = "b".repeat(64);
type PersistedApprovalContext = Omit<ExistingPersistedApprovalContext, "operation"> & {
  readonly operation: GovernedApprovalOperation;
};
const evidenceByOperation: Record<GovernedApprovalOperation, Record<string, unknown>> = {
  TRANSFER: { from: "ELF_FROM_AELF", to: "ELF_TO_AELF", symbol: "ELF", humanAmount: "1.25", estimatedFee: "0.01 ELF" },
  CONTRACT_WRITE: { from: "ELF_FROM_AELF", contract: "ELF_CONTRACT_AELF", method: "SetValue", paramsHash: digest },
  CA_RECOVER: { from: "ELF_FROM_AELF", caAddress: "ELF_CA_AELF", recoverTarget: "ELF_TARGET_AELF" },
  CA_GUARDIAN_MUTATION: { from: "ELF_FROM_AELF", caAddress: "ELF_CA_AELF", action: "ADD", guardianTarget: "guardian@example.test" },
  AWAKEN_SWAP_APPROVE: { symbol: "ELF", amount: "1", requiredAllowance: "1", spender: "ELF_SPENDER_AELF", tokenContract: "ELF_TOKEN_AELF", deadline: "2030-01-01T00:00:00.000Z" },
  AWAKEN_SWAP: { symbolIn: "ELF", symbolOut: "USDT", amountIn: "1", minReceive: "0.9", slippageBps: 100, recipient: "ELF_TO_AELF", path: ["ELF", "USDT"], deadline: "2030-01-01T00:00:00.000Z" },
  DAO_PROPOSAL_CREATE: { daoId: "dao_1", proposalType: "TREASURY", target: "ELF_TARGET_AELF", method: "Transfer", titleDigest: digest, descriptionDigest: digest, paramsDigest: digest, expiry: "2030-01-01T00:00:00.000Z" },
  DAO_VOTE: { daoId: "dao_1", proposalId: "proposal_1", votingItemId: "item_1", choice: "APPROVE", amount: "1", token: "ELF", voteContract: "ELF_DAO_AELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_COLLECTION_CREATE_APPROVE: { symbol: "SEED-1", amount: "1", allowanceTarget: "ELF_NFT_AELF", tokenContract: "ELF_TOKEN_AELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_COLLECTION_CREATE: { symbol: "SEED-1", totalSupply: "1", owner: "ELF_OWNER_AELF", issuer: "ELF_ISSUER_AELF", metadataDigest: digest, fee: "0.1 ELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_ITEM_CREATE: { symbol: "ITEM-1", parentSymbol: "SEED-1", totalSupply: "1", owner: "ELF_OWNER_AELF", metadataDigest: digest, fee: "0.1 ELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_LIST_APPROVE: { symbol: "ITEM-1", amount: "1", allowanceTarget: "ELF_MARKET_AELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_LIST: { symbol: "ITEM-1", quantity: "1", price: "1", paymentSymbol: "ELF", seller: "ELF_SELLER_AELF", contract: "ELF_MARKET_AELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_BUY_APPROVE: { symbol: "ELF", amount: "1", allowanceTarget: "ELF_MARKET_AELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_BUY: { symbol: "ITEM-1", quantity: "1", price: "1", paymentSymbol: "ELF", seller: "ELF_SELLER_AELF", recipient: "ELF_BUYER_AELF", contract: "ELF_MARKET_AELF", expiry: "2030-01-01T00:00:00.000Z" },
  NFT_TRANSFER: { symbol: "ITEM-1", quantity: "1", recipient: "ELF_TO_AELF", fee: "0.01 ELF", expiry: "2030-01-01T00:00:00.000Z" },
  TOKEN_SEED_PAYMENT_APPROVE: { symbol: "ELF", amount: "2", maxPayment: "2", spender: "ELF_SYMBOL_REGISTER_AELF", tokenContract: "ELF_MULTI_TOKEN_AELF", quoteId: "e".repeat(64), quoteExpiresAt: "2030-01-01T00:05:00.000Z", contractSetHash: "d".repeat(64) },
  TOKEN_SEED_PURCHASE: { symbol: "AGENT", priceSymbol: "ELF", paymentAmount: "2", maxPayment: "2", issueTo: "ELF_ISSUE_TO_AELF", quoteId: "e".repeat(64), quoteExpiresAt: "2030-01-01T00:05:00.000Z", contractSetHash: "d".repeat(64), paymentApprovalPrepareId: "prep_token_seed_payment_approve" },
  TOKEN_SEED_APPROVE: { seedSymbol: "SEED-321", amount: "1", maxSeedAmount: "1", spender: "ELF_TOKEN_ADAPTER_AELF", tokenContract: "ELF_MULTI_TOKEN_AELF", purchasePrepareId: "prep_token_seed_purchase", contractSetHash: "d".repeat(64) },
  TOKEN_CREATE: { symbol: "AGENT", tokenName: "Agent Token", seedSymbol: "SEED-321", totalSupply: "1000000000000000000", decimals: 8, owner: "ELF_OWNER_AELF", issuer: "ELF_PROXY_ISSUER_AELF", issueChain: "tDVV", purchasePrepareId: "prep_token_seed_purchase", contractSetHash: "d".repeat(64) },
  TOKEN_ISSUE: { symbol: "AGENT", amount: "500000000000000000", maxIssueAmount: "500000000000000000", recipient: "ELF_RECIPIENT_tDVV", proxyIssuer: "ELF_PROXY_ISSUER_tDVV", issueChain: "tDVV", createPrepareId: "prep_token_create", contractSetHash: "d".repeat(64) }
};

function contextFor(operation: GovernedApprovalOperation): PersistedApprovalContext {
  const context: PersistedApprovalContext = {
    ownerNyxUserId: "nyx_owner",
    approvalId: "approval_001",
    operation,
    chainId: operation === "TOKEN_ISSUE" ? "tDVV" : "AELF",
    riskLevel: "HIGH",
    expiresAt: "2030-01-01T00:00:00.000Z",
    payloadHash: payloadDigest,
    subject: { kind: "TX_INTENT", subjectId: "prepare_001", prepareId: "prepare_001", authorizationHash: digest },
    projectionEvidence: evidenceByOperation[operation]
  };
  return {
    ...context,
    subject: { ...context.subject, authorizationHash: createApprovalAuthorizationHash(context) }
  };
}

function changedValue(value: unknown): unknown {
  if (typeof value === "number") return value + 1;
  if (Array.isArray(value)) return value.map((entry, index) => index === 0 ? `${String(entry)}-changed` : entry);
  if (typeof value === "string" && /^[a-f0-9]{64}$/u.test(value)) return "c".repeat(64);
  return `${String(value)}-changed`;
}

describe("approval projection registry", () => {
  it("fails explicitly when the TRANSFER projector is absent", () => {
    expect(() => createApprovalProjectionRegistry({})).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
  });

  it("has explicit projectors and tool names for every governed operation", () => {
    expect(governedApprovalOperations).toHaveLength(21);
    expect(Object.keys(approvalProjectors)).toEqual(governedApprovalOperations);
    for (const operation of governedApprovalOperations) {
      const delivery = createApprovalDeliveryProjection(contextFor(operation));
      expect(delivery.toolName).toBe(toolNameByGovernedOperation[operation]);
      expect(delivery.toolCallId).toBe("prepare_001");
      expect(delivery.approvalMode).toBe("per_request");
      expect(delivery.isDestructive).toBe(true);
      expect(JSON.parse(delivery.arguments)).toMatchObject({ version: 1, operation, payloadHash: payloadDigest });
    }
  });

  it("binds every projected common and operation-specific field to one authorization hash", () => {
    for (const [operationIndex, operation] of governedApprovalOperations.entries()) {
      const context = contextFor(operation);
      expect(createApprovalDeliveryProjection(context)).toBeDefined();
      const changedOperation = governedApprovalOperations[(operationIndex + 1) % governedApprovalOperations.length];
      if (changedOperation === undefined) throw new Error("governed operation inventory must not be empty");

      for (const mutation of [
        { ...context, operation: changedOperation, projectionEvidence: evidenceByOperation[changedOperation] },
        { ...context, chainId: context.chainId === "AELF" ? "tDVV" as const : "AELF" as const },
        { ...context, riskLevel: "CRITICAL" as const },
        { ...context, expiresAt: "2031-01-01T00:00:00.000Z" },
        { ...context, payloadHash: "d".repeat(64) }
      ]) {
        expect(() => createApprovalDeliveryProjection(mutation)).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
      }

      for (const [field, value] of Object.entries(context.projectionEvidence)) {
        expect(() => createApprovalDeliveryProjection({
          ...context,
          projectionEvidence: { ...context.projectionEvidence, [field]: changedValue(value) }
        })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
      }
    }
  });

  it("enforces the generated summary boundary", () => {
    expect(normalizeApprovalSummary("x".repeat(projectionLimits.maxSummaryLength))).toHaveLength(
      projectionLimits.maxSummaryLength
    );
    expect(() => normalizeApprovalSummary("x".repeat(projectionLimits.maxSummaryLength + 1))).toThrow(
      /APPROVAL_SUBJECT_UNSUPPORTED/u
    );
  });

  it("canonicalizes recursively without changing array order", () => {
    const left = canonicalizeApprovalProjection({ z: ["first", "second"], a: { z: 1, a: 2 } });
    const right = canonicalizeApprovalProjection({ a: { a: 2, z: 1 }, z: ["first", "second"] });
    expect(left).toBe(right);
    expect(left).toContain('["first","second"]');
  });

  it("fails closed for unknown fields, secret material, unsafe input, and unsupported subjects", () => {
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), projectionEvidence: { ...evidenceByOperation.TRANSFER, memo: "private" } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), projectionEvidence: { ...evidenceByOperation.TRANSFER, Authorization: "Bearer secret-token" } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => canonicalizeApprovalProjection({ unsafe: Number.POSITIVE_INFINITY })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => canonicalizeApprovalProjection({ __proto__: { polluted: true } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => canonicalizeApprovalProjection(undefined)).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => canonicalizeApprovalProjection({ value: 1n })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), subject: { kind: "WORKFLOW_MANIFEST", subjectId: "workflow_1", workflowId: "workflow_1", authorizationHash: digest } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
  });

  it("rejects malformed typed values and non-plain evidence", () => {
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), projectionEvidence: { ...evidenceByOperation.TRANSFER, from: "" } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("AWAKEN_SWAP"), projectionEvidence: { ...evidenceByOperation.AWAKEN_SWAP, slippageBps: 1.5 } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("AWAKEN_SWAP"), projectionEvidence: { ...evidenceByOperation.AWAKEN_SWAP, path: [] } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), projectionEvidence: Object.create({ inherited: true }) as Record<string, unknown> })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), operation: "UNKNOWN" as GovernedApprovalOperation })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
  });

  it("rejects every forbidden outbound field for every governed operation", () => {
    const forbiddenFields = [
      "accessToken", "refreshToken", "deviceToken", "Authorization", "privateKey", "mnemonic", "keystore",
      "password", "managerKey", "verificationCode", "verificationDocument", "guardianProof", "signature",
      "rawSignedTransaction", "signer", "journal", "memo", "content", "rawRequest", "providerPayload",
      "providerSnapshot", "params"
    ];
    for (const operation of governedApprovalOperations) {
      for (const field of forbiddenFields) {
        expect(() => createApprovalDeliveryProjection({
          ...contextFor(operation),
          projectionEvidence: { ...evidenceByOperation[operation], [field]: "forbidden" }
        })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
      }
    }
  });

  it("enforces exact projection limits using UTF-8 bytes", () => {
    expect(canonicalizeApprovalProjection({ text: "a".repeat(projectionLimits.maxStringLength) })).toBeDefined();
    expect(() => canonicalizeApprovalProjection({ text: "a".repeat(projectionLimits.maxStringLength + 1) })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(canonicalizeApprovalProjection({ items: Array.from({ length: projectionLimits.maxArrayLength }, () => "x") })).toBeDefined();
    expect(() => canonicalizeApprovalProjection({ items: Array.from({ length: projectionLimits.maxArrayLength + 1 }, () => "x") })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => canonicalizeApprovalProjection({ text: "测".repeat(3_000) })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
  });

  it("enforces byte, depth, object-key, and digest-path boundaries", () => {
    const baselineBytes = Buffer.byteLength(canonicalizeApprovalProjection({ items: Array.from({ length: 16 }, () => "x") }), "utf8");
    const remainingBytes = projectionLimits.maxBytes - baselineBytes + 16;
    const segmentLength = Math.floor(remainingBytes / 16);
    const remainder = remainingBytes % 16;
    const atByteLimit = { items: Array.from({ length: 16 }, (_, index) => "x".repeat(segmentLength + (index < remainder ? 1 : 0))) };
    expect(Buffer.byteLength(canonicalizeApprovalProjection(atByteLimit), "utf8")).toBe(projectionLimits.maxBytes);
    expect(() => canonicalizeApprovalProjection({ items: [...atByteLimit.items.slice(0, 15), `${atByteLimit.items[15]}x`] })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(canonicalizeApprovalProjection({ a: { b: { c: { d: "ok" } } } })).toBeDefined();
    expect(() => canonicalizeApprovalProjection({ a: { b: { c: { d: { e: "too-deep" } } } } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(canonicalizeApprovalProjection(Object.fromEntries(Array.from({ length: 32 }, (_, index) => [`k${index}`, "ok"])))).toBeDefined();
    expect(() => canonicalizeApprovalProjection(Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`k${index}`, "no"])))).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({ ...contextFor("TRANSFER"), projectionEvidence: { ...evidenceByOperation.TRANSFER, from: digest } })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
  });
});
