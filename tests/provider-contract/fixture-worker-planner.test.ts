import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  allDomainWorkerDispatchOperationValues,
  fixtureWorkerDispatchOperationValues,
  parseDomainPlanningRequest,
  parseWorkerRequest,
  providerWorkerProtocolVersion,
  tokenWorkerDispatchOperationValues,
  type DomainPlanningRequest,
  type WorkerChainId
} from "../../src/adapters/provider-worker-contract.js";
import {
  canonicalizePublicJson,
  createProviderSnapshot,
  type DomainProvider,
  type ProviderSnapshotInput,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import {
  planDomainContractOperation,
  type DomainContractOperation
} from "../../provider-worker/providers/domain-contract-planner.js";
import { sanitizeWorkerError, WorkerRpcError } from "../../provider-worker/rpc.js";

const observedAt = "2099-01-01T00:00:00.000Z";
const expiresAt = "2099-01-01T00:05:00.000Z";
const contractSetHash = "c".repeat(64);
const signedInt64Maximum = "9223372036854775807";

const fixtureOperationValues = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE"
] as const;
const newFixtureOperationValues = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE"
] as const;

type FixtureOperation = (typeof fixtureOperationValues)[number];

interface FixturePolicy {
  readonly chainId: WorkerChainId;
  readonly stage: "PREREQUISITE" | "TARGET";
  readonly provider: "tomorrowdao" | "eforest";
  readonly contracts: Readonly<Record<string, string>>;
  readonly payload: PublicJsonObject;
  readonly quote?: PublicJsonObject;
  readonly simulation: PublicJsonObject;
  readonly expected: DomainContractOperation;
}

const daoContractInput: PublicJsonObject = {
  metadata: {
    name: "Nyx Governance Test DAO",
    description: "Disposable governed fixture"
  },
  governanceToken: "NYXGOV",
  governanceMechanism: 0,
  isTreasuryNeeded: false,
  isNetworkDao: false
};
const daoTypedRequestDigest = hashPublic(daoContractInput);
const daoPackedInputDigest = hashText(`packed:${canonicalizePublicJson(daoContractInput)}`);

const nftQuote: PublicJsonObject = {
  assetType: "NFT_COLLECTION",
  providerTokenType: "NFT",
  symbol: "NYXART-0",
  available: true,
  priceSymbol: "ELF",
  priceRaw: "200000000",
  quotedAt: observedAt,
  expiresAt,
  contractSetHash
};

