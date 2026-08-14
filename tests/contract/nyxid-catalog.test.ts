import { describe, expect, it } from "vitest";
import {
  nyxIdV030RequiredCatalogOperations,
  validateNyxIdCatalogContract
} from "../../src/domain/nyxid-catalog-contract.js";
import {
  buildCatalogVerifierApp,
  catalogVerifierGatewayConfig,
  formatValidationFailures
} from "../../scripts/verify-nyxid-catalog.js";

const frozenCatalogOperationIds = [
  "createAelfWallet",
  "decideAelfApproval",
  "exportAelfAuditEvents",
  "getAelfApproval",
  "getAelfAwakenLiquidityPositions",
  "getAelfAwakenPair",
  "getAelfAwakenSwapQuote",
  "getAelfBalance",
  "getAelfCaAuthorizationStatus",
  "getAelfChains",
  "getAelfDaoNetworkProposal",
  "getAelfDaoProposalContext",
  "getAelfGatewayHealth",
  "getAelfNftCollection",
  "getAelfNftCollectionSeedQuote",
  "getAelfNftItem",
  "getAelfNftMarketDetail",
  "getAelfNftPriceQuote",
  "getAelfOperatorReadiness",
  "getAelfPortfolio",
  "getAelfTokenList",
  "getAelfTokenSeedQuote",
  "getAelfTransactionResult",
  "getAelfWallet",
  "getAelfWalletProvisioning",
  "getAelfscanAddressDetail",
  "getAelfscanBlockDetail",
  "getAelfscanNftDetail",
  "getAelfscanStatistics",
  "getAelfscanTokenDetail",
  "getAelfscanTransactionDetail",
  "listAelfAuditEvents",
  "listAelfDaoNetworkProposals",
  "listAelfDaoProposalDiscussions",
  "listAelfGatewayMetrics",
  "listAelfWallets",
  "listAelfscanContractEvents",
  "prepareAelfAwakenSwap",
  "prepareAelfCaRecover",
  "prepareAelfContractWrite",
  "prepareAelfDaoOrganization",
  "prepareAelfDaoProposal",
  "prepareAelfDaoVote",
  "prepareAelfGuardianMutation",
  "prepareAelfNftCollectionCreate",
  "prepareAelfNftCollectionSeedPurchase",
  "prepareAelfNftItemCreate",
  "prepareAelfNftListing",
  "prepareAelfNftPurchase",
  "prepareAelfNftTransfer",
  "prepareAelfTokenCreate",
  "prepareAelfTokenIssue",
  "prepareAelfTokenSeedPurchase",
  "prepareAelfTransfer",
  "searchAelfscan",
  "sendAelfAwakenSwap",
  "sendAelfCaChallenge",
  "sendAelfCaRecover",
  "sendAelfContractWrite",
  "sendAelfDaoOrganization",
  "sendAelfDaoProposal",
  "sendAelfDaoVote",
  "sendAelfGuardianMutation",
  "sendAelfNftCollectionCreate",
  "sendAelfNftCollectionSeedPurchase",
  "sendAelfNftItemCreate",
  "sendAelfNftListing",
  "sendAelfNftPurchase",
  "sendAelfNftTransfer",
  "sendAelfTokenCreate",
  "sendAelfTokenIssue",
  "sendAelfTokenSeedPurchase",
  "sendAelfTransfer",
  "setAelfActiveWallet",
  "startAelfCaAuthorization",
  "submitAelfCaGuardianProof",
  "viewAelfContract"
] as const;

