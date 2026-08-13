import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ApprovalEvent } from "../../src/db/repositories/approval-event-repository.js";
import type { TxIntent } from "../../src/db/repositories/tx-intent-repository.js";
import { isPublicJsonObject } from "../../src/domain/awaken-swap.js";
import {
  allApprovalProjectors,
  allGovernedApprovalOperations,
  allToolNameByGovernedOperation,
  approvalProjectors,
  createApprovalAuthorizationHash,
  createApprovalDeliveryProjection,
  governedApprovalOperations,
  toolNameByGovernedOperation,
  type AllPersistedApprovalContext
} from "../../src/domain/approval-projection.js";
import {
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { rehydrateApprovalContext } from "../../src/services/domain-intent-service.js";

type FixtureOperation = "DAO_CREATE" | "NFT_SEED_PAYMENT_APPROVE" | "TOKEN_SEED_PURCHASE";
type FixtureApprovalContext = Omit<AllPersistedApprovalContext, "operation"> & {
  readonly operation: FixtureOperation;
};

const payloadHash = "a".repeat(64);
const descriptorHash = "b".repeat(64);
const contractSetHash = "c".repeat(64);
const quoteDigest = "d".repeat(64);
const observedAt = "2030-01-01T00:00:00.000Z";
const expiresAt = "2030-01-01T00:10:00.000Z";
const sellerTdvv = "ELF_SELLER_tDVV";
const sellerAelf = "ELF_SELLER_AELF";

const evidenceByOperation: Record<FixtureOperation, PublicJsonObject> = {
  DAO_CREATE: {
    workflowStage: "TARGET",
    creator: sellerTdvv,
    daoName: "Nyx Governance Test DAO",
    governanceToken: "NYXGOV",
    governanceMechanism: "REFERENDUM",
    voteMechanism: "TOKEN_BALLOT",
    proposalTokenAmount: "100000000",
    voteTokenAmount: "100000000",
    daoContract: "ELF_DAO_tDVV",
    descriptorHash,
    contractSetHash,
    expiry: expiresAt
  },
  NFT_SEED_PAYMENT_APPROVE: {
    workflowStage: "PREREQUISITE",
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    symbol: "NYXART-0",
    priceSymbol: "ELF",
    amountAtomic: "200000000",
    maxAmountAtomic: "200000000",
    spender: "ELF_SYMBOL_REGISTER_AELF",
    tokenContract: "ELF_MULTI_TOKEN_AELF",
    quoteDigest,
    quoteExpiresAt: expiresAt,
    contractSetHash
  },
  TOKEN_SEED_PURCHASE: {
    workflowStage: "TARGET",
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    symbol: "NYXART-0",
    priceSymbol: "ELF",
    priceAtomic: "200000000",
    maxPriceAtomic: "200000000",
    issueTo: sellerAelf,
    quoteDigest,
    quoteExpiresAt: expiresAt,
    contractSetHash
  }
};

const expectedSummary: Record<FixtureOperation, string> = {
  DAO_CREATE: "DAO creation",
  NFT_SEED_PAYMENT_APPROVE: "NFT collection SEED payment approval",
  TOKEN_SEED_PURCHASE: "NFT collection SEED purchase"
};

describe("Mission 18 approval projection boundary", () => {
  it("preserves the old 21-operation surface and installs a separate 23-operation catalog", () => {
    expect(governedApprovalOperations).toHaveLength(21);
    expect(Object.keys(approvalProjectors)).toEqual(governedApprovalOperations);
    expect(Object.keys(toolNameByGovernedOperation)).toEqual(governedApprovalOperations);
    expect(allGovernedApprovalOperations).toEqual([
      ...governedApprovalOperations,
      "DAO_CREATE",
      "NFT_SEED_PAYMENT_APPROVE"
    ]);
    expect(allGovernedApprovalOperations).toHaveLength(23);
    expect(Object.keys(allApprovalProjectors)).toEqual(allGovernedApprovalOperations);
    expect(Object.keys(allToolNameByGovernedOperation)).toEqual(allGovernedApprovalOperations);
    expect(allToolNameByGovernedOperation).toMatchObject({
      DAO_CREATE: "aelf.dao.create",
      NFT_SEED_PAYMENT_APPROVE: "aelf.nft.seed.payment.approve",
      TOKEN_SEED_PURCHASE: "aelf.token.seed.purchase"
    });
  });

  it("projects only the exact reviewed public labels, placement, identity, and atomic values", () => {
    for (const operation of fixtureOperations()) {
      const delivery = deliveryFor(contextFor(operation));
      const projection = parseJsonRecord(delivery.arguments);

      expect(projection).toEqual({
        version: 1,
        operation,
        chainId: operation === "DAO_CREATE" ? "tDVV" : "AELF",
        riskLevel: "HIGH",
        expiresAt,
        payloadHash,
        summary: expectedSummary[operation],
        details: evidenceByOperation[operation]
      });
      expect(delivery.toolName).toBe(
        allToolNameByGovernedOperation[operation]
      );
      expect(delivery.toolCallId).toBe(`prepare_${operation.toLowerCase()}`);
    }
  });

  it("keeps owner, wallet, approval, signer, provider, and signed material out of public arguments", () => {
    for (const operation of fixtureOperations()) {
      const publicJson = deliveryFor(contextFor(operation)).arguments;
      expect(publicJson).not.toMatch(
        /ownerNyxUserId|walletId|prepareId|approvalId|idempotency|privateKey|mnemonic|keystore|credentials|signedBytes|signedTransaction|rawProvider|providerPayload|providerSnapshot|signerInput|Authorization/iu
      );
      expect(publicJson).not.toContain("nyx_fixture_owner");
      expect(publicJson).not.toContain("approval_fixture");
    }
  });

  it("rejects any extra field instead of attempting outbound redaction", () => {
    const forbiddenFields = [
      "privateKey",
      "credentials",
      "signedBytes",
      "signedTransaction",
      "rawProviderPayload",
      "providerPayload",
      "providerSnapshot",
      "signerInput",
      "Authorization",
      "prepareId",
      "approvalId",
      "walletId",
      "ownerNyxUserId"
    ] as const;

    for (const operation of fixtureOperations()) {
      for (const field of forbiddenFields) {
        expect(() => deliveryFor(contextFor(operation, {
          ...evidenceByOperation[operation],
          [field]: "synthetic-sensitive-value"
        })), `${operation}.${field}`).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);
      }
    }
  });

  it("rejects secret-looking values even when supplied under an otherwise public label", () => {
    const secretHeader = ["-----BEGIN ", "PRIVATE", " KEY-----"].join("");
    expect(() => deliveryFor(contextFor("DAO_CREATE", {
      ...evidenceByOperation.DAO_CREATE,
      daoName: `${secretHeader} synthetic`
    }))).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);
  });

  it("rejects one-sided NFT classification instead of treating it as legacy FT evidence", () => {
    const missingAssetType = { ...evidenceByOperation.TOKEN_SEED_PURCHASE };
    delete missingAssetType.assetType;
    expect(() => deliveryFor(contextFor("TOKEN_SEED_PURCHASE", missingAssetType))).toThrow(
      /APPROVAL_SUBJECT_UNSUPPORTED/iu
    );

    const missingProviderTokenType = { ...evidenceByOperation.TOKEN_SEED_PURCHASE };
    delete missingProviderTokenType.providerTokenType;
    expect(() => deliveryFor(contextFor("TOKEN_SEED_PURCHASE", missingProviderTokenType))).toThrow(
      /APPROVAL_SUBJECT_UNSUPPORTED/iu
    );
  });

  it("keeps the legacy FT TOKEN_SEED_PURCHASE projection unchanged", () => {
    const evidence = legacyFtPurchaseEvidence();
    const projection = parseJsonRecord(
      deliveryFor(contextFor("TOKEN_SEED_PURCHASE", evidence)).arguments
    );

    expect(projection.summary).toBe("Token SEED purchase");
    expect(projection.details).toEqual(evidence);
    expect(projection.details).not.toHaveProperty("assetType");
    expect(projection.details).not.toHaveProperty("providerTokenType");
  });
});

