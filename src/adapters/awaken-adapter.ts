import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ChainId } from "../schemas/common.js";
import {
  DomainProviderExecutor,
  assertSafeProviderPayload,
  assignDefined,
  malformed,
  providerAddress,
  providerArray,
  providerDecimal,
  providerInteger,
  providerRecord,
  requiredProviderText,
  type DomainProviderExecutorOptions
} from "./domain-provider-types.js";

export interface AwakenNetworkConfig {
  chainId: ChainId;
  rpcUrl: string;
  apiBaseUrl: string;
  tokenContract: string;
  swapHookContract: string;
  router: Readonly<Record<string, string>>;
  factory: Readonly<Record<string, string>>;
}

export interface AwakenViewInvokerInput {
  rpcUrl: string;
  contractAddress: string;
  methodName: string;
  args?: unknown;
}

export type AwakenViewInvoker = (input: AwakenViewInvokerInput) => Promise<unknown>;

export interface AwakenReadSdk {
  getAwakenSwapQuote(config: AwakenNetworkConfig, params: Record<string, unknown>, viewInvoker?: AwakenViewInvoker): Promise<unknown>;
  getAwakenPair(config: AwakenNetworkConfig, params: Record<string, unknown>): Promise<unknown>;
  getAwakenLiquidityPositions(
    config: AwakenNetworkConfig,
    params: { address: string; token0?: string; token1?: string },
    viewInvoker?: AwakenViewInvoker
  ): Promise<unknown>;
}

export interface AwakenQuoteInput {
  chainId: ChainId;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
}

export interface AwakenQuoteDistribution {
  percent: number;
  amountIn: string;
  amountOut: string;
  symbols: string[];
  feeRatesBps: number[];
}

export interface AwakenQuote {
  chainId: ChainId;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  amountOut: string;
  splits: number;
  distributions: AwakenQuoteDistribution[];
}

export interface AwakenPairInput {
  chainId: ChainId;
  token0: string;
  token1: string;
  feeRate?: string;
}

export interface AwakenPair {
  chainId: ChainId;
  pairId: string;
  address: string;
  token0: { symbol: string; decimals: number };
  token1: { symbol: string; decimals: number };
  feeRate: string;
  price: string;
  priceUsd?: string;
  tvl: string;
  volume24h?: string;
  valueLocked0: string;
  valueLocked1: string;
}

export interface AwakenLiquidityPositionsInput {
  chainId: ChainId;
  address: string;
  token0?: string;
  token1?: string;
}

export interface AwakenLiquidityPosition {
  pairId: string;
  symbol0: string;
  symbol1: string;
  feeRate: string;
  lpTokenAmount: string;
  lpTokenAmountOnChain: string;
  amount0: string;
  amount1: string;
  valueUsd?: string;
  pairPrice?: string;
}

export interface AwakenLiquidityPositions {
  chainId: ChainId;
  address: string;
  total: number;
  items: AwakenLiquidityPosition[];
}

export interface AwakenAdapterOptions extends DomainProviderExecutorOptions {
  networks: Record<ChainId, AwakenNetworkConfig>;
  sdk?: AwakenReadSdk;
  viewInvoker?: AwakenViewInvoker;
}

let awakenSdkPromise: Promise<AwakenReadSdk> | undefined;

export class AwakenAdapter {
  private readonly executor: DomainProviderExecutor;
  private readonly sdk: AwakenReadSdk;

  constructor(private readonly options: AwakenAdapterOptions) {
    this.executor = new DomainProviderExecutor("awaken", options);
    this.sdk = options.sdk ?? createRuntimeAwakenSdk();
  }

  async getQuote(input: AwakenQuoteInput): Promise<AwakenQuote> {
    const config = this.network(input.chainId);
    const raw = await this.executor.execute("quote", input.chainId, async (signal) => {
      signal.throwIfAborted();
      const result = await this.sdk.getAwakenSwapQuote(
        config,
        { symbolIn: input.symbolIn, symbolOut: input.symbolOut, amountIn: input.amountIn },
        this.options.viewInvoker
      );
      signal.throwIfAborted();
      assertSafeProviderPayload("awaken", result);
      return result;
    });
    const record = providerRecord("awaken", raw);
    const distributions = providerArray("awaken", record.distributions, "distributions", 16).map(
      (value, index) => mapDistribution(value, index)
    );
    const amountIn = requireDecimal(record.amountIn, "amountIn");
    const amountOut = requireDecimal(record.amountOut, "amountOut");
    const splits = requireInteger(record.splits, "splits", 1, 16);
    assertQuoteMatchesRequest(input, { amountIn, splits, distributions });
    return {
      chainId: input.chainId,
      symbolIn: input.symbolIn,
      symbolOut: input.symbolOut,
      amountIn,
      amountOut,
      splits,
      distributions
    };
  }

