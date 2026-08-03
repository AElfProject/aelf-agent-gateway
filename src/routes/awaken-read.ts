import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  awakenPairQuerySchema,
  awakenPairResponses,
  awakenPositionsParamsSchema,
  awakenPositionsQuerySchema,
  awakenPositionsResponses,
  awakenQuoteQuerySchema,
  awakenQuoteResponses
} from "../schemas/awaken-read.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { AwakenReadService } from "../services/awaken-read-service.js";

interface QuoteQuery { chainId: ChainId; symbolIn: string; symbolOut: string; amountIn: string }
interface PairQuery { chainId: ChainId; token0: string; token1: string; feeRate?: string }
interface PositionsParams { walletId: string }
interface PositionsQuery { chainId: ChainId; token0?: string; token1?: string }

export async function registerAwakenReadRoutes(app: FastifyInstance, service: AwakenReadService): Promise<void> {
  app.get("/defi/awaken/quotes", {
    schema: {
      tags: ["defi"], operationId: "getAelfAwakenSwapQuote",
      summary: "Get a normalized Awaken swap quote.", security: [{ GatewayBearerAuth: [] }],
      querystring: awakenQuoteQuerySchema, response: awakenQuoteResponses
    }
  }, async (request) => {
    requireUser(request);
    const query = request.query as QuoteQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const quote = await service.getQuote(query);
    return { ok: true, traceId: request.traceId, quote };
  });

  app.get("/defi/awaken/pairs", {
    schema: {
      tags: ["defi"], operationId: "getAelfAwakenPair",
      summary: "Get normalized Awaken pair state.", security: [{ GatewayBearerAuth: [] }],
      querystring: awakenPairQuerySchema, response: awakenPairResponses
    }
  }, async (request) => {
    requireUser(request);
    const query = request.query as PairQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const pair = await service.getPair(query);
    return { ok: true, traceId: request.traceId, pair };
  });

  app.get("/wallets/:walletId/defi/awaken/positions", {
    schema: {
      tags: ["defi"], operationId: "getAelfAwakenLiquidityPositions",
      summary: "Get Awaken liquidity positions for an owned EOA wallet.", security: [{ GatewayBearerAuth: [] }],
      params: awakenPositionsParamsSchema, querystring: awakenPositionsQuerySchema, response: awakenPositionsResponses
    }
  }, async (request) => {
    const identity = requireUser(request);
    const params = request.params as PositionsParams;
    const query = request.query as PositionsQuery;
    setAuditMetadata(request, { walletId: params.walletId, chainId: query.chainId, riskLevel: "LOW" });
    const positions = await service.getPositions(identity, { walletId: params.walletId, ...query });
    return { ok: true, traceId: request.traceId, positions };
  });
}