describe("Mission 18 immutable approval ownership", () => {
  it("rehydrates DAO create from the same owner and immutable seller wallet address", () => {
    const intent = persistedIntent("DAO_CREATE", sellerTdvv, evidenceByOperation.DAO_CREATE);
    const approval = persistedApproval(intent);
    const context = rehydrateApprovalContext(intent, approval);
    const projection = parseJsonRecord(deliveryFor(
      context
    ).arguments);
    const details = requireJsonRecord(projection.details);

    expect(context.ownerNyxUserId).toBe(intent.ownerNyxUserId);
    expect(details.creator).toBe(intent.fromAddress);
    expect(details.workflowStage).toBe("TARGET");
  });

  it("rejects a different Nyx approver or approval-to-intent identity", () => {
    const intent = persistedIntent("DAO_CREATE", sellerTdvv, evidenceByOperation.DAO_CREATE);
    const approval = persistedApproval(intent);

    expect(() => rehydrateApprovalContext(intent, {
      ...approval,
      approverNyxUserId: "nyx_other_owner"
    })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);
    expect(() => rehydrateApprovalContext(intent, {
      ...approval,
      txIntentId: "prepare_other"
    })).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);
    expect(() => rehydrateApprovalContext({
      ...intent,
      approvalId: "approval_other"
    }, approval)).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);
  });

  it("rejects persisted DAO creator or NFT issueTo drift from the immutable wallet address", () => {
    expect(() => rehydrateApprovalContext(
      persistedIntent("DAO_CREATE", sellerTdvv, {
        ...evidenceByOperation.DAO_CREATE,
        creator: "ELF_OTHER_tDVV"
      }),
      persistedApproval(persistedIntent("DAO_CREATE", sellerTdvv, {
        ...evidenceByOperation.DAO_CREATE,
        creator: "ELF_OTHER_tDVV"
      }))
    )).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);

    const nftIntent = persistedIntent("TOKEN_SEED_PURCHASE", sellerAelf, {
      ...evidenceByOperation.TOKEN_SEED_PURCHASE,
      issueTo: "ELF_OTHER_AELF"
    }, nftPurchasePayload());
    expect(() => rehydrateApprovalContext(
      nftIntent,
      persistedApproval(nftIntent)
    )).toThrow(/APPROVAL_SUBJECT_UNSUPPORTED/iu);
  });

  it("rehydrates the generalized NFT purchase from canonical atomic values while rawAmount stays null", () => {
    const intent = persistedIntent(
      "TOKEN_SEED_PURCHASE",
      sellerAelf,
      evidenceByOperation.TOKEN_SEED_PURCHASE,
      nftPurchasePayload()
    );
    const context = rehydrateApprovalContext(intent, persistedApproval(intent));
    const projection = parseJsonRecord(
      deliveryFor(context).arguments
    );

    expect(intent.rawAmount).toBeNull();
    expect(projection.summary).toBe("NFT collection SEED purchase");
    expect(projection.details).toEqual(evidenceByOperation.TOKEN_SEED_PURCHASE);
  });

  it("rehydrates a legacy FT purchase without inventing NFT classification", () => {
    const evidence = legacyFtPurchaseEvidence();
    const intent = persistedIntent(
      "TOKEN_SEED_PURCHASE",
      sellerAelf,
      evidence,
      legacyFtPurchasePayload()
    );
    const context = rehydrateApprovalContext(intent, persistedApproval(intent));
    const projection = parseJsonRecord(
      deliveryFor(context).arguments
    );

    expect(projection.summary).toBe("Token SEED purchase");
    expect(projection.details).toEqual(evidence);
  });
});

