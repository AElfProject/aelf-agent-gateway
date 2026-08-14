import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TomorrowDaoProviderConfig } from "../../src/config/domain-providers.js";
import type { NyxApprovalSession } from "../../src/adapters/nyxid-approval-session.js";
import {
  providerWorkerProtocolVersion,
  type PreparedDispatchResult,
  type ProviderWorkerRpc,
  type WorkerMethod,
  type WorkerRequestFor,
  type WorkerResponseFor
} from "../../src/adapters/provider-worker-contract.js";
import type { RepositoryBundle, StorageBackendConfig } from "../../src/db/client.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import type { TxIntent, TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import type { TxIntentStatus } from "../../src/db/schema.js";
import { canonicalizePublicJson, type PublicJsonObject } from "../../src/domain/domain-intent.js";
import { createApprovalDeliveryProjection } from "../../src/domain/approval-projection.js";
import type { ApprovalProvider } from "../../src/domain/approval-provider.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerDaoWriteRoutes } from "../../src/routes/dao-write.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";
import { ApprovalDeliveryService } from "../../src/services/approval-delivery-service.js";
import { DispatchService } from "../../src/services/dispatch-service.js";
import {
  DaoWriteService,
  type DaoDecodedProposalInput,
  type DaoDecodedUpdateMetadataParams,
  type DaoIntentSender,
  type DaoProposalBasicInfo,
  type DaoProposalContractInput,
  type DaoProposalPreparationCodec,
  type DaoPreparedProposal,
  type DaoVoteContext,
  type DaoVoteContextReader,
  type DaoVoteSimulationReader
} from "../../src/services/dao-write-service.js";

interface ProtobufType {
  encode(message: unknown): { finish(): Uint8Array };
  decode(bytes: Uint8Array): unknown;
}

const aelfSdk = createRequire(import.meta.url)("aelf-sdk") as {
  pbjs: {
    Root: {
      fromJSON(schema: unknown): { lookupType(name: string): ProtobufType };
    };
  };
};

const ownerId = "nyx-owner";
const otherOwnerId = "nyx-other";
const walletId = "wlt-dao-eoa";
const address = (character: string, chainId: "AELF" | "tDVV" = "tDVV") =>
  `ELF_${character.repeat(48)}_${chainId}`;
const walletAddress = address("A");
const daoContract = address("B");
const proposalContract = address("C");
const voteContract = address("D");
const allowedTarget = address("E");
const deniedTarget = address("F");
const recipient = address("G");
const schemeAddress = address("H");
const tokenContract = address("I");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const daoId = sha256("dao-1");
const proposalId = sha256("proposal-1");
const voteSchemeId = sha256("vote-scheme-1");
const protobufTypes = createDaoProtobufTypes();

