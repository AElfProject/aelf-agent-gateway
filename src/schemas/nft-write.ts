import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";
import { sendInProgressResponseSchema, transferSendResultSchema } from "./transfer.js";

const collectionSymbolSchema = {
  type: "string",
  maxLength: 18,
  pattern: "^[A-Z][A-Z0-9]{0,15}-0$"
} as const;

const itemSymbolSchema = {
  type: "string",
  maxLength: 32,
  pattern: "^[A-Z][A-Z0-9]{0,15}-[1-9][0-9]{0,15}$"
} as const;

const tokenSymbolSchema = {
  type: "string",
  maxLength: 16,
  pattern: "^[A-Z][A-Z0-9]{0,15}$"
} as const;

const seedSymbolSchema = {
  type: "string",
  maxLength: 21,
  pattern: "^SEED-[1-9][0-9]{0,15}$"
} as const;

const aelfExecutionChainSchema = {
  type: "string",
  enum: ["AELF"]
} as const;

const positiveIntegerStringSchema = {
  type: "string",
  minLength: 1,
  maxLength: 19,
  pattern: "^[1-9][0-9]*$"
} as const;

const positiveDecimalSchema = {
  type: "string",
  minLength: 1,
  maxLength: 80,
  pattern: "^(?=.*[1-9])(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$"
} as const;

const identifierSchema = {
  type: "string",
  minLength: 1,
  maxLength: 128,
  pattern: "^[A-Za-z0-9._:-]+$"
} as const;

const metadataSchema = {
  type: "object",
  maxProperties: 32,
  propertyNames: { minLength: 1, maxLength: 128 },
  additionalProperties: { type: "string", maxLength: 1_024 }
} as const;

const createProperties = {
  walletId: identifierSchema,
  chainId: chainIdSchema,
  name: { type: "string", minLength: 1, maxLength: 128 },
  totalSupply: positiveIntegerStringSchema,
  burnable: { type: "boolean" },
  metadata: metadataSchema,
  royaltyBps: { type: "integer", minimum: 0, maximum: 10_000 },
  feeSymbol: tokenSymbolSchema,
  maxFee: positiveDecimalSchema,
  idempotencyKey: idempotencyKeySchema
} as const;

export const nftCollectionPrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "issueChainId",
    "symbol",
    "seedSymbol",
    "name",
    "totalSupply",
    "burnable",
    "feeSymbol",
    "maxFee",
    "idempotencyKey"
  ],
  properties: {
    ...createProperties,
    chainId: aelfExecutionChainSchema,
    issueChainId: chainIdSchema,
    symbol: collectionSymbolSchema,
    seedSymbol: seedSymbolSchema,
    purchasePrepareId: identifierSchema,
    prerequisitePrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

export const nftCollectionSeedQuoteParamsSchema = {
  type: "object",
  required: ["symbol"],
  properties: {
    symbol: { type: "string", enum: ["NYXART-0", "NYXARTA-0"] }
  },
  additionalProperties: false
} as const;

export const nftCollectionSeedQuoteResponseSchema = {
  type: "object",
  required: [
    "assetType",
    "providerTokenType",
    "symbol",
    "available",
    "quotedAt",
    "expiresAt",
    "contractSetHash",
    "quoteDigest"
  ],
  properties: {
    assetType: { type: "string", enum: ["NFT_COLLECTION"] },
    providerTokenType: { type: "string", enum: ["NFT"] },
    symbol: { type: "string", enum: ["NYXART-0", "NYXARTA-0"] },
    available: { type: "boolean" },
    priceSymbol: { type: "string", enum: ["ELF"] },
    price: positiveDecimalSchema,
    priceRaw: positiveIntegerStringSchema,
    quotedAt: { type: "string", format: "date-time" },
    expiresAt: { type: "string", format: "date-time" },
    contractSetHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
    quoteDigest: { type: "string", pattern: "^[a-f0-9]{64}$" }
  },
  additionalProperties: false
} as const;

export const nftSeedPurchasePrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "symbol",
    "assetType",
    "issueTo",
    "maxPrice",
    "quoteDigest",
    "issuedQuote",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: aelfExecutionChainSchema,
    symbol: { type: "string", enum: ["NYXART-0", "NYXARTA-0"] },
    assetType: { type: "string", enum: ["NFT_COLLECTION"] },
    issueTo: { type: "string", minLength: 8, maxLength: 160 },
    maxPrice: positiveDecimalSchema,
    quoteDigest: { type: "string", pattern: "^[a-f0-9]{64}$" },
    issuedQuote: nftCollectionSeedQuoteResponseSchema,
    idempotencyKey: idempotencyKeySchema,
    prerequisitePrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

export const nftItemPrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "parentSymbol",
    "symbol",
    "name",
    "totalSupply",
    "burnable",
    "feeSymbol",
    "maxFee",
    "idempotencyKey"
  ],
  properties: {
    ...createProperties,
    parentSymbol: collectionSymbolSchema,
    symbol: itemSymbolSchema
  },
  additionalProperties: false
} as const;

export const nftListingPrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "symbol",
    "quantity",
    "paymentSymbol",
    "paymentAmount",
    "listingDurationSeconds",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: chainIdSchema,
    symbol: itemSymbolSchema,
    quantity: positiveDecimalSchema,
    paymentSymbol: tokenSymbolSchema,
    paymentAmount: positiveDecimalSchema,
    listingDurationSeconds: { type: "integer", minimum: 60, maximum: 31_536_000 },
    idempotencyKey: idempotencyKeySchema,
    prerequisitePrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

export const nftPurchasePrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "symbol",
    "listingId",
    "quantity",
    "paymentSymbol",
    "maxPayment",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: chainIdSchema,
    symbol: itemSymbolSchema,
    listingId: identifierSchema,
    quantity: positiveIntegerStringSchema,
    paymentSymbol: tokenSymbolSchema,
    maxPayment: positiveDecimalSchema,
    idempotencyKey: idempotencyKeySchema,
    prerequisitePrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

export const nftTransferPrepareBodySchema = {
  type: "object",
  required: ["walletId", "chainId", "symbol", "quantity", "recipient", "idempotencyKey"],
  properties: {
    walletId: identifierSchema,
    chainId: chainIdSchema,
    symbol: itemSymbolSchema,
    quantity: positiveIntegerStringSchema,
    recipient: { type: "string", minLength: 8, maxLength: 160 },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const nftSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: { prepareId: identifierSchema },
  additionalProperties: false
} as const;

const nftOperationSchema = {
  type: "string",
  enum: [
    "NFT_COLLECTION_CREATE_APPROVE",
    "NFT_COLLECTION_CREATE",
    "NFT_ITEM_CREATE",
    "NFT_LIST_APPROVE",
    "NFT_LIST",
    "NFT_BUY_APPROVE",
    "NFT_BUY",
    "NFT_TRANSFER",
    "NFT_SEED_PAYMENT_APPROVE",
    "TOKEN_SEED_PURCHASE"
  ]
} as const;

const workflowStageSchema = {
  type: "string",
  enum: ["PREREQUISITE", "TARGET"]
} as const;

export const nftIntentResponseSchema = {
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
    operation: nftOperationSchema,
    stage: workflowStageSchema,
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
        operation: nftOperationSchema,
        stage: workflowStageSchema,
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

export const nftPrepareResponses = {
  200: nftIntentResponseSchema,
  default: errorEnvelopeSchema
} as const;

export const nftSendResponses = {
  200: transferSendResultSchema,
  202: sendInProgressResponseSchema,
  default: errorEnvelopeSchema
} as const;
