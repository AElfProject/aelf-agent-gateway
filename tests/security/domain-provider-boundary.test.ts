import { readFile, readdir } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ContractViewAdapter } from "../../src/adapters/contract-view-adapter.js";
import { DomainChainReadAdapter } from "../../src/adapters/domain-chain-read-adapter.js";
import { EforestRuntimeSdk } from "../../src/adapters/eforest-runtime-sdk.js";
import { loadDomainProviderConfig } from "../../src/config/domain-providers.js";

const root = process.cwd();
const providerPackages = [
  "@awaken-finance/agent-kit",
  "@tomorrowdao/agent-skills",
  "@eforest-finance/agent-skills",
  "@portkey/eoa-agent-skills",
  "@portkey/ca-agent-skills"
] as const;
const approvedImports: Readonly<Record<string, readonly string[]>> = {
  "@awaken-finance/agent-kit": ["scripts/provider-skill-entrypoints/awaken.ts"],
  "@tomorrowdao/agent-skills": ["scripts/provider-skill-entrypoints/tomorrowdao.ts"],
  "@eforest-finance/agent-skills": ["scripts/provider-skill-entrypoints/eforest.ts"],
  "@portkey/eoa-agent-skills": [
    "provider-worker/providers/eoa.ts",
    "scripts/provider-skill-entrypoints/portkey-eoa.ts"
  ],
  "@portkey/ca-agent-skills": ["provider-worker/providers/ca.ts"]
};

