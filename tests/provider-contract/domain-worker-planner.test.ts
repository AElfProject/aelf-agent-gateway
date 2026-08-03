import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { PrepareDispatchRequest, WorkerChainId } from "../../src/adapters/provider-worker-contract.js";
import {
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type BuildDomainIntentMetadataInput,
  type DomainIntentKind,
  type DomainWorkflowStage,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import {
  planDomainContractOperation,
  type DomainContractOperation
} from "../../provider-worker/providers/domain-contract-planner.js";

const observedAt = "2029-12-31T23:00:00.000Z";
const expiresAt = "2030-01-01T00:00:00.000Z";
const digest = "a".repeat(64);

interface PlannerFixture {
  kind: DomainIntentKind;
  chainId: WorkerChainId;
  workflowStage: DomainWorkflowStage;
  payload: PublicJsonObject;
  contracts: Record<string, string>;
  summary?: PublicJsonObject;
  quote?: PublicJsonObject;
  simulation?: PublicJsonObject;
  expected: DomainContractOperation;
  tamperContract(payload: PublicJsonObject): void;
  tamperMethod(payload: PublicJsonObject): void;
  tamperParams(payload: PublicJsonObject): void;
}

interface PlannerProtobufType {
  encode(message: unknown): { finish(): Uint8Array };
  decode(bytes: Uint8Array): unknown;
}

interface PlannerDaoProtobufTypes {
  updateMetadataInput: PlannerProtobufType;
  createProposalInput: PlannerProtobufType;
}

const daoProtobuf = createPlannerDaoProtobufTypes();

const nftContracts = {
  collection: "collection-contract",
  multiToken: "multi-token-contract",
  market: "market-contract"
};

const proposalBasicInfo = {
  daoId: digest,
  proposalTitle: "Transfer treasury token",
  proposalDescription: "Curated transfer proposal",
  schemeAddress: "scheme-address",
  voteSchemeId: digest,
  activeTimePeriod: "3600",
  activeStartTime: "0",
  activeEndTime: "0"
};
const proposalTitleDigest = createHash("sha256")
  .update(proposalBasicInfo.proposalTitle, "utf8")
  .digest("hex");
const proposalDescriptionDigest = createHash("sha256")
  .update(proposalBasicInfo.proposalDescription, "utf8")
  .digest("hex");

const collectionCreateInput = {
  symbol: "ART-0",
  tokenName: "Art Collection",
  seedSymbol: "SEED-1",
  totalSupply: "1",
  decimals: 0,
  issuer: "owner-address",
  isBurnable: true,
  issueChainId: 9_992_731,
  owner: "owner-address",
  externalInfo: { value: { __ft_image_uri: "https://example.test/collection.png" } }
};

const itemCreateInput = {
  symbol: "ART-1",
  tokenName: "Art Item",
  totalSupply: "1",
  decimals: 0,
  issuer: "owner-address",
  isBurnable: true,
  issueChainId: 1_866_392,
  owner: "owner-address",
  externalInfo: { value: { image: "https://example.test/item.png" } }
};

const proposalParams = {
  proposalBasicInfo,
  symbol: "ELF",
  amount: "100000000",
  recipient: "recipient-address",
  memo: "proposal"
};

const transferParamsWithExplicitWindow = {
  proposalBasicInfo: {
    ...proposalBasicInfo,
    forumUrl: "https://forum.example/proposals/transfer",
    activeTimePeriod: "0",
    activeStartTime: "1893452400",
    activeEndTime: "1893456000"
  },
  symbol: "ELF",
  amount: "100000000",
  recipient: "recipient-address"
};

const updateMetadataTypedParams = {
  daoId: digest,
  metadata: {
    name: "",
    logoUrl: "https://assets.example/dao.png",
    description: "A governed DAO",
    socialMedia: { Discord: "https://discord.gg/example" }
  }
};
const updateMetadataBytes = daoProtobuf.updateMetadataInput.encode({
  daoId: hashMessage(digest),
  metadata: updateMetadataTypedParams.metadata
}).finish();

const createProposalParams = {
  proposalBasicInfo,
  proposalType: 1,
  transaction: {
    toAddress: "metadata-contract",
    contractMethodName: "UpdateMetadata",
    paramsBase64: Buffer.from(updateMetadataBytes).toString("base64")
  },
  token: "d".repeat(64)
};

const createVetoProposalParams = {
  proposalBasicInfo,
  vetoProposalId: "e".repeat(64)
};

const voteParams = {
  votingItemId: "e".repeat(64),
  voteOption: 0,
  voteAmount: "1",
  memo: "vote"
};

const fixtures: PlannerFixture[] = [
  {
    kind: "AWAKEN_SWAP_APPROVE",
    chainId: "tDVV",
    workflowStage: "PREREQUISITE",
    contracts: { token: "token-contract", swapHook: "swap-contract" },
    payload: {
      symbol: "ELF",
      amount: "1",
      inputDecimals: 8,
      rawAmount: "100000000",
      spender: "swap-contract",
      tokenContract: "token-contract",
      contractMethod: "Approve",
      contractInput: { symbol: "ELF", spender: "swap-contract", amount: "100000000" }
    },
    expected: {
      contractAddress: "token-contract",
      methodName: "Approve",
      params: { symbol: "ELF", spender: "swap-contract", amount: "100000000" }
    },
    tamperContract: (payload) => { payload.tokenContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.contractMethod = "Transfer"; },
    tamperParams: (payload) => { requireObject(payload.contractInput).amount = "1"; }
  },
  {
    kind: "AWAKEN_SWAP",
    chainId: "tDVV",
    workflowStage: "TARGET",
    contracts: { token: "token-contract", swapHook: "swap-contract", pair0: "pair-contract" },
    payload: {
      symbolIn: "ELF",
      symbolOut: "USDT",
      amountIn: "1",
      rawAmountIn: "100000000",
      inputDecimals: 8,
      outputDecimals: 6,
      quotedAmountOut: "2",
      rawQuotedAmountOut: "2000000",
      slippageBps: 100,
      minAmountOut: "1.98",
      rawMinAmountOut: "1980000",
      deadline: expiresAt,
      recipient: "owner-address",
      route: [{ pairAddress: "pair-contract", symbolIn: "ELF", symbolOut: "USDT", feeRateBps: 30 }],
      tokenContract: "token-contract",
      swapContract: "swap-contract",
      contractMethod: "SwapExactTokensForTokens",
      contractInput: {
        swapTokens: [{
          amountIn: "100000000",
          amountOutMin: "1980000",
          path: ["ELF", "USDT"],
          to: "owner-address",
          deadline: { seconds: 1_893_456_000, nanos: 0 },
          channel: "",
          feeRates: [30]
        }],
        labsFeeRate: 15
      }
    },
    expected: {
      contractAddress: "swap-contract",
      methodName: "SwapExactTokensForTokens",
      params: {
        swapTokens: [{
          amountIn: "100000000",
          amountOutMin: "1980000",
          path: ["ELF", "USDT"],
          to: "owner-address",
          deadline: { seconds: 1_893_456_000, nanos: 0 },
          channel: "",
          feeRates: [30]
        }],
        labsFeeRate: 15
      }
    },
    tamperContract: (payload) => { payload.swapContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.contractMethod = "Transfer"; },
    tamperParams: (payload) => {
      const swapTokens = requireArray(requireObject(payload.contractInput).swapTokens);
      requireObject(swapTokens[0]).amountOutMin = "1";
    }
  },
  {
    kind: "DAO_PROPOSAL_CREATE",
    chainId: "tDVV",
    workflowStage: "TARGET",
    contracts: {
      dao: "dao-contract",
      proposal: "proposal-contract",
      target: "metadata-contract",
      vote: "vote-contract"
    },
    payload: {
      daoId: digest,
      proposalType: "CreateProposal",
      targetContract: "metadata-contract",
      methodName: "UpdateMetadata",
      params: createProposalParams,
      titleDigest: proposalTitleDigest,
      descriptionDigest: proposalDescriptionDigest,
      proposalContract: "proposal-contract",
      expiry: expiresAt
    },
    simulation: {
      chainId: "tDVV",
      proposalContract: "proposal-contract",
      entrypoint: "CreateProposal",
      methodName: "CreateProposal",
      contractInputDigest: hashPublic(createProposalParams),
      executionTarget: "metadata-contract",
      executionMethod: "UpdateMetadata",
      ...createProposalTrustedEvidenceForTest(createProposalParams, expiresAt)
    },
    expected: {
      contractAddress: "proposal-contract",
      methodName: "CreateProposal",
      params: createProposalParams
    },
    tamperContract: (payload) => { payload.proposalContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.proposalType = "Transfer"; },
    tamperParams: (payload) => { payload.params = { arbitrary: "attacker-controlled" }; }
  },
  {
    kind: "DAO_VOTE",
    chainId: "tDVV",
    workflowStage: "TARGET",
    contracts: {
      dao: "dao-contract",
      proposal: "proposal-contract",
      vote: "vote-contract",
      token: "token-contract"
    },
    payload: {
      daoId: digest,
      proposalId: "e".repeat(64),
      votingItemId: "e".repeat(64),
      option: "APPROVE",
      voteAmount: "1",
      voteContract: "vote-contract",
      votingToken: "ELF",
      expiry: expiresAt,
      memo: "vote"
    },
    simulation: {
      chainId: "tDVV",
      contractAddress: "vote-contract",
      methodName: "Vote",
      paramsDigest: hashPublic(voteParams)
    },
    expected: {
      contractAddress: "vote-contract",
      methodName: "Vote",
      params: voteParams
    },
    tamperContract: (payload) => { payload.voteContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.method = "Transfer"; },
    tamperParams: (payload) => { payload.voteAmount = "0"; }
  },
  {
    kind: "NFT_COLLECTION_CREATE_APPROVE",
    chainId: "AELF",
    workflowStage: "PREREQUISITE",
    contracts: nftContracts,
    payload: {
      symbol: "SEED-1",
      spender: "collection-contract",
      amount: "1",
      tokenContract: "multi-token-contract",
      issueChainId: "tDVV"
    },
    simulation: {
      method: "Approve",
      tokenContract: "multi-token-contract",
      spender: "collection-contract",
      seedSymbol: "SEED-1",
      requiredAllowance: "1",
      executionChainId: "AELF",
      issueChainId: "tDVV"
    },
    expected: {
      contractAddress: "multi-token-contract",
      methodName: "Approve",
      params: { symbol: "SEED-1", spender: "collection-contract", amount: "1" }
    },
    tamperContract: (payload) => { payload.tokenContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.method = "Transfer"; },
    tamperParams: (payload) => { payload.amount = "2"; }
  },
  {
    kind: "NFT_COLLECTION_CREATE",
    chainId: "AELF",
    workflowStage: "TARGET",
    contracts: nftContracts,
    payload: {
      symbol: "ART-0",
      name: "Art Collection",
      owner: "owner-address",
      issuer: "owner-address",
      issueChainId: "AELF",
      totalSupply: "1",
      burnable: true,
      tokenAdapterContract: "collection-contract",
      metadata: {
        metadataDigest: digest,
        workflowPayload: {
          symbol: "ART-0",
          name: "Art Collection",
          seedSymbol: "SEED-1",
          owner: "owner-address",
          issuer: "owner-address",
          issueChainId: "AELF",
          totalSupply: "1",
          burnable: true,
          metadata: { image: "https://example.test/collection.png" }
        },
        executionPolicy: { fee: { symbol: "ELF", maxAmount: "1" }, deadline: expiresAt },
        createInput: collectionCreateInput
      }
    },
    simulation: {
      method: "CreateToken",
      contract: "collection-contract",
      executionChainId: "AELF",
      createInput: collectionCreateInput
    },
    expected: {
      contractAddress: "collection-contract",
      methodName: "CreateToken",
      params: collectionCreateInput
    },
    tamperContract: (payload) => { payload.tokenAdapterContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.method = "Transfer"; },
    tamperParams: (payload) => {
      requireObject(requireObject(payload.metadata).createInput).arbitrary = "attacker-controlled";
    }
  },
  {
    kind: "NFT_ITEM_CREATE",
    chainId: "tDVV",
    workflowStage: "TARGET",
    contracts: nftContracts,
    payload: {
      symbol: "ART-1",
      name: "Art Item",
      owner: "owner-address",
      issuer: "owner-address",
      issueChainId: "tDVV",
      totalSupply: "1",
      burnable: true,
      parentSymbol: "ART-0",
      nftContract: "multi-token-contract",
      metadata: {
        metadataDigest: digest,
        workflowPayload: {
          symbol: "ART-1",
          name: "Art Item",
          parentSymbol: "ART-0",
          owner: "owner-address",
          issuer: "owner-address",
          issueChainId: "tDVV",
          totalSupply: "1",
          burnable: true,
          metadata: { image: "https://example.test/item.png" }
        },
        executionPolicy: { fee: { symbol: "ELF", maxAmount: "1" }, deadline: expiresAt },
        createInput: itemCreateInput
      }
    },
    simulation: {
      method: "Create",
      contract: "multi-token-contract",
      createInput: itemCreateInput
    },
    expected: { contractAddress: "multi-token-contract", methodName: "Create", params: itemCreateInput },
    tamperContract: (payload) => { payload.nftContract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.method = "Transfer"; },
    tamperParams: (payload) => {
      requireObject(requireObject(payload.metadata).createInput).arbitrary = "attacker-controlled";
    }
  },
  nftCallFixture("NFT_LIST_APPROVE", "multi-token-contract", "Approve", {
    symbol: "ART-1", spender: "market-contract", amount: "1"
  }),
  nftCallFixture("NFT_LIST", "market-contract", "ListWithFixedPrice", {
    symbol: "ART-1",
    price: { symbol: "ELF", amount: "100000000" },
    quantity: "1",
    duration: {
      startTime: { seconds: "1893452400", nanos: 0 },
      publicTime: { seconds: "1893452400", nanos: 0 },
      durationMinutes: 60
    },
    whitelists: { whitelists: [] },
    isWhitelistAvailable: false
  }),
  nftCallFixture("NFT_BUY_APPROVE", "multi-token-contract", "Approve", {
    symbol: "ELF", spender: "market-contract", amount: "100000000"
  }),
  nftCallFixture("NFT_BUY", "market-contract", "BatchBuyNow", {
    symbol: "ART-1",
    fixPriceList: [{
      offerTo: "seller-address",
      quantity: "1",
      price: { symbol: "ELF", amount: "100000000" },
      startTime: { seconds: "1893452400", nanos: 0 }
    }]
  }),
  nftCallFixture("NFT_TRANSFER", "multi-token-contract", "Transfer", {
    to: "recipient-address", symbol: "ART-1", amount: "1", memo: ""
  })
];

describe("domain worker contract planner", () => {
  it.each(fixtures)("maps $kind to one exact allowed contract call", (fixture) => {
    const request = buildRequest(fixture);
    const planned = planDomainContractOperation(request);

    expect(planned).toEqual(fixture.expected);
    expect(Object.isFrozen(planned)).toBe(true);
    expect(Object.isFrozen(planned.params)).toBe(true);
  });

  for (const tamperKind of ["contract", "method", "params", "snapshot"] as const) {
    it.each(fixtures)(`rejects ${tamperKind}-tampered $kind`, (fixture) => {
      const request = structuredClone(buildRequest(fixture));
      const immutable = request.immutablePayload as Record<string, unknown>;
      const payload = requireObject(immutable.domainPayload);
      if (tamperKind === "contract") {
        fixture.tamperContract(payload);
      } else if (tamperKind === "method") {
        fixture.tamperMethod(payload);
      } else if (tamperKind === "params") {
        fixture.tamperParams(payload);
      } else {
        const snapshot = requireObject(immutable.providerSnapshot);
        const contracts = requireObject(snapshot.contracts);
        const contractKeys = Object.keys(contracts);
        if (contractKeys.length === 0) {
          throw new Error("fixture requires a provider contract");
        }
        for (const key of contractKeys) {
          contracts[key] = "tampered-snapshot-contract";
        }
      }

      synchronizeMutatedEvidence(request);
      rebuildRequestIntegrity(request);
      expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
    });
  }

  it.each([
    {
      entrypoint: "CreateTransferProposal" as const,
      targetContract: "treasury-contract",
      executionMethod: "Transfer",
      params: proposalParams
    },
    {
      entrypoint: "CreateProposal" as const,
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: createProposalParams
    },
    {
      entrypoint: "CreateProposal" as const,
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: { ...createProposalParams, proposalType: 2 }
    },
    {
      entrypoint: "CreateTransferProposal" as const,
      targetContract: "treasury-contract",
      executionMethod: "Transfer",
      params: transferParamsWithExplicitWindow
    },
    {
      entrypoint: "CreateVetoProposal" as const,
      targetContract: "proposal-contract",
      executionMethod: "VetoProposal",
      params: createVetoProposalParams
    }
  ])("maps the canonical $entrypoint outer ABI input", (proposal) => {
    const request = buildDaoProposalRequest(proposal);

    expect(planDomainContractOperation(request)).toEqual({
      contractAddress: "proposal-contract",
      methodName: proposal.entrypoint,
      params: proposal.params
    });
  });

  it("rejects attacker-controlled self-consistent CreateProposal params", () => {
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: { arbitrary: "attacker-controlled" }
    });

    expect(() => planDomainContractOperation(request)).toThrow(/integrity|invalid|mismatch|unexpected/iu);
  });

  it.each([
    "innerParamsDigest",
    "decodedTypedParamsDigest",
    "packedInputDigest",
    "typedRequestDigest"
  ] as const)("rejects mismatched trusted CreateProposal evidence: %s", (field) => {
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: createProposalParams
    });
    const simulation = requestSimulation(request);
    simulation[field] = "f".repeat(64);
    rebuildRequestIntegrity(request);

    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it("rejects attacker-controlled UpdateMetadata bytes with stale trusted digests", () => {
    const attackerBytes = daoProtobuf.updateMetadataInput.encode({
      daoId: hashMessage("f".repeat(64)),
      metadata: {
        ...updateMetadataTypedParams.metadata,
        description: "attacker-controlled"
      }
    }).finish();
    const attackerParams = {
      ...createProposalParams,
      transaction: {
        ...createProposalParams.transaction,
        paramsBase64: Buffer.from(attackerBytes).toString("base64")
      }
    };
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: attackerParams
    });
    Object.assign(
      requestSimulation(request),
      createProposalTrustedEvidenceForTest(createProposalParams, expiresAt),
      { contractInputDigest: hashPublic(attackerParams) }
    );
    rebuildRequestIntegrity(request);

    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it("rejects an UpdateMetadata DAO mismatch with self-consistent trusted digests", () => {
    const mismatchedDaoBytes = daoProtobuf.updateMetadataInput.encode({
      daoId: hashMessage("f".repeat(64)),
      metadata: updateMetadataTypedParams.metadata
    }).finish();
    const mismatchedDaoParams = {
      ...createProposalParams,
      transaction: {
        ...createProposalParams.transaction,
        paramsBase64: Buffer.from(mismatchedDaoBytes).toString("base64")
      }
    };
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: mismatchedDaoParams
    });
    Object.assign(
      requestSimulation(request),
      createProposalTrustedEvidenceForTest(mismatchedDaoParams, expiresAt)
    );
    rebuildRequestIntegrity(request);

    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it("rejects invalid UpdateMetadata typed fields with self-consistent trusted digests", () => {
    const invalidTypedBytes = daoProtobuf.updateMetadataInput.encode({
      daoId: hashMessage(digest),
      metadata: { ...updateMetadataTypedParams.metadata, name: "attacker-controlled" }
    }).finish();
    const invalidTypedParams = {
      ...createProposalParams,
      transaction: {
        ...createProposalParams.transaction,
        paramsBase64: Buffer.from(invalidTypedBytes).toString("base64")
      }
    };
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: invalidTypedParams
    });
    Object.assign(
      requestSimulation(request),
      createProposalTrustedEvidenceForTest(invalidTypedParams, expiresAt)
    );
    rebuildRequestIntegrity(request);

    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it("rejects opaque canonical base64 instead of treating it as UpdateMetadataInput", () => {
    const attackerParams = {
      ...createProposalParams,
      transaction: {
        ...createProposalParams.transaction,
        paramsBase64: Buffer.from("attacker-controlled", "utf8").toString("base64")
      }
    };
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: attackerParams
    });
    Object.assign(
      requestSimulation(request),
      createProposalTrustedEvidenceForTest(createProposalParams, expiresAt),
      { contractInputDigest: hashPublic(attackerParams) }
    );
    rebuildRequestIntegrity(request);

    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it("rejects an explicit DAO active window that starts before provider observation", () => {
    const pastWindowParams = {
      ...createProposalParams,
      proposalBasicInfo: {
        ...proposalBasicInfo,
        activeTimePeriod: "0",
        activeStartTime: "1",
        activeEndTime: "3601"
      }
    };
    const request = buildDaoProposalRequest({
      entrypoint: "CreateProposal",
      targetContract: "metadata-contract",
      executionMethod: "UpdateMetadata",
      params: pastWindowParams
    });

    expect(() => planDomainContractOperation(request)).toThrow(/dispatch integrity validation failed/iu);
  });

  it.each([
    {
      name: "transfer extra field",
      proposal: {
        entrypoint: "CreateTransferProposal" as const,
        targetContract: "treasury-contract",
        executionMethod: "Transfer",
        params: { ...proposalParams, arbitrary: "attacker-controlled" }
      }
    },
    {
      name: "transfer missing amount",
      proposal: {
        entrypoint: "CreateTransferProposal" as const,
        targetContract: "treasury-contract",
        executionMethod: "Transfer",
        params: withoutKey(proposalParams, "amount")
      }
    },
    {
      name: "transfer wrong amount type",
      proposal: {
        entrypoint: "CreateTransferProposal" as const,
        targetContract: "treasury-contract",
        executionMethod: "Transfer",
        params: { ...proposalParams, amount: 100_000_000 }
      }
    },
    {
      name: "transfer wrong inner method",
      proposal: {
        entrypoint: "CreateTransferProposal" as const,
        targetContract: "treasury-contract",
        executionMethod: "UpdateMetadata",
        params: proposalParams
      }
    },
    {
      name: "general missing transaction",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "metadata-contract",
        executionMethod: "UpdateMetadata",
        params: withoutKey(createProposalParams, "transaction")
      }
    },
    {
      name: "general arbitrary outer params",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "metadata-contract",
        executionMethod: "UpdateMetadata",
        params: { arbitrary: "attacker-controlled" }
      }
    },
    {
      name: "general wrong proposal type",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "metadata-contract",
        executionMethod: "UpdateMetadata",
        params: { ...createProposalParams, proposalType: 3 }
      }
    },
    {
      name: "general transaction extra field",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "metadata-contract",
        executionMethod: "UpdateMetadata",
        params: {
          ...createProposalParams,
          transaction: { ...createProposalParams.transaction, arbitrary: "attacker-controlled" }
        }
      }
    },
    {
      name: "general wrong transaction method",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "metadata-contract",
        executionMethod: "UpdateMetadata",
        params: {
          ...createProposalParams,
          transaction: { ...createProposalParams.transaction, contractMethodName: "Transfer" }
        }
      }
    },
    {
      name: "general target not bound to transaction",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "attacker-contract",
        executionMethod: "UpdateMetadata",
        params: createProposalParams
      }
    },
    {
      name: "general malformed inner params bytes",
      proposal: {
        entrypoint: "CreateProposal" as const,
        targetContract: "metadata-contract",
        executionMethod: "UpdateMetadata",
        params: {
          ...createProposalParams,
          transaction: { ...createProposalParams.transaction, paramsBase64: "not-base64" }
        }
      }
    },
    {
      name: "veto extra field",
      proposal: {
        entrypoint: "CreateVetoProposal" as const,
        targetContract: "proposal-contract",
        executionMethod: "VetoProposal",
        params: { ...createVetoProposalParams, arbitrary: "attacker-controlled" }
      }
    },
    {
      name: "veto missing proposal id",
      proposal: {
        entrypoint: "CreateVetoProposal" as const,
        targetContract: "proposal-contract",
        executionMethod: "VetoProposal",
        params: withoutKey(createVetoProposalParams, "vetoProposalId")
      }
    },
    {
      name: "veto wrong proposal id type",
      proposal: {
        entrypoint: "CreateVetoProposal" as const,
        targetContract: "proposal-contract",
        executionMethod: "VetoProposal",
        params: { ...createVetoProposalParams, vetoProposalId: 1 }
      }
    },
    {
      name: "nested proposal basic info extra field",
      proposal: {
        entrypoint: "CreateVetoProposal" as const,
        targetContract: "proposal-contract",
        executionMethod: "VetoProposal",
        params: {
          ...createVetoProposalParams,
          proposalBasicInfo: { ...proposalBasicInfo, arbitrary: "attacker-controlled" }
        }
      }
    },
    {
      name: "veto target not bound to proposal contract",
      proposal: {
        entrypoint: "CreateVetoProposal" as const,
        targetContract: "attacker-contract",
        executionMethod: "VetoProposal",
        params: createVetoProposalParams
      }
    }
  ])("rejects canonical DAO ABI mutation: $name", ({ proposal }) => {
    const request = buildDaoProposalRequest(proposal);

    expect(() => planDomainContractOperation(request)).toThrow(
      /integrity|invalid|mismatch|unexpected|required|unsupported/iu
    );
  });
});

