import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAdmin } from "./auth.js";
import { errorEnvelopeSchema } from "../schemas/errors.js";

export interface GatewayMetricPoint {
  name: string;
  labels: Record<string, string>;
  value: number;
}

export interface GatewayDurationMetricPoint {
  name: string;
  labels: Record<string, string>;
  count: number;
  totalMs: number;
  maxMs: number;
}

export interface GatewayMetricsSnapshot {
  counters: GatewayMetricPoint[];
  durations: GatewayDurationMetricPoint[];
}

export interface GatewayMetrics {
  incrementCounter(name: string, labels: Record<string, string>, amount?: number): void;
  observeDuration(name: string, labels: Record<string, string>, durationMs: number): void;
  snapshot(): GatewayMetricsSnapshot;
}

declare module "fastify" {
  interface FastifyInstance {
    metrics: GatewayMetrics;
  }

  interface FastifyRequest {
    metricsStartedAt?: bigint;
    metricsErrorCode?: string;
  }
}

const metricsResponseSchema = {
  type: "object",
  required: ["ok", "traceId", "metrics"],
  properties: {
    ok: { type: "boolean", const: true },
    traceId: { type: "string" },
    metrics: {
      type: "object",
      required: ["counters", "durations"],
      properties: {
        counters: {
          type: "array",
          items: {
            type: "object",
            required: ["name", "labels", "value"],
            properties: {
              name: { type: "string" },
              labels: { type: "object", additionalProperties: { type: "string" } },
              value: { type: "number" }
            },
            additionalProperties: false
          }
        },
        durations: {
          type: "array",
          items: {
            type: "object",
            required: ["name", "labels", "count", "totalMs", "maxMs"],
            properties: {
              name: { type: "string" },
              labels: { type: "object", additionalProperties: { type: "string" } },
              count: { type: "number" },
              totalMs: { type: "number" },
              maxMs: { type: "number" }
            },
            additionalProperties: false
          }
        }
      },
      additionalProperties: false
    }
  },
  additionalProperties: false
} as const;

const operationCategories: Record<string, string> = {
  createAelfWallet: "wallet_create",
  getAelfBalance: "balance_query",
  prepareAelfTransfer: "transfer_prepare",
  sendAelfTransfer: "transfer_send",
  getAelfApproval: "approval",
  decideAelfApproval: "approval",
  getAelfTransactionResult: "tx_status"
};

const providerUnavailableCodes = new Set([
  "WALLET_PROVIDER_UNAVAILABLE",
  "BALANCE_PROVIDER_UNAVAILABLE",
  "EXPLORER_UNAVAILABLE",
  "AELF_NODE_UNAVAILABLE",
  "CA_WALLET_PROVIDER_UNAVAILABLE",
  "CONTRACT_WRITE_PROVIDER_UNAVAILABLE",
  "DATABASE_UNAVAILABLE"
]);

export async function registerMetricsPlugin(app: FastifyInstance): Promise<void> {
  app.decorate("metrics", createInMemoryGatewayMetrics());
  app.decorateRequest("metricsStartedAt");
  app.decorateRequest("metricsErrorCode");

  app.addHook("onRequest", async (request) => {
    request.metricsStartedAt = process.hrtime.bigint();
  });

  app.addHook("onSend", async (request, _reply, payload) => {
    const errorCode = extractErrorCode(payload);
    if (errorCode !== undefined) {
      request.metricsErrorCode = errorCode;
    }
    return payload;
  });

  app.addHook("onResponse", async (request, reply) => {
    const operation = readOperationId(request);
    const outcome = reply.statusCode >= 400 ? "failure" : "success";
    const status = String(reply.statusCode);
    const statusClass = `${Math.floor(reply.statusCode / 100)}xx`;

    app.metrics.incrementCounter("gateway_http_requests_total", {
      method: request.method,
      route: readRoutePath(request),
      status,
      statusClass,
      outcome
    });
    app.metrics.incrementCounter("gateway_operation_total", {
      operation,
      category: operationCategories[operation] ?? "other",
      outcome
    });

    const startedAt = request.metricsStartedAt;
    if (startedAt !== undefined) {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      app.metrics.observeDuration("gateway_request_duration_ms", { operation, outcome }, durationMs);
    }

    const errorCode = request.metricsErrorCode;
    if (errorCode === "POLICY_DENIED") {
      app.metrics.incrementCounter("gateway_policy_denied_total", { code: errorCode });
    }
    if (errorCode !== undefined && providerUnavailableCodes.has(errorCode)) {
      app.metrics.incrementCounter("gateway_provider_unavailable_total", { code: errorCode });
    }
  });

  app.get(
    "/admin/metrics",
    {
      schema: {
        tags: ["admin"],
        operationId: "listAelfGatewayMetrics",
        summary: "List in-memory Gateway operational metrics. Admin-only.",
        security: [{ GatewayBearerAuth: [] }],
        response: {
          200: metricsResponseSchema,
          default: errorEnvelopeSchema
        }
      }
    },
    async (request) => {
      requireAdmin(request);

      return {
        ok: true,
        traceId: request.traceId,
        metrics: app.metrics.snapshot()
      };
    }
  );
}

