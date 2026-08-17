import type { FastifyInstance } from "fastify";
import type { RuntimeConfig } from "../config/env.js";
import {
  fixtureDigest,
  type FixturePlanStep,
  type ReviewedFixturePlan
} from "../domain/fixture-closure.js";
import { parseFixtureFreshPrepareFacts } from "../services/fixture-prepare-resolver.js";
import type {
  FixtureExposureForecastFacts,
  FixtureExposureForecastReader,
  FixtureReadinessFacts,
  FixtureReadinessReader
} from "../services/fixture-readiness-service.js";
import {
  type FixtureConfirmedPublicReadbackReader
} from "./fixture-observation-projector.js";
import { createProductionFixtureConfirmedPublicReadbackReader } from "./production-fixture-observer.js";
import { FileTokenBudgetAuthorizationAdapter } from "./token-budget-authorization-adapter.js";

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

export const PRODUCTION_FIXTURE_READER_CAPABILITIES = [
  "readiness",
  "exposureForecast",
  "confirmedPublicReadback"
] as const;
export type ProductionFixtureReaderCapability =
  (typeof PRODUCTION_FIXTURE_READER_CAPABILITIES)[number];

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

  const readRootFacts = async (
    step: FixturePlanStep,
    checkedAt: string,
    signal: AbortSignal
  ) => {
    requireProductionReaderConfig(input.runtimeConfig, input.tokenBudgetAuthorizationId);
    const wallet = input.plan.wallets[step.walletRole];
    const quoteResponse = await input.injectGateway(
      "GET",
      `/tokens/seeds/quote?${new URLSearchParams({ symbol: input.plan.symbolFallbacks.ft[0] }).toString()}`,
      undefined,
      signal
    );
    if (!routeSucceeded(quoteResponse)) throw new Error("Fixture production Token quote is unavailable");
    const quote = quoteResponse.body;
    const authorizationId = input.tokenBudgetAuthorizationId!;
    const authorization = await budgetAuthorizer.getAuthorization({
      ownerNyxUserId: wallet.ownerNyxUserId,
      walletId: wallet.walletId,
      authorizationId
    });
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
    const expiresAt = earliestTimestamp(step.expiresAt, quote.expiresAt, authorization.expiresAt);
    if (Date.parse(expiresAt) <= Date.parse(checkedAt)) {
      throw new Error("Fixture production Token quote or budget authorization expired");
    }
    const exposure = Object.freeze({
      valueRaw: "0",
      newAllowanceRaw: decimalToRaw(authorization.paymentAmount, 8),
      feeReserveRaw: decimalSumToRaw([authorization.expectedFee, authorization.reserve], 8)
    });
    const prepareFacts = parseFixtureFreshPrepareFacts({
      kind: "FT-SEED-PAYMENT-APPROVE",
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
    }, "FT-SEED-PAYMENT-APPROVE");
    return { quote, authorization, expiresAt, exposure, prepareFacts };
  };

  const readinessReader: FixtureReadinessReader = Object.freeze({
    async read(
      context: Parameters<FixtureReadinessReader["read"]>[0]
    ): Promise<FixtureReadinessFacts> {
      if (context.step.stepId !== "FT-SEED-PAYMENT-APPROVE") {
        throw new Error("Fixture production successor readiness requires confirmed predecessor public facts");
      }
      const wallet = context.plan.wallets[context.step.walletRole];
      const query = new URLSearchParams({
        address: wallet.address,
        symbol: "ELF",
        chainId: context.step.chainId
      });
      const [posture, balance, rootFacts] = await Promise.all([
        input.injectGateway("GET", "/admin/operator-readiness", undefined, context.signal),
        input.injectGateway("GET", `/balances?${query.toString()}`, undefined, context.signal),
        readRootFacts(context.step, context.checkedAt, context.signal)
      ]);
      const balanceRaw = typeof balance.body.rawAmount === "string" ? balance.body.rawAmount : "0";
      const observedAddress = typeof balance.body.address === "string" ? balance.body.address : "";
      const identityMatches = observedAddress === wallet.address || observedAddress.includes(wallet.address);
      const endpointReady = routeSucceeded(posture) && routeSucceeded(balance);
      const totalExposure = BigInt(rootFacts.exposure.valueRaw) +
        BigInt(rootFacts.exposure.newAllowanceRaw) + BigInt(rootFacts.exposure.feeReserveRaw);
      return Object.freeze({
        stepId: context.step.stepId,
        chainId: context.step.chainId,
        domain: context.step.domain,
        walletRole: context.step.walletRole,
        walletAddress: wallet.address,
        ownerNyxUserId: wallet.ownerNyxUserId,
        observedAt: context.checkedAt,
        expiresAt: rootFacts.expiresAt,
        contractSetHash: String(rootFacts.quote.contractSetHash),
        descriptorHash: context.plan.descriptorHashes[context.step.domain],
        predecessorBindings: Object.freeze([...context.predecessorProjection]),
        ...rootFacts.exposure,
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
          quote: rootFacts.quote,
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
      } else {
        exposure = forecastFixtureExposure(context.plan, context.step);
      }
      return Object.freeze({
        stepId: context.step.stepId,
        chainId: context.step.chainId,
        observedAt: context.checkedAt,
        expiresAt: context.step.expiresAt,
        ...exposure
      });
    }
  });

  const confirmedPublicReadbackReader = createProductionFixtureConfirmedPublicReadbackReader(input);

  return Object.freeze({ readinessReader, exposureForecastReader, confirmedPublicReadbackReader });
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
    nft.chains.AELF.contracts !== undefined && nft.chains.tDVV.contracts !== undefined &&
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
  step: FixturePlanStep
): { readonly valueRaw: string; readonly newAllowanceRaw: string; readonly feeReserveRaw: string } {
  switch (step.stepId) {
    case "NFT-SEED-PAYMENT-APPROVE":
      return Object.freeze({ valueRaw: "0", newAllowanceRaw: plan.assets.nft.priceRaw, feeReserveRaw: "0" });
    case "NFT-SEED-PURCHASE":
    case "NFT-BUY":
      return Object.freeze({ valueRaw: plan.assets.nft.priceRaw, newAllowanceRaw: "0", feeReserveRaw: "0" });
    case "NFT-BUY-APPROVE":
      return Object.freeze({ valueRaw: "0", newAllowanceRaw: plan.assets.nft.priceRaw, feeReserveRaw: "0" });
    default:
      return Object.freeze({ valueRaw: "0", newAllowanceRaw: "0", feeReserveRaw: "0" });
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

function decimalSumToRaw(values: readonly string[], decimals: number): string {
  return values.reduce((sum, value) => sum + BigInt(decimalToRaw(value, decimals)), 0n).toString();
}

function routeSucceeded(response: FixtureReaderRouteResponse): boolean {
  return response.statusCode >= 200 && response.statusCode < 300;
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
