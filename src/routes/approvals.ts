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
import { applyLocalHtmlResponsePolicy } from "../ui/html.js";
import { renderApprovalPage } from "../ui/approval-page.js";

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
        return applyLocalHtmlResponsePolicy(reply).send(renderApprovalPage(result));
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

    return applyLocalHtmlResponsePolicy(reply).send(renderApprovalPage(result));
  });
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
