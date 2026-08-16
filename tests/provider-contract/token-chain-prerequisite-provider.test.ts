// @ts-expect-error The pinned aelf-sdk runtime does not publish TypeScript declarations.
import AElf from "aelf-sdk";
import { describe, expect, it, vi } from "vitest";
import type { AelfNodeAdapter, AelfTransactionResult } from "../../src/adapters/aelf-node-adapter.js";
import {
  ContractViewAdapter,
  OfficialAelfNodeContractViewProvider,
  type AelfNodeContractViewSdk,
  type ContractViewProviderInput
} from "../../src/adapters/contract-view-adapter.js";
import { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";

const address = (marker: string, chainId: "AELF" | "tDVV") =>
  `ELF_${marker.repeat(48)}_${chainId}`;
const ownerBaseAddress = AElf.utils.encodeAddressRep(Buffer.alloc(32, 1).toString("hex"));
const ownerAelf = `ELF_${ownerBaseAddress}_AELF`;
const ownerTdvv = `ELF_${ownerBaseAddress}_tDVV`;
const otherOwnerAelf = `ELF_${AElf.utils.encodeAddressRep(Buffer.alloc(32, 2).toString("hex"))}_AELF`;
const proxyIssuerBaseAddress = AElf.utils.encodeAddressRep(Buffer.alloc(32, 8).toString("hex"));
const multiTokenAelfBase = "B".repeat(48);
const multiTokenAelf = address("B", "AELF");
const symbolRegister = address("C", "AELF");
const tokenAdapter = address("D", "AELF");
const proxyAelf = address("E", "AELF");
const multiTokenTdvvBase = "F".repeat(48);
const multiTokenTdvv = address("F", "tDVV");
const proxyTdvvBase = "G".repeat(48);
const proxyTdvv = address("G", "tDVV");
const proxyIssuer = `ELF_${proxyIssuerBaseAddress}_tDVV`;
const purchaseTxId = "1".repeat(64);
const createTxId = "2".repeat(64);
const proxyAccountHash = "3".repeat(64);
const createInput = {
  symbol: "AGENT",
  tokenName: "Agent Token",
  seedSymbol: "SEED-321",
  totalSupply: "1000",
  decimals: 8,
  owner: ownerAelf,
  issuer: ownerAelf,
  isBurnable: true,
  issueChainId: 1_866_392,
  externalInfo: { value: { website: "https://example.invalid/token" } }
};
const seedResolverContracts = {
  workflowId: "workflow_token",
  purchaseContract: symbolRegister,
  seedTokenContract: multiTokenAelf,
  tokenAdapterContract: tokenAdapter
};
const createResolverContracts = {
  workflowId: "workflow_token",
  createContract: tokenAdapter,
  tokenContract: multiTokenTdvv,
  proxyContract: proxyTdvv,
  createInput
};

describe("production Token chain prerequisite reader", () => {
  it("derives an owned confirmed SEED from the exact AELF purchase transaction and typed views", async () => {
    const harness = createHarness();

    await expect(
      harness.adapter.resolveConfirmedSeed({
        ...seedResolverContracts,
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
        contractAddress: multiTokenAelfBase,
        methodName: "GetTokenInfo",
        params: { symbol: "SEED-321" }
      },
      {
        chainId: "AELF",
        contractAddress: multiTokenAelfBase,
        methodName: "GetBalance",
        params: { owner: ownerAelf, symbol: "SEED-321" }
      }
    ]);
  });

  it("accepts canonical-equivalent base addresses returned by the AELF node", async () => {
    const harness = createHarness({
      purchaseTransaction: {
        from: ownerBaseAddress,
        to: "C".repeat(48)
      }
    });

    await expect(
      harness.adapter.resolveConfirmedSeed({
        ...seedResolverContracts,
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
        ...createResolverContracts,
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
        contractAddress: multiTokenTdvvBase,
        methodName: "GetTokenInfo",
        params: { symbol: "AGENT" }
      },
      {
        chainId: "tDVV",
        contractAddress: proxyTdvvBase,
        methodName: "GetProxyAccountByProxyAccountAddress",
        params: { value: Buffer.alloc(32, 8) }
      }
    ]);
    expect(harness.proxyAddressBytes).toEqual([Buffer.alloc(32, 8)]);
  });

  it("rejects an unrelated confirmed TokenAdapter transaction before current-state views", async () => {
    const harness = createHarness({ createMethod: "UnrelatedMethod" });

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.views).toEqual([]);
  });

  it("rejects a confirmed CreateToken transaction with different immutable input", async () => {
    const harness = createHarness({
      createInput: { ...createInput, tokenName: "Different Token" }
    });

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT",
        createInput
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.views).toEqual([]);
  });

  it("rejects a requested symbol that differs from the exact decoded CreateToken input", async () => {
    const harness = createHarness({ tokenInfoSymbol: "OTHER" });

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "OTHER"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.views).toEqual([]);
  });

  it("rejects decoded CreateToken ownership that differs from the current wallet owner", async () => {
    const driftedInput = { ...createInput, owner: otherOwnerAelf };
    const harness = createHarness({ createInput: driftedInput });

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        createInput: driftedInput,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.views).toEqual([]);
  });

  it.each([
    ["plain hex", proxyAccountHash, proxyAccountHash],
    ["uppercase hex", "AB".repeat(32), "ab".repeat(32)],
    ["wrapped hex", { value: proxyAccountHash }, proxyAccountHash],
    ["direct Buffer bytes", Buffer.from(proxyAccountHash, "hex"), proxyAccountHash],
    [
      "direct Uint8Array bytes",
      new Uint8Array(Buffer.from(proxyAccountHash, "hex")),
      proxyAccountHash
    ],
    ["wrapped Buffer bytes", { value: Buffer.from(proxyAccountHash, "hex") }, proxyAccountHash],
    [
      "wrapped Uint8Array bytes",
      { value: new Uint8Array(Buffer.from(proxyAccountHash, "hex")) },
      proxyAccountHash
    ]
  ] as const)("accepts the official %s proxy Hash shape and exact view input", async (
    _shape,
    proxyHash,
    expectedHash
  ) => {
    const harness = createHarness({ proxyHash });

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT",
        createInput
      })
    ).resolves.toMatchObject({ proxyAccountHash: expectedHash });
    expect(harness.views.at(-1)).toEqual({
      chainId: "tDVV",
      contractAddress: proxyTdvvBase,
      methodName: "GetProxyAccountByProxyAccountAddress",
      params: { value: Buffer.alloc(32, 8) }
    });
    expect(harness.proxyAddressBytes).toEqual([Buffer.alloc(32, 8)]);
  });

  it.each([
    ["direct 31 bytes", Buffer.alloc(31, 3)],
    ["direct 33 bytes", new Uint8Array(33)],
    ["wrapped 31 bytes", { value: Buffer.alloc(31, 3) }],
    ["wrapped 33 bytes", { value: new Uint8Array(33) }],
    ["array bytes", { value: Array.from(Buffer.alloc(32, 3)) }],
    ["wrong wrapper", { hash: proxyAccountHash }],
    ["short hex", { value: "3".repeat(62) }]
  ] as const)("rejects the malformed %s proxy Hash shape", async (_shape, proxyHash) => {
    const harness = createHarness({ proxyHash });

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.views.at(-1)?.methodName).toBe("GetProxyAccountByProxyAccountAddress");
    expect(harness.proxyAddressBytes).toEqual([Buffer.alloc(32, 8)]);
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
        ...seedResolverContracts,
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
        ...seedResolverContracts,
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
    ["wrong-chain side-chain owner", { tokenOwner: ownerAelf }],
    ["malformed proxy issuer", { proxyIssuer: "not an aelf address" }],
    ["wrong-chain proxy issuer", { proxyIssuer: `ELF_${proxyIssuerBaseAddress}_AELF` }],
    ["wrong proxy hash", { proxyHash: "not-a-hash" }],
    ["issued above supply", { totalSupply: "99", issuedSupply: "100" }]
  ] as const)("fails closed for %s create evidence", async (_name, override) => {
    const harness = createHarness(override);

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
  });

  it.each([
    ["token name", { tokenName: "Different Token" }],
    ["decimals", { tokenDecimals: 6 }],
    ["burnability", { tokenIsBurnable: false }],
    ["external info", { tokenExternalInfo: { value: { website: "https://drift.invalid" } } }]
  ] as const)("fails closed for mismatched current %s state", async (_name, override) => {
    const harness = createHarness(override);

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
  });

  it.each([
    ["create", { createContract: symbolRegister }],
    ["token", { tokenContract: proxyTdvv }],
    ["proxy", { proxyContract: multiTokenTdvv }]
  ] as const)("rejects a drifted current %s contract before querying the node", async (
    _name,
    override
  ) => {
    const harness = createHarness();

    await expect(
      harness.adapter.resolveConfirmedCreate({
        ...createResolverContracts,
        ...override,
        ownerAelf,
        ownerTdvv,
        walletId: "wallet_token",
        createPrepareId: "prep_create",
        createTxId,
        symbol: "AGENT"
      })
    ).rejects.toThrow(/confirmed Token prerequisite/u);
    expect(harness.node.getTransactionResult).not.toHaveBeenCalled();
    expect(harness.views).toEqual([]);
  });

  it("uses only the reviewed node result and contract-view read methods", async () => {
    const harness = createHarness();
    await harness.adapter.resolveConfirmedSeed({
      ...seedResolverContracts,
      owner: ownerAelf,
      walletId: "wallet_token",
      purchasePrepareId: "prep_purchase",
      purchaseTxId,
      tokenSymbol: "AGENT"
    });
    harness.views.length = 0;
    await harness.adapter.resolveConfirmedCreate({
      ...createResolverContracts,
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
  tokenName?: string;
  tokenDecimals?: number;
  tokenIsBurnable?: boolean;
  tokenExternalInfo?: typeof createInput.externalInfo;
  tokenOwner?: string;
  proxyIssuer?: string;
  proxyHash?: unknown;
  totalSupply?: string;
  issuedSupply?: string;
  createMethod?: string;
  createInput?: typeof createInput;
} = {}) {
  const views: ContractViewProviderInput[] = [];
  const proxyAddressBytes: Buffer[] = [];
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
        rawDetails: {
          Transaction: {
            MethodName: options.createMethod ?? "CreateToken",
            Params: encodeCreateInput(options.createInput ?? createInput)
          }
        },
        ...options.createTransaction
      });
    })
  };
  const sdk: AelfNodeContractViewSdk = {
    async callContractView(input) {
      views.push({
        chainId: input.chainId,
        contractAddress: input.contractAddress,
        methodName: input.methodName,
        params: input.params
      });
      if (input.chainId === "AELF" && input.methodName === "GetTokenInfo") {
        return officialViewResponse({
          symbol: options.seedInfoSymbol ?? "SEED-321",
          issuer: ownerBaseAddress,
          totalSupply: "1",
          supply: "1"
        });
      }
      if (input.chainId === "AELF" && input.methodName === "GetBalance") {
        return officialViewResponse({ balance: options.seedBalance ?? "1" });
      }
      if (input.chainId === "tDVV" && input.methodName === "GetTokenInfo") {
        return officialViewResponse({
          symbol: options.tokenInfoSymbol ?? "AGENT",
          tokenName: options.tokenName ?? createInput.tokenName,
          decimals: options.tokenDecimals ?? createInput.decimals,
          isBurnable: options.tokenIsBurnable ?? createInput.isBurnable,
          externalInfo: options.tokenExternalInfo ?? createInput.externalInfo,
          issuer: options.proxyIssuer ?? proxyIssuerBaseAddress,
          owner: options.tokenOwner ?? ownerBaseAddress,
          totalSupply: options.totalSupply ?? "1000",
          supply: options.issuedSupply ?? "100"
        });
      }
      if (input.methodName === "GetProxyAccountByProxyAccountAddress") {
        const encoded = encodeOfficialAddress(input.params);
        if (encoded.byteLength !== 34) throw new Error("Official Address input encoded empty");
        const decoded = officialAddressType.decode(encoded) as { value: Uint8Array };
        proxyAddressBytes.push(Buffer.from(decoded.value));
        return officialViewResponse({
          proxyAccountHash: options.proxyHash ?? { value: Buffer.from(proxyAccountHash, "hex") }
        });
      }
      throw new Error(`Unexpected contract view ${input.chainId}:${input.methodName}`);
    }
  };
  const provider = new OfficialAelfNodeContractViewProvider({
    aelfRpcUrl: "https://aelf-node.example/",
    tdvvRpcUrl: "https://tdvv-node.example/",
    sdk
  });
  const adapter = new DomainChainReadAdapter({
    contractView: new ContractViewAdapter(provider),
    config: tokenProviderConfig(),
    aelfNode: node
  });
  return { adapter, node, views, proxyAddressBytes };
}

