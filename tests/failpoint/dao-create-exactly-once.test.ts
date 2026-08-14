import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import type { TxIntent, TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import type { NyxIdentityContext } from "../../src/services/nyx-identity-service.js";
import {
  DaoWriteService,
  type DaoIntentSender,
  type DaoWriteServiceDependencies
} from "../../src/services/dao-write-service.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const expiresAt = "2030-01-01T00:05:00.000Z";
const owner = "nyx-dao-create-failpoint";
const prepareId = "prep-dao-create-failpoint";
const txId = "a".repeat(64);

describe("DAO create exactly-once failpoint", () => {
  it("reuses the immutable prepare after a crash following signing", async () => {
    const intent = createApprovedDaoIntent();
    let signedCount = 0;
    let journalState: "EMPTY" | "SIGNED" | "SUBMITTED" = "EMPTY";
    const sender: DaoIntentSender = {
      dispatch: vi.fn(async (_owner, requestedPrepareId, operation) => {
        expect(requestedPrepareId).toBe(prepareId);
        expect(operation).toBe("DAO_CREATE");
        if (journalState === "EMPTY") {
          signedCount += 1;
          journalState = "SIGNED";
          return {
            prepareId,
            chainId: "tDVV" as const,
            status: "SEND_IN_PROGRESS" as const,
            retryAfterSeconds: 1
          };
        }
        journalState = "SUBMITTED";
        return { prepareId, chainId: "tDVV" as const, status: "SENT" as const, txId };
      })
    };
    const repository = {
      getByOwner: vi.fn(async (requestedOwner: string, requestedPrepareId: string) =>
        requestedOwner === owner && requestedPrepareId === prepareId ? intent : undefined)
    } as unknown as TxIntentRepository;
    const service = createService(repository, sender);

    await expect(service.sendOrganization(identity(), { prepareId })).resolves.toEqual({
      prepareId,
      chainId: "tDVV",
      status: "SEND_IN_PROGRESS",
      retryAfterSeconds: 1
    });
    await expect(service.sendOrganization(identity(), { prepareId })).resolves.toEqual({
      prepareId,
      chainId: "tDVV",
      status: "SENT",
      txId
    });
    await expect(service.sendOrganization(identity(), { prepareId })).resolves.toEqual({
      prepareId,
      chainId: "tDVV",
      status: "SENT",
      txId
    });

    expect(signedCount).toBe(1);
    expect(sender.dispatch).toHaveBeenCalledTimes(3);
    expect(repository.getByOwner).toHaveBeenCalledTimes(3);
    expect(new Set(vi.mocked(sender.dispatch).mock.calls.map((call) => call[1]))).toEqual(new Set([prepareId]));
  });

  it("does not create a replacement when the persisted prepare cannot be resolved", async () => {
    const sender = { dispatch: vi.fn() } as unknown as DaoIntentSender;
    const repository = {
      getByOwner: vi.fn(async () => undefined)
    } as unknown as TxIntentRepository;
    const service = createService(repository, sender);

    await expect(service.sendOrganization(identity(), { prepareId: "missing-prepare" })).rejects.toMatchObject({
      code: "DAO_INTENT_NOT_FOUND",
      statusCode: 404
    });
    expect(sender.dispatch).not.toHaveBeenCalled();
  });
});

function createService(repository: TxIntentRepository, sender: DaoIntentSender): DaoWriteService {
  return new DaoWriteService({
    txIntentRepository: repository,
    sender
  } as DaoWriteServiceDependencies, { now: () => now });
}

function createApprovedDaoIntent(): TxIntent {
  const contractInput: PublicJsonObject = {
    metadata: { name: "Nyx Governance Test DAO" },
    governanceToken: "NYXGOV",
    governanceMechanism: 0,
    isTreasuryNeeded: false,
    isNetworkDao: false
  };
  const typedRequestDigest = hashPublic(contractInput);
  const packedInputDigest = hashText("bounded-packed-create-input");
  const payload: PublicJsonObject = {
    contract: "ELF_DAO_tDVV",
    method: "CreateDAO",
    contractInput,
    typedRequestDigest,
    packedInputDigest
  };
  const summary: PublicJsonObject = {
    workflowStage: "TARGET",
    creator: "ELF_SELLER_tDVV",
    daoName: "Nyx Governance Test DAO",
    governanceToken: "NYXGOV",
    governanceMechanism: "REFERENDUM",
    voteMechanism: "TOKEN_BALLOT",
    proposalTokenAmount: "100000000",
    voteTokenAmount: "100000000",
    daoContract: "ELF_DAO_tDVV",
    descriptorHash: "b".repeat(64),
    contractSetHash: "c".repeat(64),
    expiry: expiresAt
  };
  const snapshot = createProviderSnapshot({
    provider: "tomorrowdao",
    packageVersion: "0.2.0",
    chainId: "tDVV",
    contracts: { dao: "ELF_DAO_tDVV" },
    observedAt: now.toISOString(),
    expiresAt,
    simulation: {
      chainId: "tDVV",
      contractAddress: "ELF_DAO_tDVV",
      methodName: "CreateDAO",
      paramsDigest: typedRequestDigest,
      typedRequestDigest,
      packedInputDigest
    }
  });
  const metadata = buildDomainIntentMetadata({
    kind: "DAO_CREATE",
    chainId: "tDVV",
    workflowId: "d".repeat(64),
    workflowStage: "TARGET",
    payload,
    summary,
    providerSnapshot: snapshot
  });
  return {
    id: prepareId,
    ownerNyxUserId: owner,
    walletId: "wallet-dao-create-failpoint",
    operation: "DAO_CREATE",
    fromAddress: "ELF_SELLER_tDVV",
    toAddress: "ELF_DAO_tDVV",
    symbol: null,
    humanAmount: null,
    rawAmount: null,
    memo: null,
    idempotencyKey: "dao-create-failpoint",
    status: "APPROVED",
    riskLevel: "HIGH",
    estimatedFeeJson: null,
    approvalId: "approval-dao-create-failpoint",
    expiresAt,
    txId: null,
    errorCode: null,
    errorMessage: null,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    ...metadata
  };
}

function identity(): NyxIdentityContext {
  return {
    userId: owner,
    scopes: ["aelf:gateway"],
    roles: [],
    isAdmin: false,
    hasIdentityToken: true,
    hasDelegationToken: true
  };
}

function hashPublic(value: PublicJsonObject): string {
  return createHash("sha256").update(canonicalizePublicJson(value)).digest("hex");
}

function hashText(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
