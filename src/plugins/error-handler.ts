import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createErrorEnvelope, GatewayHttpError, type GatewayErrorBody } from "../schemas/errors.js";

export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    sendError(reply, request, 404, {
      code: "NOT_FOUND",
      message: `Route ${request.method}:${request.url} not found`,
      retriable: false
    });
  });

  app.setErrorHandler((error, request, reply) => {
    const mapped = mapError(error);
    sendError(reply, request, mapped.statusCode, mapped.error);
  });
}

function sendError(
  reply: FastifyReply,
  request: FastifyRequest,
  statusCode: number,
  error: GatewayErrorBody
): void {
  reply.code(statusCode).send(createErrorEnvelope(request.traceId, error));
}

function mapError(error: unknown): { statusCode: number; error: GatewayErrorBody } {
  if (error instanceof GatewayHttpError) {
    const errorBody: GatewayErrorBody = {
      code: error.code,
      message: error.message,
      retriable: error.retriable
    };

    if (error.details !== undefined) {
      errorBody.details = error.details;
    }

    return {
      statusCode: error.statusCode,
      error: errorBody
    };
  }

  if (!(error instanceof Error)) {
    return {
      statusCode: 500,
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal error",
        retriable: true
      }
    };
  }

  if (isDatabaseUnavailableError(error)) {
    return {
      statusCode: 503,
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "Database unavailable",
        retriable: true
      }
    };
  }

  const fastifyError = error as FastifyError;
  if (fastifyError.validation !== undefined) {
    return {
      statusCode: 400,
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        retriable: false,
        details: {
          issues: fastifyError.validation.map((issue) => ({
            instancePath: issue.instancePath,
            message: issue.message,
            keyword: issue.keyword
          }))
        }
      }
    };
  }

  return {
    statusCode: fastifyError.statusCode ?? 500,
    error: {
      code: fastifyError.statusCode !== undefined && fastifyError.statusCode < 500 ? "REQUEST_ERROR" : "INTERNAL_ERROR",
      message: fastifyError.statusCode !== undefined && fastifyError.statusCode < 500 ? error.message : "Internal error",
      retriable: fastifyError.statusCode === undefined || fastifyError.statusCode >= 500
    }
  };
}

function isDatabaseUnavailableError(error: Error): boolean {
  const errorWithCode = error as Error & { code?: unknown };
  const code = typeof errorWithCode.code === "string" ? errorWithCode.code : "";
  const message = error.message.toLowerCase();

  return (
    code.startsWith("SQLITE_") ||
    message.includes("database is locked") ||
    message.includes("database unavailable") ||
    message.includes("sqlite_busy") ||
    message.includes("sqlite_cantopen") ||
    message.includes("sqlite_ioerr")
  );
}
