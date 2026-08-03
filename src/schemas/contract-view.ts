import { contractAllowlistRiskLevels } from "../domain/contract-allowlist.js";
import { chainIdSchema } from "./common.js";
import { errorEnvelopeSchema } from "./errors.js";

const paramsSchema = {
  type: "object",
  additionalProperties: true
} as const;

export const contractViewBodySchema = {
  type: "object",
  required: ["chainId", "contractAddress", "methodName"],
  properties: {
    chainId: chainIdSchema,
    contractAddress: { type: "string", minLength: 1, maxLength: 256 },
    methodName: { type: "string", minLength: 1, maxLength: 128 },
    params: paramsSchema
  },
  additionalProperties: false
} as const;

export const contractViewResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "chainId", "contractAddress", "methodName", "riskLevel", "result"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    chainId: chainIdSchema,
    contractAddress: { type: "string" },
    methodName: { type: "string" },
    riskLevel: {
      type: "string",
      enum: contractAllowlistRiskLevels
    },
    result: {}
  },
  additionalProperties: false
} as const;

export const contractViewRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
