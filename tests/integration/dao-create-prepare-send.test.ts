import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashDaoContractSet,
  type DaoContractSet,
  type DaoCreateCodec
} from "../../src/adapters/dao-create-codec.js";
import type { DaoFixtureReader } from "../../src/adapters/dao-fixture-reader.js";
import type { TomorrowDaoProviderConfig } from "../../src/config/domain-providers.js";
import type { RepositoryBundle, StorageBackendConfig } from "../../src/db/client.js";
import { bootstrapRepositoryBundle } from "../../src/db/migrate.js";
import { canonicalizePublicJson, type PublicJsonObject } from "../../src/domain/domain-intent.js";
import { registerErrorHandler } from "../../src/plugins/error-handler.js";
import { registerTracePlugin } from "../../src/plugins/trace.js";
import { registerDaoWriteRoutes } from "../../src/routes/dao-write.js";
import { DaoWriteService, type DaoIntentSender } from "../../src/services/dao-write-service.js";
import { DomainIntentService } from "../../src/services/domain-intent-service.js";

const descriptorHash = createHash("sha256").update("current-dao-descriptor").digest("hex");
const expiresAt = "2030-01-01T00:05:00.000Z";

const preparePayload = {
  walletId: "seller-wallet",
  chainId: "tDVV",
  name: "Nyx Governance Test DAO",
  description: "Disposable Gateway governance fixture",
  governanceToken: "NYXGOV",
  governanceMechanism: "REFERENDUM",
  voteMechanism: "TOKEN_BALLOT",
  thresholdPolicy: {
    kind: "ONE_TOKEN_TEST",
    proposalTokenAmount: "100000000",
    voteTokenAmount: "100000000"
  },
  isTreasuryNeeded: false,
  isNetworkDao: false,
  descriptorHash,
  expiresAt,
  idempotencyKey: "fixture-dao-create-v1"
} as const;

describe("governed DAO organization create routes", () => {
  let app: FastifyInstance;
  const prepareOrganization = vi.fn(async () => ({
    prepareId: "prep-dao-create",
    approvalId: "appr-dao-create",
    status: "PENDING_APPROVAL",
    operation: "DAO_CREATE",
    chainId: "tDVV",
    from: "ELF_SELLER_tDVV",
    to: "ELF_DAO_tDVV",
    riskLevel: "HIGH",
    approvalRequired: true,
    approvalUrl: "http://gateway.test/approvals/appr-dao-create",
    expiresAt,
    preview: {
      operation: "DAO_CREATE",
      chainId: "tDVV",
      stage: "TARGET",
      summary: {
        workflowStage: "TARGET",
        creator: "ELF_SELLER_tDVV",
        daoName: "Nyx Governance Test DAO",
        governanceToken: "NYXGOV",
        governanceMechanism: "REFERENDUM",
        voteMechanism: "TOKEN_BALLOT",
        proposalTokenAmount: "100000000",
        voteTokenAmount: "100000000",
        daoContract: "ELF_DAO_tDVV",
        descriptorHash,
        contractSetHash: "c".repeat(64),
        expiry: expiresAt
      },
      payloadHash: "a".repeat(64),
      providerDigest: "b".repeat(64),
      riskLevel: "HIGH",
      expiresAt
    }
  }));
  const sendOrganization = vi.fn(async (_identity, input: { prepareId: string }) => ({
    prepareId: input.prepareId,
    txId: "d".repeat(64),
    status: "SENT",
    chainId: "tDVV"
  }));

  beforeEach(async () => {
    prepareOrganization.mockClear();
    sendOrganization.mockClear();
    app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
    await registerTracePlugin(app);
    registerErrorHandler(app);
    app.decorateRequest("identity");
    app.addHook("onRequest", async (request) => {
      request.identity = {
        userId: "nyx-owner",
        scopes: ["aelf:gateway"],
        roles: [],
        isAdmin: false,
        hasIdentityToken: true,
        hasDelegationToken: true
      };
    });
    await registerDaoWriteRoutes(app, {
      prepareOrganization,
      sendOrganization,
      prepareProposal: vi.fn(),
      sendProposal: vi.fn(),
      prepareVote: vi.fn(),
      sendVote: vi.fn()
    } as unknown as DaoWriteService);
  });

  afterEach(async () => {
    await app.close();
  });

  it("prepares the reviewed ONE_TOKEN_TEST DAO policy through the typed route", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: preparePayload
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      operation: "DAO_CREATE",
      status: "PENDING_APPROVAL",
      preview: {
        summary: {
          governanceMechanism: "REFERENDUM",
          voteMechanism: "TOKEN_BALLOT",
          proposalTokenAmount: "100000000",
          voteTokenAmount: "100000000"
        }
      }
    });
    expect(prepareOrganization).toHaveBeenCalledOnce();
  });

  it("accepts only prepareId on organization send", async () => {
    const replacement = await app.inject({
      method: "POST",
      url: "/dao/organizations/send",
      payload: { prepareId: "prep-dao-create", governanceToken: "ATTACKER" }
    });

    expect(replacement.statusCode, replacement.body).toBe(400);
    expect(sendOrganization).not.toHaveBeenCalled();

    const accepted = await app.inject({
      method: "POST",
      url: "/dao/organizations/send",
      payload: { prepareId: "prep-dao-create" }
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json()).toMatchObject({
      prepareId: "prep-dao-create",
      status: "SENT",
      chainId: "tDVV"
    });
    expect(sendOrganization).toHaveBeenCalledOnce();
  });
});

