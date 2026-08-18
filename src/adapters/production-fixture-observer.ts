import type { RuntimeConfig } from "../config/env.js";
import type {
  FixtureChainId,
  FixtureStepId,
  ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import { fixtureDigest } from "../domain/fixture-closure.js";
import {
  createFixtureConfirmedPublicReadbackReader,
  type FixtureConfirmedPublicReadbackReader,
  type FixtureConfirmedPublicStateSource
} from "./fixture-observation-projector.js";

export type FixtureConfirmedStateKind =
  | "ALLOWANCE"
  | "TOKEN_INFO"
  | "DAO_INFO"
  | "DAO_PROPOSAL"
  | "VOTE_RECORD"
  | "NFT_COLLECTION"
  | "NFT_ITEM"
  | "NFT_MARKET";

export type FixtureConfirmedIdentityKind =
  | "seedSymbol"
  | "tokenSymbol"
  | "daoId"
  | "proposalId"
  | "itemSymbol";

type FixtureContractFamily = "TOKEN" | "NFT";
type FixtureAllowanceSpender = "SYMBOL_REGISTER" | "TOKEN_ADAPTER" | "COLLECTION" | "MARKET";
type FixtureAllowanceSymbol = "ELF" | "EVENT_SYMBOL";

export interface FixtureConfirmedObserverStrategy {
  readonly stateKind: FixtureConfirmedStateKind;
  readonly identityKind?: FixtureConfirmedIdentityKind;
  readonly stateChainId: FixtureChainId;
  readonly contractFamily?: FixtureContractFamily;
  readonly allowance?: {
    readonly spender: FixtureAllowanceSpender;
    readonly symbol: FixtureAllowanceSymbol;
  };
}

const strategy = (
  value: FixtureConfirmedObserverStrategy
): FixtureConfirmedObserverStrategy => Object.freeze({
  ...value,
  ...(value.allowance === undefined ? {} : { allowance: Object.freeze({ ...value.allowance }) })
});

export const PRODUCTION_FIXTURE_CONFIRMED_OBSERVER_STRATEGIES = Object.freeze({
  "FT-SEED-PAYMENT-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "AELF", contractFamily: "TOKEN",
    allowance: { spender: "SYMBOL_REGISTER", symbol: "ELF" }
  }),
  "FT-SEED-PURCHASE": strategy({
    stateKind: "TOKEN_INFO", identityKind: "seedSymbol", stateChainId: "AELF", contractFamily: "TOKEN"
  }),
  "FT-SEED-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "AELF", contractFamily: "TOKEN",
    allowance: { spender: "TOKEN_ADAPTER", symbol: "EVENT_SYMBOL" }
  }),
  "FT-CREATE": strategy({
    stateKind: "TOKEN_INFO", identityKind: "tokenSymbol", stateChainId: "tDVV", contractFamily: "TOKEN"
  }),
  "FT-ISSUE": strategy({
    stateKind: "TOKEN_INFO", identityKind: "tokenSymbol", stateChainId: "tDVV", contractFamily: "TOKEN"
  }),
  "DAO-CREATE": strategy({ stateKind: "DAO_INFO", identityKind: "daoId", stateChainId: "tDVV" }),
  "DAO-PROPOSAL": strategy({
    stateKind: "DAO_PROPOSAL", identityKind: "proposalId", stateChainId: "tDVV"
  }),
  "DAO-VOTE": strategy({ stateKind: "VOTE_RECORD", stateChainId: "tDVV" }),
  "NFT-SEED-PAYMENT-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "AELF", contractFamily: "TOKEN",
    allowance: { spender: "SYMBOL_REGISTER", symbol: "ELF" }
  }),
  "NFT-SEED-PURCHASE": strategy({
    stateKind: "TOKEN_INFO", identityKind: "seedSymbol", stateChainId: "AELF", contractFamily: "TOKEN"
  }),
  "NFT-COLLECTION-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "tDVV", contractFamily: "NFT",
    allowance: { spender: "COLLECTION", symbol: "EVENT_SYMBOL" }
  }),
  "NFT-COLLECTION-CREATE": strategy({
    stateKind: "NFT_COLLECTION", identityKind: "tokenSymbol", stateChainId: "tDVV"
  }),
  "NFT-ITEM-CREATE": strategy({ stateKind: "NFT_ITEM", identityKind: "itemSymbol", stateChainId: "tDVV" }),
  "NFT-LIST-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "tDVV", contractFamily: "NFT",
    allowance: { spender: "MARKET", symbol: "EVENT_SYMBOL" }
  }),
  "NFT-LIST": strategy({ stateKind: "NFT_MARKET", identityKind: "itemSymbol", stateChainId: "tDVV" }),
  "NFT-BUY-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "tDVV", contractFamily: "NFT",
    allowance: { spender: "MARKET", symbol: "ELF" }
  }),
  "NFT-BUY": strategy({ stateKind: "NFT_ITEM", identityKind: "itemSymbol", stateChainId: "tDVV" }),
  "NFT-RETURN": strategy({ stateKind: "NFT_ITEM", identityKind: "itemSymbol", stateChainId: "tDVV" })
} satisfies Readonly<Record<FixtureStepId, FixtureConfirmedObserverStrategy>>);

