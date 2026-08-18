import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const nftSymbolSchema = { type: "string", pattern: "^[A-Z][A-Z0-9]{0,15}-[0-9]{1,16}$" } as const;
const tokenSymbolSchema = { type: "string", pattern: "^[A-Z][A-Z0-9]{0,15}$" } as const;
const decimalSchema = { type: "string", maxLength: 80, pattern: "^(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$" } as const;
const addressSchema = { type: "string", minLength: 8, maxLength: 160 } as const;
const metadataSchema = {
  type: "object",
  maxProperties: 32,
  additionalProperties: { type: "string", maxLength: 1_024 }
} as const;

export const nftSymbolParamsSchema = {
  type: "object",
  required: ["symbol"],
  properties: { symbol: nftSymbolSchema },
  additionalProperties: false
} as const;

export const nftChainQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: { chainId: chainIdSchema },
  additionalProperties: false
} as const;

export const nftQuoteQuerySchema = {
  type: "object",
  required: ["chainId"],
  properties: {
    chainId: chainIdSchema,
    quantity: { ...decimalSchema, default: "1" },
    paymentSymbol: tokenSymbolSchema
  },
  additionalProperties: false
} as const;

function successEnvelope(field: string, schema: object) {
  return {
    type: "object",
    required: ["ok", "traceId", field],
    properties: { ok: { type: "boolean", const: true }, traceId: { type: "string" }, [field]: schema },
    additionalProperties: false
  } as const;
}

const collectionSchema = {
  type: "object",
  required: ["chainId", "symbol", "name", "owner", "issuer", "totalSupply", "itemCount"],
  properties: {
    chainId: chainIdSchema,
    symbol: nftSymbolSchema,
    name: { type: "string", maxLength: 256 },
    description: { type: "string", maxLength: 4_096 },
    owner: addressSchema,
    issuer: addressSchema,
    totalSupply: decimalSchema,
    itemCount: { type: "integer", minimum: 0, maximum: 100_000 },
    imageUrl: { type: "string", maxLength: 2_048 },
    metadata: metadataSchema
  },
  additionalProperties: false
} as const;

const itemSchema = {
  type: "object",
  required: ["chainId", "symbol", "collectionSymbol", "name", "owner", "issuer", "supply", "burnable"],
  properties: {
    chainId: chainIdSchema,
    symbol: nftSymbolSchema,
    collectionSymbol: nftSymbolSchema,
    name: { type: "string", maxLength: 256 },
    description: { type: "string", maxLength: 4_096 },
    owner: addressSchema,
    issuer: addressSchema,
    supply: decimalSchema,
    burnable: { type: "boolean" },
    imageUrl: { type: "string", maxLength: 2_048 },
    metadata: metadataSchema
  },
  additionalProperties: false
} as const;

const marketSchema = {
  type: "object",
  required: ["chainId", "symbol", "listingId", "seller", "quantity", "paymentSymbol", "priceRaw"],
  properties: {
    chainId: chainIdSchema,
    symbol: nftSymbolSchema,
    listingId: { type: "string", maxLength: 128 },
    seller: addressSchema,
    quantity: decimalSchema,
    paymentSymbol: tokenSymbolSchema,
    priceRaw: { type: "string", maxLength: 80, pattern: "^(?:0|[1-9][0-9]*)$" },
    price: decimalSchema,
    startTime: { type: "string", maxLength: 64 },
    expiresAt: { type: "string", maxLength: 64 },
    nftDecimals: { type: "integer", minimum: 0, maximum: 18 },
    paymentDecimals: { type: "integer", minimum: 0, maximum: 18 },
    status: { type: "string", maxLength: 64 }
  },
  additionalProperties: false
} as const;

const quoteSchema = {
  type: "object",
  required: ["chainId", "symbol", "quantity", "paymentSymbol", "unitPrice", "totalPrice", "listingId", "seller", "observedAt", "expiresAt"],
  properties: {
    chainId: chainIdSchema,
    symbol: nftSymbolSchema,
    quantity: decimalSchema,
    paymentSymbol: tokenSymbolSchema,
    unitPrice: decimalSchema,
    totalPrice: decimalSchema,
    listingId: { type: "string", maxLength: 128 },
    seller: addressSchema,
    observedAt: { type: "string", maxLength: 64 },
    expiresAt: { type: "string", maxLength: 64 }
  },
  additionalProperties: false
} as const;

export const nftCollectionResponses = { 200: successEnvelope("collection", collectionSchema), default: errorEnvelopeSchema } as const;
export const nftItemResponses = { 200: successEnvelope("item", itemSchema), default: errorEnvelopeSchema } as const;
export const nftMarketResponses = { 200: successEnvelope("market", marketSchema), default: errorEnvelopeSchema } as const;
export const nftQuoteResponses = { 200: successEnvelope("quote", quoteSchema), default: errorEnvelopeSchema } as const;
