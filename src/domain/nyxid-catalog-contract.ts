type HttpMethod = "delete" | "get" | "patch" | "post" | "put";

interface OpenApiOperation {
  operationId?: unknown;
  requestBody?: unknown;
}

interface OpenApiDocument {
  paths?: unknown;
}

export interface NyxIdCatalogOperation {
  method: HttpMethod;
  path: string;
  operationId: string;
}

export interface NyxIdCatalogValidationResult {
  valid: boolean;
  generatedOperationIds: string[];
  missingRequiredOperationIds: string[];
  unexpectedOperationIds: string[];
  unexpectedForbiddenOperationIds: string[];
  duplicateOperationIds: string[];
  unsafeSendAelfTransferReasons: string[];
  unsafeSendAelfContractWriteReasons: string[];
  unsafeSendAelfCaRecoverReasons: string[];
  unsafeSendAelfGuardianMutationReasons: string[];
  unsafeDomainSendReasons: string[];
}

const httpMethods = new Set<HttpMethod>(["delete", "get", "patch", "post", "put"]);

export const nyxIdV030RequiredCatalogOperations: readonly NyxIdCatalogOperation[] = [
  { method: "get", path: "/health", operationId: "getAelfGatewayHealth" },
  { method: "get", path: "/chains", operationId: "getAelfChains" },
  { method: "post", path: "/wallets", operationId: "createAelfWallet" },
  { method: "get", path: "/wallet-provisions/{provisioningId}", operationId: "getAelfWalletProvisioning" },
  { method: "get", path: "/wallets", operationId: "listAelfWallets" },
  { method: "get", path: "/wallets/{walletId}", operationId: "getAelfWallet" },
  { method: "post", path: "/wallets/{walletId}/active", operationId: "setAelfActiveWallet" },
  { method: "get", path: "/balances", operationId: "getAelfBalance" },
  { method: "get", path: "/wallets/{walletId}/portfolio", operationId: "getAelfPortfolio" },
  { method: "get", path: "/wallets/{walletId}/tokens", operationId: "getAelfTokenList" },
  { method: "post", path: "/transfers/prepare", operationId: "prepareAelfTransfer" },
  { method: "post", path: "/transfers/send", operationId: "sendAelfTransfer" },
  { method: "post", path: "/contracts/view", operationId: "viewAelfContract" },
  { method: "post", path: "/contracts/write/prepare", operationId: "prepareAelfContractWrite" },
  { method: "post", path: "/contracts/write/send", operationId: "sendAelfContractWrite" },
  { method: "post", path: "/ca/recover/prepare", operationId: "prepareAelfCaRecover" },
  { method: "post", path: "/ca/recover/send", operationId: "sendAelfCaRecover" },
  { method: "post", path: "/ca/guardians/prepare", operationId: "prepareAelfGuardianMutation" },
  { method: "post", path: "/ca/guardians/send", operationId: "sendAelfGuardianMutation" },
  { method: "post", path: "/ca/auth/sessions", operationId: "startAelfCaAuthorization" },
  {
    method: "post",
    path: "/ca/auth/sessions/{sessionId}/challenges",
    operationId: "sendAelfCaChallenge"
  },
  {
    method: "post",
    path: "/ca/auth/sessions/{sessionId}/proofs",
    operationId: "submitAelfCaGuardianProof"
  },
  {
    method: "get",
    path: "/ca/auth/sessions/{sessionId}",
    operationId: "getAelfCaAuthorizationStatus"
  },
  { method: "get", path: "/approvals/{approvalId}", operationId: "getAelfApproval" },
  { method: "post", path: "/approvals/{approvalId}", operationId: "decideAelfApproval" },
  { method: "get", path: "/transactions/{txId}", operationId: "getAelfTransactionResult" },
  { method: "get", path: "/explorer/search", operationId: "searchAelfscan" },
  { method: "get", path: "/explorer/address/{address}", operationId: "getAelfscanAddressDetail" },
  { method: "get", path: "/explorer/transactions/{txId}", operationId: "getAelfscanTransactionDetail" },
  { method: "get", path: "/explorer/blocks/{blockId}", operationId: "getAelfscanBlockDetail" },
  { method: "get", path: "/explorer/statistics", operationId: "getAelfscanStatistics" },
  { method: "get", path: "/explorer/tokens/{tokenId}", operationId: "getAelfscanTokenDetail" },
  { method: "get", path: "/explorer/nfts/{collection}/{tokenId}", operationId: "getAelfscanNftDetail" },
  { method: "get", path: "/explorer/contracts/{contractAddress}/events", operationId: "listAelfscanContractEvents" },
  { method: "get", path: "/admin/audit-events", operationId: "listAelfAuditEvents" },
  { method: "get", path: "/admin/audit-events/export", operationId: "exportAelfAuditEvents" },
  { method: "get", path: "/admin/metrics", operationId: "listAelfGatewayMetrics" },
  { method: "get", path: "/admin/operator-readiness", operationId: "getAelfOperatorReadiness" },
  { method: "get", path: "/defi/awaken/quotes", operationId: "getAelfAwakenSwapQuote" },
  { method: "get", path: "/defi/awaken/pairs", operationId: "getAelfAwakenPair" },
  { method: "get", path: "/wallets/{walletId}/defi/awaken/positions", operationId: "getAelfAwakenLiquidityPositions" },
  { method: "post", path: "/defi/awaken/swaps/prepare", operationId: "prepareAelfAwakenSwap" },
  { method: "post", path: "/defi/awaken/swaps/send", operationId: "sendAelfAwakenSwap" },
  { method: "get", path: "/dao/network/proposals", operationId: "listAelfDaoNetworkProposals" },
  { method: "get", path: "/dao/network/proposals/{proposalId}", operationId: "getAelfDaoNetworkProposal" },
  { method: "get", path: "/dao/proposals/{proposalId}/context", operationId: "getAelfDaoProposalContext" },
  { method: "get", path: "/dao/proposals/{proposalId}/discussions", operationId: "listAelfDaoProposalDiscussions" },
  { method: "post", path: "/dao/organizations/prepare", operationId: "prepareAelfDaoOrganization" },
  { method: "post", path: "/dao/organizations/send", operationId: "sendAelfDaoOrganization" },
  { method: "post", path: "/dao/proposals/prepare", operationId: "prepareAelfDaoProposal" },
  { method: "post", path: "/dao/proposals/send", operationId: "sendAelfDaoProposal" },
  { method: "post", path: "/dao/votes/prepare", operationId: "prepareAelfDaoVote" },
  { method: "post", path: "/dao/votes/send", operationId: "sendAelfDaoVote" },
  { method: "get", path: "/nfts/collections/{symbol}", operationId: "getAelfNftCollection" },
  { method: "get", path: "/nfts/items/{symbol}", operationId: "getAelfNftItem" },
  { method: "get", path: "/nfts/items/{symbol}/market", operationId: "getAelfNftMarketDetail" },
  { method: "get", path: "/nfts/items/{symbol}/quote", operationId: "getAelfNftPriceQuote" },
  {
    method: "get",
    path: "/nfts/collections/seed-quotes/{symbol}",
    operationId: "getAelfNftCollectionSeedQuote"
  },
  { method: "post", path: "/nfts/collections/prepare", operationId: "prepareAelfNftCollectionCreate" },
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
  { method: "post", path: "/nfts/collections/send", operationId: "sendAelfNftCollectionCreate" },
  { method: "post", path: "/nfts/items/prepare", operationId: "prepareAelfNftItemCreate" },
  { method: "post", path: "/nfts/items/send", operationId: "sendAelfNftItemCreate" },
  { method: "post", path: "/nfts/listings/prepare", operationId: "prepareAelfNftListing" },
  { method: "post", path: "/nfts/listings/send", operationId: "sendAelfNftListing" },
  { method: "post", path: "/nfts/purchases/prepare", operationId: "prepareAelfNftPurchase" },
  { method: "post", path: "/nfts/purchases/send", operationId: "sendAelfNftPurchase" },
  { method: "post", path: "/nfts/transfers/prepare", operationId: "prepareAelfNftTransfer" },
  { method: "post", path: "/nfts/transfers/send", operationId: "sendAelfNftTransfer" },
  { method: "get", path: "/tokens/seeds/quote", operationId: "getAelfTokenSeedQuote" },
  { method: "post", path: "/tokens/seeds/purchase/prepare", operationId: "prepareAelfTokenSeedPurchase" },
  { method: "post", path: "/tokens/seeds/purchase/send", operationId: "sendAelfTokenSeedPurchase" },
  { method: "post", path: "/tokens/create/prepare", operationId: "prepareAelfTokenCreate" },
  { method: "post", path: "/tokens/create/send", operationId: "sendAelfTokenCreate" },
  { method: "post", path: "/tokens/issues/prepare", operationId: "prepareAelfTokenIssue" },
  { method: "post", path: "/tokens/issues/send", operationId: "sendAelfTokenIssue" }
] as const;