interface FixtureReaderRouteResponse {
  readonly statusCode: number;
  readonly body: Record<string, unknown>;
}

export interface ProductionFixtureObserverInput {
  readonly plan: ReviewedFixturePlan;
  readonly runtimeConfig: RuntimeConfig;
  readonly injectGateway: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ) => Promise<FixtureReaderRouteResponse>;
}

export interface ProductionFixturePredecessorPublicFact {
  readonly stepId: FixtureStepId;
  readonly transactionId: string;
  readonly effectDigest: string;
  readonly observedStateDigest: string;
  readonly symbol?: string;
  readonly publicId?: string;
  readonly amountRaw?: string;
  readonly quantity?: string;
  readonly listingId?: string;
}

export async function readProductionNftListingComposite(
  input: ProductionFixtureObserverInput,
  query: {
    readonly chainId: FixtureChainId;
    readonly symbol: string;
    readonly owner: string;
    readonly signal: AbortSignal;
  }
): Promise<readonly Record<string, unknown>[]> {
  const contracts = contractsFor(input.runtimeConfig, "NFT", query.chainId);
  if (contracts.market === undefined) {
    throw new Error("Fixture confirmed NFT market contract is unavailable");
  }
  const response = await input.injectGateway("POST", "/contracts/view", {
    chainId: query.chainId,
    contractAddress: contracts.market,
    methodName: "GetListedNFTInfoList",
    params: { symbol: query.symbol, owner: query.owner }
  }, query.signal);
  const result = routeResult(response, "NFT listing list");
  const values = result.value;
  if (!Array.isArray(values) || values.length > 64) {
    throw new Error("Fixture confirmed public NFT listing composite is unavailable");
  }
  return Object.freeze(values.map((value) => record(value, "NFT listing state")));
}

export function createProductionFixtureConfirmedPublicReadbackReader(
  input: ProductionFixtureObserverInput
): FixtureConfirmedPublicReadbackReader {
  return createFixtureConfirmedPublicReadbackReader({
    async read(readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0]) {
      const balanceCoordinates = productionBalanceCoordinates(input.plan, readInput);
      const balanceQuery = new URLSearchParams({
        address: balanceCoordinates.address,
        symbol: balanceCoordinates.symbol,
        chainId: readInput.chainId
      });
      const [balance, state] = await Promise.all([
        input.injectGateway("GET", `/balances?${balanceQuery.toString()}`, undefined, readInput.signal),
        readConfirmedStepState(input, readInput)
      ]);
      if (!routeSucceeded(balance) || firstRawField(balance.body, "rawAmount") === undefined) {
        throw new Error("Fixture confirmed public balance readback is unavailable");
      }
      const event = record(readInput.transactionEvent, "transaction event");
      const feeChargedRaw = readInput.feeRaw;
      assertProductionFixturePostcondition(input.plan, readInput, state, balance.body);
      return Object.freeze({
        chainId: readInput.chainId,
        transactionId: readInput.transactionId,
        publicNodeConfirmed: true as const,
        publicState: Object.freeze({
          stepId: readInput.stepId,
          transactionId: readInput.transactionId,
          balanceRaw: balance.body.rawAmount,
          valueRaw: firstRawField(event, "valueRaw", "paymentRaw") ?? "0",
          feeChargedRaw,
          ...state
        })
      });
    }
  });
}

