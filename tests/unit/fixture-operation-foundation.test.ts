import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ProviderWorkerRpc } from "../../src/adapters/provider-worker-contract.js";
import {
  assertFixtureOperationFoundation,
  assetTypeToProviderTokenType,
  fixtureFoundationOperations,
  loadFixtureOperationFoundationConfig
} from "../../src/config/domain-providers.js";
import { loadRuntimeConfig } from "../../src/config/env.js";
import type { ApprovalEventRepository } from "../../src/db/repositories/approval-event-repository.js";
import type { TxDispatchRepository } from "../../src/db/repositories/tx-dispatch-repository.js";
import type { TxIntent, TxIntentRepository } from "../../src/db/repositories/tx-intent-repository.js";
import type { WalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { txDispatchOperations } from "../../src/db/schema.js";
import type { GatewayUnitOfWork } from "../../src/db/unit-of-work.js";
import {
  assertFixtureDispatchEnabled,
  buildImmutableDispatchPayload,
  isDispatchOperation
} from "../../src/domain/tx-dispatch.js";
import {
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { DispatchService } from "../../src/services/dispatch-service.js";

type FixtureOperation = "DAO_CREATE" | "NFT_SEED_PAYMENT_APPROVE" | "TOKEN_SEED_PURCHASE";

const signedInt64Max = "9223372036854775807";
const foundation = {
  assertFixtureOperationFoundation,
  loadFixtureOperationFoundationConfig
};

describe("Mission 18 closed operation foundation", () => {
  it("publishes only the new DAO and asset-typed NFT SEED operation inventory", () => {
    expect(fixtureFoundationOperations).toEqual([
      "DAO_CREATE",
      "NFT_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE"
    ]);
    expect(assetTypeToProviderTokenType).toEqual({
      FT: "FT",
      NFT_COLLECTION: "NFT"
    });
  });

  it("accepts each reviewed operation with its exact chain, stage, and atomic bounds", () => {
    for (const input of Object.values(validFoundations())) {
      expect(() => assertFixtureOperationFoundation(input)).not.toThrow();
    }
  });

  it("preserves the legacy FT TOKEN_SEED_PURCHASE foundation shape", () => {
    const legacyFt = { ...validFoundations().TOKEN_SEED_PURCHASE };
    delete legacyFt.assetType;
    delete legacyFt.providerTokenType;

    expect(() => assertFixtureOperationFoundation(legacyFt)).not.toThrow();
  });

  it("fails closed for unknown operations and implicit or mismatched NFT classification", () => {
    const inputs = validFoundations();
    expect(() => foundation.assertFixtureOperationFoundation({
      ...inputs.TOKEN_SEED_PURCHASE,
      operation: "NFT_SEED_UNKNOWN"
    })).toThrow(/operation|unsupported/iu);
    expect(() => foundation.assertFixtureOperationFoundation({
      ...inputs.TOKEN_SEED_PURCHASE,
      assetType: "UNKNOWN"
    })).toThrow(/assetType|asset type/iu);
    expect(() => foundation.assertFixtureOperationFoundation({
      ...inputs.TOKEN_SEED_PURCHASE,
      providerTokenType: "UNKNOWN"
    })).toThrow(/providerTokenType|token type/iu);
    expect(() => foundation.assertFixtureOperationFoundation({
      ...inputs.TOKEN_SEED_PURCHASE,
      providerTokenType: "FT"
    })).toThrow(/NFT_COLLECTION|NFT|binding/iu);

    const missingAssetTypeOnly = { ...inputs.TOKEN_SEED_PURCHASE };
    delete missingAssetTypeOnly.assetType;
    expect(() => foundation.assertFixtureOperationFoundation(missingAssetTypeOnly)).toThrow(
      /assetType|asset type/iu
    );

    const missingProviderTokenType = { ...inputs.NFT_SEED_PAYMENT_APPROVE };
    delete missingProviderTokenType.providerTokenType;
    expect(() => foundation.assertFixtureOperationFoundation(missingProviderTokenType)).toThrow(
      /providerTokenType|token type/iu
    );
  });

  it.each([
    ["DAO create chain", "DAO_CREATE", { chainId: "AELF" }],
    ["DAO create stage", "DAO_CREATE", { workflowStage: "PREREQUISITE" }],
    ["NFT payment chain", "NFT_SEED_PAYMENT_APPROVE", { chainId: "tDVV" }],
    ["NFT payment stage", "NFT_SEED_PAYMENT_APPROVE", { workflowStage: "TARGET" }],
    ["NFT purchase chain", "TOKEN_SEED_PURCHASE", { chainId: "tDVV" }],
    ["NFT purchase stage", "TOKEN_SEED_PURCHASE", { workflowStage: "PREREQUISITE" }],
    ["unknown chain", "TOKEN_SEED_PURCHASE", { chainId: "mainnet" }],
    ["unknown stage", "TOKEN_SEED_PURCHASE", { workflowStage: "READY" }]
  ] as const)("rejects unsupported placement: %s", (_label, operation, mutation) => {
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations()[operation],
      ...mutation
    })).toThrow(/chain|stage|placement|AELF|tDVV|TARGET|PREREQUISITE/iu);
  });

  it.each([
    ["negative", "-1"],
    ["decimal", "1.5"],
    ["exponent", "1e8"],
    ["leading zero", "01"],
    ["blank", ""],
    ["signed-int64 overflow", "9223372036854775808"]
  ] as const)("rejects a %s atomic amount before persistence", (_label, atomicAmount) => {
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().TOKEN_SEED_PURCHASE,
      atomicAmount,
      maxAmount: atomicAmount
    })).toThrow(/atomic|amount|int64|integer/iu);
  });

  it("rejects JavaScript numeric chain values and invalid decimals", () => {
    for (const atomicAmount of [1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => foundation.assertFixtureOperationFoundation({
        ...validFoundations().TOKEN_SEED_PURCHASE,
        atomicAmount,
        maxAmount: atomicAmount
      })).toThrow(/atomic|amount|string|integer/iu);
    }
    for (const decimals of [-1, 1.5, 19, "8"]) {
      expect(() => foundation.assertFixtureOperationFoundation({
        ...validFoundations().TOKEN_SEED_PURCHASE,
        decimals
      })).toThrow(/decimals/iu);
    }
  });

  it("accepts signed-int64 maximums but requires positive NFT prices and exact allowances", () => {
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().TOKEN_SEED_PURCHASE,
      atomicAmount: signedInt64Max,
      maxAmount: signedInt64Max,
      capRaw: signedInt64Max
    })).not.toThrow();
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().TOKEN_SEED_PURCHASE,
      atomicAmount: "0",
      maxAmount: "0"
    })).toThrow(/positive|greater than zero|amount/iu);
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().NFT_SEED_PAYMENT_APPROVE,
      allowanceAmount: "199999999"
    })).toThrow(/exact|allowance|max/iu);
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().NFT_SEED_PAYMENT_APPROVE,
      maxAmount: "199999999"
    })).toThrow(/exact|allowance|max/iu);
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().TOKEN_SEED_PURCHASE,
      maxAmount: "199999999"
    })).toThrow(/exact|max|price/iu);
  });

  it("enforces canonical non-negative per-chain caps before persistence", () => {
    for (const capRaw of ["-1", "1.5", "01", "9223372036854775808"]) {
      expect(() => foundation.assertFixtureOperationFoundation({
        ...validFoundations().TOKEN_SEED_PURCHASE,
        capRaw
      })).toThrow(/cap|int64|integer/iu);
    }
    expect(() => foundation.assertFixtureOperationFoundation({
      ...validFoundations().TOKEN_SEED_PURCHASE,
      capRaw: "199999999"
    })).toThrow(/cap|exceed/iu);
  });
});

