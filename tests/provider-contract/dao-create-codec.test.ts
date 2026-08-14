import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  DescriptorBoundDaoCreateCodec,
  hashDaoContractSet,
  type DaoCreateDescriptorBinding,
  type DaoCreateDescriptorSnapshot,
  type DaoCreatePolicyProjection
} from "../../src/adapters/dao-create-codec.js";
import {
  BoundedDaoFixtureReader,
  type DaoFixtureSource
} from "../../src/adapters/dao-fixture-reader.js";
import { canonicalizePublicJson, type PublicJsonObject } from "../../src/domain/domain-intent.js";
import type { DaoCreatePolicyInput } from "../../src/domain/dao-operation.js";

const creator = "ELF_SELLER_tDVV";
const contracts = {
  dao: "ELF_DAO_tDVV",
  proposal: "ELF_PROPOSAL_tDVV",
  vote: "ELF_VOTE_tDVV"
} as const;
const descriptorBytes = Buffer.from("controlled CreateDAOInput descriptor v1", "utf8");
const descriptorHash = createHash("sha256").update(descriptorBytes).digest("hex");
const descriptor: DaoCreateDescriptorSnapshot = {
  chainId: "tDVV",
  contractAddress: contracts.dao,
  contracts,
  methodName: "CreateDAO",
  inputType: "CreateDAOInput",
  descriptorBase64: descriptorBytes.toString("base64"),
  descriptorHash,
  contractSetHash: hashDaoContractSet(contracts)
};
const policy = {
  chainId: "tDVV" as const,
  name: "Nyx Governance Test DAO",
  description: "Disposable Gateway governance fixture",
  governanceToken: "NYXGOV",
  governanceMechanism: "REFERENDUM" as const,
  voteMechanism: "TOKEN_BALLOT" as const,
  thresholdPolicy: {
    kind: "ONE_TOKEN_TEST" as const,
    proposalTokenAmount: "100000000",
    voteTokenAmount: "100000000"
  },
  isTreasuryNeeded: false,
  isNetworkDao: false,
  descriptorHash,
  expiresAt: "2030-01-01T00:05:00.000Z"
} as const satisfies DaoCreatePolicyInput;

describe("descriptor-bound DAO create codec", () => {
  it("maps ONE_TOKEN_TEST through the current descriptor and proves an exact round trip", async () => {
    const binding = controlledBinding();
    const codec = new DescriptorBoundDaoCreateCodec({
      resolveCurrent: vi.fn(async () => ({ descriptor, binding }))
    });

    const prepared = await codec.prepareCreate({ policy, creator, contracts });

    expect(prepared).toMatchObject({
      chainId: "tDVV",
      contractAddress: contracts.dao,
      methodName: "CreateDAO",
      descriptorHash,
      contractSetHash: hashDaoContractSet(contracts),
      policyProjection: {
        creator,
        governanceMechanism: "REFERENDUM",
        voteMechanism: "TOKEN_BALLOT",
        proposalTokenAmount: "100000000",
        voteTokenAmount: "100000000"
      }
    });
    expect(prepared.typedRequestDigest).toBe(hashPublic(prepared.contractInput));
    expect(prepared.packedInputDigest).toBe(
      createHash("sha256").update(Buffer.from(prepared.packedInputBase64, "base64")).digest("hex")
    );
    expect(binding.encodeCreateDaoInput).toHaveBeenCalledOnce();
    expect(binding.decodeCreateDaoInput).toHaveBeenCalledOnce();
  });

  it("fails closed on a stale descriptor assertion before encoding", async () => {
    const binding = controlledBinding();
    const codec = new DescriptorBoundDaoCreateCodec({
      resolveCurrent: vi.fn(async () => ({ descriptor, binding }))
    });

    await expect(
      codec.prepareCreate({ policy: { ...policy, descriptorHash: "f".repeat(64) }, creator, contracts })
    ).rejects.toMatchObject({ code: "DAO_DESCRIPTOR_DRIFT" });
    expect(binding.encodeCreateDaoInput).not.toHaveBeenCalled();
  });

  it("rejects descriptor, threshold proof, and decoded payload drift", async () => {
    const invalidDescriptor = { ...descriptor, descriptorHash: "e".repeat(64) };
    await expect(
      new DescriptorBoundDaoCreateCodec({
        resolveCurrent: vi.fn(async () => ({ descriptor: invalidDescriptor, binding: controlledBinding() }))
      }).prepareCreate({ policy: { ...policy, descriptorHash: invalidDescriptor.descriptorHash }, creator, contracts })
    ).rejects.toMatchObject({ code: "DAO_DESCRIPTOR_INVALID" });

    const thresholdDrift = controlledBinding({ voteTokenAmount: "1" });
    await expect(
      new DescriptorBoundDaoCreateCodec({
        resolveCurrent: vi.fn(async () => ({ descriptor, binding: thresholdDrift }))
      }).prepareCreate({ policy, creator, contracts })
    ).rejects.toMatchObject({ code: "DAO_DESCRIPTOR_INVALID" });

    const decodeDrift = controlledBinding();
    vi.mocked(decodeDrift.decodeCreateDaoInput).mockResolvedValueOnce({ attacker: true });
    await expect(
      new DescriptorBoundDaoCreateCodec({
        resolveCurrent: vi.fn(async () => ({ descriptor, binding: decodeDrift }))
      }).prepareCreate({ policy, creator, contracts })
    ).rejects.toMatchObject({ code: "DAO_DESCRIPTOR_INVALID" });
  });
});

