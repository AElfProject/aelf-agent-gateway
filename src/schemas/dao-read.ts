import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const idSchema = { type: "string", pattern: "^[A-Za-z0-9._:-]{1,128}$" } as const;
const decimalSchema = { type: "string", maxLength: 80, pattern: "^(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$" } as const;
const addressSchema = { type: "string", minLength: 8, maxLength: 160 } as const;
const pageProperties = {
  limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
  offset: { type: "integer", minimum: 0, maximum: 10_000, default: 0 }
} as const;

export const daoProposalParamsSchema = {
  type: "object",
  required: ["proposalId"],
  properties: { proposalId: idSchema },
  additionalProperties: false
} as const;

export const daoNetworkProposalListQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: { chainId: chainIdSchema, ...pageProperties, proposalType: { type: "integer", minimum: 0, maximum: 100 } },
  additionalProperties: false
} as const;

export const daoChainQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: { chainId: chainIdSchema },
  additionalProperties: false
} as const;

export const daoProposalContextQuerySchema = {
  type: "object",
  required: ["chainId", "walletId", "daoId"],
  properties: { chainId: chainIdSchema, walletId: idSchema, daoId: idSchema },
  additionalProperties: false
} as const;

export const daoDiscussionQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema,
    ...pageProperties,
    alias: { type: "string", pattern: "^[A-Za-z0-9._-]{1,128}$" }
  },
  additionalProperties: false
} as const;

const proposalSummarySchema = {
  type: "object",
  required: ["proposalId"],
  properties: {
    proposalId: idSchema,
    title: { type: "string", maxLength: 512 },
    status: { type: "string", maxLength: 64 },
    proposer: addressSchema,
    proposalType: { type: "string", maxLength: 64 },
    createdAt: { type: "string", maxLength: 64 },
    expiresAt: { type: "string", maxLength: 64 }
  },
  additionalProperties: false
} as const;

const proposalDetailSchema = {
  ...proposalSummarySchema,
  required: ["chainId", "proposalId"],
  properties: {
    ...proposalSummarySchema.properties,
    chainId: chainIdSchema,
    description: { type: "string", maxLength: 4_096 },
    organizationAddress: addressSchema,
    targetAddress: addressSchema,
    methodName: { type: "string", maxLength: 128 },
    approvals: decimalSchema,
    rejections: decimalSchema,
    abstentions: decimalSchema
  }
} as const;

function successEnvelope(field: string, schema: object) {
  return {
    type: "object",
    required: ["ok", "traceId", field],
    properties: { ok: { type: "boolean", const: true }, traceId: { type: "string" }, [field]: schema },
    additionalProperties: false
  } as const;
}

export const daoNetworkProposalListResponses = {
  200: successEnvelope("proposals", {
    type: "object",
    required: ["chainId", "offset", "limit", "total", "items"],
    properties: {
      chainId: chainIdSchema,
      offset: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      total: { type: "integer", minimum: 0 },
      items: { type: "array", maxItems: 100, items: proposalSummarySchema }
    },
    additionalProperties: false
  }),
  default: errorEnvelopeSchema
} as const;

export const daoNetworkProposalResponses = { 200: successEnvelope("proposal", proposalDetailSchema), default: errorEnvelopeSchema } as const;
export const daoProposalContextResponses = {
  200: successEnvelope("context", {
    type: "object",
    required: ["chainId", "proposalId", "daoId", "address", "canVote", "hasVoted"],
    properties: {
      chainId: chainIdSchema,
      proposalId: idSchema,
      daoId: idSchema,
      address: addressSchema,
      canVote: { type: "boolean" },
      hasVoted: { type: "boolean" },
      voteOption: { type: "string", maxLength: 32 },
      votingPower: decimalSchema,
      balance: decimalSchema,
      allowance: decimalSchema
    },
    additionalProperties: false
  }),
  default: errorEnvelopeSchema
} as const;

export const daoDiscussionResponses = {
  200: successEnvelope("discussions", {
    type: "object",
    required: ["chainId", "proposalId", "offset", "limit", "total", "items"],
    properties: {
      chainId: chainIdSchema,
      proposalId: idSchema,
      offset: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      total: { type: "integer", minimum: 0 },
      items: {
        type: "array",
        maxItems: 100,
        items: {
          type: "object",
          required: ["id", "proposalId", "content"],
          properties: {
            id: idSchema,
            proposalId: idSchema,
            author: addressSchema,
            alias: { type: "string", maxLength: 128 },
            content: { type: "string", maxLength: 4_096 },
            parentId: idSchema,
            createdAt: { type: "string", maxLength: 64 }
          },
          additionalProperties: false
        }
      }
    },
    additionalProperties: false
  }),
  default: errorEnvelopeSchema
} as const;
