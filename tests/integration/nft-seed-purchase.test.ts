import fastify, { type FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { closeDatabaseClient } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import {
  computeEforestNftSeedQuoteDigest,
  type EforestNftCollectionSeedQuote
} from "../../src/adapters/eforest-adapter.js";
import type { ProviderWorkerRpc } from "../../src/adapters/provider-worker-contract.js";
import type { EforestProviderConfig, FixtureOperationFoundationConfig } from "../../src/config/domain-providers.js";
import {
  buildDomainIntentMetadata,
  createProviderSnapshot,
  type ProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerNftWriteRoutes } from "../../src/routes/nft-write.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import {
  NftWriteService,
  type NftDomainSender,
  type NftPaymentAllowanceReader,
  type NftSeedWorkflowReader,
  type NftWriteReader
} from "../../src/services/nft-write-service.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const ownerId = "nyx-nft-seed-owner";
const walletId = "nft-seed-wallet";
const baseAddress = "A".repeat(48);
const owner = `ELF_${baseAddress}_AELF`;
const multiToken = `ELF_${"M".repeat(48)}_AELF`;
const symbolRegister = `ELF_${"S".repeat(48)}_AELF`;
const tokenAdapter = `ELF_${"T".repeat(48)}_AELF`;
const contractSetHash = "c".repeat(64);
const quoteDigest = computeEforestNftSeedQuoteDigest({
  assetType: "NFT_COLLECTION",
  providerTokenType: "NFT",
  symbol: "NYXART-0",
  available: true,
  priceSymbol: "ELF",
  price: "2",
  priceRaw: "200000000",
  quotedAt: now.toISOString(),
  expiresAt: "2030-01-01T00:00:30.000Z",
  contractSetHash
});

