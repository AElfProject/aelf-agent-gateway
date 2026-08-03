import { chainIdSchema } from "./common.js";
import { caOperationIntentResponseSchema } from "./ca-operations.js";
import { contractWriteIntentResponseSchema } from "./contract-write.js";
import { errorEnvelopeSchema } from "./errors.js";
import { transferIntentResponseSchema } from "./transfer.js";

const approvalTransferIntentResponseSchema = {
  ...transferIntentResponseSchema,
  properties: {
    ...transferIntentResponseSchema.properties,
    memo: { type: "string" }
  }
} as const;

export const approvalParamsSchema = {
  type: "object",
  required: ["approvalId"],
  properties: {
    approvalId: { type: "string", minLength: 1 }
  },
  additionalProperties: false
} as const;

export const approvalDecisionBodySchema = {
  type: "object",
  required: ["decision"],
  properties: {
    decision: { type: "string", enum: ["APPROVE", "DENY"] }
  },
  additionalProperties: false
} as const;

export const approvalSummarySchema = {
  type: "object",
  required: ["approvalId", "prepareId", "status", "expiresAt", "summary"],
  properties: {
    approvalId: { type: "string" },
    prepareId: { type: "string" },
    status: { type: "string", enum: ["PENDING", "APPROVED", "DENIED", "EXPIRED"] },
    expiresAt: { type: "string", format: "date-time" },
    decidedAt: { type: "string", format: "date-time" },
    summary: {
      oneOf: [approvalTransferIntentResponseSchema, contractWriteIntentResponseSchema, caOperationIntentResponseSchema]
    },
    riskLevel: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"] },
    chainId: chainIdSchema,
    walletId: { type: "string" }
  },
  additionalProperties: false
} as const;

export const approvalRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
