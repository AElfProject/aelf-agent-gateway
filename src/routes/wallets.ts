import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import {
  createWalletBodySchema,
  walletCreateRouteResponses,
  walletListResponseSchema,
  walletParamsSchema,
  walletProvisionParamsSchema,
  walletProvisionRouteResponses,
  walletRouteResponses
} from "../schemas/wallet.js";
import type { CreateWalletProvisionRequest } from "../domain/wallet-provision.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { WalletProvisionService } from "../services/wallet-provision-service.js";
import type { WalletService } from "../services/wallet-service.js";

interface WalletParams {
  walletId: string;
}

interface WalletProvisionParams {
  provisioningId: string;
}

export async function registerWalletRoutes(
  app: FastifyInstance,
  walletService: WalletService,
  walletProvisionService: WalletProvisionService
): Promise<void> {
  app.post(
    "/wallets",
    {
      schema: {
        tags: ["wallets"],
        operationId: "createAelfWallet",
        summary: "Create local aelf wallet metadata and return public fields only.",
        security: [{ GatewayBearerAuth: [] }],
        body: createWalletBodySchema,
        response: walletCreateRouteResponses
      }
    },
    async (request, reply) => {
      const identity = requireUser(request);
      const outcome = await walletProvisionService.create(
        identity,
        request.body as CreateWalletProvisionRequest
      );
      setAuditMetadata(request, { riskLevel: "MEDIUM" });
      return await reply.code(outcome.statusCode).send(outcome.body);
    }
  );

  app.get(
    "/wallet-provisions/:provisioningId",
    {
      schema: {
        tags: ["wallets"],
        operationId: "getAelfWalletProvisioning",
        summary: "Get owner-scoped public wallet provisioning status.",
        security: [{ GatewayBearerAuth: [] }],
        params: walletProvisionParamsSchema,
        response: walletProvisionRouteResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as WalletProvisionParams;
      return await walletProvisionService.get(identity, params.provisioningId);
    }
  );

  app.get(
    "/wallets",
    {
      schema: {
        tags: ["wallets"],
        operationId: "listAelfWallets",
        summary: "List public aelf wallet metadata for the NyxID owner.",
        security: [{ GatewayBearerAuth: [] }],
        response: {
          200: walletListResponseSchema,
          default: walletRouteResponses.default
        }
      }
    },
    async (request) => {
      const identity = requireUser(request);
      return await walletService.listAelfWallets(identity);
    }
  );

  app.get(
    "/wallets/:walletId",
    {
      schema: {
        tags: ["wallets"],
        operationId: "getAelfWallet",
        summary: "Get public aelf wallet metadata for the NyxID owner.",
        security: [{ GatewayBearerAuth: [] }],
        params: walletParamsSchema,
        response: walletRouteResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as WalletParams;
      return await walletService.getAelfWallet(identity, params.walletId);
    }
  );

  app.post(
    "/wallets/:walletId/active",
    {
      schema: {
        tags: ["wallets"],
        operationId: "setAelfActiveWallet",
        summary: "Set an owned aelf wallet as the active wallet for the NyxID owner.",
        security: [{ GatewayBearerAuth: [] }],
        params: walletParamsSchema,
        response: walletRouteResponses
      }
    },
    async (request) => {
      const identity = requireUser(request);
      const params = request.params as WalletParams;

      setAuditMetadata(request, {
        walletId: params.walletId,
        riskLevel: "MEDIUM"
      });

      return await walletService.setAelfActiveWallet(identity, params.walletId);
    }
  );
}