function createInMemoryGatewayMetrics(): GatewayMetrics {
  const counters = new Map<string, GatewayMetricPoint>();
  const durations = new Map<string, GatewayDurationMetricPoint>();

  return {
    incrementCounter(name, labels, amount = 1) {
      const key = metricKey(name, labels);
      const existing = counters.get(key);

      if (existing === undefined) {
        counters.set(key, { name, labels: normalizeLabels(labels), value: amount });
        return;
      }

      existing.value += amount;
    },

    observeDuration(name, labels, durationMs) {
      const key = metricKey(name, labels);
      const normalizedDuration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
      const existing = durations.get(key);

      if (existing === undefined) {
        durations.set(key, {
          name,
          labels: normalizeLabels(labels),
          count: 1,
          totalMs: normalizedDuration,
          maxMs: normalizedDuration
        });
        return;
      }

      existing.count += 1;
      existing.totalMs += normalizedDuration;
      existing.maxMs = Math.max(existing.maxMs, normalizedDuration);
    },

    snapshot() {
      return {
        counters: [...counters.values()].map((counter) => ({
          name: counter.name,
          labels: { ...counter.labels },
          value: counter.value
        })),
        durations: [...durations.values()].map((duration) => ({
          name: duration.name,
          labels: { ...duration.labels },
          count: duration.count,
          totalMs: roundMetric(duration.totalMs),
          maxMs: roundMetric(duration.maxMs)
        }))
      };
    }
  };
}

function metricKey(name: string, labels: Record<string, string>): string {
  return JSON.stringify({ name, labels: normalizeLabels(labels) });
}

function normalizeLabels(labels: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(labels).sort(([left], [right]) => left.localeCompare(right)));
}

function readOperationId(request: FastifyRequest): string {
  const schema = request.routeOptions.schema;

  if (schema !== null && typeof schema === "object" && "operationId" in schema) {
    const operationId = (schema as { operationId?: unknown }).operationId;
    if (typeof operationId === "string" && operationId.length > 0) {
      return operationId;
    }
  }

  return `${request.method}:${request.url}`;
}

function readRoutePath(request: FastifyRequest): string {
  return request.routeOptions.url ?? request.url;
}

function extractErrorCode(payload: unknown): string | undefined {
  const parsed = parsePayload(payload);

  if (parsed !== null && typeof parsed === "object") {
    const error = (parsed as { error?: unknown }).error;
    if (error !== null && typeof error === "object") {
      const code = (error as { code?: unknown }).code;
      return typeof code === "string" ? code : undefined;
    }
  }

  return undefined;
}

function parsePayload(payload: unknown): unknown {
  if (Buffer.isBuffer(payload)) {
    return parsePayload(payload.toString("utf8"));
  }

  if (typeof payload !== "string") {
    return payload;
  }

  try {
    return JSON.parse(payload);
  } catch {
    return undefined;
  }
}

function roundMetric(value: number): number {
  return Math.round(value * 1000) / 1000;
}
