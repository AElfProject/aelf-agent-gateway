import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    traceId: string;
  }
}

const traceHeaderName = "x-trace-id";
const acceptedTraceIdPattern = /^[A-Za-z0-9._:-]{1,128}$/u;

export async function registerTracePlugin(app: FastifyInstance): Promise<void> {
  app.decorateRequest("traceId", "");

  app.addHook("onRequest", async (request, reply) => {
    const incomingTraceId = normalizeTraceId(request.headers[traceHeaderName]);
    request.traceId = incomingTraceId ?? randomUUID();
    reply.header(traceHeaderName, request.traceId);
  });
}

function normalizeTraceId(value: string | string[] | undefined): string | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;

  if (candidate === undefined) {
    return undefined;
  }

  const trimmed = candidate.trim();
  return acceptedTraceIdPattern.test(trimmed) ? trimmed : undefined;
}