describe("NFT collection SEED purchase HTTP boundary", () => {
  let database: SqliteDatabase;
  let repositories: RepositoryBundle;
  let app: FastifyInstance;
  let allowanceRaw: string;
  let quote: EforestNftCollectionSeedQuote;
  let dispatched: Array<{ prepareId: string; operation: string }>;
  let confirmedSeedEvidenceOverrides: Record<string, unknown>;
  let collectionSyncOverrides: Record<string, unknown>;
  let seedReader: NftSeedWorkflowReader;
  let dispatchTarget: NftDomainSender["dispatch"];

  beforeEach(async () => {
    database = await bootstrapDatabase({ filename: ":memory:" });
    repositories = createSqliteRepositoryBundle(database);
    await repositories.walletRepository.create({
      id: walletId,
      ownerNyxUserId: ownerId,
      walletType: "EOA",
      baseAddress,
      aelfAddress: owner,
      tdvvAddress: `ELF_${baseAddress}_tDVV`,
      storageRef: "portkey-eoa://wallets/nft-seed",
      active: true,
      createdAt: now
    });
    allowanceRaw = "0";
    quote = availableQuote();
    dispatched = [];
    confirmedSeedEvidenceOverrides = {};
    collectionSyncOverrides = {};
    const allowanceReader: NftPaymentAllowanceReader = {
      getAllowance: vi.fn(async (input) => ({ ...input, amount: allowanceRaw })),
      getBalance: vi.fn(async (input) => ({ ...input, amount: input.symbol === "ELF" ? "475000000" : "1" })),
      getTokenInfo: vi.fn(async (input) => ({ ...input, decimals: input.symbol === "ELF" ? 8 : 0 }))
    };
    seedReader = {
      getQuote: vi.fn(async () => quote),
      resolveConfirmedSeed: vi.fn(async (input) => ({
        assetType: "NFT_COLLECTION" as const,
        providerTokenType: "NFT" as const,
        tokenSymbol: input.tokenSymbol,
        seedSymbol: "SEED-321",
        owner: input.owner,
        purchasePrepareId: input.purchasePrepareId,
        purchaseTxId: input.purchaseTxId,
        purchaseEffectDigest: "e".repeat(64),
        balanceRaw: "1" as const,
        observedAt: now.toISOString(),
        contractSetHash,
        ...confirmedSeedEvidenceOverrides
      })),
      resolveSyncedCollection: vi.fn(async (input) => ({
        assetType: "NFT_COLLECTION" as const,
        symbol: input.symbol,
        owner: input.owner,
        totalSupplyRaw: "1" as const,
        decimals: 0 as const,
        chainId: "tDVV" as const,
        observedAt: now.toISOString(),
        ...collectionSyncOverrides
      }))
    };
    dispatchTarget = vi.fn(async (_ownerId, prepareId, operation) => {
      dispatched.push({ prepareId, operation });
      return {
        prepareId,
        txId: "a".repeat(64),
        status: "SENT" as const,
        chainId: operation === "NFT_SEED_PAYMENT_APPROVE" || operation === "TOKEN_SEED_PURCHASE"
          ? "AELF" as const
          : "tDVV" as const
      };
    });
    const sender: NftDomainSender = {
      dispatch: async (...args) => await dispatchTarget(...args)
    };
    const service = new NftWriteService({
      config: eforestConfig(),
      fixtureOperationConfig: fixtureConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork, {
        now: () => now,
        selectApprovalProvider: () => ({
          kind: "LOCAL",
          async prepareDelivery() { throw new Error("LOCAL has no delivery"); },
          async refreshDecision() { return { status: "PENDING", channel: "unknown" }; },
          async readReadiness() { return { kind: "LOCAL", status: "ready", reasons: [] }; }
        })
      }),
      reader: emptyNftReader(),
      seedReader,
      allowanceReader,
      sender
    }, { now: () => now, workflowIdFactory: () => "nwf_nft_seed_1" });

    app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      request.identity = {
        userId: ownerId,
        scopes: ["aelf:gateway"],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    await registerNftWriteRoutes(app, service);
    await app.ready();
  });

  it("exposes the normalized NFT quote without provider payload", async () => {
    const response = await app.inject({ method: "GET", url: "/nfts/collections/seed-quotes/NYXART-0" });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual(quote);
  });

  it("re-quotes the issued digest before purchase prepare", async () => {
    const issued = await app.inject({
      method: "GET",
      url: "/nfts/collections/seed-quotes/NYXART-0"
    });
    expect(issued.statusCode, issued.body).toBe(200);

    allowanceRaw = "200000000";
    const prepared = await prepare("nft-seed-execution-requote");

    expect(prepared.statusCode, prepared.body).toBe(200);
    expect(seedReader.getQuote).toHaveBeenNthCalledWith(1, { symbol: "NYXART-0" });
    expect(seedReader.getQuote).toHaveBeenNthCalledWith(2, {
      symbol: "NYXART-0",
      expectedQuoteDigest: quoteDigest,
      expectedQuote: quote
    });
  });

  it("rejects prepare without immutable issued quote facts before persistence", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/nfts/collections/seeds/purchase/prepare",
      payload: {
        walletId,
        chainId: "AELF",
        symbol: "NYXART-0",
        assetType: "NFT_COLLECTION",
        issueTo: owner,
        maxPrice: "2",
        quoteDigest,
        idempotencyKey: "nft-seed-missing-issued-quote"
      }
    });

    expect(response.statusCode).toBe(400);
    expect(seedReader.getQuote).not.toHaveBeenCalled();
    expect(await repositories.txIntentRepository.findByIdempotencyKey(
      ownerId,
      "nft-seed-missing-issued-quote"
    )).toBeUndefined();
  });

  it("rejects a forged 151-day issued window before provider reads or repository access", async () => {
    const forgedInput = {
      ...availableQuote(),
      quotedAt: "2030-01-01T00:00:00.000Z",
      expiresAt: "2030-06-01T00:00:00.000Z"
    };
    const { quoteDigest: _quoteDigest, ...digestInput } = forgedInput;
    const forged = Object.freeze({
      ...digestInput,
      quoteDigest: computeEforestNftSeedQuoteDigest(digestInput)
    });
    const findExisting = vi.spyOn(repositories.txIntentRepository, "findByIdempotencyKey");
    const getWallet = vi.spyOn(repositories.walletRepository, "getByOwner");

    const response = await prepare("nft-seed-forged-long-window", undefined, forged);

    expect(response.statusCode, response.body).toBe(502);
    expect(response.json()).toMatchObject({ error: { code: "NFT_SEED_QUOTE_INVALID" } });
    expect(seedReader.getQuote).not.toHaveBeenCalled();
    expect(findExisting).not.toHaveBeenCalled();
    expect(getWallet).not.toHaveBeenCalled();
    expect(await repositories.txIntentRepository.findByIdempotencyKey(
      ownerId,
      "nft-seed-forged-long-window"
    )).toBeUndefined();
  });

  it("prepares one exact allowance, then the immutable NFT Buy after confirmed reread", async () => {
    const prerequisite = await prepare("nft-seed-allowance");
    expect(prerequisite.statusCode, prerequisite.body).toBe(200);
    expect(prerequisite.json()).toMatchObject({
      operation: "NFT_SEED_PAYMENT_APPROVE",
      stage: "PREREQUISITE",
      workflowId: "nwf_nft_seed_1",
      preview: { summary: { amountAtomic: "200000000", maxAmountAtomic: "200000000" } }
    });
    const storedApproval = await repositories.approvalEventRepository.getById(prerequisite.json().approvalId);
    expect(storedApproval).toMatchObject({ provider: "LOCAL", channel: "LOCAL" });

    await repositories.txIntentRepository.updateStatus(ownerId, prerequisite.json().prepareId, {
      status: "CONFIRMED",
      txId: "b".repeat(64),
      updatedAt: now
    });
    allowanceRaw = "200000000";
    const target = await prepare("nft-seed-purchase", prerequisite.json().prepareId);
    expect(target.statusCode, target.body).toBe(200);
    expect(target.json()).toMatchObject({
      operation: "TOKEN_SEED_PURCHASE",
      stage: "TARGET",
      workflowId: "nwf_nft_seed_1",
      preview: {
        summary: {
          assetType: "NFT_COLLECTION",
          providerTokenType: "NFT",
          symbol: "NYXART-0",
          priceAtomic: "200000000",
          maxPriceAtomic: "200000000",
          issueTo: owner,
          quoteDigest,
          contractSetHash
        }
      }
    });

    const mutatedSend = await app.inject({
      method: "POST",
      url: "/nfts/collections/seeds/purchase/send",
      payload: { prepareId: target.json().prepareId, maxPrice: "3" }
    });
    expect(mutatedSend.statusCode).toBe(400);
    expect(dispatched).toEqual([]);

    const send = await app.inject({
      method: "POST",
      url: "/nfts/collections/seeds/purchase/send",
      payload: { prepareId: target.json().prepareId }
    });
    expect(send.statusCode, send.body).toBe(200);
    expect(dispatched).toEqual([{ prepareId: target.json().prepareId, operation: "TOKEN_SEED_PURCHASE" }]);
  });

  it("fails closed through NftWriteService before claim after a disabled restart", async () => {
    allowanceRaw = "200000000";
    const target = await prepare("nft-seed-disabled-after-prepare");
    expect(target.statusCode, target.body).toBe(200);
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: target.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });

    const claimDispatch = vi.spyOn(repositories.unitOfWork, "claimDispatch");
    const workerRequest = vi.fn();
    const restartedDispatcher = new DispatchService({
      unitOfWork: repositories.unitOfWork,
      txIntentRepository: repositories.txIntentRepository,
      approvalEventRepository: repositories.approvalEventRepository,
      walletRepository: repositories.walletRepository,
      txDispatchRepository: repositories.txDispatchRepository,
      worker: { request: workerRequest } as unknown as ProviderWorkerRpc
    }, {
      now: () => now,
      fixtureOperationConfig: { ...fixtureConfig(), nftSeedWriteEnabled: false }
    });
    dispatchTarget = restartedDispatcher.dispatch.bind(restartedDispatcher);

    const response = await app.inject({
      method: "POST",
      url: "/nfts/collections/seeds/purchase/send",
      payload: { prepareId: target.json().prepareId }
    });

    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({
      error: {
        code: "PAYLOAD_MISMATCH",
        message: "NFT SEED purchase dispatch is disabled"
      }
    });
    expect(claimDispatch).not.toHaveBeenCalled();
    expect(workerRequest).not.toHaveBeenCalled();
    expect(dispatched).toEqual([]);
  });

  it("does not create an approval when the existing exact-or-greater allowance is sufficient", async () => {
    allowanceRaw = "200000000";
    const response = await prepare("nft-seed-direct");
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ operation: "TOKEN_SEED_PURCHASE", stage: "TARGET" });
    expect(await repositories.txIntentRepository.getByOwner(ownerId, response.json().prepareId))
      .toMatchObject({ operation: "TOKEN_SEED_PURCHASE" });
  });

  it.each([
    ["FT identity", { providerTokenType: "FT" }],
    ["wrong symbol", { symbol: "NYXARTA-0" }],
    ["non ELF", { priceSymbol: "USDT" }],
    ["stale", { expiresAt: now.toISOString() }],
    ["price drift", { priceRaw: "200000001" }],
    ["digest drift", { quoteDigest: "f".repeat(64) }]
  ] as const)("rejects %s before persistence", async (_label, drift) => {
    quote = { ...availableQuote(), ...drift } as EforestNftCollectionSeedQuote;
    const response = await prepare("nft-seed-drift");
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(await repositories.txIntentRepository.findByIdempotencyKey(ownerId, "nft-seed-drift"))
      .toBeUndefined();
    expect(dispatched).toEqual([]);
  });

  it("binds fresh confirmed NFT SEED evidence to one collection TokenAdapter create", async () => {
    const purchase = await prepareConfirmedPurchase("nft-seed-confirmed-for-collection");
    allowanceRaw = "1";

    const collection = await prepareCollection("nft-collection-from-confirmed-seed", purchase.prepareId);

    expect(collection.statusCode, collection.body).toBe(200);
    expect(collection.json()).toMatchObject({
      operation: "NFT_COLLECTION_CREATE",
      workflowId: "nwf_nft_seed_1",
      preview: {
        summary: {
          symbol: "NYXART-0",
          seedSymbol: "SEED-321",
          purchasePrepareId: purchase.prepareId,
          confirmedSeedEvidence: {
            assetType: "NFT_COLLECTION",
            providerTokenType: "NFT",
            tokenSymbol: "NYXART-0",
            seedSymbol: "SEED-321",
            owner,
            purchasePrepareId: purchase.prepareId,
            purchaseTxId: "d".repeat(64),
            purchaseEffectDigest: "e".repeat(64),
            balanceRaw: "1",
            observedAt: now.toISOString(),
            contractSetHash
          }
        }
      }
    });
    const stored = await repositories.txIntentRepository.getByOwner(ownerId, collection.json().prepareId);
    expect(JSON.parse(stored!.domainPayloadJson!)).toMatchObject({
      metadata: { createInput: { seedSymbol: "SEED-321", totalSupply: "1", decimals: 0 } },
      confirmedSeedEvidence: { purchasePrepareId: purchase.prepareId, balanceRaw: "1" }
    });
    expect(seedReader.resolveConfirmedSeed).toHaveBeenCalledWith(expect.objectContaining({
      owner,
      purchasePrepareId: purchase.prepareId,
      purchaseTxId: "d".repeat(64),
      tokenSymbol: "NYXART-0",
      contractSetHash
    }));
  });

  it.each([
    ["wrong owner", { owner: `ELF_${"Z".repeat(48)}_AELF` }],
    ["wrong type", { providerTokenType: "FT" }],
    ["wrong requested symbol", { tokenSymbol: "NYXARTA-0" }],
    ["wrong SEED", { seedSymbol: "SEED-999" }],
    ["non-exact balance", { balanceRaw: "0" }],
    ["stale observation", { observedAt: "2029-12-31T23:58:00.000Z" }],
    ["contract drift", { contractSetHash: "f".repeat(64) }]
  ] as const)("rejects %s confirmed SEED evidence before collection persistence", async (_label, drift) => {
    const purchase = await prepareConfirmedPurchase(`nft-seed-evidence-${_label.replaceAll(" ", "-")}`);
    confirmedSeedEvidenceOverrides = drift as unknown as Record<string, unknown>;
    allowanceRaw = "1";

    const collection = await prepareCollection(`nft-collection-${_label.replaceAll(" ", "-")}`, purchase.prepareId);

    expect(collection.statusCode).toBeGreaterThanOrEqual(400);
    expect(await repositories.txIntentRepository.findByIdempotencyKey(
      ownerId,
      `nft-collection-${_label.replaceAll(" ", "-")}`
    )).toBeUndefined();
  });

  it("rejects provider-only ownership and consumes one confirmed SEED at most once", async () => {
    allowanceRaw = "200000000";
    const pendingPurchase = await prepare("nft-seed-provider-only");
    expect(pendingPurchase.statusCode, pendingPurchase.body).toBe(200);
    allowanceRaw = "1";

    const providerOnly = await prepareCollection("nft-collection-provider-only", pendingPurchase.json().prepareId);
    expect(providerOnly.statusCode).toBe(409);
    expect(seedReader.resolveConfirmedSeed).not.toHaveBeenCalled();

    await repositories.txIntentRepository.updateStatus(ownerId, pendingPurchase.json().prepareId, {
      status: "CONFIRMED",
      txId: "d".repeat(64),
      updatedAt: now
    });
    const first = await prepareCollection("nft-collection-consume-once", pendingPurchase.json().prepareId);
    expect(first.statusCode, first.body).toBe(200);

    const reused = await prepareCollection("nft-collection-reuse", pendingPurchase.json().prepareId);
    expect(reused.statusCode).toBe(409);
    expect(await repositories.txIntentRepository.findByIdempotencyKey(ownerId, "nft-collection-reuse"))
      .toBeUndefined();
  });

  it("requires a verified tDVV collection sync before mission item creation", async () => {
    collectionSyncOverrides = { owner: `ELF_${"Z".repeat(48)}_tDVV` };
    const raced = await prepareItem("nft-item-sync-race");
    expect(raced.statusCode).toBe(409);
    expect(await repositories.txIntentRepository.findByIdempotencyKey(ownerId, "nft-item-sync-race"))
      .toBeUndefined();

    collectionSyncOverrides = {};
    const synced = await prepareItem("nft-item-synced");
    expect(synced.statusCode, synced.body).toBe(200);
    expect(synced.json()).toMatchObject({
      operation: "NFT_ITEM_CREATE",
      preview: {
        summary: {
          parentSymbol: "NYXART-0",
          collectionSyncEvidence: {
            assetType: "NFT_COLLECTION",
            symbol: "NYXART-0",
            owner: `ELF_${baseAddress}_tDVV`,
            totalSupplyRaw: "1",
            decimals: 0,
            chainId: "tDVV"
          }
        }
      }
    });
  });

  it.each(["payload", "summary", "simulation"] as const)(
    "rejects collection confirmed SEED evidence drift in %s before dispatch",
    async (surface) => {
      const purchase = await prepareConfirmedPurchase(`nft-seed-send-drift-${surface}`);
      allowanceRaw = "1";
      const collection = await prepareCollection(`nft-collection-send-drift-${surface}`, purchase.prepareId);
      expect(collection.statusCode, collection.body).toBe(200);

      await rewriteIntentMetadata(collection.json().prepareId, ({ payload, summary, snapshot }) => {
        const drift = { purchaseEffectDigest: "f".repeat(64) };
        if (surface === "payload") {
          return { payload: replaceEvidence(payload, "confirmedSeedEvidence", drift) };
        }
        if (surface === "summary") {
          return { summary: replaceEvidence(summary, "confirmedSeedEvidence", drift) };
        }
        return {
          snapshot: replaceSimulationEvidence(snapshot, "confirmedSeedEvidence", drift)
        };
      });

      const response = await app.inject({
        method: "POST",
        url: "/nfts/collections/send",
        payload: { prepareId: collection.json().prepareId }
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { code: "NFT_CREATE_INPUT_MISMATCH" } });
      expect(dispatched).toEqual([]);
    }
  );

  it.each(["payload", "summary", "simulation"] as const)(
    "rejects item collection sync evidence drift in %s before dispatch",
    async (surface) => {
      const item = await prepareItem(`nft-item-send-drift-${surface}`);
      expect(item.statusCode, item.body).toBe(200);

      await rewriteIntentMetadata(item.json().prepareId, ({ payload, summary, snapshot }) => {
        const drift = { observedAt: "2029-12-31T23:59:59.000Z" };
        if (surface === "payload") {
          return { payload: replaceEvidence(payload, "collectionSyncEvidence", drift) };
        }
        if (surface === "summary") {
          return { summary: replaceEvidence(summary, "collectionSyncEvidence", drift) };
        }
        return {
          snapshot: replaceSimulationEvidence(snapshot, "collectionSyncEvidence", drift)
        };
      });

      const response = await app.inject({
        method: "POST",
        url: "/nfts/items/send",
        payload: { prepareId: item.json().prepareId }
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ error: { code: "NFT_CREATE_INPUT_MISMATCH" } });
      expect(dispatched).toEqual([]);
    }
  );

  it("rejects purchase prepareId and workflow drift before collection dispatch", async () => {
    const purchase = await prepareConfirmedPurchase("nft-seed-send-reference-drift");
    allowanceRaw = "1";
    const collection = await prepareCollection("nft-collection-send-reference-drift", purchase.prepareId);
    expect(collection.statusCode, collection.body).toBe(200);

    await rewriteIntentMetadata(collection.json().prepareId, ({ summary }) => ({
      summary: { ...summary, purchasePrepareId: "prep_other_purchase" }
    }));
    const wrongPurchase = await app.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: collection.json().prepareId }
    });
    expect(wrongPurchase.statusCode).toBe(409);
    expect(dispatched).toEqual([]);

    await database.run("UPDATE tx_intents SET workflow_id = ? WHERE id = ?", [
      "nwf_other_purchase",
      collection.json().prepareId
    ]);
    const wrongWorkflow = await app.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: collection.json().prepareId }
    });
    expect(wrongWorkflow.statusCode).toBe(500);
    expect(wrongWorkflow.json()).toMatchObject({ error: { code: "NFT_INTENT_INVALID" } });
    expect(dispatched).toEqual([]);
  });

  async function prepare(
    idempotencyKey: string,
    prerequisitePrepareId?: string,
    issuedQuote: EforestNftCollectionSeedQuote = quote
  ) {
    return await app.inject({
      method: "POST",
      url: "/nfts/collections/seeds/purchase/prepare",
      payload: {
        walletId,
        chainId: "AELF",
        symbol: "NYXART-0",
        assetType: "NFT_COLLECTION",
        issueTo: owner,
        maxPrice: "2",
        quoteDigest: issuedQuote.quoteDigest,
        issuedQuote,
        idempotencyKey,
        ...(prerequisitePrepareId === undefined ? {} : { prerequisitePrepareId })
      }
    });
  }

  async function prepareConfirmedPurchase(idempotencyKey: string) {
    allowanceRaw = "200000000";
    const response = await prepare(idempotencyKey);
    expect(response.statusCode, response.body).toBe(200);
    const purchase = response.json();
    await repositories.txIntentRepository.updateStatus(ownerId, purchase.prepareId, {
      status: "CONFIRMED",
      txId: "d".repeat(64),
      updatedAt: now
    });
    return purchase;
  }

  async function prepareCollection(idempotencyKey: string, purchasePrepareId?: string) {
    return await app.inject({
      method: "POST",
      url: "/nfts/collections/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        issueChainId: "tDVV",
        symbol: "NYXART-0",
        seedSymbol: "SEED-321",
        name: "Nyx Art Test Collection",
        totalSupply: "1",
        burnable: true,
        metadata: { image: "https://example.invalid/nft.png" },
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey,
        ...(purchasePrepareId === undefined ? {} : { purchasePrepareId })
      }
    });
  }

  async function prepareItem(idempotencyKey: string) {
    return await app.inject({
      method: "POST",
      url: "/nfts/items/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        parentSymbol: "NYXART-0",
        symbol: "NYXART-1",
        name: "Nyx Art Test Item",
        totalSupply: "10000",
        burnable: true,
        metadata: { image: "https://example.invalid/item.png" },
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey
      }
    });
  }

  async function rewriteIntentMetadata(
    prepareId: string,
    mutate: (input: {
      payload: PublicJsonObject;
      summary: PublicJsonObject;
      snapshot: ProviderSnapshot;
    }) => Partial<{ payload: PublicJsonObject; summary: PublicJsonObject; snapshot: ProviderSnapshot }>
  ): Promise<void> {
    const intent = await repositories.txIntentRepository.getByOwner(ownerId, prepareId);
    if (
      intent?.domainKind === undefined ||
      intent.domainKind === null ||
      intent.workflowStage === undefined ||
      intent.workflowStage === null ||
      intent.domainPayloadJson === undefined ||
      intent.domainPayloadJson === null ||
      intent.summaryJson === undefined ||
      intent.summaryJson === null ||
      intent.providerSnapshotJson === undefined ||
      intent.providerSnapshotJson === null
    ) {
      throw new Error("Expected complete NFT SEED intent metadata");
    }
    const current = {
      payload: JSON.parse(intent.domainPayloadJson) as PublicJsonObject,
      summary: JSON.parse(intent.summaryJson) as PublicJsonObject,
      snapshot: JSON.parse(intent.providerSnapshotJson) as ProviderSnapshot
    };
    const changed = mutate(current);
    const metadata = buildDomainIntentMetadata({
      kind: intent.domainKind,
      chainId: intent.chainId,
      ...(intent.workflowId === null || intent.workflowId === undefined ? {} : { workflowId: intent.workflowId }),
      workflowStage: intent.workflowStage,
      payload: changed.payload ?? current.payload,
      summary: changed.summary ?? current.summary,
      providerSnapshot: changed.snapshot ?? current.snapshot
    });
    await database.run(
      "UPDATE tx_intents SET domain_payload_json = ?, provider_snapshot_json = ?, summary_json = ?, payload_hash = ? WHERE id = ?",
      [metadata.domainPayloadJson, metadata.providerSnapshotJson, metadata.summaryJson, metadata.payloadHash, prepareId]
    );
  }
});

