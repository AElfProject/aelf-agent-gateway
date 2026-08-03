export interface GatewayErrorBody {
  code: string;
  message: string;
  retriable: boolean;
  details?: Record<string, unknown>;
}

export interface ErrorEnvelope {
  ok: false;
  traceId: string;
  error: GatewayErrorBody;
}

export class GatewayHttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retriable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      code: string;
      statusCode?: number;
      retriable?: boolean;
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = "GatewayHttpError";
    this.code = options.code;
    this.statusCode = options.statusCode ?? 500;
    this.retriable = options.retriable ?? false;

    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

export const errorEnvelopeSchema = {
  type: "object",
  required: ["ok", "traceId", "error"],
  properties: {
    ok: { type: "boolean", const: false },
    traceId: { type: "string" },
    error: {
      type: "object",
      required: ["code", "message", "retriable"],
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        retriable: { type: "boolean" },
        details: {
          type: "object",
          additionalProperties: true
        }
      },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

export function createErrorEnvelope(traceId: string, error: GatewayErrorBody): ErrorEnvelope {
  const errorBody: GatewayErrorBody = {
    code: error.code,
    message: error.message,
    retriable: error.retriable
  };

  if (error.details !== undefined) {
    errorBody.details = error.details;
  }

  return {
    ok: false,
    traceId,
    error: errorBody
  };
}
