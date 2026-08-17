import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EforestItem
} from "../../src/adapters/eforest-adapter.js";
import type { EforestProviderConfig } from "../../src/config/domain-providers.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import {
  closeDatabaseClient,
  createDatabaseClient,
  createSqliteRepositoryBundle,
  type RepositoryBundle,
  type SqliteDatabase
} from "../../src/db/client.js";
import { bootstrapDatabase, migrateDatabase } from "../../src/db/migrate.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerNftWriteRoutes } from "../../src/routes/nft-write.js";
import {
  buildDomainIntentMetadata,
  createProviderSnapshot,
  type ProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import {
  NftWriteService,
  type NftDomainSender,
  type NftMarketExecutionDetail,
  type NftPaymentAllowanceReader,
  type NftPriceExecutionQuote,
  type NftWriteReader
} from "../../src/services/nft-write-service.js";

const ownerId = "nyx-nft-owner";
const otherOwnerId = "nyx-nft-other";
const walletId = "wlt-nft-eoa";
const alternateWalletId = "wlt-nft-eoa-alternate";
const walletBase = "A".repeat(48);
const ownerAddress = `ELF_${walletBase}_tDVV`;
const ownerAelfAddress = `ELF_${walletBase}_AELF`;
const collectionContract = `ELF_${"C".repeat(48)}_tDVV`;
const multiTokenContract = `ELF_${"T".repeat(48)}_tDVV`;
const marketContract = `ELF_${"M".repeat(48)}_tDVV`;
const tokenAdapterContract = `ELF_${"C".repeat(48)}_AELF`;
const mainMultiTokenContract = `ELF_${"T".repeat(48)}_AELF`;
const mainMarketContract = `ELF_${"M".repeat(48)}_AELF`;
const recipient = `ELF_${"R".repeat(48)}_tDVV`;
const now = new Date("2030-01-01T00:00:00.000Z");

describe("NFT prepare/send HTTP boundary", () => {
  let app: FastifyInstance;
  let database: SqliteDatabase;
  let repositories: RepositoryBundle;
  let requestOwnerId: string;
  let allowanceAmount: string;
  let nftAllowanceAmount: string;
  let activeListingTotalAmount: string;
  let totalOfferAmount: string;
  let seedAllowanceAmount: string;
  let seedBalanceAmount: string;
  let seedBalanceOwnerOverride: string | undefined;
  let seedAllowanceTokenContractOverride: string | undefined;
  let allowanceCalls: number;
  let balanceCalls: number;
  let quoteCalls: number;
  let itemCalls: number;
  let marketCalls: number;
  let dispatched: Array<{ ownerNyxUserId: string; prepareId: string; operation: string }>;
  let service: NftWriteService;
  let reader: NftWriteReader;
  let allowanceReader: NftPaymentAllowanceReader;
  let sender: NftDomainSender;
  let approvalProvider: ApprovalProvider;

  beforeEach(async () => {
    database = await bootstrapDatabase({ filename: ":memory:" });
    repositories = createSqliteRepositoryBundle(database);
    await repositories.walletRepository.create({
      id: walletId,
      ownerNyxUserId: ownerId,
      walletType: "EOA",
      baseAddress: walletBase,
      aelfAddress: `ELF_${walletBase}_AELF`,
      tdvvAddress: ownerAddress,
      storageRef: "portkey-eoa://wallets/nft-eoa",
      active: true,
      createdAt: now
    });
    await repositories.walletRepository.create({
      id: alternateWalletId,
      ownerNyxUserId: otherOwnerId,
      walletType: "EOA",
      baseAddress: "B".repeat(48),
      aelfAddress: `ELF_${"B".repeat(48)}_AELF`,
      tdvvAddress: `ELF_${"B".repeat(48)}_tDVV`,
      storageRef: "portkey-eoa://wallets/nft-eoa-alternate",
      active: true,
      createdAt: now
    });

    requestOwnerId = ownerId;
    allowanceAmount = "0";
    nftAllowanceAmount = "2";
    activeListingTotalAmount = "0";
    totalOfferAmount = "100000000";
    seedAllowanceAmount = "1";
    seedBalanceAmount = "1";
    seedBalanceOwnerOverride = undefined;
    seedAllowanceTokenContractOverride = undefined;
    allowanceCalls = 0;
    balanceCalls = 0;
    quoteCalls = 0;
    itemCalls = 0;
    marketCalls = 0;
    dispatched = [];
    approvalProvider = testApprovalProvider("LOCAL");
    reader = {
      getItem: vi.fn(async (input) => {
        itemCalls += 1;
        return item(input.symbol);
      }),
      getMarketDetail: vi.fn(async (input) => {
        marketCalls += 1;
        return market(input.symbol);
      }),
      getPriceQuote: vi.fn(async (input) => {
        quoteCalls += 1;
        return quote(input.symbol, input.quantity, input.paymentSymbol);
      }),
      getActiveListingAllowance: vi.fn(async (input) => ({
        ...input,
        allowance: nftAllowanceAmount,
        totalAmount: activeListingTotalAmount
      })),
      getTotalOfferAmount: vi.fn(async (input) => ({
        ...input,
        allowance: allowanceAmount,
        totalAmount: totalOfferAmount
      }))
    };
    allowanceReader = {
      getAllowance: vi.fn(async (input) => {
        allowanceCalls += 1;
        return {
          ...input,
          ...(input.paymentSymbol.startsWith("SEED-") && seedAllowanceTokenContractOverride !== undefined
            ? { tokenContract: seedAllowanceTokenContractOverride }
            : {}),
          amount: input.paymentSymbol.startsWith("SEED-")
            ? seedAllowanceAmount
            : input.paymentSymbol === "ART-1" ? nftAllowanceAmount : allowanceAmount
        };
      }),
      getBalance: vi.fn(async (input) => {
        balanceCalls += 1;
        const isSeed = input.symbol.startsWith("SEED-");
        return {
          ...input,
          ...(!isSeed || seedBalanceOwnerOverride === undefined ? {} : { owner: seedBalanceOwnerOverride }),
          amount: isSeed ? seedBalanceAmount : "10"
        };
      }),
      getTokenInfo: vi.fn(async (input) => ({ ...input, decimals: input.symbol === "ART-1" ? 0 : 8 }))
    };
    sender = {
      dispatch: vi.fn(async (senderOwner, prepareId, operation) => {
        dispatched.push({ ownerNyxUserId: senderOwner, prepareId, operation });
        return {
          prepareId,
          txId: "a".repeat(64),
          status: "SENT" as const,
          chainId: operation.startsWith("NFT_COLLECTION_CREATE") ? "AELF" as const : "tDVV" as const
        };
      })
    };

    service = new NftWriteService({
      config: eforestConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork, {
        now: () => now,
        selectApprovalProvider: () => approvalProvider
      }),
      reader,
      allowanceReader,
      sender
    }, {
      now: () => now,
      approvalBaseUrl: "http://gateway.test",
      workflowIdFactory: () => "nwf_purchase_1"
    });

    app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      request.identity = {
        userId: requestOwnerId,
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

  afterEach(async () => {
    await app.close();
    await closeDatabaseClient(database);
  });

  it("binds Nyx approval delivery to the exact NFT collection prepare", async () => {
    approvalProvider = testApprovalProvider("NYXID");
    const response = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Nyx Collection",
      totalSupply: "100",
      burnable: true,
      feeSymbol: "ELF",
      maxFee: "0.1",
      metadata: { artist: "Nyx" },
      idempotencyKey: "nft-collection-nyx-binding"
    });

    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    await expect(repositories.approvalEventRepository.getById(body.approvalId)).resolves.toMatchObject({
      provider: "NYXID",
      channel: "NYXID",
      txIntentId: body.prepareId
    });
    const delivery = await repositories.externalApprovalDeliveryRepository.getByApproval(ownerId, body.approvalId);
    expect(delivery).toMatchObject({
      operation: "NFT_COLLECTION_CREATE",
      subjectId: body.prepareId,
      toolCallId: body.prepareId,
      payloadHash: body.preview.payloadHash,
      status: "QUEUED"
    });
    if (delivery === undefined) throw new Error("NFT Nyx delivery was not persisted");
    const deliveryClaim = await repositories.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: ownerId,
      deliveryId: delivery.id,
      leaseOwner: "nft-delivery-worker",
      leaseExpiresAt: "2030-01-01T00:00:30.000Z",
      now: now.toISOString()
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("NFT Nyx delivery claim did not win");
    await repositories.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: ownerId,
      deliveryId: delivery.id,
      leaseOwner: "nft-delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-nft-send",
      externalExpiresAt: body.expiresAt,
      checkedAt: now.toISOString()
    });
    const events: string[] = [];
    const session = {
      getApprovalStatus: vi.fn(async () => {
        events.push("refresh");
        return {
          status: "approved" as const,
          expiresAt: body.expiresAt,
          decidedAt: new Date(Date.parse(body.expiresAt) - 1_000).toISOString(),
          decisionChannel: "web" as const
        };
      })
    } as unknown as NyxApprovalSession;
    const decisionRefresher = new ApprovalDeliveryService({
      repository: repositories.externalApprovalDeliveryRepository,
      unitOfWork: repositories.unitOfWork,
      session,
      leaseOwner: "nft-send-refresh",
      now: () => now.getTime(),
      jitter: () => 0,
      config: { baseRetryDelayMs: 1_000, maxRetryDelayMs: 8_000, recoveryPages: 2, recoveryPageSize: 10 }
    });
    const worker = createNyxDispatchWorker("e".repeat(64));
    const dispatcher = new DispatchService({
      unitOfWork: repositories.unitOfWork,
      txIntentRepository: repositories.txIntentRepository,
      approvalEventRepository: repositories.approvalEventRepository,
      externalApprovalDeliveryRepository: repositories.externalApprovalDeliveryRepository,
      approvalDecisionRefresher: decisionRefresher,
      walletRepository: repositories.walletRepository,
      txDispatchRepository: repositories.txDispatchRepository,
      worker: worker.rpc
    }, {
      now: () => now,
      onFailpoint: (point) => { if (point === "after-claim") events.push("claim"); }
    });
    sender.dispatch = dispatcher.dispatch.bind(dispatcher);

    const concurrent = await Promise.all([
      app.inject({ method: "POST", url: "/nfts/collections/send", payload: { prepareId: body.prepareId } }),
      app.inject({ method: "POST", url: "/nfts/collections/send", payload: { prepareId: body.prepareId } })
    ]);
    const replay = await app.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: body.prepareId }
    });

    expect(concurrent.some((result) => result.json().status === "SENT")).toBe(true);
    expect(concurrent.every((result) => ["SENT", "SEND_IN_PROGRESS"].includes(result.json().status))).toBe(true);
    expect(replay.json()).toMatchObject({ status: "SENT", txId: "e".repeat(64) });
    expect(events).toEqual(["refresh", "claim"]);
    expect(session.getApprovalStatus).toHaveBeenCalledTimes(1);
    expect(worker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(worker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    decisionRefresher.dispose();
  });

  it("prepares immutable collection, item, listing and transfer intents with typed policy fields", async () => {
    const collection = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Agent Art",
      totalSupply: "9007199254740993",
      burnable: true,
      feeSymbol: "ELF",
      maxFee: "0.1",
      metadata: { artist: "Nyx", rarity: "genesis" },
      royaltyBps: 500,
      idempotencyKey: "nft-collection-create-1"
    });
    expect(collection.statusCode).toBe(200);
    expect(collection.json()).toMatchObject({
      operation: "NFT_COLLECTION_CREATE",
      stage: "TARGET",
      walletId,
      preview: {
        summary: {
          symbol: "ART-0",
          seedSymbol: "SEED-321",
          owner: ownerAelfAddress,
          issuer: ownerAelfAddress,
          issueChainId: "tDVV",
          totalSupply: "9007199254740993",
          royaltyBps: 500,
          metadataDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
          tokenAdapterContract,
          multiTokenContract: mainMultiTokenContract,
          feeSymbol: "ELF",
          maxFee: "0.1",
          createInput: {
            symbol: "ART-0",
            tokenName: "Agent Art",
            seedSymbol: "SEED-321",
            totalSupply: "9007199254740993",
            decimals: 0,
            owner: ownerAelfAddress,
            issuer: ownerAelfAddress,
            isBurnable: true,
            issueChainId: 1_866_392,
            externalInfo: { value: { __ft_image_uri: "" } }
          }
        }
      }
    });
    const collectionIntent = await repositories.txIntentRepository.getByOwner(ownerId, collection.json().prepareId);
    const collectionPayload = JSON.parse(collectionIntent?.domainPayloadJson ?? "null") as PublicJsonObject;
    expect(collectionPayload.metadata).toMatchObject({
      metadataDigest: collection.json().preview.summary.metadataDigest,
      workflowPayload: {
        symbol: "ART-0",
        name: "Agent Art",
        seedSymbol: "SEED-321",
        issueChainId: "tDVV",
        owner: ownerAelfAddress,
        issuer: ownerAelfAddress,
        totalSupply: "9007199254740993",
        burnable: true,
        metadata: { artist: "Nyx", rarity: "genesis" }
      },
      createInput: {
        symbol: "ART-0",
        tokenName: "Agent Art",
        seedSymbol: "SEED-321",
        totalSupply: "9007199254740993",
        decimals: 0,
        owner: ownerAelfAddress,
        issuer: ownerAelfAddress,
        isBurnable: true,
        issueChainId: 1_866_392,
        externalInfo: { value: { __ft_image_uri: "" } }
      },
      executionPolicy: {
        fee: { symbol: "ELF", maxAmount: "0.1" },
        deadline: collection.json().expiresAt
      }
    });

    const repeated = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Agent Art",
      totalSupply: "9007199254740993",
      burnable: true,
      feeSymbol: "ELF",
      maxFee: "0.1",
      metadata: { rarity: "genesis", artist: "Nyx" },
      royaltyBps: 500,
      idempotencyKey: "nft-collection-create-1"
    });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().prepareId).toBe(collection.json().prepareId);

    const createdItem = await injectPrepare("/nfts/items/prepare", {
      walletId,
      chainId: "tDVV",
      parentSymbol: "ART-0",
      symbol: "ART-1",
      name: "Genesis Item",
      totalSupply: "10",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      metadata: { edition: "first" },
      idempotencyKey: "nft-item-create-0001"
    });
    expect(createdItem.statusCode).toBe(200);
    expect(createdItem.json()).toMatchObject({
      operation: "NFT_ITEM_CREATE",
      preview: {
        summary: {
          parentSymbol: "ART-0",
          symbol: "ART-1",
          totalSupply: "10",
          nftContract: multiTokenContract,
          feeSymbol: "ELF",
          maxFee: "0.1",
          createInput: {
            symbol: "ART-1",
            tokenName: "Genesis Item",
            totalSupply: "10",
            decimals: 0,
            owner: ownerAddress,
            issuer: ownerAddress,
            isBurnable: false,
            issueChainId: 1_866_392,
            externalInfo: { value: { edition: "first" } }
          }
        }
      }
    });
    const itemIntent = await repositories.txIntentRepository.getByOwner(ownerId, createdItem.json().prepareId);
    const itemPayload = JSON.parse(itemIntent?.domainPayloadJson ?? "null") as PublicJsonObject;
    expect(itemPayload.metadata).toMatchObject({
      workflowPayload: { parentSymbol: "ART-0", symbol: "ART-1" },
      createInput: {
        symbol: "ART-1",
        tokenName: "Genesis Item",
        totalSupply: "10",
        decimals: 0,
        issueChainId: 1_866_392,
        externalInfo: { value: { edition: "first" } }
      }
    });
    expect((itemPayload.metadata as PublicJsonObject).createInput).not.toHaveProperty("parentSymbol");
    expect((itemPayload.metadata as PublicJsonObject).createInput).not.toHaveProperty("seedSymbol");

    const listing = await injectPrepare("/nfts/listings/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "2",
      paymentSymbol: "ELF",
      paymentAmount: "5.00000001",
      listingDurationSeconds: 3_600,
      idempotencyKey: "nft-listing-create-1"
    });
    expect(listing.statusCode).toBe(200);
    expect(listing.json()).toMatchObject({
      operation: "NFT_LIST",
      preview: {
        summary: {
          seller: ownerAddress,
          symbol: "ART-1",
          quantity: "2",
          nftDecimals: 0,
          quantityAtomic: "2",
          paymentAmount: "5.00000001",
          paymentDecimals: 8,
          paymentRawAmount: "500000001",
          allowanceBeforeRaw: "2",
          activeListingTotalRaw: "0",
          targetAllowanceRaw: "2",
          listingExpiresAt: "2030-01-01T01:00:00.000Z",
          marketplaceContract: marketContract
        }
      }
    });
    const listingIntent = await repositories.txIntentRepository.getByOwner(ownerId, listing.json().prepareId);
    expect(JSON.parse(listingIntent?.domainPayloadJson ?? "null")).toEqual({
      contract: marketContract,
      method: "ListWithFixedPrice",
      contractInput: {
        symbol: "ART-1",
        price: { symbol: "ELF", amount: "500000001" },
        quantity: "2",
        duration: {
          startTime: { seconds: "1893456000", nanos: 0 },
          publicTime: { seconds: "1893456000", nanos: 0 },
          durationMinutes: 60
        },
        whitelists: { whitelists: [] },
        isWhitelistAvailable: false
      }
    });

    const transfer = await injectPrepare("/nfts/transfers/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      recipient,
      idempotencyKey: "nft-transfer-create-1"
    });
    expect(transfer.statusCode).toBe(200);
    expect(transfer.json()).toMatchObject({
      operation: "NFT_TRANSFER",
      preview: {
        summary: {
          owner: ownerAddress,
          recipient,
          symbol: "ART-1",
          quantity: "1",
          nftContract: multiTokenContract
        }
      }
    });
    const transferIntent = await repositories.txIntentRepository.getByOwner(ownerId, transfer.json().prepareId);
    expect(JSON.parse(transferIntent?.domainPayloadJson ?? "null")).toEqual({
      contract: multiTokenContract,
      method: "Transfer",
      contractInput: { to: recipient, symbol: "ART-1", amount: "1", memo: "" }
    });
    const preparedBySendPath = [
      [collection, "/nfts/collections/send", "NFT_COLLECTION_CREATE"],
      [createdItem, "/nfts/items/send", "NFT_ITEM_CREATE"],
      [listing, "/nfts/listings/send", "NFT_LIST"],
      [transfer, "/nfts/transfers/send", "NFT_TRANSFER"]
    ] as const;
    for (const [prepared, sendPath] of preparedBySendPath) {
      await repositories.unitOfWork.decideApprovalAndIntent({
        ownerNyxUserId: ownerId,
        approvalId: prepared.json().approvalId,
        decision: "APPROVE",
        decidedAt: now
      });
      const sent = await app.inject({
        method: "POST",
        url: sendPath,
        payload: { prepareId: prepared.json().prepareId }
      });
      expect(sent.statusCode).toBe(200);
    }
    expect(dispatched.map(({ operation }) => operation)).toEqual(
      preparedBySendPath.map(([, , operation]) => operation)
    );
    expect(itemCalls).toBe(2);
    expect(JSON.stringify([collection.json(), createdItem.json(), listing.json(), transfer.json()])).not.toMatch(
      /privateKey|mnemonic|rawSigned|providerPayload/iu
    );
  });

  it("executes collection creation on AELF while binding both numeric issue-chain ids", async () => {
    const mainIssue = await collection("nft-main-issue-chain", undefined, "AELF");
    const sideIssue = await collection("nft-side-issue-chain", undefined, "tDVV");

    expect(mainIssue.statusCode).toBe(200);
    expect(mainIssue.json()).toMatchObject({
      chainId: "AELF",
      preview: { summary: { issueChainId: "AELF", createInput: { issueChainId: 9_992_731, decimals: 0 } } }
    });
    expect(sideIssue.statusCode).toBe(200);
    expect(sideIssue.json()).toMatchObject({
      chainId: "AELF",
      preview: { summary: { issueChainId: "tDVV", createInput: { issueChainId: 1_866_392, decimals: 0 } } }
    });
  });

  it("creates and sends an exact SEED approval before the TokenAdapter target", async () => {
    seedAllowanceAmount = "0";
    const prerequisite = await collection("nft-collection-seed-approve");
    expect(prerequisite.statusCode).toBe(200);
    expect(prerequisite.json()).toMatchObject({
      operation: "NFT_COLLECTION_CREATE_APPROVE",
      stage: "PREREQUISITE",
      chainId: "AELF",
      workflowId: "nwf_purchase_1",
      preview: {
        summary: {
          action: "APPROVE_NFT_COLLECTION_SEED",
          walletId,
          owner: ownerAelfAddress,
          collectionSymbol: "ART-0",
          seedSymbol: "SEED-321",
          seedBalance: "1",
          allowanceBefore: "0",
          requiredAllowance: "1",
          tokenContract: mainMultiTokenContract,
          spender: tokenAdapterContract,
          tokenAdapterContract,
          executionChainId: "AELF",
          issueChainId: "tDVV"
        }
      }
    });
    const prerequisiteIntent = await repositories.txIntentRepository.getByOwner(
      ownerId,
      prerequisite.json().prepareId
    );
    expect(prerequisiteIntent).toMatchObject({
      operation: "NFT_COLLECTION_CREATE_APPROVE",
      chainId: "AELF",
      fromAddress: ownerAelfAddress,
      toAddress: mainMultiTokenContract,
      workflowStage: "PREREQUISITE"
    });
    expect(JSON.parse(prerequisiteIntent?.domainPayloadJson ?? "null")).toEqual({
      amount: "1",
      issueChainId: "tDVV",
      spender: tokenAdapterContract,
      symbol: "SEED-321",
      tokenContract: mainMultiTokenContract
    });

    const repeated = await collection("nft-collection-seed-approve");
    expect(repeated.json().prepareId).toBe(prerequisite.json().prepareId);
    expect(allowanceCalls).toBe(1);
    expect(balanceCalls).toBe(1);

    seedAllowanceAmount = "1";
    const premature = await collection("nft-collection-target-premature", prerequisite.json().prepareId);
    expect(premature.statusCode).toBe(409);
    expect(premature.json()).toMatchObject({ error: { code: "NFT_PREREQUISITE_NOT_CONFIRMED" } });

    await approve(prerequisite.json());
    const prerequisiteSent = await app.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: prerequisite.json().prepareId }
    });
    expect(prerequisiteSent.statusCode).toBe(200);
    expect(dispatched.at(-1)).toEqual({
      ownerNyxUserId: ownerId,
      prepareId: prerequisite.json().prepareId,
      operation: "NFT_COLLECTION_CREATE_APPROVE"
    });
    await repositories.txIntentRepository.updateStatus(ownerId, prerequisite.json().prepareId, {
      status: "CONFIRMED",
      txId: "d".repeat(64),
      updatedAt: now
    });

    const target = await collection("nft-collection-token-adapter-target", prerequisite.json().prepareId);
    expect(target.statusCode).toBe(200);
    expect(target.json()).toMatchObject({
      operation: "NFT_COLLECTION_CREATE",
      stage: "TARGET",
      chainId: "AELF",
      workflowId: "nwf_purchase_1",
      preview: {
        summary: {
          symbol: "ART-0",
          seedSymbol: "SEED-321",
          issueChainId: "tDVV",
          tokenAdapterContract,
          multiTokenContract: mainMultiTokenContract,
          tokenContract: mainMultiTokenContract,
          spender: tokenAdapterContract,
          prerequisitePrepareId: prerequisite.json().prepareId,
          createInput: {
            symbol: "ART-0",
            tokenName: "Agent Art",
            seedSymbol: "SEED-321",
            totalSupply: "1",
            decimals: 0,
            issuer: ownerAelfAddress,
            isBurnable: true,
            issueChainId: 1_866_392,
            owner: ownerAelfAddress,
            externalInfo: { value: { __ft_image_uri: "" } }
          }
        }
      }
    });
    const targetIntent = await repositories.txIntentRepository.getByOwner(ownerId, target.json().prepareId);
    expect(targetIntent).toMatchObject({
      operation: "NFT_COLLECTION_CREATE",
      chainId: "AELF",
      fromAddress: ownerAelfAddress,
      toAddress: tokenAdapterContract,
      workflowStage: "TARGET",
      workflowId: "nwf_purchase_1"
    });

    await approve(target.json());
    const callsBeforeTargetSend = allowanceCalls + balanceCalls;
    const targetSent = await app.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: target.json().prepareId }
    });
    expect(targetSent.statusCode).toBe(200);
    expect(allowanceCalls + balanceCalls).toBe(callsBeforeTargetSend);
    expect(dispatched.at(-1)?.operation).toBe("NFT_COLLECTION_CREATE");
  });

  it("fails collection creation closed when the owner has no SEED balance", async () => {
    seedBalanceAmount = "0";
    seedAllowanceAmount = "0";
    const denied = await collection("nft-collection-seed-balance-denied");
    expect(denied.statusCode).toBe(409);
    expect(denied.json()).toMatchObject({ error: { code: "NFT_SEED_BALANCE_INSUFFICIENT" } });
    expect(await database.get<{ count: number }>("SELECT COUNT(*) AS count FROM tx_intents")).toEqual({ count: 0 });
  });

  it("rejects SEED balance and allowance responses with mismatched exact bindings", async () => {
    seedBalanceOwnerOverride = `ELF_${"Z".repeat(48)}_AELF`;
    const wrongOwner = await collection("nft-seed-reader-owner-mismatch");
    expect(wrongOwner.statusCode).toBe(502);
    expect(wrongOwner.json()).toMatchObject({ error: { code: "NFT_SEED_BALANCE_INVALID" } });

    seedBalanceOwnerOverride = undefined;
    seedAllowanceTokenContractOverride = `ELF_${"Z".repeat(48)}_AELF`;
    const wrongContract = await collection("nft-seed-reader-contract-mismatch");
    expect(wrongContract.statusCode).toBe(502);
    expect(wrongContract.json()).toMatchObject({ error: { code: "NFT_ALLOWANCE_INVALID" } });
  });

  it("rejects a coordinated collection approval-summary mutation before dispatch", async () => {
    seedAllowanceAmount = "0";
    const prerequisite = await collection("nft-seed-summary-send-mismatch");
    await approve(prerequisite.json());
    await rewriteIntentMetadata(prerequisite.json().prepareId, ({ summary }) => ({
      summary: { ...summary, spender: `ELF_${"Z".repeat(48)}_AELF` }
    }));

    const denied = await app.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: prerequisite.json().prepareId }
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json()).toMatchObject({ error: { code: "NFT_CREATE_INPUT_MISMATCH" } });
    expect(dispatched).toHaveLength(0);
  });

  it("preserves active listings with an absolute NFT allowance prerequisite before exact listing", async () => {
    nftAllowanceAmount = "1";
    activeListingTotalAmount = "3";
    const prerequisite = await listing("nft-list-approve-prerequisite");
    expect(prerequisite.statusCode).toBe(200);
    expect(prerequisite.json()).toMatchObject({
      operation: "NFT_LIST_APPROVE",
      stage: "PREREQUISITE",
      workflowId: "nwf_purchase_1",
      preview: { summary: {
        symbol: "ART-1",
        quantity: "2",
        nftDecimals: 0,
        quantityAtomic: "2",
        allowanceBeforeRaw: "1",
        activeListingTotalRaw: "3",
        targetAllowanceRaw: "5",
        tokenContract: multiTokenContract,
        spender: marketContract
      } }
    });
    const prerequisiteIntent = await repositories.txIntentRepository.getByOwner(ownerId, prerequisite.json().prepareId);
    expect(JSON.parse(prerequisiteIntent?.domainPayloadJson ?? "null")).toEqual({
      contract: multiTokenContract,
      method: "Approve",
      contractInput: { spender: marketContract, symbol: "ART-1", amount: "5" }
    });

    await approve(prerequisite.json());
    await repositories.txIntentRepository.updateStatus(ownerId, prerequisite.json().prepareId, {
      status: "CONFIRMED",
      txId: "d".repeat(64),
      updatedAt: now
    });
    nftAllowanceAmount = "5";
    const target = await listing("nft-list-target", prerequisite.json().prepareId);
    expect(target.statusCode).toBe(200);
    expect(target.json()).toMatchObject({
      operation: "NFT_LIST",
      stage: "TARGET",
      workflowId: "nwf_purchase_1",
      preview: { summary: { prerequisitePrepareId: prerequisite.json().prepareId } }
    });
  });

  it("creates an exact purchase allowance prerequisite, then a new-key target and sends without re-reading", async () => {
    const prerequisite = await purchase("nft-purchase-prerequisite-1");
    expect(prerequisite.statusCode).toBe(200);
    expect(prerequisite.json()).toMatchObject({
      operation: "NFT_BUY_APPROVE",
      stage: "PREREQUISITE",
      workflowId: "nwf_purchase_1",
      preview: {
        summary: {
          symbol: "ART-1",
          listingId: "listing-1",
          quantity: "1",
          paymentSymbol: "ELF",
          paymentAmount: "5.00000001",
          paymentDecimals: 8,
          paymentRawAmount: "500000001",
          maxPayment: "12",
          allowanceBeforeRaw: "0",
          totalOfferAmountRaw: "100000000",
          targetAllowanceRaw: "600000001",
          allowanceMode: "exact",
          marketplaceContract: marketContract,
          tokenContract: multiTokenContract,
          spender: marketContract
        }
      }
    });
    const prerequisiteIntent = await repositories.txIntentRepository.getByOwner(ownerId, prerequisite.json().prepareId);
    expect(JSON.parse(prerequisiteIntent?.domainPayloadJson ?? "null")).toEqual({
      contract: multiTokenContract,
      method: "Approve",
      contractInput: { symbol: "ELF", spender: marketContract, amount: "600000001" }
    });

    const repeated = await purchase("nft-purchase-prerequisite-1");
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json().prepareId).toBe(prerequisite.json().prepareId);
    expect(quoteCalls).toBe(1);
    expect(marketCalls).toBe(1);
    const prerequisiteRows = await database.all<Array<{ operation: string }>>(
      "SELECT operation FROM tx_intents WHERE owner_nyx_user_id = ?",
      [ownerId]
    );
    expect(prerequisiteRows).toEqual([{ operation: "NFT_BUY_APPROVE" }]);

    allowanceAmount = "600000001";
    const premature = await purchase("nft-purchase-target-early", prerequisite.json().prepareId);
    expect(premature.statusCode).toBe(409);
    expect(premature.json()).toMatchObject({ error: { code: "NFT_PREREQUISITE_NOT_CONFIRMED" } });

    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: prerequisite.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    const callsBeforePrerequisiteSend = quoteCalls + marketCalls + itemCalls;
    const prerequisiteSent = await app.inject({
      method: "POST",
      url: "/nfts/purchases/send",
      payload: { prepareId: prerequisite.json().prepareId }
    });
    expect(prerequisiteSent.statusCode).toBe(200);
    expect(quoteCalls + marketCalls + itemCalls).toBe(callsBeforePrerequisiteSend);
    expect(dispatched).toEqual([{
      ownerNyxUserId: ownerId,
      prepareId: prerequisite.json().prepareId,
      operation: "NFT_BUY_APPROVE"
    }]);
    await repositories.txIntentRepository.updateStatus(ownerId, prerequisite.json().prepareId, {
      status: "CONFIRMED",
      txId: "b".repeat(64),
      updatedAt: now
    });

    const target = await purchase("nft-purchase-target-0001", prerequisite.json().prepareId);
    expect(target.statusCode).toBe(200);
    expect(target.json()).toMatchObject({
      operation: "NFT_BUY",
      stage: "TARGET",
      workflowId: "nwf_purchase_1",
      preview: {
        summary: {
          buyer: ownerAddress,
          seller: `ELF_${"S".repeat(48)}_tDVV`,
          paymentAmount: "5.00000001",
          paymentDecimals: 8,
          paymentRawAmount: "500000001",
          unitPriceRaw: "500000001",
          listingStartTime: "2030-01-01T00:00:00.123Z",
          listingExpiry: "2030-01-01T00:05:00.000Z",
          marketplaceContract: marketContract,
          tokenContract: multiTokenContract,
          spender: marketContract
        }
      }
    });
    const targetIntent = await repositories.txIntentRepository.getByOwner(ownerId, target.json().prepareId);
    expect(JSON.parse(targetIntent?.domainPayloadJson ?? "null")).toEqual({
      contract: marketContract,
      method: "BatchBuyNow",
      contractInput: {
        symbol: "ART-1",
        fixPriceList: [{
          offerTo: `ELF_${"S".repeat(48)}_tDVV`,
          quantity: "1",
          price: { symbol: "ELF", amount: "500000001" },
          startTime: { seconds: "1893456000", nanos: 123_000_000 }
        }]
      }
    });

    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: target.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    const providerCallsBeforeSend = quoteCalls + marketCalls + itemCalls;
    const sent = await app.inject({
      method: "POST",
      url: "/nfts/purchases/send",
      payload: { prepareId: target.json().prepareId }
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toEqual({
      prepareId: target.json().prepareId,
      txId: "a".repeat(64),
      status: "SENT",
      chainId: "tDVV"
    });
    expect(quoteCalls + marketCalls + itemCalls).toBe(providerCallsBeforeSend);
    expect(dispatched).toEqual([
      {
        ownerNyxUserId: ownerId,
        prepareId: prerequisite.json().prepareId,
        operation: "NFT_BUY_APPROVE"
      },
      {
        ownerNyxUserId: ownerId,
        prepareId: target.json().prepareId,
        operation: "NFT_BUY"
      }
    ]);

    const extra = await app.inject({
      method: "POST",
      url: "/nfts/purchases/send",
      payload: { prepareId: target.json().prepareId, maxPayment: "999" }
    });
    expect(extra.statusCode).toBe(400);
    expect(extra.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
  });

  it("rejects policy violations, owner mismatches, cross-family sends and expired intents before side effects", async () => {
    const wrongExecutionChain = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "tDVV",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Wrong execution chain",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-wrong-execution-chain"
    });
    expect(wrongExecutionChain.statusCode).toBe(400);

    const missingIssueChain = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Missing issue chain",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-missing-issue-chain"
    });
    expect(missingIssueChain.statusCode).toBe(400);

    const badPrefix = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "OTHER-0",
      seedSymbol: "SEED-321",
      name: "Denied",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-policy-prefix-01"
    });
    expect(badPrefix.statusCode).toBe(403);
    expect(badPrefix.json()).toMatchObject({ error: { code: "NFT_POLICY_DENIED" } });

    const badRoyalty = await injectPrepare("/nfts/items/prepare", {
      walletId,
      chainId: "tDVV",
      parentSymbol: "ART-0",
      symbol: "ART-1",
      name: "Denied",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      royaltyBps: 1_001,
      idempotencyKey: "nft-policy-royalty-1"
    });
    expect(badRoyalty.statusCode).toBe(403);
    expect(badRoyalty.json()).toMatchObject({ error: { code: "NFT_POLICY_DENIED" } });

    for (const [url, payload] of [
      ["/nfts/listings/prepare", {
        walletId,
        chainId: "tDVV",
        symbol: "ART-1",
        quantity: "1.5",
        paymentSymbol: "ELF",
        paymentAmount: "1e3",
        listingDurationSeconds: 30,
        idempotencyKey: "nft-invalid-listing-1"
      }],
      ["/nfts/transfers/prepare", {
        walletId,
        chainId: "tDVV",
        symbol: "ART-1",
        quantity: "1",
        recipient: "not-an-aelf-address",
        idempotencyKey: "nft-invalid-recipient"
      }]
    ] as const) {
      const invalid = await injectPrepare(url, payload);
      expect(invalid.statusCode).toBe(400);
    }

    requestOwnerId = otherOwnerId;
    const isolated = await injectPrepare("/nfts/transfers/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      recipient,
      idempotencyKey: "nft-owner-isolation-1"
    });
    expect(isolated.statusCode).toBe(404);
    expect(isolated.json()).toMatchObject({ error: { code: "WALLET_NOT_FOUND" } });
    requestOwnerId = ownerId;

    const collection = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Cross route",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-cross-route-0001"
    });
    const crossRoute = await app.inject({
      method: "POST",
      url: "/nfts/transfers/send",
      payload: { prepareId: collection.json().prepareId }
    });
    expect(crossRoute.statusCode).toBe(400);
    expect(crossRoute.json()).toMatchObject({ error: { code: "UNSUPPORTED_OPERATION" } });

    allowanceAmount = "600000001";
    const target = await purchase("nft-expired-target-01");
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: target.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
    const expiredDispatch = vi.fn();
    const expiredService = new NftWriteService({
      config: eforestConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork),
      reader: {
        getItem: vi.fn(), getMarketDetail: vi.fn(), getPriceQuote: vi.fn(),
        getActiveListingAllowance: vi.fn(), getTotalOfferAmount: vi.fn()
      },
      allowanceReader: { getAllowance: vi.fn(), getBalance: vi.fn(), getTokenInfo: vi.fn() },
      sender: { dispatch: expiredDispatch }
    }, { now: () => new Date("2030-01-01T00:02:00.000Z") });
    const expiredApp = await createRouteApp(expiredService, ownerId);
    const expired = await expiredApp.inject({
      method: "POST",
      url: "/nfts/purchases/send",
      payload: { prepareId: target.json().prepareId }
    });
    expect(expired.statusCode).toBe(410);
    expect(expired.json()).toMatchObject({ error: { code: "NFT_INTENT_EXPIRED" } });
    expect(expiredDispatch).not.toHaveBeenCalled();
    await expiredApp.close();
  });

  it("rejects secret-looking metadata before persistence", async () => {
    const metadataCases = [
      { note: `Bearer ${"a".repeat(24)}` },
      { digest: "a".repeat(64) },
      { privateKey: "not-persisted" }
    ];

    for (const [index, metadata] of metadataCases.entries()) {
      const response = await injectPrepare("/nfts/collections/prepare", {
        walletId,
        chainId: "AELF",
        issueChainId: "tDVV",
        symbol: "ART-0",
        seedSymbol: "SEED-321",
        name: "Secret rejection",
        totalSupply: "1",
        burnable: false,
        metadata,
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey: `nft-secret-metadata-${index}`
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "NFT_INVALID_METADATA" } });
    }

    const rows = await database.get<{ count: number }>("SELECT COUNT(*) AS count FROM tx_intents");
    expect(rows?.count).toBe(0);
  });

  it("isolates decimal syntax, length and configured payment-cap boundaries", async () => {
    const scientific = await injectPrepare("/nfts/listings/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      paymentSymbol: "ELF",
      paymentAmount: "1e3",
      listingDurationSeconds: 60,
      idempotencyKey: "nft-scientific-payment"
    });
    expect(scientific.statusCode).toBe(400);

    const quantityOverflow = await injectPrepare("/nfts/transfers/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "9".repeat(81),
      recipient,
      idempotencyKey: "nft-quantity-overflow"
    });
    expect(quantityOverflow.statusCode).toBe(400);

    const atCap = await injectPrepare("/nfts/listings/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      paymentSymbol: "ELF",
      paymentAmount: "25",
      listingDurationSeconds: 60,
      idempotencyKey: "nft-payment-cap-exact"
    });
    expect(atCap.statusCode).toBe(200);

    const aboveCap = await injectPrepare("/nfts/listings/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      paymentSymbol: "ELF",
      paymentAmount: "25.00000001",
      listingDurationSeconds: 60,
      idempotencyKey: "nft-payment-cap-over"
    });
    expect(aboveCap.statusCode).toBe(403);
    expect(aboveCap.json()).toMatchObject({ error: { code: "NFT_POLICY_DENIED" } });

    const excessiveCreationFee = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Fee denied",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "25.000000000000000001",
      idempotencyKey: "nft-creation-fee-over"
    });
    expect(excessiveCreationFee.statusCode).toBe(403);
    expect(excessiveCreationFee.json()).toMatchObject({ error: { code: "NFT_POLICY_DENIED" } });

    const missingSeed = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      name: "Seed required",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-collection-missing-seed"
    });
    expect(missingSeed.statusCode).toBe(400);
  });

  it("rejects signed int64 overflow independently for supply and every NFT quantity", async () => {
    const maximumSupply = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Int64 maximum",
      totalSupply: "9223372036854775807",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-int64-maximum"
    });
    expect(maximumSupply.statusCode).toBe(200);

    const overflow = "9223372036854775808";
    const cases = [
      ["/nfts/collections/prepare", {
        walletId,
        chainId: "AELF",
        issueChainId: "tDVV",
        symbol: "ART-0",
        seedSymbol: "SEED-321",
        name: "Collection overflow",
        totalSupply: overflow,
        burnable: false,
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey: "nft-collection-int64-overflow"
      }],
      ["/nfts/items/prepare", {
        walletId,
        chainId: "tDVV",
        parentSymbol: "ART-0",
        symbol: "ART-1",
        name: "Item overflow",
        totalSupply: overflow,
        burnable: false,
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey: "nft-item-int64-overflow"
      }],
      ["/nfts/listings/prepare", {
        walletId,
        chainId: "tDVV",
        symbol: "ART-1",
        quantity: overflow,
        paymentSymbol: "ELF",
        paymentAmount: "1",
        listingDurationSeconds: 60,
        idempotencyKey: "nft-list-int64-overflow"
      }],
      ["/nfts/purchases/prepare", {
        walletId,
        chainId: "tDVV",
        symbol: "ART-1",
        listingId: "listing-1",
        quantity: overflow,
        paymentSymbol: "ELF",
        maxPayment: "12",
        idempotencyKey: "nft-buy-int64-overflow"
      }],
      ["/nfts/transfers/prepare", {
        walletId,
        chainId: "tDVV",
        symbol: "ART-1",
        quantity: overflow,
        recipient,
        idempotencyKey: "nft-transfer-int64-overflow"
      }]
    ] as const;

    for (const [url, payload] of cases) {
      const denied = await injectPrepare(url, payload);
      expect(denied.statusCode).toBe(400);
      expect(denied.json()).toMatchObject({ error: { code: "NFT_INVALID_QUANTITY" } });
    }
  });

  it("atomically replays concurrent prepare and rejects payload mismatch for one key", async () => {
    const request = {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Concurrent collection",
      totalSupply: "10",
      burnable: true,
      metadata: { edition: "one" },
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-concurrent-collection"
    };
    const responses = await Promise.all(
      Array.from({ length: 8 }, async () => await injectPrepare("/nfts/collections/prepare", request))
    );
    expect(responses.every(({ statusCode }) => statusCode === 200)).toBe(true);
    expect(new Set(responses.map((response) => response.json().prepareId))).toHaveProperty("size", 1);

    const mismatch = await injectPrepare("/nfts/collections/prepare", { ...request, maxFee: "0.2" });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } });

    const counts = await database.get<{ intents: number; approvals: number }>(
      "SELECT (SELECT COUNT(*) FROM tx_intents WHERE idempotency_key = ?) AS intents, " +
        "(SELECT COUNT(*) FROM approval_events WHERE tx_intent_id IN " +
        "(SELECT id FROM tx_intents WHERE idempotency_key = ?)) AS approvals",
      [request.idempotencyKey, request.idempotencyKey]
    );
    expect(counts).toEqual({ intents: 1, approvals: 1 });
  });

  it("denies cross-owner send before dispatch", async () => {
    const prepared = await injectPrepare("/nfts/transfers/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      recipient,
      idempotencyKey: "nft-cross-owner-send"
    });
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: prepared.json().approvalId,
      decision: "APPROVE",
      decidedAt: now
    });

    requestOwnerId = otherOwnerId;
    const denied = await app.inject({
      method: "POST",
      url: "/nfts/transfers/send",
      payload: { prepareId: prepared.json().prepareId }
    });
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toMatchObject({ error: { code: "NFT_PREPARE_NOT_FOUND" } });
    expect(dispatched).toHaveLength(0);
  });

  it("rejects purchase prerequisites bound to another owner, wallet, chain, listing or amount", async () => {
    const cases = [
      {
        name: "owner",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET owner_nyx_user_id = ? WHERE id = ?", [otherOwnerId, prepareId]);
        },
        expectedCode: "NFT_PREREQUISITE_NOT_FOUND"
      },
      {
        name: "wallet",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET wallet_id = ? WHERE id = ?", [alternateWalletId, prepareId]);
        },
        expectedCode: "NFT_PREREQUISITE_MISMATCH"
      },
      {
        name: "chain",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET chain_id = 'AELF' WHERE id = ?", [prepareId]);
        },
        expectedCode: "NFT_PREREQUISITE_MISMATCH"
      },
      {
        name: "listing",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ summary }) => ({
            summary: { ...summary, listingId: "listing-other" }
          }));
        },
        expectedCode: "NFT_PREREQUISITE_MISMATCH"
      },
      {
        name: "amount",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ payload }) => ({
            payload: {
              ...payload,
              contractInput: { ...payload.contractInput as PublicJsonObject, amount: "11" }
            }
          }));
        },
        expectedCode: "NFT_PREREQUISITE_MISMATCH"
      }
    ] as const;

    for (const entry of cases) {
      const prerequisite = await createConfirmedPrerequisite(`nft-prerequisite-${entry.name}`);
      await entry.mutate(prerequisite.prepareId);
      const target = await purchase(`nft-prerequisite-target-${entry.name}`, prerequisite.prepareId);
      expect(target.statusCode).toBe(entry.name === "owner" ? 404 : 409);
      expect(target.json()).toMatchObject({ error: { code: entry.expectedCode } });
    }
  });

  it("rejects collection prerequisites with any owner, chain, contract, SEED, workflow or target mismatch", async () => {
    const otherAelfAddress = `ELF_${"Z".repeat(48)}_AELF`;
    const cases = [
      {
        name: "owner",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET owner_nyx_user_id = ? WHERE id = ?", [otherOwnerId, prepareId]);
        },
        status: 404,
        code: "NFT_PREREQUISITE_NOT_FOUND"
      },
      {
        name: "wallet",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET wallet_id = ? WHERE id = ?", [alternateWalletId, prepareId]);
        }
      },
      {
        name: "chain",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET chain_id = 'tDVV' WHERE id = ?", [prepareId]);
        }
      },
      {
        name: "seed",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ payload }) => ({ payload: { ...payload, symbol: "SEED-999" } }));
        }
      },
      {
        name: "spender",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ payload }) => ({ payload: { ...payload, spender: otherAelfAddress } }));
        }
      },
      {
        name: "token-contract",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ payload }) => ({
            payload: { ...payload, tokenContract: otherAelfAddress }
          }));
        }
      },
      {
        name: "amount",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ summary }) => ({ summary: { ...summary, requiredAllowance: "2" } }));
        }
      },
      {
        name: "issue-chain",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ payload }) => ({ payload: { ...payload, issueChainId: "AELF" } }));
        }
      },
      {
        name: "workflow",
        mutate: async (prepareId: string) => {
          await database.run("UPDATE tx_intents SET workflow_id = 'nwf_other' WHERE id = ?", [prepareId]);
        },
        status: 500,
        code: "NFT_INTENT_INVALID"
      },
      {
        name: "target",
        mutate: async (prepareId: string) => {
          await rewriteIntentMetadata(prepareId, ({ summary }) => ({ summary: { ...summary, name: "Other target" } }));
        }
      }
    ] as const;

    for (const entry of cases) {
      const prerequisite = await createConfirmedCollectionPrerequisite(`nft-collection-prerequisite-${entry.name}`);
      await entry.mutate(prerequisite.prepareId);
      const target = await collection(`nft-collection-target-${entry.name}`, prerequisite.prepareId);
      expect(target.statusCode).toBe("status" in entry ? entry.status : 409);
      expect(target.json()).toMatchObject({
        error: { code: "code" in entry ? entry.code : "NFT_PREREQUISITE_MISMATCH" }
      });
    }

    const targetMismatch = await createConfirmedCollectionPrerequisite("nft-collection-prerequisite-request");
    const changedRequest = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Different target request",
      totalSupply: "1",
      burnable: true,
      metadata: { artist: "Nyx" },
      feeSymbol: "ELF",
      maxFee: "0.1",
      prerequisitePrepareId: targetMismatch.prepareId,
      idempotencyKey: "nft-collection-target-request-mismatch"
    });
    expect(changedRequest.statusCode).toBe(409);
    expect(changedRequest.json()).toMatchObject({ error: { code: "NFT_PREREQUISITE_MISMATCH" } });
  });

  it("replays SENT, TX_PENDING and CONFIRMED intents after expiry without another dispatch", async () => {
    const terminalDispatch = vi.fn();
    const terminalService = new NftWriteService({
      config: eforestConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork),
      reader: {
        getItem: vi.fn(), getMarketDetail: vi.fn(), getPriceQuote: vi.fn(),
        getActiveListingAllowance: vi.fn(), getTotalOfferAmount: vi.fn()
      },
      allowanceReader: { getAllowance: vi.fn(), getBalance: vi.fn(), getTokenInfo: vi.fn() },
      sender: { dispatch: terminalDispatch }
    }, { now: () => new Date("2030-01-02T00:00:00.000Z") });
    const terminalApp = await createRouteApp(terminalService, ownerId);

    for (const [index, status] of ["SENT", "TX_PENDING", "CONFIRMED"].entries()) {
      const prepared = await injectPrepare("/nfts/transfers/prepare", {
        walletId,
        chainId: "tDVV",
        symbol: "ART-1",
        quantity: "1",
        recipient,
        idempotencyKey: `nft-terminal-${status.toLowerCase()}`
      });
      const txId = String(index + 1).repeat(64);
      await repositories.txIntentRepository.updateStatus(ownerId, prepared.json().prepareId, {
        status: status as "SENT" | "TX_PENDING" | "CONFIRMED",
        txId,
        updatedAt: now
      });
      const replay = await terminalApp.inject({
        method: "POST",
        url: "/nfts/transfers/send",
        payload: { prepareId: prepared.json().prepareId }
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual({
        prepareId: prepared.json().prepareId,
        txId,
        status,
        chainId: "tDVV"
      });
    }
    expect(terminalDispatch).not.toHaveBeenCalled();
    await terminalApp.close();
  });

  it("binds intent, snapshot, approved summary and create contract-envelope deadlines", async () => {
    const bindingDispatch = vi.fn();
    const bindingService = new NftWriteService({
      config: eforestConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork),
      reader: {
        getItem: vi.fn(), getMarketDetail: vi.fn(), getPriceQuote: vi.fn(),
        getActiveListingAllowance: vi.fn(), getTotalOfferAmount: vi.fn()
      },
      allowanceReader: { getAllowance: vi.fn(), getBalance: vi.fn(), getTokenInfo: vi.fn() },
      sender: { dispatch: bindingDispatch }
    }, { now: () => now });
    const bindingApp = await createRouteApp(bindingService, ownerId);

    const summaryMismatch = await prepareApprovedTransfer("nft-expiry-summary-mismatch");
    await rewriteIntentMetadata(summaryMismatch.prepareId, ({ summary }) => ({
      summary: { ...summary, deadline: "2030-01-01T00:00:30.000Z" }
    }));
    const summaryDenied = await bindingApp.inject({
      method: "POST",
      url: "/nfts/transfers/send",
      payload: { prepareId: summaryMismatch.prepareId }
    });
    expect(summaryDenied.statusCode).toBe(409);
    expect(summaryDenied.json()).toMatchObject({ error: { code: "NFT_EXPIRY_MISMATCH" } });

    const snapshotMismatch = await prepareApprovedTransfer("nft-expiry-snapshot-mismatch");
    await rewriteIntentMetadata(snapshotMismatch.prepareId, ({ snapshot }) => {
      const { digest: _digest, ...snapshotInput } = snapshot;
      return {
        snapshot: createProviderSnapshot({
          ...snapshotInput,
          expiresAt: "2030-01-01T00:00:30.000Z"
        })
      };
    });
    const snapshotDenied = await bindingApp.inject({
      method: "POST",
      url: "/nfts/transfers/send",
      payload: { prepareId: snapshotMismatch.prepareId }
    });
    expect(snapshotDenied.statusCode).toBe(409);
    expect(snapshotDenied.json()).toMatchObject({ error: { code: "NFT_EXPIRY_MISMATCH" } });

    const collection = await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId: "tDVV",
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Deadline-bound collection",
      totalSupply: "1",
      burnable: false,
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey: "nft-expiry-payload-mismatch"
    });
    await approve(collection.json());
    await rewriteIntentMetadata(collection.json().prepareId, ({ payload }) => {
      const metadata = payload.metadata as PublicJsonObject;
      const executionPolicy = metadata.executionPolicy as PublicJsonObject;
      return {
        payload: {
          ...payload,
          metadata: {
            ...metadata,
            executionPolicy: { ...executionPolicy, deadline: "2030-01-01T00:00:30.000Z" }
          }
        }
      };
    });
    const payloadDenied = await bindingApp.inject({
      method: "POST",
      url: "/nfts/collections/send",
      payload: { prepareId: collection.json().prepareId }
    });
    expect(payloadDenied.statusCode).toBe(409);
    expect(payloadDenied.json()).toMatchObject({ error: { code: "NFT_EXPIRY_MISMATCH" } });
    expect(bindingDispatch).not.toHaveBeenCalled();
    await bindingApp.close();
  });

  it("rejects invalid TokenAdapter fields before persistence and coordinated binding mutations on send", async () => {
    const integrityDispatch = vi.fn();
    const integrityService = new NftWriteService({
      config: eforestConfig(),
      walletRepository: repositories.walletRepository,
      txIntentRepository: repositories.txIntentRepository,
      domainIntentService: new DomainIntentService(repositories.unitOfWork),
      reader: {
        getItem: vi.fn(), getMarketDetail: vi.fn(), getPriceQuote: vi.fn(),
        getActiveListingAllowance: vi.fn(), getTotalOfferAmount: vi.fn()
      },
      allowanceReader: { getAllowance: vi.fn(), getBalance: vi.fn(), getTokenInfo: vi.fn() },
      sender: { dispatch: integrityDispatch }
    }, { now: () => now });
    const integrityApp = await createRouteApp(integrityService, ownerId);
    const mutations = [
      {
        name: "unknown",
        persists: false,
        apply: (input: PublicJsonObject) => ({ ...input, unknownField: "codec-must-reject" })
      },
      {
        name: "missing",
        persists: false,
        apply: (input: PublicJsonObject) => {
          const { seedSymbol: _seedSymbol, ...missingSeed } = input;
          return missingSeed;
        }
      },
      {
        name: "chain",
        persists: true,
        apply: (input: PublicJsonObject) => ({ ...input, issueChainId: 9_992_731 })
      }
    ] as const;

    for (const mutation of mutations) {
      const prepared = await injectPrepare("/nfts/collections/prepare", {
        walletId,
        chainId: "AELF",
        issueChainId: "tDVV",
        symbol: "ART-0",
        seedSymbol: "SEED-321",
        name: `Integrity ${mutation.name}`,
        totalSupply: "1",
        burnable: false,
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey: `nft-create-integrity-${mutation.name}`
      });
      await approve(prepared.json());
      const rewrite = rewriteIntentMetadata(prepared.json().prepareId, ({ payload, summary, snapshot }) => {
        const payloadMetadata = payload.metadata as PublicJsonObject;
        const changedInput = mutation.apply(payloadMetadata.createInput as PublicJsonObject);
        const { digest: _digest, ...snapshotInput } = snapshot;
        return {
          payload: { ...payload, metadata: { ...payloadMetadata, createInput: changedInput } },
          summary: { ...summary, createInput: changedInput },
          snapshot: createProviderSnapshot({
            ...snapshotInput,
            simulation: {
              ...(snapshot.simulation as PublicJsonObject),
              createInput: changedInput
            }
          })
        };
      });
      if (!mutation.persists) {
        await expect(rewrite).rejects.toThrow(/Unexpected public payload field|seedSymbol/iu);
        const unchanged = await repositories.txIntentRepository.getByOwner(ownerId, prepared.json().prepareId);
        expect(unchanged?.domainPayloadJson).not.toContain("unknownField");
        continue;
      }
      await rewrite;
      const denied = await integrityApp.inject({
        method: "POST",
        url: "/nfts/collections/send",
        payload: { prepareId: prepared.json().prepareId }
      });
      expect(denied.statusCode).toBe(409);
      expect(denied.json()).toMatchObject({ error: { code: "NFT_CREATE_INPUT_MISMATCH" } });
    }
    expect(integrityDispatch).not.toHaveBeenCalled();
    await integrityApp.close();
  });

  it("rejects coordinated ABI contract-input tampering for list, buy approve, buy and transfer", async () => {
    const listing = await injectPrepare("/nfts/listings/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "2",
      paymentSymbol: "ELF",
      paymentAmount: "5.00000001",
      listingDurationSeconds: 3_600,
      idempotencyKey: "nft-list-abi-tamper"
    });
    const approvePayment = await purchase("nft-approve-abi-tamper");
    allowanceAmount = "600000001";
    const buy = await purchase("nft-buy-abi-tamper");
    const transfer = await injectPrepare("/nfts/transfers/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      recipient,
      idempotencyKey: "nft-transfer-abi-tamper"
    });
    const prepared = [
      [listing, "/nfts/listings/send", (input: PublicJsonObject) => ({
        ...input,
        price: { ...input.price as PublicJsonObject, amount: "500000002" }
      })],
      [approvePayment, "/nfts/purchases/send", (input: PublicJsonObject) => ({
        ...input,
        spender: recipient
      })],
      [buy, "/nfts/purchases/send", (input: PublicJsonObject) => ({
        ...input,
        fixPriceList: [{
          ...(input.fixPriceList as PublicJsonObject[])[0],
          startTime: { seconds: "1893456001", nanos: 123_000_000 }
        }]
      })],
      [transfer, "/nfts/transfers/send", (input: PublicJsonObject) => ({ ...input, amount: "2" })]
    ] as const;

    for (const [response, sendPath, mutate] of prepared) {
      await approve(response.json());
      await rewriteIntentMetadata(response.json().prepareId, ({ payload }) => ({
        payload: {
          ...payload,
          contractInput: mutate(payload.contractInput as PublicJsonObject)
        }
      }));
      const denied = await app.inject({
        method: "POST",
        url: sendPath,
        payload: { prepareId: response.json().prepareId }
      });
      expect(denied.statusCode).toBe(409);
      expect(denied.json()).toMatchObject({ error: { code: "NFT_CONTRACT_INPUT_MISMATCH" } });
    }
    expect(dispatched).toHaveLength(0);
  });

  it("allows only one target for a confirmed SEED workflow across concurrent idempotency keys", async () => {
    const prerequisite = await createConfirmedCollectionPrerequisite("nft-seed-single-target-prerequisite");
    const secondRepositories = createSqliteRepositoryBundle(database);
    const secondService = new NftWriteService({
      config: eforestConfig(),
      walletRepository: secondRepositories.walletRepository,
      txIntentRepository: secondRepositories.txIntentRepository,
      domainIntentService: new DomainIntentService(secondRepositories.unitOfWork, { now: () => now }),
      reader,
      allowanceReader,
      sender
    }, {
      now: () => now,
      approvalBaseUrl: "http://gateway.test",
      workflowIdFactory: () => "nwf_purchase_1"
    });
    const identity = {
      userId: ownerId,
      scopes: ["aelf:gateway"],
      roles: [],
      isAdmin: false,
      hasIdentityToken: true,
      hasDelegationToken: true
    };
    const responses = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
      const instance = index % 2 === 0 ? service : secondService;
      return await instance.prepareCollection(identity, {
        walletId,
        chainId: "AELF",
        issueChainId: "tDVV",
        symbol: "ART-0",
        seedSymbol: "SEED-321",
        name: "Agent Art",
        totalSupply: "1",
        burnable: true,
        metadata: { artist: "Nyx" },
        feeSymbol: "ELF",
        maxFee: "0.1",
        idempotencyKey: `nft-seed-single-target-${index}`,
        prerequisitePrepareId: prerequisite.prepareId
      });
    }));
    expect(new Set(responses.map(({ prepareId }) => prepareId))).toHaveProperty("size", 1);
    const rows = await database.all<Array<{ id: string }>>(
      "SELECT id FROM tx_intents WHERE operation = 'NFT_COLLECTION_CREATE' AND workflow_id = ?",
      ["nwf_purchase_1"]
    );
    expect(rows).toHaveLength(1);
  });

  it("does not seed a target from an expired confirmed SEED prerequisite", async () => {
    const prerequisite = await createConfirmedCollectionPrerequisite("nft-seed-expired-prerequisite");
    await database.run("UPDATE tx_intents SET expires_at = ? WHERE id = ?", [
      "2029-12-31T23:59:59.000Z",
      prerequisite.prepareId
    ]);
    const callsBefore = allowanceCalls + balanceCalls;
    const denied = await collection("nft-seed-expired-target", prerequisite.prepareId);
    expect(denied.statusCode).toBe(410);
    expect(denied.json()).toMatchObject({ error: { code: "NFT_PREREQUISITE_EXPIRED" } });
    expect(allowanceCalls + balanceCalls).toBe(callsBefore);
  });

  it("re-prepares after target expiry only without reusing its old workflow", async () => {
    seedAllowanceAmount = "1";
    const first = await collection("nft-expired-collection-target-first");
    await database.run("UPDATE tx_intents SET expires_at = ? WHERE id = ?", [
      "2029-12-31T23:59:59.000Z",
      first.json().prepareId
    ]);
    const fresh = await collection("nft-expired-collection-target-fresh");
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().prepareId).not.toBe(first.json().prepareId);
    expect(fresh.json()).not.toHaveProperty("workflowId");
  });

  it("migrates the pre-collection-approve table and installs the single-target workflow invariant", async () => {
    const directory = await mkdtemp(join(tmpdir(), "aelf-nft-migration-"));
    const filename = join(directory, "gateway.sqlite");
    const legacy = await createDatabaseClient({ filename });
    try {
      await legacy.exec(`CREATE TABLE wallet_profiles (
        id TEXT PRIMARY KEY,
        owner_nyx_user_id TEXT NOT NULL,
        wallet_type TEXT NOT NULL,
        base_address TEXT NOT NULL,
        aelf_address TEXT,
        tdvv_address TEXT,
        ca_hash TEXT,
        ca_address TEXT,
        storage_ref TEXT NOT NULL,
        active INTEGER NOT NULL,
        created_at TEXT NOT NULL
      )`);
      await legacy.exec(`CREATE TABLE tx_intents (
        id TEXT PRIMARY KEY,
        owner_nyx_user_id TEXT NOT NULL,
        wallet_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'NFT_COLLECTION_CREATE')),
        chain_id TEXT NOT NULL,
        from_address TEXT NOT NULL,
        to_address TEXT,
        symbol TEXT,
        human_amount TEXT,
        raw_amount TEXT,
        memo TEXT,
        payload_hash TEXT NOT NULL,
        idempotency_key TEXT,
        status TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        estimated_fee_json TEXT,
        domain_kind TEXT,
        workflow_id TEXT,
        workflow_stage TEXT,
        domain_payload_json TEXT,
        provider_snapshot_json TEXT,
        summary_json TEXT,
        approval_id TEXT,
        expires_at TEXT NOT NULL,
        tx_id TEXT,
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await migrateDatabase(legacy);
      const table = await legacy.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'tx_intents'"
      );
      const index = await legacy.get<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'tx_intents_nft_collection_target_workflow_idx'"
      );
      expect(table?.sql).toContain("NFT_COLLECTION_CREATE_APPROVE");
      expect(table?.sql).toContain("NFT_LIST_APPROVE");
      expect(index?.sql).toContain("NFT_COLLECTION_CREATE");
      expect(index?.sql).toContain("workflow_stage = 'TARGET'");

      await legacy.run(
        `INSERT INTO wallet_profiles
          (id, owner_nyx_user_id, wallet_type, base_address, aelf_address, storage_ref, active, created_at)
         VALUES (?, ?, 'EOA', ?, ?, 'worker://migration', 1, ?)`,
        [walletId, ownerId, walletBase, ownerAelfAddress, now.toISOString()]
      );
      const insertTarget = async (id: string, key: string) => await legacy.run(
        `INSERT INTO tx_intents
          (id, owner_nyx_user_id, wallet_id, operation, chain_id, from_address, to_address,
           payload_hash, idempotency_key, status, risk_level, domain_kind, workflow_id, workflow_stage,
           domain_payload_json, provider_snapshot_json, summary_json, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, 'NFT_COLLECTION_CREATE', 'AELF', ?, ?, ?, ?, 'PENDING_APPROVAL', 'HIGH',
                 'NFT_COLLECTION_CREATE', 'nwf_migrated', 'TARGET', '{}', '{}', '{}', ?, ?, ?)`,
        [id, ownerId, walletId, ownerAelfAddress, tokenAdapterContract, "a".repeat(64), key,
          "2030-01-01T00:01:00.000Z", now.toISOString(), now.toISOString()]
      );
      await insertTarget("tx-migrated-one", "migration-one");
      await expect(insertTarget("tx-migrated-two", "migration-two")).rejects.toThrow(/UNIQUE/iu);
    } finally {
      await closeDatabaseClient(legacy);
      await rm(directory, { recursive: true, force: true });
    }
  });

  async function injectPrepare(url: string, payload: object) {
    return await app.inject({ method: "POST", url, payload });
  }

  async function purchase(idempotencyKey: string, prerequisitePrepareId?: string) {
    return await injectPrepare("/nfts/purchases/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      listingId: "listing-1",
      quantity: "1",
      paymentSymbol: "ELF",
      maxPayment: "12",
      idempotencyKey,
      ...(prerequisitePrepareId === undefined ? {} : { prerequisitePrepareId })
    });
  }

  async function listing(idempotencyKey: string, prerequisitePrepareId?: string) {
    return await injectPrepare("/nfts/listings/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "2",
      paymentSymbol: "ELF",
      paymentAmount: "5.00000001",
      listingDurationSeconds: 3_600,
      idempotencyKey,
      ...(prerequisitePrepareId === undefined ? {} : { prerequisitePrepareId })
    });
  }

  async function collection(
    idempotencyKey: string,
    prerequisitePrepareId?: string,
    issueChainId: "AELF" | "tDVV" = "tDVV"
  ) {
    return await injectPrepare("/nfts/collections/prepare", {
      walletId,
      chainId: "AELF",
      issueChainId,
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      name: "Agent Art",
      totalSupply: "1",
      burnable: true,
      metadata: { artist: "Nyx" },
      feeSymbol: "ELF",
      maxFee: "0.1",
      idempotencyKey,
      ...(prerequisitePrepareId === undefined ? {} : { prerequisitePrepareId })
    });
  }

  async function approve(prepared: { approvalId: string }) {
    await repositories.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: prepared.approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
  }

  async function createConfirmedPrerequisite(idempotencyKey: string) {
    allowanceAmount = "0";
    const prepared = await purchase(idempotencyKey);
    await approve(prepared.json());
    await repositories.txIntentRepository.updateStatus(ownerId, prepared.json().prepareId, {
      status: "CONFIRMED",
      txId: "c".repeat(64),
      updatedAt: now
    });
    return prepared.json() as { prepareId: string; approvalId: string };
  }

  async function createConfirmedCollectionPrerequisite(idempotencyKey: string) {
    seedAllowanceAmount = "0";
    const prepared = await collection(idempotencyKey);
    await approve(prepared.json());
    await repositories.txIntentRepository.updateStatus(ownerId, prepared.json().prepareId, {
      status: "CONFIRMED",
      txId: "e".repeat(64),
      updatedAt: now
    });
    seedAllowanceAmount = "1";
    return prepared.json() as { prepareId: string; approvalId: string };
  }

  async function prepareApprovedTransfer(idempotencyKey: string) {
    const prepared = await injectPrepare("/nfts/transfers/prepare", {
      walletId,
      chainId: "tDVV",
      symbol: "ART-1",
      quantity: "1",
      recipient,
      idempotencyKey
    });
    await approve(prepared.json());
    return prepared.json() as { prepareId: string; approvalId: string };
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
      throw new Error("Expected complete domain intent metadata");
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
      [
        metadata.domainPayloadJson,
        metadata.providerSnapshotJson,
        metadata.summaryJson,
        metadata.payloadHash,
        prepareId
      ]
    );
  }
});

function testApprovalProvider(kind: "LOCAL" | "NYXID"): ApprovalProvider {
  return {
    kind,
    async prepareDelivery(context) {
      return createApprovalDeliveryProjection(context);
    },
    async refreshDecision() {
      return { status: "PENDING", channel: "unknown" };
    },
    async readReadiness() {
      return { kind, status: "ready", reasons: [] };
    }
  };
}

function createNyxDispatchWorker(txId: string): { rpc: ProviderWorkerRpc; calls: WorkerMethod[] } {
  const calls: WorkerMethod[] = [];
  const records = new Map<string, PreparedDispatchResult>();
  const rpc: ProviderWorkerRpc = {
    request: vi.fn(async <M extends WorkerMethod>(request: WorkerRequestFor<M>): Promise<WorkerResponseFor<M>> => {
      calls.push(request.method);
      if (request.method === "prepareDispatch") {
        const payload = request.payload as { dispatchRef: string; prepareId: string; payloadHash: string };
        const prepared = records.get(payload.prepareId) ?? {
          dispatchRef: payload.dispatchRef,
          prepareId: payload.prepareId,
          payloadHash: payload.payloadHash,
          txId,
          signedDigest: "f".repeat(64),
          state: "SIGNED" as const
        };
        records.set(payload.prepareId, prepared);
        return workerSuccess(request, prepared);
      }
      if (request.method === "getDispatch") {
        const dispatchRef = (request.payload as { dispatchRef: string }).dispatchRef;
        const prepared = Array.from(records.values()).find((record) => record.dispatchRef === dispatchRef);
        return prepared === undefined
          ? workerFailure(request, "DISPATCH_NOT_FOUND")
          : workerSuccess(request, prepared);
      }
      if (request.method === "submitDispatch") {
        const prepared = records.get((request.payload as { prepareId: string }).prepareId);
        return prepared === undefined
          ? workerFailure(request, "DISPATCH_NOT_FOUND")
          : workerSuccess(request, {
              dispatchRef: prepared.dispatchRef,
              txId: prepared.txId,
              signedDigest: prepared.signedDigest,
              state: "SUBMITTED"
            });
      }
      return workerFailure(request, "METHOD_NOT_SUPPORTED");
    }) as ProviderWorkerRpc["request"]
  };
  return { rpc, calls };
}

function workerSuccess<M extends WorkerMethod>(request: WorkerRequestFor<M>, result: unknown): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: true,
    result
  } as WorkerResponseFor<M>;
}

function workerFailure<M extends WorkerMethod>(
  request: WorkerRequestFor<M>,
  code: "DISPATCH_NOT_FOUND" | "METHOD_NOT_SUPPORTED"
): WorkerResponseFor<M> {
  return {
    version: providerWorkerProtocolVersion,
    requestId: request.requestId,
    ok: false,
    error: { code, message: "Dispatch worker request failed", retriable: false }
  } as WorkerResponseFor<M>;
}

async function createRouteApp(service: NftWriteService, identityOwner: string): Promise<FastifyInstance> {
  const app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
  await registerTracePlugin(app);
  registerErrorHandler(app);
  app.decorateRequest("identity");
  app.addHook("onRequest", async (request) => {
    request.identity = {
      userId: identityOwner,
      scopes: ["aelf:gateway"],
      roles: [],
      isAdmin: false,
      hasIdentityToken: true,
      hasDelegationToken: true
    };
  });
  await registerNftWriteRoutes(app, service);
  await app.ready();
  return app;
}

function item(symbol: string): EforestItem {
  return {
    chainId: "tDVV",
    symbol,
    collectionSymbol: "ART-0",
    name: "Genesis Item",
    owner: ownerAddress,
    issuer: ownerAddress,
    supply: "10",
    burnable: false
  };
}

function market(symbol: string): NftMarketExecutionDetail {
  return {
    chainId: "tDVV",
    symbol,
    listingId: "listing-1",
    seller: `ELF_${"S".repeat(48)}_tDVV`,
    quantity: "10",
    paymentSymbol: "ELF",
    priceRaw: "500000001",
    price: "5.00000001",
    startTime: "2030-01-01T00:00:00.123Z",
    nftDecimals: 0,
    paymentDecimals: 8,
    expiresAt: "2030-01-01T00:05:00.000Z",
    status: "ACTIVE"
  };
}

function quote(symbol: string, quantity: string, paymentSymbol = "ELF"): NftPriceExecutionQuote {
  return {
    chainId: "tDVV",
    symbol,
    quantity,
    paymentSymbol,
    unitPrice: "5.00000001",
    totalPrice: "5.00000001",
    nftDecimals: 0,
    paymentDecimals: 8,
    listingId: "listing-1",
    seller: `ELF_${"S".repeat(48)}_tDVV`,
    startTime: "2030-01-01T00:00:00.123Z",
    observedAt: "2030-01-01T00:00:00.000Z",
    expiresAt: "2030-01-01T00:05:00.000Z"
  };
}

function eforestConfig(): EforestProviderConfig {
  return {
    enabled: true,
    apiBaseUrl: "https://eforest.test",
    cmsBaseUrl: "https://cms.eforest.test",
    quoteTtlMs: 60_000,
    timeoutMs: 5_000,
    circuitFailureThreshold: 3,
    circuitOpenMs: 30_000,
    maxMetadataBytes: 1_024,
    maxRoyaltyBps: 1_000,
    maxSupply: "9999999999999999999",
    maxPaymentBySymbol: { ELF: "25" },
    allowedSymbolPrefixes: ["ART", "GAME"],
    chains: {
      AELF: {
        writeEnabled: true,
        contracts: {
          collection: tokenAdapterContract,
          multiToken: mainMultiTokenContract,
          market: mainMarketContract
        }
      },
      tDVV: {
        writeEnabled: true,
        contracts: { collection: collectionContract, multiToken: multiTokenContract, market: marketContract }
      }
    }
  };
}
