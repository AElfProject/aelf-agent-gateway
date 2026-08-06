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

const approvalProjectionResponseSchema = {
  type: "object",
  required: ["version", "operation", "chainId", "riskLevel", "expiresAt", "payloadHash", "summary", "details"],
  properties: {
    version: { type: "integer", const: 1 },
    operation: {
      type: "string",
      enum: [
        "AWAKEN_SWAP_APPROVE",
        "AWAKEN_SWAP",
        "DAO_PROPOSAL_CREATE",
        "DAO_VOTE",
        "NFT_COLLECTION_CREATE_APPROVE",
        "NFT_COLLECTION_CREATE",
        "NFT_ITEM_CREATE",
        "NFT_LIST_APPROVE",
        "NFT_LIST",
        "NFT_BUY_APPROVE",
        "NFT_BUY",
        "NFT_TRANSFER"
      ]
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
