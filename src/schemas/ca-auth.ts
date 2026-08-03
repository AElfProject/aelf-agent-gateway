import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const idempotencyKeySchema = {
  type: "string",
  minLength: 8,
  maxLength: 128,
  pattern: "^[\\x21-\\x7e]+$"
} as const;

export const caAuthSessionPublicSchema = {
  type: "object",
  required: [
    "sessionId",
    "purpose",
    "targetId",
    "chainId",
    "status",
    "requiredProofs",
    "acceptedProofs",
    "ready",
    "guardians",
    "expiresAt"
  ],
  properties: {
    sessionId: { type: "string" },
    purpose: { type: "string", enum: ["WALLET_CREATE", "INTENT_SEND"] },
    targetId: { type: "string" },
    chainId: chainIdSchema,
    status: {
      type: "string",
      enum: [
        "CHALLENGE_REQUIRED",
        "PROOF_PENDING",
        "READY",
        "CONSUMED",
        "EXPIRED",
        "FAILED"
      ]
    },
    requiredProofs: { type: "integer", minimum: 0, maximum: 100 },
    acceptedProofs: { type: "integer", minimum: 0, maximum: 100 },
    ready: { type: "boolean" },
    guardians: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        required: ["guardianRef", "type", "display", "verifierOptions"],
        properties: {
          guardianRef: { type: "string" },
          type: { type: "string" },
          display: { type: "string" },
          verifierOptions: {
            type: "array",
            maxItems: 32,
            items: {
              type: "object",
              required: ["verifierId", "name"],
              properties: {
                verifierId: { type: "string" },
                name: { type: "string" }
              },
              additionalProperties: false
            }
          }
        },
        additionalProperties: false
      }
    },
    expiresAt: { type: "string", format: "date-time" }
  },
  additionalProperties: false
} as const;

export const startCaAuthBodySchema = {
  type: "object",
  required: ["purpose", "targetId", "chainId", "idempotencyKey"],
  properties: {
    purpose: { type: "string", enum: ["WALLET_CREATE", "INTENT_SEND"] },
    targetId: { type: "string", minLength: 1, maxLength: 128 },
    chainId: chainIdSchema,
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const caAuthSessionParamsSchema = {
  type: "object",
  required: ["sessionId"],
  properties: {
    sessionId: { type: "string", minLength: 1, maxLength: 128 }
  },
  additionalProperties: false
} as const;

export const sendCaChallengeBodySchema = {
  type: "object",
  required: ["guardianRef", "verifierId", "idempotencyKey"],
  properties: {
    guardianRef: { type: "string", minLength: 1, maxLength: 128 },
    verifierId: { type: "string", minLength: 1, maxLength: 128 },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const submitCaProofBodySchema = {
  type: "object",
  required: ["guardianRef", "verifierId", "verificationCode", "idempotencyKey"],
  properties: {
    guardianRef: { type: "string", minLength: 1, maxLength: 128 },
    verifierId: { type: "string", minLength: 1, maxLength: 128 },
    verificationCode: {
      type: "string",
      minLength: 4,
      maxLength: 32,
      pattern: "^[\\x21-\\x7e]+$",
      writeOnly: true
    },
    idempotencyKey: idempotencyKeySchema
  },
  additionalProperties: false
} as const;

export const caChallengePublicSchema = {
  type: "object",
  required: ["sessionId", "guardianRef", "status", "expiresAt"],
  properties: {
    sessionId: { type: "string" },
    guardianRef: { type: "string" },
    status: { type: "string", const: "CODE_SENT" },
    expiresAt: { type: "string", format: "date-time" }
  },
  additionalProperties: false
} as const;

export const caAuthStartResponses = {
  200: caAuthSessionPublicSchema,
  201: caAuthSessionPublicSchema,
  default: errorEnvelopeSchema
} as const;

export const caAuthChallengeResponses = {
  202: caChallengePublicSchema,
  default: errorEnvelopeSchema
} as const;

export const caAuthSessionResponses = {
  200: caAuthSessionPublicSchema,
  default: errorEnvelopeSchema
} as const;
