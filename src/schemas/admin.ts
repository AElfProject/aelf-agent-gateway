import { errorEnvelopeSchema } from "./errors.js";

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

export const adminAuditEventsQuerySchema = {
  type: "object",
  properties: {
    limit: queryIntegerSchema(1, 500, 50),
    offset: queryIntegerSchema(0),
    status: {
      type: "string",
      enum: ["SUCCESS", "FAILURE"]
    },
    operationId: {
      type: "string",
      minLength: 1,
      maxLength: 120
    },
    walletId: {
      type: "string",
      minLength: 1,
      maxLength: 128
    }
  },
  additionalProperties: false
} as const;

export const adminAuditExportQuerySchema = {
  type: "object",
  required: ["format"],
  properties: {
    ...adminAuditEventsQuerySchema.properties,
    format: {
      type: "string",
      enum: ["jsonl", "csv"]
    }
  },
  additionalProperties: false
} as const;

export const adminAuditEventListResponseSchema = {
  type: "array",
  items: { $ref: "AuditEventPublic#" }
} as const;

export const adminAuditEventExportResponseSchema = {
  type: "string"
} as const;

const operatorChainReadinessSchema = {
  type: "object",
  required: ["configured", "status"],
  properties: {
    configured: { type: "boolean" },
    status: { type: "string", enum: ["ready", "degraded"] }
  },
  additionalProperties: false
} as const;

const operatorDomainPhaseReadinessSchema = {
  type: "object",
  required: ["configured", "status"],
  properties: {
    configured: { type: "boolean" },
    status: { type: "string", enum: ["ready", "degraded", "disabled"] }
  },
  additionalProperties: false
} as const;

const operatorDomainProviderReadinessSchema = {
  type: "object",
  required: ["enabled", "read", "prepare", "send"],
  properties: {
    enabled: { type: "boolean" },
    read: operatorDomainPhaseReadinessSchema,
    prepare: operatorDomainPhaseReadinessSchema,
    send: operatorDomainPhaseReadinessSchema
  },
  additionalProperties: false
} as const;