/** Backward-compatible v0.2 documentation catalog. Runtime validation uses the v0.3 catalog below. */
export const nyxIdRequiredCatalogOperations = nyxIdV030RequiredCatalogOperations.slice(0, 38);

export const nyxIdRequiredOperationIds = nyxIdV030RequiredCatalogOperations.map(
  (operation) => operation.operationId
);

export const nyxIdForbiddenOperationIds = [
  "importAelfWallet",
  "backupAelfWallet",
  "deleteAelfWallet",
  "exportAelfPrivateKey",
  "rawAelfTransfer",
  "rawAelfContractCall",
  "rawAelfContractSend",
  "rawAelfPortfolio",
  "getRawAelfPortfolio",
  "writeAelfPortfolio",
  "rawAelfSignerPayload",
  "getAelfApprovalPage",
  "decideAelfApprovalFromPage",
  "getAelfAuditDashboard",
  "renderAelfApprovalUi",
  "renderAelfAuditUi",
  "listAelfOperatorApprovals",
  "runAelfTxPoller",
  "configureAelfPolicy",
  "configureAelfStorage",
  "approveAelfSpender",
  "sendAelfContract",
  "callAelfContract",
  "forwardAelfContract",
  "recoverAelfWallet",
  "mutateAelfGuardian",
  "recoverWallet",
  "mutateGuardian",
  "registerAelfGuardian",
  "updateAelfGuardian",
  "removeAelfGuardian",
  "rawPortkeyCaRecover",
  "rawPortkeyCaGuardianMutation",
  "rawPortkeyCaForwardCall",
  "portkeyBackupWallet",
  "portkeyImportWallet",
  "portkeyImportCaWallet",
  "portkeyExportPrivateKey",
  "portkeyExportCaWallet",
  "portkeyCaForwardCall",
  "portkeyCaRecover",
  "portkeyCaGuardianMutation",
  "portkeyCaMutateGuardian",
  "portkeyCaImport",
  "portkeyCaExport",
  "recoverPortkeyCaWallet",
  "mutatePortkeyGuardian",
  "importPortkeyCaWallet",
  "exportPortkeyCaWallet",
  "transferAelfNft",
  "transferAelfToken",
  "prepareAelfToken",
  "sendAelfToken",
  "rawAelfTokenTransaction",
  "callAelfTokenContract",
  "executeAelfTokenOperation",
  "dispatchAelfTokenProvider",
  "swapAelfDex",
  "bridgeAelfCrossChain",
  "createAelfDaoProposal",
  "voteAelfDaoProposal",
  "executeAelfDaoProposal",
  "rawAelfDaoCall",
  "unboundedAelfAuditExport"
] as const;

