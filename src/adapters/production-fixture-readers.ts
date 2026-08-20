import type { FastifyInstance } from "fastify";
import type { RuntimeConfig } from "../config/env.js";
import { resolveAelfAddressForChain } from "../domain/address.js";
import {
  fixtureDigest,
  type FixtureFreshPrepareFacts,
  type FixturePlanStep,
  type FixtureStepId,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import { parseFixtureFreshPrepareFacts } from "../services/fixture-prepare-resolver.js";
import type {
  FixtureExposureForecastFacts,
  FixtureExposureForecastReader,
  FixtureReadinessFacts,
  FixtureReadinessReader
} from "../services/fixture-readiness-service.js";
import type { TokenBudgetAuthorization } from "../services/token-lifecycle-service.js";
import {
  type FixtureConfirmedPublicReadbackReader
} from "./fixture-observation-projector.js";
import {
  createProductionFixtureConfirmedPublicReadbackReader,
  readProductionNftListingComposite,
  verifyProductionFixturePredecessorPublicFact,
  type ProductionFixturePredecessorPublicFact
} from "./production-fixture-observer.js";
import { FileTokenBudgetAuthorizationAdapter } from "./token-budget-authorization-adapter.js";
import {
  FileFixtureFeeFactAdapter,
  type FixtureFeeFactReader
} from "./fixture-fee-facts-adapter.js";

export interface FixtureReaderRouteResponse {
  readonly statusCode: number;
  readonly body: Record<string, unknown>;
}

export interface ProductionFixtureReaders {
  readonly readinessReader: FixtureReadinessReader;
  readonly exposureForecastReader: FixtureExposureForecastReader;
  readonly confirmedPublicReadbackReader: FixtureConfirmedPublicReadbackReader;
}

export interface ProductionFixtureReadersInput {
  readonly plan: ReviewedFixturePlan;
  readonly runtimeConfig: RuntimeConfig;
  readonly tokenBudgetAuthorizationId: string | undefined;
  readonly requiredCapabilities?: readonly ProductionFixtureReaderCapability[];
  readonly injectGateway: (
    method: "GET" | "POST",
    url: string,
    payload?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal
  ) => Promise<FixtureReaderRouteResponse>;
}

interface TokenAuthorizationFacts {
  readonly authorization: TokenBudgetAuthorization;
  readonly expiresAt: string;
  readonly exposure: FixtureExposure;
}

interface FixtureExposure {
  readonly valueRaw: string;
  readonly newAllowanceRaw: string;
  readonly feeReserveRaw: string;
}

export const PRODUCTION_FIXTURE_READER_CAPABILITIES = [
  "readiness",
  "exposureForecast",
  "confirmedPublicReadback"
] as const;
export type ProductionFixtureReaderCapability =
  (typeof PRODUCTION_FIXTURE_READER_CAPABILITIES)[number];

// Provider clocks may lead the request-start clock by a small bounded amount,
// but a quote materially ahead of the response observation is untrusted.
export const PRODUCTION_NFT_SEED_QUOTE_MAX_CLOCK_SKEW_MS = 5_000;

export class ProductionFixtureReaderConfigurationError extends Error {
  readonly blockerCode = "ENDPOINT" as const;

  constructor(readonly missingCapabilities: readonly ProductionFixtureReaderCapability[]) {
    super("Fixture production reader configuration is incomplete");
    this.name = "ProductionFixtureReaderConfigurationError";
  }
}

export function createProductionFixtureReaders(
  input: ProductionFixtureReadersInput
): ProductionFixtureReaders {
  assertProductionReaderConfiguration(input);
  const budgetAuthorizer = new FileTokenBudgetAuthorizationAdapter(
    input.runtimeConfig.tokenBudgetAuthorization
  );
  const feeFactReader = new FileFixtureFeeFactAdapter(input.runtimeConfig.fixtureFeeFacts);

  const readTokenAuthorizationFacts = async (
    step: FixturePlanStep,
    checkedAt: string
  ): Promise<TokenAuthorizationFacts> => {
    const wallet = input.plan.wallets[step.walletRole];
    const authorization = await budgetAuthorizer.getAuthorization({
      ownerNyxUserId: wallet.ownerNyxUserId,
      walletId: wallet.walletId,
      authorizationId: input.tokenBudgetAuthorizationId!
    });
    if (
      authorization === undefined || authorization.status !== "APPROVED" ||
      authorization.contractSetHash !== input.plan.contractSetHashes.AELF ||
      Date.parse(authorization.expiresAt) <= Date.parse(checkedAt)
    ) {
      throw new Error("Fixture production Token budget authorization drifted or expired");
    }
    return Object.freeze({
      authorization,
      expiresAt: earliestTimestamp(step.expiresAt, authorization.expiresAt),
      exposure: Object.freeze({
        valueRaw: "0",
        newAllowanceRaw: decimalToRaw(authorization.paymentAmount, 8),
        feeReserveRaw: decimalSumToRaw([authorization.expectedFee, authorization.reserve], 8)
      })
    });
  };

  const readRootFacts = async (
    step: FixturePlanStep,
    checkedAt: string,
    signal: AbortSignal
  ) => {
    requireProductionReaderConfig(input.runtimeConfig, input.tokenBudgetAuthorizationId);
    const [quoteResponse, authorized] = await Promise.all([
      input.injectGateway(
        "GET",
        `/tokens/seeds/quote?${new URLSearchParams({ symbol: input.plan.symbolFallbacks.ft[0] }).toString()}`,
        undefined,
        signal
      ),
      readTokenAuthorizationFacts(step, checkedAt)
    ]);
    if (!routeSucceeded(quoteResponse)) throw new Error("Fixture production Token quote is unavailable");
    const quote = quoteResponse.body;
    const authorization = authorized.authorization;
    if (
      authorization === undefined || authorization.status !== "APPROVED" ||
      quote.symbol !== input.plan.symbolFallbacks.ft[0] || quote.status !== "AVAILABLE" ||
      quote.priceSymbol !== "ELF" || typeof quote.priceAmount !== "string" ||
      quote.quoteId !== authorization.quoteId ||
      quote.contractSetHash !== authorization.contractSetHash ||
      quote.contractSetHash !== input.plan.contractSetHashes.AELF ||
      typeof quote.quotedAt !== "string" || typeof quote.expiresAt !== "string"
    ) {
      throw new Error("Fixture production Token quote or budget authorization drifted");
    }
    const quoteExpiresAt = requiredReaderTimestamp(quote.expiresAt, "Token quote expiry");
    if (Date.parse(quoteExpiresAt) <= Date.parse(checkedAt)) {
      throw new Error("Fixture production Token quote or budget authorization expired");
    }
    // The provider quote clock is checked above on every read, but its
    // generated deadline is not a stable identity for first/final readiness
    // comparison. Expose only the reviewed step/authorization execution window.
    const expiresAt = earliestTimestamp(step.expiresAt, authorized.expiresAt);
    const exposure = authorized.exposure;
    const kind = step.stepId === "FT-SEED-PURCHASE"
      ? "FT-SEED-PURCHASE" as const
      : "FT-SEED-PAYMENT-APPROVE" as const;
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind,
      symbol: quote.symbol,
      quoteId: quote.quoteId,
      maximumPayment: authorization.paymentAmount,
      tokenBudget: {
        authorizationId: authorization.authorizationId,
        approvedCap: authorization.approvedCap,
        projectedExposure: authorization.projectedExposure,
        expectedFee: authorization.expectedFee,
        reserve: authorization.reserve,
        expectedPrerequisiteCount: authorization.expectedPrerequisiteCount,
        expiresAt: authorization.expiresAt
      }
    }, kind);
    return { quote, authorization, expiresAt, exposure, prepareFacts };
  };

  const readinessReader: FixtureReadinessReader = Object.freeze({
    async read(
      context: Parameters<FixtureReadinessReader["read"]>[0]
    ): Promise<FixtureReadinessFacts> {
      if (context.step.stepId !== "FT-SEED-PAYMENT-APPROVE") {
        return await readProductionSuccessorReadiness(
          input,
          context,
          readRootFacts,
          readTokenAuthorizationFacts,
          feeFactReader
        );
      }
      const wallet = context.plan.wallets[context.step.walletRole];
      const query = new URLSearchParams({
        address: wallet.address,
        symbol: "ELF",
        chainId: context.step.chainId
      });
      const [posture, balance, rootFacts, feeFact] = await Promise.all([
        input.injectGateway("GET", "/admin/operator-readiness", undefined, context.signal),
        input.injectGateway("GET", `/balances?${query.toString()}`, undefined, context.signal),
        readRootFacts(context.step, context.checkedAt, context.signal),
        feeFactReader.read(context)
      ]);
      if (feeFact.feeReserveRaw !== rootFacts.exposure.feeReserveRaw) {
        throw new Error("Fixture production Token fee reserve drifted from the external fee fact");
      }
      const exposure = Object.freeze({
        valueRaw: rootFacts.exposure.valueRaw,
        newAllowanceRaw: rootFacts.exposure.newAllowanceRaw,
        feeReserveRaw: feeFact.feeReserveRaw
      });
      const balanceRaw = typeof balance.body.rawAmount === "string" ? balance.body.rawAmount : "0";
      const observedAddress = typeof balance.body.address === "string" ? balance.body.address : "";
      const identityMatches = walletIdentityMatches(observedAddress, wallet.address, context.step.chainId);
      const endpointReady = routeSucceeded(posture) && routeSucceeded(balance);
      const totalExposure = BigInt(exposure.valueRaw) +
        BigInt(exposure.newAllowanceRaw) + BigInt(exposure.feeReserveRaw);
      return Object.freeze({
        stepId: context.step.stepId,
        chainId: context.step.chainId,
        domain: context.step.domain,
        walletRole: context.step.walletRole,
        walletAddress: wallet.address,
        ownerNyxUserId: wallet.ownerNyxUserId,
        observedAt: context.checkedAt,
        expiresAt: earliestTimestamp(rootFacts.expiresAt, feeFact.expiresAt),
        contractSetHash: String(rootFacts.quote.contractSetHash),
        descriptorHash: context.plan.descriptorHashes[context.step.domain],
        predecessorBindings: Object.freeze([...context.predecessorProjection]),
        ...exposure,
        endpointReady,
        walletAccessible: routeSucceeded(balance),
        identityMatches,
        symbolMatches: rootFacts.quote.symbol === context.plan.symbolFallbacks.ft[0],
        quoteCurrent: true,
        feeCurrent: true,
        authorityMatches: true,
        syncConfirmed: true,
        allowanceExact: true,
        listingMatches: true,
        transactionClear: true,
        activeWindow: true,
        balanceSufficient: isRaw(balanceRaw) && BigInt(balanceRaw) >= totalExposure,
        publicNodeConfirmed: routeSucceeded(balance),
        observedStateDigest: fixtureDigest({
          chainId: context.step.chainId,
          walletAddress: observedAddress,
          balanceRaw,
          quote: stableTokenQuoteIdentity(rootFacts.quote),
          authorizationId: rootFacts.authorization.authorizationId
        }),
        prepareFacts: rootFacts.prepareFacts
      });
    }
  });

  const exposureForecastReader: FixtureExposureForecastReader = Object.freeze({
    async read(
      context: Parameters<FixtureExposureForecastReader["read"]>[0]
    ): Promise<FixtureExposureForecastFacts> {
      requireProductionReaderConfig(input.runtimeConfig, input.tokenBudgetAuthorizationId);
      let exposure: {
        readonly valueRaw: string;
        readonly newAllowanceRaw: string;
        readonly feeReserveRaw: string;
      };
      let expiresAt = context.step.expiresAt;
      const feeFact = await feeFactReader.read(context);
      if (
        context.step.stepId === "FT-SEED-PAYMENT-APPROVE" ||
        context.step.stepId === "FT-SEED-PURCHASE"
      ) {
        const authorized = (await readRootFacts(
          context.step,
          context.checkedAt,
          context.signal
        )).exposure;
        exposure = context.step.stepId === "FT-SEED-PAYMENT-APPROVE"
          ? authorized
          : Object.freeze({
              valueRaw: authorized.newAllowanceRaw,
              newAllowanceRaw: "0",
              feeReserveRaw: authorized.feeReserveRaw
            });
        if (feeFact.feeReserveRaw !== exposure.feeReserveRaw) {
          throw new Error("Fixture production Token fee reserve drifted from the external fee fact");
        }
        exposure = Object.freeze({ ...exposure, feeReserveRaw: feeFact.feeReserveRaw });
      } else if (
        context.step.stepId === "NFT-SEED-PAYMENT-APPROVE" ||
        context.step.stepId === "NFT-SEED-PURCHASE"
      ) {
        const seed = await readProductionNftSeedFacts(input, context);
        exposure = Object.freeze({ ...seed.exposure, feeReserveRaw: feeFact.feeReserveRaw });
        expiresAt = earliestTimestamp(expiresAt, seed.expiresAt);
      } else {
        exposure = forecastFixtureExposure(context.plan, context.step, feeFact.feeReserveRaw);
      }
      expiresAt = earliestTimestamp(expiresAt, feeFact.expiresAt);
      return Object.freeze({
        stepId: context.step.stepId,
        chainId: context.step.chainId,
        observedAt: context.checkedAt,
        expiresAt,
        ...exposure
      });
    }
  });

  const confirmedPublicReadbackReader = createProductionFixtureConfirmedPublicReadbackReader(input);

  return Object.freeze({ readinessReader, exposureForecastReader, confirmedPublicReadbackReader });
}