function fixtureOperations(): readonly FixtureOperation[] {
  return ["DAO_CREATE", "NFT_SEED_PAYMENT_APPROVE", "TOKEN_SEED_PURCHASE"];
}

function parseJsonRecord(value: string): Readonly<Record<string, unknown>> {
  return requireJsonRecord(JSON.parse(value));
}

function requireJsonRecord(value: unknown): Readonly<Record<string, unknown>> {
  if (!isPublicJsonObject(value)) {
    throw new Error("Expected public JSON object");
  }
  return value;
}

function contextFor(
  operation: FixtureOperation,
  projectionEvidence: PublicJsonObject = evidenceByOperation[operation]
): FixtureApprovalContext {
  return {
    ownerNyxUserId: "nyx_fixture_owner",
    approvalId: "approval_fixture",
    subject: {
      kind: "TX_INTENT",
      subjectId: `prepare_${operation.toLowerCase()}`,
      prepareId: `prepare_${operation.toLowerCase()}`,
      authorizationHash: "0".repeat(64)
    },
    operation,
    chainId: operation === "DAO_CREATE" ? "tDVV" : "AELF",
    riskLevel: "HIGH",
    expiresAt,
    payloadHash,
    projectionEvidence
  };
}

function deliveryFor(context: AllPersistedApprovalContext) {
  const authorizationHash = createApprovalAuthorizationHash(context);
  return createApprovalDeliveryProjection({
    ...context,
    subject: { ...context.subject, authorizationHash }
  });
}