describe("bounded DAO fixture public-node reader", () => {
  it("requires a confirmed 8-decimal same-owner governance Token", async () => {
    const source = controlledFixtureSource();
    const reader = new BoundedDaoFixtureReader(source, { timeoutMs: 100 });

    await expect(reader.getGovernanceTokenFixture({
      chainId: "tDVV",
      creator,
      symbol: "NYXGOV"
    })).resolves.toMatchObject({
      confirmed: true,
      symbol: "NYXGOV",
      decimals: 8,
      owner: creator,
      balanceRaw: "100000000"
    });

    vi.mocked(source.readGovernanceToken).mockResolvedValueOnce({
      ...(await source.readGovernanceToken({ chainId: "tDVV", creator, symbol: "NYXGOV" })),
      confirmed: false
    });
    await expect(reader.getGovernanceTokenFixture({
      chainId: "tDVV",
      creator,
      symbol: "NYXGOV"
    })).rejects.toMatchObject({ code: "DAO_FIXTURE_UNCONFIRMED" });
  });

  it("accepts one configured DAOCreated log only after exact state reread", async () => {
    const source = controlledFixtureSource();
    const reader = new BoundedDaoFixtureReader(source, { timeoutMs: 100 });
    const fixture = await reader.resolveConfirmedCreate({
      chainId: "tDVV",
      txId: "a".repeat(64),
      creator,
      governanceToken: "NYXGOV",
      governanceMechanism: "REFERENDUM",
      voteMechanism: "TOKEN_BALLOT",
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000",
      contracts,
      descriptorHash
    });

    expect(fixture).toMatchObject({
      confirmed: true,
      daoId: "d".repeat(64),
      creator,
      governanceToken: "NYXGOV",
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000"
    });
    expect(source.readDaoFixture).toHaveBeenCalledOnce();
  });

  it("rejects ambiguous logs, mismatched readback, and bounded timeouts", async () => {
    const ambiguous = controlledFixtureSource();
    const log = (await ambiguous.readCreateLogs({ chainId: "tDVV", txId: "a".repeat(64) }))[0]!;
    vi.mocked(ambiguous.readCreateLogs).mockResolvedValueOnce([log, { ...log }]);
    await expect(resolveWith(ambiguous)).rejects.toMatchObject({ code: "DAO_FIXTURE_DRIFT" });

    const mismatch = controlledFixtureSource();
    const fixture = await mismatch.readDaoFixture({ chainId: "tDVV", daoId: "d".repeat(64) });
    vi.mocked(mismatch.readDaoFixture).mockResolvedValueOnce({ ...fixture, governanceToken: "ATTACKER" });
    await expect(resolveWith(mismatch)).rejects.toMatchObject({ code: "DAO_FIXTURE_DRIFT" });

    const timeout = controlledFixtureSource();
    vi.mocked(timeout.readCreateLogs).mockImplementationOnce(async () => await new Promise(() => undefined));
    await expect(resolveWith(timeout, 5)).rejects.toMatchObject({ code: "DAO_READ_TIMEOUT" });
  });
});

