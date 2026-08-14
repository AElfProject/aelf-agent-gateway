import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import {
  daoIntentResponseSchema,
  daoOrganizationPrepareBodySchema,
  daoProposalPrepareBodySchema,
  daoRouteErrorResponses,
  daoSendBodySchema,
  daoSendInProgressSchema,
  daoSendResultSchema,
  daoVotePrepareBodySchema
} from "../schemas/dao-write.js";
import { setAuditMetadata, type AuditMetadata } from "../services/audit-service.js";
import type {
  DaoWriteService,
  PrepareDaoOrganizationInput,
  PrepareDaoProposalInput,
  PrepareDaoVoteInput,
  SendDaoIntentInput
} from "../services/dao-write-service.js";

export async function registerDaoWriteRoutes(app: FastifyInstance, service: DaoWriteService): Promise<void> {
  app.post(
    "/dao/organizations/prepare",
    {
      schema: {
        tags: ["dao"],
        operationId: "prepareAelfDaoOrganization",
        summary: "Prepare the reviewed token-governed test DAO for owner approval.",
        security: [{ GatewayBearerAuth: [] }],
        body: daoOrganizationPrepareBodySchema,
        response: { 200: daoIntentResponseSchema, ...daoRouteErrorResponses }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as PrepareDaoOrganizationInput;
      const result = await service.prepareOrganization(identity, body);
      setAuditMetadata(request, {
        walletId: body.walletId,
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });
      return result;
    }
  );

  app.post(
    "/dao/organizations/send",
    {
      schema: {
        tags: ["dao"],
        operationId: "sendAelfDaoOrganization",
        summary: "Send one previously approved governed DAO creation intent.",
        description: "Accepts only prepareId and never accepts replacement DAO parameters.",
        security: [{ GatewayBearerAuth: [] }],
        body: daoSendBodySchema,
        response: {
          200: daoSendResultSchema,
          202: daoSendInProgressSchema,
          ...daoRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as SendDaoIntentInput;
      const result = await service.sendOrganization(identity, body);
      setSendAudit(request, result);
      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
    }
  );

  app.post(
    "/dao/proposals/prepare",
    {
      schema: {
        tags: ["dao"],
        operationId: "prepareAelfDaoProposal",
        summary: "Prepare a typed TomorrowDAO proposal for owner approval.",
        security: [{ GatewayBearerAuth: [] }],
        body: daoProposalPrepareBodySchema,
        response: { 200: daoIntentResponseSchema, ...daoRouteErrorResponses }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as PrepareDaoProposalInput;
      const result = await service.prepareProposal(identity, body);
      setAuditMetadata(request, {
        walletId: body.walletId,
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });
      return result;
    }
  );

  app.post(
    "/dao/proposals/send",
    {
      schema: {
        tags: ["dao"],
        operationId: "sendAelfDaoProposal",
        summary: "Send one previously approved TomorrowDAO proposal intent.",
        description: "Accepts only prepareId and never accepts replacement DAO parameters.",
        security: [{ GatewayBearerAuth: [] }],
        body: daoSendBodySchema,
        response: {
          200: daoSendResultSchema,
          202: daoSendInProgressSchema,
          ...daoRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as SendDaoIntentInput;
      const result = await service.sendProposal(identity, body);
      setSendAudit(request, result);
      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
    }
  );

  app.post(
    "/dao/votes/prepare",
    {
      schema: {
        tags: ["dao"],
        operationId: "prepareAelfDaoVote",
        summary: "Prepare a typed TomorrowDAO vote for owner approval.",
        security: [{ GatewayBearerAuth: [] }],
        body: daoVotePrepareBodySchema,
        response: { 200: daoIntentResponseSchema, ...daoRouteErrorResponses }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as PrepareDaoVoteInput;
      const result = await service.prepareVote(identity, body);
      setAuditMetadata(request, {
        walletId: body.walletId,
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });
      return result;
    }
  );

  app.post(
    "/dao/votes/send",
    {
      schema: {
        tags: ["dao"],
        operationId: "sendAelfDaoVote",
        summary: "Send one previously approved TomorrowDAO vote intent.",
        description: "Accepts only prepareId and never accepts replacement vote parameters.",
        security: [{ GatewayBearerAuth: [] }],
        body: daoSendBodySchema,
        response: {
          200: daoSendResultSchema,
          202: daoSendInProgressSchema,
          ...daoRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as SendDaoIntentInput;
      const result = await service.sendVote(identity, body);
      setSendAudit(request, result);
      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
    }
  );
}

function setSendAudit(
  request: Parameters<typeof setAuditMetadata>[0],
  result: Awaited<ReturnType<DaoWriteService["sendProposal"]>>
): void {
  const metadata: AuditMetadata = { chainId: result.chainId, riskLevel: "HIGH" };
  if ("txId" in result && result.txId !== undefined) {
    metadata.txId = result.txId;
  }
  setAuditMetadata(request, metadata);
}