describe("NyxID catalog contract validation", () => {
  it("pins the literal sorted 77-operation catalog independently of the generator", () => {
    const generated = nyxIdV030RequiredCatalogOperations
      .map((operation) => operation.operationId)
      .sort();

    expect(frozenCatalogOperationIds).toHaveLength(77);
    expect([...frozenCatalogOperationIds]).toEqual([...frozenCatalogOperationIds].sort());
    expect(generated).toEqual(frozenCatalogOperationIds);
    expect(new Set(generated).size).toBe(77);
    expect(generated.some((operationId) =>
      /Nyx|ApprovalProfile|ApprovalToken|SessionRefresh|DeviceManagement|ExternalRequest|GenericTool/u.test(operationId)
    )).toBe(false);
  });

  it("accepts a catalog containing the approved Gateway operationIds and safe send body", () => {
    const result = validateNyxIdCatalogContract(buildCatalogDocument());

    expect(nyxIdV030RequiredCatalogOperations).toHaveLength(77);

    expect(nyxIdV030RequiredCatalogOperations).toContainEqual({
      method: "get",
      path: "/wallets/{walletId}/portfolio",
      operationId: "getAelfPortfolio"
    });
    expect(nyxIdV030RequiredCatalogOperations).toEqual(
      expect.arrayContaining([
        { method: "post", path: "/wallets/{walletId}/active", operationId: "setAelfActiveWallet" },
        { method: "get", path: "/wallets/{walletId}/tokens", operationId: "getAelfTokenList" },
        { method: "get", path: "/explorer/blocks/{blockId}", operationId: "getAelfscanBlockDetail" },
        { method: "get", path: "/explorer/statistics", operationId: "getAelfscanStatistics" },
        { method: "get", path: "/explorer/tokens/{tokenId}", operationId: "getAelfscanTokenDetail" },
        { method: "get", path: "/explorer/nfts/{collection}/{tokenId}", operationId: "getAelfscanNftDetail" },
        {
          method: "get",
          path: "/explorer/contracts/{contractAddress}/events",
          operationId: "listAelfscanContractEvents"
        },
        { method: "get", path: "/admin/audit-events/export", operationId: "exportAelfAuditEvents" },
        {
          method: "get",
          path: "/nfts/collections/seed-quotes/{symbol}",
          operationId: "getAelfNftCollectionSeedQuote"
        },
        {
          method: "post",
          path: "/nfts/collections/seeds/purchase/prepare",
          operationId: "prepareAelfNftCollectionSeedPurchase"
        },
        {
          method: "post",
          path: "/nfts/collections/seeds/purchase/send",
          operationId: "sendAelfNftCollectionSeedPurchase"
        },
        { method: "get", path: "/tokens/seeds/quote", operationId: "getAelfTokenSeedQuote" },
        { method: "post", path: "/tokens/seeds/purchase/prepare", operationId: "prepareAelfTokenSeedPurchase" },
        { method: "post", path: "/tokens/seeds/purchase/send", operationId: "sendAelfTokenSeedPurchase" },
        { method: "post", path: "/tokens/create/prepare", operationId: "prepareAelfTokenCreate" },
        { method: "post", path: "/tokens/create/send", operationId: "sendAelfTokenCreate" },
        { method: "post", path: "/tokens/issues/prepare", operationId: "prepareAelfTokenIssue" },
        { method: "post", path: "/tokens/issues/send", operationId: "sendAelfTokenIssue" }
      ])
    );
    expect(result).toMatchObject({
      valid: true,
      missingRequiredOperationIds: [],
      unexpectedOperationIds: [],
      unexpectedForbiddenOperationIds: [],
      duplicateOperationIds: [],
      unsafeSendAelfTransferReasons: [],
      unsafeSendAelfContractWriteReasons: [],
      unsafeSendAelfCaRecoverReasons: [],
      unsafeSendAelfGuardianMutationReasons: [],
      unsafeDomainSendReasons: []
    });
    expect(nyxIdV030RequiredCatalogOperations).toEqual(
      expect.arrayContaining([
        { method: "post", path: "/ca/recover/prepare", operationId: "prepareAelfCaRecover" },
        { method: "post", path: "/ca/recover/send", operationId: "sendAelfCaRecover" },
        { method: "post", path: "/ca/guardians/prepare", operationId: "prepareAelfGuardianMutation" },
        { method: "post", path: "/ca/guardians/send", operationId: "sendAelfGuardianMutation" }
      ])
    );
  });

  it("fails closed when a non-allowlisted operationId is added", () => {
    const document = buildCatalogDocument();
    document.paths["/unexpected"] = {
      get: { operationId: "unexpectedAelfCapability" }
    };

    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unexpectedOperationIds).toEqual(["unexpectedAelfCapability"]);
  });

  it("fails loudly when a required operationId is missing", () => {
    const document = buildCatalogDocument();
    delete document.paths["/wallets"]?.post;
    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.missingRequiredOperationIds).toEqual(["createAelfWallet"]);
  });

  it("fails loudly when forbidden or duplicate operationIds appear", () => {
    const document = buildCatalogDocument();
    document.paths["/wallets/import"] = {
      post: { operationId: "importAelfWallet" }
    };
    document.paths["/wallets/{walletId}/portfolio/raw"] = {
      get: { operationId: "rawAelfPortfolio" }
    };
    document.paths["/duplicate-health"] = {
      get: { operationId: "getAelfGatewayHealth" }
    };
    document.paths["/ca/recover/raw"] = {
      post: { operationId: "portkeyCaRecover" }
    };
    document.paths["/ca/guardians/raw"] = {
      post: { operationId: "rawPortkeyCaGuardianMutation" }
    };
    document.paths["/dao/proposals"] = {
      post: { operationId: "createAelfDaoProposal" }
    };
    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unexpectedForbiddenOperationIds).toEqual([
      "importAelfWallet",
      "rawAelfPortfolio",
      "rawPortkeyCaGuardianMutation",
      "portkeyCaRecover",
      "createAelfDaoProposal"
    ]);
    expect(result.duplicateOperationIds).toEqual(["getAelfGatewayHealth"]);
  });

  it("fails loudly when local browser UI operationIds appear in the agent catalog", () => {
    const document = buildCatalogDocument();
    document.paths["/approvals/{approvalId}/page"] = {
      get: { operationId: "getAelfApprovalPage" }
    };
    document.paths["/approvals/{approvalId}/decision"] = {
      post: { operationId: "decideAelfApprovalFromPage" }
    };
    document.paths["/admin/audit-dashboard"] = {
      get: { operationId: "getAelfAuditDashboard" }
    };
    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unexpectedForbiddenOperationIds).toEqual([
      "getAelfApprovalPage",
      "decideAelfApprovalFromPage",
      "getAelfAuditDashboard"
    ]);
  });

  it("fails loudly when sendAelfTransfer accepts fields beyond prepareId", () => {
    const document = buildCatalogDocument();
    const sendSchema = readSendSchema(document, "/transfers/send");

    sendSchema.properties = {
      prepareId: { type: "string" },
      to: { type: "string" }
    };
    sendSchema.required = ["prepareId", "to"];
    sendSchema.additionalProperties = true;

    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unsafeSendAelfTransferReasons).toEqual([
      "sendAelfTransfer fields are [prepareId, to]",
      "sendAelfTransfer required fields are [prepareId, to]",
      "sendAelfTransfer must set additionalProperties to false"
    ]);
  });

  it("fails loudly when sendAelfContractWrite accepts fields beyond prepareId", () => {
    const document = buildCatalogDocument();
    const sendSchema = readSendSchema(document, "/contracts/write/send");

    sendSchema.properties = {
      contractAddress: { type: "string" },
      methodName: { type: "string" },
      params: { type: "object" },
      prepareId: { type: "string" }
    };
    sendSchema.required = ["prepareId", "contractAddress", "methodName", "params"];
    sendSchema.additionalProperties = true;

    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unsafeSendAelfContractWriteReasons).toEqual([
      "sendAelfContractWrite fields are [contractAddress, methodName, params, prepareId]",
      "sendAelfContractWrite required fields are [contractAddress, methodName, params, prepareId]",
      "sendAelfContractWrite must set additionalProperties to false"
    ]);
  });

  it("fails loudly when CA send operations accept fields beyond prepareId", () => {
    const document = buildCatalogDocument();
    const recoverSchema = readSendSchema(document, "/ca/recover/send");
    const guardianSchema = readSendSchema(document, "/ca/guardians/send");

    recoverSchema.properties = {
      prepareId: { type: "string" },
      recoverTarget: { type: "object" }
    };
    recoverSchema.required = ["prepareId", "recoverTarget"];
    recoverSchema.additionalProperties = true;
    guardianSchema.properties = {
      guardian: { type: "object" },
      prepareId: { type: "string" }
    };
    guardianSchema.required = ["guardian", "prepareId"];
    guardianSchema.additionalProperties = true;

    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unsafeSendAelfCaRecoverReasons).toEqual([
      "sendAelfCaRecover fields are [prepareId, recoverTarget]",
      "sendAelfCaRecover required fields are [prepareId, recoverTarget]",
      "sendAelfCaRecover must set additionalProperties to false"
    ]);
    expect(result.unsafeSendAelfGuardianMutationReasons).toEqual([
      "sendAelfGuardianMutation fields are [guardian, prepareId]",
      "sendAelfGuardianMutation required fields are [guardian, prepareId]",
      "sendAelfGuardianMutation must set additionalProperties to false"
    ]);
  });

  it("fails loudly when a domain send accepts mutable transaction fields", () => {
    const document = buildCatalogDocument();
    const schema = readSendSchema(document, "/nfts/purchases/send");
    schema.properties.contract = { type: "string" };
    schema.required.push("contract");

    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unsafeDomainSendReasons).toEqual([
      "sendAelfNftPurchase fields are [contract, prepareId]",
      "sendAelfNftPurchase required fields are [contract, prepareId]"
    ]);
  });

  it("fails loudly for generic provider-native Token operationIds", () => {
    const document = buildCatalogDocument();
    document.paths["/tokens/raw"] = {
      post: { operationId: "rawAelfTokenTransaction" }
    };

    const result = validateNyxIdCatalogContract(document);

    expect(result.valid).toBe(false);
    expect(result.unexpectedForbiddenOperationIds).toEqual(["rawAelfTokenTransaction"]);
  });

  it("builds the scriptable verifier app in local-safe test mode", async () => {
    expect(catalogVerifierGatewayConfig.nodeEnv).toBe("test");

    const app = await buildCatalogVerifierApp();
    try {
      await app.ready();
      const response = await app.inject({ method: "GET", url: "/openapi.json" });
      const result = validateNyxIdCatalogContract(response.json());

      expect(response.statusCode).toBe(200);
      expect(result.valid).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("formats every exact-catalog failure family for operator output", () => {
    const document = buildCatalogDocument();
    delete document.paths["/wallets"]?.post;
    document.paths["/unexpected"] = { get: { operationId: "unexpectedAelfCapability" } };
    document.paths["/forbidden"] = { post: { operationId: "importAelfWallet" } };
    document.paths["/duplicate"] = { get: { operationId: "getAelfGatewayHealth" } };
    for (const path of [
      "/transfers/send",
      "/contracts/write/send",
      "/ca/recover/send",
      "/ca/guardians/send",
      "/defi/awaken/swaps/send"
    ]) {
      const schema = readSendSchema(document, path);
      schema.properties.extra = { type: "string" };
    }

    expect(formatValidationFailures(validateNyxIdCatalogContract(document))).toEqual(
      expect.arrayContaining([
        expect.stringContaining("missing required operationIds"),
        expect.stringContaining("unexpected operationIds"),
        expect.stringContaining("forbidden operationIds exposed"),
        expect.stringContaining("duplicate operationIds"),
        expect.stringContaining("sendAelfTransfer fields"),
        expect.stringContaining("sendAelfContractWrite fields"),
        expect.stringContaining("sendAelfCaRecover fields"),
        expect.stringContaining("sendAelfGuardianMutation fields"),
        expect.stringContaining("sendAelfAwakenSwap fields")
      ])
    );
    expect(formatValidationFailures(validateNyxIdCatalogContract(buildCatalogDocument()))).toEqual([]);
  });
});

function buildCatalogDocument(): {
  openapi: string;
  paths: Record<string, Record<string, Record<string, unknown>>>;
} {
  const document: {
    openapi: string;
    paths: Record<string, Record<string, Record<string, unknown>>>;
  } = {
    openapi: "3.1.0",
    paths: {}
  };

  for (const operation of nyxIdV030RequiredCatalogOperations) {
    const pathItem = document.paths[operation.path] ?? {};
    document.paths[operation.path] = pathItem;
    pathItem[operation.method] =
      isPrepareIdOnlySendOperation(operation.operationId)
        ? {
            operationId: operation.operationId,
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["prepareId"],
                    properties: {
                      prepareId: { type: "string" }
                    },
                    additionalProperties: false
                  }
                }
              }
            }
          }
        : { operationId: operation.operationId };
  }

  return document;
}

function isPrepareIdOnlySendOperation(operationId: string): boolean {
  return [
    "sendAelfTransfer",
    "sendAelfContractWrite",
    "sendAelfCaRecover",
    "sendAelfGuardianMutation"
  ].includes(operationId) ||
    operationId.startsWith("sendAelfAwaken") ||
    operationId.startsWith("sendAelfDao") ||
    operationId.startsWith("sendAelfNft") ||
    operationId.startsWith("sendAelfToken");
}

function readSendSchema(document: ReturnType<typeof buildCatalogDocument>, path: string): {
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: boolean;
} {
  const operation = document.paths[path]?.post;
  const requestBody = operation?.requestBody as
    | {
        content?: {
          "application/json"?: {
            schema?: {
              properties: Record<string, unknown>;
              required: string[];
              additionalProperties: boolean;
            };
          };
        };
      }
    | undefined;
  const schema = requestBody?.content?.["application/json"]?.schema;

  if (schema === undefined) {
    throw new Error(`Expected send schema for ${path}`);
  }

  return schema;
}
