import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";
import { publicTransactionPreviewSchema } from "./transfer.js";

export const contractWritePrepareBodySchema = {
  type: "object",
  required: ["fromWalletId", "chainId", "contractAddress", "methodName", "params", "idempotencyKey"],
  properties: {
    fromWalletId: { type: "string", minLength: 1 },
    chainId: chainIdSchema,
    contractAddress: { type: "string", minLength: 1 },
    methodName: { type: "string", minLength: 1 },
    params: {
      type: "object",
      additionalProperties: true
    },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const contractWriteIntentResponseSchema = {
  type: "object",
  required: [
    "prepareId",
    "operation",
    "status",
    "walletId",
    "from",
    "contractAddress",
    "methodName",
    "paramsHash",
    "payloadHash",
    "chainId",
    "riskLevel",
    "approvalRequired",
    "expiresAt",
    "preview"
  ],
  properties: {
    prepareId: { type: "string" },
    approvalId: { type: "string" },
    operation: { type: "string", const: "CONTRACT_WRITE" },
    status: {
      type: "string",
      enum: ["PENDING_APPROVAL", "APPROVED", "DENIED", "EXPIRED", "SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    walletId: { type: "string" },
    from: { type: "string" },
    contractAddress: { type: "string" },
    methodName: { type: "string" },
    paramsHash: { type: "string" },
    payloadHash: { type: "string" },
    chainId: chainIdSchema,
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

export const contractWriteSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: {
    prepareId: { type: "string", minLength: 1 }
  },
  additionalProperties: false
} as const;

export const contractWriteSendResultSchema = {
  type: "object",
  required: ["prepareId", "status", "chainId"],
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

export const contractWriteRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