function buildDaoProposalRequest(input: {
  entrypoint: "CreateTransferProposal" | "CreateProposal" | "CreateVetoProposal";
  targetContract: string;
  executionMethod: string;
  params: PublicJsonObject;
}): PrepareDispatchRequest {
  return buildRequest({
    kind: "DAO_PROPOSAL_CREATE",
    chainId: "tDVV",
    workflowStage: "TARGET",
    contracts: {
      dao: "dao-contract",
      proposal: "proposal-contract",
      target: input.targetContract,
      vote: "vote-contract"
    },
    payload: {
      daoId: digest,
      proposalType: input.entrypoint,
      targetContract: input.targetContract,
      methodName: input.executionMethod,
      params: input.params,
      titleDigest: proposalTitleDigest,
      descriptionDigest: proposalDescriptionDigest,
      proposalContract: "proposal-contract",
      expiry: expiresAt
    },
    simulation: {
      chainId: "tDVV",
      proposalContract: "proposal-contract",
      entrypoint: input.entrypoint,
      methodName: input.entrypoint,
      contractInputDigest: hashPublic(input.params),
      executionTarget: input.targetContract,
      executionMethod: input.executionMethod,
      ...(input.entrypoint === "CreateProposal"
        ? createProposalTrustedEvidenceOrStaleForTest(input.params, expiresAt)
        : {})
    },
    expected: {
      contractAddress: "proposal-contract",
      methodName: input.entrypoint,
      params: input.params
    },
    tamperContract: () => undefined,
    tamperMethod: () => undefined,
    tamperParams: () => undefined
  });
}