const fixturePolicies: Readonly<Record<FixtureOperation, FixturePolicy>> = {
  DAO_CREATE: {
    chainId: "tDVV",
    stage: "TARGET",
    provider: "tomorrowdao",
    contracts: { dao: "configured-dao-contract" },
    payload: {
      contract: "configured-dao-contract",
      method: "CreateDAO",
      contractInput: daoContractInput,
      typedRequestDigest: daoTypedRequestDigest,
      packedInputDigest: daoPackedInputDigest
    },
    simulation: {
      chainId: "tDVV",
      contractAddress: "configured-dao-contract",
      methodName: "CreateDAO",
      paramsDigest: hashPublic(daoContractInput),
      typedRequestDigest: daoTypedRequestDigest,
      packedInputDigest: daoPackedInputDigest
    },
    expected: {
      contractAddress: "configured-dao-contract",
      methodName: "CreateDAO",
      params: daoContractInput
    }
  },
  NFT_SEED_PAYMENT_APPROVE: {
    chainId: "AELF",
    stage: "PREREQUISITE",
    provider: "eforest",
    contracts: {
      multiToken: "configured-multi-token-contract",
      symbolRegister: "configured-symbol-register-contract"
    },
    payload: {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      contract: "configured-multi-token-contract",
      method: "Approve",
      symbol: "ELF",
      spender: "configured-symbol-register-contract",
      amountRaw: "200000000",
      maxAmountRaw: "200000000",
      contractInput: {
        symbol: "ELF",
        spender: "configured-symbol-register-contract",
        amount: "200000000"
      }
    },
    quote: nftQuote,
    simulation: {
      chainId: "AELF",
      contractAddress: "configured-multi-token-contract",
      methodName: "Approve",
      paramsDigest: hashPublic({
        symbol: "ELF",
        spender: "configured-symbol-register-contract",
        amount: "200000000"
      })
    },
    expected: {
      contractAddress: "configured-multi-token-contract",
      methodName: "Approve",
      params: {
        symbol: "ELF",
        spender: "configured-symbol-register-contract",
        amount: "200000000"
      }
    }
  },
  TOKEN_SEED_PURCHASE: {
    chainId: "AELF",
    stage: "TARGET",
    provider: "eforest",
    contracts: {
      multiToken: "configured-multi-token-contract",
      symbolRegister: "configured-symbol-register-contract"
    },
    payload: {
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      contract: "configured-symbol-register-contract",
      method: "Buy",
      symbol: "NYXART-0",
      issueTo: "seller-aelf-address",
      priceRaw: "200000000",
      maxPriceRaw: "200000000",
      paymentApprovalPrepareId: "prepare-nft-seed-payment",
      contractInput: {
        symbol: "NYXART-0",
        issueTo: "seller-aelf-address"
      }
    },
    quote: nftQuote,
    simulation: {
      chainId: "AELF",
      contractAddress: "configured-symbol-register-contract",
      methodName: "Buy",
      paramsDigest: hashPublic({
        symbol: "NYXART-0",
        issueTo: "seller-aelf-address"
      })
    },
    expected: {
      contractAddress: "configured-symbol-register-contract",
      methodName: "Buy",
      params: {
        symbol: "NYXART-0",
        issueTo: "seller-aelf-address"
      }
    }
  }
};

