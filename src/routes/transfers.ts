import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  transferIntentResponseSchema,
  transferPrepareBodySchema,
  transferRouteErrorResponses,
  sendInProgressResponseSchema,
  transferSendBodySchema,
  transferSendResultSchema
} from "../schemas/transfer.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { AuditMetadata } from "../services/audit-service.js";
import type { PrepareAelfTransferInput, SendAelfTransferInput, TransferService } from "../services/transfer-service.js";

interface TransferPrepareBody {
  fromWalletId: string;
  to: string;
  symbol: string;
  amount: string;
  chainId: ChainId;
  memo?: string;
  idempotencyKey: string;
}

interface TransferSendBody {
  prepareId: string;
}

export async function registerTransferRoutes(app: FastifyInstance, transferService: TransferService): Promise<void> {
  app.post(
    "/transfers/prepare",
    {
      schema: {
        tags: ["transfers"],
        operationId: "prepareAelfTransfer",
        summary: "Validate and prepare an aelf token transfer without signing.",
        security: [{ GatewayBearerAuth: [] }],
        body: transferPrepareBodySchema,
        response: {
          200: transferIntentResponseSchema,
          ...transferRouteErrorResponses
        }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as TransferPrepareBody;
      const input: PrepareAelfTransferInput = {
        fromWalletId: body.fromWalletId,
        to: body.to,
        symbol: body.symbol,
        amount: body.amount,
        chainId: body.chainId,
        idempotencyKey: body.idempotencyKey
      };
      assignIfPresent(input, "memo", body.memo);

      const result = await transferService.prepareAelfTransfer(identity, input);
      setAuditMetadata(request, {
        walletId: body.fromWalletId,
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });

      return result;
    }
  );

  app.post(
    "/transfers/send",
    {
      schema: {
        tags: ["transfers"],
        operationId: "sendAelfTransfer",
        summary: "Send a previously approved transfer intent.",
        description: "This operation accepts only prepareId and never accepts replacement transfer parameters.",
        security: [{ GatewayBearerAuth: [] }],
        body: transferSendBodySchema,
        response: {
          200: transferSendResultSchema,
          202: sendInProgressResponseSchema,
          ...transferRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as TransferSendBody;
      const input: SendAelfTransferInput = {
        prepareId: body.prepareId
      };
      const result = await transferService.sendAelfTransfer(identity, input);
      const metadata: AuditMetadata = {
        chainId: result.chainId,
        riskLevel: "HIGH"
      };
      assignIfPresent(metadata, "txId", "txId" in result ? result.txId : undefined);
      setAuditMetadata(request, metadata);

      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
    }
  );
}

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}