function createProposalTrustedEvidenceOrStaleForTest(
  params: PublicJsonObject,
  expiry: string
): PublicJsonObject {
  try {
    return createProposalTrustedEvidenceForTest(params, expiry);
  } catch {
    const stale = "f".repeat(64);
    return {
      innerParamsDigest: stale,
      decodedTypedParamsDigest: stale,
      packedInputDigest: stale,
      typedRequestDigest: stale
    };
  }
}

function createProposalTrustedEvidenceForTest(
  params: PublicJsonObject,
  expiry: string
): PublicJsonObject {
  const proposalInfo = requireObject(params.proposalBasicInfo);
  const transaction = requireObject(params.transaction);
  const paramsBase64 = requireText(transaction.paramsBase64);
  const innerBytes = Buffer.from(paramsBase64, "base64");
  const typedParams = decodeUpdateMetadataForTest(innerBytes);
  const proposalType = params.proposalType;
  if (proposalType !== 1 && proposalType !== 2) {
    throw new Error("fixture proposalType is invalid");
  }
  const target = requireText(transaction.toAddress);
  const token = requireText(params.token);
  const packedBytes = daoProtobuf.createProposalInput.encode({
    proposalBasicInfo: proposalBasicInfoMessageForTest(proposalInfo),
    proposalType,
    transaction: {
      toAddress: addressMessage(target),
      contractMethodName: requireText(transaction.contractMethodName),
      params: innerBytes
    },
    token: hashMessage(token)
  }).finish();
  const typedRequest: PublicJsonObject = {
    entrypoint: "CreateProposal",
    proposalBasicInfo: proposalInfo,
    onChainProposalType: proposalType === 1 ? "GOVERNANCE" : "ADVISORY",
    proposalTypeValue: proposalType,
    transaction: {
      toAddress: target,
      contractMethodName: "UpdateMetadata",
      params: typedParams
    },
    token,
    expiry
  };
  return {
    innerParamsDigest: hashBytesForTest(innerBytes),
    decodedTypedParamsDigest: hashPublic(typedParams),
    packedInputDigest: hashBytesForTest(packedBytes),
    typedRequestDigest: hashPublic(typedRequest)
  };
}

