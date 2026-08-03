import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const symbolSchema = { type: "string", pattern: "^[A-Z][A-Z0-9]{0,15}$" } as const;
const decimalSchema = { type: "string", maxLength: 80, pattern: "^(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$" } as const;
const addressSchema = { type: "string", minLength: 8, maxLength: 160 } as const;
const tokenSchema = {
  type: "object",
  required: ["symbol", "decimals"],
  properties: { symbol: symbolSchema, decimals: { type: "integer", minimum: 0, maximum: 32 } },
  additionalProperties: false
} as const;

export const awakenQuoteQuerySchema = {
  type: "object",
  required: ["chainId", "symbolIn", "symbolOut", "amountIn"],
  properties: { chainId: chainIdSchema, symbolIn: symbolSchema, symbolOut: symbolSchema, amountIn: decimalSchema },
  additionalProperties: false
} as const;

export const awakenPairQuerySchema = {
  type: "object",
  required: ["chainId", "token0", "token1"],
  properties: {
    chainId: chainIdSchema,
    token0: symbolSchema,
    token1: symbolSchema,
    feeRate: decimalSchema
  },
  additionalProperties: false
} as const;

export const awakenPositionsParamsSchema = {
  type: "object",
  required: ["walletId"],
  properties: { walletId: { type: "string", minLength: 1, maxLength: 128 } },
  additionalProperties: false
} as const;

export const awakenPositionsQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: { chainId: chainIdSchema, token0: symbolSchema, token1: symbolSchema },
  additionalProperties: false
} as const;

const quoteSchema = {
  type: "object",
  required: ["chainId", "symbolIn", "symbolOut", "amountIn", "amountOut", "splits", "distributions"],
  properties: {
    chainId: chainIdSchema,
    symbolIn: symbolSchema,
    symbolOut: symbolSchema,
    amountIn: decimalSchema,
    amountOut: decimalSchema,
    splits: { type: "integer", minimum: 1, maximum: 16 },
    distributions: {
      type: "array",
      maxItems: 16,
      items: {
        type: "object",
        required: ["percent", "amountIn", "amountOut", "symbols", "feeRatesBps"],
        properties: {
          percent: { type: "integer", minimum: 0, maximum: 100 },
          amountIn: decimalSchema,
          amountOut: decimalSchema,
          symbols: { type: "array", maxItems: 8, items: symbolSchema },
          feeRatesBps: { type: "array", maxItems: 8, items: { type: "integer", minimum: 0, maximum: 10_000 } }
        },
        additionalProperties: false
      }
    }
  },
  additionalProperties: false
} as const;

const pairSchema = {
  type: "object",
  required: ["chainId", "pairId", "address", "token0", "token1", "feeRate", "price", "tvl", "valueLocked0", "valueLocked1"],
  properties: {
    chainId: chainIdSchema,
    pairId: { type: "string", minLength: 1, maxLength: 128 },
    address: addressSchema,
    token0: tokenSchema,
    token1: tokenSchema,
    feeRate: decimalSchema,
    price: decimalSchema,
    priceUsd: decimalSchema,
    tvl: decimalSchema,
    volume24h: decimalSchema,
    valueLocked0: decimalSchema,
    valueLocked1: decimalSchema
  },
  additionalProperties: false
} as const;

const positionSchema = {
  type: "object",
  required: ["pairId", "symbol0", "symbol1", "feeRate", "lpTokenAmount", "lpTokenAmountOnChain", "amount0", "amount1"],
  properties: {
    pairId: { type: "string", minLength: 1, maxLength: 128 },
    symbol0: symbolSchema,
    symbol1: symbolSchema,
    feeRate: { type: "string", minLength: 1, maxLength: 32 },
    lpTokenAmount: decimalSchema,
    lpTokenAmountOnChain: decimalSchema,
    amount0: decimalSchema,
    amount1: decimalSchema,
    valueUsd: decimalSchema,
    pairPrice: decimalSchema
  },
  additionalProperties: false
} as const;

function successEnvelope(field: string, schema: object) {
  return {
    type: "object",
    required: ["ok", "traceId", field],
    properties: { ok: { type: "boolean", const: true }, traceId: { type: "string" }, [field]: schema },
    additionalProperties: false
  } as const;
}

export const awakenQuoteResponses = { 200: successEnvelope("quote", quoteSchema), default: errorEnvelopeSchema } as const;
export const awakenPairResponses = { 200: successEnvelope("pair", pairSchema), default: errorEnvelopeSchema } as const;
export const awakenPositionsResponses = {
  200: successEnvelope("positions", {
    type: "object",
    required: ["chainId", "address", "total", "items"],
    properties: {
      chainId: chainIdSchema,
      address: addressSchema,
      total: { type: "integer", minimum: 0, maximum: 100 },
      items: { type: "array", maxItems: 100, items: positionSchema }
    },
    additionalProperties: false
  }),
  default: errorEnvelopeSchema
} as const;