async function readProductionSuccessorReadiness(
  input: ProductionFixtureReadersInput,
  context: Parameters<FixtureReadinessReader["read"]>[0],
  readRootFacts: (
    step: FixturePlanStep,
    checkedAt: string,
    signal: AbortSignal
  ) => Promise<{
    readonly expiresAt: string;
    readonly exposure: {
      readonly valueRaw: string;
      readonly newAllowanceRaw: string;
      readonly feeReserveRaw: string;
    };
    readonly prepareFacts: FixtureFreshPrepareFacts;
  }>,
  readTokenAuthorizationFacts: (
    step: FixturePlanStep,
    checkedAt: string
  ) => Promise<TokenAuthorizationFacts>,
  feeFactReader: FixtureFeeFactReader
): Promise<FixtureReadinessFacts> {
  const predecessorFacts = context.predecessorPublicFacts;
  if (
    predecessorFacts.length !== context.step.predecessorStepIds.length ||
    predecessorFacts.length !== context.predecessorProjection.length
  ) {
    throw new Error("Fixture production successor readiness requires confirmed predecessor public facts");
  }
  const verifiedStateDigests = await Promise.all(predecessorFacts.map(async (fact, index) => {
    const binding = context.predecessorProjection[index];
    if (
      binding === undefined || fact.stepId !== binding.stepId ||
      fact.effectDigest !== binding.effectDigest || fact.observedStateDigest !== binding.stateDigest
    ) {
      throw new Error("Fixture production predecessor public fact binding drifted");
    }
    return await verifyProductionFixturePredecessorPublicFact(
      input,
      fact as ProductionFixturePredecessorPublicFact,
      context.signal
    );
  }));
  const wallet = context.plan.wallets[context.step.walletRole];
  const balanceQuery = new URLSearchParams({
    address: wallet.address,
    symbol: "ELF",
    chainId: context.step.chainId
  });
  const [posture, balance, prepared, feeFact, tokenAuthorization] = await Promise.all([
    input.injectGateway("GET", "/admin/operator-readiness", undefined, context.signal),
    input.injectGateway("GET", `/balances?${balanceQuery.toString()}`, undefined, context.signal),
    readProductionSuccessorPrepareFacts(input, context, readRootFacts),
    feeFactReader.read(context),
    context.step.stepId === "FT-SEED-PURCHASE"
      ? readTokenAuthorizationFacts(context.step, context.checkedAt)
      : Promise.resolve(undefined)
  ]);
  const observedAddress = typeof balance.body.address === "string" ? balance.body.address : "";
  const balanceRaw = typeof balance.body.rawAmount === "string" ? balance.body.rawAmount : "0";
  let exposure: FixtureExposure;
  if (tokenAuthorization !== undefined) {
    if (tokenAuthorization.exposure.feeReserveRaw !== feeFact.feeReserveRaw) {
      throw new Error("Fixture production Token fee reserve drifted from the external fee fact");
    }
    exposure = Object.freeze({
      valueRaw: tokenAuthorization.exposure.newAllowanceRaw,
      newAllowanceRaw: "0",
      feeReserveRaw: feeFact.feeReserveRaw
    });
  } else if (
    context.step.stepId === "NFT-SEED-PAYMENT-APPROVE" ||
    context.step.stepId === "NFT-SEED-PURCHASE"
  ) {
    exposure = Object.freeze({ ...prepared.exposure, feeReserveRaw: feeFact.feeReserveRaw });
  } else {
    exposure = forecastFixtureExposure(context.plan, context.step, feeFact.feeReserveRaw);
  }
  const totalExposure = BigInt(exposure.valueRaw) + BigInt(exposure.newAllowanceRaw) +
    BigInt(exposure.feeReserveRaw);
  const endpointReady = routeSucceeded(posture) && routeSucceeded(balance);
  return Object.freeze({
    stepId: context.step.stepId,
    chainId: context.step.chainId,
    domain: context.step.domain,
    walletRole: context.step.walletRole,
    walletAddress: wallet.address,
    ownerNyxUserId: wallet.ownerNyxUserId,
    observedAt: context.checkedAt,
    expiresAt: earliestTimestamp(
      prepared.expiresAt,
      feeFact.expiresAt,
      ...(tokenAuthorization === undefined ? [] : [tokenAuthorization.expiresAt])
    ),
    contractSetHash: context.plan.contractSetHashes[context.step.chainId],
    descriptorHash: context.plan.descriptorHashes[context.step.domain],
    predecessorBindings: Object.freeze([...context.predecessorProjection]),
    ...exposure,
    endpointReady,
    walletAccessible: routeSucceeded(balance),
    identityMatches: walletIdentityMatches(observedAddress, wallet.address, context.step.chainId),
    symbolMatches: true,
    quoteCurrent: true,
    feeCurrent: true,
    authorityMatches: true,
    syncConfirmed: true,
    allowanceExact: true,
    listingMatches: prepared.listingMatches ?? true,
    transactionClear: true,
    activeWindow: prepared.activeWindow ?? true,
    balanceSufficient: isRaw(balanceRaw) && BigInt(balanceRaw) >= totalExposure,
    publicNodeConfirmed: endpointReady,
    observedStateDigest: fixtureDigest({
      stepId: context.step.stepId,
      balanceRaw,
      predecessorFacts,
      verifiedStateDigests,
      listingObservation: prepared.listingObservation,
      prepareFacts: prepared.prepareFacts
    }),
    prepareFacts: prepared.prepareFacts
  });
}

