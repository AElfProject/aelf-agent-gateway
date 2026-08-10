import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  transactionParamsSchema,
  transactionResultQuerySchema,
  transactionResultResponseSchema,
  transactionRouteErrorResponses
} from "../schemas/transaction.js";
import { setAuditMetadata } from "../services/audit-service.js";
import { createChainQueryService, type ChainQueryService } from "../services/chain-query-service.js";

interface TransactionParams {
  txId: string;
}

interface TransactionResultQuery {
  chainId: ChainId;
}

export async function registerTransactionRoutes(
  app: FastifyInstance,
  chainQueryService: ChainQueryService = createChainQueryService()
): Promise<void> {
  app.get(
    "/transactions/:txId",
    {
      schema: {
        tags: ["transactions"],
        operationId: "getAelfTransactionResult",
        summary: "Get aelf transaction result by transaction id.",
        security: [{ GatewayBearerAuth: [] }],
        params: transactionParamsSchema,
        querystring: transactionResultQuerySchema,
        response: {
          200: transactionResultResponseSchema,
          ...transactionRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const params = request.params as TransactionParams;
      const query = request.query as TransactionResultQuery;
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
      const result = await chainQueryService.getAelfTransactionResult({
        chainId: query.chainId,
        txId: params.txId
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: result.chainId,
        txId: result.txId,
        status: result.status,
        blockHeight: result.blockHeight,
        blockHash: result.blockHash,
        from: result.from,
        to: result.to,
        errorMessage: result.errorMessage,
        transactionEffect: result.transactionEffect,
        rawDetails: result.rawDetails
      };
    }
  );
}

function toPublicTxId(value: string): string | undefined {
  const txId = value.trim();
  return /^[A-Fa-f0-9]{64}$/u.test(txId) ? txId : undefined;
}
