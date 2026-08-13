import { describe, expect, it } from "vitest";
import {
  assertFixtureOperationFoundation,
  assetTypeToProviderTokenType,
  fixtureFoundationOperations,
  loadFixtureOperationFoundationConfig
} from "../../src/config/domain-providers.js";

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