  async getPair(input: AwakenPairInput): Promise<AwakenPair> {
    const config = this.network(input.chainId);
    const raw = await this.executor.execute("pair", input.chainId, async (signal) => {
      signal.throwIfAborted();
      const result = await this.sdk.getAwakenPair(config, {
        token0: input.token0,
        token1: input.token1,
        ...(input.feeRate === undefined ? {} : { feeRate: input.feeRate })
      });
      signal.throwIfAborted();
      assertSafeProviderPayload("awaken", result);
      return result;
    });
    const pair = mapPair(raw, input.chainId);
    if (pair.token0.symbol !== input.token0 || pair.token1.symbol !== input.token1) {
      throw malformed("awaken", "Pair response tokens do not match the request");
    }
    return pair;
  }

  async getLiquidityPositions(input: AwakenLiquidityPositionsInput): Promise<AwakenLiquidityPositions> {
    const config = this.network(input.chainId);
    const raw = await this.executor.execute("positions", input.chainId, async (signal) => {
      signal.throwIfAborted();
      const result = await this.sdk.getAwakenLiquidityPositions(
        config,
        {
          address: input.address,
          ...(input.token0 === undefined ? {} : { token0: input.token0 }),
          ...(input.token1 === undefined ? {} : { token1: input.token1 })
        },
        this.options.viewInvoker
      );
      signal.throwIfAborted();
      assertSafeProviderPayload("awaken", result);
      return result;
    });
    const record = providerRecord("awaken", raw);
    const address = providerAddress("awaken", record.address, "address", input.chainId);
    if (address !== input.address) {
      throw malformed("awaken", "Position response address does not match the requested wallet");
    }
    const items = providerArray("awaken", record.positions, "positions", 100).map((value, index) =>
      mapPosition(value, index)
    );
    return {
      chainId: input.chainId,
      address,
      total: items.length,
      items
    };
  }

  dispose(): void {
    this.executor.dispose();
  }

  private network(chainId: ChainId): AwakenNetworkConfig {
    const config = this.options.networks[chainId];
    if (config.chainId !== chainId) {
      throw malformed("awaken", "Awaken network configuration does not match chainId");
    }
    return config;
  }
}

function mapDistribution(value: unknown, index: number): AwakenQuoteDistribution {
  const record = providerRecord("awaken", value, `distributions[${index}]`);
  const tokens = providerArray("awaken", record.tokens, `distributions[${index}].tokens`, 8).map(
    (token, tokenIndex) => {
      const tokenRecord = providerRecord("awaken", token, `tokens[${tokenIndex}]`);
      return requiredProviderText("awaken", tokenRecord.symbol, `tokens[${tokenIndex}].symbol`, 32);
    }
  );
  const feeRatesBps = providerArray("awaken", record.feeRates, `distributions[${index}].feeRates`, 8).map(
    (rate, rateIndex) => requireFractionalFeeRateBps(rate, `feeRates[${rateIndex}]`)
  );
  if (tokens.length < 2 || feeRatesBps.length !== tokens.length - 1) {
    throw malformed("awaken", `distributions[${index}] has an invalid token path`);
  }
  return {
    percent: requireInteger(record.percent, `distributions[${index}].percent`, 0, 100),
    amountIn: requireDecimal(record.amountIn, `distributions[${index}].amountIn`),
    amountOut: requireDecimal(record.amountOut, `distributions[${index}].amountOut`),
    symbols: tokens,
    feeRatesBps
  };
}

function assertQuoteMatchesRequest(
  input: AwakenQuoteInput,
  quote: Pick<AwakenQuote, "amountIn" | "splits" | "distributions">
): void {
  if (!decimalValuesEqual(quote.amountIn, input.amountIn)) {
    throw malformed("awaken", "Quote amountIn does not match the request");
  }
  if (quote.distributions.length === 0 || quote.distributions.length !== quote.splits) {
    throw malformed("awaken", "Quote distributions do not match splits");
  }
  let percent = 0;
  for (const distribution of quote.distributions) {
    if (
      distribution.symbols[0] !== input.symbolIn ||
      distribution.symbols.at(-1) !== input.symbolOut
    ) {
      throw malformed("awaken", "Quote distribution tokens do not match the request");
    }
    percent += distribution.percent;
  }
  if (percent !== 100) {
    throw malformed("awaken", "Quote distribution percentages must total 100");
  }
}

function decimalValuesEqual(left: string, right: string): boolean {
  return canonicalDecimal(left) === canonicalDecimal(right);
}

function canonicalDecimal(value: string): string {
  const [whole, fraction = ""] = value.split(".");
  const trimmedFraction = fraction.replace(/0+$/u, "");
  return trimmedFraction.length === 0 ? (whole ?? "") : `${whole}.${trimmedFraction}`;
}