export function validateNyxIdCatalogContract(document: unknown): NyxIdCatalogValidationResult {
  const generatedOperationIds = extractOpenApiOperationIds(document);
  const generatedOperationIdSet = new Set(generatedOperationIds);
  const missingRequiredOperationIds = nyxIdRequiredOperationIds.filter(
    (operationId) => !generatedOperationIdSet.has(operationId)
  );
  const requiredOperationIdSet = new Set<string>(nyxIdRequiredOperationIds);
  const unexpectedOperationIds = generatedOperationIds.filter(
    (operationId) => !requiredOperationIdSet.has(operationId)
  );
  const unexpectedForbiddenOperationIds = nyxIdForbiddenOperationIds.filter((operationId) =>
    generatedOperationIdSet.has(operationId)
  );
  const duplicateOperationIds = findDuplicateOperationIds(generatedOperationIds);
  const unsafeSendAelfTransferReasons = validatePrepareIdOnlyBody(document, {
    method: "post",
    path: "/transfers/send",
    operationId: "sendAelfTransfer"
  });
  const unsafeSendAelfContractWriteReasons = validatePrepareIdOnlyBody(document, {
    method: "post",
    path: "/contracts/write/send",
    operationId: "sendAelfContractWrite"
  });
  const unsafeSendAelfCaRecoverReasons = validatePrepareIdOnlyBody(document, {
    method: "post",
    path: "/ca/recover/send",
    operationId: "sendAelfCaRecover"
  });
  const unsafeSendAelfGuardianMutationReasons = validatePrepareIdOnlyBody(document, {
    method: "post",
    path: "/ca/guardians/send",
    operationId: "sendAelfGuardianMutation"
  });
  const unsafeDomainSendReasons = domainSendOperations.flatMap((operation) =>
    validatePrepareIdOnlyBody(document, operation)
  );

  return {
    valid:
      missingRequiredOperationIds.length === 0 &&
      unexpectedOperationIds.length === 0 &&
      unexpectedForbiddenOperationIds.length === 0 &&
      duplicateOperationIds.length === 0 &&
      unsafeSendAelfTransferReasons.length === 0 &&
      unsafeSendAelfContractWriteReasons.length === 0 &&
      unsafeSendAelfCaRecoverReasons.length === 0 &&
      unsafeSendAelfGuardianMutationReasons.length === 0 &&
      unsafeDomainSendReasons.length === 0,
    generatedOperationIds,
    missingRequiredOperationIds,
    unexpectedOperationIds,
    unexpectedForbiddenOperationIds,
    duplicateOperationIds,
    unsafeSendAelfTransferReasons,
    unsafeSendAelfContractWriteReasons,
    unsafeSendAelfCaRecoverReasons,
    unsafeSendAelfGuardianMutationReasons,
    unsafeDomainSendReasons
  };
}

