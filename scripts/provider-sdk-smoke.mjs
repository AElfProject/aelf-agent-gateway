import assert from "node:assert/strict";
import { createServer } from "node:http";

const txId = "a".repeat(64);
const requestedPaths = [];
const server = createServer(async (request, response) => {
  for await (const _chunk of request) {
    // Drain request bodies so SDK keep-alive connections can close cleanly.
  }
  requestedPaths.push(request.url ?? "");
  response.setHeader("content-type", "application/json");

  if (request.url?.includes("/api/app/address/detail")) {
    response.end(JSON.stringify({ code: "20000", data: { address: "ELF_SMOKE_AELF", txns: 1 } }));
    return;
  }
  if (request.url?.includes("/api/app/user/assets/token")) {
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
  if (request.url?.includes("/api/blockChain/transactionResult")) {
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
  const [{ createHttpAelfScanAdapterFromEnv }, { createOfficialPortfolioProviderFromEnv }, nodeModule, viewModule] =
    await Promise.all([
      import("../dist/src/adapters/aelfscan-adapter.js"),
      import("../dist/src/adapters/portfolio-adapter.js"),
      import("../dist/src/adapters/aelf-node-adapter.js"),
      import("../dist/src/adapters/contract-view-adapter.js")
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

  assert.equal(addressResult.address, "ELF_SMOKE_AELF");
  assert.equal(tokenResult.tokens[0].symbol, "ELF");
  assert.equal(transactionResult.status, "CONFIRMED");
  assert(requestedPaths.some((path) => path.includes("/api/app/address/detail")));
  assert(requestedPaths.some((path) => path.includes("/api/app/user/assets/token")));
  assert(requestedPaths.some((path) => path.includes("/aelf/api/blockChain/transactionResult")));

  process.stdout.write(
    `${JSON.stringify({ ok: true, runtime: "official-sdk", providers: ["aelfscan", "portkey-eoa", "aelf-node"] })}\n`
  );
} finally {
  aelfScan?.dispose?.();
  portfolio?.dispose?.();
  node?.dispose?.();
  contractView?.dispose?.();
  await new Promise((resolve) => server.close(resolve));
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
