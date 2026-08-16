import { allGovernedApprovalOperations } from "../domain/approval-projection.js";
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

const specializedApprovalSummaryOperations: ReadonlySet<string> = new Set([
  "TRANSFER",
  "CONTRACT_WRITE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION"
]);
const approvalSummaryProjectionOperations = allGovernedApprovalOperations.filter(
  (operation) => !specializedApprovalSummaryOperations.has(operation)
);

const approvalProjectionResponseSchema = {
  type: "object",
  required: ["version", "operation", "chainId", "riskLevel", "expiresAt", "payloadHash", "summary", "details"],
  properties: {
    version: { type: "integer", const: 1 },
    operation: {
      type: "string",
      enum: approvalSummaryProjectionOperations
    },
    chainId: chainIdSchema,
    riskLevel: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"] },
    expiresAt: { type: "string", format: "date-time" },
    payloadHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
    summary: { type: "string" },
    details: { type: "object", additionalProperties: true }
  },
  additionalProperties: false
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
    provider: { type: "string", enum: ["LOCAL", "NYXID"] },
    deliveryStatus: {
      type: "string",
      enum: ["QUEUED", "CLAIMED", "RETRY_WAIT", "DELIVERED", "AMBIGUOUS", "FAILED_TERMINAL"]
    },
    externalExpiresAt: { type: "string", format: "date-time" },
    approvalUrl: { type: "string", format: "uri" },
    summary: {
      oneOf: [
        approvalTransferIntentResponseSchema,
        contractWriteIntentResponseSchema,
        caOperationIntentResponseSchema,
        approvalProjectionResponseSchema
      ]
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