export async function verifyProductionFixturePredecessorPublicFact(
  input: ProductionFixtureObserverInput,
  fact: ProductionFixturePredecessorPublicFact,
  signal: AbortSignal
): Promise<string> {
  const step = input.plan.steps.find(({ stepId }) => stepId === fact.stepId);
  if (step === undefined) throw new Error("Fixture production predecessor step is unavailable");
  const readInput = {
    stepId: fact.stepId,
    chainId: step.chainId,
    transactionId: fact.transactionId,
    walletAddress: input.plan.wallets[step.walletRole].address,
    checkedAt: new Date().toISOString(),
    signal,
    transactionEvent: Object.freeze({}),
    feeRaw: "0",
    ...(fact.symbol === undefined ? {} : { symbol: fact.symbol }),
    ...(fact.publicId === undefined ? {} : { publicId: fact.publicId }),
    ...(fact.amountRaw === undefined ? {} : { amountRaw: fact.amountRaw }),
    ...(fact.quantity === undefined ? {} : { quantity: fact.quantity })
  } satisfies Parameters<FixtureConfirmedPublicStateSource["read"]>[0];
  const balanceCoordinates = productionBalanceCoordinates(input.plan, readInput);
  const balanceQuery = new URLSearchParams({
    address: balanceCoordinates.address,
    symbol: balanceCoordinates.symbol,
    chainId: step.chainId
  });
  const [balance, state] = await Promise.all([
    input.injectGateway("GET", `/balances?${balanceQuery.toString()}`, undefined, signal),
    readConfirmedStepState(input, readInput)
  ]);
  if (!routeSucceeded(balance) || firstRawField(balance.body, "rawAmount") === undefined) {
    throw new Error("Fixture production predecessor balance readback is unavailable");
  }
  assertProductionFixturePostcondition(input.plan, readInput, state, balance.body);
  return fixtureDigest({ balance: balance.body, state });
}

async function readConfirmedStepState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0]
): Promise<Record<string, unknown>> {
  const observerStrategy = PRODUCTION_FIXTURE_CONFIRMED_OBSERVER_STRATEGIES[readInput.stepId];
  switch (observerStrategy.stateKind) {
    case "ALLOWANCE":
      return await readAllowanceState(input, readInput, observerStrategy);
    case "TOKEN_INFO":
      return await readTokenInfoState(input, readInput, observerStrategy);
    case "DAO_INFO":
      return await readDaoInfoState(input, readInput, observerStrategy);
    case "DAO_PROPOSAL":
      return await readDaoProposalState(input, readInput, observerStrategy);
    case "VOTE_RECORD":
      return await readVoteRecordState(input, readInput, observerStrategy);
    case "NFT_COLLECTION":
      return await readNftState(input, readInput, observerStrategy, "collection");
    case "NFT_ITEM":
      return await readNftState(input, readInput, observerStrategy, "item");
    case "NFT_MARKET":
      return await readNftMarketState(input, readInput, observerStrategy);
  }
}

async function readAllowanceState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy
): Promise<Record<string, unknown>> {
  const allowance = observerStrategy.allowance;
  const contractFamily = observerStrategy.contractFamily;
  if (allowance === undefined || contractFamily === undefined) {
    throw new Error("Fixture confirmed allowance strategy is incomplete");
  }
  const contracts = contractsFor(input.runtimeConfig, contractFamily, observerStrategy.stateChainId);
  const tokenContracts = input.runtimeConfig.domainProviders.eforest.token?.chains.AELF.contracts;
  const spender = allowance.spender === "SYMBOL_REGISTER"
    ? tokenContracts?.symbolRegister
    : allowance.spender === "TOKEN_ADAPTER"
      ? tokenContracts?.tokenAdapter
      : allowance.spender === "COLLECTION"
        ? contracts.collection
        : contracts.market;
  const symbol = allowance.symbol === "ELF" ? "ELF" : readInput.symbol;
  if (spender === undefined || symbol === undefined) {
    throw new Error("Fixture confirmed allowance coordinates are unavailable");
  }
  const response = await input.injectGateway("POST", "/contracts/view", {
    chainId: observerStrategy.stateChainId,
    contractAddress: contracts.multiToken,
    methodName: "GetAllowance",
    params: { owner: readInput.walletAddress, spender, symbol }
  }, readInput.signal);
  const result = routeResult(response, "allowance");
  const allowanceRaw = firstRawField(result, "allowance", "amount");
  if (allowanceRaw === undefined) throw new Error("Fixture confirmed public allowance readback is unavailable");
  return {
    allowanceRaw,
    symbol,
    allowanceCoordinates: Object.freeze({
      owner: readInput.walletAddress,
      spender,
      symbol,
      contractAddress: contracts.multiToken,
      chainId: observerStrategy.stateChainId
    })
  };
}

