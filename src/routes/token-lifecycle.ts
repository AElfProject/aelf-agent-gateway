import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import {
  tokenCreatePrepareBodySchema,
  tokenIssuePrepareBodySchema,
  tokenPrepareResponses,
  tokenQuoteResponses,
  tokenSeedPurchasePrepareBodySchema,
  tokenSeedQuoteQuerySchema,
  tokenSendBodySchema,
  tokenSendResponses,
  type PrepareTokenCreateInput,
  type PrepareTokenIssueInput,
  type PrepareTokenSeedPurchaseInput,
  type SendTokenIntentInput,
  type TokenIntentPublic,
  type TokenSeedQuoteQuery
} from "../schemas/token-lifecycle.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type { NyxIdentityContext } from "../services/nyx-identity-service.js";
import type { TokenLifecycleService } from "../services/token-lifecycle-service.js";

export async function registerTokenLifecycleRoutes(
  app: FastifyInstance,
  service: TokenLifecycleService
): Promise<void> {
  app.get(
    "/tokens/seeds/quote",
    {
      schema: {
        tags: ["token"],
        operationId: "getAelfTokenSeedQuote",
        summary: "Get read-only expiring FT SEED availability and price evidence.",
        description: "This quote is availability evidence only. It is not a reservation or purchase authorization.",
        security: [{ GatewayBearerAuth: [] }],
        querystring: tokenSeedQuoteQuerySchema,
        response: tokenQuoteResponses
      }
    },
    async (request) =>
      await service.getSeedQuote(requireUser(request), request.query as TokenSeedQuoteQuery)
  );

  registerPrepareRoute(
    app,
    "/tokens/seeds/purchase/prepare",
    "prepareAelfTokenSeedPurchase",
    "Prepare one exact ELF allowance prerequisite or one immutable SEED purchase intent.",
    tokenSeedPurchasePrepareBodySchema,
    async (identity, body) =>
      await service.prepareSeedPurchase(identity, body as unknown as PrepareTokenSeedPurchaseInput)
  );
  registerSendRoute(
    app,
    "/tokens/seeds/purchase/send",
    "sendAelfTokenSeedPurchase",
    "Send one approved SEED purchase or exact ELF allowance prerequisite intent.",
    async (identity, body) => await service.sendSeedPurchase(identity, body)
  );

  registerPrepareRoute(
    app,
    "/tokens/create/prepare",
    "prepareAelfTokenCreate",
    "Prepare one exact SEED allowance prerequisite or one immutable Token creation intent.",
    tokenCreatePrepareBodySchema,
    async (identity, body) =>
      await service.prepareTokenCreate(identity, body as unknown as PrepareTokenCreateInput)
  );
  registerSendRoute(
    app,
    "/tokens/create/send",
    "sendAelfTokenCreate",
    "Send one approved Token creation or exact SEED allowance prerequisite intent.",
    async (identity, body) => await service.sendTokenCreate(identity, body)
  );

  registerPrepareRoute(
    app,
    "/tokens/issues/prepare",
    "prepareAelfTokenIssue",
    "Prepare one immutable initial Token issue intent from a confirmed create.",
    tokenIssuePrepareBodySchema,
    async (identity, body) =>
      await service.prepareTokenIssue(identity, body as unknown as PrepareTokenIssueInput)
  );
  registerSendRoute(
    app,
    "/tokens/issues/send",
    "sendAelfTokenIssue",
    "Send one approved initial Token issue intent.",
    async (identity, body) => await service.sendTokenIssue(identity, body)
  );
}

function registerPrepareRoute(
  app: FastifyInstance,
  path: string,
  operationId: string,
  summary: string,
  bodySchema: object,
  prepare: (
    identity: NyxIdentityContext,
    body: Record<string, unknown>
  ) => Promise<TokenIntentPublic>
): void {
  app.post(
    path,
    {
      schema: {
        tags: ["token"],
        operationId,
        summary,
        security: [{ GatewayBearerAuth: [] }],
        body: bodySchema,
        response: tokenPrepareResponses
      }
    },
    async (request, reply) => {
      const result = await prepare(
        requireUser(request),
        request.body as Record<string, unknown>
      );
      setAuditMetadata(request, {
        walletId: result.walletId,
        chainId: result.chainId,
        riskLevel: result.riskLevel
      });
      return reply.code(201).send(result);
    }
  );
}

function registerSendRoute(
  app: FastifyInstance,
  path: string,
  operationId: string,
  summary: string,
  send: (
    identity: NyxIdentityContext,
    body: SendTokenIntentInput
  ) => Promise<{
    prepareId: string;
    chainId: "AELF" | "tDVV";
    status: string;
    txId?: string;
  }>
): void {
  app.post(
    path,
    {
      schema: {
        tags: ["token"],
        operationId,
        summary,
        description: "This operation accepts only prepareId and never refreshes or mutates the prepared transaction.",
        security: [{ GatewayBearerAuth: [] }],
        body: tokenSendBodySchema,
        response: tokenSendResponses
      }
    },
    async (request, reply) => {
      const result = await send(requireUser(request), request.body as SendTokenIntentInput);
      setAuditMetadata(request, {
        chainId: result.chainId,
        riskLevel: "HIGH",
        ...(result.txId === undefined ? {} : { txId: result.txId })
      });
      return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
    }
  );
}
