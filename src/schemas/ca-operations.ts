import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";
import { publicTransactionPreviewSchema, sendInProgressResponseSchema } from "./transfer.js";

const caTargetSchema = {
  type: "object",
  required: ["type", "identifier"],
  properties: {
    type: { type: "string", minLength: 1, maxLength: 64 },
    identifier: { type: "string", minLength: 1, maxLength: 240 }
  },
  additionalProperties: false
} as const;

const caGuardianSchema = {
  type: "object",
  required: ["type", "identifier"],
  properties: {
    type: { type: "string", minLength: 1, maxLength: 64 },
    identifier: { type: "string", minLength: 1, maxLength: 240 },
    label: { type: "string", minLength: 1, maxLength: 120 },
    verifierId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const caRecoverPrepareBodySchema = {
  type: "object",
  required: ["fromWalletId", "chainId", "recoverTarget", "idempotencyKey"],
  properties: {
    fromWalletId: { type: "string", minLength: 1 },
    chainId: chainIdSchema,
    recoverTarget: caTargetSchema,
    reason: { type: "string", minLength: 1, maxLength: 240 },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const caGuardianMutationPrepareBodySchema = {
  type: "object",
  required: ["fromWalletId", "chainId", "action", "guardian", "idempotencyKey"],
  properties: {
    fromWalletId: { type: "string", minLength: 1 },
    chainId: chainIdSchema,
    action: { type: "string", enum: ["add", "update", "remove"] },
    guardian: caGuardianSchema,
    reason: { type: "string", minLength: 1, maxLength: 240 },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const caOperationIntentResponseSchema = {
  type: "object",
  required: [
    "prepareId",
    "operation",
    "status",
    "walletId",
    "from",
    "caHash",
    "caAddress",
    "chainId",
    "riskLevel",
    "payloadHash",
    "approvalRequired",
    "expiresAt",
    "preview"
  ],
  properties: {
    prepareId: { type: "string" },
    approvalId: { type: "string" },
    operation: { type: "string", enum: ["CA_RECOVER", "CA_GUARDIAN_MUTATION"] },
    status: {
      type: "string",
      enum: ["PENDING_APPROVAL", "APPROVED", "DENIED", "EXPIRED", "SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    walletId: { type: "string" },
    from: { type: "string" },
    caHash: { type: "string" },
    caAddress: { type: "string" },
    chainId: chainIdSchema,
    riskLevel: {
      type: "string",
      enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"]
    },
    payloadHash: { type: "string" },
    approvalRequired: { type: "boolean" },
    approvalUrl: { type: "string" },
    expiresAt: { type: "string", format: "date-time" },
    recoverTarget: caTargetSchema,
    action: { type: "string", enum: ["add", "update", "remove"] },
    guardian: caGuardianSchema,
    preview: publicTransactionPreviewSchema
  },
  additionalProperties: false
} as const;

export const caOperationSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: {
    prepareId: { type: "string", minLength: 1 }
  },
  additionalProperties: false
} as const;

export const caOperationSendResultSchema = {
  type: "object",
  required: ["prepareId", "operation", "status", "chainId"],
  properties: {
    prepareId: { type: "string" },
    operation: { type: "string", enum: ["CA_RECOVER", "CA_GUARDIAN_MUTATION"] },
    txId: { type: "string" },
    status: {
      type: "string",
      enum: ["SENT", "TX_PENDING", "CONFIRMED", "FAILED"]
    },
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const caOperationRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;

export { sendInProgressResponseSchema as caOperationSendInProgressSchema };
