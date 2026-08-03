import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";
import { sendInProgressResponseSchema, transferSendResultSchema } from "./transfer.js";

const awakenOperationSchema = {
  type: "string",
  enum: ["AWAKEN_SWAP_APPROVE", "AWAKEN_SWAP"]
} as const;

const awakenStageSchema = {
  type: "string",
  enum: ["PREREQUISITE", "TARGET"]
} as const;

const decimalSchema = {
  type: "string",
  minLength: 1,
  maxLength: 80,
  pattern: "^(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$"
} as const;

export const awakenSwapPrepareBodySchema = {
  type: "object",
  required: ["walletId", "chainId", "symbolIn", "symbolOut", "amountIn", "slippageBps", "idempotencyKey"],
  properties: {
    walletId: { type: "string", minLength: 1, maxLength: 128 },
    chainId: chainIdSchema,
    symbolIn: { type: "string", minLength: 1, maxLength: 16 },
    symbolOut: { type: "string", minLength: 1, maxLength: 16 },
    amountIn: decimalSchema,
    slippageBps: { type: "integer", minimum: 1, maximum: 5_000 },
    idempotencyKey: idempotencyKeySchema,
    prerequisitePrepareId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const awakenSwapSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: {
    prepareId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const awakenSwapIntentResponseSchema = {
  type: "object",
  required: [
    "prepareId",
    "status",
    "operation",
    "stage",
    "walletId",
    "chainId",
    "riskLevel",
    "approvalRequired",
    "expiresAt",
    "preview"
  ],
  properties: {
    prepareId: { type: "string" },
    approvalId: { type: "string" },
    approvalUrl: { type: "string" },
    status: {
      type: "string",
      enum: ["PENDING_APPROVAL", "APPROVED", "DENIED", "EXPIRED", "SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    operation: awakenOperationSchema,
    stage: awakenStageSchema,
    workflowId: { type: "string" },
    walletId: { type: "string" },
    chainId: chainIdSchema,
    riskLevel: { type: "string", enum: ["HIGH"] },
    approvalRequired: { type: "boolean" },
    expiresAt: { type: "string", format: "date-time" },
    preview: {
      type: "object",
      required: ["operation", "stage", "chainId", "summary", "payloadHash", "riskLevel", "expiresAt"],
      properties: {
        operation: awakenOperationSchema,
        stage: awakenStageSchema,
        chainId: chainIdSchema,
        summary: { type: "object", additionalProperties: true },
        payloadHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
        riskLevel: { type: "string", enum: ["HIGH"] },
        expiresAt: { type: "string", format: "date-time" }
      },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

export const awakenSwapPrepareResponses = {
  200: awakenSwapIntentResponseSchema,
  default: errorEnvelopeSchema
} as const;

export const awakenSwapSendResponses = {
  200: transferSendResultSchema,
  202: sendInProgressResponseSchema,
  default: errorEnvelopeSchema
} as const;