describe("Mission 18 fixture provider-worker contract", () => {
  it("adds only DAO create and the NFT allowance prerequisite to the worker catalog", () => {
    expect(fixtureWorkerDispatchOperationValues).toEqual(newFixtureOperationValues);
    expect(tokenWorkerDispatchOperationValues).toContain("TOKEN_SEED_PURCHASE");
    expect(allDomainWorkerDispatchOperationValues).toEqual(
      expect.arrayContaining([...newFixtureOperationValues, "TOKEN_SEED_PURCHASE"])
    );

    for (const operation of fixtureOperationValues) {
      const parsed = parseDomainPlanningRequest(workerEnvelope(buildRequest(operation)));
      expect(parsed.payload.operation).toBe(operation);
    }

    const unknown = { ...buildRequest("DAO_CREATE"), operation: "DAO_CREATE_ARBITRARY" };
    expect(() => parseDomainPlanningRequest(workerEnvelope(unknown))).toThrow(/not supported|unknown/iu);
    const parsed = parseWorkerRequest(workerEnvelope(buildRequest("DAO_CREATE")));
    expect((parsed.payload as { operation?: unknown }).operation).toBe("DAO_CREATE");
  });

  it.each(fixtureOperationValues)("plans one exact reviewed %s call without signing or broadcasting", (operation) => {
    const planned = planDomainContractOperation(buildRequest(operation));

    expect(planned).toEqual(fixturePolicies[operation].expected);
    expect(Object.keys(planned).sort()).toEqual(["contractAddress", "methodName", "params"]);
    expect(Object.isFrozen(planned)).toBe(true);
    expect(Object.isFrozen(planned.params)).toBe(true);
    expect(canonicalizePublicJson(planned)).not.toMatch(
      /privateKey|mnemonic|credential|providerPayload|rawProvider|signerInput|signedBytes|signedDigest|rawTransaction|broadcast/iu
    );
  });

  it.each([
    { operation: "DAO_CREATE" as const, chainId: "AELF" as const, stage: "TARGET" as const },
    { operation: "DAO_CREATE" as const, chainId: "tDVV" as const, stage: "PREREQUISITE" as const },
    {
      operation: "NFT_SEED_PAYMENT_APPROVE" as const,
      chainId: "tDVV" as const,
      stage: "PREREQUISITE" as const
    },
    {
      operation: "NFT_SEED_PAYMENT_APPROVE" as const,
      chainId: "AELF" as const,
      stage: "TARGET" as const
    },
    { operation: "TOKEN_SEED_PURCHASE" as const, chainId: "tDVV" as const, stage: "TARGET" as const },
    {
      operation: "TOKEN_SEED_PURCHASE" as const,
      chainId: "AELF" as const,
      stage: "PREREQUISITE" as const
    }
  ])("rejects invalid chain/stage placement for $operation", ({ operation, chainId, stage }) => {
    const request = buildRequest(operation);
    setContext(request, chainId, stage);

    expectIntegrityFailure(request);
  });

  it.each(["NFT_SEED_PAYMENT_APPROVE", "TOKEN_SEED_PURCHASE"] as const)(
    "requires the explicit NFT collection/provider token binding for %s",
    (operation) => {
      for (const [field, invalid] of [
        ["assetType", "FT"],
        ["assetType", "UNKNOWN_ASSET"],
        ["providerTokenType", "FT"],
        ["providerTokenType", "UNKNOWN_TOKEN_TYPE"]
      ] as const) {
        const request = buildRequest(operation);
        domainPayload(request)[field] = invalid;
        rehash(request);

        expectIntegrityFailure(request);
      }
    }
  );

  it("preserves the existing FT TOKEN_SEED_PURCHASE shape", () => {
    expect(planDomainContractOperation(buildLegacyFtPurchaseRequest())).toEqual({
      contractAddress: "configured-symbol-register-contract",
      methodName: "Buy",
      params: { symbol: "AGENT", issueTo: "seller-aelf-address" }
    });
  });

  it("rejects missing or mixed TOKEN_SEED_PURCHASE classification shapes", () => {
    const missingProviderType = buildRequest("TOKEN_SEED_PURCHASE");
    delete domainPayload(missingProviderType).providerTokenType;
    rehash(missingProviderType);
    expectIntegrityFailure(missingProviderType);

    const missingBoth = buildRequest("TOKEN_SEED_PURCHASE");
    delete domainPayload(missingBoth).assetType;
    delete domainPayload(missingBoth).providerTokenType;
    rehash(missingBoth);
    expectIntegrityFailure(missingBoth);

    const mixedLegacy = buildLegacyFtPurchaseRequest();
    domainPayload(mixedLegacy).assetType = "FT";
    domainPayload(mixedLegacy).providerTokenType = "FT";
    rehash(mixedLegacy);
    expectIntegrityFailure(mixedLegacy);
  });

  it.each([
    ["0", "0"],
    ["-1", "-1"],
    ["01", "01"],
    ["9223372036854775808", "9223372036854775808"],
    [200000000, 200000000]
  ] as const)("rejects unsafe NFT approval atomic amount %s", (amountRaw, maxAmountRaw) => {
    const request = buildRequest("NFT_SEED_PAYMENT_APPROVE");
    const payload = domainPayload(request);
    payload.amountRaw = amountRaw;
    payload.maxAmountRaw = maxAmountRaw;
    requireObject(payload.contractInput).amount = amountRaw;
    synchronizeSimulationDigest(request);
    rehash(request);

    expectIntegrityFailure(request);
  });

  it("accepts the signed-int64 boundary and rejects any non-exact NFT payment allowance", () => {
    const boundary = buildRequest("NFT_SEED_PAYMENT_APPROVE");
    const boundaryPayload = domainPayload(boundary);
    boundaryPayload.amountRaw = signedInt64Maximum;
    boundaryPayload.maxAmountRaw = signedInt64Maximum;
    requireObject(boundaryPayload.contractInput).amount = signedInt64Maximum;
    providerQuote(boundary).priceRaw = signedInt64Maximum;
    synchronizeSimulationDigest(boundary);
    rehash(boundary);
    expect(planDomainContractOperation(boundary).params.amount).toBe(signedInt64Maximum);

    for (const [amountRaw, maxAmountRaw] of [
      ["199999999", "200000000"],
      ["200000001", "200000000"]
    ] as const) {
      const request = buildRequest("NFT_SEED_PAYMENT_APPROVE");
      const payload = domainPayload(request);
      payload.amountRaw = amountRaw;
      payload.maxAmountRaw = maxAmountRaw;
      requireObject(payload.contractInput).amount = amountRaw;
      synchronizeSimulationDigest(request);
      rehash(request);

      expectIntegrityFailure(request);
    }
  });

  it.each([
    ["0", "200000000"],
    ["-1", "200000000"],
    ["01", "200000000"],
    ["200000001", "200000000"],
    ["9223372036854775808", "9223372036854775808"],
    [200000000, "200000000"]
  ] as const)("rejects unsafe NFT purchase price/cap %s/%s", (priceRaw, maxPriceRaw) => {
    const request = buildRequest("TOKEN_SEED_PURCHASE");
    const payload = domainPayload(request);
    payload.priceRaw = priceRaw;
    payload.maxPriceRaw = maxPriceRaw;
    rehash(request);

    expectIntegrityFailure(request);
  });

  it.each([
    { operation: "DAO_CREATE" as const, contract: "attacker-contract", method: "CreateDAO" },
    { operation: "DAO_CREATE" as const, contract: "configured-dao-contract", method: "Transfer" },
    {
      operation: "NFT_SEED_PAYMENT_APPROVE" as const,
      contract: "attacker-contract",
      method: "Approve"
    },
    {
      operation: "NFT_SEED_PAYMENT_APPROVE" as const,
      contract: "configured-multi-token-contract",
      method: "Transfer"
    },
    {
      operation: "TOKEN_SEED_PURCHASE" as const,
      contract: "attacker-contract",
      method: "Buy"
    },
    {
      operation: "TOKEN_SEED_PURCHASE" as const,
      contract: "configured-symbol-register-contract",
      method: "Transfer"
    }
  ])("rejects arbitrary contract/method substitution for $operation", ({ operation, contract, method }) => {
    const request = buildRequest(operation);
    const payload = domainPayload(request);
    payload.contract = contract;
    payload.method = method;
    const simulation = providerSimulation(request);
    simulation.contractAddress = contract;
    simulation.methodName = method;
    rebuildProviderSnapshot(request);
    rehash(request);

    expectIntegrityFailure(request);
  });

  it("binds DAO params and trusted digests to the reviewed simulation", () => {
    for (const mutate of [
      (payload: PublicJsonObject) => {
        requireObject(payload.contractInput).governanceToken = "ATTACKER";
      },
      (payload: PublicJsonObject) => {
        payload.typedRequestDigest = "d".repeat(64);
      },
      (payload: PublicJsonObject) => {
        payload.packedInputDigest = "e".repeat(64);
      }
    ]) {
      const request = buildRequest("DAO_CREATE");
      mutate(domainPayload(request));
      rehash(request);

      expectIntegrityFailure(request);
    }
  });

  it("returns one fixed sanitized public error for invalid fixture dispatch data", () => {
    const request = buildRequest("DAO_CREATE");
    const sensitiveField = ["private", "Key"].join("");
    domainPayload(request).method = `Transfer(${sensitiveField}=synthetic)`;
    rehash(request);

    let thrown: unknown;
    try {
      planDomainContractOperation(request);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(WorkerRpcError);
    expect((thrown as WorkerRpcError).code).toBe("DISPATCH_INTEGRITY_ERROR");
    expect(sanitizeWorkerError(thrown)).toEqual({
      code: "DISPATCH_INTEGRITY_ERROR",
      message: "Dispatch integrity validation failed",
      retriable: false
    });
    expect(JSON.stringify(sanitizeWorkerError(thrown))).not.toContain(sensitiveField);
  });

  it.each(["privateKey", "signerInput", "signedBytes", "providerPayload"])(
    "rejects sensitive immutable field %s at the worker request boundary",
    (field) => {
      const request = buildRequest("TOKEN_SEED_PURCHASE");
      const poisoned = {
        ...request,
        immutablePayload: {
          ...request.immutablePayload,
          [field]: "never-cross-worker-boundary"
        }
      };

      expect(() => parseWorkerRequest(workerEnvelope(poisoned))).toThrow(/forbidden|invalid/iu);
    }
  );
});

function buildRequest(operation: FixtureOperation): DomainPlanningRequest {
  const policy = fixturePolicies[operation];
  const snapshot = createProviderSnapshot({
    provider: policy.provider,
    packageVersion: "mission-18-test",
    chainId: policy.chainId,
    contracts: { ...policy.contracts },
    observedAt,
    expiresAt,
    ...(policy.quote === undefined ? {} : { quote: structuredClone(policy.quote) }),
    simulation: structuredClone(policy.simulation)
  });
  const workflowId = `fixture-workflow-${operation.toLowerCase()}`;
  const immutablePayload: PublicJsonObject = {
    domainKind: operation,
    chainId: policy.chainId,
    workflowId,
    workflowStage: policy.stage,
    domainPayload: structuredClone(policy.payload),
    providerSnapshot: toPublicJsonObject(snapshot),
    summary: {
      action: operation,
      assetType: operation === "DAO_CREATE" ? "DAO" : "NFT_COLLECTION"
    }
  };
  const request: DomainPlanningRequest = {
    dispatchRef: `dispatch-${operation.toLowerCase()}`,
    prepareId: `prepare-${operation.toLowerCase()}`,
    payloadHash: hashImmutable(immutablePayload),
    walletType: "EOA",
    walletRef: "fixture-wallet-ref",
    operation,
    chainId: policy.chainId,
    immutablePayload
  };
  return request;
}

function buildLegacyFtPurchaseRequest(): DomainPlanningRequest {
  const quoteId = "d".repeat(64);
  const contracts = {
    multiToken: "configured-multi-token-contract",
    symbolRegister: "configured-symbol-register-contract",
    tokenAdapter: "configured-token-adapter-contract"
  };
  const providerSnapshot = createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts,
    observedAt,
    expiresAt,
    quote: {
      quoteId,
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
  const workflowId = "fixture-workflow-token-seed-purchase-ft";
  const immutablePayload: PublicJsonObject = {
    domainKind: "TOKEN_SEED_PURCHASE",
    chainId: "AELF",
    workflowId,
    workflowStage: "TARGET",
    domainPayload: {
      contract: contracts.symbolRegister,
      method: "Buy",
      contractInput: { symbol: "AGENT", issueTo: "seller-aelf-address" },
      symbol: "AGENT",
      priceSymbol: "ELF",
      paymentAmount: "2",
      paymentDecimals: 8,
      maxPayment: "2",
      issueTo: "seller-aelf-address",
      quoteId,
      quotedAt: observedAt,
      quoteExpiresAt: expiresAt,
      contractSetHash,
      paymentApprovalPrepareId: "prepare-ft-seed-payment"
    },
    providerSnapshot: toPublicJsonObject(providerSnapshot),
    summary: { action: "TOKEN_SEED_PURCHASE", workflowId }
  };
  return {
    dispatchRef: "dispatch-token-seed-purchase-ft",
    prepareId: "prepare-token-seed-purchase-ft",
    payloadHash: hashImmutable(immutablePayload),
    walletType: "EOA",
    walletRef: "fixture-wallet-ref",
    operation: "TOKEN_SEED_PURCHASE",
    chainId: "AELF",
    immutablePayload
  };
}

function workerEnvelope(request: unknown): Record<string, unknown> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: "fixture-worker-request",
    traceId: "fixture-worker-trace",
    method: "prepareDispatch",
    payload: request
  };
}

