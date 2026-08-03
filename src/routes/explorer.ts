import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  explorerAddressParamsSchema,
  explorerAddressResponseSchema,
  explorerBlockParamsSchema,
  explorerBlockResponseSchema,
  explorerChainQuerySchema,
  explorerContractEventsQuerySchema,
  explorerContractEventsResponseSchema,
  explorerContractParamsSchema,
  explorerNftParamsSchema,
  explorerNftResponseSchema,
  explorerRouteErrorResponses,
  explorerSearchQuerySchema,
  explorerSearchResponseSchema,
  explorerStatisticsQuerySchema,
  explorerStatisticsResponseSchema,
  explorerTokenParamsSchema,
  explorerTokenResponseSchema,
  explorerTransactionParamsSchema,
  explorerTransactionResponseSchema
} from "../schemas/explorer.js";
import { createExplorerService, type ExplorerService } from "../services/explorer-service.js";
import { setAuditMetadata } from "../services/audit-service.js";

interface ExplorerSearchQuery {
  query: string;
  chainId?: ChainId;
}

interface ExplorerAddressParams {
  address: string;
}

interface ExplorerTransactionParams {
  txId: string;
}

interface ExplorerBlockParams {
  blockId: string;
}

interface ExplorerTokenParams {
  tokenId: string;
}

interface ExplorerNftParams {
  collection: string;
  tokenId: string;
}

interface ExplorerContractParams {
  contractAddress: string;
}

interface ExplorerChainQuery {
  chainId: ChainId;
}

interface ExplorerStatisticsQuery {
  chainId: ChainId;
  fromBlock?: string | number;
  toBlock?: string | number;
}

interface ExplorerContractEventsQuery extends ExplorerStatisticsQuery {
  eventName?: string;
  limit?: string | number;
  offset?: string | number;
}

