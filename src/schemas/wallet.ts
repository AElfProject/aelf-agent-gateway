import { chainIdSchema, idempotencyKeySchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

export const walletTypeJsonSchema = {
  $id: "WalletType",
  type: "string",
  enum: ["EOA", "CA"]
} as const;

export const walletPublicSchema = {
  type: "object",
  required: ["walletId", "walletType", "baseAddress", "addresses", "active", "secretExported"],
  properties: {
    walletId: { type: "string" },
    walletType: walletTypeJsonSchema,
    label: { type: "string" },
    baseAddress: { type: "string" },
    caHash: { type: "string" },
    caAddress: { type: "string" },
    addresses: {
      type: "object",
      required: ["AELF", "tDVV"],
      properties: {
        AELF: { type: "string" },
        tDVV: { type: "string" }
      },
      additionalProperties: false
    },
    active: { type: "boolean" },
    secretExported: { type: "boolean", const: false }
  },
  additionalProperties: false
} as const;

export const createWalletBodySchema = {
  type: "object",
  required: ["idempotencyKey"],
  properties: {
    walletType: { type: "string", enum: ["EOA", "CA"], default: "EOA" },
    label: { type: "string", minLength: 1, maxLength: 120 },
    idempotencyKey: idempotencyKeySchema,
    chainId: chainIdSchema,
    loginIdentifier: {
      type: "object",
      required: ["type", "value"],
      properties: {
        type: { type: "string", const: "EMAIL" },
        value: { type: "string", minLength: 3, maxLength: 254, format: "email" }
      },
      additionalProperties: false
    }
  },
  allOf: [
    {
      if: {
        required: ["walletType"],
        properties: { walletType: { const: "CA" } }
      },
      then: {
        required: ["chainId", "loginIdentifier"],
        properties: { chainId: { const: "tDVV" } }
      },
      else: {
        not: { anyOf: [{ required: ["chainId"] }, { required: ["loginIdentifier"] }] }
      }
    }
  ],
  additionalProperties: false
} as const;

export const walletProvisionPublicSchema = {
  type: "object",
  required: ["provisioningId", "walletType", "status", "expiresAt"],
  properties: {
    provisioningId: { type: "string" },
    walletType: walletTypeJsonSchema,
    status: {
      type: "string",
      enum: ["PENDING", "AUTH_REQUIRED", "PROVISIONING", "ACTIVE", "FAILED"]
    },
    walletId: { type: "string" },
    authSessionId: { type: "string" },
    maskedIdentifier: { type: "string" },
    expiresAt: { type: "string", format: "date-time" }
  },
  additionalProperties: false
} as const;

export const walletListResponseSchema = {
  type: "array",
  items: walletPublicSchema
} as const;

export const walletParamsSchema = {
  type: "object",
  required: ["walletId"],
  properties: {
    walletId: { type: "string", minLength: 1 }
  },
  additionalProperties: false
} as const;

export const walletProvisionParamsSchema = {
  type: "object",
  required: ["provisioningId"],
  properties: {
    provisioningId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const walletRouteResponses = {
  200: walletPublicSchema,
  default: errorEnvelopeSchema
} as const;

export const walletCreateRouteResponses = {
  201: walletPublicSchema,
  202: walletProvisionPublicSchema,
  default: errorEnvelopeSchema
} as const;

export const walletProvisionRouteResponses = {
  200: walletProvisionPublicSchema,
  default: errorEnvelopeSchema
} as const;
