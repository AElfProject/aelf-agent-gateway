import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

export const portfolioTokenSchema = {
  type: "object",
  required: ["symbol", "balanceRaw", "balance", "decimals"],
  properties: {
    symbol: { type: "string" },
    balanceRaw: { type: "string" },
    balance: { type: "string" },
    decimals: { type: "integer", minimum: 0, maximum: 255 },
    contractAddress: { type: "string" }
  },
  additionalProperties: false
} as const;

const portfolioNftSchema = {
  type: "object",
  required: ["collection", "tokenId", "amountRaw"],
  properties: {
    collection: { type: "string" },
    tokenId: { type: "string" },
    amountRaw: { type: "string" }
  },
  additionalProperties: false
} as const;

export const portfolioParamsSchema = {
  type: "object",
  required: ["walletId"],
  properties: {
    walletId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const portfolioQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const portfolioResponseSchema = {
  type: "object",
  required: ["walletId", "chainId", "address", "tokens", "nfts", "updatedAt"],
  properties: {
    walletId: { type: "string" },
    chainId: chainIdSchema,
    address: { type: "string" },
    tokens: {
      type: "array",
      items: portfolioTokenSchema,
      maxItems: 100
    },
    nfts: {
      type: "array",
      items: portfolioNftSchema,
      maxItems: 100
    },
    updatedAt: { type: "string", format: "date-time" }
  },
  additionalProperties: false
} as const;

export const portfolioRouteResponses = {
  200: portfolioResponseSchema,
  default: errorEnvelopeSchema
} as const;

export const tokenListResponseSchema = {
  type: "object",
  required: ["walletId", "chainId", "address", "tokens", "updatedAt"],
  properties: {
    walletId: { type: "string" },
    chainId: chainIdSchema,
    address: { type: "string" },
    tokens: {
      type: "array",
      items: portfolioTokenSchema,
      maxItems: 100
    },
    updatedAt: { type: "string", format: "date-time" }
  },
  additionalProperties: false
} as const;

export const tokenListRouteResponses = {
  200: tokenListResponseSchema,
  default: errorEnvelopeSchema
} as const;