function decodeUpdateMetadataForTest(bytes: Uint8Array): PublicJsonObject {
  const decoded = requireObject(daoProtobuf.updateMetadataInput.decode(bytes));
  const decodedDaoId = requireObject(decoded.daoId);
  const metadata = requireObject(decoded.metadata);
  const socialMedia = requireObject(metadata.socialMedia);
  return {
    daoId: Buffer.from(requireBytesForTest(decodedDaoId.value)).toString("hex"),
    metadata: {
      name: typeof metadata.name === "string" ? metadata.name : "",
      logoUrl: requireText(metadata.logoUrl),
      description: requireText(metadata.description),
      socialMedia: { ...socialMedia }
    }
  };
}

function proposalBasicInfoMessageForTest(info: PublicJsonObject): Record<string, unknown> {
  return {
    daoId: hashMessage(requireText(info.daoId)),
    proposalTitle: requireText(info.proposalTitle),
    proposalDescription: requireText(info.proposalDescription),
    forumUrl: typeof info.forumUrl === "string" ? info.forumUrl : "",
    schemeAddress: addressMessage(requireText(info.schemeAddress)),
    voteSchemeId: hashMessage(requireText(info.voteSchemeId)),
    activeTimePeriod: requireText(info.activeTimePeriod),
    activeStartTime: requireText(info.activeStartTime),
    activeEndTime: requireText(info.activeEndTime)
  };
}