async function readTokenInfoState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy
): Promise<Record<string, unknown>> {
  const symbol = requiredText(readInput.symbol, "transaction symbol");
  const contracts = contractsFor(
    input.runtimeConfig,
    observerStrategy.contractFamily ?? "TOKEN",
    observerStrategy.stateChainId
  );
  const response = await input.injectGateway("POST", "/contracts/view", {
    chainId: observerStrategy.stateChainId,
    contractAddress: contracts.multiToken,
    methodName: "GetTokenInfo",
    params: { symbol }
  }, readInput.signal);
  const result = routeResult(response, "token info");
  const observedSymbol = requiredText(result.symbol, "public token symbol");
  assertIdentity(observerStrategy, readInput, observedSymbol);
  return { symbol: observedSymbol, tokenInfo: result };
}

async function readDaoInfoState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy
): Promise<Record<string, unknown>> {
  const daoId = requiredText(readInput.publicId, "transaction DAO identity");
  const contracts = input.runtimeConfig.domainProviders.tomorrowDao.chains[observerStrategy.stateChainId].contracts;
  if (contracts === undefined) throw new Error("Fixture confirmed DAO contracts are unavailable");
  const response = await input.injectGateway("POST", "/contracts/view", {
    chainId: observerStrategy.stateChainId,
    contractAddress: contracts.dao,
    methodName: "GetDAOInfo",
    params: { daoId }
  }, readInput.signal);
  const result = routeResult(response, "DAO info");
  const observedDaoId = requiredText(result.daoId ?? result.id, "public DAO identity");
  assertIdentity(observerStrategy, readInput, observedDaoId);
  return { publicId: observedDaoId, daoInfo: result };
}

async function readDaoProposalState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy
): Promise<Record<string, unknown>> {
  const proposalId = requiredText(readInput.publicId, "transaction proposal identity");
  const query = new URLSearchParams({ chainId: observerStrategy.stateChainId });
  const response = await input.injectGateway(
    "GET",
    `/dao/network/proposals/${encodeURIComponent(proposalId)}?${query.toString()}`,
    undefined,
    readInput.signal
  );
  if (!routeSucceeded(response)) throw new Error("Fixture confirmed public proposal readback is unavailable");
  const proposal = record(response.body.proposal, "proposal state");
  const observedProposalId = requiredText(proposal.proposalId ?? proposal.id, "public proposal identity");
  assertIdentity(observerStrategy, readInput, observedProposalId);
  return { publicId: observedProposalId, proposal };
}

async function readVoteRecordState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy
): Promise<Record<string, unknown>> {
  const votingItemId = requiredText(readInput.publicId, "transaction vote identity");
  const contracts = input.runtimeConfig.domainProviders.tomorrowDao.chains[observerStrategy.stateChainId].contracts;
  if (contracts === undefined) throw new Error("Fixture confirmed vote contracts are unavailable");
  const response = await input.injectGateway("POST", "/contracts/view", {
    chainId: observerStrategy.stateChainId,
    contractAddress: contracts.vote,
    methodName: "GetVotingRecord",
    params: { votingItemId, voter: readInput.walletAddress }
  }, readInput.signal);
  return { voteRecord: routeResult(response, "vote record") };
}

