import type { ChainId } from "./common.js";
import { idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";
import { sendInProgressResponseSchema, transferSendResultSchema } from "./transfer.js";

export type TokenSeedStatus = "AVAILABLE" | "AUCTION" | "REGISTERED" | "UNKNOWN";

export interface TokenSeedQuoteQuery {
  symbol: string;
}

export interface TokenSeedQuotePublic {
  symbol: string;
  tokenType: "FT";
  status: TokenSeedStatus;
  priceSymbol?: "ELF";
  priceAmount?: string;
  quoteId: string;
  contractSetHash: string;
  quotedAt: string;
  expiresAt: string;
}

export interface TokenBudgetAuthorizationInput {
  authorizationId: string;
  approvedCap: string;
  projectedExposure: string;
  expectedFee: string;
  reserve: string;
  expectedPrerequisiteCount: number;
  expiresAt: string;
}

export interface PrepareTokenSeedPurchaseInput {
  walletId: string;
  chainId: "AELF";
  symbol: string;
  issueTo: string;
  quoteId: string;
  maximumPayment: string;
  tokenBudget: TokenBudgetAuthorizationInput;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

export interface PrepareTokenCreateInput {
  walletId: string;
  chainId: "AELF";
  purchasePrepareId: string;
  symbol: string;
  tokenName: string;
  totalSupply: string;
  decimals: number;
  issuer: string;
  targetIssueChain: "tDVV";
  isBurnable: boolean;
  externalInformation: Record<string, string>;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

export interface PrepareTokenIssueInput {
  walletId: string;
  chainId: "tDVV";
  createPrepareId: string;
  symbol: string;
  amount: string;
  recipient: string;
  memo?: string;
  idempotencyKey: string;
}

export interface SendTokenIntentInput {
  prepareId: string;
}

export type TokenLifecycleOperation =
  | "TOKEN_SEED_PAYMENT_APPROVE"
  | "TOKEN_SEED_PURCHASE"
  | "TOKEN_SEED_APPROVE"
  | "TOKEN_CREATE"
  | "TOKEN_ISSUE";

export interface TokenIntentPublic {
  prepareId: string;
  approvalId?: string;
  approvalUrl?: string;
  status: string;
  operation: TokenLifecycleOperation;
  stage: "PREREQUISITE" | "TARGET";
  chainId: ChainId;
  riskLevel: "HIGH";
  approvalRequired: boolean;
  expiresAt: string;
  preview: {
    operation: TokenLifecycleOperation;
    stage: "PREREQUISITE" | "TARGET";
    chainId: ChainId;
    summary: Record<string, unknown>;
    payloadHash: string;
    riskLevel: "HIGH";
    expiresAt: string;
  };
}

const tokenSymbolSchema = {
  type: "string",
  minLength: 1,
  maxLength: 10,
  pattern: "^[A-Z]{1,10}$"
} as const;

const identifierSchema = {
  type: "string",
  minLength: 1,
  maxLength: 128,
  pattern: "^[A-Za-z0-9._:-]+$"
} as const;

const publicAddressSchema = {
  type: "string",
  minLength: 8,
  maxLength: 160
} as const;

const canonicalPositiveDecimalSchema = {
  type: "string",
  minLength: 1,
  maxLength: 80,
  pattern: "^(?=.*[1-9])(?:0|[1-9][0-9]*)(?:\\.[0-9]*[1-9])?$"
} as const;

const canonicalPositiveIntegerSchema = {
  type: "string",
  minLength: 1,
  maxLength: 19,
  pattern: "^[1-9][0-9]*$"
} as const;

const digestSchema = {
  type: "string",
  minLength: 64,
  maxLength: 64,
  pattern: "^[a-f0-9]{64}$"
} as const;

const dateTimeSchema = {
  type: "string",
  format: "date-time",
  maxLength: 64
} as const;

const tokenBudgetAuthorizationSchema = {
  type: "object",
  required: [
    "authorizationId",
    "approvedCap",
    "projectedExposure",
    "expectedFee",
    "reserve",
    "expectedPrerequisiteCount",
    "expiresAt"
  ],
  properties: {
    authorizationId: identifierSchema,
    approvedCap: canonicalPositiveDecimalSchema,
    projectedExposure: canonicalPositiveDecimalSchema,
    expectedFee: canonicalPositiveDecimalSchema,
    reserve: canonicalPositiveDecimalSchema,
    expectedPrerequisiteCount: { type: "integer", minimum: 0, maximum: 4 },
    expiresAt: dateTimeSchema
  },
  additionalProperties: false
} as const;

export const tokenSeedQuoteQuerySchema = {
  type: "object",
  required: ["symbol"],
  properties: { symbol: tokenSymbolSchema },
  additionalProperties: false
} as const;

export const tokenSeedPurchasePrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "symbol",
    "issueTo",
    "quoteId",
    "maximumPayment",
    "tokenBudget",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: { type: "string", const: "AELF" },
    symbol: tokenSymbolSchema,
    issueTo: publicAddressSchema,
    quoteId: digestSchema,
    maximumPayment: canonicalPositiveDecimalSchema,
    tokenBudget: tokenBudgetAuthorizationSchema,
    idempotencyKey: idempotencyKeySchema,
    prerequisitePrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

const externalInformationSchema = {
  type: "object",
  maxProperties: 16,
  propertyNames: {
    minLength: 1,
    maxLength: 64,
    pattern: "^[A-Za-z0-9_.-]+$"
  },
  additionalProperties: {
    type: "string",
    maxLength: 512
  }
} as const;

export const tokenCreatePrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "purchasePrepareId",
    "symbol",
    "tokenName",
    "totalSupply",
    "decimals",
    "issuer",
    "targetIssueChain",
    "isBurnable",
    "externalInformation",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: { type: "string", const: "AELF" },
    purchasePrepareId: identifierSchema,
    symbol: tokenSymbolSchema,
    tokenName: { type: "string", minLength: 1, maxLength: 128 },
    totalSupply: canonicalPositiveIntegerSchema,
    decimals: { type: "integer", minimum: 0, maximum: 18 },
    issuer: publicAddressSchema,
    targetIssueChain: { type: "string", const: "tDVV" },
    isBurnable: { type: "boolean" },
    externalInformation: externalInformationSchema,
    idempotencyKey: idempotencyKeySchema,
    prerequisitePrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

export const tokenIssuePrepareBodySchema = {
  type: "object",
  required: [
    "walletId",
    "chainId",
    "createPrepareId",
    "symbol",
    "amount",
    "recipient",
    "idempotencyKey"
  ],
  properties: {
    walletId: identifierSchema,
    chainId: { type: "string", const: "tDVV" },
    createPrepareId: identifierSchema,
    symbol: tokenSymbolSchema,
    amount: canonicalPositiveIntegerSchema,
    recipient: publicAddressSchema,
    memo: { type: "string", maxLength: 256 },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const tokenSendBodySchema = {
  type: "object",
  required: ["prepareId"],
  properties: {
    prepareId: identifierSchema
  },
  additionalProperties: false
} as const;

const tokenSeedQuoteResponseSchema = {
  type: "object",
  required: [
    "symbol",
    "tokenType",
    "status",
    "quoteId",
    "contractSetHash",
    "quotedAt",
    "expiresAt"
  ],
  properties: {
    symbol: tokenSymbolSchema,
    tokenType: { type: "string", const: "FT" },
    status: {
      type: "string",
      enum: ["AVAILABLE", "AUCTION", "REGISTERED", "UNKNOWN"]
    },
    priceSymbol: { type: "string", const: "ELF" },
    priceAmount: canonicalPositiveDecimalSchema,
    quoteId: digestSchema,
    contractSetHash: digestSchema,
    quotedAt: dateTimeSchema,
    expiresAt: dateTimeSchema
  },
  additionalProperties: false
} as const;

const tokenOperationSchema = {
  type: "string",
  enum: [
    "TOKEN_SEED_PAYMENT_APPROVE",
    "TOKEN_SEED_PURCHASE",
    "TOKEN_SEED_APPROVE",
    "TOKEN_CREATE",
    "TOKEN_ISSUE"
  ]
} as const;

const tokenIntentPublicSummarySchema = {
  type: "object",
  properties: {
    symbol: tokenSymbolSchema,
    priceSymbol: { type: "string", const: "ELF" },
    paymentAmount: canonicalPositiveDecimalSchema,
    paymentDecimals: { type: "integer", minimum: 0, maximum: 18 },
    allowanceMode: { type: "string", const: "exact" },
    quoteId: digestSchema,
    quotedAt: dateTimeSchema,
    quoteExpiresAt: dateTimeSchema,
    contractSetHash: digestSchema,
    maximumPayment: canonicalPositiveDecimalSchema,
    approvedTokenCap: canonicalPositiveDecimalSchema,
    projectedExposure: canonicalPositiveDecimalSchema,
    expectedFee: canonicalPositiveDecimalSchema,
    reserve: canonicalPositiveDecimalSchema,
    expectedPrerequisiteCount: { type: "integer", minimum: 0, maximum: 4 },
    prerequisitePrepareId: {
      anyOf: [identifierSchema, { type: "null" }]
    },
    deadline: dateTimeSchema,
    tokenName: { type: "string", minLength: 1, maxLength: 128 },
    seedSymbol: {
      type: "string",
      minLength: 6,
      maxLength: 21,
      pattern: "^SEED-[1-9][0-9]{0,15}$"
    },
    totalSupply: canonicalPositiveIntegerSchema,
    decimals: { type: "integer", minimum: 0, maximum: 18 },
    isBurnable: { type: "boolean" },
    issueChain: { type: "string", const: "tDVV" },
    purchasePrepareId: identifierSchema,
    amount: canonicalPositiveIntegerSchema,
    maxIssueAmount: canonicalPositiveIntegerSchema,
    remainingSupply: {
      type: "string",
      minLength: 1,
      maxLength: 20,
      pattern: "^(?:0|[1-9][0-9]*)$"
    },
    createPrepareId: identifierSchema
  },
  additionalProperties: false
} as const;

const tokenIntentResponseSchema = {
  type: "object",
  required: [
    "prepareId",
    "status",
    "operation",
    "stage",
    "chainId",
    "riskLevel",
    "approvalRequired",
    "expiresAt",
    "preview"
  ],
  properties: {
    prepareId: identifierSchema,
    approvalId: identifierSchema,
    approvalUrl: { type: "string", format: "uri", maxLength: 2_048 },
    status: {
      type: "string",
      enum: [
        "PENDING_APPROVAL",
        "APPROVED",
        "DENIED",
        "EXPIRED",
        "SENT",
        "TX_PENDING",
        "CONFIRMED",
        "FAILED"
      ]
    },
    operation: tokenOperationSchema,
    stage: { type: "string", enum: ["PREREQUISITE", "TARGET"] },
    chainId: { type: "string", enum: ["AELF", "tDVV"] },
    riskLevel: { type: "string", const: "HIGH" },
    approvalRequired: { type: "boolean" },
    expiresAt: dateTimeSchema,
    preview: {
      type: "object",
      required: [
        "operation",
        "stage",
        "chainId",
        "summary",
        "payloadHash",
        "riskLevel",
        "expiresAt"
      ],
      properties: {
        operation: tokenOperationSchema,
        stage: { type: "string", enum: ["PREREQUISITE", "TARGET"] },
        chainId: { type: "string", enum: ["AELF", "tDVV"] },
        summary: tokenIntentPublicSummarySchema,
        payloadHash: digestSchema,
        riskLevel: { type: "string", const: "HIGH" },
        expiresAt: dateTimeSchema
      },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

export const tokenQuoteResponses = {
  200: tokenSeedQuoteResponseSchema,
  default: errorEnvelopeSchema
} as const;

export const tokenPrepareResponses = {
  201: tokenIntentResponseSchema,
  default: errorEnvelopeSchema
} as const;

export const tokenSendResponses = {
  200: transferSendResultSchema,
  202: sendInProgressResponseSchema,
  default: errorEnvelopeSchema
} as const;