function requestSimulation(request: PrepareDispatchRequest): PublicJsonObject {
  const immutable = requireObject(request.immutablePayload);
  return requireObject(requireObject(immutable.providerSnapshot).simulation);
}

function synchronizeMutatedEvidence(request: PrepareDispatchRequest): void {
  const immutable = requireObject(request.immutablePayload);
  const payload = requireObject(immutable.domainPayload);
  const snapshot = requireObject(immutable.providerSnapshot);
  if (snapshot.simulation === undefined) {
    return;
  }
  const simulation = requireObject(snapshot.simulation);
  if (request.operation === "DAO_PROPOSAL_CREATE") {
    simulation.proposalContract = payload.proposalContract;
    simulation.entrypoint = payload.proposalType;
    simulation.methodName = payload.proposalType;
    simulation.executionTarget = payload.targetContract;
    simulation.executionMethod = payload.methodName;
    if (payload.params !== undefined) {
      const params = requireObject(payload.params);
      simulation.contractInputDigest = hashPublic(params);
      if (payload.proposalType === "CreateProposal") {
        Object.assign(
          simulation,
          createProposalTrustedEvidenceOrStaleForTest(params, requireText(payload.expiry))
        );
      }
    }
    return;
  }
  if (request.operation === "DAO_VOTE") {
    simulation.contractAddress = payload.voteContract;
    simulation.methodName = payload.method ?? "Vote";
    const voteOption = payload.option === "APPROVE" ? 0 : payload.option === "REJECT" ? 1 : 2;
    simulation.paramsDigest = hashPublic({
      votingItemId: payload.votingItemId,
      voteOption,
      voteAmount: payload.voteAmount,
      ...(payload.memo === undefined ? {} : { memo: payload.memo })
    });
    return;
  }
  if (request.operation === "NFT_COLLECTION_CREATE_APPROVE") {
    simulation.method = payload.method ?? "Approve";
    simulation.tokenContract = payload.tokenContract;
    simulation.spender = payload.spender;
    simulation.seedSymbol = payload.symbol;
    simulation.requiredAllowance = payload.amount;
    return;
  }
  if (request.operation === "NFT_COLLECTION_CREATE" || request.operation === "NFT_ITEM_CREATE") {
    simulation.method = payload.method ?? (request.operation === "NFT_COLLECTION_CREATE" ? "CreateToken" : "Create");
    simulation.contract = request.operation === "NFT_COLLECTION_CREATE"
      ? payload.tokenAdapterContract
      : payload.nftContract;
    simulation.createInput = structuredClone(requireObject(requireObject(payload.metadata).createInput));
    return;
  }
  if (request.operation.startsWith("NFT_")) {
    simulation.contractCall = structuredClone(payload);
  }
}

