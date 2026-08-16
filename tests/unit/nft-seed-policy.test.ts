import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AelfNodeAdapter, AelfTransactionResult } from "../../src/adapters/aelf-node-adapter.js";
import { ContractViewAdapter, type ContractViewProviderInput } from "../../src/adapters/contract-view-adapter.js";
import { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";
import { canonicalizePublicJson } from "../../src/domain/domain-intent.js";

const now = new Date("2030-01-01T00:00:00.000Z");
const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;
const ownerAelf = address("A", "AELF");
const ownerTdvv = address("A", "tDVV");
const multiTokenAelfBase = "B".repeat(48);
const multiTokenAelf = address("B", "AELF");
const symbolRegister = address("C", "AELF");
const tokenAdapter = address("D", "AELF");
const multiTokenTdvv = address("E", "tDVV");
const purchaseTxId = "1".repeat(64);

describe("NFT collection SEED public-chain policy", () => {
  it("derives one immutable NFT SEED effect from confirmed Buy logs and exact views", async () => {
    const harness = createHarness();

    await expect(harness.adapter.resolveConfirmedNftSeed(seedInput(harness.contractSetHash)))
      .resolves.toEqual({
        assetType: "NFT_COLLECTION",
        providerTokenType: "NFT",
        tokenSymbol: "NYXART-0",
        seedSymbol: "SEED-321",
        owner: ownerAelf,
        purchasePrepareId: "prep_nft_seed_purchase",
        purchaseTxId,
        purchaseEffectDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
        balanceRaw: "1",
        observedAt: now.toISOString(),
        contractSetHash: harness.contractSetHash
      });

    expect(harness.views).toEqual([
      expect.objectContaining({
        chainId: "AELF",
        contractAddress: multiTokenAelfBase,
        methodName: "GetTokenInfo",
        params: { symbol: "SEED-321" }
      }),
      expect.objectContaining({
        chainId: "AELF",
        contractAddress: multiTokenAelfBase,
        methodName: "GetBalance",
        params: { owner: ownerAelf, symbol: "SEED-321" }
      })
    ]);
  });

  it.each([
    ["non-Buy transaction", { methodName: "Approve" }],
    ["unconfigured log contract", { logAddress: address("Z", "AELF") }],
    ["ambiguous SEED logs", { secondSeed: "SEED-999" }],
    ["non-exact balance", { balanceRaw: "2" }],
    ["fungible decimals", { seedDecimals: 8 }],
    ["contract-set drift", { contractSetDrift: true }]
  ] as const)("rejects %s without producing evidence", async (_label, options) => {
    const harness = createHarness(options);
    const input = seedInput(
      "contractSetDrift" in options && options.contractSetDrift === true
        ? "f".repeat(64)
        : harness.contractSetHash
    );

    await expect(harness.adapter.resolveConfirmedNftSeed(input)).rejects.toThrow();
  });

  it("accepts only the exact owner/supply/decimals tDVV collection sync", async () => {
    const harness = createHarness();

    await expect(harness.adapter.resolveSyncedNftCollection({
      chainId: "tDVV",
      owner: ownerTdvv,
      symbol: "NYXART-0",
      tokenContract: multiTokenTdvv
    })).resolves.toEqual({
      assetType: "NFT_COLLECTION",
      symbol: "NYXART-0",
      owner: ownerTdvv,
      totalSupplyRaw: "1",
      decimals: 0,
      chainId: "tDVV",
      observedAt: now.toISOString()
    });
  });

  it.each([
    ["wrong owner", { collectionOwner: address("Z", "tDVV") }],
    ["wrong supply", { collectionSupply: "2" }],
    ["wrong decimals", { collectionDecimals: 8 }]
  ] as const)("rejects collection sync with %s", async (_label, options) => {
    const harness = createHarness(options);

    await expect(harness.adapter.resolveSyncedNftCollection({
      chainId: "tDVV",
      owner: ownerTdvv,
      symbol: "NYXART-0",
      tokenContract: multiTokenTdvv
    })).rejects.toThrow();
  });
});

function createHarness(options: {
  methodName?: string;
  logAddress?: string;
  secondSeed?: string;
  balanceRaw?: string;
  seedDecimals?: number;
  contractSetDrift?: boolean;
  collectionOwner?: string;
  collectionSupply?: string;
  collectionDecimals?: number;
} = {}) {
  const config = nftConfig();
  const contractSet = config.eforest.token!.contractSet!;
  const contractSetHash = createHash("sha256").update(canonicalizePublicJson({
    ...contractSet,
    assetType: "NFT_COLLECTION",
    tokenType: "NFT"
  })).digest("hex");
  const views: ContractViewProviderInput[] = [];
  const contractView = new ContractViewAdapter({
    async viewContract(input) {
      views.push(input);
      if (input.chainId === "AELF" && input.methodName === "GetTokenInfo") {
        return { symbol: "SEED-321", totalSupply: "1", supply: "1", decimals: options.seedDecimals ?? 0 };
      }
      if (input.chainId === "AELF" && input.methodName === "GetBalance") {
        return { balance: options.balanceRaw ?? "1" };
      }
      if (input.chainId === "tDVV" && input.methodName === "GetTokenInfo") {
        return {
          symbol: "NYXART-0",
          owner: options.collectionOwner ?? ownerTdvv,
          totalSupply: options.collectionSupply ?? "1",
          decimals: options.collectionDecimals ?? 0
        };
      }
      throw new Error(`Unexpected view ${input.chainId}:${input.methodName}`);
    }
  });
  const node: AelfNodeAdapter = {
    getTransactionResult: vi.fn(async (): Promise<AelfTransactionResult> => ({
      chainId: "AELF",
      txId: purchaseTxId,
      status: "CONFIRMED",
      from: ownerAelf,
      to: symbolRegister,
      rawDetails: {
        Transaction: {
          MethodName: options.methodName ?? "Buy",
          Params: "AQ=="
        },
        Logs: [
          seedLog("SEED-321", options.logAddress ?? symbolRegister),
          ...(options.secondSeed === undefined
            ? []
            : [seedLog(options.secondSeed, symbolRegister)])
        ]
      }
    }))
  };
  return {
    adapter: new DomainChainReadAdapter({ contractView, config, aelfNode: node, now: () => now }),
    contractSetHash,
    views
  };
}

function seedInput(contractSetHash: string) {
  return {
    owner: ownerAelf,
    walletId: "wallet_nft_seed",
    workflowId: "workflow_nft_seed",
    purchasePrepareId: "prep_nft_seed_purchase",
    purchaseTxId,
    tokenSymbol: "NYXART-0",
    purchaseContract: symbolRegister,
    seedTokenContract: multiTokenAelf,
    tokenAdapterContract: tokenAdapter,
    contractSetHash
  };
}

function seedLog(symbol: string, contract: string) {
  return {
    Name: "SeedCreated",
    Address: contract,
    Indexed: [Buffer.from(`\u000a${symbol}`, "utf8").toString("base64")],
    NonIndexed: ""
  };
}

function nftConfig() {
  const loaded = loadDomainProviderConfig({
    EFOREST_PROVIDER_ENABLED: "true",
    EFOREST_API_BASE_URL: "https://forest.example/api/",
    EFOREST_TOKEN_QUOTE_ENABLED: "true",
    EFOREST_TOKEN_WRITE_ENABLED_AELF: "true",
    EFOREST_TOKEN_WRITE_ENABLED_TDVV: "true",
    AELF_NODE_AELF_RPC_URL: "https://aelf-node.example/rpc/",
    AELF_NODE_TDVV_RPC_URL: "https://tdvv-node.example/rpc/",
    EFOREST_TOKEN_AELF_MULTITOKEN_CONTRACT: multiTokenAelf,
    EFOREST_TOKEN_AELF_SYMBOL_REGISTER_CONTRACT: symbolRegister,
    EFOREST_TOKEN_AELF_TOKEN_ADAPTER_CONTRACT: tokenAdapter,
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: address("F", "AELF"),
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: multiTokenTdvv,
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: address("G", "tDVV")
  });
  return {
    ...loaded,
    eforest: {
      ...loaded.eforest,
      chains: {
        AELF: {
          writeEnabled: true,
          contracts: {
            collection: tokenAdapter,
            multiToken: multiTokenAelf,
            market: address("H", "AELF")
          }
        },
        tDVV: {
          writeEnabled: true,
          contracts: {
            collection: address("I", "tDVV"),
            multiToken: multiTokenTdvv,
            market: address("J", "tDVV")
          }
        }
      }
    }
  };
}