function persistedIntent(
  operation: FixtureOperation,
  fromAddress: string,
  evidence: PublicJsonObject,
  domainPayload: PublicJsonObject = domainPayloadFor(operation)
): TxIntent {
  const prepareId = `prepare_${operation.toLowerCase()}`;
  const chainId = operation === "DAO_CREATE" ? "tDVV" : "AELF";
  const workflowStage = operation === "NFT_SEED_PAYMENT_APPROVE" ? "PREREQUISITE" : "TARGET";
  const workflowId = "workflow_fixture_001";
  const metadata = buildDomainIntentMetadata({
    kind: operation,
    chainId,
    workflowId,
    workflowStage,
    payload: domainPayload,
    summary: evidence,
    providerSnapshot: providerSnapshotFor(operation, domainPayload)
  });
  return {
    id: prepareId,
    ownerNyxUserId: "nyx_fixture_owner",
    walletId: "wallet_fixture_seller",
    operation,
    chainId,
    fromAddress,
    toAddress: operation === "DAO_CREATE" ? "ELF_DAO_tDVV" : "ELF_SYMBOL_REGISTER_AELF",
    symbol: operation === "DAO_CREATE" ? null : "NYXART-0",
    humanAmount: null,
    rawAmount: null,
    memo: null,
    payloadHash: metadata.payloadHash,
    idempotencyKey: `fixture-${operation.toLowerCase()}`,
    status: "APPROVED",
    riskLevel: "HIGH",
    estimatedFeeJson: null,
    domainKind: operation,
    workflowId,
    workflowStage,
    domainPayloadJson: metadata.domainPayloadJson,
    providerSnapshotJson: metadata.providerSnapshotJson,
    summaryJson: metadata.summaryJson,
    approvalId: "approval_fixture",
    expiresAt,
    txId: null,
    errorCode: null,
    errorMessage: null,
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt: "2030-01-01T00:00:00.000Z"
  };
}

function domainPayloadFor(operation: FixtureOperation): PublicJsonObject {
  if (operation === "DAO_CREATE") {
    const contractInput: PublicJsonObject = {
      metadata: {
        name: "Nyx Governance Test DAO",
        description: "Disposable governed fixture"
      },
      governanceToken: "NYXGOV",
      governanceMechanism: 0,
      isTreasuryNeeded: false,
      isNetworkDao: false
    };
    const typedRequestDigest = hashPublic(contractInput);
    return {
      contract: "ELF_DAO_tDVV",
      method: "CreateDAO",
      contractInput,
      typedRequestDigest,
      packedInputDigest: hashText(`packed:${canonicalizePublicJson(contractInput)}`)
    };
  }
  if (operation === "NFT_SEED_PAYMENT_APPROVE") {
    return {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      contract: "ELF_MULTI_TOKEN_AELF",
      method: "Approve",
      contractInput: {
        symbol: "ELF",
        spender: "ELF_SYMBOL_REGISTER_AELF",
        amount: "200000000"
      },
      symbol: "ELF",
      spender: "ELF_SYMBOL_REGISTER_AELF",
      amountRaw: "200000000",
      maxAmountRaw: "200000000"
    };
  }
  return nftPurchasePayload();
}

function nftPurchasePayload(): PublicJsonObject {
  return {
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    contract: "ELF_SYMBOL_REGISTER_AELF",
    method: "Buy",
    contractInput: { symbol: "NYXART-0", issueTo: sellerAelf },
    symbol: "NYXART-0",
    issueTo: sellerAelf,
    priceRaw: "200000000",
    maxPriceRaw: "200000000",
    paymentApprovalPrepareId: "prepare_nft_seed_payment_approve"
  };
}