function createPlannerDaoProtobufTypes(): PlannerDaoProtobufTypes {
  const require = createRequire(import.meta.url);
  const aelfSdk = require("aelf-sdk") as {
    pbjs: {
      Root: {
        fromJSON(schema: unknown): { lookupType(name: string): PlannerProtobufType };
      };
    };
  };
  const root = aelfSdk.pbjs.Root.fromJSON({
    nested: {
      Hash: { fields: { value: { type: "bytes", id: 1 } } },
      Address: { fields: { value: { type: "bytes", id: 1 } } },
      Metadata: {
        fields: {
          name: { type: "string", id: 1 },
          logoUrl: { type: "string", id: 2 },
          description: { type: "string", id: 3 },
          socialMedia: { keyType: "string", type: "string", id: 4 }
        }
      },
      UpdateMetadataInput: {
        fields: {
          daoId: { type: "Hash", id: 1 },
          metadata: { type: "Metadata", id: 2 }
        }
      },
      ProposalBasicInfo: {
        fields: {
          daoId: { type: "Hash", id: 1 },
          proposalTitle: { type: "string", id: 2 },
          proposalDescription: { type: "string", id: 3 },
          forumUrl: { type: "string", id: 4 },
          schemeAddress: { type: "Address", id: 5 },
          voteSchemeId: { type: "Hash", id: 6 },
          activeTimePeriod: { type: "int64", id: 7 },
          activeStartTime: { type: "int64", id: 8 },
          activeEndTime: { type: "int64", id: 9 }
        }
      },
      ExecuteTransaction: {
        fields: {
          contractMethodName: { type: "string", id: 1 },
          toAddress: { type: "Address", id: 2 },
          params: { type: "bytes", id: 3 }
        }
      },
      CreateProposalInput: {
        fields: {
          proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 },
          proposalType: { type: "int32", id: 2 },
          transaction: { type: "ExecuteTransaction", id: 3 },
          token: { type: "Hash", id: 4 }
        }
      }
    }
  });
  return {
    updateMetadataInput: root.lookupType("UpdateMetadataInput"),
    createProposalInput: root.lookupType("CreateProposalInput")
  };
}