async function readProductionSuccessorPrepareFacts(
  input: ProductionFixtureReadersInput,
  context: Parameters<FixtureReadinessReader["read"]>[0],
  readRootFacts: (
    step: FixturePlanStep,
    checkedAt: string,
    signal: AbortSignal
  ) => Promise<{
    readonly expiresAt: string;
    readonly exposure: {
      readonly valueRaw: string;
      readonly newAllowanceRaw: string;
      readonly feeReserveRaw: string;
    };
    readonly prepareFacts: FixtureFreshPrepareFacts;
  }>
): Promise<{
  readonly expiresAt: string;
  readonly exposure: {
    readonly valueRaw: string;
    readonly newAllowanceRaw: string;
    readonly feeReserveRaw: string;
  };
  readonly prepareFacts: FixtureFreshPrepareFacts;
  readonly listingMatches?: boolean;
  readonly activeWindow?: boolean;
  readonly listingObservation?: Readonly<Record<string, unknown>>;
}> {
  const stepId = context.step.stepId as FixtureStepId;
  const zeroExposure = Object.freeze({ valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "0" });
  if (stepId === "FT-SEED-PURCHASE") {
    const embedded = context.predecessorPublicFacts[0] as unknown as {
      readonly prepareFacts?: Readonly<Record<string, unknown>>;
    };
    if (embedded.prepareFacts !== undefined) {
      const prepareFacts = parseFixtureFreshPrepareFacts({
        ...embedded.prepareFacts,
        kind: stepId
      }, stepId);
      return { expiresAt: context.step.expiresAt, exposure: zeroExposure, prepareFacts };
    }
    const root = await readRootFacts(context.step, context.checkedAt, context.signal);
    return {
      expiresAt: root.expiresAt,
      exposure: Object.freeze({
        valueRaw: root.exposure.newAllowanceRaw,
        newAllowanceRaw: "0",
        feeReserveRaw: root.exposure.feeReserveRaw
      }),
      prepareFacts: root.prepareFacts
    };
  }
  if (["FT-SEED-APPROVE", "FT-CREATE", "FT-ISSUE", "DAO-CREATE", "NFT-RETURN"].includes(stepId)) {
    return {
      expiresAt: context.step.expiresAt,
      exposure: zeroExposure,
      prepareFacts: parseFixtureFreshPrepareFacts({ kind: stepId }, stepId)
    };
  }
  const predecessor = context.predecessorPublicFacts[0];
  if (predecessor === undefined) {
    throw new Error("Fixture production successor prepare facts require a predecessor");
  }
  if (stepId === "DAO-PROPOSAL") {
    const daoId = requiredReaderText(predecessor.publicId, "predecessor DAO identity");
    const contracts = input.runtimeConfig.domainProviders.tomorrowDao.chains.tDVV.contracts;
    if (contracts === undefined) throw new Error("Fixture production DAO contracts are unavailable");
    const response = await input.injectGateway("POST", "/contracts/view", {
      chainId: "tDVV",
      contractAddress: contracts.dao,
      methodName: "GetDAOInfo",
      params: { daoId }
    }, context.signal);
    const dao = routeBodyResult(response, "DAO info");
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind: stepId,
      daoId,
      schemeAddress: requiredReaderText(dao.schemeAddress ?? dao.proposalSchemeAddress, "DAO scheme"),
      voteSchemeId: requiredReaderDigest(dao.voteSchemeId, "DAO vote scheme"),
      activeTimePeriod: requiredReaderRaw(dao.activeTimePeriod ?? "3600", "DAO active period"),
      activeStartTime: requiredReaderRaw(dao.activeStartTime ?? "0", "DAO active start"),
      activeEndTime: requiredReaderRaw(dao.activeEndTime ?? "0", "DAO active end"),
      daoContract: contracts.dao,
      proposalToken: requiredReaderDigest(dao.proposalToken, "DAO proposal token")
    }, stepId);
    return { expiresAt: context.step.expiresAt, exposure: zeroExposure, prepareFacts };
  }
  if (stepId === "DAO-VOTE") {
    const proposalId = requiredReaderDigest(predecessor.publicId, "predecessor proposal identity");
    const response = await input.injectGateway(
      "GET",
      `/dao/network/proposals/${encodeURIComponent(proposalId)}?chainId=tDVV`,
      undefined,
      context.signal
    );
    if (!routeSucceeded(response)) throw new Error("Fixture production proposal is unavailable");
    const proposal = fixtureRecord(response.body.proposal, "proposal");
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind: stepId,
      daoId: requiredReaderDigest(proposal.daoId, "proposal DAO identity"),
      votingItemId: requiredReaderDigest(proposal.votingItemId ?? proposalId, "proposal voting item"),
      votingToken: requiredReaderText(proposal.votingToken ?? proposal.token, "proposal voting token")
    }, stepId);
    return { expiresAt: context.step.expiresAt, exposure: zeroExposure, prepareFacts };
  }
  if (stepId === "NFT-SEED-PAYMENT-APPROVE" || stepId === "NFT-SEED-PURCHASE") {
    return await readProductionNftSeedFacts(input, context);
  }
  if (stepId === "NFT-COLLECTION-APPROVE" || stepId === "NFT-COLLECTION-CREATE") {
    const symbol = requiredReaderText(predecessor.symbol, "predecessor collection symbol");
    const contracts = input.runtimeConfig.domainProviders.eforest.chains.tDVV.contracts;
    if (contracts === undefined) throw new Error("Fixture production NFT contracts are unavailable");
    const response = await input.injectGateway("POST", "/contracts/view", {
      chainId: "tDVV",
      contractAddress: contracts.multiToken,
      methodName: "GetTokenInfo",
      params: { symbol }
    }, context.signal);
    const token = routeBodyResult(response, "NFT SEED token info");
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind: stepId,
      seedSymbol: requiredReaderText(token.seedSymbol, "NFT SEED symbol"),
      maxFee: requiredReaderText(token.maxFee ?? "0.1", "NFT collection max fee")
    }, stepId);
    return { expiresAt: context.step.expiresAt, exposure: zeroExposure, prepareFacts };
  }
  if (stepId === "NFT-ITEM-CREATE") {
    const collectionSymbol = requiredReaderText(predecessor.symbol, "predecessor collection symbol");
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind: stepId,
      symbol: `${collectionSymbol.slice(0, -1)}1`,
      maxFee: "0.1"
    }, stepId);
    return { expiresAt: context.step.expiresAt, exposure: zeroExposure, prepareFacts };
  }
  if (stepId === "NFT-LIST-APPROVE" || stepId === "NFT-LIST") {
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind: stepId,
      paymentAmount: "0.001",
      listingDurationSeconds: 3600
    }, stepId);
    return { expiresAt: context.step.expiresAt, exposure: zeroExposure, prepareFacts };
  }
  if (stepId === "NFT-BUY-APPROVE" || stepId === "NFT-BUY") {
    return await readNftPurchaseListingFacts(input, context, stepId, zeroExposure);
  }
  throw new Error("Fixture production successor prepare facts are outside the closed catalog");
}