const ownerId = "nyx-dao-create-owner";
const otherOwnerId = "nyx-dao-create-other";
const walletId = "wallet-dao-create";
const address = (character: string) => `ELF_${character.repeat(48)}_tDVV`;
const sellerAddress = address("A");
const daoContract = address("B");
const proposalContract = address("C");
const voteContract = address("D");
const tokenContract = address("E");
const createNow = new Date("2026-08-14T04:00:00.000Z");
const createExpiresAt = "2026-08-14T04:05:00.000Z";
const realPreparePayload = { ...preparePayload, walletId, expiresAt: createExpiresAt };

describe("governed DAO create persistence boundary", () => {
  let app: FastifyInstance;
  let bundle: RepositoryBundle;
  let tempDir: string;
  let currentOwner: string;
  let createCodec: DaoCreateCodec;
  let fixtureReader: DaoFixtureReader;
  let sender: DaoIntentSender;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-gateway-dao-create-"));
    const storageConfig: StorageBackendConfig = {
      backend: "sqlite",
      sqlite: { filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000, readonly: false }
    };
    bundle = await bootstrapRepositoryBundle({ storageConfig });
    await bundle.walletRepository.create({
      id: walletId,
      ownerNyxUserId: ownerId,
      walletType: "EOA",
      label: "Governed DAO seller",
      baseAddress: "A".repeat(48),
      aelfAddress: `ELF_${"A".repeat(48)}_AELF`,
      tdvvAddress: sellerAddress,
      storageRef: "test-eoa://dao-create",
      active: true,
      createdAt: createNow
    });
    currentOwner = ownerId;
    createCodec = controlledCreateCodec();
    fixtureReader = controlledFixtureReader();
    sender = {
      dispatch: vi.fn(async (_owner, prepareId) => ({
        prepareId,
        chainId: "tDVV" as const,
        status: "SENT" as const,
        txId: "a".repeat(64)
      }))
    };
    app = await buildCreateApp({ bundle, createCodec, fixtureReader, sender, owner: () => currentOwner });
  });

  afterEach(async () => {
    await app.close();
    await bundle.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("persists one immutable LOCAL-approved target and replays it without provider work", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: realPreparePayload
    });
    expect(first.statusCode, first.body).toBe(200);
    const body = first.json() as Record<string, any>;
    expect(body).toMatchObject({
      operation: "DAO_CREATE",
      status: "PENDING_APPROVAL",
      chainId: "tDVV",
      from: sellerAddress,
      to: daoContract,
      preview: {
        summary: {
          workflowStage: "TARGET",
          creator: sellerAddress,
          daoName: "Nyx Governance Test DAO",
          governanceToken: "NYXGOV",
          governanceMechanism: "REFERENDUM",
          voteMechanism: "TOKEN_BALLOT",
          proposalTokenAmount: "100000000",
          voteTokenAmount: "100000000",
          daoContract,
          descriptorHash,
          contractSetHash: hashDaoContractSet(contractSet()),
          expiry: createExpiresAt
        }
      }
    });

    const intent = await bundle.txIntentRepository.getByOwner(ownerId, body.prepareId);
    expect(intent).toMatchObject({
      operation: "DAO_CREATE",
      domainKind: "DAO_CREATE",
      workflowStage: "TARGET",
      chainId: "tDVV",
      status: "PENDING_APPROVAL"
    });
    expect(intent?.workflowId).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.parse(intent?.domainPayloadJson ?? "{}")).toEqual({
      contract: daoContract,
      method: "CreateDAO",
      contractInput: createContractInput(),
      typedRequestDigest: hashPublic(createContractInput()),
      packedInputDigest: hashBytes(Buffer.from(canonicalizePublicJson(createContractInput()), "utf8"))
    });
    await expect(bundle.approvalEventRepository.getById(body.approvalId)).resolves.toMatchObject({
      provider: "LOCAL",
      channel: "LOCAL",
      txIntentId: body.prepareId
    });
    expect(JSON.stringify({ body, intent })).not.toMatch(/privateKey|mnemonic|signedTransaction|packedInputBase64/u);

    const replay = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: realPreparePayload
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(body);
    expect(createCodec.prepareCreate).toHaveBeenCalledTimes(1);
    expect(fixtureReader.getGovernanceTokenFixture).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["wrong token", { governanceToken: "ATTACKER" }, "DAO_FIXTURE_DRIFT", "reject-wrong-token"],
    ["stale descriptor", { descriptorHash: "f".repeat(64) }, "DAO_DESCRIPTOR_DRIFT", "reject-stale-descriptor"],
    ["expired request", { expiresAt: "2026-08-14T03:59:59.000Z" }, "DAO_POLICY_DENIED", "reject-expired"]
  ])("rejects %s before persistence", async (_label, change, code, idempotencyKey) => {
    const response = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: { ...realPreparePayload, ...change, idempotencyKey }
    });
    expect(response.statusCode, response.body).toBeGreaterThanOrEqual(400);
    expect(response.json()).toMatchObject({ error: { code } });
    await expect(bundle.txIntentRepository.findByIdempotencyKey(ownerId, idempotencyKey))
      .resolves.toBeUndefined();
  });

  it("enforces owner-bound prepare/send and prepareId-only dispatch", async () => {
    currentOwner = otherOwnerId;
    const deniedPrepare = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: { ...realPreparePayload, idempotencyKey: "other-owner" }
    });
    expect(deniedPrepare.statusCode, deniedPrepare.body).toBe(404);

    currentOwner = ownerId;
    const prepared = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: { ...realPreparePayload, idempotencyKey: "send-owner-bound" }
    });
    const prepareId = prepared.json().prepareId as string;
    const replacement = await app.inject({
      method: "POST",
      url: "/dao/organizations/send",
      payload: { prepareId, governanceToken: "ATTACKER" }
    });
    expect(replacement.statusCode, replacement.body).toBe(400);

    currentOwner = otherOwnerId;
    const deniedSend = await app.inject({
      method: "POST",
      url: "/dao/organizations/send",
      payload: { prepareId }
    });
    expect(deniedSend.statusCode, deniedSend.body).toBe(404);
    expect(sender.dispatch).not.toHaveBeenCalled();

    currentOwner = ownerId;
    const sent = await app.inject({
      method: "POST",
      url: "/dao/organizations/send",
      payload: { prepareId }
    });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json()).toMatchObject({ prepareId, status: "SENT", txId: "a".repeat(64) });
    expect(sender.dispatch).toHaveBeenCalledOnce();
  });

  it("converges concurrent duplicate prepare requests onto one durable target", async () => {
    const payload = { ...realPreparePayload, idempotencyKey: "concurrent-dao-create" };
    const responses = await Promise.all([
      app.inject({ method: "POST", url: "/dao/organizations/prepare", payload }),
      app.inject({ method: "POST", url: "/dao/organizations/prepare", payload })
    ]);
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    const [first, second] = responses.map((response) => response.json());
    expect(second.prepareId).toBe(first.prepareId);
    expect(second.approvalId).toBe(first.approvalId);
    await expect(bundle.txIntentRepository.findByIdempotencyKey(ownerId, payload.idempotencyKey))
      .resolves.toMatchObject({ id: first.prepareId, approvalId: first.approvalId });
  });

  it("does not accept provider-only confirmation when public DAO readback is unresolved", async () => {
    sender.dispatch = vi.fn(async (_owner, prepareId) => ({
      prepareId,
      chainId: "tDVV" as const,
      status: "CONFIRMED" as const,
      txId: "b".repeat(64)
    }));
    vi.mocked(fixtureReader.resolveConfirmedCreate).mockRejectedValueOnce(
      Object.assign(new Error("unconfirmed"), { code: "DAO_FIXTURE_UNCONFIRMED" })
    );
    await app.close();
    app = await buildCreateApp({ bundle, createCodec, fixtureReader, sender, owner: () => currentOwner });
    const prepared = await app.inject({
      method: "POST",
      url: "/dao/organizations/prepare",
      payload: { ...realPreparePayload, idempotencyKey: "provider-only-confirmation" }
    });
    const response = await app.inject({
      method: "POST",
      url: "/dao/organizations/send",
      payload: { prepareId: prepared.json().prepareId }
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: "DAO_FIXTURE_UNCONFIRMED", retriable: true } });
    expect(fixtureReader.resolveConfirmedCreate).toHaveBeenCalledOnce();
  });

  it("requires a confirmed fixture for the harmless proposal and exact vote", async () => {
    vi.mocked(fixtureReader.getDaoFixture).mockRejectedValue(
      Object.assign(new Error("not confirmed"), { code: "DAO_FIXTURE_UNCONFIRMED" })
    );
    const daoId = "1".repeat(64);
    const voteSchemeId = "2".repeat(64);
    const proposalToken = "3".repeat(64);
    const proposal = await app.inject({
      method: "POST",
      url: "/dao/proposals/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey: "fixture-proposal-unconfirmed",
        entrypoint: "CreateProposal",
        proposalBasicInfo: {
          daoId,
          proposalTitle: "Start Gateway Governance Test",
          proposalDescription: "Disposable metadata update",
          schemeAddress: proposalContract,
          voteSchemeId,
          activeTimePeriod: "3600",
          activeStartTime: "0",
          activeEndTime: "0"
        },
        onChainProposalType: "GOVERNANCE",
        transaction: {
          kind: "DAO_UPDATE_METADATA",
          toAddress: daoContract,
          contractMethodName: "UpdateMetadata",
          params: {
            daoId,
            metadata: { logoUrl: "", description: "Gateway fixture active", socialMedia: {} }
          }
        },
        token: proposalToken,
        expiry: createExpiresAt
      }
    });
    expect(proposal.statusCode, proposal.body).toBe(409);
    expect(proposal.json()).toMatchObject({ error: { code: "DAO_FIXTURE_UNCONFIRMED" } });

    const vote = await app.inject({
      method: "POST",
      url: "/dao/votes/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey: "fixture-vote-unconfirmed",
        daoId,
        proposalId: voteSchemeId,
        votingItemId: voteSchemeId,
        option: "APPROVE",
        voteAmount: "100000000",
        votingToken: "NYXGOV",
        expiry: createExpiresAt
      }
    });
    expect(vote.statusCode, vote.body).toBe(409);
    expect(vote.json()).toMatchObject({ error: { code: "DAO_FIXTURE_UNCONFIRMED" } });
    expect(fixtureReader.getDaoFixture).toHaveBeenCalledTimes(2);
  });

  it("rejects transfer proposals before consulting the confirmed fixture", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/dao/proposals/prepare",
      payload: {
        walletId,
        chainId: "tDVV",
        idempotencyKey: "fixture-transfer-denied",
        entrypoint: "CreateTransferProposal",
        proposalBasicInfo: {
          daoId: "1".repeat(64),
          proposalTitle: "Start Gateway Governance Test",
          proposalDescription: "Forbidden transfer",
          schemeAddress: proposalContract,
          voteSchemeId: "2".repeat(64),
          activeTimePeriod: "3600",
          activeStartTime: "0",
          activeEndTime: "0"
        },
        symbol: "ELF",
        amount: "1",
        recipient: sellerAddress,
        expiry: createExpiresAt
      }
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: "DAO_FIXTURE_POLICY_DENIED" } });
    expect(fixtureReader.getDaoFixture).not.toHaveBeenCalled();
  });
});