export async function registerExplorerRoutes(
  app: FastifyInstance,
  explorerService: ExplorerService = createExplorerService()
): Promise<void> {
  app.get(
    "/explorer/search",
    {
      schema: {
        tags: ["explorer"],
        operationId: "searchAelfscan",
        summary: "Search AelfScan read-only data.",
        security: [{ GatewayBearerAuth: [] }],
        querystring: explorerSearchQuerySchema,
        response: {
          200: explorerSearchResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const query = request.query as ExplorerSearchQuery;
      if (query.chainId === undefined) {
        setAuditMetadata(request, { riskLevel: "LOW" });
      } else {
        setAuditMetadata(request, {
          riskLevel: "LOW",
          chainId: query.chainId
        });
      }
      const result = await explorerService.searchAelfscan(query);

      return {
        ok: true,
        traceId: request.traceId,
        chainId: result.chainId,
        query: result.query,
        results: result.results,
        rawDetails: result.rawDetails
      };
    }
  );

  app.get(
    "/explorer/address/:address",
    {
      schema: {
        tags: ["explorer"],
        operationId: "getAelfscanAddressDetail",
        summary: "Get read-only AelfScan address detail.",
        security: [{ GatewayBearerAuth: [] }],
        params: explorerAddressParamsSchema,
        querystring: explorerChainQuerySchema,
        response: {
          200: explorerAddressResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as ExplorerAddressParams;
      const query = request.query as ExplorerChainQuery;
      setAuditMetadata(request, {
        riskLevel: "LOW",
        chainId: query.chainId
      });
      const detail = await explorerService.getAelfscanAddressDetail({
        address: params.address,
        chainId: query.chainId
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: detail.chainId,
        address: detail.address,
        detail
      };
    }
  );

  app.get(
    "/explorer/transactions/:txId",
    {
      schema: {
        tags: ["explorer"],
        operationId: "getAelfscanTransactionDetail",
        summary: "Get read-only AelfScan transaction detail.",
        security: [{ GatewayBearerAuth: [] }],
        params: explorerTransactionParamsSchema,
        querystring: explorerChainQuerySchema,
        response: {
          200: explorerTransactionResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as ExplorerTransactionParams;
      const query = request.query as ExplorerChainQuery;
      const auditMetadata = {
        riskLevel: "LOW",
        chainId: query.chainId
      };
      const publicTxId = toPublicTxId(params.txId);
      if (publicTxId === undefined) {
        setAuditMetadata(request, auditMetadata);
      } else {
        setAuditMetadata(request, {
          ...auditMetadata,
          txId: publicTxId
        });
      }
      const detail = await explorerService.getAelfscanTransactionDetail({
        txId: params.txId,
        chainId: query.chainId
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: detail.chainId,
        txId: detail.txId,
        detail
      };
    }
  );

  app.get(
    "/explorer/blocks/:blockId",
    {
      schema: {
        tags: ["explorer"],
        operationId: "getAelfscanBlockDetail",
        summary: "Get read-only AelfScan block detail.",
        security: [{ GatewayBearerAuth: [] }],
        params: explorerBlockParamsSchema,
        querystring: explorerChainQuerySchema,
        response: {
          200: explorerBlockResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as ExplorerBlockParams;
      const query = request.query as ExplorerChainQuery;
      setAuditMetadata(request, {
        riskLevel: "LOW",
        chainId: query.chainId
      });
      const detail = await explorerService.getAelfscanBlockDetail({
        blockId: params.blockId,
        chainId: query.chainId
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: detail.chainId,
        blockId: detail.blockId,
        detail
      };
    }
  );

  app.get(
    "/explorer/statistics",
    {
      schema: {
        tags: ["explorer"],
        operationId: "getAelfscanStatistics",
        summary: "Get bounded read-only AelfScan statistics.",
        security: [{ GatewayBearerAuth: [] }],
        querystring: explorerStatisticsQuerySchema,
        response: {
          200: explorerStatisticsResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const query = request.query as ExplorerStatisticsQuery;
      setAuditMetadata(request, {
        riskLevel: "LOW",
        chainId: query.chainId
      });
      const statistics = await explorerService.getAelfscanStatistics(query);

      return {
        ok: true,
        traceId: request.traceId,
        chainId: statistics.chainId,
        statistics
      };
    }
  );

  app.get(
    "/explorer/tokens/:tokenId",
    {
      schema: {
        tags: ["explorer"],
        operationId: "getAelfscanTokenDetail",
        summary: "Get read-only AelfScan token detail.",
        security: [{ GatewayBearerAuth: [] }],
        params: explorerTokenParamsSchema,
        querystring: explorerChainQuerySchema,
        response: {
          200: explorerTokenResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as ExplorerTokenParams;
      const query = request.query as ExplorerChainQuery;
      setAuditMetadata(request, {
        riskLevel: "LOW",
        chainId: query.chainId
      });
      const detail = await explorerService.getAelfscanTokenDetail({
        tokenId: params.tokenId,
        chainId: query.chainId
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: detail.chainId,
        tokenId: detail.tokenId,
        detail
      };
    }
  );

  app.get(
    "/explorer/nfts/:collection/:tokenId",
    {
      schema: {
        tags: ["explorer"],
        operationId: "getAelfscanNftDetail",
        summary: "Get read-only AelfScan NFT detail.",
        security: [{ GatewayBearerAuth: [] }],
        params: explorerNftParamsSchema,
        querystring: explorerChainQuerySchema,
        response: {
          200: explorerNftResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as ExplorerNftParams;
      const query = request.query as ExplorerChainQuery;
      setAuditMetadata(request, {
        riskLevel: "LOW",
        chainId: query.chainId
      });
      const detail = await explorerService.getAelfscanNftDetail({
        collection: params.collection,
        tokenId: params.tokenId,
        chainId: query.chainId
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: detail.chainId,
        collection: detail.collection,
        tokenId: detail.tokenId,
        detail
      };
    }
  );

  app.get(
    "/explorer/contracts/:contractAddress/events",
    {
      schema: {
        tags: ["explorer"],
        operationId: "listAelfscanContractEvents",
        summary: "List bounded read-only AelfScan contract events.",
        security: [{ GatewayBearerAuth: [] }],
        params: explorerContractParamsSchema,
        querystring: explorerContractEventsQuerySchema,
        response: {
          200: explorerContractEventsResponseSchema,
          ...explorerRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as ExplorerContractParams;
      const query = request.query as ExplorerContractEventsQuery;
      setAuditMetadata(request, {
        riskLevel: "LOW",
        chainId: query.chainId
      });
      const result = await explorerService.listAelfscanContractEvents({
        contractAddress: params.contractAddress,
        ...query
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: result.chainId,
        contractAddress: result.contractAddress,
        events: result.events,
        rawDetails: result.rawDetails
      };
    }
  );
}

function toPublicTxId(value: string): string | undefined {
  const txId = value.trim();
  return /^[A-Fa-f0-9]{64}$/u.test(txId) ? txId : undefined;
}
