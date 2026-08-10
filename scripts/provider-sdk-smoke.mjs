import assert from "node:assert/strict";
import { createServer } from "node:http";

const txId = "a".repeat(64);
const proposalId = "b".repeat(64);
const rejectedProposalId = "c".repeat(64);
const awakenPair = {
  id: "tdvv-elf-usdt",
  address: "ELF_PAIR_TDVV",
  token0: { symbol: "ELF", decimals: 8 },
  token1: { symbol: "USDT", decimals: 6 },
  feeRate: 0.003,
  price: 0.065,
  priceUSD: 0.065,
  tvl: 1_000_000,
  volume24h: 100_000,
  valueLocked0: "100000000000",
  valueLocked1: "65000000"
};
const awakenRoute = {
  routes: [{
    amountIn: "100000",
    amountOut: "65",
    splits: 1,
    distributions: [{
      percent: 100,
      amountIn: "100000",
      amountOut: "65",
      tokens: [{ symbol: "ELF" }, { symbol: "USDT" }],
      feeRates: [30]
    }]
  }]
};
const tomorrowDaoProposal = {
  proposalId,
  proposalTitle: "Mission 15 smoke proposal",
  proposalStatus: "PENDING",
  organizationAddress: "ELF_ORGANIZATION_AELF"
};
const requestedPaths = [];
const server = createServer(async (request, response) => {
  for await (const _chunk of request) {
    // Drain request bodies so SDK keep-alive connections can close cleanly.
  }
  requestedPaths.push(request.url ?? "");
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
  response.setHeader("content-type", "application/json");

  if (requestUrl.pathname === "/api/app/trade-pairs") {
    response.end(JSON.stringify({ data: { items: [awakenPair] } }));
    return;
  }
  if (requestUrl.pathname === "/api/app/route/best-swap-routes") {
    response.end(JSON.stringify({ data: awakenRoute }));
    return;
  }
  if (requestUrl.pathname === "/api/app/networkdao/proposals") {
    response.end(JSON.stringify({
      code: "20000",
      data: { items: [tomorrowDaoProposal], totalCount: 1, skipCount: 0, maxResultCount: 2 }
    }));
    return;
  }
  if (requestUrl.pathname === "/api/app/networkdao/proposal/info") {
    if (requestUrl.searchParams.get("proposalId") === rejectedProposalId) {
      response.statusCode = 503;
      response.end(JSON.stringify({ internal: "raw-provider-payload" }));
      return;
    }
    response.end(JSON.stringify({ code: "20000", data: { proposal: tomorrowDaoProposal } }));
    return;
  }
  if (requestUrl.pathname === "/api/app/seed/search-symbol-info") {
    response.end(JSON.stringify({
      data: { symbol: "M15SMOKE", tokenPrice: { symbol: "ELF", amount: 2 }, status: 1 }
    }));
    return;
  }
  if (requestUrl.pathname === "/api/app/address/detail") {
    response.end(JSON.stringify({ code: "20000", data: { address: "ELF_SMOKE_AELF", txns: 1 } }));
    return;
  }
  if (requestUrl.pathname === "/api/app/user/assets/token") {
    response.end(
      JSON.stringify({
        data: {
          data: [{ chainId: "AELF", symbol: "ELF", balance: "1", decimals: 8 }],
          totalRecordCount: 1,
          totalBalanceInUsd: "1"
        }
      })
    );
    return;
  }
  if (requestUrl.pathname.endsWith("/api/blockChain/transactionResult")) {
    response.end(JSON.stringify({
      TransactionId: txId,
      Status: "MINED",
      Transaction: {
        MethodName: "Transfer",
        Params: JSON.stringify({ symbol: "ELF", amount: 1 })
      },
      Logs: confirmedEffectLogs(1n, 1n)
    }));
    return;
  }
  response.statusCode = 404;
  response.end(JSON.stringify({ error: "not-found" }));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address === "object");
const baseUrl = `http://127.0.0.1:${address.port}`;

process.env.AELFSCAN_API_BASE_URL = baseUrl;
process.env.PORTKEY_ASSET_API_BASE_URL = baseUrl;
process.env.PORTKEY_API_URL = baseUrl;
process.env.AELF_NODE_AELF_RPC_URL = `${baseUrl}/aelf`;
process.env.AELF_NODE_TDVV_RPC_URL = `${baseUrl}/tdvv`;
process.env.READ_PROVIDER_TIMEOUT_MS = "2000";
process.env.AELF_NODE_TIMEOUT_MS = "2000";

let aelfScan;
let portfolio;
let node;
let contractView;
try {
  const [
    { createHttpAelfScanAdapterFromEnv },
    { createOfficialPortfolioProviderFromEnv },
    nodeModule,
    viewModule,
    awakenRuntime,
    tomorrowDaoRuntime,
    eforestRuntime
  ] =
    await Promise.all([
      import("../dist/src/adapters/aelfscan-adapter.js"),
      import("../dist/src/adapters/portfolio-adapter.js"),
      import("../dist/src/adapters/aelf-node-adapter.js"),
      import("../dist/src/adapters/contract-view-adapter.js"),
      import("../dist/provider-skills/awaken-agent-kit.mjs"),
      import("../dist/provider-skills/tomorrowdao-agent-skills.mjs"),
      import("../dist/provider-skills/eforest-agent-skills.mjs")
    ]);

  aelfScan = createHttpAelfScanAdapterFromEnv();
  portfolio = createOfficialPortfolioProviderFromEnv();
  node = nodeModule.createHttpAelfNodeAdapterFromEnv();
  contractView = viewModule.createOfficialAelfNodeContractViewProviderFromEnv();
  assert(portfolio);
  assert(contractView);

  const addressResult = await aelfScan.getAddressDetail({ chainId: "AELF", address: "ELF_SMOKE_AELF" });
  const tokenResult = await portfolio.getTokenList({
    chainId: "AELF",
    address: "ELF_SMOKE_AELF",
    walletId: "smoke-wallet"
  });
  const transactionResult = await node.getTransactionResult({ chainId: "AELF", txId });
  await assert.rejects(
    contractView.viewContract({
      chainId: "AELF",
      contractAddress: "invalid",
      methodName: "GetValue",
      params: {}
    })
  );
  const awakenConfig = createAwakenConfig(baseUrl);
  const awakenPairResult = await awakenRuntime.getAwakenPair(awakenConfig, {
    token0: "ELF",
    token1: "USDT",
    feeRate: "0.3"
  });
  const awakenViewCalls = [];
  const awakenQuoteResult = await awakenRuntime.getAwakenSwapQuote(
    awakenConfig,
    { symbolIn: "ELF", symbolOut: "USDT", amountIn: "0.001" },
    async (input) => {
      awakenViewCalls.push({ methodName: input.methodName, args: input.args });
      const symbol = input.args?.symbol;
      return { symbol, decimals: symbol === "ELF" ? 8 : 6 };
    }
  );
  const tomorrowDaoContext = {
    apiBaseUrl: baseUrl,
    authToken: "smoke-read-token",
    defaultDaoChain: "tDVV",
    defaultNetworkChain: "AELF",
    timeoutMs: 2_000
  };
  const proposalListResult = await tomorrowDaoRuntime.listTomorrowDaoNetworkProposals(
    tomorrowDaoContext,
    { chainId: "AELF", skipCount: 0, maxResultCount: 2 }
  );
  const proposalDetailResult = await tomorrowDaoRuntime.getTomorrowDaoNetworkProposal(
    tomorrowDaoContext,
    { chainId: "AELF", proposalId }
  );
  const sanitizedProviderError = await tomorrowDaoRuntime.getTomorrowDaoNetworkProposal(
    tomorrowDaoContext,
    { chainId: "AELF", proposalId: rejectedProposalId }
  );
  const seedQuoteResult = await eforestRuntime.getEforestTokenSeedQuote(
    `${baseUrl}/api`,
    "M15SMOKE",
    "FT"
  );

  assert.equal(addressResult.address, "ELF_SMOKE_AELF");
  assert.equal(tokenResult.tokens[0].symbol, "ELF");
  assert.equal(transactionResult.status, "CONFIRMED");
  assert.equal(awakenPairResult.id, "tdvv-elf-usdt");
  assert.deepEqual(awakenQuoteResult, {
    amountIn: "0.001",
    amountOut: "0.000065",
    splits: 1,
    distributions: [{
      percent: 100,
      amountIn: "0.001",
      amountOut: "0.000065",
      tokens: [{ symbol: "ELF" }, { symbol: "USDT" }],
      feeRates: [30]
    }]
  });
  assert.deepEqual(awakenViewCalls, [
    { methodName: "GetTokenInfo", args: { symbol: "ELF" } },
    { methodName: "GetTokenInfo", args: { symbol: "USDT" } }
  ]);
  assert.equal(proposalListResult.success, true);
  assert.equal(proposalListResult.data.items[0].proposalId, proposalId);
  assert.equal(proposalDetailResult.success, true);
  assert.equal(proposalDetailResult.data.proposal.proposalId, proposalId);
  assert.deepEqual(seedQuoteResult, {
    symbol: "M15SMOKE",
    tokenPrice: { symbol: "ELF", amount: 2 },
    status: 1
  });
  assert.equal(sanitizedProviderError.success, false);
  const serializedProviderError = JSON.stringify(sanitizedProviderError).toLowerCase();
  for (const forbidden of ["authorization", "smoke-read-token", "raw-provider-payload", "private", "stack"]) {
    assert.equal(serializedProviderError.includes(forbidden), false);
  }

  assertRequest("/api/app/address/detail");
  assertRequest("/api/app/user/assets/token");
  assertRequest("/aelf/api/blockChain/transactionResult");
  assertRequest("/api/app/trade-pairs", {
    ChainId: "tDVV",
    Token0Symbol: "ELF",
    Token1Symbol: "USDT",
    FeeRate: "0.003"
  });
  assertRequest("/api/app/route/best-swap-routes", {
    ChainId: "tDVV",
    symbolIn: "ELF",
    symbolOut: "USDT",
    amountIn: "100000",
    routeType: "0"
  });
  assertRequest("/api/app/networkdao/proposals", {
    chainId: "AELF",
    skipCount: "0",
    maxResultCount: "2"
  });
  assertRequest("/api/app/networkdao/proposal/info", { chainId: "AELF", proposalId });
  assertRequest("/api/app/seed/search-symbol-info", { symbol: "M15SMOKE", tokenType: "FT" });

  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      runtime: "official-sdk",
      providers: ["aelfscan", "portkey-eoa", "aelf-node", "awaken", "tomorrowdao", "eforest"],
      exports: [
        "getAwakenPair",
        "getAwakenSwapQuote",
        "listTomorrowDaoNetworkProposals",
        "getTomorrowDaoNetworkProposal",
        "getEforestTokenSeedQuote"
      ]
    })}\n`
  );
} finally {
  aelfScan?.dispose?.();
  portfolio?.dispose?.();
  node?.dispose?.();
  contractView?.dispose?.();
  await new Promise((resolve) => server.close(resolve));
}

function createAwakenConfig(apiBaseUrl) {
  return {
    chainId: "tDVV",
    rpcUrl: `${apiBaseUrl}/tdvv-rpc`,
    apiBaseUrl,
    socketUrl: "",
    explorerUrl: "",
    tokenContract: "ELF_TOKEN_TDVV",
    swapHookContract: "ELF_SWAP_HOOK_TDVV",
    router: { "0.3": "ELF_ROUTER_TDVV" },
    factory: { "0.3": "ELF_FACTORY_TDVV" }
  };
}

function assertRequest(pathname, expectedQuery = {}) {
  const requestUrl = requestedPaths
    .map((path) => new URL(path, "http://127.0.0.1"))
    .find((url) => url.pathname === pathname && Object.entries(expectedQuery).every(
      ([key, value]) => url.searchParams.get(key) === value
    ));
  assert(requestUrl, `Missing bounded provider request ${pathname}`);
}

function confirmedEffectLogs(valueRaw, feeRaw) {
  return [
    {
      Name: "Transferred",
      Indexed: [protobuf([protobufStringField(3, "ELF")])],
      NonIndexed: protobuf([protobufVarintField(4, valueRaw)])
    },
    {
      Name: "TransactionFeeCharged",
      Indexed: [protobuf([protobufStringField(1, "ELF")])],
      NonIndexed: protobuf([protobufVarintField(2, feeRaw)])
    }
  ];
}

function protobuf(fields) {
  return Buffer.concat(fields).toString("base64");
}

function protobufStringField(field, value) {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([
    protobufVarint(BigInt((field << 3) | 2)),
    protobufVarint(BigInt(bytes.length)),
    bytes
  ]);
}

function protobufVarintField(field, value) {
  return Buffer.concat([protobufVarint(BigInt(field << 3)), protobufVarint(value)]);
}

function protobufVarint(value) {
  const bytes = [];
  let remaining = value;
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0n);
  return Buffer.from(bytes);
}
