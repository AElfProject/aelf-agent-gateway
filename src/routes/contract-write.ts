import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import {
  contractWriteIntentResponseSchema,
  contractWritePrepareBodySchema,
  contractWriteRouteErrorResponses,
  contractWriteSendBodySchema,
  contractWriteSendResultSchema
} from "../schemas/contract-write.js";
import { sendInProgressResponseSchema } from "../schemas/transfer.js";
import type { ChainId } from "../schemas/common.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { AuditMetadata } from "../services/audit-service.js";
import type {
  ContractWriteService,
  PrepareAelfContractWriteInput,
  SendAelfContractWriteInput
} from "../services/contract-write-service.js";

interface ContractWritePrepareBody {
  fromWalletId: string;
  chainId: ChainId;
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
  idempotencyKey: string;
}

interface ContractWriteSendBody {
  prepareId: string;
}

export async function registerContractWriteRoutes(
  app: FastifyInstance,
  contractWriteService: ContractWriteService
): Promise<void> {
  app.post(
    "/contracts/write/prepare",
    {
      schema: {
        tags: ["contracts"],
        operationId: "prepareAelfContractWrite",
        summary: "Validate and prepare an allowlisted aelf contract write without signing.",
        security: [{ GatewayBearerAuth: [] }],
        body: contractWritePrepareBodySchema,
        response: {
          200: contractWriteIntentResponseSchema,
          ...contractWriteRouteErrorResponses
        }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as ContractWritePrepareBody;
      const input: PrepareAelfContractWriteInput = {
        fromWalletId: body.fromWalletId,
        chainId: body.chainId,
        contractAddress: body.contractAddress,
        methodName: body.methodName,
        params: body.params,
        idempotencyKey: body.idempotencyKey
      };
      const result = await contractWriteService.prepareAelfContractWrite(identity, input);
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });

      return result;
    }
  );

  app.post(
    "/contracts/write/send",
    {
      schema: {
        tags: ["contracts"],
        operationId: "sendAelfContractWrite",
        summary: "Send a previously approved allowlisted contract write.",
        description: "This operation accepts only prepareId and never accepts replacement contract parameters.",
        security: [{ GatewayBearerAuth: [] }],
        body: contractWriteSendBodySchema,
        response: {
          200: contractWriteSendResultSchema,
          202: sendInProgressResponseSchema,
          ...contractWriteRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as ContractWriteSendBody;
      const input: SendAelfContractWriteInput = {
        prepareId: body.prepareId
      };
      const result = await contractWriteService.sendAelfContractWrite(identity, input);
      const auditMetadata: AuditMetadata = {
        chainId: result.chainId,
        riskLevel: "HIGH"
      };
      assignIfPresent(auditMetadata, "txId", "txId" in result ? result.txId : undefined);
      setAuditMetadata(request, auditMetadata);

      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
    }
  );
}

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}