describe("Mission 18 fail-closed configuration", () => {
  it("keeps every new switch and cap disabled when omitted", () => {
    expect(foundation.loadFixtureOperationFoundationConfig({})).toEqual({
      daoCreateWriteEnabled: false,
      nftSeedQuoteEnabled: false,
      nftSeedWriteEnabled: false,
      allowanceMode: "exact",
      capRawByChain: { AELF: "0", tDVV: "0" }
    });
  });

  it("loads the default-disabled fixture policy through the production runtime config", () => {
    const runtime = loadRuntimeConfig({ NODE_ENV: "test" });

    expect(runtime.fixtureOperations).toEqual({
      daoCreateWriteEnabled: false,
      nftSeedQuoteEnabled: false,
      nftSeedWriteEnabled: false,
      allowanceMode: "exact",
      capRawByChain: { AELF: "0", tDVV: "0" }
    });
    expect(() => loadRuntimeConfig({
      NODE_ENV: "test",
      FIXTURE_DAO_CREATE_WRITE_ENABLED: "true"
    })).toThrow(/FIXTURE_TDVV_CAP_RAW/iu);
  });

  it("loads only explicit reviewed switches, exact allowance mode, and bounded atomic caps", () => {
    expect(foundation.loadFixtureOperationFoundationConfig({
      FIXTURE_DAO_CREATE_WRITE_ENABLED: "true",
      FIXTURE_NFT_SEED_QUOTE_ENABLED: "true",
      FIXTURE_NFT_SEED_WRITE_ENABLED: "true",
      FIXTURE_ALLOWANCE_MODE: "exact",
      FIXTURE_AELF_CAP_RAW: "475000000",
      FIXTURE_TDVV_CAP_RAW: "25000000"
    })).toEqual({
      daoCreateWriteEnabled: true,
      nftSeedQuoteEnabled: true,
      nftSeedWriteEnabled: true,
      allowanceMode: "exact",
      capRawByChain: { AELF: "475000000", tDVV: "25000000" }
    });
  });

  it.each([
    [{ FIXTURE_DAO_CREATE_WRITE_ENABLED: "yes" }, /FIXTURE_DAO_CREATE_WRITE_ENABLED/iu],
    [{ FIXTURE_NFT_SEED_QUOTE_ENABLED: "enabled" }, /FIXTURE_NFT_SEED_QUOTE_ENABLED/iu],
    [{ FIXTURE_NFT_SEED_WRITE_ENABLED: "2" }, /FIXTURE_NFT_SEED_WRITE_ENABLED/iu],
    [{ FIXTURE_ALLOWANCE_MODE: "unlimited" }, /FIXTURE_ALLOWANCE_MODE.*exact/iu],
    [{ FIXTURE_AELF_CAP_RAW: "-1" }, /FIXTURE_AELF_CAP_RAW/iu],
    [{ FIXTURE_AELF_CAP_RAW: "475000001" }, /FIXTURE_AELF_CAP_RAW/iu],
    [{ FIXTURE_TDVV_CAP_RAW: "1.5" }, /FIXTURE_TDVV_CAP_RAW/iu],
    [{ FIXTURE_TDVV_CAP_RAW: "25000001" }, /FIXTURE_TDVV_CAP_RAW/iu],
    [{ FIXTURE_AELF_CAP_RAW: "9223372036854775808" }, /FIXTURE_AELF_CAP_RAW/iu]
  ] as const)("rejects malformed or unsupported fixture configuration %#", (env, error) => {
    expect(() => foundation.loadFixtureOperationFoundationConfig(env)).toThrow(error);
  });

  it("does not enable NFT writes without explicit quote support and an AELF cap", () => {
    expect(() => foundation.loadFixtureOperationFoundationConfig({
      FIXTURE_NFT_SEED_WRITE_ENABLED: "true",
      FIXTURE_AELF_CAP_RAW: "475000000"
    })).toThrow(/quote|FIXTURE_NFT_SEED_QUOTE_ENABLED/iu);
    expect(() => foundation.loadFixtureOperationFoundationConfig({
      FIXTURE_NFT_SEED_QUOTE_ENABLED: "true",
      FIXTURE_NFT_SEED_WRITE_ENABLED: "true"
    })).toThrow(/cap|FIXTURE_AELF_CAP_RAW/iu);
    expect(() => foundation.loadFixtureOperationFoundationConfig({
      FIXTURE_DAO_CREATE_WRITE_ENABLED: "true"
    })).toThrow(/cap|FIXTURE_TDVV_CAP_RAW/iu);
  });
});

