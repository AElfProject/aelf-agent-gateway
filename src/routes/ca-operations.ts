import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import {
  caGuardianMutationPrepareBodySchema,
  caOperationIntentResponseSchema,
  caOperationRouteErrorResponses,
  caOperationSendInProgressSchema,
  caOperationSendBodySchema,
  caOperationSendResultSchema,
  caRecoverPrepareBodySchema
} from "../schemas/ca-operations.js";
import type { ChainId } from "../schemas/common.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type {
  CaOperationSendResult,
  CaOperationService,
  PrepareAelfCaRecoverInput,
  PrepareAelfGuardianMutationInput,
  SendAelfCaOperationInput
} from "../services/ca-operation-service.js";

interface CaRecoverPrepareBody {
  fromWalletId: string;
  chainId: ChainId;
  recoverTarget: {
    type: string;
    identifier: string;
  };
  reason?: string;
  idempotencyKey: string;
}

interface CaGuardianMutationPrepareBody {
  fromWalletId: string;
  chainId: ChainId;
  action: "add" | "update" | "remove";
  guardian: {
    type: string;
    identifier: string;
    label?: string;
    verifierId?: string;
  };
  reason?: string;
  idempotencyKey: string;
}

interface CaOperationSendBody {
  prepareId: string;
}

export async function registerCaOperationRoutes(
  app: FastifyInstance,
  caOperationService: CaOperationService
): Promise<void> {
  app.post(
    "/ca/recover/prepare",
    {
      schema: {
        tags: ["ca"],
        operationId: "prepareAelfCaRecover",
        summary: "Prepare a governed Portkey CA recover operation for local approval.",
        security: [{ GatewayBearerAuth: [] }],
        body: caRecoverPrepareBodySchema,
        response: {
          200: caOperationIntentResponseSchema,
          ...caOperationRouteErrorResponses
        }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as CaRecoverPrepareBody;
      const input: PrepareAelfCaRecoverInput = {
        fromWalletId: body.fromWalletId,
        chainId: body.chainId,
        recoverTarget: body.recoverTarget,
        idempotencyKey: body.idempotencyKey
      };
      assignIfPresent(input, "reason", body.reason);
      const result = await caOperationService.prepareAelfCaRecover(identity, input);
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        ...(result.approvalId === undefined ? {} : { approvalId: result.approvalId }),
        riskLevel: result.riskLevel
      });

      return result;
    }
  );

  app.post(
    "/ca/recover/send",
    {
      schema: {
        tags: ["ca"],
        operationId: "sendAelfCaRecover",
        summary: "Send a previously approved governed Portkey CA recover operation.",
        description: "This operation accepts only prepareId and never accepts replacement recover fields.",
        security: [{ GatewayBearerAuth: [] }],
        body: caOperationSendBodySchema,
        response: {
          200: caOperationSendResultSchema,
          202: caOperationSendInProgressSchema,
          ...caOperationRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as CaOperationSendBody;
      const input: SendAelfCaOperationInput = {
        prepareId: body.prepareId
      };
      const result = await caOperationService.sendAelfCaRecover(identity, input);
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        ...(result.approvalId === undefined ? {} : { approvalId: result.approvalId }),
        riskLevel: "CRITICAL",
        ...(result.txId === undefined ? {} : { txId: result.txId })
      });

      const publicResult = toPublicCaOperationSendResult(result);
      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(publicResult) : publicResult;
    }
  );

  app.post(
    "/ca/guardians/prepare",
    {
      schema: {
        tags: ["ca"],
        operationId: "prepareAelfGuardianMutation",
        summary: "Prepare a governed Portkey CA guardian mutation for local approval.",
        security: [{ GatewayBearerAuth: [] }],
        body: caGuardianMutationPrepareBodySchema,
        response: {
          200: caOperationIntentResponseSchema,
          ...caOperationRouteErrorResponses
        }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const body = request.body as CaGuardianMutationPrepareBody;
      const input: PrepareAelfGuardianMutationInput = {
        fromWalletId: body.fromWalletId,
        chainId: body.chainId,
        action: body.action,
        guardian: body.guardian,
        idempotencyKey: body.idempotencyKey
      };
      assignIfPresent(input, "reason", body.reason);
      const result = await caOperationService.prepareAelfGuardianMutation(identity, input);
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        ...(result.approvalId === undefined ? {} : { approvalId: result.approvalId }),
        riskLevel: result.riskLevel
      });

      return result;
    }
  );

  app.post(
    "/ca/guardians/send",
    {
      schema: {
        tags: ["ca"],
        operationId: "sendAelfGuardianMutation",
        summary: "Send a previously approved governed Portkey CA guardian mutation.",
        description: "This operation accepts only prepareId and never accepts replacement guardian fields.",
        security: [{ GatewayBearerAuth: [] }],
        body: caOperationSendBodySchema,
        response: {
          200: caOperationSendResultSchema,
          202: caOperationSendInProgressSchema,
          ...caOperationRouteErrorResponses
        }
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const body = request.body as CaOperationSendBody;
      const input: SendAelfCaOperationInput = {
        prepareId: body.prepareId
      };
      const result = await caOperationService.sendAelfGuardianMutation(identity, input);
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        ...(result.approvalId === undefined ? {} : { approvalId: result.approvalId }),
        riskLevel: "CRITICAL",
        ...(result.txId === undefined ? {} : { txId: result.txId })
      });

      const publicResult = toPublicCaOperationSendResult(result);
      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(publicResult) : publicResult;
    }
  );
}

function toPublicCaOperationSendResult(result: CaOperationSendResult): {
  prepareId: string;
  operation?: CaOperationSendResult["operation"];
  txId?: string;
  status: CaOperationSendResult["status"];
  chainId: CaOperationSendResult["chainId"];
  retryAfterSeconds?: number;
} {
  if (result.status === "SEND_IN_PROGRESS") {
    return {
      prepareId: result.prepareId,
      status: result.status,
      chainId: result.chainId,
      retryAfterSeconds: result.retryAfterSeconds ?? 1
    };
  }
  return {
    prepareId: result.prepareId,
    operation: result.operation,
    ...(result.txId === undefined ? {} : { txId: result.txId }),
    status: result.status,
    chainId: result.chainId
  };
}

function assignIfPresent<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined): void {
  if (value !== undefined) {
    target[key] = value;
  }
}