async function readProductionNftSeedFacts(
  input: ProductionFixtureReadersInput,
  context: Pick<
    Parameters<FixtureReadinessReader["read"]>[0],
    "plan" | "step" | "checkedAt" | "signal"
  >
): Promise<{
  readonly expiresAt: string;
  readonly exposure: FixtureExposure;
  readonly prepareFacts: FixtureFreshPrepareFacts;
}> {
  const stepId = context.step.stepId;
  if (stepId !== "NFT-SEED-PAYMENT-APPROVE" && stepId !== "NFT-SEED-PURCHASE") {
    throw new Error("Fixture production NFT SEED quote requested for an invalid step");
  }
  const checkedAt = requiredReaderTimestamp(context.checkedAt, "NFT SEED readiness check");
  const checkedAtMs = Date.parse(checkedAt);
  const requestStartedAt = performance.now();
  const symbol = context.plan.symbolFallbacks.nftCollection[0];
  const response = await input.injectGateway(
    "GET",
    `/nfts/collections/seed-quotes/${encodeURIComponent(symbol)}?chainId=AELF`,
    undefined,
    context.signal
  );
  if (!routeSucceeded(response)) throw new Error("Fixture production NFT SEED quote is unavailable");
  const quote = fixtureRecord(response.body.quote ?? response.body, "NFT SEED quote");
  const price = requiredReaderText(quote.price, "NFT SEED price");
  const priceRaw = requiredReaderRaw(quote.priceRaw, "NFT SEED atomic price");
  const quotedAt = requiredReaderTimestamp(quote.quotedAt, "NFT SEED quote time");
  const expiresAt = requiredReaderTimestamp(quote.expiresAt, "NFT SEED quote expiry");
  const responseObservedAtMs = responseObservationTimestamp(
    checkedAtMs,
    requestStartedAt,
    performance.now()
  );
  const quotedAtMs = Date.parse(quotedAt);
  const expiresAtMs = Date.parse(expiresAt);
  if (
    decimalToRaw(price, 8) !== priceRaw ||
    quotedAtMs > responseObservedAtMs + PRODUCTION_NFT_SEED_QUOTE_MAX_CLOCK_SKEW_MS ||
    expiresAtMs <= responseObservedAtMs
  ) {
    throw new Error("Fixture production NFT SEED quote drifted or expired");
  }
  const prepareFacts = parseFixtureFreshPrepareFacts({
    kind: stepId,
    symbol,
    maxPrice: price,
    quoteDigest: requiredReaderDigest(quote.quoteDigest, "NFT SEED quote digest"),
    issuedQuote: quote
  }, stepId);
  const exposure = stepId === "NFT-SEED-PAYMENT-APPROVE"
    ? Object.freeze({ valueRaw: "0", newAllowanceRaw: priceRaw, feeReserveRaw: "0" })
    : Object.freeze({ valueRaw: priceRaw, newAllowanceRaw: "0", feeReserveRaw: "0" });
  // Quote expiry is checked against the response observation above. The
  // runner compares this field across adjacent reads, so keep the reviewed
  // plan window stable while retaining the per-read quote freshness guard.
  return Object.freeze({
    expiresAt: context.step.expiresAt,
    exposure,
    prepareFacts
  });
}