async function buildCreateApp(input: {
  bundle: RepositoryBundle;
  createCodec: DaoCreateCodec;
  fixtureReader: DaoFixtureReader;
  sender: DaoIntentSender;
  owner: () => string;
}): Promise<FastifyInstance> {
  const service = new DaoWriteService({
    config: createDaoConfig(),
    domainIntentService: new DomainIntentService(input.bundle.unitOfWork, { now: () => createNow }),
    txIntentRepository: input.bundle.txIntentRepository,
    walletRepository: input.bundle.walletRepository,
    contextReader: { getVoteContext: vi.fn() },
    proposalCodec: {
      prepareProposal: vi.fn(),
      decodeProposalInput: vi.fn(),
      decodeUpdateMetadataParams: vi.fn()
    },
    voteSimulationReader: { simulateVote: vi.fn() },
    sender: input.sender,
    fixtureCapability: {
      mode: "REQUIRED",
      createCodec: input.createCodec,
      fixtureReader: input.fixtureReader,
      config: { daoCreateWriteEnabled: true }
    }
  }, { now: () => createNow, approvalBaseUrl: "http://gateway.test" });
  const app = fastify({ logger: false, ajv: { customOptions: { removeAdditional: false } } });
  await registerTracePlugin(app);
  registerErrorHandler(app);
  app.decorateRequest("identity");
  app.addHook("onRequest", async (request) => {
    request.identity = {
      userId: input.owner(),
      scopes: ["aelf:gateway"],
      roles: [],
      isAdmin: false,
      hasIdentityToken: true,
      hasDelegationToken: true
    };
  });
  await registerDaoWriteRoutes(app, service);
  return app;
}