function legacyFtPurchaseEvidence(): PublicJsonObject {
  return {
    symbol: "AGENT",
    priceSymbol: "ELF",
    paymentAmount: "2",
    maxPayment: "2",
    issueTo: sellerAelf,
    quoteId: quoteDigest,
    quoteExpiresAt: expiresAt,
    contractSetHash,
    paymentApprovalPrepareId: "prepare_token_seed_payment_approve"
  };
}

function legacyFtPurchasePayload(): PublicJsonObject {
  return {
    contract: "ELF_SYMBOL_REGISTER_AELF",
    method: "Buy",
    contractInput: { symbol: "AGENT", issueTo: sellerAelf },
    symbol: "AGENT",
    priceSymbol: "ELF",
    paymentAmount: "2",
    paymentDecimals: 8,
    maxPayment: "2",
    issueTo: sellerAelf,
    quoteId: quoteDigest,
    quotedAt: "2030-01-01T00:00:00.000Z",
    quoteExpiresAt: expiresAt,
    contractSetHash,
    paymentApprovalPrepareId: "prepare_token_seed_payment_approve"
  };
}

function providerSnapshotFor(operation: FixtureOperation, payload: PublicJsonObject) {
  if (operation === "DAO_CREATE") {
    const contractInput = requirePublicObject(payload.contractInput, "DAO contractInput");
    return createProviderSnapshot({
      provider: "tomorrowdao",
      packageVersion: "0.4.3",
      chainId: "tDVV",
      contracts: { dao: requiredText(payload.contract, "DAO contract") },
      observedAt,
      expiresAt,
      simulation: {
        chainId: "tDVV",
        contractAddress: requiredText(payload.contract, "DAO contract"),
        methodName: "CreateDAO",
        paramsDigest: hashPublic(contractInput),
        typedRequestDigest: requiredText(payload.typedRequestDigest, "typedRequestDigest"),
        packedInputDigest: requiredText(payload.packedInputDigest, "packedInputDigest")
      }
    });
  }

  const contracts = {
    multiToken: "ELF_MULTI_TOKEN_AELF",
    symbolRegister: "ELF_SYMBOL_REGISTER_AELF",
    tokenAdapter: "ELF_TOKEN_ADAPTER_AELF"
  };
  if (operation === "TOKEN_SEED_PURCHASE" && !Object.hasOwn(payload, "assetType")) {
    return createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts,
      observedAt,
      expiresAt,
      quote: {
        quoteId: quoteDigest,
        contractSetHash,
        maxPayment: "2",
        symbol: "AGENT",
        tokenType: "FT",
        status: "AVAILABLE",
        priceSymbol: "ELF",
        priceAmount: "2",
        quotedAt: observedAt,
        expiresAt
      }
    });
  }

  const contractInput = requirePublicObject(payload.contractInput, "NFT contractInput");
  return createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts,
    observedAt,
    expiresAt,
    quote: {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      symbol: "NYXART-0",
      available: true,
      priceSymbol: "ELF",
      priceRaw: "200000000",
      quotedAt: observedAt,
      expiresAt,
      contractSetHash
    },
    simulation: {
      chainId: "AELF",
      contractAddress: requiredText(payload.contract, "NFT contract"),
      methodName: operation === "NFT_SEED_PAYMENT_APPROVE" ? "Approve" : "Buy",
      paramsDigest: hashPublic(contractInput)
    }
  });
}

function requirePublicObject(value: unknown, field: string): PublicJsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${field} must be a public object`);
  }
  return value as PublicJsonObject;
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${field} must be text`);
  }
  return value;
}

function hashPublic(value: PublicJsonObject): string {
  return hashText(canonicalizePublicJson(value));
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function persistedApproval(intent: TxIntent): ApprovalEvent {
  return {
    id: "approval_fixture",
    txIntentId: intent.id,
    approverNyxUserId: intent.ownerNyxUserId,
    provider: "LOCAL",
    channel: "LOCAL",
    status: "APPROVED",
    approvedAt: "2030-01-01T00:01:00.000Z",
    deniedAt: null,
    expiresAt,
    createdAt: "2030-01-01T00:00:00.000Z"
  };
}