async function readNftPurchaseListingFacts(
  input: ProductionFixtureReadersInput,
  context: Parameters<FixtureReadinessReader["read"]>[0],
  stepId: "NFT-BUY-APPROVE" | "NFT-BUY",
  exposure: { readonly valueRaw: string; readonly newAllowanceRaw: string; readonly feeReserveRaw: string }
): Promise<{
  readonly expiresAt: string;
  readonly exposure: typeof exposure;
  readonly prepareFacts: FixtureFreshPrepareFacts;
  readonly listingMatches: boolean;
  readonly activeWindow: boolean;
  readonly listingObservation: Readonly<Record<string, unknown>>;
}> {
  const collectionSymbol = context.plan.symbolFallbacks.nftCollection[0];
  const symbol = `${collectionSymbol.slice(0, -1)}1`;
  const owner = context.plan.wallets.seller.address;
  const contracts = input.runtimeConfig.domainProviders.eforest.chains.tDVV.contracts;
  if (contracts === undefined) throw new Error("Fixture production NFT contracts are unavailable");
  const readTokenInfo = async (tokenSymbol: string) => await input.injectGateway(
    "POST",
    "/contracts/view",
    {
      chainId: "tDVV",
      contractAddress: contracts.multiToken,
      methodName: "GetTokenInfo",
      params: { symbol: tokenSymbol }
    },
    context.signal
  );
  const [providerResponse, chainListings, itemTokenResponse, paymentTokenResponse] = await Promise.all([
    input.injectGateway(
      "GET",
      `/nfts/items/${encodeURIComponent(symbol)}/market?chainId=tDVV`,
      undefined,
      context.signal
    ),
    readProductionNftListingComposite(input, {
      chainId: "tDVV",
      symbol,
      owner,
      signal: context.signal
    }),
    readTokenInfo(symbol),
    readTokenInfo(context.plan.assets.nft.priceSymbol)
  ]);
  if (!routeSucceeded(providerResponse)) {
    throw new Error("Fixture production NFT provider listing is unavailable");
  }
  const provider = fixtureRecord(providerResponse.body.market, "NFT provider listing");
  const listingId = requiredReaderText(provider.listingId, "NFT provider listing ID");
  const providerSymbol = requiredReaderText(provider.symbol, "NFT provider listing symbol");
  const providerSeller = requiredReaderText(provider.seller, "NFT provider listing seller");
  const providerQuantity = requiredReaderRaw(provider.quantity, "NFT provider listing quantity");
  const providerPaymentSymbol = requiredReaderText(
    provider.paymentSymbol,
    "NFT provider listing payment symbol"
  );
  const providerPriceRaw = requiredReaderRaw(provider.priceRaw, "NFT provider listing atomic price");
  const itemToken = routeBodyResult(itemTokenResponse, "NFT item token info");
  const paymentToken = routeBodyResult(paymentTokenResponse, "NFT payment token info");
  const itemTokenSymbol = requiredReaderText(itemToken.symbol, "NFT item token symbol");
  const paymentTokenSymbol = requiredReaderText(paymentToken.symbol, "NFT payment token symbol");
  const itemDecimals = requiredReaderInteger(itemToken.decimals, "NFT item token decimals", 0, 18);
  const paymentDecimals = requiredReaderInteger(paymentToken.decimals, "NFT payment token decimals", 0, 18);
  const expectedPaymentDecimals = 8;
  const expectedMaxPayment = rawToDecimal(context.plan.assets.nft.priceRaw, expectedPaymentDecimals);
  const chainListing = chainListings.length === 1 ? chainListings[0] : undefined;
  let chainExpiresAt = context.step.expiresAt;
  let chainWindowActive = false;
  let chainFieldsMatch = false;
  if (chainListing !== undefined) {
    const chainPrice = fixtureRecord(chainListing.price, "NFT chain listing price");
    const chainWindow = readNftListingWindow(chainListing.duration, context.checkedAt);
    chainExpiresAt = chainWindow.expiresAt;
    chainWindowActive = chainWindow.active;
    chainFieldsMatch = chainListing.symbol === symbol &&
      typeof chainListing.owner === "string" && walletIdentityMatches(chainListing.owner, owner, "tDVV") &&
      requiredReaderRaw(chainListing.quantity, "NFT chain listing quantity") === context.plan.assets.nft.tradeQuantity &&
      chainPrice.symbol === context.plan.assets.nft.priceSymbol &&
      requiredReaderRaw(chainPrice.amount, "NFT chain listing price") === context.plan.assets.nft.priceRaw;
  }
  const expectedApprovedListingId = stepId === "NFT-BUY"
    ? context.predecessorPublicFacts[0]?.listingId
    : undefined;
  const providerMatches = provider.chainId === context.step.chainId &&
    providerSymbol === symbol && walletIdentityMatches(providerSeller, owner, context.step.chainId) &&
    providerQuantity === context.plan.assets.nft.tradeQuantity &&
    providerPaymentSymbol === context.plan.assets.nft.priceSymbol &&
    providerPriceRaw === context.plan.assets.nft.priceRaw &&
    (stepId !== "NFT-BUY" || expectedApprovedListingId === listingId);
  const tokenDecimalsMatch = itemTokenSymbol === symbol &&
    itemDecimals === context.plan.assets.nft.decimals &&
    paymentTokenSymbol === context.plan.assets.nft.priceSymbol &&
    paymentDecimals === expectedPaymentDecimals;
  const listingMatches = chainListings.length === 1 && chainFieldsMatch && providerMatches && tokenDecimalsMatch;
  const activeWindow = chainWindowActive;
  const prepareFacts = parseFixtureFreshPrepareFacts({
    kind: stepId,
    listingId,
    maxPayment: expectedMaxPayment
  }, stepId);
  return {
    expiresAt: earliestTimestamp(context.step.expiresAt, chainExpiresAt),
    exposure,
    prepareFacts,
    listingMatches,
    activeWindow,
    listingObservation: Object.freeze({
      provider,
      chainListings,
      tokenInfo: Object.freeze({ item: itemToken, payment: paymentToken }),
      expectedApprovedListingId: expectedApprovedListingId ?? null
    })
  };
}

