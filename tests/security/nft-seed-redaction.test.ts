import { describe, expect, it } from "vitest";
import {
  assertPersistedDomainIntentMetadata,
  buildDomainIntentMetadata,
  canonicalizePublicJson,
  createProviderSnapshot,
  type PublicJsonObject
} from "../../src/domain/domain-intent.js";
import { assertNftOperationPayload } from "../../src/domain/nft-operation.js";

const now = "2030-01-01T00:00:00.000Z";
const expiresAt = "2030-01-01T00:05:00.000Z";
const owner = `ELF_${"A".repeat(48)}_AELF`;
const tokenAdapter = `ELF_${"T".repeat(48)}_AELF`;
const multiToken = `ELF_${"M".repeat(48)}_AELF`;
const market = `ELF_${"R".repeat(48)}_AELF`;

describe("NFT SEED public evidence boundary", () => {
  it("persists only the reviewed public evidence fields in payload, summary, and snapshot", () => {
    const evidence = confirmedSeedEvidence();
    const metadata = collectionMetadata(evidence);

    expect(() => assertPersistedDomainIntentMetadata(metadata)).not.toThrow();
    const payload = JSON.parse(metadata.domainPayloadJson) as PublicJsonObject;
    const summary = JSON.parse(metadata.summaryJson) as PublicJsonObject;
    const snapshot = JSON.parse(metadata.providerSnapshotJson) as PublicJsonObject;
    const simulation = snapshot.simulation as PublicJsonObject;

    expect(Object.keys(payload.confirmedSeedEvidence as PublicJsonObject).sort()).toEqual(seedEvidenceKeys);
    expect(Object.keys(summary.confirmedSeedEvidence as PublicJsonObject).sort()).toEqual(seedEvidenceKeys);
    expect(Object.keys(simulation.confirmedSeedEvidence as PublicJsonObject).sort()).toEqual(seedEvidenceKeys);
    expect(JSON.stringify({ payload, summary, snapshot })).not.toMatch(
      /authorization|credential|privateKey|mnemonic|keystore|signedBytes|signedTransaction|rawProvider|providerPayload/iu
    );
  });

  it.each([
    "Authorization",
    "credentials",
    "privateKey",
    "mnemonic",
    "signedBytes",
    "signedTransaction",
    "rawProviderPayload",
    "providerPayload"
  ] as const)("rejects secret-shaped %s material without echoing its value", (field) => {
    const secret = `nft-seed-secret-${field}`;
    const evidence = { ...confirmedSeedEvidence(), [field]: secret } as PublicJsonObject;
    const payload = collectionPayload(evidence);

    expectFailureWithoutSecret(() => assertNftOperationPayload("NFT_COLLECTION_CREATE", payload), secret);
    expectFailureWithoutSecret(() => canonicalizePublicJson({ confirmedSeedEvidence: evidence }), secret);
    expectFailureWithoutSecret(() => createProviderSnapshot({
      provider: "eforest",
      packageVersion: "0.4.3",
      chainId: "AELF",
      contracts: { collection: tokenAdapter, multiToken, market },
      observedAt: now,
      expiresAt,
      simulation: { method: "CreateToken", confirmedSeedEvidence: evidence }
    }), secret);
  });

  it("fails closed when persisted public evidence changes after approval", () => {
    const metadata = collectionMetadata(confirmedSeedEvidence());
    const summary = JSON.parse(metadata.summaryJson) as PublicJsonObject;
    const evidence = summary.confirmedSeedEvidence as PublicJsonObject;
    const tamperedSummary = canonicalizePublicJson({
      ...summary,
      confirmedSeedEvidence: { ...evidence, purchaseEffectDigest: "f".repeat(64) }
    });

    expect(() => assertPersistedDomainIntentMetadata({
      ...metadata,
      summaryJson: tamperedSummary
    })).toThrow("payload hash");
  });
});

const seedEvidenceKeys = [
  "assetType",
  "balanceRaw",
  "contractSetHash",
  "observedAt",
  "owner",
  "providerTokenType",
  "purchaseEffectDigest",
  "purchasePrepareId",
  "purchaseTxId",
  "seedSymbol",
  "tokenSymbol"
].sort();

function confirmedSeedEvidence(): PublicJsonObject {
  return {
    assetType: "NFT_COLLECTION",
    providerTokenType: "NFT",
    tokenSymbol: "NYXART-0",
    seedSymbol: "SEED-321",
    owner,
    purchasePrepareId: "prepare_nft_seed_purchase",
    purchaseTxId: "a".repeat(64),
    purchaseEffectDigest: "b".repeat(64),
    balanceRaw: "1",
    observedAt: now,
    contractSetHash: "c".repeat(64)
  };
}

function collectionMetadata(evidence: PublicJsonObject) {
  const payload = collectionPayload(evidence);
  const snapshot = createProviderSnapshot({
    provider: "eforest",
    packageVersion: "0.4.3",
    chainId: "AELF",
    contracts: { collection: tokenAdapter, multiToken, market },
    observedAt: now,
    expiresAt,
    simulation: {
      method: "CreateToken",
      contract: tokenAdapter,
      confirmedSeedEvidence: evidence
    }
  });
  return buildDomainIntentMetadata({
    kind: "NFT_COLLECTION_CREATE",
    chainId: "AELF",
    workflowId: "workflow_nft_seed_purchase",
    workflowStage: "TARGET",
    payload,
    summary: {
      symbol: "NYXART-0",
      seedSymbol: "SEED-321",
      purchasePrepareId: "prepare_nft_seed_purchase",
      confirmedSeedEvidence: evidence
    },
    providerSnapshot: snapshot
  });
}

function collectionPayload(evidence: PublicJsonObject): PublicJsonObject {
  const workflowPayload: PublicJsonObject = {
    symbol: "NYXART-0",
    name: "Nyx Art Test Collection",
    seedSymbol: "SEED-321",
    totalSupply: "1",
    burnable: true,
    issuer: owner,
    owner,
    issueChainId: "tDVV",
    metadata: { image: "https://example.invalid/nft.png" }
  };
  return {
    symbol: "NYXART-0",
    name: "Nyx Art Test Collection",
    totalSupply: "1",
    burnable: true,
    issuer: owner,
    owner,
    issueChainId: "tDVV",
    tokenAdapterContract: tokenAdapter,
    confirmedSeedEvidence: evidence,
    metadata: {
      metadataDigest: "d".repeat(64),
      workflowPayload,
      createInput: {
        symbol: "NYXART-0",
        tokenName: "Nyx Art Test Collection",
        seedSymbol: "SEED-321",
        totalSupply: "1",
        decimals: 0,
        issuer: owner,
        isBurnable: true,
        issueChainId: 1_866_392,
        owner,
        externalInfo: { value: { __ft_image_uri: "https://example.invalid/nft.png" } }
      },
      executionPolicy: {
        fee: { symbol: "ELF", maxAmount: "0.1" },
        deadline: expiresAt
      }
    }
  };
}

function expectFailureWithoutSecret(action: () => unknown, secret: string): void {
  let error: unknown;
  try {
    action();
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).not.toContain(secret);
}