function controlledBinding(
  projectionChange: Partial<{
    creator: string;
    governanceMechanism: "REFERENDUM";
    voteMechanism: "TOKEN_BALLOT";
    proposalTokenAmount: string;
    voteTokenAmount: string;
  }> = {}
): DaoCreateDescriptorBinding {
  return {
    buildContractInput: vi.fn(() => ({
      contractInput: contractInput(),
      policyProjection: {
        creator,
        governanceMechanism: "REFERENDUM",
        voteMechanism: "TOKEN_BALLOT",
        proposalTokenAmount: "100000000",
        voteTokenAmount: "100000000",
        ...projectionChange
      } as DaoCreatePolicyProjection
    })),
    encodeCreateDaoInput: vi.fn(async (_descriptor, input) =>
      Buffer.from(canonicalizePublicJson(input), "utf8")
    ),
    decodeCreateDaoInput: vi.fn(async (_descriptor, bytes) =>
      JSON.parse(Buffer.from(bytes).toString("utf8")) as PublicJsonObject
    )
  };
}

function contractInput(): PublicJsonObject {
  return {
    metadata: {
      name: policy.name,
      logoUrl: "",
      description: policy.description,
      socialMedia: {}
    },
    governanceToken: policy.governanceToken,
    governanceMechanism: 0,
    members: [creator],
    governanceSchemeThreshold: {
      voteMechanism: 1,
      voteTokenAmount: policy.thresholdPolicy.voteTokenAmount
    },
    highCouncilInput: {},
    isTreasuryNeeded: false,
    files: [],
    isNetworkDao: false,
    proposalThreshold: {
      proposalTokenAmount: policy.thresholdPolicy.proposalTokenAmount
    }
  };
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function controlledFixtureSource(): DaoFixtureSource {
  return {
    readGovernanceToken: vi.fn(async () => ({
      confirmed: true,
      chainId: "tDVV" as const,
      symbol: "NYXGOV",
      decimals: 8,
      owner: creator,
      issuer: creator,
      balanceRaw: "100000000",
      tokenContract: "ELF_TOKEN_tDVV",
      observedAt: "2030-01-01T00:00:00.000Z"
    })),
    readCreateLogs: vi.fn(async () => [{
      chainId: "tDVV" as const,
      txId: "a".repeat(64),
      contractAddress: contracts.dao,
      eventName: "DAOCreated" as const,
      daoId: "d".repeat(64)
    }]),
    readDaoFixture: vi.fn(async () => ({
      confirmed: true,
      chainId: "tDVV" as const,
      daoId: "d".repeat(64),
      creator,
      governanceToken: "NYXGOV",
      governanceMechanism: "REFERENDUM" as const,
      voteMechanism: "TOKEN_BALLOT" as const,
      proposalTokenAmount: "100000000",
      voteTokenAmount: "100000000",
      proposalSchemeAddress: "ELF_SCHEME_tDVV",
      voteSchemeId: "e".repeat(64),
      proposalToken: "f".repeat(64),
      contracts,
      descriptorHash,
      observedAt: "2030-01-01T00:00:01.000Z"
    }))
  };
}

async function resolveWith(source: DaoFixtureSource, timeoutMs = 100) {
  return await new BoundedDaoFixtureReader(source, { timeoutMs }).resolveConfirmedCreate({
    chainId: "tDVV",
    txId: "a".repeat(64),
    creator,
    governanceToken: "NYXGOV",
    governanceMechanism: "REFERENDUM",
    voteMechanism: "TOKEN_BALLOT",
    proposalTokenAmount: "100000000",
    voteTokenAmount: "100000000",
    contracts,
    descriptorHash
  });
}