describe("governed DAO prepare/send routes", () => {
  let app: FastifyInstance;
  let bundle: RepositoryBundle;
  let tempDir: string;
  let currentOwner: string;
  let now: Date;
  let voteContext: DaoVoteContext;
  let contextReader: DaoVoteContextReader;
  let proposalCodec: DaoProposalPreparationCodec;
  let voteSimulationReader: DaoVoteSimulationReader;
  let sender: DaoIntentSender;
  let senderStatus: Extract<TxIntentStatus, "SENT" | "TX_PENDING" | "CONFIRMED">;
  let tamperedRowExpiry: string | undefined;
  let derivedTreasuryContract: string;
  let lastPreparedProposal: DaoPreparedProposal | undefined;
  let approvalProvider: ApprovalProvider;
  let daoService: DaoWriteService;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-agent-gateway-dao-write-"));
    const storageConfig: StorageBackendConfig = {
      backend: "sqlite",
      sqlite: { filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000, readonly: false }
    };
    bundle = await bootstrapRepositoryBundle({ storageConfig });
    await bundle.walletRepository.create({
      id: walletId,
      ownerNyxUserId: ownerId,
      walletType: "EOA",
      label: "DAO signer",
      baseAddress: "A".repeat(48),
      aelfAddress: address("A", "AELF"),
      tdvvAddress: walletAddress,
      storageRef: "portkey-eoa://wallets/dao-eoa",
      active: true,
      createdAt: "2026-08-03T11:00:00.000Z"
    });

    currentOwner = ownerId;
    now = new Date("2026-08-03T12:00:00.000Z");
    senderStatus = "SENT";
    tamperedRowExpiry = undefined;
    derivedTreasuryContract = allowedTarget;
    lastPreparedProposal = undefined;
    approvalProvider = testApprovalProvider("LOCAL");
    voteContext = tokenBallotContext();
    contextReader = {
      getVoteContext: vi.fn(async () => voteContext)
    };
    proposalCodec = createProtobufProposalCodec(
      () => derivedTreasuryContract,
      (prepared) => {
        lastPreparedProposal = prepared;
      }
    );
    voteSimulationReader = {
      simulateVote: vi.fn(async (input) => {
        const contractInput: PublicJsonObject = {
          votingItemId: proposalId,
          voteOption: 0,
          voteAmount: input.voteAmount,
          memo: "ship it"
        };
        expect(input.votingItemId).toBe(proposalId);
        expect(input.voteOptionValue).toBe(0);
        expect(input.paramsDigest).toBe(hashPublicFixture(contractInput));
        return {
          chainId: "tDVV" as const,
          contractAddress: voteContract,
          methodName: "Vote" as const,
          paramsDigest: hashPublicFixture(contractInput)
        };
      })
    };
    sender = {
      dispatch: vi.fn(async (dispatchOwner, prepareId, expectedOperation) => ({
        prepareId,
        chainId: "tDVV" as const,
        status: senderStatus,
        txId: `tx-${dispatchOwner}-${expectedOperation}`
      }))
    };

    const realRepository = bundle.txIntentRepository;
    const guardedRepository: TxIntentRepository = {
      ...realRepository,
      async getByOwner(owner, intentId) {
        const intent = await realRepository.getByOwner(owner, intentId);
        return intent === undefined || tamperedRowExpiry === undefined
          ? intent
          : ({ ...intent, expiresAt: tamperedRowExpiry } satisfies TxIntent);
      }
    };
    daoService = new DaoWriteService(
      {
        config: daoConfig(),
        domainIntentService: new DomainIntentService(bundle.unitOfWork, {
          selectApprovalProvider: () => approvalProvider
        }),
        txIntentRepository: guardedRepository,
        walletRepository: bundle.walletRepository,
        contextReader,
        proposalCodec,
        voteSimulationReader,
        sender,
        fixtureCapability: { mode: "DISABLED" }
      },
      { now: () => now, approvalBaseUrl: "http://gateway.test" }
    );

    app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      request.identity = {
        userId: currentOwner,
        scopes: ["aelf:gateway"],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    await registerDaoWriteRoutes(app, daoService);
  });

  afterEach(async () => {
    await app.close();
    await bundle.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("fails closed when governed fixture capability is REQUIRED without a reader", async () => {
    const dependencies = (daoService as unknown as {
      dependencies: Record<string, unknown>;
    }).dependencies;
    dependencies.fixtureCapability = { mode: "REQUIRED" };

    const response = await prepareGeneral("idem-dao-required-reader");

    expect(response.statusCode, response.body).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: "DAO_WRITE_NOT_READY" } });
    expect(proposalCodec.prepareProposal).not.toHaveBeenCalled();
  });

  it("binds Nyx approval delivery to the exact DAO proposal prepare", async () => {
    approvalProvider = testApprovalProvider("NYXID");
    now = new Date();
    const response = await prepareTransfer("idem-dao-nyx-binding", {
      expiry: new Date(now.getTime() + 4 * 60_000).toISOString()
    });

    expect(response.statusCode, response.body).toBe(200);
    const body = response.json() as Record<string, any>;
    await expect(bundle.approvalEventRepository.getById(body.approvalId)).resolves.toMatchObject({
      provider: "NYXID",
      channel: "NYXID",
      txIntentId: body.prepareId
    });
    const delivery = await bundle.externalApprovalDeliveryRepository.getByApproval(ownerId, body.approvalId);
    expect(delivery).toMatchObject({
      operation: "DAO_PROPOSAL_CREATE",
      subjectId: body.prepareId,
      toolCallId: body.prepareId,
      payloadHash: body.preview.payloadHash,
      status: "QUEUED"
    });
    if (delivery === undefined) throw new Error("DAO Nyx delivery was not persisted");
    const deliveryClaim = await bundle.externalApprovalDeliveryRepository.claim({
      ownerNyxUserId: ownerId,
      deliveryId: delivery.id,
      leaseOwner: "dao-delivery-worker",
      leaseExpiresAt: new Date(now.getTime() + 30_000).toISOString(),
      now: now.toISOString()
    });
    if (deliveryClaim.outcome !== "CLAIMED") throw new Error("DAO Nyx delivery claim did not win");
    await bundle.externalApprovalDeliveryRepository.markDelivered({
      ownerNyxUserId: ownerId,
      deliveryId: delivery.id,
      leaseOwner: "dao-delivery-worker",
      leaseVersion: deliveryClaim.delivery.leaseVersion,
      nyxRequestId: "nyx-dao-send",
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
      repository: bundle.externalApprovalDeliveryRepository,
      unitOfWork: bundle.unitOfWork,
      session,
      leaseOwner: "dao-send-refresh",
      now: () => now.getTime(),
      jitter: () => 0,
      config: { baseRetryDelayMs: 1_000, maxRetryDelayMs: 8_000, recoveryPages: 2, recoveryPageSize: 10 }
    });
    const worker = createNyxDispatchWorker("c".repeat(64));
    const dispatcher = new DispatchService({
      unitOfWork: bundle.unitOfWork,
      txIntentRepository: bundle.txIntentRepository,
      approvalEventRepository: bundle.approvalEventRepository,
      externalApprovalDeliveryRepository: bundle.externalApprovalDeliveryRepository,
      approvalDecisionRefresher: decisionRefresher,
      walletRepository: bundle.walletRepository,
      txDispatchRepository: bundle.txDispatchRepository,
      worker: worker.rpc
    }, {
      now: () => now,
      onFailpoint: (point) => { if (point === "after-claim") events.push("claim"); }
    });
    sender.dispatch = dispatcher.dispatch.bind(dispatcher);

    const concurrent = await Promise.all([
      app.inject({ method: "POST", url: "/dao/proposals/send", payload: { prepareId: body.prepareId } }),
      app.inject({ method: "POST", url: "/dao/proposals/send", payload: { prepareId: body.prepareId } })
    ]);
    const replay = await app.inject({
      method: "POST",
      url: "/dao/proposals/send",
      payload: { prepareId: body.prepareId }
    });

    expect(concurrent.some((result) => result.json().status === "SENT")).toBe(true);
    expect(concurrent.every((result) => ["SENT", "SEND_IN_PROGRESS"].includes(result.json().status))).toBe(true);
    expect(replay.json()).toMatchObject({ status: "SENT", txId: "c".repeat(64) });
    expect(events).toEqual(["refresh", "claim"]);
    expect(session.getApprovalStatus).toHaveBeenCalledTimes(1);
    expect(worker.calls.filter((method) => method === "prepareDispatch")).toHaveLength(1);
    expect(worker.calls.filter((method) => method === "submitDispatch")).toHaveLength(1);
    decisionRefresher.dispose();
  });

  it("prepares an ABI-faithful transfer proposal and resolves an identical replay", async () => {
    const first = await prepareTransfer("idem-dao-transfer-0001");
    expect(first.statusCode, first.body).toBe(200);
    const body = first.json() as Record<string, any>;
    expect(body).toMatchObject({
      operation: "DAO_PROPOSAL_CREATE",
      status: "PENDING_APPROVAL",
      chainId: "tDVV",
      from: walletAddress,
      to: proposalContract,
      riskLevel: "HIGH",
      approvalRequired: true,
      preview: {
        summary: {
          action: "CREATE_DAO_PROPOSAL",
          entrypoint: "CreateTransferProposal",
          onChainProposalType: "GOVERNANCE",
          daoContract,
          proposalContract,
          treasuryContract: allowedTarget,
          executionMethod: "Transfer",
          recipient,
          symbol: "ELF",
          amount: "100000000",
          memo: "treasury grant",
          expiry: "2026-08-03T12:04:00.000Z"
        }
      }
    });
    expect(body.approvalUrl).toBe(`http://gateway.test/approvals/${body.approvalId}`);

    const intent = await bundle.txIntentRepository.getByOwner(ownerId, body.prepareId);
    expect(JSON.parse(intent?.domainPayloadJson ?? "{}")).toEqual({
      daoId,
      descriptionDigest: sha256("https://forum.example/proposals/sdk-working-group"),
      expiry: "2026-08-03T12:04:00.000Z",
      methodName: "Transfer",
      params: {
        amount: "100000000",
        memo: "treasury grant",
        proposalBasicInfo: proposalBasicInfo(),
        recipient,
        symbol: "ELF"
      },
      proposalContract,
      proposalType: "CreateTransferProposal",
      targetContract: allowedTarget,
      titleDigest: sha256("Fund the SDK working group")
    });
    expect(JSON.stringify(body)).not.toMatch(/args|privateKey|signedTransaction|provider-token/u);

    const replay = await prepareTransfer("idem-dao-transfer-0001");
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(body);
    expect(proposalCodec.prepareProposal).toHaveBeenCalledTimes(1);

    const mismatch = await prepareTransfer("idem-dao-transfer-0001", { amount: "2" });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ ok: false, error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } });
    expect(proposalCodec.prepareProposal).toHaveBeenCalledTimes(1);
  });

  it("builds distinct CreateProposal and CreateVetoProposal contract inputs", async () => {
    const general = await prepareGeneral("idem-dao-general-0001");
    expect(general.statusCode, general.body).toBe(200);
    expect(general.json()).toMatchObject({
      preview: {
        summary: {
          entrypoint: "CreateProposal",
          onChainProposalType: "GOVERNANCE",
          proposalTypeValue: 1,
          executionTarget: allowedTarget,
          executionMethod: "UpdateMetadata",
          metadata: {
            logoUrl: "https://assets.example/dao.png",
            description: "A governed DAO",
            socialMedia: { Discord: "https://discord.gg/example" }
          },
          token: sha256("proposal-token")
        }
      }
    });
    const generalIntent = await bundle.txIntentRepository.getByOwner(ownerId, general.json().prepareId);
    const persistedGeneral = JSON.parse(generalIntent?.domainPayloadJson ?? "{}") as Record<string, any>;
    expect(persistedGeneral).toMatchObject({
      proposalType: "CreateProposal",
      methodName: "UpdateMetadata",
      targetContract: allowedTarget,
      params: {
        proposalType: 1,
        token: sha256("proposal-token"),
        transaction: {
          contractMethodName: "UpdateMetadata",
          toAddress: allowedTarget,
          paramsBase64: expect.any(String)
        }
      }
    });
    expect(persistedGeneral.params.transaction.paramsBase64).not.toBe("");
    expect(Buffer.from(persistedGeneral.params.transaction.paramsBase64, "base64").toString("base64")).toBe(
      persistedGeneral.params.transaction.paramsBase64
    );

    const veto = await prepareVeto("idem-dao-veto-0001");
    expect(veto.statusCode, veto.body).toBe(200);
    expect(veto.json()).toMatchObject({
      preview: {
        summary: {
          entrypoint: "CreateVetoProposal",
          onChainProposalType: "VETO",
          executionTarget: proposalContract,
          executionMethod: "VetoProposal",
          vetoProposalId: sha256("proposal-to-veto")
        }
      }
    });
    expect(proposalCodec.prepareProposal).toHaveBeenCalledTimes(2);
  });

  it("packs UpdateMetadata as real protobuf bytes and round-trips exact approved metadata", async () => {
    const response = await prepareGeneral("idem-dao-protobuf-0001");
    expect(response.statusCode, response.body).toBe(200);
    expect(lastPreparedProposal).toBeDefined();
    const prepared = lastPreparedProposal as DaoPreparedProposal;
    const publicInput = prepared.contractInput as Record<string, any>;
    const paramsBase64 = publicInput.transaction.paramsBase64 as string;
    const paramsBytes = Buffer.from(paramsBase64, "base64");
    expect(paramsBytes.byteLength).toBeGreaterThan(0);

    const decodedInner = protobufTypes.updateMetadataInput.decode(paramsBytes) as any;
    expect(Buffer.from(decodedInner.daoId.value).toString("hex")).toBe(daoId);
    expect(decodedInner.metadata).toMatchObject({
      name: "",
      logoUrl: "https://assets.example/dao.png",
      description: "A governed DAO",
      socialMedia: { Discord: "https://discord.gg/example" }
    });

    const decodedOuter = protobufTypes.createProposalInput.decode(
      Buffer.from(prepared.packedInputBase64, "base64")
    ) as any;
    expect(Buffer.from(decodedOuter.transaction.params).toString("base64")).toBe(paramsBase64);
    expect(decodedOuter.transaction.contractMethodName).toBe("UpdateMetadata");
    expect(Buffer.from(decodedOuter.token.value).toString("hex")).toBe(sha256("proposal-token"));

    const incorrectlyNested = protobufTypes.executeTransaction.encode({
      contractMethodName: "UpdateMetadata",
      toAddress: addressMessage(allowedTarget),
      params: {
        daoId: hashMessage(daoId),
        metadata: metadataTransaction(allowedTarget).params.metadata
      }
    } as never).finish();
    const decodedIncorrect = protobufTypes.executeTransaction.decode(incorrectlyNested) as any;
    expect(Buffer.from(decodedIncorrect.params).byteLength).toBe(0);
  });

  it("collapses 8 concurrent same-key prepares to one persisted intent and rejects mismatch", async () => {
    const responses = await Promise.all(
      Array.from({ length: 8 }, async () => await prepareTransfer("idem-dao-concurrent-0001"))
    );
    expect(responses.every((response) => response.statusCode === 200)).toBe(true);
    const responseBodies = responses.map((response) => response.json());
    expect(responseBodies).toEqual(Array.from({ length: 8 }, () => responseBodies[0]));
    const prepareIds = new Set(responses.map((response) => response.json().prepareId as string));
    expect(prepareIds.size).toBe(1);
    const persisted = await bundle.txIntentRepository.findByIdempotencyKey(ownerId, "idem-dao-concurrent-0001");
    expect(persisted?.id).toBe([...prepareIds][0]);

    const mismatch = await prepareTransfer("idem-dao-concurrent-0001", { amount: "2" });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json()).toMatchObject({ ok: false, error: { code: "IDEMPOTENCY_PAYLOAD_MISMATCH" } });
  });

  it("rejects proposal target, ABI integer, field-shape, and owner violations at their trust boundaries", async () => {
    derivedTreasuryContract = deniedTarget;
    const deniedTransfer = await prepareTransfer("idem-dao-denied-transfer");
    expect(deniedTransfer.statusCode).toBe(403);
    expect(deniedTransfer.json()).toMatchObject({ ok: false, error: { code: "DAO_TARGET_NOT_ALLOWED" } });

    const deniedGeneral = await prepareGeneral("idem-dao-denied-general", {
      transaction: metadataTransaction(deniedTarget)
    });
    expect(deniedGeneral.statusCode).toBe(403);

    const overflow = await prepareTransfer("idem-dao-overflow", { amount: "9223372036854775808" });
    expect(overflow.statusCode).toBe(400);
    expect(overflow.json()).toMatchObject({ ok: false, error: { code: "DAO_POLICY_DENIED" } });

    const rawArgs = await prepareTransfer("idem-dao-raw-args", { args: { raw: true } });
    expect(rawArgs.statusCode).toBe(400);
    const clientBytes = await prepareGeneral("idem-dao-client-bytes", { packedInputBase64: "AA==" });
    expect(clientBytes.statusCode).toBe(400);

    const secretMemo = await prepareTransfer("idem-dao-secret-memo", {
      memo: "Bearer abcdefghijklmnop"
    });
    expect(secretMemo.statusCode).toBe(400);
    expect(secretMemo.json()).toMatchObject({ ok: false, error: { code: "DAO_POLICY_DENIED" } });

    const secretMetadata = await prepareGeneral("idem-dao-secret-metadata", {
      transaction: {
        ...metadataTransaction(allowedTarget),
        params: {
          daoId,
          metadata: { logoUrl: "", description: sha256("secret-looking"), socialMedia: {} }
        }
      }
    });
    expect(secretMetadata.statusCode).toBe(400);

    currentOwner = otherOwnerId;
    const wrongOwner = await prepareTransfer("idem-dao-wrong-owner");
    expect(wrongOwner.statusCode).toBe(404);
    expect(wrongOwner.json()).toMatchObject({ ok: false, error: { code: "WALLET_NOT_FOUND" } });
    expect(proposalCodec.prepareProposal).toHaveBeenCalledTimes(2);
  });

  it("rejects every mismatched codec identity or independently recomputed digest", async () => {
    const originalPrepare = proposalCodec.prepareProposal.bind(proposalCodec);
    const mutations: Array<(prepared: DaoPreparedProposal) => DaoPreparedProposal> = [
      (prepared) => ({ ...prepared, chainId: "AELF" }),
      (prepared) => ({ ...prepared, fromAddress: address("J") }),
      (prepared) => ({ ...prepared, proposalContract: address("K") }),
      (prepared) => ({ ...prepared, methodName: "CreateVetoProposal" }),
      (prepared) => ({ ...prepared, typedRequestDigest: sha256("replacement request") }),
      (prepared) => ({ ...prepared, contractInputDigest: sha256("replacement input") }),
      (prepared) => ({ ...prepared, packedInputBase64: "AA==" }),
      (prepared) => ({ ...prepared, packedInputDigest: sha256("replacement packed input") }),
      (prepared) => ({ ...prepared, executionMethod: "UpdateMetadata" })
    ];

    for (const [index, mutate] of mutations.entries()) {
      vi.mocked(proposalCodec.prepareProposal).mockImplementationOnce(async (input) =>
        mutate(await originalPrepare(input))
      );
      const idempotencyKey = `idem-dao-codec-mismatch-${index}`;
      const response = await prepareTransfer(idempotencyKey);
      expect(response.statusCode, `mutation ${index}: ${response.body}`).toBe(502);
      expect(response.json()).toMatchObject({
        ok: false,
        error: { code: "DOMAIN_PROVIDER_INVALID_RESPONSE", retriable: false }
      });
      await expect(bundle.txIntentRepository.findByIdempotencyKey(ownerId, idempotencyKey)).resolves.toBeUndefined();
    }
  });

  it("rejects decoded UpdateMetadata that does not exactly round-trip approved typed metadata", async () => {
    const originalDecode = proposalCodec.decodeUpdateMetadataParams.bind(proposalCodec);
    vi.mocked(proposalCodec.decodeUpdateMetadataParams).mockImplementationOnce(async (input) => {
      const decoded = await originalDecode(input);
      return {
        ...decoded,
        typedParams: {
          ...decoded.typedParams,
          metadata: { ...decoded.typedParams.metadata, description: "tampered" }
        }
      };
    });

    const response = await prepareGeneral("idem-dao-decoded-mismatch");
    expect(response.statusCode, response.body).toBe(502);
    expect(response.json()).toMatchObject({
      ok: false,
      error: { code: "DOMAIN_PROVIDER_INVALID_RESPONSE", retriable: false }
    });
    await expect(
      bundle.txIntentRepository.findByIdempotencyKey(ownerId, "idem-dao-decoded-mismatch")
    ).resolves.toBeUndefined();
  });

  it("rejects self-consistent packed outer protobuf tampering for all proposal entrypoints", async () => {
    const originalPrepare = proposalCodec.prepareProposal.bind(proposalCodec);
    const probes: Array<{
      name: string;
      idempotencyKey: string;
      prepare: () => ReturnType<typeof prepareTransfer>;
      protobufType: ProtobufType;
      mutate: (message: any) => void;
    }> = [
      {
        name: "proposal-basic-info",
        idempotencyKey: "idem-dao-outer-basic-info",
        prepare: async () => await prepareGeneral("idem-dao-outer-basic-info"),
        protobufType: protobufTypes.createProposalInput,
        mutate: (message) => {
          message.proposalBasicInfo.proposalTitle = "Tampered title";
        }
      },
      {
        name: "proposal-type",
        idempotencyKey: "idem-dao-outer-proposal-type",
        prepare: async () => await prepareGeneral("idem-dao-outer-proposal-type"),
        protobufType: protobufTypes.createProposalInput,
        mutate: (message) => {
          message.proposalType = 2;
        }
      },
      {
        name: "transaction-target",
        idempotencyKey: "idem-dao-outer-transaction-target",
        prepare: async () => await prepareGeneral("idem-dao-outer-transaction-target"),
        protobufType: protobufTypes.createProposalInput,
        mutate: (message) => {
          message.transaction.toAddress = addressMessage(address("J"));
        }
      },
      {
        name: "transaction-method",
        idempotencyKey: "idem-dao-outer-transaction-method",
        prepare: async () => await prepareGeneral("idem-dao-outer-transaction-method"),
        protobufType: protobufTypes.createProposalInput,
        mutate: (message) => {
          message.transaction.contractMethodName = "TamperedMethod";
        }
      },
      {
        name: "transaction-params",
        idempotencyKey: "idem-dao-outer-transaction-params",
        prepare: async () => await prepareGeneral("idem-dao-outer-transaction-params"),
        protobufType: protobufTypes.createProposalInput,
        mutate: (message) => {
          message.transaction.params = Buffer.from("tampered protobuf params", "utf8");
        }
      },
      {
        name: "proposal-token",
        idempotencyKey: "idem-dao-outer-proposal-token",
        prepare: async () => await prepareGeneral("idem-dao-outer-proposal-token"),
        protobufType: protobufTypes.createProposalInput,
        mutate: (message) => {
          message.token = hashMessage(sha256("tampered-proposal-token"));
        }
      },
      {
        name: "transfer-symbol",
        idempotencyKey: "idem-dao-outer-transfer-symbol",
        prepare: async () => await prepareTransfer("idem-dao-outer-transfer-symbol"),
        protobufType: protobufTypes.createTransferProposalInput,
        mutate: (message) => {
          message.symbol = "USDT";
        }
      },
      {
        name: "veto-proposal-id",
        idempotencyKey: "idem-dao-outer-veto-id",
        prepare: async () => await prepareVeto("idem-dao-outer-veto-id"),
        protobufType: protobufTypes.createVetoProposalInput,
        mutate: (message) => {
          message.vetoProposalId = hashMessage(sha256("tampered-veto-proposal"));
        }
      }
    ];

    for (const probe of probes) {
      vi.mocked(proposalCodec.prepareProposal).mockImplementationOnce(async (input) => {
        const prepared = await originalPrepare(input);
        const decoded = probe.protobufType.decode(Buffer.from(prepared.packedInputBase64, "base64")) as any;
        probe.mutate(decoded);
        const packedBytes = probe.protobufType.encode(decoded).finish();
        return {
          ...prepared,
          packedInputBase64: Buffer.from(packedBytes).toString("base64"),
          packedInputDigest: hashBytes(packedBytes)
        };
      });

      const response = await probe.prepare();
      expect(response.statusCode, `${probe.name}: ${response.body}`).toBe(502);
      expect(response.json()).toMatchObject({
        ok: false,
        error: { code: "DOMAIN_PROVIDER_INVALID_RESPONSE", retriable: false }
      });
      await expect(
        bundle.txIntentRepository.findByIdempotencyKey(ownerId, probe.idempotencyKey)
      ).resolves.toBeUndefined();
    }
  });

  it("binds a token-ballot vote to owner, accepted token, window, balance and allowance", async () => {
    const prepared = await prepareVote("idem-dao-vote-0001");
    expect(prepared.statusCode, prepared.body).toBe(200);
    const body = prepared.json() as Record<string, any>;
    expect(body).toMatchObject({
      operation: "DAO_VOTE",
      from: walletAddress,
      to: voteContract,
      preview: {
        summary: {
          action: "CAST_DAO_VOTE",
          daoId,
          proposalId,
          votingItemId: proposalId,
          option: "APPROVE",
          voteAmount: "10",
          votingToken: "ELF",
          tokenContract,
          balance: "1000",
          allowance: "1000",
          votingPower: "1000",
          voteMechanism: "TOKEN_BALLOT",
          withoutLockToken: false,
          voteContract,
          votingStartAt: "2026-08-03T11:59:00.000Z",
          votingEndAt: "2026-08-03T13:00:00.000Z"
        }
      }
    });
    expect(contextReader.getVoteContext).toHaveBeenCalledWith(
      expect.objectContaining({ userId: ownerId }),
      {
        chainId: "tDVV",
        daoId,
        proposalId,
        votingItemId: proposalId,
        walletId,
        address: walletAddress,
        assertedVotingToken: "ELF",
        voteContract
      }
    );

    const replay = await prepareVote("idem-dao-vote-0001");
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(body);
    expect(contextReader.getVoteContext).toHaveBeenCalledTimes(1);

    voteContext = { ...voteContext, acceptedSymbol: "USDT" };
    const tokenMismatch = await prepareVote("idem-dao-token-mismatch");
    expect(tokenMismatch.statusCode).toBe(409);
    expect(tokenMismatch.json()).toMatchObject({ ok: false, error: { code: "DAO_VOTE_CONTEXT_UNAVAILABLE" } });

    voteContext = { ...tokenBallotContext(), address: address("J") };
    const ownerMismatch = await prepareVote("idem-dao-owner-context-mismatch");
    expect(ownerMismatch.statusCode).toBe(409);

    voteContext = { ...tokenBallotContext(), allowance: "9" };
    const insufficient = await prepareVote("idem-dao-allowance");
    expect(insufficient.statusCode).toBe(409);

    voteContext = tokenBallotContext();
    const secretMemo = await prepareVote("idem-dao-vote-secret", { memo: "Bearer abcdefghijklmnop" });
    expect(secretMemo.statusCode).toBe(400);
    expect(secretMemo.json()).toMatchObject({ ok: false, error: { code: "DAO_POLICY_DENIED" } });
  });

  it("applies UNIQUE_VOTE and without-lock TOKEN_BALLOT rules without synthetic allowance requirements", async () => {
    voteContext = {
      ...tokenBallotContext(),
      voteMechanism: "UNIQUE_VOTE",
      withoutLockToken: true,
      balance: undefined,
      allowance: undefined,
      allowanceSpender: undefined,
      votingPower: undefined
    };
    const wrongUniqueAmount = await prepareVote("idem-dao-unique-wrong", { voteAmount: "2" });
    expect(wrongUniqueAmount.statusCode).toBe(409);
    const unique = await prepareVote("idem-dao-unique", { voteAmount: "1" });
    expect(unique.statusCode, unique.body).toBe(200);
    expect(unique.json()).toMatchObject({
      preview: { summary: { voteMechanism: "UNIQUE_VOTE", voteAmount: "1" } }
    });

    voteContext = {
      ...tokenBallotContext(),
      withoutLockToken: true,
      allowance: undefined,
      allowanceSpender: undefined,
      balance: "10"
    };
    const withoutLock = await prepareVote("idem-dao-without-lock");
    expect(withoutLock.statusCode, withoutLock.body).toBe(200);

    voteContext = { ...voteContext, balance: "9" };
    const lowBalance = await prepareVote("idem-dao-without-lock-low");
    expect(lowBalance.statusCode).toBe(409);
  });

  it("rejects inactive or identity-mismatched vote context before simulation", async () => {
    voteContext = { ...tokenBallotContext(), votingStartAt: "2026-08-03T12:00:00.001Z" };
    const notStarted = await prepareVote("idem-dao-not-started");
    expect(notStarted.statusCode).toBe(409);

    voteContext = { ...tokenBallotContext(), votingEndAt: "2026-08-03T12:03:59.999Z" };
    const expiresAfterVote = await prepareVote("idem-dao-expiry-after-window");
    expect(expiresAfterVote.statusCode).toBe(409);

    voteContext = { ...tokenBallotContext(), proposalId: sha256("other-proposal") };
    const wrongProposal = await prepareVote("idem-dao-wrong-proposal");
    expect(wrongProposal.statusCode).toBe(409);
    expect(voteSimulationReader.simulateVote).not.toHaveBeenCalled();
  });

  it("keeps send prepareId-only and blocks cross-route, cross-owner, row-expiry tamper and boundary expiry", async () => {
    const proposal = (await prepareTransfer("idem-dao-send-proposal")).json() as Record<string, any>;
    const vote = (await prepareVote("idem-dao-send-vote")).json() as Record<string, any>;

    const extra = await app.inject({
      method: "POST",
      url: "/dao/proposals/send",
      payload: { prepareId: proposal.prepareId, targetContract: allowedTarget }
    });
    expect(extra.statusCode).toBe(400);

    const crossRoute = await app.inject({
      method: "POST",
      url: "/dao/proposals/send",
      payload: { prepareId: vote.prepareId }
    });
    expect(crossRoute.statusCode).toBe(400);
    expect(crossRoute.json()).toMatchObject({ ok: false, error: { code: "UNSUPPORTED_OPERATION" } });

    currentOwner = otherOwnerId;
    const crossOwner = await sendProposal(proposal.prepareId);
    expect(crossOwner.statusCode).toBe(404);
    const crossOwnerVote = await app.inject({
      method: "POST",
      url: "/dao/votes/send",
      payload: { prepareId: vote.prepareId }
    });
    expect(crossOwnerVote.statusCode).toBe(404);

    currentOwner = ownerId;
    await approve(proposal);
    tamperedRowExpiry = "2026-08-03T12:04:01.000Z";
    const tampered = await sendProposal(proposal.prepareId);
    expect(tampered.statusCode).toBe(409);
    expect(tampered.json()).toMatchObject({ ok: false, error: { code: "DAO_INTENT_INTEGRITY_ERROR" } });
    expect(sender.dispatch).not.toHaveBeenCalled();

    tamperedRowExpiry = undefined;
    now = new Date("2026-08-03T12:04:00.000Z");
    const expiredAtBoundary = await sendProposal(proposal.prepareId);
    expect(expiredAtBoundary.statusCode).toBe(409);
    expect(expiredAtBoundary.json()).toMatchObject({ ok: false, error: { code: "DAO_INTENT_EXPIRED" } });
    expect(sender.dispatch).not.toHaveBeenCalled();

    now = new Date("2026-08-03T12:03:59.999Z");
    const sent = await sendProposal(proposal.prepareId);
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toMatchObject({ prepareId: proposal.prepareId, status: "SENT" });
  });

  it.each(["SENT", "TX_PENDING", "CONFIRMED"] as const)(
    "returns persisted terminal %s state after expiry without re-reading context",
    async (terminalStatus) => {
      const vote = (await prepareVote(`idem-dao-terminal-${terminalStatus}`)).json() as Record<string, any>;
      await bundle.txIntentRepository.updateStatus(ownerId, vote.prepareId, {
        status: terminalStatus,
        txId: `tx-${terminalStatus}`,
        updatedAt: now
      });
      senderStatus = terminalStatus;
      now = new Date("2026-08-03T12:10:00.000Z");

      const response = await app.inject({
        method: "POST",
        url: "/dao/votes/send",
        payload: { prepareId: vote.prepareId }
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ prepareId: vote.prepareId, status: terminalStatus });
      expect(contextReader.getVoteContext).toHaveBeenCalledTimes(1);
      expect(voteSimulationReader.simulateVote).toHaveBeenCalledTimes(1);
    }
  );

  async function prepareTransfer(idempotencyKey: string, overrides: Record<string, unknown> = {}) {
    return await app.inject({
      method: "POST",
      url: "/dao/proposals/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey,
        entrypoint: "CreateTransferProposal",
        proposalBasicInfo: proposalBasicInfo(),
        symbol: "ELF",
        amount: "100000000",
        recipient,
        memo: "treasury grant",
        expiry: "2026-08-03T12:04:00.000Z",
        ...overrides
      }
    });
  }

  async function prepareGeneral(idempotencyKey: string, overrides: Record<string, unknown> = {}) {
    return await app.inject({
      method: "POST",
      url: "/dao/proposals/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey,
        entrypoint: "CreateProposal",
        proposalBasicInfo: proposalBasicInfo(),
        onChainProposalType: "GOVERNANCE",
        transaction: metadataTransaction(allowedTarget),
        token: sha256("proposal-token"),
        expiry: "2026-08-03T12:04:00.000Z",
        ...overrides
      }
    });
  }

  async function prepareVeto(idempotencyKey: string, overrides: Record<string, unknown> = {}) {
    return await app.inject({
      method: "POST",
      url: "/dao/proposals/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey,
        entrypoint: "CreateVetoProposal",
        proposalBasicInfo: proposalBasicInfo(),
        vetoProposalId: sha256("proposal-to-veto"),
        expiry: "2026-08-03T12:04:00.000Z",
        ...overrides
      }
    });
  }

  async function prepareVote(idempotencyKey: string, overrides: Record<string, unknown> = {}) {
    return await app.inject({
      method: "POST",
      url: "/dao/votes/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey,
        daoId,
        proposalId,
        votingItemId: proposalId,
        option: "APPROVE",
        voteAmount: "10",
        votingToken: "ELF",
        memo: "ship it",
        expiry: "2026-08-03T12:04:00.000Z",
        ...overrides
      }
    });
  }

  async function approve(intent: Record<string, any>) {
    await bundle.unitOfWork.decideApprovalAndIntent({
      ownerNyxUserId: ownerId,
      approvalId: intent.approvalId,
      decision: "APPROVE",
      decidedAt: now
    });
  }

  async function sendProposal(prepareId: string) {
    return await app.inject({ method: "POST", url: "/dao/proposals/send", payload: { prepareId } });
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
          signedDigest: "d".repeat(64),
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

function proposalBasicInfo() {
  return {
    daoId,
    proposalTitle: "Fund the SDK working group",
    proposalDescription: "https://forum.example/proposals/sdk-working-group",
    forumUrl: "https://forum.example/t/sdk-working-group",
    schemeAddress,
    voteSchemeId,
    activeTimePeriod: "3600",
    activeStartTime: "0",
    activeEndTime: "0"
  };
}

function metadataTransaction(target: string) {
  return {
    kind: "DAO_UPDATE_METADATA",
    toAddress: target,
    contractMethodName: "UpdateMetadata",
    params: {
      daoId,
      metadata: {
        logoUrl: "https://assets.example/dao.png",
        description: "A governed DAO",
        socialMedia: { Discord: "https://discord.gg/example" }
      }
    }
  };
}

function tokenBallotContext(): DaoVoteContext {
  return {
    chainId: "tDVV",
    daoId,
    proposalId,
    votingItemId: proposalId,
    address: walletAddress,
    acceptedSymbol: "ELF",
    tokenContract,
    decimals: 8,
    votingStartAt: "2026-08-03T11:59:00.000Z",
    votingEndAt: "2026-08-03T13:00:00.000Z",
    voteMechanism: "TOKEN_BALLOT",
    withoutLockToken: false,
    balance: "1000",
    allowance: "1000",
    allowanceSpender: voteContract,
    votingPower: "1000",
    canVote: true,
    hasVoted: false
  };
}

function createProtobufProposalCodec(
  getTreasuryContract: () => string,
  onPrepared: (prepared: DaoPreparedProposal) => void
): DaoProposalPreparationCodec {
  return {
    prepareProposal: vi.fn(async (input) => {
      const typed = input.typedRequest;
      let contractInput: DaoProposalContractInput;
      let packedBytes: Uint8Array;
      let executionTarget: string;
      let executionMethod: "Transfer" | "UpdateMetadata" | "VetoProposal";
      let innerParamsBase64: string | undefined;
      let innerParamsDigest: string | undefined;
      let decodedTypedParamsDigest: string | undefined;

      if (typed.entrypoint === "CreateTransferProposal") {
        contractInput = {
          proposalBasicInfo: typed.proposalBasicInfo,
          symbol: typed.symbol,
          amount: typed.amount,
          recipient: typed.recipient,
          ...(typed.memo === undefined ? {} : { memo: typed.memo })
        };
        packedBytes = protobufTypes.createTransferProposalInput.encode({
          proposalBasicInfo: proposalBasicInfoMessage(typed.proposalBasicInfo),
          symbol: typed.symbol,
          amount: typed.amount,
          recipient: addressMessage(typed.recipient),
          ...(typed.memo === undefined ? {} : { memo: typed.memo })
        }).finish();
        executionTarget = getTreasuryContract();
        executionMethod = "Transfer";
      } else if (typed.entrypoint === "CreateProposal") {
        const typedParams = typed.transaction.params;
        const metadata = typedParams.metadata as Record<string, any>;
        const innerBytes = protobufTypes.updateMetadataInput.encode({
          daoId: hashMessage(typedParams.daoId),
          metadata
        }).finish();
        innerParamsBase64 = Buffer.from(innerBytes).toString("base64");
        innerParamsDigest = hashBytes(innerBytes);
        const decoded = decodeUpdateMetadata(innerParamsBase64);
        decodedTypedParamsDigest = hashPublicFixture(decoded);
        contractInput = {
          proposalBasicInfo: typed.proposalBasicInfo,
          proposalType: typed.proposalTypeValue,
          transaction: {
            toAddress: typed.transaction.toAddress,
            contractMethodName: "UpdateMetadata",
            paramsBase64: innerParamsBase64
          },
          token: typed.token
        };
        packedBytes = protobufTypes.createProposalInput.encode({
          proposalBasicInfo: proposalBasicInfoMessage(typed.proposalBasicInfo),
          proposalType: typed.proposalTypeValue,
          transaction: {
            toAddress: addressMessage(typed.transaction.toAddress),
            contractMethodName: "UpdateMetadata",
            params: innerBytes
          },
          token: hashMessage(typed.token)
        }).finish();
        executionTarget = typed.transaction.toAddress;
        executionMethod = "UpdateMetadata";
      } else {
        contractInput = {
          proposalBasicInfo: typed.proposalBasicInfo,
          vetoProposalId: typed.vetoProposalId
        };
        packedBytes = protobufTypes.createVetoProposalInput.encode({
          proposalBasicInfo: proposalBasicInfoMessage(typed.proposalBasicInfo),
          vetoProposalId: hashMessage(typed.vetoProposalId)
        }).finish();
        executionTarget = input.proposalContract;
        executionMethod = "VetoProposal";
      }

      const packedInputBase64 = Buffer.from(packedBytes).toString("base64");
      const prepared: DaoPreparedProposal = {
        chainId: input.chainId,
        fromAddress: input.fromAddress,
        proposalContract: input.proposalContract,
        entrypoint: typed.entrypoint,
        methodName: typed.entrypoint,
        typedRequestDigest: input.typedRequestDigest,
        contractInput,
        contractInputDigest: hashPublicFixture(contractInput),
        packedInputBase64,
        packedInputDigest: hashBytes(packedBytes),
        executionTarget,
        executionMethod,
        ...(innerParamsBase64 === undefined ? {} : { innerParamsBase64 }),
        ...(innerParamsDigest === undefined ? {} : { innerParamsDigest }),
        ...(decodedTypedParamsDigest === undefined ? {} : { decodedTypedParamsDigest })
      };
      onPrepared(prepared);
      return prepared;
    }),
    decodeProposalInput: vi.fn(async (input) => ({
      chainId: input.chainId,
      proposalContract: input.proposalContract,
      entrypoint: input.entrypoint,
      methodName: input.entrypoint,
      packedInputBase64: input.packedInputBase64,
      contractInput: decodeProposalContractInput(input.entrypoint, input.packedInputBase64)
    })),
    decodeUpdateMetadataParams: vi.fn(async (input) => {
      const typedParams = decodeUpdateMetadata(input.paramsBase64);
      return {
        chainId: input.chainId,
        paramsBase64: input.paramsBase64,
        typedParams,
        typedParamsDigest: hashPublicFixture(typedParams)
      };
    })
  };
}

function createDaoProtobufTypes() {
  const root = aelfSdk.pbjs.Root.fromJSON({
    nested: {
      Hash: { fields: { value: { type: "bytes", id: 1 } } },
      Address: { fields: { value: { type: "bytes", id: 1 } } },
      Metadata: {
        fields: {
          name: { type: "string", id: 1 },
          logoUrl: { type: "string", id: 2 },
          description: { type: "string", id: 3 },
          socialMedia: { keyType: "string", type: "string", id: 4 }
        }
      },
      UpdateMetadataInput: {
        fields: {
          daoId: { type: "Hash", id: 1 },
          metadata: { type: "Metadata", id: 2 }
        }
      },
      ProposalBasicInfo: {
        fields: {
          daoId: { type: "Hash", id: 1 },
          proposalTitle: { type: "string", id: 2 },
          proposalDescription: { type: "string", id: 3 },
          forumUrl: { type: "string", id: 4 },
          schemeAddress: { type: "Address", id: 5 },
          voteSchemeId: { type: "Hash", id: 6 },
          activeTimePeriod: { type: "int64", id: 7 },
          activeStartTime: { type: "int64", id: 8 },
          activeEndTime: { type: "int64", id: 9 }
        }
      },
      ExecuteTransaction: {
        fields: {
          contractMethodName: { type: "string", id: 1 },
          toAddress: { type: "Address", id: 2 },
          params: { type: "bytes", id: 3 }
        }
      },
      CreateProposalInput: {
        fields: {
          proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 },
          proposalType: { type: "int32", id: 2 },
          transaction: { type: "ExecuteTransaction", id: 3 },
          token: { type: "Hash", id: 4 }
        }
      },
      CreateTransferProposalInput: {
        fields: {
          proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 },
          symbol: { type: "string", id: 2 },
          amount: { type: "int64", id: 3 },
          recipient: { type: "Address", id: 4 },
          memo: { type: "string", id: 5 }
        }
      },
      CreateVetoProposalInput: {
        fields: {
          proposalBasicInfo: { type: "ProposalBasicInfo", id: 1 },
          vetoProposalId: { type: "Hash", id: 2 }
        }
      }
    }
  });
  return {
    updateMetadataInput: root.lookupType("UpdateMetadataInput"),
    executeTransaction: root.lookupType("ExecuteTransaction"),
    createProposalInput: root.lookupType("CreateProposalInput"),
    createTransferProposalInput: root.lookupType("CreateTransferProposalInput"),
    createVetoProposalInput: root.lookupType("CreateVetoProposalInput")
  };
}

