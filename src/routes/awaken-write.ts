import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  awakenSwapPrepareBodySchema,
  awakenSwapPrepareResponses,
  awakenSwapSendBodySchema,
  awakenSwapSendResponses
} from "../schemas/awaken-write.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { AwakenWriteService } from "../services/awaken-write-service.js";

interface AwakenSwapPrepareBody {
  walletId: string;
  chainId: ChainId;
  symbolIn: string;
  symbolOut: string;
  amountIn: string;
  slippageBps: number;
  idempotencyKey: string;
  prerequisitePrepareId?: string;
}

interface AwakenSwapSendBody {
  prepareId: string;
}

export async function registerAwakenWriteRoutes(app: FastifyInstance, service: AwakenWriteService): Promise<void> {
  app.post("/defi/awaken/swaps/prepare", {
    schema: {
      tags: ["defi"],
      operationId: "prepareAelfAwakenSwap",
      summary: "Prepare an exact-input Awaken swap or its bounded allowance prerequisite.",
      security: [{ GatewayBearerAuth: [] }],
      body: awakenSwapPrepareBodySchema,
      response: awakenSwapPrepareResponses
    }
  }, async (request) => {
    const identity = requireUser(request);
    const body = request.body as AwakenSwapPrepareBody;
    const result = await service.prepare(identity, body);
    setAuditMetadata(request, {
      walletId: result.walletId,
      chainId: result.chainId,
      riskLevel: result.riskLevel
    });
    return result;
  });

  app.post("/defi/awaken/swaps/send", {
    schema: {
      tags: ["defi"],
      operationId: "sendAelfAwakenSwap",
      summary: "Send one approved Awaken swap or allowance prerequisite intent.",
      description: "This operation accepts only prepareId and never re-quotes or changes allowance.",
      security: [{ GatewayBearerAuth: [] }],
      body: awakenSwapSendBodySchema,
      response: awakenSwapSendResponses
    }
  }, async (request, reply) => {
    const identity = requireUser(request);
    const body = request.body as AwakenSwapSendBody;
    const result = await service.send(identity, body);
    setAuditMetadata(request, {
      chainId: result.chainId,
      riskLevel: "HIGH",
      ...("txId" in result && result.txId !== undefined ? { txId: result.txId } : {})
    });
    return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
  });
}
