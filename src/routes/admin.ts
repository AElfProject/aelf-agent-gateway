import type { FastifyInstance } from "fastify";
import { requireAdmin } from "../plugins/auth.js";
import {
  auditEventPublicJsonSchema,
  chainIdJsonSchema,
  riskLevelJsonSchema
} from "../schemas/audit.js";
import {
  adminAuditEventExportResponseSchema,
  adminAuditEventListResponseSchema,
  adminAuditExportQuerySchema,
  adminAuditEventsQuerySchema,
  adminRouteErrorResponses,
  operatorReadinessResponseSchema
} from "../schemas/admin.js";
import { GatewayHttpError } from "../schemas/errors.js";
import {
  exportAuditEvents,
  listAuditDashboardEvents,
  type AuditEventExportFormat,
  type AuditEventListOptions,
  type AuditStatus
} from "../services/audit-service.js";
import type { OperatorReadinessService } from "../services/operator-readiness-service.js";
import { renderAuditDashboard, type AuditDashboardQuery } from "../ui/audit-dashboard.js";
import { applyLocalHtmlResponsePolicy } from "../ui/html.js";

type AuditEventsQuery = Record<string, unknown>;

interface ParseAuditEventsQueryOptions {
  rejectUnknown?: boolean;
}

const allowedAuditDashboardQueryKeys = new Set(["limit", "offset", "status", "operationId", "walletId"]);
const allowedAuditExportQueryKeys = new Set([...allowedAuditDashboardQueryKeys, "format"]);