function replaceEvidence(
  surface: PublicJsonObject,
  field: "confirmedSeedEvidence" | "collectionSyncEvidence",
  drift: PublicJsonObject
): PublicJsonObject {
  const evidence = surface[field];
  if (typeof evidence !== "object" || evidence === null || Array.isArray(evidence)) {
    throw new Error(`${field} fixture is missing`);
  }
  return { ...surface, [field]: { ...evidence, ...drift } };
}

function replaceSimulationEvidence(
  snapshot: ProviderSnapshot,
  field: "confirmedSeedEvidence" | "collectionSyncEvidence",
  drift: PublicJsonObject
): ProviderSnapshot {
  const simulation = snapshot.simulation;
  if (simulation === undefined) {
    throw new Error("NFT SEED simulation fixture is missing");
  }
  const { digest: _digest, ...snapshotInput } = snapshot;
  return createProviderSnapshot({
    ...snapshotInput,
    simulation: replaceEvidence(simulation, field, drift)
  });
}

function availableQuote(): EforestNftCollectionSeedQuote {
  return Object.freeze({
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    symbol: "NYXART-0",
    available: true,
    priceSymbol: "ELF",
    price: "2",
    priceRaw: "200000000",
    quotedAt: now.toISOString(),
    expiresAt: "2030-01-01T00:00:30.000Z",
    contractSetHash,
    quoteDigest
  });
}

