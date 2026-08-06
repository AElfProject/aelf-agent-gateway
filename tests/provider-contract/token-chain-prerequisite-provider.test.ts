import { describe, expect, it, vi } from "vitest";
import type { AelfNodeAdapter, AelfTransactionResult } from "../../src/adapters/aelf-node-adapter.js";
import {
  ContractViewAdapter,
  type ContractViewProvider,
  type ContractViewProviderInput
} from "../../src/adapters/contract-view-adapter.js";
import { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";

const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;
const ownerAelf = address("A", "AELF");
const ownerTdvv = address("A", "tDVV");
const multiTokenAelf = address("B", "AELF");
const symbolRegister = address("C", "AELF");
const tokenAdapter = address("D", "AELF");
const proxyAelf = address("E", "AELF");
const multiTokenTdvv = address("F", "tDVV");
const proxyTdvv = address("G", "tDVV");
const proxyIssuer = address("H", "tDVV");
const purchaseTxId = "1".repeat(64);
const createTxId = "2".repeat(64);
const proxyAccountHash = "3".repeat(64);

describe("production Token chain prerequisite reader", () => {
  it("derives an owned confirmed SEED from the exact AELF purchase transaction and typed views", async () => {
    const harness = createHarness();

    await expect(
      harness.adapter.resolveConfirmedSeed({
        owner: ownerAelf,
        walletId: "wallet_token",
        purchasePrepareId: "prep_purchase",
        purchaseTxId,
        tokenSymbol: "AGENT"
      })
    ).resolves.toEqual({
      chainId: "AELF",
      purchasePrepareId: "prep_purchase",
      purchaseTxId,
      seedSymbol: "SEED-321",
      tokenSymbol: "AGENT"
    });

    expect(harness.node.getTransactionResult).toHaveBeenCalledWith({
      chainId: "AELF",
      txId: purchaseTxId
    });
    expect(harness.views).toEqual([
      {
        chainId: "AELF",
        contractAddress: multiTokenAelf,
        methodName: "GetTokenInfo",
        params: { symbol: "SEED-321" }
      },
      {
        chainId: "AELF",
        contractAddress: multiTokenAelf,
        methodName: "GetBalance",
        params: { owner: ownerAelf, symbol: "SEED-321" }
      }
    ]);
  });

  it("accepts canonical-equivalent base addresses returned by the AELF node", async () => {
    const harness = createHarness({
      purchaseTransaction: {
        from: "A".repeat(48),
        to: "C".repeat(48)
      }
    });

    await expect(
      harness.adapter.resolveConfirmedSeed({
        owner: ownerAelf,
        walletId: "wallet_token",
        purchasePrepareId: "prep_purchase",
        purchaseTxId,
        tokenSymbol: "AGENT"
      })
    ).resolves.toMatchObject({ seedSymbol: "SEED-321" });
  });

  it("derives confirmed create/token/proxy state from one AELF transaction and tDVV views", async () => {
    const harness = createHarness();

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).resolves.toEqual({
      chainId: "tDVV",
      createPrepareId: "prep_create",
      createTxId,
      symbol: "AGENT",
      proxyIssuer,
      proxyAccountHash,
      totalSupply: "1000",
      issuedSupply: "100"
    });

    expect(harness.node.getTransactionResult).toHaveBeenCalledWith({
      chainId: "AELF",
      txId: createTxId
    });
    expect(harness.views).toEqual([
      {
        chainId: "tDVV",
        contractAddress: multiTokenTdvv,
        methodName: "GetTokenInfo",
        params: { symbol: "AGENT" }
      },
      {
        chainId: "tDVV",
        contractAddress: proxyTdvv,
        methodName: "GetProxyAccountByProxyAccountAddress",
        params: { address: proxyIssuer }
      }
    ]);
  });

  it.each([
    ["pending", { status: "PENDING" }],
    ["failed", { status: "FAILED" }],
    ["wrong chain", { chainId: "tDVV" }],
    ["wrong tx", { txId: "9".repeat(64) }],
    ["wrong owner", { from: address("Z", "AELF") }],
    ["wrong purchase target", { to: tokenAdapter }]
  ] as const)("fails closed for %s purchase transaction evidence before contract views", async (_name, override) => {
    const harness = createHarness({ purchaseTransaction: override });

    await expect(
      harness.adapter.resolveConfirmedSeed({
        owner: ownerAelf,
        walletId: "wallet_token",
        purchasePrepareId: "prep_purchase",
        purchaseTxId,
        tokenSymbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.views).toEqual([]);
  });

  it.each([
    ["missing SEED event", { seedLog: false }],
    ["unowned SEED", { seedBalance: "0" }],
    ["mismatched SEED info", { seedInfoSymbol: "SEED-999" }]
  ] as const)("fails closed for %s without substituting another action", async (_name, override) => {
    const harness = createHarness(override);

    await expect(
      harness.adapter.resolveConfirmedSeed({
        owner: ownerAelf,
        walletId: "wallet_token",
        purchasePrepareId: "prep_purchase",
        purchaseTxId,
        tokenSymbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
  });

  it.each([
    ["wrong create target", { createTransaction: { to: symbolRegister } }],
    ["missing side-chain token", { tokenInfoSymbol: "OTHER" }],
    ["wrong side-chain owner", { tokenOwner: address("Z", "tDVV") }],
    ["wrong proxy hash", { proxyHash: "not-a-hash" }],
    ["issued above supply", { totalSupply: "99", issuedSupply: "100" }]
  ] as const)("fails closed for %s create evidence", async (_name, override) => {
    const harness = createHarness(override);

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
  });

  it("uses only the reviewed node result and contract-view read methods", async () => {
    const harness = createHarness();
    await harness.adapter.resolveConfirmedSeed({
      owner: ownerAelf,
      walletId: "wallet_token",
      purchasePrepareId: "prep_purchase",
      purchaseTxId,
      tokenSymbol: "AGENT"
    });
    harness.views.length = 0;
    await harness.adapter.resolveConfirmedCreate({
      ownerAelf,
      ownerTdvv,
      walletId: "wallet_token",
      createPrepareId: "prep_create",
      createTxId,
      symbol: "AGENT"
    });

    expect(harness.views.map(({ methodName }) => methodName)).toEqual([
      "GetTokenInfo",
      "GetProxyAccountByProxyAccountAddress"
    ]);
    expect(JSON.stringify(harness.views)).not.toMatch(
      /Approve|Buy|CreateToken|ForwardCall|Issue|saveToken|syncToken/iu
    );
  });
});

function createHarness(options: {
  purchaseTransaction?: Partial<AelfTransactionResult>;
  createTransaction?: Partial<AelfTransactionResult>;
  seedLog?: boolean;
  seedBalance?: string;
  seedInfoSymbol?: string;
  tokenInfoSymbol?: string;
  tokenOwner?: string;
  proxyHash?: string;
  totalSupply?: string;
  issuedSupply?: string;
} = {}) {
  const views: ContractViewProviderInput[] = [];
  const node: AelfNodeAdapter = {
    getTransactionResult: vi.fn(async (input) => {
      if (input.txId === purchaseTxId) {
        return transaction({
          txId: purchaseTxId,
          to: symbolRegister,
          rawDetails: {
            Logs: options.seedLog === false ? [] : [seedCreatedLog("SEED-321")]
          },
          ...options.purchaseTransaction
        });
      }
      return transaction({
        txId: createTxId,
        to: tokenAdapter,
        rawDetails: {},
        ...options.createTransaction
      });
    })
  };
  const provider: ContractViewProvider = {
    async viewContract(input) {
      views.push(input);
      if (input.chainId === "AELF" && input.methodName === "GetTokenInfo") {
        return {
          symbol: options.seedInfoSymbol ?? "SEED-321",
          issuer: ownerAelf,
          totalSupply: "1",
          supply: "1"
        };
      }
      if (input.chainId === "AELF" && input.methodName === "GetBalance") {
        return { balance: options.seedBalance ?? "1" };
      }
      if (input.chainId === "tDVV" && input.methodName === "GetTokenInfo") {
        return {
          symbol: options.tokenInfoSymbol ?? "AGENT",
          issuer: proxyIssuer,
          owner: options.tokenOwner ?? ownerTdvv,
          totalSupply: options.totalSupply ?? "1000",
          supply: options.issuedSupply ?? "100"
        };
      }
      if (input.methodName === "GetProxyAccountByProxyAccountAddress") {
        return { proxyAccountHash: options.proxyHash ?? proxyAccountHash };
      }
      throw new Error(`Unexpected contract view ${input.chainId}:${input.methodName}`);
    }
  };
  const adapter = new DomainChainReadAdapter({
    contractView: new ContractViewAdapter(provider),
    config: tokenProviderConfig(),
    aelfNode: node
  });
  return { adapter, node, views };
}

function transaction(override: Partial<AelfTransactionResult>): AelfTransactionResult {
  return {
    chainId: "AELF",
    txId: purchaseTxId,
    status: "CONFIRMED",
    from: ownerAelf,
    to: symbolRegister,
    rawDetails: {},
    ...override
  };
}

function seedCreatedLog(seedSymbol: string) {
  return {
    Name: "SeedCreated",
    Indexed: [Buffer.from(`\u000a${seedSymbol}`, "utf8").toString("base64")],
    NonIndexed: ""
  };
}

function tokenProviderConfig() {
  return loadDomainProviderConfig({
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
    EFOREST_TOKEN_AELF_PROXY_CONTRACT: proxyAelf,
    EFOREST_TOKEN_TDVV_MULTITOKEN_CONTRACT: multiTokenTdvv,
    EFOREST_TOKEN_TDVV_PROXY_CONTRACT: proxyTdvv
  });
}