function readNftListingWindow(
  value: unknown,
  checkedAt: string
): { readonly startTime: string; readonly expiresAt: string; readonly active: boolean } {
  const duration = fixtureRecord(value, "NFT chain listing duration");
  const startTime = requiredProtobufTimestamp(duration.startTime, "NFT chain listing start");
  const publicTime = requiredProtobufTimestamp(duration.publicTime, "NFT chain listing public time");
  const durationMinutes = requiredReaderInteger(
    duration.durationMinutes,
    "NFT chain listing duration minutes",
    1,
    525_600
  );
  const start = Date.parse(startTime);
  const visible = Date.parse(publicTime);
  const expires = start + durationMinutes * 60_000;
  if (!Number.isSafeInteger(expires) || visible < start || visible >= expires) {
    throw new Error("Fixture production NFT chain listing window is invalid");
  }
  const expiresAt = requiredReaderTimestampFromMilliseconds(
    expires,
    "NFT chain listing expiry"
  );
  const checked = Date.parse(checkedAt);
  return {
    startTime,
    expiresAt,
    active: checked >= visible && checked < expires
  };
}

function routeBodyResult(response: FixtureReaderRouteResponse, label: string): Record<string, unknown> {
  if (!routeSucceeded(response)) throw new Error(`Fixture production ${label} is unavailable`);
  return fixtureRecord(response.body.result, label);
}

