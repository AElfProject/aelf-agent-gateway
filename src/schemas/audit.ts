export const chainIdJsonSchema = {
  $id: "ChainId",
  type: "string",
  enum: ["AELF", "tDVV"]
} as const;

export const riskLevelJsonSchema = {
  $id: "RiskLevel",
  type: "string",
  enum: ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"]
} as const;

export const auditEventPublicJsonSchema = {
  $id: "AuditEventPublic",
  type: "object",
  required: ["id", "traceId", "operationId", "status", "createdAt"],
  properties: {
    id: { type: "string" },
    traceId: { type: "string" },
    operationId: { type: "string" },
    walletId: { type: "string" },
    chainId: { $ref: "ChainId#" },
    txId: { type: "string" },
    riskLevel: { $ref: "RiskLevel#" },
    status: { type: "string" },
    errorCode: { type: "string" },
    createdAt: { type: "string", format: "date-time" }
  }
} as const;

export const auditEventPublicOpenApiSchema = {
  type: "object",
  required: ["id", "traceId", "operationId", "status", "createdAt"],
  properties: {
    id: { type: "string" },
    traceId: { type: "string" },
    operationId: { type: "string" },
    walletId: { type: "string" },
    chainId: { $ref: "#/components/schemas/ChainId" },
    txId: { type: "string" },
    riskLevel: { $ref: "#/components/schemas/RiskLevel" },
    status: { type: "string" },
    errorCode: { type: "string" },
    createdAt: { type: "string", format: "date-time" }
  }
} as const;

export const auditEventListSchema = {
  type: "array",
  items: { $ref: "AuditEventPublic#" }
} as const;

export const auditEventsQuerySchema = {
  type: "object",
  properties: {
    limit: {
      type: "integer",
      default: 50,
      minimum: 1,
      maximum: 500
    }
  },
  additionalProperties: false
} as const;
