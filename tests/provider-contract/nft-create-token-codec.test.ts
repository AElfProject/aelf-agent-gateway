// @ts-expect-error The pinned aelf-sdk runtime does not publish TypeScript declarations.
import AElf from "aelf-sdk";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { assertNftOperationPayload } from "../../src/domain/nft-operation.js";
import {
  buildNftBuyApproveContractCall,
  buildNftBuyContractCall,
  buildNftListContractCall,
  buildNftTransferContractCall,
  buildTokenAdapterCreateInput
} from "../../src/services/nft-write-service.js";

const owner = AElf.wallet.createNewWallet().address;
const seller = AElf.wallet.createNewWallet().address;
const market = AElf.wallet.createNewWallet().address;
const token = AElf.wallet.createNewWallet().address;

describe("eForest NFT ABI evidence", () => {
  it("matches the pinned 0.4.3 Create Token via TokenAdapter dry-run exactly", async () => {
    const pinnedModulePath = "@eforest-finance/agent-skills/src/core/token.ts";
    const { createToken } = await import(/* @vite-ignore */ pinnedModulePath) as unknown as {
      createToken: (config: Record<string, unknown>, input: Record<string, unknown>, dryRun: boolean) => Promise<{
        steps: Array<{ action: string; contract: string; method: string; params: Record<string, unknown> }>;
      }>;
    };
    const createInput = buildTokenAdapterCreateInput({
      symbol: "ART-0",
      tokenName: "Agent Art",
      seedSymbol: "SEED-321",
      totalSupply: "7",
      issuer: owner,
      isBurnable: true,
      issueChainId: 1_866_392,
      owner,
      imageUri: "ipfs://agent-art"
    });
    const result = await createToken({
      apiUrl: "https://api.invalid",
      cmsUrl: "https://cms.invalid",
      connectUrl: "https://connect.invalid",
      rpcUrls: { AELF: "https://aelf.invalid", tDVV: "https://tdvv.invalid", tDVW: "https://tdvw.invalid" },
      contracts: { mainChainAddress: token, tokenAdapterMainAddress: market },
      signer: {} as never,
      wallet: {} as never,
      walletAddress: owner
    }, {
      symbol: "ART-0",
      tokenName: "Agent Art",
      seedSymbol: "SEED-321",
      totalSupply: "7",
      decimals: 0,
      issuer: owner,
      isBurnable: true,
      issueChain: "tDVV",
      tokenImage: "ipfs://agent-art"
    }, true);
    const step = result.steps.find(
      ({ action }) => action === "Create Token via TokenAdapter"
    );

    expect(step).toEqual({
      action: "Create Token via TokenAdapter",
      contract: "TokenAdapter",
      method: "CreateToken",
      params: createInput
    });
    expect(createInput.externalInfo).toEqual({ value: { __ft_image_uri: "ipfs://agent-art" } });
    expect(codecRoundTrip("ManagerCreateTokenInput", createInput)).toMatchObject({
      symbol: "ART-0",
      seedSymbol: "SEED-321",
      tokenName: "Agent Art",
      totalSupply: "7",
      issueChainId: 1_866_392,
      externalInfo: { value: { __ft_image_uri: "ipfs://agent-art" } }
    });
  });

  it("packs official ListWithFixedPrice, single-item BatchBuyNow, Approve and Transfer inputs", () => {
    const list = buildNftListContractCall({
      contract: market,
      symbol: "ART-1",
      quantityAtomic: "2",
      paymentSymbol: "ELF",
      paymentRawAmount: "500000001",
      durationMinutes: 60,
      startTime: "2030-01-01T00:00:00.000Z"
    });
    const approve = buildNftBuyApproveContractCall({
      contract: token,
      symbol: "ELF",
      spender: market,
      amount: "1000000002"
    });
    const buy = buildNftBuyContractCall({
      contract: market,
      symbol: "ART-1",
      seller,
      quantity: "1",
      paymentSymbol: "ELF",
      unitPriceRaw: "500000001",
      listingStartTime: "2030-01-01T00:00:00.123Z"
    });
    const transfer = buildNftTransferContractCall({
      contract: token,
      symbol: "ART-1",
      recipient: seller,
      amount: "2"
    });

    expect(list).toEqual({
      contract: market,
      method: "ListWithFixedPrice",
      contractInput: {
        symbol: "ART-1",
        price: { symbol: "ELF", amount: "500000001" },
        quantity: "2",
        duration: {
          startTime: { seconds: "1893456000", nanos: 0 },
          publicTime: { seconds: "1893456000", nanos: 0 },
          durationMinutes: 60
        },
        whitelists: { whitelists: [] },
        isWhitelistAvailable: false
      }
    });
    expect(buy).toEqual({
      contract: market,
      method: "BatchBuyNow",
      contractInput: {
        symbol: "ART-1",
        fixPriceList: [{
          offerTo: seller,
          quantity: "1",
          price: { symbol: "ELF", amount: "500000001" },
          startTime: { seconds: "1893456000", nanos: 123_000_000 }
        }]
      }
    });
    expect(codecRoundTrip("ListWithFixedPriceInput", list.contractInput)).toMatchObject(list.contractInput);
    expect(codecRoundTrip("BatchBuyNowInput", buy.contractInput)).toMatchObject(buy.contractInput);
    expect(codecRoundTrip("ApproveInput", approve.contractInput)).toMatchObject({
      symbol: "ELF",
      amount: "1000000002"
    });
    expect(codecRoundTrip("TransferInput", transfer.contractInput)).toMatchObject({
      symbol: "ART-1",
      amount: "2",
      memo: ""
    });

    assertNftOperationPayload("NFT_LIST", list);
    assertNftOperationPayload("NFT_BUY_APPROVE", approve);
    assertNftOperationPayload("NFT_BUY", buy);
    assertNftOperationPayload("NFT_TRANSFER", transfer);
    expect(() => assertNftOperationPayload("NFT_BUY", {
      ...buy,
      contractInput: { ...(buy.contractInput as object), maxPayment: "11" }
    })).toThrow(/Unexpected public payload field/iu);
    expect(() => assertNftOperationPayload("NFT_LIST", {
      contract: market,
      method: "ListWithFixedPrice",
      contractInput: { symbol: "ART-1" }
    })).toThrow(/price|quantity|duration/iu);
  });

  it.runIf(process.env.EFOREST_LIVE_DESCRIPTOR_TESTS === "true")(
    "matches the recorded tDVV market and MultiToken descriptor hashes",
    async () => {
      const endpoint = "https://tdvv-public-node.aelf.io/api/blockChain/contractFileDescriptorSet";
      const descriptors = [
        ["2cGT3RZZy6UJJ3eJPZdWMmuoH2TZBihvMtAtKvLJUaBnvskK2x", "9346d1f9f40ecdbd9e8a3e0954ca86e1b30852e3abe21b5d285003e8c4a6d7e7"],
        ["7RzVGiuVWkvL4VfVHdZfQF2Tri3sgLe9U991bohHFfSRZXuGX", "45171014906803747607169e488392111bae28c6f53f413118078990716979f8"]
      ] as const;
      for (const [address, expectedHash] of descriptors) {
        const response = await fetch(`${endpoint}?address=${encodeURIComponent(address)}`);
        expect(response.ok).toBe(true);
        const base64 = await response.json() as string;
        expect(createHash("sha256").update(Buffer.from(base64, "base64")).digest("hex")).toBe(expectedHash);
      }
    }
  );
});

