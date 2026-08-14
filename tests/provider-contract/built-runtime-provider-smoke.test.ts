import { execFile, execFileSync } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const providerBundles = [
  "aelf-node-skill.cjs",
  "aelfscan-agent-skills.mjs",
  "awaken-agent-kit.mjs",
  "eforest-agent-skills.mjs",
  "portkey-eoa-agent-skills.mjs",
  "tomorrowdao-agent-skills.mjs"
] as const;

describe("built official provider runtime", () => {
  it("executes all pinned read-skill boundaries through compiled default adapters", () => {
    execFileSync(process.execPath, ["scripts/build-provider-skills.mjs"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });
    const output = execFileSync(process.execPath, ["scripts/provider-sdk-smoke.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8"
    });

    expect(JSON.parse(output)).toEqual({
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
    });
  }, 20_000);

  it("reaches the first RPC through the built aelf-node Node runtime", async () => {
    await runProviderBuild();
    const requests: string[] = [];
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      requests.push(url.pathname);
      response.setHeader("content-type", "application/json");
      response.statusCode = 500;
      response.end(JSON.stringify({ Error: { Message: "controlled descriptor failure" } }));
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    expect(address && typeof address === "object").toBeTruthy();
    if (address === null || typeof address === "string") throw new Error("AElf fixture failed to listen");

    try {
      const bundlePath = resolve("dist/provider-skills/aelf-node-skill.cjs");
      delete require.cache[require.resolve(bundlePath)];
      const bundle = require(bundlePath) as {
        callContractView(input: Record<string, unknown>): Promise<{
          ok: boolean;
          data?: unknown;
          error?: { code?: string; message?: string };
        }>;
      };
      const result = await bundle.callContractView({
        chainId: "AELF",
        rpcUrl: `http://127.0.0.1:${address.port.toString()}`,
        contractAddress: aelfTokenContract,
        methodName: "GetBalance",
        params: { symbol: "ELF", owner: aelfOwner }
      });

      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("CALL_CONTRACT_VIEW_FAILED");
      expect(result.error?.message).not.toBe("RequestLibrary is not a constructor");
      expect(requests).toEqual(["/api/blockChain/contractFileDescriptorSet"]);
    } finally {
      await new Promise<void>((resolveClose, reject) => server.close((error) => {
        if (error) reject(error);
        else resolveClose();
      }));
    }
  }, 20_000);

  it("executes the built Awaken pair and exact-input quote exports", async () => {
    await runProviderBuild();
    const bundleUrl = pathToFileURL(resolve("dist/provider-skills/awaken-agent-kit.mjs"));
    const imported = (await import(`${bundleUrl.href}?import=${Date.now().toString()}`)) as Record<string, unknown>;
    expect(imported.getAwakenPair).toBeTypeOf("function");
    expect(imported.getAwakenSwapQuote).toBeTypeOf("function");

    const requests: URL[] = [];
    const server = createServer(async (request, response) => {
      for await (const _chunk of request) {
        // Drain request bodies so keep-alive connections can close cleanly.
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      requests.push(url);
      response.setHeader("content-type", "application/json");

      if (url.pathname === "/api/app/trade-pairs") {
        response.end(JSON.stringify({ data: { items: [awakenPair] } }));
        return;
      }
      if (url.pathname === "/api/app/route/best-swap-routes") {
        response.end(JSON.stringify({ data: awakenRoute }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not-found" }));
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const address = server.address();
    expect(address && typeof address === "object").toBeTruthy();
    if (address === null || typeof address === "string") throw new Error("Awaken fixture failed to listen");
    const apiBaseUrl = `http://127.0.0.1:${address.port.toString()}`;

    try {
      const { stdout } = await execFileAsync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          awakenExecutionScript(bundleUrl.href, apiBaseUrl)
        ],
        { cwd: process.cwd() }
      );
      const { pair, quote, viewCalls } = JSON.parse(stdout) as AwakenExecutionResult;

      expect(pair).toMatchObject({ id: "tdvv-elf-usdt", address: "ELF_PAIR_TDVV" });
      expect(quote).toEqual({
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
      expect(viewCalls).toEqual([
        { methodName: "GetTokenInfo", args: { symbol: "ELF" } },
        { methodName: "GetTokenInfo", args: { symbol: "USDT" } }
      ]);

      const pairRequest = requests.find((request) => request.pathname === "/api/app/trade-pairs");
      expect(pairRequest?.searchParams.get("ChainId")).toBe("tDVV");
      expect(pairRequest?.searchParams.get("Token0Symbol")).toBe("ELF");
      expect(pairRequest?.searchParams.get("Token1Symbol")).toBe("USDT");
      expect(pairRequest?.searchParams.get("FeeRate")).toBe("0.003");

      const quoteRequest = requests.find((request) => request.pathname === "/api/app/route/best-swap-routes");
      expect(quoteRequest?.searchParams.get("ChainId")).toBe("tDVV");
      expect(quoteRequest?.searchParams.get("amountIn")).toBe("100000");
      expect(quoteRequest?.searchParams.get("routeType")).toBe("0");
    } finally {
      await new Promise<void>((resolveClose, reject) => server.close((error) => {
        if (error) reject(error);
        else resolveClose();
      }));
    }
  }, 20_000);

  it("keeps every published bundle readable while concurrent rebuilds complete", async () => {
    await runProviderBuild();
    const firstOutputSet = (await readdir("dist/provider-skills")).sort();
    await writeFile("dist/provider-skills/unexpected-provider-output.tmp", "unexpected", "utf8");
    await runProviderBuild();
    expect((await readdir("dist/provider-skills")).sort()).toEqual(firstOutputSet);
    expect(firstOutputSet).toEqual([...providerBundles].sort());

    let running = 4;
    const rebuilds = Array.from({ length: running }, async () => {
      try {
        await runProviderBuild();
      } finally {
        running -= 1;
      }
    });
    const readFailures: unknown[] = [];

    while (running > 0) {
      try {
        const contents = await Promise.all(providerBundles.map((file) =>
          readFile(`dist/provider-skills/${file}`, "utf8")
        ));
        expect(contents.every((content) => content.length > 0)).toBe(true);
      } catch (error) {
        readFailures.push(error);
      }
      await new Promise((resolve) => setImmediate(resolve));
    }

    await Promise.all(rebuilds);
    expect(readFailures).toEqual([]);
  }, 20_000);
});

async function runProviderBuild(): Promise<void> {
  await execFileAsync(process.execPath, ["scripts/build-provider-skills.mjs"], {
    cwd: process.cwd()
  });
}

interface AwakenExecutionResult {
  pair: unknown;
  quote: unknown;
  viewCalls: Array<{ methodName: string; args?: unknown }>;
}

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

const aelfTokenContract = "JRmBduh4nXWi1aXgdUsj5gJrzeZb2LxmrAbf7W99faZSvoAaE";
const aelfOwner = "7s4XoUHfPuqoZAwnTV7pHWZAaivMiL8aZrDSnY9brE1woa8vz";

const awakenRoute = {
  amountIn: "100000",
  amountOut: "65",
  splits: 1,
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

function awakenConfig(apiBaseUrl: string): Record<string, unknown> {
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

function awakenExecutionScript(bundleUrl: string, apiBaseUrl: string): string {
  return `
    const awaken = await import(${JSON.stringify(bundleUrl)});
    const config = ${JSON.stringify(awakenConfig(apiBaseUrl))};
    const viewCalls = [];
    const pair = await awaken.getAwakenPair(config, {
      token0: "ELF",
      token1: "USDT",
      feeRate: "0.3"
    });
    const quote = await awaken.getAwakenSwapQuote(
      config,
      { symbolIn: "ELF", symbolOut: "USDT", amountIn: "0.001" },
      async (input) => {
        viewCalls.push({ methodName: input.methodName, args: input.args });
        const symbol = input.args?.symbol;
        return { symbol, decimals: symbol === "ELF" ? 8 : 6 };
      }
    );
    process.stdout.write(JSON.stringify({ pair, quote, viewCalls }));
  `;
}