function setContext(
  request: DomainPlanningRequest,
  chainId: WorkerChainId,
  stage: "PREREQUISITE" | "TARGET"
): void {
  request.chainId = chainId;
  const immutable = requireObject(request.immutablePayload);
  immutable.chainId = chainId;
  immutable.workflowStage = stage;
  requireObject(immutable.providerSnapshot).chainId = chainId;
  const simulation = providerSimulation(request);
  simulation.chainId = chainId;
  rebuildProviderSnapshot(request);
  rehash(request);
}

function synchronizeSimulationDigest(request: DomainPlanningRequest): void {
  const payload = domainPayload(request);
  providerSimulation(request).paramsDigest = hashPublic(
    requireObject(payload.contractInput)
  );
  rebuildProviderSnapshot(request);
}

function rebuildProviderSnapshot(request: DomainPlanningRequest): void {
  const immutable = requireObject(request.immutablePayload);
  const previous = requireObject(immutable.providerSnapshot);
  const input: ProviderSnapshotInput = {
    provider: requireDomainProvider(previous.provider),
    packageVersion: requireText(previous.packageVersion),
    chainId: requireWorkerChainId(previous.chainId),
    contracts: requireStringMap(previous.contracts),
    observedAt: requireText(previous.observedAt),
    expiresAt: requireText(previous.expiresAt),
    ...(previous.quote === undefined ? {} : { quote: requireObject(previous.quote) }),
    ...(previous.simulation === undefined
      ? {}
      : { simulation: requireObject(previous.simulation) })
  };
  immutable.providerSnapshot = toPublicJsonObject(createProviderSnapshot(input));
}