function codecRoundTrip(typeName: string, input: Record<string, unknown>): Record<string, unknown> {
  const type = codecRoot.lookupType(`Codec.${typeName}`);
  const wireInput = encodeAddresses(typeName, input);
  const message = type.fromObject(wireInput);
  const error = type.verify(message);
  if (error !== null) {
    throw new Error(error);
  }
  const bytes = type.encode(message).finish();
  expect(bytes.byteLength).toBeGreaterThan(0);
  const decoded = type.toObject(type.decode(bytes), {
    longs: String,
    bytes: Buffer,
    arrays: true,
    objects: true,
    defaults: typeName === "TransferInput" || typeName === "ListWithFixedPriceInput"
  }) as Record<string, unknown>;
  return decodeAddresses(typeName, decoded);
}

function encodeAddresses(typeName: string, input: Record<string, unknown>): Record<string, unknown> {
  const address = (value: unknown) => ({ value: Buffer.from(AElf.utils.decodeAddressRep(String(value)), "hex") });
  if (typeName === "ManagerCreateTokenInput") {
    return { ...input, issuer: address(input.issuer), owner: address(input.owner) };
  }
  if (typeName === "BatchBuyNowInput") {
    return {
      ...input,
      fixPriceList: (input.fixPriceList as Array<Record<string, unknown>>).map((item) => ({
        ...item,
        offerTo: address(item.offerTo)
      }))
    };
  }
  if (typeName === "ApproveInput") {
    return { ...input, spender: address(input.spender) };
  }
  if (typeName === "TransferInput") {
    return { ...input, to: address(input.to) };
  }
  return input;
}