async function readNftState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy,
  kind: "collection" | "item"
): Promise<Record<string, unknown>> {
  const symbol = requiredText(readInput.symbol, "transaction NFT symbol");
  const suffix = kind === "collection"
    ? "collections"
    : "items";
  const query = new URLSearchParams({ chainId: observerStrategy.stateChainId });
  const response = await input.injectGateway(
    "GET",
    `/nfts/${suffix}/${encodeURIComponent(symbol)}?${query.toString()}`,
    undefined,
    readInput.signal
  );
  if (!routeSucceeded(response)) throw new Error("Fixture confirmed public NFT readback is unavailable");
  const state = record(response.body[kind], `NFT ${kind} state`);
  const observedSymbol = requiredText(state.symbol, "public NFT symbol");
  assertIdentity(observerStrategy, readInput, observedSymbol);
  let collectionSync: Record<string, unknown> | undefined;
  if (kind === "collection") {
    const syncQuery = new URLSearchParams({ chainId: "tDVV" });
    const syncResponse = await input.injectGateway(
      "GET",
      `/nfts/collections/${encodeURIComponent(symbol)}?${syncQuery.toString()}`,
      undefined,
      readInput.signal
    );
    if (!routeSucceeded(syncResponse)) {
      throw new Error("Fixture confirmed NFT collection tDVV sync readback is unavailable");
    }
    collectionSync = record(syncResponse.body.collection, "NFT collection tDVV sync state");
    if (requiredText(collectionSync.symbol, "synced NFT collection symbol") !== observedSymbol) {
      throw new Error("Fixture confirmed NFT collection sync identity drifted");
    }
  }
  return {
    symbol: observedSymbol,
    [kind]: state,
    ...(collectionSync === undefined ? {} : { collectionSync })
  };
}

async function readNftMarketState(
  input: ProductionFixtureObserverInput,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observerStrategy: FixtureConfirmedObserverStrategy
): Promise<Record<string, unknown>> {
  const symbol = requiredText(readInput.symbol, "transaction NFT symbol");
  const owner = input.plan.wallets.seller.address;
  const listings = await readProductionNftListingComposite(input, {
    chainId: observerStrategy.stateChainId,
    symbol,
    owner,
    signal: readInput.signal
  });
  const matches = listings
    .filter((value) => value.symbol === symbol && value.owner === owner);
  if (matches.length !== 1) {
    throw new Error("Fixture confirmed public NFT listing composite is unavailable");
  }
  assertIdentity(observerStrategy, readInput, symbol);
  return { symbol, market: matches[0]! };
}

function productionBalanceCoordinates(
  plan: ReviewedFixturePlan,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0]
): { readonly address: string; readonly symbol: string } {
  if (readInput.stepId === "NFT-RETURN") {
    return { address: plan.wallets.seller.address, symbol: readInput.symbol ?? "NYXART-1" };
  }
  if (["FT-ISSUE", "NFT-ITEM-CREATE", "NFT-BUY"].includes(readInput.stepId)) {
    return {
      address: readInput.walletAddress,
      symbol: readInput.symbol ?? (readInput.stepId === "FT-ISSUE" ? plan.symbolFallbacks.ft[0] : "NYXART-1")
    };
  }
  return { address: readInput.walletAddress, symbol: "ELF" };
}

