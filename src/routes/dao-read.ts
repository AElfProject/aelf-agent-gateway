import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  daoChainQuerySchema,
  daoDiscussionQuerySchema,
  daoDiscussionResponses,
  daoNetworkProposalListQuerySchema,
  daoNetworkProposalListResponses,
  daoNetworkProposalResponses,
  daoProposalContextQuerySchema,
  daoProposalContextResponses,
  daoProposalParamsSchema
} from "../schemas/dao-read.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { DaoReadService } from "../services/dao-read-service.js";

interface ProposalParams { proposalId: string }
interface ListQuery { chainId: ChainId; limit?: number; offset?: number; proposalType?: number }
interface ChainQuery { chainId: ChainId }
interface ContextQuery { chainId: ChainId; walletId: string; daoId: string }
interface DiscussionQuery { chainId: ChainId; limit?: number; offset?: number; alias?: string }

export async function registerDaoReadRoutes(app: FastifyInstance, service: DaoReadService): Promise<void> {
  app.get("/dao/network/proposals", {
    schema: {
      tags: ["dao"], operationId: "listAelfDaoNetworkProposals",
      summary: "List normalized TomorrowDAO network proposals.", security: [{ GatewayBearerAuth: [] }],
      querystring: daoNetworkProposalListQuerySchema, response: daoNetworkProposalListResponses
    }
  }, async (request) => {
    requireUser(request);
    const query = request.query as ListQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const proposals = await service.listNetworkProposals(query);
    return { ok: true, traceId: request.traceId, proposals };
  });

  app.get("/dao/network/proposals/:proposalId", {
    schema: {
      tags: ["dao"], operationId: "getAelfDaoNetworkProposal",
      summary: "Get a normalized TomorrowDAO network proposal.", security: [{ GatewayBearerAuth: [] }],
      params: daoProposalParamsSchema, querystring: daoChainQuerySchema, response: daoNetworkProposalResponses
    }
  }, async (request) => {
    requireUser(request);
    const params = request.params as ProposalParams;
    const query = request.query as ChainQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const proposal = await service.getNetworkProposal({ ...params, ...query });
    return { ok: true, traceId: request.traceId, proposal };
  });

  app.get("/dao/proposals/:proposalId/context", {
    schema: {
      tags: ["dao"], operationId: "getAelfDaoProposalContext",
      summary: "Get owner-scoped voting context for an EOA wallet.", security: [{ GatewayBearerAuth: [] }],
      params: daoProposalParamsSchema, querystring: daoProposalContextQuerySchema, response: daoProposalContextResponses
    }
  }, async (request) => {
    const identity = requireUser(request);
    const params = request.params as ProposalParams;
    const query = request.query as ContextQuery;
    setAuditMetadata(request, { walletId: query.walletId, chainId: query.chainId, riskLevel: "LOW" });
    const context = await service.getProposalContext(identity, { ...params, ...query });
    return { ok: true, traceId: request.traceId, context };
  });

  app.get("/dao/proposals/:proposalId/discussions", {
    schema: {
      tags: ["dao"], operationId: "listAelfDaoProposalDiscussions",
      summary: "List normalized TomorrowDAO proposal discussions.", security: [{ GatewayBearerAuth: [] }],
      params: daoProposalParamsSchema, querystring: daoDiscussionQuerySchema, response: daoDiscussionResponses
    }
  }, async (request) => {
    requireUser(request);
    const params = request.params as ProposalParams;
    const query = request.query as DiscussionQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const discussions = await service.listDiscussions({ ...params, ...query });
    return { ok: true, traceId: request.traceId, discussions };
  });
}
