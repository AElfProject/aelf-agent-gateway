import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const rawDetailsSchema = {
  type: "object",
  additionalProperties: true
} as const;

const explorerSearchResultSchema = {
  type: "object",
  required: ["type", "id"],
  properties: {
    type: { type: "string", enum: ["ADDRESS", "TRANSACTION", "BLOCK", "TOKEN", "UNKNOWN"] },
    id: { type: "string" },
    label: { type: "string" },
    address: { type: "string" },
    txId: { type: "string" },
    blockHeight: { type: "number" },
    metadata: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerAddressDetailSchema = {
  type: "object",
  required: ["chainId", "address", "rawDetails"],
  properties: {
    chainId: chainIdSchema,
    address: { type: "string" },
    balance: { type: "string" },
    transactionCount: { type: "number" },
    tokenCount: { type: "number" },
    nftCount: { type: "number" },
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerTransactionDetailSchema = {
  type: "object",
  required: ["chainId", "txId", "status", "rawDetails"],
  properties: {
    chainId: chainIdSchema,
    txId: { type: "string" },
    status: { type: "string", enum: ["PENDING", "CONFIRMED", "FAILED", "UNKNOWN"] },
    from: { type: "string" },
    to: { type: "string" },
    method: { type: "string" },
    blockHeight: { type: "number" },
    timestamp: { type: "string" },
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerBlockDetailSchema = {
  type: "object",
  required: ["chainId", "blockId", "rawDetails"],
  properties: {
    chainId: chainIdSchema,
    blockId: { type: "string" },
    blockHeight: { type: "number" },
    blockHash: { type: "string" },
    transactionCount: { type: "number" },
    timestamp: { type: "string" },
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerStatisticsDetailSchema = {
  type: "object",
  required: ["chainId", "metrics", "rawDetails"],
  properties: {
    chainId: chainIdSchema,
    range: {
      type: "object",
      properties: {
        fromBlock: { type: "number" },
        toBlock: { type: "number" }
      },
      additionalProperties: false
    },
    metrics: rawDetailsSchema,
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerTokenDetailSchema = {
  type: "object",
  required: ["chainId", "tokenId", "rawDetails"],
  properties: {
    chainId: chainIdSchema,
    tokenId: { type: "string" },
    symbol: { type: "string" },
    name: { type: "string" },
    contractAddress: { type: "string" },
    decimals: { type: "number" },
    holders: { type: "number" },
    totalSupply: { type: "string" },
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerNftDetailSchema = {
  type: "object",
  required: ["chainId", "collection", "tokenId", "rawDetails"],
  properties: {
    chainId: chainIdSchema,
    collection: { type: "string" },
    tokenId: { type: "string" },
    name: { type: "string" },
    owner: { type: "string" },
    metadata: rawDetailsSchema,
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const explorerContractEventSchema = {
  type: "object",
  required: ["chainId", "contractAddress"],
  properties: {
    chainId: chainIdSchema,
    contractAddress: { type: "string" },
    eventName: { type: "string" },
    blockHeight: { type: "number" },
    txId: { type: "string" },
    index: { type: "number" },
    data: rawDetailsSchema
  },
  additionalProperties: false
} as const;

const queryIntegerSchema = (minimum: number, maximum?: number, defaultValue?: number) => {
  const integerSchema: Record<string, unknown> = {
    type: "integer",
    minimum
  };
  const stringSchema: Record<string, unknown> = {
    type: "string",
    pattern: minimum === 0 ? "^(0|[1-9][0-9]*)$" : "^[1-9][0-9]*$"
  };

  if (maximum !== undefined) {
    integerSchema.maximum = maximum;
  }
  if (defaultValue !== undefined) {
    integerSchema.default = defaultValue;
  }

  return {
    anyOf: [integerSchema, stringSchema]
  } as const;
};

export const explorerSearchQuerySchema = {
  type: "object",
  required: ["query"],
  properties: {
    query: { type: "string", minLength: 1, maxLength: 128 },
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const explorerAddressParamsSchema = {
  type: "object",
  required: ["address"],
  properties: {
    address: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const explorerTransactionParamsSchema = {
  type: "object",
  required: ["txId"],
  properties: {
    txId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const explorerBlockParamsSchema = {
  type: "object",
  required: ["blockId"],
  properties: {
    blockId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const explorerTokenParamsSchema = {
  type: "object",
  required: ["tokenId"],
  properties: {
    tokenId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const explorerNftParamsSchema = {
  type: "object",
  required: ["collection", "tokenId"],
  properties: {
    collection: { type: "string", minLength: 1, maxLength: 128 },
    tokenId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const explorerContractParamsSchema = {
  type: "object",
  required: ["contractAddress"],
  properties: {
    contractAddress: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const explorerChainQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema
  },
  additionalProperties: false
} as const;

export const explorerStatisticsQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema,
    fromBlock: queryIntegerSchema(0),
    toBlock: queryIntegerSchema(0)
  },
  additionalProperties: false
} as const;

export const explorerContractEventsQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema,
    eventName: { type: "string", minLength: 1, maxLength: 64 },
    fromBlock: queryIntegerSchema(0),
    toBlock: queryIntegerSchema(0),
    limit: queryIntegerSchema(1, 100, 50),
    offset: queryIntegerSchema(0, undefined, 0)
  },
  additionalProperties: false
} as const;

export const explorerSearchResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "query", "results", "rawDetails"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    query: { type: "string" },
    results: {
      type: "array",
      items: explorerSearchResultSchema
    },
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

export const explorerAddressResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "address", "detail"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    address: { type: "string" },
    detail: explorerAddressDetailSchema
  },
  additionalProperties: false
} as const;

export const explorerTransactionResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "txId", "detail"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    txId: { type: "string" },
    detail: explorerTransactionDetailSchema
  },
  additionalProperties: false
} as const;

export const explorerBlockResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "blockId", "detail"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    blockId: { type: "string" },
    detail: explorerBlockDetailSchema
  },
  additionalProperties: false
} as const;

export const explorerStatisticsResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "statistics"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    statistics: explorerStatisticsDetailSchema
  },
  additionalProperties: false
} as const;

export const explorerTokenResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "tokenId", "detail"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    tokenId: { type: "string" },
    detail: explorerTokenDetailSchema
  },
  additionalProperties: false
} as const;

export const explorerNftResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "collection", "tokenId", "detail"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    collection: { type: "string" },
    tokenId: { type: "string" },
    detail: explorerNftDetailSchema
  },
  additionalProperties: false
} as const;

export const explorerContractEventsResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "contractAddress", "events", "rawDetails"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    contractAddress: { type: "string" },
    events: {
      type: "array",
      items: explorerContractEventSchema,
      maxItems: 100
    },
    rawDetails: rawDetailsSchema
  },
  additionalProperties: false
} as const;

export const explorerRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
