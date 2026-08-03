import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  portfolioParamsSchema,
  portfolioQuerySchema,
  portfolioRouteResponses,
  tokenListRouteResponses
} from "../schemas/portfolio.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { PortfolioService } from "../services/portfolio-service.js";

interface PortfolioParams {
  walletId: string;
}

interface PortfolioQuery {
  chainId: ChainId;
}

export async function registerPortfolioRoutes(app: FastifyInstance, portfolioService: PortfolioService): Promise<void> {
  app.get(
    "/wallets/:walletId/portfolio",
    {
      schema: {
        tags: ["portfolio"],
        operationId: "getAelfPortfolio",
        summary: "Get read-only token and NFT holdings for an owned aelf wallet.",
        security: [{ GatewayBearerAuth: [] }],
        params: portfolioParamsSchema,
        querystring: portfolioQuerySchema,
        response: portfolioRouteResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as PortfolioParams;
      const query = request.query as PortfolioQuery;

      setAuditMetadata(request, {
        walletId: params.walletId,
        chainId: query.chainId,
        riskLevel: "LOW"
      });

      return await portfolioService.getAelfPortfolio(identity, {
        walletId: params.walletId,
        chainId: query.chainId
      });
    }
  );

  app.get(
    "/wallets/:walletId/tokens",
    {
      schema: {
        tags: ["portfolio"],
        operationId: "getAelfTokenList",
        summary: "Get read-only fungible token holdings for an owned aelf wallet.",
        security: [{ GatewayBearerAuth: [] }],
        params: portfolioParamsSchema,
        querystring: portfolioQuerySchema,
        response: tokenListRouteResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as PortfolioParams;
      const query = request.query as PortfolioQuery;

      setAuditMetadata(request, {
        walletId: params.walletId,
        chainId: query.chainId,
        riskLevel: "LOW"
      });

      return await portfolioService.getAelfTokenList(identity, {
        walletId: params.walletId,
        chainId: query.chainId
      });
    }
  );
}
