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

export type ApprovalRuntimeOutcome =
  | "DELIVERED"
  | "RECOVERED"
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "EXPIRED"
  | "RETRY_SCHEDULED"
  | "AMBIGUOUS"
  | "FAILED_TERMINAL"
  | "CONTENDED"
  | "SKIPPED";

export interface ApprovalRuntimeMetrics {
  recordDeliveryOutcome(outcome: ApprovalRuntimeOutcome): void;
  recordDecisionOutcome(outcome: ApprovalRuntimeOutcome, propagationMs?: number): void;
  recordSessionRefresh(outcome: "success" | "failure" | "skipped"): void;
  recordProviderError(error: unknown): void;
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

interface MetricPolicy {
  readonly kind: "counter" | "duration";
  readonly labels: Readonly<Record<string, readonly string[] | RegExp>>;
}

const metricPolicies: Readonly<Record<string, MetricPolicy>> = {
  gateway_http_requests_total: {
    kind: "counter",
    labels: {
      method: ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"],
      route: /^\/[A-Za-z0-9_{}./:-]{0,180}$/u,
      status: /^[1-5][0-9]{2}$/u,
      statusClass: /^[1-5]xx$/u,
      outcome: ["failure", "success"]
    }
  },
  gateway_operation_total: {
    kind: "counter",
    labels: {
      operation: /^(?:[A-Za-z][A-Za-z0-9]{0,119}|unmatched)$/u,
      category: /^(?:[a-z][a-z0-9_]{0,63}|other)$/u,
      outcome: ["failure", "success"]
    }
  },
  gateway_request_duration_ms: {
    kind: "duration",
    labels: {
      operation: /^(?:[A-Za-z][A-Za-z0-9]{0,119}|unmatched)$/u,
      outcome: ["failure", "success"]
    }
  },
  gateway_policy_denied_total: {
    kind: "counter",
    labels: { code: ["POLICY_DENIED"] }
  },
  gateway_provider_unavailable_total: {
    kind: "counter",
    labels: { code: [...providerUnavailableCodes] }
  },
  approval_delivery_attempt_total: {
    kind: "counter",
    labels: { outcome: ["delivered", "recovered", "retry", "failed", "ambiguous", "contended", "skipped"] }
  },
  approval_decision_sync_total: {
    kind: "counter",
    labels: { status: ["pending", "approved", "rejected", "expired", "retry", "failed", "contended", "skipped"] }
  },
  approval_ambiguous_total: { kind: "counter", labels: {} },
  approval_session_refresh_total: {
    kind: "counter",
    labels: { outcome: ["success", "failure", "skipped"] }
  },
  approval_provider_error_total: {
    kind: "counter",
    labels: {
      class: ["unavailable", "unauthorized", "owner_mismatch", "push_not_ready", "protocol", "ambiguous", "other"]
    }
  },
  approval_decision_propagation_ms: {
    kind: "duration",
    labels: { status: ["approved", "rejected", "expired"] }
  }
};

export function createInMemoryGatewayMetrics(): GatewayMetrics {
  const counters = new Map<string, GatewayMetricPoint>();
  const durations = new Map<string, GatewayDurationMetricPoint>();

  return {
    incrementCounter(name, labels, amount = 1) {
      assertMetricInput(name, "counter", labels);
      const key = metricKey(name, labels);
      const existing = counters.get(key);

      if (existing === undefined) {
        counters.set(key, { name, labels: normalizeLabels(labels), value: amount });
        return;
      }

      existing.value += amount;
    },

    observeDuration(name, labels, durationMs) {
      assertMetricInput(name, "duration", labels);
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

export function createApprovalRuntimeMetrics(metrics: () => GatewayMetrics): ApprovalRuntimeMetrics {
  return {
    recordDeliveryOutcome(outcome) {
      metrics().incrementCounter("approval_delivery_attempt_total", {
        outcome: deliveryMetricOutcome(outcome)
      });
      if (outcome === "AMBIGUOUS") {
        metrics().incrementCounter("approval_ambiguous_total", {});
      }
    },
    recordDecisionOutcome(outcome, propagationMs) {
      const status = decisionMetricStatus(outcome);
      metrics().incrementCounter("approval_decision_sync_total", { status });
      if (
        propagationMs !== undefined &&
        (status === "approved" || status === "rejected" || status === "expired")
      ) {
        metrics().observeDuration("approval_decision_propagation_ms", { status }, propagationMs);
      }
    },
    recordSessionRefresh(outcome) {
      metrics().incrementCounter("approval_session_refresh_total", { outcome });
    },
    recordProviderError(error) {
      metrics().incrementCounter("approval_provider_error_total", {
        class: classifyApprovalProviderError(error)
      });
    }
  };
}

function deliveryMetricOutcome(outcome: ApprovalRuntimeOutcome): string {
  switch (outcome) {
    case "DELIVERED": return "delivered";
    case "RECOVERED": return "recovered";
    case "RETRY_SCHEDULED": return "retry";
    case "AMBIGUOUS": return "ambiguous";
    case "CONTENDED": return "contended";
    case "SKIPPED": return "skipped";
    default: return "failed";
  }
}

function decisionMetricStatus(outcome: ApprovalRuntimeOutcome): string {
  switch (outcome) {
    case "PENDING": return "pending";
    case "APPROVED": return "approved";
    case "REJECTED": return "rejected";
    case "EXPIRED": return "expired";
    case "RETRY_SCHEDULED": return "retry";
    case "CONTENDED": return "contended";
    case "SKIPPED": return "skipped";
    default: return "failed";
  }
}

function classifyApprovalProviderError(error: unknown): string {
  const code = error !== null && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : "";
  if (code.includes("UNAVAILABLE")) return "unavailable";
  if (code === "APPROVAL_SESSION_REQUIRED") return "unauthorized";
  if (code.includes("OWNER_MISMATCH")) return "owner_mismatch";
  if (code.includes("PUSH_NOT_READY")) return "push_not_ready";
  if (code.includes("AMBIGUOUS")) return "ambiguous";
  if (/(?:MALFORMED|MISMATCH|PROTOCOL)/u.test(code)) return "protocol";
  switch (code) {
    case "APPROVAL_SESSION_UNAUTHORIZED": return "unauthorized";
    default: return "other";
  }
}

function assertMetricInput(
  name: string,
  kind: MetricPolicy["kind"],
  labels: Record<string, string>
): void {
  const policy = metricPolicies[name];
  if (policy === undefined || policy.kind !== kind) {
    throw new Error("Metric name or kind is not allowlisted");
  }
  const expectedKeys = Object.keys(policy.labels).sort();
  const actualKeys = Object.keys(labels).sort();
  if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
    throw new Error("metric labels do not match the allowlisted schema");
  }
  for (const key of expectedKeys) {
    const value = labels[key];
    const validator = policy.labels[key];
    if (value === undefined || validator === undefined) {
      throw new Error("metric labels do not match the allowlisted schema");
    }
    const allowed = validator instanceof RegExp
      ? validator.test(value)
      : validator.includes(value);
    if (!allowed) {
      throw new Error("metric labels do not match the allowlisted schema");
    }
  }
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

  return "unmatched";
}

function readRoutePath(request: FastifyRequest): string {
  return request.routeOptions.url ?? "/unmatched";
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