const operatorTokenReadinessSchema = {
  type: "object",
  required: ["status", "quote", "contracts"],
  properties: {
    status: { type: "string", enum: ["ready", "degraded", "disabled"] },
    quote: {
      type: "object",
      required: ["status"],
      properties: {
        status: {
          type: "string",
          enum: ["missing", "fresh", "stale", "expired", "unknown"]
        }
      },
      additionalProperties: false
    },
    contracts: {
      type: "object",
      required: ["status"],
      properties: {
        status: { type: "string", enum: ["ready", "incomplete"] }
      },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

export const operatorReadinessResponseSchema = {
  type: "object",
  required: [
    "ok",
    "traceId",
    "generatedAt",
    "status",
    "storage",
    "audit",
    "approvals",
    "approvalProvider",
    "poller",
    "catalog",
    "writeMode",
    "worker",
    "eoa",
    "ca",
    "nodes",
    "aelfscan",
    "identity",
    "dispatch",
    "token",
    "domainProviders"
  ],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    generatedAt: { type: "string", format: "date-time" },
    status: { type: "string", enum: ["ready", "degraded"] },
    writeMode: {
      type: "object",
      required: ["mode", "status"],
      properties: {
        mode: { type: "string", enum: ["enabled", "disabled"] },
        status: { type: "string", enum: ["ready", "disabled"] }
      },
      additionalProperties: false
    },
    worker: {
      type: "object",
      required: ["mode", "enabled", "configured", "healthy", "status"],
      properties: {
        mode: { type: "string", enum: ["disabled", "managed", "external"] },
        enabled: { type: "boolean" },
        configured: { type: "boolean" },
        healthy: { type: "boolean" },
        status: { type: "string", enum: ["ready", "degraded", "disabled"] }
      },
      additionalProperties: false
    },
    eoa: {
      type: "object",
      required: ["enabled", "configured", "providerMode", "status"],
      properties: {
        enabled: { type: "boolean" },
        configured: { type: "boolean" },
        providerMode: { type: "string", enum: ["mock", "real"] },
        status: { type: "string", enum: ["ready", "degraded", "disabled"] }
      },
      additionalProperties: false
    },
    ca: {
      type: "object",
      required: ["enabled", "configured", "status"],
      properties: {
        enabled: { type: "boolean" },
        configured: { type: "boolean" },
        status: { type: "string", enum: ["ready", "degraded", "disabled"] }
      },
      additionalProperties: false
    },
    nodes: {
      type: "object",
      required: ["mode", "status", "chains"],
      properties: {
        mode: { type: "string", enum: ["strict", "legacy-multi-chain-proxy", "injected"] },
        status: { type: "string", enum: ["ready", "degraded"] },
        chains: {
          type: "object",
          required: ["AELF", "tDVV"],
          properties: {
            AELF: operatorChainReadinessSchema,
            tDVV: operatorChainReadinessSchema
          },
          additionalProperties: false
        }
      },
      additionalProperties: false
    },
    aelfscan: {
      type: "object",
      required: ["enabled", "configured", "status", "runtimeMode"],
      properties: {
        enabled: { type: "boolean", const: true },
        configured: { type: "boolean" },
        status: { type: "string", enum: ["ready", "degraded"] },
        runtimeMode: {
          type: "string",
          enum: ["official-sdk", "compatibility-http", "injected"]
        }
      },
      additionalProperties: false
    },
    identity: {
      type: "object",
      required: ["mode", "configured", "jwksConfigured", "status"],
      properties: {
        mode: { type: "string", enum: ["jwt", "trusted_headers"] },
        configured: { type: "boolean" },
        jwksConfigured: { type: "boolean" },
        status: { type: "string", enum: ["ready", "degraded"] }
      },
      additionalProperties: false
    },
    dispatch: {
      type: "object",
      required: ["enabled", "configured", "reconcilerEnabled", "unknownCount", "status"],
      properties: {
        enabled: { type: "boolean" },
        configured: { type: "boolean" },
        reconcilerEnabled: { type: "boolean" },
        unknownCount: { type: "integer", minimum: 0 },
        errorCode: { type: "string", enum: ["DISPATCH_READINESS_UNAVAILABLE"] },
        status: { type: "string", enum: ["ready", "degraded", "disabled"] }
      },
      additionalProperties: false
    },
    token: operatorTokenReadinessSchema,
    domainProviders: {
      type: "object",
      required: ["awaken", "tomorrowDao", "eforest"],
      properties: {
        awaken: operatorDomainProviderReadinessSchema,
        tomorrowDao: operatorDomainProviderReadinessSchema,
        eforest: operatorDomainProviderReadinessSchema
      },
      additionalProperties: false
    },
    storage: {
      type: "object",
      required: ["backend", "status", "ready", "migrationStatus"],
      properties: {
        backend: { type: "string", enum: ["sqlite", "postgres"] },
        status: { type: "string", enum: ["ready", "degraded"] },
        ready: { type: "boolean" },
        migrationStatus: { type: "string", enum: ["current", "failed", "unknown"] },
        sqlite: {
          type: "object",
          required: ["readonly", "busyTimeoutMs"],
          properties: {
            readonly: { type: "boolean" },
            busyTimeoutMs: { type: "integer", minimum: 0 }
          },
          additionalProperties: false
        },
        postgres: {
          type: "object",
          required: [
            "configured",
            "connection",
            "hostConfigured",
            "databaseConfigured",
            "userConfigured",
            "sslMode",
            "maxPoolSize",
            "statementTimeoutMs"
          ],
          properties: {
            configured: { type: "boolean" },
            connection: { type: "string", enum: ["connectionString", "host"] },
            hostConfigured: { type: "boolean" },
            databaseConfigured: { type: "boolean" },
            userConfigured: { type: "boolean" },
            sslMode: { type: "string" },
            maxPoolSize: { type: "integer", minimum: 1 },
            statementTimeoutMs: { type: "integer", minimum: 1 }
          },
          additionalProperties: false
        }
      },
      additionalProperties: false
    },
    audit: {
      type: "object",
      required: ["status", "sampleSize", "recentSuccess", "recentFailure", "recentSuccessCount", "recentFailureCount"],
      properties: {
        status: { type: "string", enum: ["ready", "degraded"] },
        sampleSize: { type: "integer", minimum: 0 },
        recentSuccess: { type: "integer", minimum: 0 },
        recentFailure: { type: "integer", minimum: 0 },
        recentSuccessCount: { type: "integer", minimum: 0 },
        recentFailureCount: { type: "integer", minimum: 0 },
        lastEventAt: { type: "string", format: "date-time" },
        errorCode: { type: "string", enum: ["AUDIT_READINESS_UNAVAILABLE"] }
      },
      additionalProperties: false
    },
    approvals: {
      type: "object",
      required: ["status", "pending", "expired", "pendingCount", "expiredCount", "terminalCount"],
      properties: {
        status: { type: "string", enum: ["ready", "degraded"] },
        pending: { type: "integer", minimum: 0 },
        expired: { type: "integer", minimum: 0 },
        pendingCount: { type: "integer", minimum: 0 },
        expiredCount: { type: "integer", minimum: 0 },
        terminalCount: { type: "integer", minimum: 0 },
        errorCode: { type: "string", enum: ["APPROVAL_READINESS_UNAVAILABLE"] }
      },
      additionalProperties: false
    },
    approvalProvider: {
      type: "object",
      required: [
        "provider",
        "status",
        "readOnlyReady",
        "writeReady",
        "session",
        "push",
        "worker",
        "poller",
        "queue",
        "remediationCodes"
      ],
      properties: {
        provider: { type: "string", enum: ["LOCAL", "NYXID"] },
        status: { type: "string", enum: ["ready", "degraded"] },
        readOnlyReady: { type: "boolean", const: true },
        writeReady: { type: "boolean" },
        session: {
          type: "object",
          required: ["status", "ownerMatch"],
          properties: {
            status: { type: "string", enum: ["ready", "degraded", "disabled", "unknown"] },
            ownerMatch: { type: "string", enum: ["disabled", "unknown", "verified", "mismatch"] }
          },
          additionalProperties: false
        },
        push: {
          type: "object",
          required: ["required", "status", "deviceRegistered"],
          properties: {
            required: { type: "boolean" },
            status: { type: "string", enum: ["ready", "degraded", "disabled", "unknown"] },
            deviceRegistered: { type: "boolean" }
          },
          additionalProperties: false
        },
        worker: {
          type: "object",
          required: ["status"],
          properties: {
            status: { type: "string", enum: ["ready", "degraded", "disabled"] }
          },
          additionalProperties: false
        },
        poller: {
          type: "object",
          required: ["status", "freshness"],
          properties: {
            status: { type: "string", enum: ["ready", "degraded", "disabled"] },
            freshness: { type: "string", enum: ["disabled", "unknown", "fresh", "stale"] }
          },
          additionalProperties: false
        },
        queue: {
          type: "object",
          required: ["status", "queued", "retry", "ambiguous"],
          properties: {
            status: { type: "string", enum: ["ready", "degraded", "unavailable"] },
            queued: { type: "integer", minimum: 0, maximum: 1000000 },
            retry: { type: "integer", minimum: 0, maximum: 1000000 },
            ambiguous: { type: "integer", minimum: 0, maximum: 1000000 }
          },
          additionalProperties: false
        },
        lastSuccessAgeSeconds: { type: "integer", minimum: 0, maximum: 1000000 },
        remediationCodes: {
          type: "array",
          uniqueItems: true,
          maxItems: 8,
          items: {
            type: "string",
            enum: [
              "APPROVAL_SESSION_REQUIRED",
              "APPROVAL_OWNER_MISMATCH",
              "APPROVAL_PUSH_NOT_READY",
              "APPROVAL_WORKER_STOPPED",
              "APPROVAL_POLLER_STALE",
              "APPROVAL_PROVIDER_UNAVAILABLE",
              "APPROVAL_DELIVERY_AMBIGUOUS",
              "APPROVAL_PROJECTOR_COVERAGE_INCOMPLETE"
            ]
          }
        }
      },
      additionalProperties: false
    },
    poller: {
      type: "object",
      required: ["enabled", "status"],
      properties: {
        enabled: { type: "boolean" },
        status: { type: "string", enum: ["disabled", "ready", "degraded"] },
        lastRunAt: { type: "string", format: "date-time" },
        lastErrorCode: { type: "string" }
      },
      additionalProperties: false
    },
    catalog: {
      type: "object",
      required: [
        "status",
        "requiredOperationIds",
        "forbiddenOperationIdsPresent",
        "requiredOperationCount",
        "forbiddenOperationCount",
        "operatorOperationIds",
        "operatorOperationsInRequiredCatalog"
      ],
      properties: {
        status: { type: "string", enum: ["ready", "degraded"] },
        requiredOperationIds: { type: "integer", minimum: 0 },
        forbiddenOperationIdsPresent: { type: "integer", minimum: 0 },
        requiredOperationCount: { type: "integer", minimum: 0 },
        forbiddenOperationCount: { type: "integer", minimum: 0 },
        operatorOperationIds: {
          type: "array",
          items: { type: "string" }
        },
        operatorOperationsInRequiredCatalog: {
          type: "array",
          items: { type: "string" }
        }
      },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

export const adminRouteErrorResponses = {
  default: errorEnvelopeSchema
} as const;
