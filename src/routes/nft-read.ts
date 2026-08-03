import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  nftChainQuerySchema,
  nftCollectionResponses,
  nftItemResponses,
  nftMarketResponses,
  nftQuoteQuerySchema,
  nftQuoteResponses,
  nftSymbolParamsSchema
} from "../schemas/nft-read.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { NftReadService } from "../services/nft-read-service.js";

interface SymbolParams { symbol: string }
interface ChainQuery { chainId: ChainId }
interface QuoteQuery extends ChainQuery { quantity?: string; paymentSymbol?: string }

export async function registerNftReadRoutes(app: FastifyInstance, service: NftReadService): Promise<void> {
  app.get("/nfts/collections/:symbol", {
    schema: {
      tags: ["nft"], operationId: "getAelfNftCollection",
      summary: "Get a normalized eForest NFT collection.", security: [{ GatewayBearerAuth: [] }],
      params: nftSymbolParamsSchema, querystring: nftChainQuerySchema, response: nftCollectionResponses
    }
  }, async (request) => {
    requireUser(request);
    const params = request.params as SymbolParams;
    const query = request.query as ChainQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const collection = await service.getCollection({ ...params, ...query });
    return { ok: true, traceId: request.traceId, collection };
  });

  app.get("/nfts/items/:symbol", {
    schema: {
      tags: ["nft"], operationId: "getAelfNftItem",
      summary: "Get a normalized eForest NFT item.", security: [{ GatewayBearerAuth: [] }],
      params: nftSymbolParamsSchema, querystring: nftChainQuerySchema, response: nftItemResponses
    }
  }, async (request) => {
    requireUser(request);
    const params = request.params as SymbolParams;
    const query = request.query as ChainQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const item = await service.getItem({ ...params, ...query });
    return { ok: true, traceId: request.traceId, item };
  });

  app.get("/nfts/items/:symbol/market", {
    schema: {
      tags: ["nft"], operationId: "getAelfNftMarketDetail",
      summary: "Get normalized eForest market detail.", security: [{ GatewayBearerAuth: [] }],
      params: nftSymbolParamsSchema, querystring: nftChainQuerySchema, response: nftMarketResponses
    }
  }, async (request) => {
    requireUser(request);
    const params = request.params as SymbolParams;
    const query = request.query as ChainQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const market = await service.getMarketDetail({ ...params, ...query });
    return { ok: true, traceId: request.traceId, market };
  });

  app.get("/nfts/items/:symbol/quote", {
    schema: {
      tags: ["nft"], operationId: "getAelfNftPriceQuote",
      summary: "Get a normalized bounded eForest purchase quote.", security: [{ GatewayBearerAuth: [] }],
      params: nftSymbolParamsSchema, querystring: nftQuoteQuerySchema, response: nftQuoteResponses
    }
  }, async (request) => {
    requireUser(request);
    const params = request.params as SymbolParams;
    const query = request.query as QuoteQuery;
    setAuditMetadata(request, { chainId: query.chainId, riskLevel: "LOW" });
    const quote = await service.getPriceQuote({ ...params, ...query });
    return { ok: true, traceId: request.traceId, quote };
  });
}