function assertProductionFixturePostcondition(
  plan: ReviewedFixturePlan,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  state: Record<string, unknown>,
  balance: Record<string, unknown>
): void {
  const seller = plan.wallets.seller.address;
  const buyer = plan.wallets.buyer.address;
  switch (readInput.stepId) {
    case "FT-SEED-PAYMENT-APPROVE":
    case "FT-SEED-APPROVE":
    case "NFT-SEED-PAYMENT-APPROVE":
    case "NFT-COLLECTION-APPROVE":
    case "NFT-LIST-APPROVE":
    case "NFT-BUY-APPROVE":
      assertExactPostcondition(
        firstRawField(state, "allowanceRaw"),
        requiredRawPostcondition(readInput.amountRaw, "transaction allowance"),
        "allowance"
      );
      return;
    case "FT-SEED-PURCHASE":
    case "NFT-SEED-PURCHASE": {
      const tokenInfo = postconditionRecord(state.tokenInfo, "SEED token info");
      assertExactPostcondition(tokenInfo.owner, seller, "SEED owner");
      assertExactPostcondition(tokenInfo.issuer, seller, "SEED issuer");
      return;
    }
    case "FT-CREATE":
    case "FT-ISSUE": {
      const tokenInfo = postconditionRecord(state.tokenInfo, "governance token info");
      assertExactPostcondition(tokenInfo.tokenName ?? tokenInfo.name, plan.assets.governanceToken.name, "token name");
      assertExactPostcondition(tokenInfo.decimals, plan.assets.governanceToken.decimals, "token decimals");
      assertExactPostcondition(
        firstRawField(tokenInfo, "totalSupply", "supply"),
        plan.assets.governanceToken.atomicSupply,
        "token total supply"
      );
      assertExactPostcondition(tokenInfo.issuer, seller, "token issuer");
      assertExactPostcondition(tokenInfo.owner, seller, "token owner");
      assertExactPostcondition(tokenInfo.issueChainId ?? tokenInfo.targetIssueChain, "tDVV", "token issue chain");
      if (readInput.stepId === "FT-ISSUE") {
        assertExactPostcondition(
          firstRawField(balance, "rawAmount"),
          plan.assets.governanceToken.issueAtomicAmount,
          "issued seller balance"
        );
      }
      return;
    }
    case "DAO-CREATE": {
      const dao = postconditionRecord(state.daoInfo, "DAO info");
      assertExactPostcondition(dao.governanceToken, readInput.symbol ?? plan.symbolFallbacks.ft[0], "DAO governance token");
      assertExactPostcondition(dao.governanceMechanism, "REFERENDUM", "DAO governance mechanism");
      assertExactPostcondition(dao.schemeType ?? dao.voteMechanism, "TOKEN_BALLOT", "DAO vote scheme");
      assertExactPostcondition(
        firstRawField(dao, "proposalThresholdRaw", "proposalThreshold", "proposalTokenAmount"),
        "100000000",
        "DAO proposal threshold"
      );
      assertExactPostcondition(
        firstRawField(dao, "voteThresholdRaw", "voteTokenAmount", "minimalVoteThreshold"),
        "100000000",
        "DAO vote threshold"
      );
      assertExactPostcondition(dao.creator, seller, "DAO creator");
      if (dao.status !== undefined) assertExactPostcondition(dao.status, "ACTIVE", "DAO status");
      return;
    }
    case "DAO-PROPOSAL": {
      const proposal = postconditionRecord(state.proposal, "DAO proposal");
      assertExactPostcondition(proposal.title ?? proposal.proposalTitle, "Start Gateway Governance Test", "proposal title");
      assertExactPostcondition(proposal.status, "ACTIVE", "proposal active state");
      const action = postconditionRecord(proposal.action ?? proposal.transaction, "proposal action");
      assertExactPostcondition(action.kind, "READ_ONLY", "harmless proposal action");
      assertExactPostcondition(action.methodName ?? action.contractMethodName, "GetDAOInfo", "harmless proposal method");
      return;
    }
    case "DAO-VOTE": {
      const vote = postconditionRecord(state.voteRecord, "vote record");
      const transactionVoteAmount = requiredRawPostcondition(
        readInput.amountRaw,
        "transaction vote amount"
      );
      assertExactPostcondition(transactionVoteAmount, "100000000", "transaction vote amount");
      assertExactPostcondition(vote.voter, seller, "vote voter");
      assertExactPostcondition(vote.option, "APPROVED", "vote option");
      assertExactPostcondition(
        firstRawField(vote, "amountRaw", "amount"),
        transactionVoteAmount,
        "vote amount"
      );
      assertExactPostcondition(vote.token ?? vote.votingToken, plan.symbolFallbacks.ft[0], "vote token");
      assertExactPostcondition(vote.effectCount, 1, "vote unique effect");
      return;
    }
    case "NFT-COLLECTION-CREATE": {
      const collection = postconditionRecord(state.collection, "NFT collection");
      const sync = postconditionRecord(state.collectionSync, "NFT collection sync");
      const event = postconditionRecord(readInput.transactionEvent, "NFT collection event");
      if (event.name === "ManagerTokenCreated") {
        assertExactPostcondition(
          requiredRawPostcondition(readInput.amountRaw, "transaction collection supply"),
          plan.assets.nft.collectionSupply,
          "transaction collection supply"
        );
      }
      assertExactPostcondition(collection.owner, seller, "collection owner");
      assertExactPostcondition(collection.issuer, seller, "collection issuer");
      assertExactPostcondition(
        firstRawField(collection, "supply", "totalSupply"),
        plan.assets.nft.collectionSupply,
        "collection supply"
      );
      if (collection.decimals !== undefined) {
        assertExactPostcondition(collection.decimals, plan.assets.nft.decimals, "collection decimals");
      }
      if (collection.issueChainId !== undefined) {
        assertExactPostcondition(collection.issueChainId, "tDVV", "collection issue chain");
      }
      if (collection.contractSetHash !== undefined) {
        assertExactPostcondition(collection.contractSetHash, plan.contractSetHashes.tDVV, "collection contract set");
      }
      if (collection.syncConfirmed !== undefined) {
        assertExactPostcondition(collection.syncConfirmed, true, "collection sync confirmation");
      }
      if (sync.syncConfirmed !== undefined) {
        assertExactPostcondition(sync.syncConfirmed, true, "tDVV collection sync confirmation");
      }
      assertExactPostcondition(sync.symbol, collection.symbol, "tDVV collection identity");
      return;
    }
    case "NFT-ITEM-CREATE":
    case "NFT-BUY":
    case "NFT-RETURN": {
      const item = postconditionRecord(state.item, "NFT item");
      const event = postconditionRecord(readInput.transactionEvent, "NFT item event");
      const expectedOwner = readInput.stepId === "NFT-BUY" ? buyer : seller;
      const transactionQuantity = requiredRawPostcondition(
        readInput.quantity,
        "transaction NFT quantity"
      );
      assertExactPostcondition(
        transactionQuantity,
        readInput.stepId === "NFT-ITEM-CREATE" ? plan.assets.nft.itemSupply : plan.assets.nft.tradeQuantity,
        "transaction NFT quantity"
      );
      if (event.name === "Sold") {
        assertExactPostcondition(event.from, seller, "NFT sale seller");
        assertExactPostcondition(event.to, buyer, "NFT sale buyer");
        assertExactPostcondition(event.purchaseSymbol, plan.assets.nft.priceSymbol, "NFT sale payment symbol");
        assertExactPostcondition(event.purchaseAmountRaw, plan.assets.nft.priceRaw, "NFT sale payment amount");
      }
      if (event.name === "Transferred" && (event.from !== undefined || event.to !== undefined)) {
        assertExactPostcondition(event.from, buyer, "NFT return sender");
        assertExactPostcondition(event.to, seller, "NFT return recipient");
      }
      assertExactPostcondition(item.owner, expectedOwner, "NFT owner");
      const itemSymbol = requiredText(readInput.symbol, "NFT item symbol");
      assertExactPostcondition(
        item.collectionSymbol ?? item.parentSymbol,
        `${itemSymbol.slice(0, -1)}0`,
        "NFT parent symbol"
      );
      assertExactPostcondition(
        firstRawField(item, "quantity", "supply", "totalSupply"),
        plan.assets.nft.itemSupply,
        "NFT quantity"
      );
      if (item.decimals !== undefined) {
        assertExactPostcondition(item.decimals, plan.assets.nft.decimals, "NFT decimals");
      }
      if (item.contractSetHash !== undefined) {
        assertExactPostcondition(item.contractSetHash, plan.contractSetHashes.tDVV, "NFT contract set");
      }
      assertExactPostcondition(
        firstRawField(balance, "rawAmount"),
        readInput.stepId === "NFT-BUY" ? plan.assets.nft.tradeQuantity : plan.assets.nft.itemSupply,
        "NFT owner balance"
      );
      return;
    }
    case "NFT-LIST": {
      const market = postconditionRecord(state.market, "NFT listing");
      const event = postconditionRecord(readInput.transactionEvent, "NFT listing event");
      const eventQuantity = requiredRawPostcondition(readInput.quantity, "transaction listing quantity");
      assertExactPostcondition(eventQuantity, plan.assets.nft.tradeQuantity, "transaction listing quantity");
      assertExactPostcondition(market.symbol, readInput.symbol, "listing symbol");
      assertExactPostcondition(market.owner, seller, "listing seller");
      assertExactPostcondition(firstRawField(market, "quantity"), eventQuantity, "listing quantity");
      const marketPrice = postconditionRecord(market.price, "listing price");
      assertExactPostcondition(marketPrice.symbol, plan.assets.nft.priceSymbol, "listing payment symbol");
      assertExactPostcondition(firstRawField(marketPrice, "amount"), plan.assets.nft.priceRaw, "listing price");
      if (event.name === "FixedPriceNFTListed") {
        assertExactPostcondition(event.owner, seller, "transaction listing owner");
        assertExactPostcondition(event.priceSymbol, marketPrice.symbol, "transaction listing payment symbol");
        assertExactPostcondition(
          event.priceRaw,
          firstRawField(marketPrice, "amount"),
          "transaction listing price"
        );
        const eventDuration = durationMinutes(event, "transaction listing duration");
        const marketDuration = durationMinutes(
          postconditionRecord(market.duration, "listing duration"),
          "listing duration"
        );
        assertExactPostcondition(eventDuration, 60n, "transaction listing duration");
        assertExactPostcondition(marketDuration, eventDuration, "listing duration");
      }
      return;
    }
  }
}