function proposalBasicInfoMessage(info: ReturnType<typeof proposalBasicInfo>) {
  return {
    daoId: hashMessage(info.daoId),
    proposalTitle: info.proposalTitle,
    proposalDescription: info.proposalDescription,
    forumUrl: info.forumUrl,
    schemeAddress: addressMessage(info.schemeAddress),
    voteSchemeId: hashMessage(info.voteSchemeId),
    activeTimePeriod: info.activeTimePeriod,
    activeStartTime: info.activeStartTime,
    activeEndTime: info.activeEndTime
  };
}

function decodeProposalContractInput(
  entrypoint: DaoDecodedProposalInput["entrypoint"],
  packedInputBase64: string
): PublicJsonObject {
  const bytes = Buffer.from(packedInputBase64, "base64");
  if (entrypoint === "CreateTransferProposal") {
    const decoded = protobufTypes.createTransferProposalInput.decode(bytes) as any;
    return {
      proposalBasicInfo: decodeProposalBasicInfo(decoded.proposalBasicInfo),
      symbol: decoded.symbol,
      amount: int64String(decoded.amount),
      recipient: decodeAddressMessage(decoded.recipient),
      ...(decoded.memo === "" ? {} : { memo: decoded.memo })
    };
  }
  if (entrypoint === "CreateProposal") {
    const decoded = protobufTypes.createProposalInput.decode(bytes) as any;
    return {
      proposalBasicInfo: decodeProposalBasicInfo(decoded.proposalBasicInfo),
      proposalType: decoded.proposalType,
      transaction: {
        toAddress: decodeAddressMessage(decoded.transaction.toAddress),
        contractMethodName: decoded.transaction.contractMethodName,
        paramsBase64: Buffer.from(decoded.transaction.params).toString("base64")
      },
      token: decodeHashMessage(decoded.token)
    };
  }
  const decoded = protobufTypes.createVetoProposalInput.decode(bytes) as any;
  return {
    proposalBasicInfo: decodeProposalBasicInfo(decoded.proposalBasicInfo),
    vetoProposalId: decodeHashMessage(decoded.vetoProposalId)
  };
}