function fixtureConfig(): FixtureOperationFoundationConfig {
  return {
    daoCreateWriteEnabled: false,
    nftSeedQuoteEnabled: true,
    nftSeedWriteEnabled: true,
    allowanceMode: "exact",
    capRawByChain: { AELF: "475000000", tDVV: "0" }
  };
}

function eforestConfig(): EforestProviderConfig {
  return {
    enabled: true,
    apiBaseUrl: "https://eforest.test/",
    cmsBaseUrl: "https://cms.eforest.test/",
    quoteTtlMs: 60_000,
    timeoutMs: 15_000,
    circuitFailureThreshold: 3,
    circuitOpenMs: 30_000,
    maxMetadataBytes: 1_024,
    maxRoyaltyBps: 1_000,
    maxSupply: "10000",
    maxPaymentBySymbol: { ELF: "4.75" },
    allowedSymbolPrefixes: ["NYXART"],
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: true, contracts: { collection: `ELF_${"C".repeat(48)}_tDVV`, multiToken: `ELF_${"D".repeat(48)}_tDVV`, market: `ELF_${"E".repeat(48)}_tDVV` } }
    },
    token: {
      quoteEnabled: true,
      tokenType: "FT",
      paymentSymbol: "ELF",
      quoteTtlMs: 60_000,
      providerPackageVersion: "0.4.3",
      chains: {
        AELF: { writeEnabled: true, contracts: { multiToken, symbolRegister, tokenAdapter, proxy: `ELF_${"P".repeat(48)}_AELF` } },
        tDVV: { writeEnabled: false, contracts: { multiToken: `ELF_${"D".repeat(48)}_tDVV`, proxy: `ELF_${"P".repeat(48)}_tDVV` } }
      }
    }
  };
}

function emptyNftReader(): NftWriteReader {
  return {
    getItem: vi.fn(async () => { throw new Error("unused"); }),
    getMarketDetail: vi.fn(async () => { throw new Error("unused"); }),
    getPriceQuote: vi.fn(async () => { throw new Error("unused"); }),
    getActiveListingAllowance: vi.fn(async () => { throw new Error("unused"); }),
    getTotalOfferAmount: vi.fn(async () => { throw new Error("unused"); })
  };
}
