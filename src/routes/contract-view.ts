import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  contractViewBodySchema,
  contractViewResponseSchema,
  contractViewRouteErrorResponses
} from "../schemas/contract-view.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { ContractViewInput, ContractViewService } from "../services/contract-view-service.js";

interface ContractViewBody {
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params?: Record<string, unknown>;
}

export async function registerContractViewRoutes(
  app: FastifyInstance,
  contractViewService: ContractViewService
): Promise<void> {
  app.post(
    "/contracts/view",
    {
      schema: {
        tags: ["contracts"],
        operationId: "viewAelfContract",
        summary: "Execute an allowlisted read-only aelf contract method.",
        security: [{ GatewayBearerAuth: [] }],
        body: contractViewBodySchema,
        response: {
          200: contractViewResponseSchema,
          ...contractViewRouteErrorResponses
        }
      }
    },
    async (request) => {
      requireUser(request);
      const body = request.body as ContractViewBody;
      setAuditMetadata(request, {
        chainId: body.chainId
      });

      const input: ContractViewInput = {
        chainId: body.chainId,
        contractAddress: body.contractAddress,
        methodName: body.methodName
      };
      if (body.params !== undefined) {
        input.params = body.params;
      }

      const result = await contractViewService.viewAelfContract(input);
      setAuditMetadata(request, {
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });

      return {
        ok: true,
        traceId: request.traceId,
        chainId: result.chainId,
        contractAddress: result.contractAddress,
        methodName: result.methodName,
        riskLevel: result.riskLevel,
        result: result.result
      };
    }
  );
}