function decodeProposalBasicInfo(value: any): DaoProposalBasicInfo {
  return {
    daoId: decodeHashMessage(value.daoId),
    proposalTitle: value.proposalTitle,
    proposalDescription: value.proposalDescription,
    ...(value.forumUrl === "" ? {} : { forumUrl: value.forumUrl }),
    schemeAddress: decodeAddressMessage(value.schemeAddress),
    voteSchemeId: decodeHashMessage(value.voteSchemeId),
    activeTimePeriod: int64String(value.activeTimePeriod),
    activeStartTime: int64String(value.activeStartTime),
    activeEndTime: int64String(value.activeEndTime)
  };
}

function decodeHashMessage(value: any): string {
  return Buffer.from(value.value).toString("hex");
}

function decodeAddressMessage(value: any): string {
  return Buffer.from(value.value).toString("utf8");
}

function int64String(value: unknown): string {
  return String(value);
}

function hashMessage(value: string) {
  return { value: Buffer.from(value, "hex") };
}

function addressMessage(value: string) {
  return { value: Buffer.from(value, "utf8") };
}

function decodeUpdateMetadata(paramsBase64: string): DaoDecodedUpdateMetadataParams["typedParams"] {
  const decoded = protobufTypes.updateMetadataInput.decode(Buffer.from(paramsBase64, "base64")) as any;
  return {
    daoId: Buffer.from(decoded.daoId.value).toString("hex"),
    metadata: {
      name: decoded.metadata.name,
      logoUrl: decoded.metadata.logoUrl,
      description: decoded.metadata.description,
      socialMedia: { ...decoded.metadata.socialMedia }
    }
  };
}

function hashPublicFixture(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function daoConfig(): TomorrowDaoProviderConfig {
  return {
    enabled: true,
    apiBaseUrl: "https://dao.test",
    authBaseUrl: "https://dao-auth.test",
    proposalTtlMs: 300_000,
    timeoutMs: 1_000,
    circuitFailureThreshold: 2,
    circuitOpenMs: 1_000,
    proposalTargetAllowlist: [allowedTarget],
    maxVoteAmount: "9223372036854775807",
    chains: {
      AELF: { writeEnabled: false },
      tDVV: {
        writeEnabled: true,
        contracts: { dao: daoContract, proposal: proposalContract, vote: voteContract }
      }
    }
  };
}