describe("domain provider security architecture", () => {
  it("allows provider package imports only in curated read bridges or worker signer integration", async () => {
    const files = await sourceFiles(["src", "provider-worker", "scripts/provider-skill-entrypoints"]);
    const violations: string[] = [];
    for (const file of files) {
      const source = await readFile(resolve(root, file), "utf8");
      for (const packageName of providerPackages) {
        if (!importsPackage(source, packageName)) continue;
        const allowed = approvedImports[packageName] ?? [];
        if (!allowed.includes(file)) violations.push(`${file} imports ${packageName}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps curated domain read bridges free of write, generic-dispatch, and signer APIs", async () => {
    const readBridges = [
      "scripts/provider-skill-entrypoints/awaken.ts",
      "scripts/provider-skill-entrypoints/tomorrowdao.ts",
      "scripts/provider-skill-entrypoints/eforest.ts"
    ];
    const forbidden = /\b(?:sendTransaction|signTransaction|signAndSend|writeContract|executeSkill|executeCommand|genericDispatch|createProposal|createCollection|createItem|listWithFixedPrice|batchBuyNow|transferFrom)\b/u;
    const violations: string[] = [];
    for (const file of readBridges) {
      const source = await readFile(resolve(root, file), "utf8");
      if (forbidden.test(source)) violations.push(file);
    }
    expect(violations).toEqual([]);
  });

  it("normalizes the concrete eForest read surface without exposing a generic provider call", async () => {
    let listingExpiry = "2040-01-01T00:00:00.000Z";
    const fetchFn = async (input: string | URL): Promise<Response> => {
      const path = new URL(input).pathname;
      const isCollectionDetail = path.includes("/nft/nft-collection/");
      const isItemDetail = path.endsWith("/nft/nft-info");
      const item = isCollectionDetail
        ? {
            id: "collection-id",
            symbol: "ART-1",
            name: "Collection",
            description: "Description",
            owner: "owner",
            issuer: "issuer",
            totalSupply: "10",
            itemCount: 2,
            imageUrl: "https://image.test/collection.png",
            metadata: { genre: "art" }
          }
        : isItemDetail
          ? {
              id: "item-id",
              symbol: "ART-1",
              collectionSymbol: "ART-0",
              name: "Item",
              description: "Item description",
              owner: "owner",
              issuer: "issuer",
              supply: "1",
              burnable: false,
              imageUrl: "https://image.test/item.png",
              metadata: { rarity: "one" }
            }
          : {
              symbol: "ART-1",
              id: "listing-1",
              owner: "seller",
              quantity: "1",
              purchaseToken: { symbol: "ELF", decimals: 8 },
              price: "5",
              publicTime: "2030-01-01T00:00:00.000Z",
              nftDecimals: 0,
              expireTime: listingExpiry,
              status: "ACTIVE"
            };
      const body = isCollectionDetail || isItemDetail ? { data: item } : { data: { items: [item] } };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    };
    const chainReader = {
      getActiveListingAllowance: async () => ({ allowance: "2", totalAmount: "1" }),
      getTotalOfferAmount: async () => ({ allowance: "20", totalAmount: "10" })
    } as unknown as DomainChainReadAdapter;
    const sdk = new EforestRuntimeSdk({
      fetchFn,
      chainReader,
      now: () => new Date("2030-01-01T00:00:00.000Z"),
      quoteTtlMs: 60_000
    });

    await expect(sdk.getCollection("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", collectionId: "collection-id"
    }))
      .resolves.toMatchObject({ name: "Collection", itemCount: 2, metadata: { genre: "art" } });
    await expect(sdk.getItem("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", itemId: "item-id", owner: "owner"
    }))
      .resolves.toMatchObject({ name: "Item", burnable: false, metadata: { rarity: "one" } });
    await expect(sdk.getMarketDetail("https://forest.test/", { chainId: "AELF", symbol: "ART-1" }))
      .resolves.toMatchObject({
        listingId: "listing-1",
        paymentSymbol: "ELF",
        paymentDecimals: 8,
        priceRaw: "5",
        price: "0.00000005"
      });
    await expect(sdk.getPriceQuote("https://forest.test/", {
      chainId: "AELF",
      symbol: "ART-1",
      quantity: "2"
    })).resolves.toMatchObject({ totalPrice: "0.0000001", expiresAt: "2030-01-01T00:01:00.000Z" });
    listingExpiry = "2030-01-01T00:00:30.000Z";
    await expect(sdk.getPriceQuote("https://forest.test/", {
      chainId: "AELF",
      symbol: "ART-1",
      quantity: "1",
      paymentSymbol: "ELF"
    })).resolves.toMatchObject({ expiresAt: listingExpiry });
    await expect(sdk.getActiveListingAllowance("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", owner: "owner"
    })).resolves.toMatchObject({ allowance: "2", totalAmount: "1" });
    await expect(sdk.getTotalOfferAmount("https://forest.test/", {
      chainId: "AELF", buyer: "buyer", paymentSymbol: "ELF"
    })).resolves.toMatchObject({ allowance: "20", totalAmount: "10" });
    expect("dispatch" in sdk).toBe(false);
    expect("sign" in sdk).toBe(false);
  });

  it("uses only narrow contract views for domain allowance, market and DAO vote context", async () => {
    const calls: string[] = [];
    const contracts = {
      collection: "C".repeat(48),
      dao: "D".repeat(48),
      market: "M".repeat(48),
      multiToken: "T".repeat(48),
      proposal: "P".repeat(48),
      vote: "V".repeat(48)
    };
    const contractView = new ContractViewAdapter({
      async viewContract(input) {
        calls.push(input.methodName);
        const values: Record<string, Record<string, unknown>> = {
          GetAllowance: { allowance: "7" },
          GetBalance: { balance: "11" },
          GetTokenInfo: { decimals: 8 },
          GetTotalEffectiveListedNFTAmount: { value: "3" },
          GetTotalOfferAmount: { amount: "4" },
          GetVotingItem: {
            tokenContract: contracts.multiToken,
            acceptedSymbol: "ELF",
            votingStartAt: "2029-12-31T00:00:00.000Z",
            votingEndAt: "2030-01-02T00:00:00.000Z",
            withoutLockToken: true
          },
          GetVotingRecord: { amount: "0" }
        };
        return { value: values[input.methodName] };
      }
    });
    const defaults = loadDomainProviderConfig({});
    const adapter = new DomainChainReadAdapter({
      contractView,
      rpcUrls: { AELF: "https://rpc.test/" },
      config: {
        ...defaults,
        tomorrowDao: {
          ...defaults.tomorrowDao,
          chains: {
            AELF: {
              writeEnabled: true,
              contracts: { dao: contracts.dao, proposal: contracts.proposal, vote: contracts.vote }
            },
            tDVV: { writeEnabled: false }
          }
        },
        eforest: {
          ...defaults.eforest,
          chains: {
            AELF: {
              writeEnabled: true,
              contracts: {
                collection: contracts.collection,
                multiToken: contracts.multiToken,
                market: contracts.market
              }
            },
            tDVV: { writeEnabled: false }
          }
        }
      }
    });

    await expect(adapter.getAllowance({
      chainId: "AELF", owner: "owner", spender: "spender", symbol: "ELF", tokenContract: contracts.multiToken
    })).resolves.toMatchObject({ amount: "7", symbol: "ELF" });
    await expect(adapter.getAllowance({
      chainId: "AELF", owner: "owner", spender: "spender", paymentSymbol: "ELF", tokenContract: contracts.multiToken
    })).resolves.toMatchObject({ amount: "7", paymentSymbol: "ELF" });
    await expect(adapter.getBalance({
      chainId: "AELF", owner: "owner", symbol: "ART-1", tokenContract: contracts.multiToken
    })).resolves.toMatchObject({ amount: "11" });
    await expect(adapter.getTokenInfo({
      chainId: "AELF", symbol: "ELF", tokenContract: contracts.multiToken
    })).resolves.toMatchObject({ decimals: 8 });
    await expect(adapter.getActiveListingAllowance({
      chainId: "AELF", symbol: "ART-1", owner: "owner"
    })).resolves.toEqual({ allowance: "7", totalAmount: "3" });
    await expect(adapter.getTotalOfferAmount({
      chainId: "AELF", buyer: "buyer", paymentSymbol: "ELF"
    })).resolves.toEqual({ allowance: "7", totalAmount: "4" });
    await expect(adapter.getVoteContext({} as never, {
      chainId: "AELF",
      daoId: "dao-id",
      proposalId: "proposal-id",
      votingItemId: "voting-item-id",
      walletId: "wallet-id",
      address: "owner",
      assertedVotingToken: "ELF",
      voteContract: contracts.vote
    })).resolves.toMatchObject({ canVote: true, hasVoted: false, voteMechanism: "UNIQUE_VOTE" });
    await expect(adapter.simulateVote({
      chainId: "AELF",
      fromAddress: "owner",
      voteContract: contracts.vote,
      votingItemId: "voting-item-id",
      voteOptionValue: 1,
      voteAmount: "1",
      paramsDigest: "a".repeat(64)
    })).resolves.toMatchObject({ methodName: "Vote", paramsDigest: "a".repeat(64) });
    await expect(adapter.createAwakenViewInvoker()({
      rpcUrl: "https://rpc.test/",
      contractAddress: contracts.multiToken,
      methodName: "GetBalance",
      args: { owner: "owner" }
    })).resolves.toEqual({ balance: "11" });
    expect(calls).toEqual(expect.arrayContaining([
      "GetAllowance",
      "GetBalance",
      "GetTokenInfo",
      "GetVotingItem",
      "GetVotingRecord"
    ]));
  });

  it("fails the concrete eForest reader closed for unavailable or malformed payloads", async () => {
    let status = 200;
    let payload: unknown = {
      items: [{
        id: "collection-id",
        symbol: "ART-1",
        name: "Collection",
        owner: "owner",
        issuer: "issuer",
        totalSupply: "1",
        itemCount: "0"
      }]
    };
    const sdk = new EforestRuntimeSdk({
      chainReader: {} as DomainChainReadAdapter,
      fetchFn: async () => new Response(JSON.stringify(payload), { status })
    });

    await expect(sdk.getCollection("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", owner: "owner"
    })).resolves.toMatchObject({ totalSupply: "1", itemCount: 0 });
    payload = { items: [] };
    await expect(sdk.getCollection("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", owner: "owner"
    })).rejects.toThrow(/exactly one/u);
    payload = { items: [{
      id: "collection-id",
      symbol: "ART-1",
      name: "Collection",
      owner: "owner",
      issuer: "issuer",
      totalSupply: "1",
      itemCount: 0,
      metadata: { invalid: 1 }
    }] };
    await expect(sdk.getCollection("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", owner: "owner"
    })).rejects.toThrow(/metadata/u);
    status = 503;
    await expect(sdk.getCollection("https://forest.test/", {
      chainId: "AELF", symbol: "ART-1", owner: "owner"
    })).rejects.toThrow(/HTTP 503/u);
  });
});

function importsPackage(source: string, packageName: string): boolean {
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    `(?:from\\s+|import\\s*\\(|require\\s*\\(|importer\\s*\\()[^\\n]*${escaped}`,
    "u"
  ).test(source);
}

async function sourceFiles(directories: readonly string[]): Promise<string[]> {
  const files: string[] = [];
  for (const directory of directories) await walk(resolve(root, directory), files);
  return files;
}

async function walk(directory: string, files: string[]): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(path, files);
    } else if (/\.(?:ts|mts|cts|js|mjs|cjs)$/u.test(entry.name)) {
      files.push(relative(root, path));
    }
  }
}
