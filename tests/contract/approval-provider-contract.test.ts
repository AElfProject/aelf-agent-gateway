import { describe, expect, it } from "vitest";
import {
  approvalDecisionStatuses,
  ApprovalProviderError,
  approvalProviderErrorMetadata,
  approvalProviderKinds,
  type ApprovalProvider,
  type PersistedApprovalContext
} from "../../src/domain/approval-provider.js";
import {
  approvalProjectors,
  computeApprovalAuthorizationHash,
  createApprovalAuthorizationHash,
  governedApprovalOperations,
  toolNameByGovernedOperation,
  createApprovalDeliveryProjection
} from "../../src/domain/approval-projection.js";
import { nyxIdV030RequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";
import { txDispatchOperations } from "../../src/db/schema.js";

const digest = "a".repeat(64);
const payloadDigest = "b".repeat(64);

const unsignedTxIntentContext: PersistedApprovalContext = {
  ownerNyxUserId: "nyx_owner",
  approvalId: "approval_001",
  operation: "TRANSFER",
  chainId: "AELF",
  riskLevel: "HIGH",
  expiresAt: "2030-01-01T00:00:00.000Z",
  payloadHash: payloadDigest,
  subject: {
    kind: "TX_INTENT",
    subjectId: "prepare_001",
    prepareId: "prepare_001",
    authorizationHash: digest
  },
  projectionEvidence: {
    from: "ELF_FROM_AELF",
    to: "ELF_TO_AELF",
    symbol: "ELF",
    humanAmount: "1.25",
    estimatedFee: "0.01 ELF"
  }
};

const txIntentContext: PersistedApprovalContext = {
  ...unsignedTxIntentContext,
  subject: {
    ...unsignedTxIntentContext.subject,
    authorizationHash: createApprovalAuthorizationHash(unsignedTxIntentContext)
  }
};

const provider = {
  kind: "NYXID",
  async prepareDelivery(input) {
    return createApprovalDeliveryProjection(input);
  },
  async refreshDecision() {
    return { status: "PENDING", channel: "unknown" };
  },
  async readReadiness() {
    return { kind: "NYXID", status: "ready", reasons: [] };
  }
} satisfies ApprovalProvider;

describe("approval provider contract", () => {
  it("keeps provider and decision inventories closed", () => {
    expect(approvalProviderKinds).toEqual(["LOCAL", "NYXID"]);
    expect(approvalDecisionStatuses).toEqual(["PENDING", "APPROVED", "REJECTED", "EXPIRED"]);
  });

  it("freezes safe stable error metadata", () => {
    expect(approvalProviderErrorMetadata).toEqual({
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
    });
  });

  it("resolves class-dependent protocol retry policy to a concrete safe Boolean", () => {
    expect(new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR").retriable).toBe(false);
    expect(new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR", { retriable: false }).retriable).toBe(false);
    expect(new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR", { retriable: true }).retriable).toBe(true);
    expect(() => new ApprovalProviderError("APPROVAL_PROVIDER_UNAVAILABLE", { retriable: false })).toThrow(
      /class-dependent/u
    );
  });

  it("binds immutable TX_INTENT approval delivery to prepareId", async () => {
    const delivery = await provider.prepareDelivery(txIntentContext);

    expect(delivery).toMatchObject({
      toolCallId: "prepare_001",
      toolName: "aelf.transfer",
      isDestructive: true,
      approvalMode: "per_request",
      projectionVersion: 1
    });
    expect(JSON.stringify(delivery)).not.toMatch(/nyxRequestId|token|ownerClaim|device|rawBody|decision/iu);
  });

  it("fails closed for an uninstalled WORKFLOW_MANIFEST subject", () => {
    const workflowContext: PersistedApprovalContext = {
      ...txIntentContext,
      subject: {
        kind: "WORKFLOW_MANIFEST",
        subjectId: "workflow_001",
        workflowId: "workflow_001",
        authorizationHash: digest
      }
    };

    expect(() => createApprovalDeliveryProjection(workflowContext)).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
  });

  it("rejects malformed TX_INTENT identity and authorization binding", () => {
    expect(() => createApprovalDeliveryProjection({
      ...txIntentContext,
      subject: { ...txIntentContext.subject, subjectId: "different_prepare" }
    })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/u);
    expect(() => createApprovalDeliveryProjection({
      ...txIntentContext,
      subject: { ...txIntentContext.subject, authorizationHash: "A".repeat(64) }
    })).toThrow(/APPROVAL_PROVIDER_PROTOCOL_ERROR/u);
  });

  it("fails closed for malformed runtime authorization binding enums", () => {
    const validBinding = {
      subjectType: "TX_INTENT" as const,
      subjectId: "prepare_001",
      operation: "TRANSFER" as const,
      payloadHash: payloadDigest,
      projectionVersion: 1 as const,
      projectionHash: digest
    };
    for (const binding of [
      { ...validBinding, subjectType: "UNKNOWN" },
      { ...validBinding, subjectId: "" },
      { ...validBinding, operation: "UNKNOWN" },
      { ...validBinding, projectionVersion: 2 }
    ]) {
      expect(() => computeApprovalAuthorizationHash(binding as typeof validBinding)).toThrow(
        /APPROVAL_SUBJECT_UNSUPPORTED/u
      );
    }
  });

  it("keeps the exact governed-write and agent catalog inventories", () => {
    expect(governedApprovalOperations).toEqual(txDispatchOperations);
    expect(Object.keys(approvalProjectors)).toEqual(txDispatchOperations);
    expect(Object.keys(toolNameByGovernedOperation)).toEqual(txDispatchOperations);
    expect(governedApprovalOperations).not.toContain("APPROVE");
    expect(nyxIdV030RequiredCatalogOperations.map(({ operationId }) => operationId)).toEqual([
      "getAelfGatewayHealth", "getAelfChains", "createAelfWallet", "getAelfWalletProvisioning",
      "listAelfWallets", "getAelfWallet", "setAelfActiveWallet", "getAelfBalance", "getAelfPortfolio",
      "getAelfTokenList", "prepareAelfTransfer", "sendAelfTransfer", "viewAelfContract",
      "prepareAelfContractWrite", "sendAelfContractWrite", "prepareAelfCaRecover", "sendAelfCaRecover",
      "prepareAelfGuardianMutation", "sendAelfGuardianMutation", "startAelfCaAuthorization",
      "sendAelfCaChallenge", "submitAelfCaGuardianProof", "getAelfCaAuthorizationStatus",
      "getAelfApproval", "decideAelfApproval", "getAelfTransactionResult", "searchAelfscan",
      "getAelfscanAddressDetail", "getAelfscanTransactionDetail", "getAelfscanBlockDetail",
      "getAelfscanStatistics", "getAelfscanTokenDetail", "getAelfscanNftDetail",
      "listAelfscanContractEvents", "listAelfAuditEvents", "exportAelfAuditEvents",
      "listAelfGatewayMetrics", "getAelfOperatorReadiness", "getAelfAwakenSwapQuote",
      "getAelfAwakenPair", "getAelfAwakenLiquidityPositions", "prepareAelfAwakenSwap",
      "sendAelfAwakenSwap", "listAelfDaoNetworkProposals", "getAelfDaoNetworkProposal",
      "getAelfDaoProposalContext", "listAelfDaoProposalDiscussions", "prepareAelfDaoProposal",
      "sendAelfDaoProposal", "prepareAelfDaoVote", "sendAelfDaoVote", "getAelfNftCollection",
      "getAelfNftItem", "getAelfNftMarketDetail", "getAelfNftPriceQuote",
      "prepareAelfNftCollectionCreate", "sendAelfNftCollectionCreate", "prepareAelfNftItemCreate",
      "sendAelfNftItemCreate", "prepareAelfNftListing", "sendAelfNftListing",
      "prepareAelfNftPurchase", "sendAelfNftPurchase", "prepareAelfNftTransfer", "sendAelfNftTransfer"
    ]);
  });
});
