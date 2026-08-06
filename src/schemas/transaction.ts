import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const rawDetailsSchema = {
  type: "object",
  additionalProperties: true
} as const;

export const transactionEffectSchema = {
  type: "object",
  required: [
    "schemaVersion",
    "confirmationId",
    "operation",
    "valueRaw",
    "allowanceRaw",
    "feeRaw",
    "effectCount",
    "symbol",
    "decimals"
  ],
  properties: {
    schemaVersion: { type: "integer", const: 1 },
    confirmationId: { type: "string", pattern: "^[A-Fa-f0-9]{64}$" },
    operation: { type: "string", const: "TRANSFER" },
    valueRaw: { type: "string", pattern: "^(0|[1-9][0-9]*)$" },
    allowanceRaw: { type: "string", pattern: "^(0|[1-9][0-9]*)$" },
    feeRaw: { type: "string", pattern: "^(0|[1-9][0-9]*)$" },
    effectCount: { type: "integer", minimum: 1, maximum: 16 },
    symbol: { type: "string", const: "ELF" },
    decimals: { type: "integer", const: 8 }
  },
  additionalProperties: false
} as const;

export const transactionParamsSchema = {
  type: "object",
  required: ["txId"],
  properties: {
    txId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const transactionResultQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const transactionResultResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "txId", "status", "rawDetails"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    txId: { type: "string" },
    status: { type: "string", enum: ["PENDING", "CONFIRMED", "FAILED"] },
    blockHeight: { type: "number" },
    blockHash: { type: "string" },
    from: { type: "string" },
    to: { type: "string" },
    errorMessage: { type: "string" },
    transactionEffect: transactionEffectSchema,
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

export const transactionRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
