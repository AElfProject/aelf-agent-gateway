import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import { balanceQuerySchema, balanceRouteResponses } from "../schemas/balance.js";
import type { ChainId } from "../schemas/common.js";
import type { BalanceService } from "../services/balance-service.js";

interface BalanceQuery {
  walletId?: string;
  address?: string;
  symbol?: string;
  chainId: ChainId;
}

export async function registerBalanceRoutes(app: FastifyInstance, balanceService: BalanceService): Promise<void> {
  app.get(
    "/balances",
    {
      schema: {
        tags: ["balances"],
        operationId: "getAelfBalance",
        summary: "Get exact ELF balance by walletId or address.",
        security: [{ GatewayBearerAuth: [] }],
        querystring: balanceQuerySchema,
        response: balanceRouteResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      return await balanceService.getAelfBalance(identity, request.query as BalanceQuery);
    }
  );
}