function postconditionRecord(value: unknown, label: string): Record<string, unknown> {
  try {
    return record(value, label);
  } catch {
    throw new Error(`Fixture confirmed ${label} postcondition is unavailable`);
  }
}

function requiredRawPostcondition(value: unknown, label: string): string {
  if (typeof value !== "string" || !isRaw(value)) {
    throw new Error(`Fixture confirmed ${label} postcondition is unavailable`);
  }
  return value;
}

function assertExactPostcondition(actual: unknown, expected: unknown, label: string): void {
  if (actual !== expected) throw new Error(`Fixture confirmed ${label} postcondition drifted`);
}

function contractsFor(
  config: RuntimeConfig,
  family: FixtureContractFamily,
  chainId: FixtureChainId
): { readonly multiToken: string; readonly collection?: string; readonly market?: string } {
  if (family === "TOKEN") {
    const contracts = config.domainProviders.eforest.token?.chains[chainId].contracts;
    if (contracts === undefined) throw new Error("Fixture confirmed Token contracts are unavailable");
    return contracts;
  }
  const contracts = config.domainProviders.eforest.chains[chainId].contracts;
  if (contracts === undefined) throw new Error("Fixture confirmed NFT contracts are unavailable");
  return contracts;
}

function assertIdentity(
  observerStrategy: FixtureConfirmedObserverStrategy,
  readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0],
  observedIdentity: string
): void {
  const transactionIdentity = observerStrategy.identityKind === "daoId" ||
    observerStrategy.identityKind === "proposalId"
    ? readInput.publicId
    : readInput.symbol;
  if (transactionIdentity === undefined || observedIdentity !== transactionIdentity) {
    throw new Error("Fixture confirmed event and public state identity drifted");
  }
}

function durationMinutes(value: Record<string, unknown>, label: string): bigint {
  const hours = firstRawField(value, "durationHours", "duration_hours") ?? "0";
  const minutes = firstRawField(value, "durationMinutes", "duration_minutes") ?? "0";
  const total = BigInt(hours) * 60n + BigInt(minutes);
  if (total > 525_600n) throw new Error(`Fixture confirmed ${label} is invalid`);
  return total;
}

function routeResult(response: FixtureReaderRouteResponse, label: string): Record<string, unknown> {
  if (!routeSucceeded(response)) throw new Error(`Fixture confirmed public ${label} readback is unavailable`);
  return record(response.body.result, `${label} result`);
}

function routeSucceeded(response: FixtureReaderRouteResponse): boolean {
  return response.statusCode >= 200 && response.statusCode < 300;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Fixture confirmed ${label} is invalid`);
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) {
    throw new Error(`Fixture confirmed ${label} is invalid`);
  }
  return value;
}

function firstRawField(source: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && isRaw(value)) return value;
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  }
  return undefined;
}

function isRaw(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/u.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
}