function requiredReaderText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) {
    throw new Error(`Fixture production ${label} is invalid`);
  }
  return value;
}

function requiredReaderDigest(value: unknown, label: string): string {
  const text = requiredReaderText(value, label);
  if (!/^[A-Fa-f0-9]{64}$/u.test(text)) throw new Error(`Fixture production ${label} is invalid`);
  return text.toLowerCase();
}

function requiredReaderRaw(value: unknown, label: string): string {
  const text = requiredReaderText(value, label);
  if (!isRaw(text)) throw new Error(`Fixture production ${label} is invalid`);
  return text;
}

function requiredReaderTimestamp(value: unknown, label: string): string {
  const text = requiredReaderText(value, label);
  const timestamp = Date.parse(text);
  return requiredReaderTimestampFromMilliseconds(timestamp, label);
}

function requiredReaderInteger(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number
): number {
  const candidate = typeof value === "number"
    ? value
    : typeof value === "string" && /^(0|[1-9][0-9]*)$/u.test(value)
      ? Number(value)
      : Number.NaN;
  if (!Number.isSafeInteger(candidate) || candidate < minimum || candidate > maximum) {
    throw new Error(`Fixture production ${label} is invalid`);
  }
  return candidate;
}

function requiredProtobufTimestamp(value: unknown, label: string): string {
  const timestamp = fixtureRecord(value, label);
  const seconds = requiredReaderInteger(timestamp.seconds, `${label} seconds`, 0, 8_640_000_000_000);
  const nanos = requiredReaderInteger(timestamp.nanos ?? 0, `${label} nanos`, 0, 999_999_999);
  const milliseconds = seconds * 1_000 + Math.floor(nanos / 1_000_000);
  return requiredReaderTimestampFromMilliseconds(milliseconds, label);
}

function requiredReaderTimestampFromMilliseconds(value: number, label: string): string {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Fixture production ${label} is invalid`);
  }
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new Error(`Fixture production ${label} is invalid`);
  }
  return timestamp.toISOString();
}

function responseObservationTimestamp(
  checkedAtMs: number,
  requestStartedAt: number,
  responseObservedAt: number
): number {
  const elapsedMs = responseObservedAt - requestStartedAt;
  if (
    !Number.isSafeInteger(checkedAtMs) ||
    !Number.isFinite(requestStartedAt) ||
    !Number.isFinite(responseObservedAt) ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0
  ) {
    throw new Error("Fixture production NFT SEED quote clock is invalid");
  }
  const observedAtMs = checkedAtMs + Math.ceil(elapsedMs);
  if (!Number.isSafeInteger(observedAtMs)) {
    throw new Error("Fixture production NFT SEED quote clock is invalid");
  }
  return observedAtMs;
}

export function productionFixtureReaderHeaders(
  config: RuntimeConfig,
  plan: ReviewedFixturePlan,
  environment: Record<string, string | undefined>
): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.gateway.gatewayBearerToken}`,
    accept: "application/json"
  };
  if (config.identity.mode === "trusted_headers") {
    headers["x-nyxid-user-id"] = plan.wallets.seller.ownerNyxUserId;
    headers["x-nyxid-scopes"] = "gateway:admin";
    headers["x-nyxid-user-roles"] = "admin";
    return headers;
  }
  const identityToken = environment.FIXTURE_CLOSURE_NYXID_IDENTITY_TOKEN;
  const delegationToken = environment.FIXTURE_CLOSURE_NYXID_DELEGATION_TOKEN;
  if (identityToken === undefined || delegationToken === undefined) {
    throw new Error("Fixture production reader requires verified identity credentials");
  }
  headers["x-nyxid-identity-token"] = identityToken;
  headers["x-nyxid-delegation-token"] = delegationToken;
  return headers;
}

export async function injectFixtureReaderRoute(
  app: FastifyInstance,
  headers: Readonly<Record<string, string>>,
  method: "GET" | "POST",
  url: string,
  payload?: Readonly<Record<string, unknown>>,
  signal?: AbortSignal
): Promise<FixtureReaderRouteResponse> {
  throwIfAborted(signal);
  const response = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload })
  });
  throwIfAborted(signal);
  let body: unknown;
  try {
    body = response.json() as unknown;
  } catch {
    throw new Error("Fixture production reader received a non-JSON Gateway response");
  }
  return Object.freeze({
    statusCode: response.statusCode,
    body: fixtureRecord(body, "Gateway response")
  });
}