function createDaoConfig(): TomorrowDaoProviderConfig {
  return {
    enabled: true,
    timeoutMs: 1_000,
    circuitFailureThreshold: 1,
    circuitOpenMs: 1_000,
    proposalTtlMs: 10 * 60_000,
    proposalTargetAllowlist: [daoContract],
    maxVoteAmount: "100000000",
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: true, contracts: contractSet() }
    }
  };
}

function contractSet(): DaoContractSet {
  return { dao: daoContract, proposal: proposalContract, vote: voteContract };
}

function controlledCreateCodec(): DaoCreateCodec {
  return {
    prepareCreate: vi.fn(async (input) => {
      if (input.policy.descriptorHash !== descriptorHash) {
        throw Object.assign(new Error("stale descriptor"), { code: "DAO_DESCRIPTOR_DRIFT" });
      }
      const contractInput = createContractInput();
      const packed = Buffer.from(canonicalizePublicJson(contractInput), "utf8");
      return {
        chainId: "tDVV" as const,
        contractAddress: daoContract,
        methodName: "CreateDAO" as const,
        contractInput,
        typedRequestDigest: hashPublic(contractInput),
        packedInputBase64: packed.toString("base64"),
        packedInputDigest: hashBytes(packed),
        descriptorHash,
        contractSetHash: hashDaoContractSet(contractSet()),
        policyProjection: {
          creator: input.creator,
          governanceMechanism: "REFERENDUM" as const,
          voteMechanism: "TOKEN_BALLOT" as const,
          proposalTokenAmount: "100000000",
          voteTokenAmount: "100000000"
        }
      };
    })
  };
}

