import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import { GatewayHttpError } from "../schemas/errors.js";
import {
  approvalDecisionBodySchema,
  approvalParamsSchema,
  approvalRouteErrorResponses,
  approvalSummarySchema
} from "../schemas/approval.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { ApprovalDecisionInput, ApprovalService } from "../services/approval-service.js";
import {
  applyLocalHtmlResponsePolicy,
  html,
  joinHtml,
  redactedText,
  renderHtmlDocument,
  type HtmlFragment
} from "../ui/html.js";
import { renderApprovalPage } from "../ui/approval-page.js";
import type { ApprovalSummary } from "../services/approval-service.js";

interface ApprovalParams {
  approvalId: string;
}

interface ApprovalDecisionBody {
  decision: ApprovalDecisionInput["decision"];
}

interface ApprovalDecisionQuery {
  decision?: string;
}

export async function registerApprovalRoutes(app: FastifyInstance, approvalService: ApprovalService): Promise<void> {
  app.get(
    "/approvals/:approvalId",
    {
      schema: {
        tags: ["approvals"],
        operationId: "getAelfApproval",
        summary: "Get local approval summary for a pending write operation.",
        security: [{ GatewayBearerAuth: [] }],
        params: approvalParamsSchema,
        response: {
          200: approvalSummarySchema,
          ...approvalRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const params = request.params as ApprovalParams;
      const result = await approvalService.getAelfApproval(identity, params.approvalId);
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        approvalId: result.approvalId,
        riskLevel: result.riskLevel
      });

      if (acceptsHtml(request.headers.accept)) {
        return applyLocalHtmlResponsePolicy(reply).send(renderApprovalHtml(result));
      }

      return result;
    }
  );

  app.post(
    "/approvals/:approvalId",
    {
      schema: {
        tags: ["approvals"],
        operationId: "decideAelfApproval",
        summary: "Approve or deny a pending local approval.",
        security: [{ GatewayBearerAuth: [] }],
        params: approvalParamsSchema,
        body: approvalDecisionBodySchema,
        response: {
          200: approvalSummarySchema,
          ...approvalRouteErrorResponses
        }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as ApprovalParams;
      const body = request.body as ApprovalDecisionBody;
      const result = await approvalService.decideAelfApproval(identity, params.approvalId, {
        decision: body.decision
      });
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        approvalId: result.approvalId,
        riskLevel: result.riskLevel
      });

      return result;
    }
  );

  app.post("/approvals/:approvalId/decision", async (request, reply) => {
    const identity = requireUser(request);
    const params = request.params as ApprovalParams;
    const query = request.query as ApprovalDecisionQuery;
    const result = await approvalService.decideAelfApproval(identity, params.approvalId, {
      decision: parseFormDecision(query.decision)
    });
    setAuditMetadata(request, {
      walletId: result.walletId,
      chainId: result.chainId,
      approvalId: result.approvalId,
      riskLevel: result.riskLevel
    });

    return applyLocalHtmlResponsePolicy(reply).send(renderApprovalHtml(result));
  });
}

function renderApprovalHtml(approval: ApprovalSummary): string {
  return isProjectedApprovalSummary(approval.summary)
    ? renderProjectedApprovalPage(approval, approval.summary)
    : renderApprovalPage(approval);
}

function isProjectedApprovalSummary(value: unknown): value is Readonly<{
  version: 1;
  operation: string;
  summary: string;
  details: Readonly<Record<string, unknown>>;
}> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return candidate.version === 1 && typeof candidate.operation === "string" &&
    typeof candidate.summary === "string" && candidate.details !== null &&
    typeof candidate.details === "object" && !Array.isArray(candidate.details);
}

function renderProjectedApprovalPage(
  approval: ApprovalSummary,
  projection: Readonly<{ operation: string; summary: string; details: Readonly<Record<string, unknown>> }>
): string {
  return renderHtmlDocument({
    title: `${projection.summary} Approval`,
    body: joinHtml([
      html`<h1>${projection.summary} Approval</h1>`,
      projectedRows([
        ["Approval ID", approval.approvalId],
        ["Prepare ID", approval.prepareId],
        ["Operation", projection.operation],
        ["Status", approval.status],
        ["Risk", approval.riskLevel],
        ["Expires at", approval.expiresAt],
        ["Provider", approval.provider ?? "LOCAL"]
      ]),
      html`<h2>Approval Details</h2>`,
      html`<pre>${redactedText(projection.details)}</pre>`,
      renderProjectedDecisionForms(approval)
    ])
  });
}

function projectedRows(rows: ReadonlyArray<readonly [string, unknown]>): HtmlFragment {
  return joinHtml([
    html`<dl>`,
    joinHtml(rows.map(([label, value]) => html`<dt>${label}</dt><dd>${redactedText(value)}</dd>`)),
    html`</dl>`
  ]);
}

function renderProjectedDecisionForms(approval: ApprovalSummary): HtmlFragment {
  if (approval.status !== "PENDING" || approval.provider === "NYXID") {
    return html``;
  }
  return joinHtml([
    html`<form method="post" action="/approvals/${approval.approvalId}/decision?decision=approve"><button type="submit">Approve</button></form>`,
    html`<form method="post" action="/approvals/${approval.approvalId}/decision?decision=deny"><button type="submit">Deny</button></form>`
  ]);
}

function acceptsHtml(acceptHeader: string | undefined): boolean {
  if (acceptHeader === undefined) {
    return false;
  }

  const normalized = acceptHeader.toLowerCase();
  return normalized.includes("text/html") && !normalized.includes("application/json");
}

function parseFormDecision(value: string | undefined): ApprovalDecisionInput["decision"] {
  if (value === "approve") {
    return "APPROVE";
  }
  if (value === "deny") {
    return "DENY";
  }

  throw new GatewayHttpError("Approval form decision must be approve or deny", {
    code: "VALIDATION_ERROR",
    statusCode: 400,
    retriable: false
  });
}
