import type { FastifyInstance } from "fastify";
import { requireUser } from "../plugins/auth.js";
import type { ChainId } from "../schemas/common.js";
import {
  nftCollectionPrepareBodySchema,
  nftCollectionSeedQuoteParamsSchema,
  nftCollectionSeedQuoteResponseSchema,
  nftItemPrepareBodySchema,
  nftListingPrepareBodySchema,
  nftPrepareResponses,
  nftPurchasePrepareBodySchema,
  nftSeedPurchasePrepareBodySchema,
  nftSendBodySchema,
  nftSendResponses,
  nftTransferPrepareBodySchema
} from "../schemas/nft-write.js";
import { setAuditMetadata } from "../services/audit-service.js";
import type {
  NftIntentPublic,
  NftWriteService,
  PrepareNftCollectionInput,
  PrepareNftItemInput,
  PrepareNftListingInput,
  PrepareNftPurchaseInput,
  PrepareNftSeedPurchaseInput,
  PrepareNftTransferInput,
  SendNftInput
} from "../services/nft-write-service.js";
import type { NyxIdentityContext } from "../services/nyx-identity-service.js";

export async function registerNftWriteRoutes(app: FastifyInstance, service: NftWriteService): Promise<void> {
  app.get("/nfts/collections/seed-quotes/:symbol", {
    schema: {
      tags: ["nft"],
      operationId: "getAelfNftCollectionSeedQuote",
      summary: "Read one explicit NFT collection SEED quote.",
      security: [{ GatewayBearerAuth: [] }],
      params: nftCollectionSeedQuoteParamsSchema,
      response: { 200: nftCollectionSeedQuoteResponseSchema }
    }
  }, async (request) => {
    const params = request.params as { symbol: string };
    return await service.getCollectionSeedQuote(requireUser(request), params.symbol);
  });

  registerPrepareRoute(
    app,
    "/nfts/collections/seeds/purchase/prepare",
    "prepareAelfNftCollectionSeedPurchase",
    "Prepare an explicit NFT collection SEED Buy or exact ELF allowance prerequisite.",
    nftSeedPurchasePrepareBodySchema,
    async (identity, body) => await service.prepareCollectionSeedPurchase(
      identity,
      body as unknown as PrepareNftSeedPurchaseInput
    )
  );
  registerSendRoute(
    app,
    "/nfts/collections/seeds/purchase/send",
    "sendAelfNftCollectionSeedPurchase",
    "Send one approved NFT collection SEED purchase intent by prepareId only.",
    async (identity, body) => await service.sendCollectionSeedPurchase(identity, body)
  );

  registerPrepareRoute(
    app,
    "/nfts/collections/prepare",
    "prepareAelfNftCollectionCreate",
    "Prepare a governed TokenAdapter collection creation or exact SEED allowance prerequisite.",
    nftCollectionPrepareBodySchema,
    async (identity, body) => await service.prepareCollection(identity, body as unknown as PrepareNftCollectionInput)
  );
  registerSendRoute(
    app,
    "/nfts/collections/send",
    "sendAelfNftCollectionCreate",
    "Send one approved NFT collection creation or SEED allowance prerequisite intent.",
    async (identity, body) => await service.sendCollection(identity, body)
  );

  registerPrepareRoute(
    app,
    "/nfts/items/prepare",
    "prepareAelfNftItemCreate",
    "Prepare a governed NFT item creation intent.",
    nftItemPrepareBodySchema,
    async (identity, body) => await service.prepareItem(identity, body as unknown as PrepareNftItemInput)
  );
  registerSendRoute(
    app,
    "/nfts/items/send",
    "sendAelfNftItemCreate",
    "Send one approved NFT item creation intent.",
    async (identity, body) => await service.sendItem(identity, body)
  );

  registerPrepareRoute(
    app,
    "/nfts/listings/prepare",
    "prepareAelfNftListing",
    "Prepare a governed fixed-price NFT listing intent.",
    nftListingPrepareBodySchema,
    async (identity, body) => await service.prepareListing(identity, body as unknown as PrepareNftListingInput)
  );
  registerSendRoute(
    app,
    "/nfts/listings/send",
    "sendAelfNftListing",
    "Send one approved NFT listing intent.",
    async (identity, body) => await service.sendListing(identity, body)
  );

  registerPrepareRoute(
    app,
    "/nfts/purchases/prepare",
    "prepareAelfNftPurchase",
    "Prepare a governed NFT purchase or exact allowance prerequisite.",
    nftPurchasePrepareBodySchema,
    async (identity, body) => await service.preparePurchase(identity, body as unknown as PrepareNftPurchaseInput)
  );
  registerSendRoute(
    app,
    "/nfts/purchases/send",
    "sendAelfNftPurchase",
    "Send one approved NFT purchase or allowance prerequisite intent.",
    async (identity, body) => await service.sendPurchase(identity, body)
  );

  registerPrepareRoute(
    app,
    "/nfts/transfers/prepare",
    "prepareAelfNftTransfer",
    "Prepare a governed NFT transfer intent.",
    nftTransferPrepareBodySchema,
    async (identity, body) => await service.prepareTransfer(identity, body as unknown as PrepareNftTransferInput)
  );
  registerSendRoute(
    app,
    "/nfts/transfers/send",
    "sendAelfNftTransfer",
    "Send one approved NFT transfer intent.",
    async (identity, body) => await service.sendTransfer(identity, body)
  );
}

function registerPrepareRoute(
  app: FastifyInstance,
  path: string,
  operationId: string,
  summary: string,
  bodySchema: object,
  prepare: (identity: NyxIdentityContext, body: Record<string, unknown>) => Promise<NftIntentPublic>
): void {
  app.post(path, {
    schema: {
      tags: ["nft"],
      operationId,
      summary,
      security: [{ GatewayBearerAuth: [] }],
      body: bodySchema,
      response: nftPrepareResponses
    }
  }, async (request) => {
    const result = await prepare(requireUser(request), request.body as Record<string, unknown>);
    setAuditMetadata(request, {
      walletId: result.walletId,
      chainId: result.chainId,
      riskLevel: result.riskLevel
    });
    return result;
  });
}

function registerSendRoute(
  app: FastifyInstance,
  path: string,
  operationId: string,
  summary: string,
  send: (identity: NyxIdentityContext, body: SendNftInput) => Promise<{
    prepareId: string;
    chainId: ChainId;
    status: string;
    txId?: string;
  }>
): void {
  app.post(path, {
    schema: {
      tags: ["nft"],
      operationId,
      summary,
      description: "This operation accepts only prepareId and never refreshes NFT price, listing, or allowance data.",
      security: [{ GatewayBearerAuth: [] }],
      body: nftSendBodySchema,
      response: nftSendResponses
    }
  }, async (request, reply) => {
    const result = await send(requireUser(request), request.body as SendNftInput);
    setAuditMetadata(request, {
      chainId: result.chainId,
      riskLevel: "HIGH",
      ...(result.txId === undefined ? {} : { txId: result.txId })
    });
    return result.status === "SEND_IN_PROGRESS" ? reply.code(202).send(result) : result;
  });
}