function controlledFixtureReader(): DaoFixtureReader {
  const governanceFixture = {
    confirmed: true,
    chainId: "tDVV" as const,
    symbol: "NYXGOV",
    decimals: 8,
    owner: sellerAddress,
    issuer: sellerAddress,
    balanceRaw: "100000000",
    tokenContract,
    observedAt: createNow.toISOString()
  };
  return {
    getGovernanceTokenFixture: vi.fn(async (input) => {
      if (input.creator !== sellerAddress || input.symbol !== "NYXGOV") {
        throw Object.assign(new Error("fixture drift"), { code: "DAO_FIXTURE_DRIFT" });
      }
      return governanceFixture;
    }),
    getDaoFixture: vi.fn(),
    resolveConfirmedCreate: vi.fn(async (input) => ({
      confirmed: true,
      chainId: "tDVV" as const,
      daoId: "d".repeat(64),
      creator: input.creator,
      governanceToken: input.governanceToken,
      governanceMechanism: "REFERENDUM" as const,
      voteMechanism: "TOKEN_BALLOT" as const,
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000",
      proposalSchemeAddress: proposalContract,
      voteSchemeId: "e".repeat(64),
      proposalToken: "f".repeat(64),
      contracts: contractSet(),
      descriptorHash,
      observedAt: createNow.toISOString()
    }))
  };
}

function createContractInput(): PublicJsonObject {
  return {
    metadata: {
      name: "Nyx Governance Test DAO",
      logoUrl: "",
      description: "Disposable Gateway governance fixture",
      socialMedia: {}
    },
    governanceToken: "NYXGOV",
    governanceMechanism: 0,
    members: [sellerAddress],
    governanceSchemeThreshold: { voteMechanism: 1, voteTokenAmount: "100000000" },
    highCouncilInput: {},
    isTreasuryNeeded: false,
    files: [],
    isNetworkDao: false,
    proposalThreshold: { proposalTokenAmount: "100000000" }
  };
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}
