import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { hashDaoContractSet, type DaoContractSet, type DaoCreateCodec } from "../../src/adapters/dao-create-codec.js";
import type { DaoFixtureReader } from "../../src/adapters/dao-fixture-reader.js";
import type { PublicJsonObject } from "../../src/domain/domain-intent.js";
import type { NyxIdentityContext } from "../../src/services/nyx-identity-service.js";
import {
  DaoWriteService,
  type DaoWriteServiceDependencies,
  type PrepareDaoOrganizationInput
} from "../../src/services/dao-write-service.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const descriptorHash = hashText("dao-create-security-descriptor");
const seller = address("A");
const contracts: DaoContractSet = {
  dao: address("B"),
  proposal: address("C"),
  vote: address("D")
};
const secretMaterial = `privateKey=0x${"ab".repeat(32)}`;

describe("DAO create redaction boundary", () => {
  it("sanitizes a provider failure containing secret-looking material", async () => {
    const persistence = vi.fn();
    const codec: DaoCreateCodec = {
      prepareCreate: vi.fn(async () => {
        throw new Error(`descriptor adapter failed: ${secretMaterial}`);
      })
    };
    const service = createService(codec, controlledReader(), persistence);

    const error = await service.prepareOrganization(identity(), prepareInput()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "DOMAIN_PROVIDER_INVALID_RESPONSE", statusCode: 502 });
    expect(String((error as Error).message)).not.toContain(secretMaterial);
    expect(String((error as Error).message)).not.toMatch(/privateKey|0xabab/u);
    expect(persistence).not.toHaveBeenCalled();
  });

  it("rejects secret material returned inside prepared contract input before persistence", async () => {
    const persistence = vi.fn();
    const contractInput: PublicJsonObject = { privateKey: `0x${"cd".repeat(32)}` };
    const packed = Buffer.from(JSON.stringify(contractInput), "utf8");
    const codec: DaoCreateCodec = {
      prepareCreate: vi.fn(async (input) => ({
        chainId: "tDVV" as const,
        contractAddress: contracts.dao,
        methodName: "CreateDAO" as const,
        contractInput,
        typedRequestDigest: hashText(JSON.stringify(contractInput)),
        packedInputBase64: packed.toString("base64"),
        packedInputDigest: hashBytes(packed),
        descriptorHash,
        contractSetHash: hashDaoContractSet(contracts),
        policyProjection: {
          creator: input.creator,
          governanceMechanism: "REFERENDUM" as const,
          voteMechanism: "TOKEN_BALLOT" as const,
          proposalTokenAmount: "100000000",
          voteTokenAmount: "100000000"
        }
      }))
    };
    const service = createService(codec, controlledReader(), persistence);

    const error = await service.prepareOrganization(identity(), prepareInput()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "DOMAIN_PROVIDER_INVALID_RESPONSE", statusCode: 502 });
    expect(String((error as Error).message)).not.toMatch(/privateKey|0xcdcd/u);
    expect(persistence).not.toHaveBeenCalled();
  });

  it("does not expose raw public-reader diagnostics", async () => {
    const persistence = vi.fn();
    const reader = controlledReader();
    vi.mocked(reader.getGovernanceTokenFixture).mockRejectedValueOnce(
      Object.assign(new Error(`reader token leaked: ${secretMaterial}`), { code: "DAO_FIXTURE_DRIFT" })
    );
    const service = createService({ prepareCreate: vi.fn() }, reader, persistence);

    const error = await service.prepareOrganization(identity(), prepareInput()).catch((failure: unknown) => failure);
    expect(error).toMatchObject({ code: "DAO_FIXTURE_DRIFT", statusCode: 409, retriable: false });
    expect(String((error as Error).message)).toBe("DAO fixture state is not confirmed or does not match");
    expect(String((error as Error).message)).not.toContain(secretMaterial);
    expect(persistence).not.toHaveBeenCalled();
  });
});

function createService(
  createCodec: DaoCreateCodec,
  fixtureReader: DaoFixtureReader,
  persistence: ReturnType<typeof vi.fn>
): DaoWriteService {
  return new DaoWriteService({
    config: {
      enabled: true,
      timeoutMs: 1_000,
      circuitFailureThreshold: 1,
      circuitOpenMs: 1_000,
      proposalTtlMs: 10 * 60_000,
      proposalTargetAllowlist: [contracts.dao],
      maxVoteAmount: "100000000",
      chains: {
        AELF: { writeEnabled: false },
        tDVV: { writeEnabled: true, contracts }
      }
    },
    domainIntentService: { prepare: persistence },
    txIntentRepository: { findByIdempotencyKey: vi.fn(async () => undefined) },
    walletRepository: {
      getByOwner: vi.fn(async () => ({
        id: "wallet-dao-create-security",
        ownerNyxUserId: "nyx-dao-create-security",
        walletType: "EOA",
        label: null,
        baseAddress: "A".repeat(48),
        aelfAddress: `ELF_${"A".repeat(48)}_AELF`,
        tdvvAddress: seller,
        storageRef: "security-eoa://dao-create",
        active: true,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      }))
    },
    fixtureCapability: {
      mode: "REQUIRED",
      createCodec,
      fixtureReader,
      config: { daoCreateWriteEnabled: true }
    }
  } as unknown as DaoWriteServiceDependencies, { now: () => now });
}

function controlledReader(): DaoFixtureReader {
  return {
    getGovernanceTokenFixture: vi.fn(async () => ({
      confirmed: true,
      chainId: "tDVV" as const,
      symbol: "NYXGOV",
      decimals: 8,
      owner: seller,
      issuer: seller,
      balanceRaw: "100000000",
      tokenContract: address("E"),
      observedAt: now.toISOString()
    })),
    getDaoFixture: vi.fn(),
    resolveConfirmedCreate: vi.fn()
  };
}

function prepareInput(): PrepareDaoOrganizationInput {
  return {
    walletId: "wallet-dao-create-security",
    idempotencyKey: "dao-create-security",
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
    expiresAt: "2030-01-01T00:05:00.000Z"
  };
}

function identity(): NyxIdentityContext {
  return {
    userId: "nyx-dao-create-security",
    scopes: ["aelf:gateway"],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: true
  };
}

function address(character: string): string {
  return `ELF_${character.repeat(48)}_tDVV`;
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