function officialViewResponse(data: unknown) {
  return { ok: true, data, traceId: "official-token-view" };
}

function encodeOfficialAddress(input: Record<string, unknown>): Buffer {
  const message = officialAddressType.fromObject(input);
  const error = officialAddressType.verify(message);
  if (error !== null) throw new Error(error);
  return Buffer.from(officialAddressType.encode(message).finish());
}

function encodeCreateInput(input: typeof createInput): string {
  const addressMessage = (value: string) => ({
    value: Buffer.from(
      AElf.utils.decodeAddressRep(value.replace(/^ELF_|_(?:AELF|tDVV)$/gu, "")),
      "hex"
    )
  });
  const type = tokenAdapterCodec.lookupType("ManagerCreateTokenInput");
  const message = type.fromObject({
    ...input,
    owner: addressMessage(input.owner),
    issuer: addressMessage(input.issuer)
  });
  const error = type.verify(message);
  if (error !== null) throw new Error(error);
  return Buffer.from(type.encode(message).finish()).toString("base64");
}

const tokenAdapterCodec = AElf.pbjs.Root.fromJSON({
  nested: {
    Address: { fields: { value: { type: "bytes", id: 1 } } },
    ExternalInfos: {
      fields: { value: { keyType: "string", type: "string", id: 1 } }
    },
    ManagerCreateTokenInput: {
      fields: {
        symbol: { type: "string", id: 1 },
        seedSymbol: { type: "string", id: 2 },
        amount: { type: "int64", id: 3 },
        memo: { type: "string", id: 4 },
        tokenName: { type: "string", id: 5 },
        totalSupply: { type: "int64", id: 6 },
        decimals: { type: "int32", id: 7 },
        issuer: { type: "Address", id: 8 },
        isBurnable: { type: "bool", id: 9 },
        lockWhiteList: { rule: "repeated", type: "Address", id: 10 },
        issueChainId: { type: "int32", id: 11 },
        externalInfo: { type: "ExternalInfos", id: 12 },
        owner: { type: "Address", id: 13 }
      }
    }
  }
});
const officialAddressType = tokenAdapterCodec.lookupType("Address");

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