const domainSendOperations = nyxIdV030RequiredCatalogOperations.filter(
  (operation) =>
    operation.method === "post" &&
    (operation.operationId.startsWith("sendAelfAwaken") ||
      operation.operationId.startsWith("sendAelfDao") ||
      operation.operationId.startsWith("sendAelfNft") ||
      operation.operationId.startsWith("sendAelfToken"))
);

export function extractOpenApiOperationIds(document: unknown): string[] {
  const paths = readPaths(document);
  if (paths === undefined) {
    return [];
  }

  const operationIds: string[] = [];

  for (const pathItem of Object.values(paths)) {
    if (!isRecord(pathItem)) {
      continue;
    }

    for (const [method, operation] of Object.entries(pathItem)) {
      if (!isHttpMethod(method) || !isRecord(operation)) {
        continue;
      }

      const operationId = (operation as OpenApiOperation).operationId;
      if (typeof operationId === "string" && operationId.length > 0) {
        operationIds.push(operationId);
      }
    }
  }

  return operationIds;
}

export function readOpenApiOperation(
  document: unknown,
  operation: NyxIdCatalogOperation
): OpenApiOperation | undefined {
  const paths = readPaths(document);
  const pathItem = paths?.[operation.path];

  if (!isRecord(pathItem)) {
    return undefined;
  }

  const openApiOperation = pathItem[operation.method];
  return isRecord(openApiOperation) ? (openApiOperation as OpenApiOperation) : undefined;
}

function validatePrepareIdOnlyBody(document: unknown, catalogOperation: NyxIdCatalogOperation): string[] {
  const operation = readOpenApiOperation(document, catalogOperation);
  const schema = readJsonBodySchema(operation);

  if (schema === undefined) {
    return [`${catalogOperation.operationId} request body schema is missing`];
  }

  const properties = isRecord(schema.properties) ? Object.keys(schema.properties).sort() : [];
  const required = Array.isArray(schema.required)
    ? schema.required.filter((item): item is string => typeof item === "string").sort()
    : [];
  const reasons: string[] = [];

  if (!sameStringArray(properties, ["prepareId"])) {
    reasons.push(`${catalogOperation.operationId} fields are ${formatFieldList(properties)}`);
  }

  if (!sameStringArray(required, ["prepareId"])) {
    reasons.push(`${catalogOperation.operationId} required fields are ${formatFieldList(required)}`);
  }

  if (schema.additionalProperties !== false) {
    reasons.push(`${catalogOperation.operationId} must set additionalProperties to false`);
  }

  return reasons;
}

function readJsonBodySchema(operation: OpenApiOperation | undefined): Record<string, unknown> | undefined {
  if (!isRecord(operation?.requestBody)) {
    return undefined;
  }

  const content = operation.requestBody.content;
  if (!isRecord(content)) {
    return undefined;
  }

  const jsonBody = content["application/json"];
  if (!isRecord(jsonBody) || !isRecord(jsonBody.schema)) {
    return undefined;
  }

  return jsonBody.schema;
}

function readPaths(document: unknown): Record<string, unknown> | undefined {
  if (!isRecord(document)) {
    return undefined;
  }

  const openApiDocument = document as OpenApiDocument;
  return isRecord(openApiDocument.paths) ? openApiDocument.paths : undefined;
}

function findDuplicateOperationIds(operationIds: readonly string[]): string[] {
  const counts = new Map<string, number>();

  for (const operationId of operationIds) {
    counts.set(operationId, (counts.get(operationId) ?? 0) + 1);
  }

  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([operationId]) => operationId)
    .sort();
}

function isHttpMethod(value: string): value is HttpMethod {
  return httpMethods.has(value as HttpMethod);
}

function sameStringArray(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((item, index) => item === expected[index]);
}

function formatFieldList(fields: readonly string[]): string {
  return fields.length === 0 ? "[]" : `[${fields.join(", ")}]`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
