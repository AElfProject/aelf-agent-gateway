import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

export const publicTransactionPreviewSchema = {
  type: "object",
  required: ["operation", "chainId", "summary", "payloadHash", "riskLevel", "expiresAt"],
  properties: {
    operation: { type: "string", enum: ["TRANSFER", "CONTRACT_WRITE", "CA_RECOVER", "CA_GUARDIAN_MUTATION"] },
    chainId: chainIdSchema,
    summary: {
      type: "object",
      additionalProperties: true
    },
    payloadHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
    riskLevel: {
      type: "string",
      enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"]
    },
    expiresAt: { type: "string", format: "date-time" }
  },
  additionalProperties: false
} as const;

export const transferPrepareBodySchema = {
  type: "object",
  required: ["fromWalletId", "to", "symbol", "amount", "chainId", "idempotencyKey"],
  properties: {
    fromWalletId: { type: "string", minLength: 1 },
    to: { type: "string", minLength: 1 },
    symbol: { type: "string", minLength: 1, default: "ELF" },
    amount: { type: "string", minLength: 1 },
    chainId: chainIdSchema,
    memo: { type: "string", maxLength: 256 },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const transferIntentResponseSchema = {
  type: "object",
  required: [
    "prepareId",
    "status",
    "from",
    "to",
    "symbol",
    "amount",
    "rawAmount",
    "chainId",
    "riskLevel",
    "approvalRequired",
    "expiresAt",
    "preview"
  ],
  properties: {
    prepareId: { type: "string" },
    approvalId: { type: "string" },
    status: {
      type: "string",
      enum: ["PENDING_APPROVAL", "APPROVED", "DENIED", "EXPIRED", "SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    from: { type: "string" },
    to: { type: "string" },
    symbol: { type: "string" },
    amount: { type: "string" },
    rawAmount: { type: "string" },
    chainId: chainIdSchema,
    estimatedFee: {
      type: "object",
      additionalProperties: true
    },
    riskLevel: {
      type: "string",
      enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"]
    },
    approvalRequired: { type: "boolean" },
    approvalUrl: { type: "string" },
    expiresAt: { type: "string", format: "date-time" },
    preview: publicTransactionPreviewSchema
  },
  additionalProperties: false
} as const;

export const transferSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: {
    prepareId: { type: "string", minLength: 1 }
  },
  additionalProperties: false
} as const;

export const transferSendResultSchema = {
  type: "object",
  required: ["prepareId", "status"],
  properties: {
    prepareId: { type: "string" },
    txId: { type: "string" },
    status: {
      type: "string",
      enum: ["SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const sendInProgressResponseSchema = {
  type: "object",
  required: ["prepareId", "chainId", "status", "retryAfterSeconds"],
  properties: {
    prepareId: { type: "string" },
    chainId: chainIdSchema,
    status: { type: "string", const: "SEND_IN_PROGRESS" },
    retryAfterSeconds: { type: "integer", minimum: 1, maximum: 3600 }
  },
  additionalProperties: false
} as const;

export const transferRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
