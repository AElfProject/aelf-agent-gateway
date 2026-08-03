import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

export const balanceQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    walletId: { type: "string", minLength: 1 },
    address: { type: "string", minLength: 1 },
    symbol: { type: "string", minLength: 1, default: "ELF" },
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const balanceResponseSchema = {
  type: "object",
  required: ["chainId", "address", "symbol", "amount", "rawAmount", "decimals"],
  properties: {
    chainId: chainIdSchema,
    address: { type: "string" },
    symbol: { type: "string" },
    amount: { type: "string" },
    rawAmount: { type: "string" },
    decimals: { type: "integer", minimum: 0 }
  },
  additionalProperties: false
} as const;

export const balanceRouteResponses = {
  200: balanceResponseSchema,
  default: errorEnvelopeSchema
} as const;