function rehash(request: DomainPlanningRequest): void {
  request.payloadHash = hashImmutable(requireObject(request.immutablePayload));
}

function hashImmutable(immutable: PublicJsonObject): string {
  return hashPublic({
    kind: immutable.domainKind,
    chainId: immutable.chainId,
    workflowId: immutable.workflowId,
    workflowStage: immutable.workflowStage,
    payload: immutable.domainPayload,
    summary: immutable.summary,
    providerSnapshot: immutable.providerSnapshot
  });
}

function domainPayload(request: DomainPlanningRequest): PublicJsonObject {
  return requireObject(requireObject(request.immutablePayload).domainPayload);
}

function providerSimulation(request: DomainPlanningRequest): PublicJsonObject {
  const immutable = requireObject(request.immutablePayload);
  return requireObject(requireObject(immutable.providerSnapshot).simulation);
}

function providerQuote(request: DomainPlanningRequest): PublicJsonObject {
  const immutable = requireObject(request.immutablePayload);
  return requireObject(requireObject(immutable.providerSnapshot).quote);
}

function expectIntegrityFailure(request: DomainPlanningRequest): void {
  expect(() => planDomainContractOperation(request)).toThrow(/integrity|invalid|mismatch|unsupported/iu);
}

function requireObject(value: unknown): PublicJsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Fixture value must be an object");
  }
  return value as PublicJsonObject;
}

function toPublicJsonObject(value: unknown): PublicJsonObject {
  const parsed: unknown = JSON.parse(canonicalizePublicJson(value));
  return requireObject(parsed);
}

function requireText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Fixture value must be non-empty text");
  }
  return value;
}

function requireDomainProvider(value: unknown): DomainProvider {
  if (value !== "awaken" && value !== "tomorrowdao" && value !== "eforest") {
    throw new Error("Fixture provider is unsupported");
  }
  return value;
}

function requireWorkerChainId(value: unknown): WorkerChainId {
  if (value !== "AELF" && value !== "tDVV") {
    throw new Error("Fixture chain is unsupported");
  }
  return value;
}

function requireStringMap(value: unknown): Record<string, string> {
  const record = requireObject(value);
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    result[key] = requireText(entry);
  }
  return result;
}

function hashPublic(value: PublicJsonObject): string {
  return hashText(canonicalizePublicJson(value));
}

function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