function requireProductionReaderConfig(
  config: RuntimeConfig,
  tokenBudgetAuthorizationId: string | undefined
): void {
  const token = config.domainProviders.eforest.token;
  if (
    tokenBudgetAuthorizationId === undefined ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(tokenBudgetAuthorizationId) ||
    config.fixtureFeeFacts.filePath === undefined ||
    token?.quoteEnabled !== true || token.contractSet === undefined ||
    token.chains.AELF.contracts === undefined || token.chains.tDVV.contracts === undefined
  ) {
    throw new Error("Fixture production public reader configuration is incomplete");
  }
}

function assertProductionReaderConfiguration(input: ProductionFixtureReadersInput): void {
  const requiredCapabilities = input.requiredCapabilities ?? PRODUCTION_FIXTURE_READER_CAPABILITIES;
  const missingCapabilities: ProductionFixtureReaderCapability[] = [];
  const token = input.runtimeConfig.domainProviders.eforest.token;
  const tokenSourceReady =
    input.tokenBudgetAuthorizationId !== undefined &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(input.tokenBudgetAuthorizationId) &&
    input.runtimeConfig.tokenBudgetAuthorization.filePath !== undefined &&
    input.runtimeConfig.fixtureFeeFacts.filePath !== undefined &&
    token?.quoteEnabled === true && token.contractSet !== undefined &&
    token.chains.AELF.contracts !== undefined && token.chains.tDVV.contracts !== undefined;
  if (requiredCapabilities.includes("readiness") && !tokenSourceReady) {
    missingCapabilities.push("readiness");
  }
  if (requiredCapabilities.includes("exposureForecast") && !tokenSourceReady) {
    missingCapabilities.push("exposureForecast");
  }
  const daoContracts = input.runtimeConfig.domainProviders.tomorrowDao.chains.tDVV.contracts;
  const nft = input.runtimeConfig.domainProviders.eforest;
  const confirmedSourceReady = token?.chains.AELF.contracts !== undefined &&
    token.chains.tDVV.contracts !== undefined && daoContracts !== undefined &&
    nft.chains.tDVV.contracts !== undefined &&
    input.runtimeConfig.domainProviders.tomorrowDao.enabled === true && nft.enabled === true;
  if (requiredCapabilities.includes("confirmedPublicReadback") && !confirmedSourceReady) {
    missingCapabilities.push("confirmedPublicReadback");
  }
  if (missingCapabilities.length > 0) {
    throw new ProductionFixtureReaderConfigurationError(Object.freeze(missingCapabilities));
  }
}

function forecastFixtureExposure(
  plan: ReviewedFixturePlan,
  step: FixturePlanStep,
  feeReserveRaw: string
): FixtureExposure {
  switch (step.stepId) {
    case "NFT-SEED-PAYMENT-APPROVE":
    case "NFT-SEED-PURCHASE":
      throw new Error("Fixture production NFT SEED exposure requires a fresh issued quote");
    case "NFT-BUY":
      return Object.freeze({ valueRaw: plan.assets.nft.priceRaw, newAllowanceRaw: "0", feeReserveRaw });
    case "NFT-BUY-APPROVE":
      return Object.freeze({ valueRaw: "0", newAllowanceRaw: plan.assets.nft.priceRaw, feeReserveRaw });
    default:
      return Object.freeze({ valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw });
  }
}

function earliestTimestamp(...values: readonly string[]): string {
  const sorted = [...values].sort((left, right) => Date.parse(left) - Date.parse(right));
  const earliest = sorted[0];
  if (earliest === undefined || !Number.isFinite(Date.parse(earliest))) {
    throw new Error("Fixture production reader timestamp is invalid");
  }
  return earliest;
}

function decimalToRaw(value: string, decimals: number): string {
  if (!/^(?:0|[1-9][0-9]*)(?:[.][0-9]+)?$/u.test(value)) {
    throw new Error("Fixture production exposure decimal is invalid");
  }
  const [whole = "0", fraction = ""] = value.split(".");
  if (fraction.length > decimals) throw new Error("Fixture production exposure precision is invalid");
  const raw = BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + "0".repeat(decimals)).slice(0, decimals));
  if (raw > 9_223_372_036_854_775_807n) throw new Error("Fixture production exposure overflows int64");
  return raw.toString();
}

function rawToDecimal(value: string, decimals: number): string {
  const raw = requiredReaderRaw(value, "raw decimal amount");
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("Fixture production decimal precision is invalid");
  }
  if (decimals === 0) return raw;
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/u, "");
  return fraction.length === 0 ? whole : `${whole}.${fraction}`;
}

function decimalSumToRaw(values: readonly string[], decimals: number): string {
  return values.reduce((sum, value) => sum + BigInt(decimalToRaw(value, decimals)), 0n).toString();
}

function routeSucceeded(response: FixtureReaderRouteResponse): boolean {
  return response.statusCode >= 200 && response.statusCode < 300;
}

// Quote timestamps are freshness evidence, not state identity. The adapter may
// issue a new valid timestamp on each read while the authorized commercial
// quote remains unchanged; digest only the stable identity fields here.
function stableTokenQuoteIdentity(quote: Record<string, unknown>): Readonly<Record<string, unknown>> {
  return Object.freeze({
    symbol: quote.symbol,
    tokenType: quote.tokenType,
    status: quote.status,
    priceSymbol: quote.priceSymbol,
    priceAmount: quote.priceAmount,
    quoteId: quote.quoteId,
    contractSetHash: quote.contractSetHash
  });
}

function walletIdentityMatches(
  observedAddress: string,
  walletAddress: string,
  chainId: FixturePlanStep["chainId"]
): boolean {
  try {
    return resolveAelfAddressForChain(observedAddress, chainId).baseAddress ===
      resolveAelfAddressForChain(walletAddress, chainId).baseAddress;
  } catch {
    return false;
  }
}

function fixtureRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Fixture production ${label} is invalid`);
  }
  return value as Record<string, unknown>;
}

function isRaw(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/u.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw signal.reason;
}
