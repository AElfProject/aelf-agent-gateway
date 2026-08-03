import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrepareDispatchRequest } from "../../src/adapters/provider-worker-contract.js";
import {
  createPortkeyEoaSdk,
  type EoaWorkerSdk
} from "../../provider-worker/providers/eoa.js";

const roots: string[] = [];
const expectedTxId = "d".repeat(64);

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map(async (root) => await rm(root, { recursive: true, force: true })));
});

describe("official Portkey EOA SDK edge contract", () => {
  it("reads balances from the chain-specific node token contract without the asset API", async () => {
    const module = moduleFixture();
    const contractAt = vi.fn(async () => ({
      GetBalance: {
        call: async (params: unknown) => ({
          ...(params as Record<string, unknown>),
          balance: "4200000000"
        })
      }
    }));
    const sdk = await createSdk(module, { contractAt });
    const fetchMock = vi.fn().mockResolvedValueOnce(nodeResponse(true, "TDVVTOKENCONTRACT001"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sdk.getBalance({
        chainId: "tDVV",
        address: "ELF_EOAEDGEADDRESS001_tDVV",
        symbol: "ELF"
      })
    ).resolves.toEqual({ rawAmount: "4200000000", decimals: 8 });

    expect(module.getTokenBalance).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const endpoint = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(endpoint.origin).toBe(rpcUrls.tDVV);
    expect(endpoint.pathname).toBe("/api/contract/systemContractAddressByName");
    expect(endpoint.searchParams.get("contractName")).toBe("AElf.ContractNames.Token");
    expect(contractAt).toHaveBeenCalledWith(
      "TDVVTOKENCONTRACT001",
      expect.objectContaining({ address: "VIEWWALLET001" })
    );
  });

  it("recovers exactly one deterministic provisioning wallet", async () => {
    const module = moduleFixture();
    const sdk = await createSdk(module);
    const provisioningId = "provision_eoa_edge";
    const expectedName = walletName(provisioningId);

    module.listWallets.mockResolvedValueOnce([]);
    await expect(sdk.recoverWallet({ provisioningId })).resolves.toBeUndefined();
    module.listWallets.mockResolvedValueOnce([null, { name: "other", address: "OTHER" }, {
      name: expectedName,
      address: "EOAEDGEADDRESS001"
    }]);
    await expect(sdk.recoverWallet({ provisioningId })).resolves.toEqual({ address: "EOAEDGEADDRESS001" });

    module.listWallets.mockResolvedValueOnce({ wallets: [] });
    await expect(sdk.recoverWallet({ provisioningId })).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.listWallets.mockResolvedValueOnce([
      { name: expectedName, address: "EOAONE" },
      { name: expectedName, address: "EOATWO" }
    ]);
    await expect(sdk.recoverWallet({ provisioningId })).rejects.toMatchObject({
      code: "DISPATCH_INTEGRITY_ERROR"
    });
    module.listWallets.mockResolvedValueOnce([{ name: expectedName, address: "\n" }]);
    await expect(sdk.recoverWallet({ provisioningId })).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("filters NFT collections and items by chain with strict cardinality limits", async () => {
    const module = moduleFixture();
    const sdk = await createSdk(module);
    const input = { walletId: "wallet_eoa_edge", chainId: "AELF" as const, address: "EOAEDGEADDRESS001" };

    module.getNFTCollections.mockResolvedValueOnce({
      data: [
        null,
        { symbol: "WRONG", chainId: "tDVV" },
        { symbol: "FOREST", collectionName: "Forest" },
        { symbol: "ART", chainId: "AELF" }
      ]
    });
    module.getNFTItems
      .mockResolvedValueOnce({
        data: [
          null,
          { tokenId: "wrong", balance: "1", chainId: "tDVV" },
          { tokenId: "42", balance: 1, chainId: "AELF" }
        ]
      })
      .mockResolvedValueOnce({ data: [{ tokenId: "7", balance: "2" }] });
    await expect(sdk.getNfts(input)).resolves.toEqual({
      data: [
        { collection: "Forest", tokenId: "42", amountRaw: "1" },
        { collection: "ART", tokenId: "7", amountRaw: "2" }
      ]
    });

    module.getNFTCollections.mockResolvedValueOnce({});
    await expect(sdk.getNfts(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.getNFTCollections.mockResolvedValueOnce({
      data: Array.from({ length: 21 }, (_, index) => ({ symbol: `COLLECTION${index}` }))
    });
    await expect(sdk.getNfts(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.getNFTCollections.mockResolvedValueOnce({ data: [{ symbol: "FOREST" }] });
    module.getNFTItems.mockResolvedValueOnce({ items: [] });
    await expect(sdk.getNfts(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    module.getNFTCollections.mockResolvedValueOnce({ data: [{ symbol: "FOREST" }] });
    module.getNFTItems.mockResolvedValueOnce({
      data: Array.from({ length: 101 }, (_, index) => ({ tokenId: String(index), balance: "1" }))
    });
    await expect(sdk.getNfts(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("validates environment secrets and every required AElf runtime surface", async () => {
    for (const [source, environment] of [
      ["literal", {}],
      ["env:MISSING", {}],
      ["env:EMPTY", { EMPTY: "" }]
    ] as const) {
      await expect(createSdk(moduleFixture(), {}, { source, environment })).rejects.toMatchObject({
        code: "PROVIDER_UNAVAILABLE"
      });
    }

    const malformedModules: unknown[] = [
      null,
      {},
      { default: () => undefined },
      { default: Object.assign(function AElf() {}, { providers: {} }) },
      {
        default: Object.assign(function AElf() {}, {
          providers: { HttpProvider: class {} },
          wallet: {}
        })
      },
      {
        default: Object.assign(function AElf() {}, {
          providers: { HttpProvider: class {} },
          wallet: { getWalletByPrivateKey: () => ({}) },
          utils: { transaction: { getTransactionId: () => expectedTxId } }
        })
      },
      {
        default: Object.assign(function AElf() {}, {
          providers: { HttpProvider: class {} },
          wallet: { getWalletByPrivateKey: () => ({}), createNewWallet: () => ({}) },
          utils: {}
        })
      },
      {
        default: Object.assign(function AElf() {}, {
          providers: { HttpProvider: class {} },
          wallet: { getWalletByPrivateKey: () => ({}), createNewWallet: () => ({}) },
          utils: { transaction: {} }
        })
      }
    ];
    for (const aelfModule of malformedModules) {
      await expect(createSdk(moduleFixture(), {}, { aelfModule })).rejects.toMatchObject({
        code: "PROVIDER_ERROR"
      });
    }
  });

  it("signs transfer and contract writes through every supported wallet reference form", async () => {
    const module = moduleFixture();
    const controls: AelfControls = {};
    const sdk = await createSdk(module, controls);
    const fetchMock = vi.fn().mockResolvedValueOnce(nodeResponse(true, "TOKENCONTRACT001"));
    vi.stubGlobal("fetch", fetchMock);

    for (const [index, walletRef] of [
      "EOAEDGEADDRESS001",
      "portkey-eoa://wallets/EOAEDGEADDRESS001",
      "portkey-eoa://local/wallets/EOAEDGEADDRESS001"
    ].entries()) {
      await expect(
        sdk.prepareSignedTransaction(transferRequest(`dispatch_eoa_edge_${index}`, walletRef))
      ).resolves.toMatchObject({ txId: expectedTxId, signedTransaction: Buffer.from("abcd", "hex") });
    }
    expect(module.resolvePrivateKey).toHaveBeenCalledWith(expect.objectContaining({
      address: "EOAEDGEADDRESS001",
      signerMode: "explicit"
    }));
    expect(module.getChainInfo).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    controls.contract = { setvalue: { getSignedTx: async () => "abcd" } };
    await expect(sdk.prepareSignedTransaction(contractRequest())).resolves.toMatchObject({ txId: expectedTxId });

    controls.contract = { Transfer: { getSignedTx: async () => "abcd" } };
    controls.contract = {};
    await expect(sdk.prepareSignedTransaction(transferRequest("dispatch_missing_method"))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });
    controls.contract = { Transfer: {} };
    await expect(sdk.prepareSignedTransaction(transferRequest("dispatch_unsigned_method"))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });
    controls.contract = { Transfer: { getSignedTx: async () => "not-hex" } };
    await expect(sdk.prepareSignedTransaction(transferRequest("dispatch_bad_raw"))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });
    controls.contract = { Transfer: { getSignedTx: async () => "abcd" } };
    controls.txId = "bad-id";
    await expect(sdk.prepareSignedTransaction(transferRequest("dispatch_bad_txid"))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });
    controls.txId = expectedTxId;
    controls.height = "invalid";
    await expect(sdk.prepareSignedTransaction(transferRequest("dispatch_bad_height"))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });
    controls.height = 10;
    controls.hash = "\n";
    await expect(sdk.prepareSignedTransaction(transferRequest("dispatch_bad_hash"))).rejects.toMatchObject({
      code: "PROVIDER_ERROR"
    });
    controls.hash = "best-chain-hash";

    await expect(
      sdk.prepareSignedTransaction(transferRequest("dispatch_bad_wallet_ref", "https://wallets/EOA"))
    ).rejects.toMatchObject({ code: "DISPATCH_INTEGRITY_ERROR" });
    await expect(
      sdk.prepareSignedTransaction({ ...transferRequest("dispatch_unsupported"), operation: "CA_RECOVER" })
    ).rejects.toMatchObject({ code: "METHOD_NOT_SUPPORTED" });
    await expect(
      sdk.prepareSignedTransaction({
        ...contractRequest(),
        dispatchRef: "dispatch_bad_params",
        immutablePayload: {
          contractAddress: "ELF_CONTRACT_AELF",
          methodName: "SetValue",
          params: null
        }
      })
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("fails closed when the chain token contract lookup is unavailable or malformed", async () => {
    const unavailableSdk = await createSdk(moduleFixture());
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("node unavailable")));
    await expect(
      unavailableSdk.prepareSignedTransaction(transferRequest("dispatch_token_node_down"))
    ).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retriable: true });

    const malformedSdk = await createSdk(moduleFixture());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(nodeResponse(true, { address: "wrong shape" })));
    await expect(
      malformedSdk.prepareSignedTransaction(transferRequest("dispatch_bad_token_address"))
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR", retriable: false });
  });

  it("resolves view method aliases and rejects non-callable views", async () => {
    const controls: AelfControls = {
      contract: { getvalue: { call: async (params: unknown) => ({ params }) } }
    };
    const sdk = await createSdk(moduleFixture(), controls);
    const input = {
      chainId: "AELF" as const,
      contractAddress: "ELF_CONTRACT_AELF",
      methodName: "GetValue",
      params: { key: "answer" }
    };
    await expect(sdk.viewContract(input)).resolves.toEqual({ params: { key: "answer" } });
    controls.contract = { GetValue: {} };
    await expect(sdk.viewContract(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });

  it("normalizes calculated fees and rejects malformed node fee responses", async () => {
    const controls: AelfControls = {};
    const sdk = await createSdk(moduleFixture(), controls);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const input = {
      chainId: "AELF",
      fromAddress: "portkey-eoa://wallets/EOAEDGEADDRESS001",
      toAddress: "ELF_DESTINATION_AELF",
      symbol: "ELF",
      rawAmount: "100000000"
    };

    fetchMock
      .mockResolvedValueOnce(nodeResponse(true, "TOKENCONTRACT001"))
      .mockResolvedValueOnce(nodeResponse(true, {
        Success: true,
        TransactionFee: { ELF: "1000000", CPU: 2 }
      }));
    await expect(sdk.estimateTransferFee(input)).resolves.toEqual({
      fee: { ELF: 1_000_000, CPU: 2 }
    });

    controls.contract = { Transfer: { getSignedTx: async () => "not-hex" } };
    await expect(sdk.estimateTransferFee(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    controls.contract = { Transfer: { getSignedTx: async () => "abcd" } };

    for (const body of [
      { Success: false, TransactionFee: {} },
      { Success: true, TransactionFee: null },
      { Success: true, TransactionFee: { ELF: -1 } },
      { Success: true, TransactionFee: { ELF: 1.5 } },
      { Success: true, TransactionFee: { ELF: {} } },
      { Success: true, TransactionFee: { "\n": 1 } }
    ]) {
      fetchMock.mockResolvedValueOnce(nodeResponse(true, body));
      await expect(sdk.estimateTransferFee(input)).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    }

    fetchMock.mockResolvedValueOnce(nodeResponse(false, "plain node failure"));
    await expect(sdk.estimateTransferFee(input)).rejects.toBe("plain node failure");
  });

  it("normalizes node transaction ids and duplicate errors without accepting mismatched replay", async () => {
    const controls: AelfControls = {};
    const sdk = await createSdk(moduleFixture(), controls);
    const input = submitInput();

    for (const result of [
      { TransactionId: expectedTxId.toUpperCase() },
      { transactionId: expectedTxId },
      { txId: expectedTxId }
    ]) {
      controls.submit = result;
      await expect(sdk.submitSignedTransaction(input)).resolves.toEqual({ txId: expectedTxId });
    }
    for (const duplicate of [
      { Code: "DuplicateTransaction" },
      { code: "transaction_already_known" },
      { Message: "duplicate transaction" },
      { error: { Data: { message: `transaction ${expectedTxId} already exists` } } },
      new Error("already known transaction")
    ]) {
      controls.submit = duplicate;
      await expect(sdk.submitSignedTransaction(input)).resolves.toEqual({ duplicate: true });
    }

    controls.submit = { Error: { Code: "TransactionAlreadyExists", txId: "f".repeat(64) } };
    await expect(sdk.submitSignedTransaction(input)).resolves.toEqual({});
    controls.submit = { TransactionId: "invalid" };
    await expect(sdk.submitSignedTransaction(input)).resolves.toEqual({});
    controls.submit = new Error("node unavailable");
    await expect(sdk.submitSignedTransaction(input)).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      retriable: true
    });
  });
});

const rpcUrls = { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid" } as const;

async function createSdk(
  module: ReturnType<typeof moduleFixture>,
  controls: AelfControls = {},
  options: {
    source?: string;
    environment?: Readonly<Record<string, string>>;
    aelfModule?: unknown;
  } = {}
): Promise<EoaWorkerSdk> {
  const root = await mkdtemp(join(tmpdir(), "portkey-eoa-sdk-edge-"));
  roots.push(root);
  const AElf = aelfFixture(controls);
  const aelfModule = Object.prototype.hasOwnProperty.call(options, "aelfModule")
    ? options.aelfModule
    : { default: AElf };
  return await createPortkeyEoaSdk({
    network: "mainnet",
    walletPasswordSource: options.source ?? "env:PASSWORD",
    walletDir: join(root, "wallets"),
    walletContextPath: join(root, "wallet-context.json"),
    rpcUrls,
    environment: options.environment ?? { PASSWORD: "worker-password" },
    moduleImporter: async (specifier) =>
      specifier === "aelf-sdk" ? aelfModule : module
  });
}

function moduleFixture() {
  return {
    getConfig: vi.fn(() => ({})),
    createWallet: vi.fn(async (): Promise<unknown> => ({ address: "EOAEDGEADDRESS001" })),
    listWallets: vi.fn(async (): Promise<unknown> => []),
    getTokenBalance: vi.fn(async (): Promise<unknown> => ({ rawAmount: "1", decimals: 8 })),
    getTokenList: vi.fn(async (): Promise<unknown> => ({ data: [] })),
    getNFTCollections: vi.fn(async (): Promise<unknown> => ({ data: [] })),
    getNFTItems: vi.fn(async (): Promise<unknown> => ({ data: [] })),
    getChainInfo: vi.fn(async (): Promise<unknown> => [
      null,
      { chainId: "AELF", defaultToken: { address: "TOKENCONTRACT001" } },
      { chainId: "tDVV", defaultToken: { address: "TOKENCONTRACT002" } }
    ]),
    resolvePrivateKey: vi.fn(() => "private-key-inside-worker")
  };
}

interface AelfControls {
  contract?: Record<string, unknown>;
  contractAt?: (address: string, wallet: unknown) => Promise<Record<string, unknown>>;
  txId?: string;
  height?: unknown;
  hash?: unknown;
  submit?: unknown;
}

function aelfFixture(controls: AelfControls) {
  return class FakeAElf {
    static providers = { HttpProvider: class {} };
    static wallet = {
      getWalletByPrivateKey: () => ({ address: "EOAEDGEADDRESS001" }),
      createNewWallet: () => ({ address: "VIEWWALLET001" })
    };
    static utils = {
      transaction: { getTransactionId: () => controls.txId ?? expectedTxId }
    };
    chain = {
      contractAt: async (address: string, wallet: unknown) => controls.contractAt?.(address, wallet) ?? controls.contract ?? {
        Transfer: { getSignedTx: async () => "abcd" },
        SetValue: { getSignedTx: async () => "abcd" },
        GetValue: { call: async (params: unknown) => params }
      },
      getChainStatus: async () => ({
        BestChainHeight: controls.height ?? 10,
        BestChainHash: controls.hash ?? "best-chain-hash"
      }),
      sendTransaction: async () => {
        if (controls.submit instanceof Error) {
          throw controls.submit;
        }
        return (controls.submit ?? { TransactionId: expectedTxId }) as Record<string, unknown>;
      }
    };
  };
}

function transferRequest(
  dispatchRef: string,
  walletRef = "portkey-eoa://wallets/EOAEDGEADDRESS001"
): PrepareDispatchRequest {
  return {
    dispatchRef,
    prepareId: `prepare_${dispatchRef}`,
    payloadHash: "a".repeat(64),
    walletType: "EOA",
    walletRef,
    operation: "TRANSFER",
    chainId: "AELF",
    immutablePayload: {
      toAddress: "ELF_DESTINATION_AELF",
      symbol: "ELF",
      rawAmount: "100000000"
    }
  };
}

function contractRequest(): PrepareDispatchRequest {
  return {
    dispatchRef: "dispatch_contract_edge",
    prepareId: "prepare_contract_edge",
    payloadHash: "b".repeat(64),
    walletType: "EOA",
    walletRef: "portkey-eoa://wallets/EOAEDGEADDRESS001",
    operation: "CONTRACT_WRITE",
    chainId: "AELF",
    immutablePayload: {
      contractAddress: "ELF_CONTRACT_AELF",
      methodName: "setValue",
      params: { value: "42" }
    }
  };
}

function submitInput(): Parameters<EoaWorkerSdk["submitSignedTransaction"]>[0] {
  return {
    chainId: "AELF",
    signedTransaction: Buffer.from("abcd", "hex"),
    txId: expectedTxId
  };
}

function walletName(provisioningId: string): string {
  return `nyx-provision-${createHash("sha256").update(provisioningId).digest("hex")}`;
}

function nodeResponse(ok: boolean, body: unknown) {
  return {
    ok,
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    }
  };
}
