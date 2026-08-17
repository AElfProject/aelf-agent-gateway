import type { RuntimeConfig } from "../config/env.js";
import type {
  FixtureChainId,
  FixtureStepId,
  ReviewedFixturePlan
} from "../domain/fixture-closure.js";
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
  | "itemSymbol"
  | "listingId";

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
    stateKind: "ALLOWANCE", stateChainId: "AELF", contractFamily: "NFT",
    allowance: { spender: "SYMBOL_REGISTER", symbol: "ELF" }
  }),
  "NFT-SEED-PURCHASE": strategy({
    stateKind: "TOKEN_INFO", identityKind: "seedSymbol", stateChainId: "AELF", contractFamily: "NFT"
  }),
  "NFT-COLLECTION-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "AELF", contractFamily: "NFT",
    allowance: { spender: "COLLECTION", symbol: "EVENT_SYMBOL" }
  }),
  "NFT-COLLECTION-CREATE": strategy({
    stateKind: "NFT_COLLECTION", identityKind: "tokenSymbol", stateChainId: "AELF"
  }),
  "NFT-ITEM-CREATE": strategy({ stateKind: "NFT_ITEM", identityKind: "itemSymbol", stateChainId: "tDVV" }),
  "NFT-LIST-APPROVE": strategy({
    stateKind: "ALLOWANCE", stateChainId: "tDVV", contractFamily: "NFT",
    allowance: { spender: "MARKET", symbol: "EVENT_SYMBOL" }
  }),
  "NFT-LIST": strategy({ stateKind: "NFT_MARKET", identityKind: "listingId", stateChainId: "tDVV" }),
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

interface ProductionFixtureObserverInput {
  readonly plan: ReviewedFixturePlan;
  readonly runtimeConfig: RuntimeConfig;
  readonly injectGateway: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ) => Promise<FixtureReaderRouteResponse>;
}

export function createProductionFixtureConfirmedPublicReadbackReader(
  input: ProductionFixtureObserverInput
): FixtureConfirmedPublicReadbackReader {
  return createFixtureConfirmedPublicReadbackReader({
    async read(readInput: Parameters<FixtureConfirmedPublicStateSource["read"]>[0]) {
      const balanceQuery = new URLSearchParams({
        address: readInput.walletAddress,
        symbol: "ELF",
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
      const feeChargedRaw = firstRawField(event, "feeReserveRaw", "feeChargedRaw", "feeRaw");
      if (feeChargedRaw === undefined) {
        throw new Error("Fixture confirmed transaction fee event is unavailable");
      }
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
      return await readNftState(input, readInput, observerStrategy, "market");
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
  kind: "collection" | "item" | "market"
): Promise<Record<string, unknown>> {
  const symbol = requiredText(readInput.symbol, "transaction NFT symbol");
  const suffix = kind === "collection"
    ? "collections"
    : kind === "item"
      ? "items"
      : "items";
  const marketSuffix = kind === "market" ? "/market" : "";
  const query = new URLSearchParams({ chainId: observerStrategy.stateChainId });
  const response = await input.injectGateway(
    "GET",
    `/nfts/${suffix}/${encodeURIComponent(symbol)}${marketSuffix}?${query.toString()}`,
    undefined,
    readInput.signal
  );
  if (!routeSucceeded(response)) throw new Error("Fixture confirmed public NFT readback is unavailable");
  const state = record(response.body[kind], `NFT ${kind} state`);
  const observedSymbol = requiredText(state.symbol, "public NFT symbol");
  const observedIdentity = observerStrategy.identityKind === "listingId"
    ? requiredText(state.listingId, "public listing identity")
    : observedSymbol;
  assertIdentity(observerStrategy, readInput, observedIdentity);
  return {
    symbol: observedSymbol,
    ...(observerStrategy.identityKind === "listingId" ? { publicId: observedIdentity } : {}),
    [kind]: state
  };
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
    observerStrategy.identityKind === "proposalId" || observerStrategy.identityKind === "listingId"
    ? readInput.publicId
    : readInput.symbol;
  if (transactionIdentity === undefined || observedIdentity !== transactionIdentity) {
    throw new Error("Fixture confirmed event and public state identity drifted");
  }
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