export async function registerAdminRoutes(
  app: FastifyInstance,
  operatorReadinessService: OperatorReadinessService
): Promise<void> {
  app.addSchema(chainIdJsonSchema);
  app.addSchema(riskLevelJsonSchema);
  app.addSchema(auditEventPublicJsonSchema);

  app.get(
    "/admin/audit-events",
    {
      schema: {
        tags: ["admin"],
        operationId: "listAelfAuditEvents",
        summary: "List redacted audit events. Admin-only.",
        security: [{ GatewayBearerAuth: [] }],
        querystring: adminAuditEventsQuerySchema,
        response: {
          200: adminAuditEventListResponseSchema,
          ...adminRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireAdmin(request);
      await app.auditPersistence.flush();
      const query = request.query as AuditEventsQuery;

      return await app.auditService.list(parseAuditEventsQuery(query));
    }
  );

  app.get(
    "/admin/audit-events/export",
    {
      schema: {
        tags: ["admin"],
        operationId: "exportAelfAuditEvents",
        summary: "Export redacted audit events as bounded JSONL or CSV. Admin-only.",
        security: [{ GatewayBearerAuth: [] }],
        querystring: adminAuditExportQuerySchema,
        response: {
          200: adminAuditEventExportResponseSchema,
          ...adminRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      requireAdmin(request);
      await app.auditPersistence.flush();
      const query = parseAuditExportQuery(request.query as AuditEventsQuery);
      const payload = await exportAuditEvents(app.auditService, query);

      return reply.type(auditExportContentType(query.format)).send(payload);
    }
  );

  app.get("/admin/audit-dashboard", async (request, reply) => {
    requireAdmin(request);
    const query = parseAuditEventsQuery(request.query as AuditEventsQuery, { rejectUnknown: true });
    await app.auditPersistence.flush();
    const events = await listAuditDashboardEvents(app.auditService, query);

    return applyLocalHtmlResponsePolicy(reply).send(renderAuditDashboard({ events, query }));
  });

  app.get(
    "/admin/operator-readiness",
    {
      schema: {
        tags: ["admin"],
        operationId: "getAelfOperatorReadiness",
        summary: "Read redacted Gateway operator readiness. Admin-only.",
        security: [{ GatewayBearerAuth: [] }],
        response: {
          200: operatorReadinessResponseSchema,
          ...adminRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireAdmin(request);
      await app.auditPersistence.flush();
      const readiness = await operatorReadinessService.getReadiness();

      return {
        ok: true,
        traceId: request.traceId,
        ...readiness
      };
    }
  );
}

function parseAuditEventsQuery(
  query: AuditEventsQuery,
  parseOptions: ParseAuditEventsQueryOptions = {}
): AuditEventListOptions & AuditDashboardQuery {
  if (parseOptions.rejectUnknown === true) {
    assertOnlyAllowedAuditDashboardQueryKeys(query);
  }

  const options: AuditEventListOptions & AuditDashboardQuery = {
    limit: parseIntegerQueryValue(query.limit, 50, "limit", 1, 500),
    offset: parseIntegerQueryValue(query.offset, 0, "offset", 0)
  };

  if (query.status !== undefined) {
    options.status = parseAuditStatusQueryValue(query.status);
  }
  if (query.operationId !== undefined) {
    options.operationId = parseStringQueryValue(query.operationId, "operationId", 120);
  }
  if (query.walletId !== undefined) {
    options.walletId = parseStringQueryValue(query.walletId, "walletId", 128);
  }

  return options;
}

function parseAuditExportQuery(query: AuditEventsQuery): AuditEventListOptions & { format: AuditEventExportFormat } {
  assertOnlyAllowedAuditExportQueryKeys(query);

  return {
    ...parseAuditEventsQuery(query),
    format: parseAuditExportFormatQueryValue(query.format)
  };
}

function parseIntegerQueryValue(
  value: unknown,
  defaultValue: number,
  fieldName: string,
  minimum: number,
  maximum?: number
): number {
  if (value === undefined) {
    return defaultValue;
  }

  if (typeof value !== "string" && typeof value !== "number") {
    throwInvalidAdminAuditQueryValue(fieldName);
  }

  const parsed = typeof value === "number" ? value : parseStrictInteger(value, minimum);
  if (!Number.isInteger(parsed) || parsed < minimum || (maximum !== undefined && parsed > maximum)) {
    throwInvalidAdminAuditQueryValue(fieldName);
  }

  return parsed;
}

function parseStrictInteger(value: string, minimum: number): number {
  const pattern = minimum === 0 ? /^(0|[1-9][0-9]*)$/u : /^[1-9][0-9]*$/u;
  if (!pattern.test(value)) {
    return Number.NaN;
  }

  return Number.parseInt(value, 10);
}

function parseAuditStatusQueryValue(value: unknown): AuditStatus {
  if (value === "SUCCESS" || value === "FAILURE") {
    return value;
  }

  throwInvalidAdminAuditQueryValue("status");
}

function parseAuditExportFormatQueryValue(value: unknown): AuditEventExportFormat {
  if (value === "jsonl" || value === "csv") {
    return value;
  }

  throwInvalidAdminAuditQueryValue("format");
}

function parseStringQueryValue(value: unknown, fieldName: string, maximumLength: number): string {
  if (typeof value !== "string") {
    throwInvalidAdminAuditQueryValue(fieldName);
  }

  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maximumLength) {
    throwInvalidAdminAuditQueryValue(fieldName);
  }

  return normalized;
}

function assertOnlyAllowedAuditExportQueryKeys(query: AuditEventsQuery): void {
  for (const key of Object.keys(query)) {
    if (!allowedAuditExportQueryKeys.has(key)) {
      throwInvalidAdminAuditQueryValue(key);
    }
  }
}

function assertOnlyAllowedAuditDashboardQueryKeys(query: AuditEventsQuery): void {
  for (const key of Object.keys(query)) {
    if (!allowedAuditDashboardQueryKeys.has(key)) {
      throwInvalidAdminAuditQueryValue(key);
    }
  }
}

function throwInvalidAdminAuditQueryValue(fieldName: string): never {
  throw new GatewayHttpError(`Invalid admin audit ${fieldName} query value`, {
    code: "VALIDATION_ERROR",
    statusCode: 400,
    retriable: false
  });
}

function auditExportContentType(format: AuditEventExportFormat): string {
  return format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson; charset=utf-8";
}