function mapPair(value: unknown, chainId: ChainId): AwakenPair {
  const record = providerRecord("awaken", value);
  const token0 = mapToken(record.token0, "token0");
  const token1 = mapToken(record.token1, "token1");
  const pair: AwakenPair = {
    chainId,
    pairId: requiredProviderText("awaken", record.id, "id", 128),
    address: providerAddress("awaken", record.address, "address", chainId),
    token0,
    token1,
    feeRate: requireDecimal(record.feeRate, "feeRate"),
    price: requireDecimal(record.price, "price"),
    tvl: requireDecimal(record.tvl, "tvl"),
    valueLocked0: requireDecimal(record.valueLocked0, "valueLocked0"),
    valueLocked1: requireDecimal(record.valueLocked1, "valueLocked1")
  };
  assignDefined(pair, "priceUsd", providerDecimal("awaken", record.priceUSD, "priceUSD", { optional: true }));
  assignDefined(pair, "volume24h", providerDecimal("awaken", record.volume24h, "volume24h", { optional: true }));
  return pair;
}

function mapToken(value: unknown, field: string): { symbol: string; decimals: number } {
  const record = providerRecord("awaken", value, field);
  return {
    symbol: requiredProviderText("awaken", record.symbol, `${field}.symbol`, 32),
    decimals: requireInteger(record.decimals, `${field}.decimals`, 0, 32)
  };
}

function mapPosition(value: unknown, index: number): AwakenLiquidityPosition {
  const record = providerRecord("awaken", value, `positions[${index}]`);
  const token0 = mapToken(record.token0, `positions[${index}].token0`);
  const token1 = mapToken(record.token1, `positions[${index}].token1`);
  const item: AwakenLiquidityPosition = {
    pairId: requiredProviderText("awaken", record.pairId, `positions[${index}].pairId`, 128),
    symbol0: token0.symbol,
    symbol1: token1.symbol,
    feeRate: requiredProviderText("awaken", record.feeRate, `positions[${index}].feeRate`, 32),
    lpTokenAmount: requireDecimal(record.lpTokenAmount, `positions[${index}].lpTokenAmount`),
    lpTokenAmountOnChain: requireDecimal(record.lpTokenAmountOnChain, `positions[${index}].lpTokenAmountOnChain`),
    amount0: requireDecimal(record.token0Amount, `positions[${index}].token0Amount`),
    amount1: requireDecimal(record.token1Amount, `positions[${index}].token1Amount`)
  };
  assignDefined(item, "valueUsd", providerDecimal("awaken", record.assetUSD, "assetUSD", { optional: true }));
  assignDefined(item, "pairPrice", providerDecimal("awaken", record.pairPrice, "pairPrice", { optional: true }));
  return item;
}

function requireDecimal(value: unknown, field: string): string {
  const decimal = providerDecimal("awaken", value, field);
  if (decimal === undefined) {
    throw malformed("awaken", `${field} is required`);
  }
  return decimal;
}

function requireInteger(value: unknown, field: string, minimum: number, maximum: number): number {
  const integer = providerInteger("awaken", value, field, { minimum, maximum });
  if (integer === undefined) {
    throw malformed("awaken", `${field} is required`);
  }
  return integer;
}

function requireFractionalFeeRateBps(value: unknown, field: string): number {
  const decimal = requireDecimal(value, field);
  const [whole = "0", fraction = ""] = decimal.split(".");
  const significantFraction = fraction.replace(/0+$/u, "");
  if (significantFraction.length > 4) {
    throw malformed("awaken", `${field} must resolve to whole basis points`);
  }
  const basisPoints = BigInt(whole) * 10_000n + BigInt(significantFraction.padEnd(4, "0") || "0");
  if (basisPoints > 10_000n) {
    throw malformed("awaken", `${field} must be between 0 and 1`);
  }
  return Number(basisPoints);
}

function createRuntimeAwakenSdk(): AwakenReadSdk {
  const load = async () => {
    awakenSdkPromise ??= import(resolveAwakenBundle().href).then((module: unknown) => {
      const record = providerRecord("awaken", module, "Awaken runtime");
      for (const method of ["getAwakenSwapQuote", "getAwakenPair", "getAwakenLiquidityPositions"] as const) {
        if (typeof record[method] !== "function") {
          throw malformed("awaken", `Awaken runtime is missing ${method}`);
        }
      }
      return record as unknown as AwakenReadSdk;
    });
    return await awakenSdkPromise;
  };
  return {
    getAwakenSwapQuote: async (...args) => await (await load()).getAwakenSwapQuote(...args),
    getAwakenPair: async (...args) => await (await load()).getAwakenPair(...args),
    getAwakenLiquidityPositions: async (...args) => await (await load()).getAwakenLiquidityPositions(...args)
  };
}

function resolveAwakenBundle(): URL {
  const compiled = new URL("../../provider-skills/awaken-agent-kit.mjs", import.meta.url);
  if (existsSync(fileURLToPath(compiled))) {
    return compiled;
  }
  return new URL("../../dist/provider-skills/awaken-agent-kit.mjs", import.meta.url);
}