function decodeAddresses(typeName: string, input: Record<string, unknown>): Record<string, unknown> {
  const address = (value: unknown): string => {
    const bytes = (value as { value: Buffer }).value;
    return AElf.utils.encodeAddressRep(Buffer.from(bytes).toString("hex"));
  };
  if (typeName === "BatchBuyNowInput") {
    return {
      ...input,
      fixPriceList: (input.fixPriceList as Array<Record<string, unknown>>).map((item) => ({
        ...item,
        offerTo: address(item.offerTo)
      }))
    };
  }
  return input;
}

// Field ids are copied from eforest-finance/forest-contract@b35a29c and the
// TokenAdapter descriptor mirrored by forest-server@46b36db. Encoding uses the
// protobuf runtime exported by the pinned aelf-sdk dependency.
const codecRoot = AElf.pbjs.Root.fromJSON({
  nested: {
    aelf: { nested: { Address: { fields: { value: { type: "bytes", id: 1 } } } } },
    google: { nested: { protobuf: { nested: {
      Timestamp: { fields: { seconds: { type: "int64", id: 1 }, nanos: { type: "int32", id: 2 } } }
    } } } },
    Codec: { nested: {
      ExternalInfos: { fields: { value: { keyType: "string", type: "string", id: 1 } } },
      ManagerCreateTokenInput: { fields: {
        symbol: { type: "string", id: 1 }, seedSymbol: { type: "string", id: 2 },
        amount: { type: "int64", id: 3 }, memo: { type: "string", id: 4 },
        tokenName: { type: "string", id: 5 }, totalSupply: { type: "int64", id: 6 },
        decimals: { type: "int32", id: 7 }, issuer: { type: "aelf.Address", id: 8 },
        isBurnable: { type: "bool", id: 9 }, lockWhiteList: { rule: "repeated", type: "aelf.Address", id: 10 },
        issueChainId: { type: "int32", id: 11 }, externalInfo: { type: "ExternalInfos", id: 12 },
        owner: { type: "aelf.Address", id: 13 }
      } },
      Price: { fields: { symbol: { type: "string", id: 1 }, amount: { type: "int64", id: 2 } } },
      ListWithFixedPriceDuration: { fields: {
        startTime: { type: "google.protobuf.Timestamp", id: 1 },
        publicTime: { type: "google.protobuf.Timestamp", id: 2 },
        durationMinutes: { type: "int32", id: 3 }
      } },
      AddressList: { fields: { value: { rule: "repeated", type: "aelf.Address", id: 1 } } },
      PriceTagInfo: { fields: {
        tagName: { type: "string", id: 1 }, price: { type: "Price", id: 2 }
      } },
      WhitelistInfo: { fields: {
        priceTag: { type: "PriceTagInfo", id: 1 }, addressList: { type: "AddressList", id: 2 }
      } },
      WhitelistInfoList: { fields: {
        whitelists: { rule: "repeated", type: "WhitelistInfo", id: 1 }
      } },
      ListWithFixedPriceInput: { fields: {
        symbol: { type: "string", id: 1 }, price: { type: "Price", id: 3 },
        quantity: { type: "int64", id: 4 }, duration: { type: "ListWithFixedPriceDuration", id: 5 },
        whitelists: { type: "WhitelistInfoList", id: 6 },
        isWhitelistAvailable: { type: "bool", id: 8 }
      } },
      FixPrice: { fields: {
        offerTo: { type: "aelf.Address", id: 1 }, quantity: { type: "int64", id: 2 },
        price: { type: "Price", id: 3 }, startTime: { type: "google.protobuf.Timestamp", id: 4 }
      } },
      BatchBuyNowInput: { fields: {
        symbol: { type: "string", id: 1 }, fixPriceList: { rule: "repeated", type: "FixPrice", id: 2 }
      } },
      ApproveInput: { fields: {
        spender: { type: "aelf.Address", id: 1 }, symbol: { type: "string", id: 2 }, amount: { type: "int64", id: 3 }
      } },
      TransferInput: { fields: {
        to: { type: "aelf.Address", id: 1 }, symbol: { type: "string", id: 2 },
        amount: { type: "int64", id: 3 }, memo: { type: "string", id: 4 }
      } }
    } }
  }
});