function hashMessage(value: string): { value: Buffer } {
  return { value: Buffer.from(value, "hex") };
}

function addressMessage(value: string): { value: Buffer } {
  return { value: Buffer.from(value, "utf8") };
}

function hashBytesForTest(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function requireBytesForTest(value: unknown): Uint8Array {
  if (!(value instanceof Uint8Array)) {
    throw new Error("Expected protobuf bytes");
  }
  return value;
}

function nftCallFixture(
  kind: Extract<DomainIntentKind, "NFT_LIST_APPROVE" | "NFT_LIST" | "NFT_BUY_APPROVE" | "NFT_BUY" | "NFT_TRANSFER">,
  contract: string,
  method: string,
  contractInput: PublicJsonObject
): PlannerFixture {
  return {
    kind,
    chainId: "tDVV",
    workflowStage: kind.endsWith("_APPROVE") ? "PREREQUISITE" : "TARGET",
    contracts: nftContracts,
    payload: { contract, method, contractInput },
    simulation: { contractCall: { contract, method, contractInput } },
    expected: { contractAddress: contract, methodName: method, params: contractInput },
    tamperContract: (payload) => { payload.contract = "tampered-contract"; },
    tamperMethod: (payload) => { payload.method = "TransferFrom"; },
    tamperParams: (payload) => {
      const params = requireObject(payload.contractInput);
      if (kind === "NFT_TRANSFER") {
        params.amount = "0";
        return;
      }
      const first = Object.keys(params)[0];
      if (first === undefined) {
        throw new Error("fixture requires contract params");
      }
      params[first] = "tampered-param";
    }
  };
}

function buildRequest(fixture: PlannerFixture): PrepareDispatchRequest {
  const workflowId = fixture.workflowStage === "PREREQUISITE" ? `workflow-${fixture.kind}` : undefined;
  const provider = fixture.kind.startsWith("AWAKEN_")
    ? "awaken"
    : fixture.kind.startsWith("DAO_")
      ? "tomorrowdao"
      : "eforest";
  const snapshot = createProviderSnapshot({
    provider,
    packageVersion: "test-version",
    chainId: fixture.chainId,
    contracts: fixture.contracts,
    observedAt,
    expiresAt,
    ...(fixture.quote === undefined ? {} : { quote: fixture.quote }),
    ...(fixture.simulation === undefined ? {} : { simulation: fixture.simulation })
  });
  const summary = fixture.summary ?? { action: fixture.kind };
  const metadata = buildDomainIntentMetadata({
    kind: fixture.kind,
    chainId: fixture.chainId,
    ...(workflowId === undefined ? {} : { workflowId }),
    workflowStage: fixture.workflowStage,
    payload: fixture.payload,
    summary,
    providerSnapshot: snapshot
  });

  return {
    dispatchRef: `dispatch-${fixture.kind}`,
    prepareId: `prepare-${fixture.kind}`,
    payloadHash: metadata.payloadHash,
    walletType: "EOA",
    walletRef: "wallet-ref",
    operation: fixture.kind,
    chainId: fixture.chainId,
    immutablePayload: {
      domainKind: fixture.kind,
      chainId: fixture.chainId,
      workflowId: workflowId ?? null,
      workflowStage: fixture.workflowStage,
      domainPayload: JSON.parse(metadata.domainPayloadJson) as PublicJsonObject,
      providerSnapshot: JSON.parse(metadata.providerSnapshotJson) as PublicJsonObject,
      summary: JSON.parse(metadata.summaryJson) as PublicJsonObject
    }
  };
}

function rebuildRequestIntegrity(request: PrepareDispatchRequest): void {
  const immutable = requireObject(request.immutablePayload);
  const previousSnapshot = requireObject(immutable.providerSnapshot);
  const provider = previousSnapshot.provider;
  if (provider !== "awaken" && provider !== "tomorrowdao" && provider !== "eforest") {
    throw new Error("fixture provider is invalid");
  }
  const contracts = Object.fromEntries(
    Object.entries(requireObject(previousSnapshot.contracts)).map(([key, value]) => {
      if (typeof value !== "string") {
        throw new Error("fixture contract must be text");
      }
      return [key, value];
    })
  );
  const packageVersion = requireText(previousSnapshot.packageVersion);
  const snapshot = createProviderSnapshot({
    provider,
    packageVersion,
    chainId: request.chainId,
    contracts,
    observedAt: requireText(previousSnapshot.observedAt),
    expiresAt: requireText(previousSnapshot.expiresAt),
    ...(previousSnapshot.quote === undefined
      ? {}
      : { quote: requireObject(previousSnapshot.quote) }),
    ...(previousSnapshot.simulation === undefined
      ? {}
      : { simulation: requireObject(previousSnapshot.simulation) })
  });
  const kind = immutable.domainKind;
  if (typeof kind !== "string" || kind !== request.operation) {
    throw new Error("fixture operation is invalid");
  }
  const workflowStage = immutable.workflowStage;
  if (workflowStage !== "PREREQUISITE" && workflowStage !== "TARGET") {
    throw new Error("fixture workflow stage is invalid");
  }
  const workflowId = immutable.workflowId;
  if (workflowId !== null && typeof workflowId !== "string") {
    throw new Error("fixture workflow id is invalid");
  }
  const payload = requireObject(immutable.domainPayload);
  const summary = requireObject(immutable.summary);
  const metadataInput: BuildDomainIntentMetadataInput = {
    kind: kind as DomainIntentKind,
    chainId: request.chainId,
    ...(workflowId === null ? {} : { workflowId }),
    workflowStage,
    payload,
    summary,
    providerSnapshot: snapshot
  };
  let metadata: ReturnType<typeof buildDomainIntentMetadata>;
  try {
    metadata = buildDomainIntentMetadata(metadataInput);
  } catch {
    // Invalid method/ABI-shape mutations cannot pass the domain builder. Rebuild the same
    // canonical outer hash so the production planner invokes that allowlist itself instead
    // of short-circuiting on a stale payloadHash.
    const domainPayloadJson = canonicalizePublicJson(payload);
    const summaryJson = canonicalizePublicJson(summary);
    const providerSnapshotJson = canonicalizePublicJson(snapshot);
    const payloadHash = createHash("sha256")
      .update(canonicalizePublicJson({
        kind,
        chainId: request.chainId,
        workflowId,
        workflowStage,
        payload: JSON.parse(domainPayloadJson),
        summary: JSON.parse(summaryJson),
        providerSnapshot: snapshot
      }))
      .digest("hex");
    metadata = {
      domainKind: kind as DomainIntentKind,
      chainId: request.chainId,
      workflowId,
      workflowStage,
      domainPayloadJson,
      providerSnapshotJson,
      summaryJson,
      payloadHash
    };
  }
  request.payloadHash = metadata.payloadHash;
  request.immutablePayload = {
    domainKind: kind,
    chainId: request.chainId,
    workflowId,
    workflowStage,
    domainPayload: JSON.parse(metadata.domainPayloadJson) as PublicJsonObject,
    providerSnapshot: JSON.parse(metadata.providerSnapshotJson) as PublicJsonObject,
    summary: JSON.parse(metadata.summaryJson) as PublicJsonObject
  };
}

function requireObject(value: unknown): PublicJsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("fixture value must be an object");
  }
  return value as PublicJsonObject;
}

function requireArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("fixture value must be an array");
  }
  return value;
}

function requireText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("fixture value must be text");
  }
  return value;
}

function withoutKey(value: PublicJsonObject, key: string): PublicJsonObject {
  const clone = structuredClone(value);
  delete clone[key];
  return clone;
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256")
    .update(JSON.stringify(sortPublic(value)))
    .digest("hex");
}

function sortPublic(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortPublic);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortPublic(entry)])
    );
  }
  return value;
}