describe("Mission 18 immutable dispatch catalog", () => {
  it("includes the NFT SEED prerequisite and target in the production send closed set", () => {
    expect(txDispatchOperations).toEqual(expect.arrayContaining([
      "DAO_CREATE",
      "NFT_SEED_PAYMENT_APPROVE",
      "TOKEN_SEED_PURCHASE"
    ]));
    expect(isDispatchOperation("DAO_CREATE")).toBe(true);
    expect(isDispatchOperation("NFT_SEED_PAYMENT_APPROVE")).toBe(true);
    expect(isDispatchOperation("TOKEN_SEED_PURCHASE")).toBe(true);
  });

  it("reaches the immutable send boundary but remains default-disabled", () => {
    const intent = daoDispatchIntent();
    const immutablePayload = buildImmutableDispatchPayload(intent);

    expect(immutablePayload).toMatchObject({
      domainKind: "DAO_CREATE",
      chainId: "tDVV",
      workflowId: "fixture-dao-workflow"
    });
    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload)).toThrow(/disabled/iu);
    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload,
      loadFixtureOperationFoundationConfig({
        FIXTURE_DAO_CREATE_WRITE_ENABLED: "true",
        FIXTURE_TDVV_CAP_RAW: "25000000"
      })
    )).not.toThrow();
    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload, {
      daoCreateWriteEnabled: true,
      nftSeedQuoteEnabled: false,
      nftSeedWriteEnabled: false,
      allowanceMode: "exact",
      capRawByChain: { AELF: "0", tDVV: "0" }
    })).toThrow(/disabled/iu);
  });

  it("enforces default-disabled policy and durable LOCAL approval through DispatchService", async () => {
    const intent = daoDispatchIntent();
    const claimDispatch = vi.fn();
    const workerRequest = vi.fn();
    const dependencies = {
      unitOfWork: { claimDispatch } as unknown as GatewayUnitOfWork,
      txIntentRepository: {
        getByOwner: vi.fn(async () => intent)
      } as unknown as TxIntentRepository,
      walletRepository: {
        getByOwner: vi.fn(async () => ({
          id: intent.walletId,
          ownerNyxUserId: intent.ownerNyxUserId,
          walletType: "EOA",
          label: "Fixture seller",
          baseAddress: "FIXTURE_OWNER",
          aelfAddress: "ELF_FIXTURE_OWNER_AELF",
          tdvvAddress: intent.fromAddress,
          caHash: null,
          caAddress: null,
          storageRef: "fixture_wallet_ref",
          active: true,
          createdAt: intent.createdAt,
          updatedAt: intent.updatedAt
        }))
      } as unknown as WalletProfileRepository,
      txDispatchRepository: {} as TxDispatchRepository,
      worker: { request: workerRequest } as unknown as ProviderWorkerRpc
    };

    await expect(new DispatchService(dependencies).dispatch(
      intent.ownerNyxUserId,
      intent.id,
      "DAO_CREATE"
    )).rejects.toMatchObject({ code: "PAYLOAD_MISMATCH", statusCode: 403 });

    const enabled = loadFixtureOperationFoundationConfig({
      FIXTURE_DAO_CREATE_WRITE_ENABLED: "true",
      FIXTURE_TDVV_CAP_RAW: "25000000"
    });
    await expect(new DispatchService(dependencies, {
      fixtureOperationConfig: enabled
    }).dispatch(intent.ownerNyxUserId, intent.id, "DAO_CREATE")).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
      statusCode: 409
    });

    const nyxApprovalRepository = {
      getById: vi.fn(async () => ({
        id: intent.approvalId,
        txIntentId: intent.id,
        approverNyxUserId: intent.ownerNyxUserId,
        provider: "NYXID",
        channel: "NYXID",
        status: "APPROVED",
        approvedAt: intent.createdAt,
        deniedAt: null,
        expiresAt: intent.expiresAt,
        createdAt: intent.createdAt
      }))
    } as unknown as ApprovalEventRepository;
    await expect(new DispatchService({
      ...dependencies,
      approvalEventRepository: nyxApprovalRepository
    }, {
      fixtureOperationConfig: enabled
    }).dispatch(intent.ownerNyxUserId, intent.id, "DAO_CREATE")).rejects.toMatchObject({
      code: "APPROVAL_REQUIRED",
      statusCode: 409
    });
    expect(claimDispatch).not.toHaveBeenCalled();
    expect(workerRequest).not.toHaveBeenCalled();
  });

  it("enforces exact NFT allowance and the AELF cap at the send boundary", () => {
    const intent = {
      id: "prepare-fixture-nft-seed",
      ownerNyxUserId: "nyx-fixture-owner",
      walletId: "fixture-wallet",
      operation: "NFT_SEED_PAYMENT_APPROVE",
      chainId: "AELF" as const,
      fromAddress: "ELF_FIXTURE_OWNER_AELF",
      toAddress: "configured-multi-token-contract",
      symbol: null,
      humanAmount: null,
      rawAmount: null,
      memo: null,
      payloadHash: "a".repeat(64),
      domainKind: "NFT_SEED_PAYMENT_APPROVE" as const,
      workflowId: "fixture-nft-workflow",
      workflowStage: "PREREQUISITE" as const
    };
    const immutablePayload = {
      domainPayload: {
        assetType: "NFT_COLLECTION",
        providerTokenType: "NFT",
        amountRaw: "200000000",
        maxAmountRaw: "200000000"
      }
    };
    const enabled = loadFixtureOperationFoundationConfig({
      FIXTURE_NFT_SEED_QUOTE_ENABLED: "true",
      FIXTURE_NFT_SEED_WRITE_ENABLED: "true",
      FIXTURE_AELF_CAP_RAW: "475000000"
    });

    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload, enabled)).not.toThrow();
    expect(() => assertFixtureDispatchEnabled(intent, {
      domainPayload: { ...immutablePayload.domainPayload, maxAmountRaw: "200000001" }
    }, enabled)).toThrow(/policy validation/iu);
    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload, {
      ...enabled,
      capRawByChain: { ...enabled.capRawByChain, AELF: "199999999" }
    })).toThrow(/policy validation/iu);
  });

  it("gates only the NFT-classified TOKEN_SEED_PURCHASE target with exact cap policy", () => {
    const intent = {
      id: "prepare-fixture-nft-seed-target",
      ownerNyxUserId: "nyx-fixture-owner",
      walletId: "fixture-wallet",
      operation: "TOKEN_SEED_PURCHASE",
      chainId: "AELF" as const,
      fromAddress: "ELF_FIXTURE_OWNER_AELF",
      toAddress: "configured-symbol-register-contract",
      symbol: null,
      humanAmount: null,
      rawAmount: null,
      memo: null,
      payloadHash: "a".repeat(64),
      domainKind: "TOKEN_SEED_PURCHASE" as const,
      workflowId: "fixture-nft-workflow",
      workflowStage: "TARGET" as const
    };
    const immutablePayload = {
      domainPayload: {
        assetType: "NFT_COLLECTION",
        providerTokenType: "NFT",
        priceRaw: "200000000",
        maxPriceRaw: "200000000"
      }
    };
    const enabled = loadFixtureOperationFoundationConfig({
      FIXTURE_NFT_SEED_QUOTE_ENABLED: "true",
      FIXTURE_NFT_SEED_WRITE_ENABLED: "true",
      FIXTURE_AELF_CAP_RAW: "475000000"
    });

    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload)).toThrow(/disabled/iu);
    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload, enabled)).not.toThrow();
    expect(() => assertFixtureDispatchEnabled(intent, immutablePayload, {
      ...enabled,
      capRawByChain: { ...enabled.capRawByChain, AELF: "199999999" }
    })).toThrow(/policy validation/iu);
    expect(() => assertFixtureDispatchEnabled(intent, {
      domainPayload: {
        symbol: "AGENT",
        issueTo: "ELF_FIXTURE_OWNER_AELF"
      }
    })).not.toThrow();
  });
});

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function daoDispatchIntent(): TxIntent {
  const contractInput: PublicJsonObject = {
    metadata: { name: "Nyx Governance Test DAO" },
    governanceToken: "NYXGOV",
    governanceMechanism: 0,
    isTreasuryNeeded: false,
    isNetworkDao: false
  };
  const typedRequestDigest = sha256(canonicalizePublicJson(contractInput));
  const packedInputDigest = sha256("synthetic-packed-dao-input");
  const metadata = buildDomainIntentMetadata({
    kind: "DAO_CREATE",
    chainId: "tDVV",
    workflowId: "fixture-dao-workflow",
    workflowStage: "TARGET",
    payload: {
      contract: "configured-dao-contract",
      method: "CreateDAO",
      contractInput,
      typedRequestDigest,
      packedInputDigest
    },
    summary: { action: "DAO_CREATE" },
    providerSnapshot: createProviderSnapshot({
      provider: "tomorrowdao",
      packageVersion: "fixture",
      chainId: "tDVV",
      contracts: { dao: "configured-dao-contract" },
      observedAt: "2099-01-01T00:00:00.000Z",
      expiresAt: "2099-01-01T00:05:00.000Z",
      simulation: {
        chainId: "tDVV",
        contractAddress: "configured-dao-contract",
        methodName: "CreateDAO",
        paramsDigest: typedRequestDigest,
        typedRequestDigest,
        packedInputDigest
      }
    })
  });
  return {
    id: "prepare-fixture-dao",
    ownerNyxUserId: "nyx-fixture-owner",
    walletId: "fixture-wallet",
    operation: "DAO_CREATE",
    fromAddress: "ELF_FIXTURE_OWNER_tDVV",
    toAddress: "configured-dao-contract",
    symbol: null,
    humanAmount: null,
    rawAmount: null,
    memo: null,
    idempotencyKey: "fixture-dao-idempotency",
    status: "APPROVED",
    riskLevel: "HIGH",
    estimatedFeeJson: null,
    approvalId: "approval-fixture-dao",
    expiresAt: "2099-01-01T00:05:00.000Z",
    txId: null,
    errorCode: null,
    errorMessage: null,
    createdAt: "2099-01-01T00:00:00.000Z",
    updatedAt: "2099-01-01T00:00:00.000Z",
    ...metadata
  };
}

function validFoundations(): Record<FixtureOperation, Record<string, unknown>> {
  return {
    DAO_CREATE: {
      operation: "DAO_CREATE",
      chainId: "tDVV",
      workflowStage: "TARGET",
      atomicAmount: "0",
      decimals: 8,
      allowanceAmount: "0",
      maxAmount: "0",
      capRaw: "25000000"
    },
    NFT_SEED_PAYMENT_APPROVE: {
      operation: "NFT_SEED_PAYMENT_APPROVE",
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      chainId: "AELF",
      workflowStage: "PREREQUISITE",
      atomicAmount: "200000000",
      decimals: 8,
      allowanceAmount: "200000000",
      maxAmount: "200000000",
      capRaw: "475000000"
    },
    TOKEN_SEED_PURCHASE: {
      operation: "TOKEN_SEED_PURCHASE",
      assetType: "NFT_COLLECTION",
      providerTokenType: "NFT",
      chainId: "AELF",
      workflowStage: "TARGET",
      atomicAmount: "200000000",
      decimals: 8,
      allowanceAmount: "0",
      maxAmount: "200000000",
      capRaw: "475000000"
    }
  };
}
