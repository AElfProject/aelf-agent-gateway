import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const outputDirectory = resolve("dist/provider-skills");
const stagingDirectory = resolve("dist", `.provider-skills-${process.pid}-${randomUUID()}`);
const nodeRequireCompatibilityBanner =
  'import { createRequire as __aelfGatewayCreateRequire } from "node:module"; const require = __aelfGatewayCreateRequire(import.meta.url);';
const bundles = [
  {
    entryPoint: "scripts/provider-skill-entrypoints/aelfscan.ts",
    outputFile: "aelfscan-agent-skills.mjs",
    format: "esm"
  },
  {
    entryPoint: "scripts/provider-skill-entrypoints/portkey-eoa.ts",
    outputFile: "portkey-eoa-agent-skills.mjs",
    format: "esm",
    plugins: [portkeyReadOnlyAddressPlugin()]
  },
  {
    entryPoint: "scripts/provider-skill-entrypoints/aelf-node.ts",
    outputFile: "aelf-node-skill.cjs",
    format: "cjs",
    plugins: [aelfNodeRuntimePlugin()]
  },
  {
    entryPoint: "scripts/provider-skill-entrypoints/awaken.ts",
    outputFile: "awaken-agent-kit.mjs",
    format: "esm",
    plugins: [awakenReadOnlyPlugin()],
    nodeRequireCompatibility: true
  },
  {
    entryPoint: "scripts/provider-skill-entrypoints/tomorrowdao.ts",
    outputFile: "tomorrowdao-agent-skills.mjs",
    format: "esm",
    plugins: [tomorrowDaoReadOnlyPlugin()]
  },
  {
    entryPoint: "scripts/provider-skill-entrypoints/eforest.ts",
    outputFile: "eforest-agent-skills.mjs",
    format: "esm",
    plugins: [eforestReadOnlyPlugin()]
  }
];

await mkdir(stagingDirectory, { recursive: true });
try {
  await Promise.all(bundles.map(bundle));
  await mkdir(outputDirectory, { recursive: true });
  await Promise.all(bundles.map(({ outputFile }) => publish(outputFile)));
  await removeUnexpectedOutputs(new Set(bundles.map(({ outputFile }) => outputFile)));
} finally {
  await rm(stagingDirectory, { recursive: true, force: true });
}

async function bundle({
  entryPoint,
  outputFile,
  format,
  plugins = [],
  nodeRequireCompatibility = false
}) {
  await build({
    entryPoints: [resolve(entryPoint)],
    outfile: resolve(stagingDirectory, outputFile),
    bundle: true,
    format,
    platform: "node",
    target: "node20",
    logLevel: "warning",
    legalComments: "none",
    plugins,
    banner: nodeRequireCompatibility ? { js: nodeRequireCompatibilityBanner } : undefined
  });
}

async function publish(outputFile) {
  const stagedPath = resolve(stagingDirectory, outputFile);
  const outputPath = resolve(outputDirectory, outputFile);
  try {
    await rename(stagedPath, outputPath);
  } catch (error) {
    if (process.platform !== "win32" || !["EEXIST", "EPERM"].includes(error?.code)) throw error;
    await rm(outputPath, { force: true });
    await rename(stagedPath, outputPath);
  }
}

async function removeUnexpectedOutputs(expectedOutputs) {
  const entries = await readdir(outputDirectory, { withFileTypes: true });
  await Promise.all(entries
    .filter((entry) => !expectedOutputs.has(entry.name))
    .map((entry) => rm(resolve(outputDirectory, entry.name), { recursive: true, force: true })));
}

function aelfNodeRuntimePlugin() {
  return {
    name: "aelf-node-runtime",
    setup(buildContext) {
      buildContext.onResolve({ filter: /^aelf-sdk$/ }, () => ({
        path: "aelf-sdk",
        external: true
      }));
    }
  };
}

function portkeyReadOnlyAddressPlugin() {
  return {
    name: "portkey-read-only-address",
    setup(buildContext) {
      // The official query module needs only these address helpers; aliasing them keeps wallet/signing code out.
      buildContext.onResolve({ filter: /^\.\/aelf\.js$/ }, (args) => {
        if (!args.importer.includes("@portkey/eoa-agent-skills/lib/api")) {
          return undefined;
        }
        return { path: resolve("scripts/provider-skill-entrypoints/portkey-address.ts") };
      });
    }
  };
}

function awakenReadOnlyPlugin() {
  const namespace = "gateway-awaken-read-runtime";
  return {
    name: "awaken-read-only-runtime",
    setup(buildContext) {
      buildContext.onResolve({ filter: /^gateway:awaken-read-runtime$/ }, () => ({
        path: "runtime.ts",
        namespace
      }));
      buildContext.onResolve({ filter: /^\.\.\/\.\.\/lib\/aelf-client$/ }, (args) => {
        if (!args.importer.includes("@awaken-finance/agent-kit/src/core/query")) {
          return undefined;
        }
        return { path: "runtime.ts", namespace };
      });
      buildContext.onLoad({ filter: /.*/, namespace }, () => ({
        loader: "ts",
        contents: `
          import { AsyncLocalStorage } from "node:async_hooks";
          export type AwakenViewInvoker = (input: {
            rpcUrl: string;
            contractAddress: string;
            methodName: string;
            args?: unknown;
          }) => Promise<any>;

          const storage = new AsyncLocalStorage<AwakenViewInvoker>();

          export function runWithAwakenViewInvoker<T>(
            invoker: AwakenViewInvoker,
            operation: () => Promise<T>
          ): Promise<T> {
            return storage.run(invoker, operation);
          }

          export async function callViewMethod(
            rpcUrl: string,
            contractAddress: string,
            methodName: string,
            args?: unknown
          ): Promise<any> {
            const invoker = storage.getStore();
            if (invoker === undefined) {
              throw new Error("Awaken view invoker is required");
            }
            return invoker({ rpcUrl, contractAddress, methodName, args });
          }

          export async function getTokenInfo(rpcUrl: string, tokenContract: string, symbol: string) {
            const result = await callViewMethod(rpcUrl, tokenContract, "GetTokenInfo", { symbol });
            return { symbol: result?.symbol ?? symbol, decimals: result?.decimals ?? 8 };
          }

          export async function getBalance(
            rpcUrl: string,
            tokenContract: string,
            symbol: string,
            owner: string
          ): Promise<string> {
            const result = await callViewMethod(rpcUrl, tokenContract, "GetBalance", { symbol, owner });
            return result?.balance ?? result?.amount ?? "0";
          }

          export async function getAllowance(
            rpcUrl: string,
            tokenContract: string,
            symbol: string,
            owner: string,
            spender: string
          ): Promise<string> {
            const result = await callViewMethod(rpcUrl, tokenContract, "GetAllowance", {
              symbol,
              owner,
              spender
            });
            return result?.allowance ?? "0";
          }

          export function divDecimals(value: string | number, decimals: number) {
            const raw = String(value);
            return {
              toFixed(): string {
                if (!/^\\d+$/.test(raw) || !Number.isSafeInteger(decimals) || decimals < 0) {
                  throw new Error("Awaken returned an invalid integer amount or decimals value");
                }
                if (decimals === 0) return raw;
                const padded = raw.padStart(decimals + 1, "0");
                const whole = padded.slice(0, -decimals);
                const fraction = padded.slice(-decimals).replace(/0+$/, "");
                return fraction.length > 0 ? whole + "." + fraction : whole;
              }
            };
          }
        `
      }));
    }
  };
}

function tomorrowDaoReadOnlyPlugin() {
  const namespace = "gateway-tomorrowdao-read-runtime";
  const virtualModule = (path) => ({ path, namespace });
  return {
    name: "tomorrowdao-read-only-runtime",
    setup(buildContext) {
      buildContext.onResolve({ filter: /^gateway:tomorrowdao-read-runtime$/ }, () =>
        virtualModule("context.ts")
      );
      buildContext.onResolve({ filter: /^\.\.\/core\/(config|http|chain-client)\.js$/ }, (args) => {
        if (!args.importer.includes("@tomorrowdao/agent-skills/src/domains")) {
          return undefined;
        }
        return virtualModule(args.path.split("/").at(-1));
      });
      buildContext.onLoad({ filter: /^context\.ts$/, namespace }, () => ({
        loader: "ts",
        contents: `
          import { AsyncLocalStorage } from "node:async_hooks";

          export interface TomorrowDaoReadContext {
            apiBaseUrl: string;
            authToken?: string;
            defaultDaoChain?: "AELF" | "tDVV";
            defaultNetworkChain?: "AELF" | "tDVV";
            timeoutMs?: number;
          }

          const storage = new AsyncLocalStorage<TomorrowDaoReadContext>();

          export function runWithTomorrowDaoReadContext<T>(
            context: TomorrowDaoReadContext,
            operation: () => Promise<T>
          ): Promise<T> {
            return storage.run(context, operation);
          }

          export function getTomorrowDaoReadContext(): TomorrowDaoReadContext {
            const context = storage.getStore();
            if (context === undefined) {
              throw new Error("TomorrowDAO read context is required");
            }
            return context;
          }
        `
      }));
      buildContext.onLoad({ filter: /^config\.js$/, namespace }, () => ({
        loader: "ts",
        contents: `
          import { getTomorrowDaoReadContext } from "gateway:tomorrowdao-read-runtime";

          export const CONTRACTS = {
            dao: { daoAddress: "", proposalAddress: "", voteAddress: "" },
            network: { AELF: {}, tDVV: {}, tDVW: {} },
            explorer: { AELF: "", tDVV: "", tDVW: "" }
          };

          export function getConfig() {
            const context = getTomorrowDaoReadContext();
            return {
              defaultDaoChain: context.defaultDaoChain ?? "tDVV",
              defaultNetworkChain: context.defaultNetworkChain ?? "AELF"
            };
          }

          export function getProposalContractAddress(): never {
            throw new Error("TomorrowDAO contract planning is unavailable in the read-only runtime");
          }

          export function getTokenContractAddress(): never {
            throw new Error("TomorrowDAO contract view is unavailable in the API read runtime");
          }
        `
      }));
      buildContext.onLoad({ filter: /^http\.js$/, namespace }, () => ({
        loader: "ts",
        contents: `
          import { getTomorrowDaoReadContext } from "gateway:tomorrowdao-read-runtime";

          function createUrl(path: string, query?: Record<string, unknown>): URL {
            const context = getTomorrowDaoReadContext();
            const base = context.apiBaseUrl.replace(/\\/+$/, "");
            const url = new URL(base + "/api/app" + (path.startsWith("/") ? path : "/" + path));
            for (const [key, value] of Object.entries(query ?? {})) {
              if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
            }
            return url;
          }

          export async function apiGet<T>(
            path: string,
            query?: Record<string, unknown>,
            options?: { auth?: boolean }
          ): Promise<T> {
            const context = getTomorrowDaoReadContext();
            if (options?.auth === true && context.authToken === undefined) {
              throw new Error("TomorrowDAO auth token is required for this read");
            }
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), context.timeoutMs ?? 5_000);
            try {
              const headers = options?.auth === true
                ? { Authorization: "Bearer " + context.authToken }
                : undefined;
              const response = await fetch(createUrl(path, query), { headers, signal: controller.signal });
              if (!response.ok) throw new Error("TomorrowDAO API request failed with status " + response.status);
              const body = await response.json() as any;
              if (body?.code && body.code !== "20000") {
                throw new Error(body?.message || "TomorrowDAO API returned a business error");
              }
              return (body?.data ?? body) as T;
            } finally {
              clearTimeout(timeout);
            }
          }

          export async function apiPost(): Promise<never> {
            throw new Error("TomorrowDAO POST is unavailable in the read-only runtime");
          }
        `
      }));
      buildContext.onLoad({ filter: /^chain-client\.js$/, namespace }, () => ({
        loader: "ts",
        contents: `
          export async function callView(): Promise<never> {
            throw new Error("TomorrowDAO contract view is unavailable in the API read runtime");
          }
          export async function callSend(): Promise<never> {
            throw new Error("TomorrowDAO send is unavailable in the read-only runtime");
          }
        `
      }));
    }
  };
}

function eforestReadOnlyPlugin() {
  const namespace = "gateway-eforest-read-runtime";
  return {
    name: "eforest-read-only-runtime",
    setup(buildContext) {
      buildContext.onResolve({ filter: /^axios$/ }, (args) => {
        if (
          !args.importer.includes("@eforest-finance/agent-skills/lib/api-client") &&
          !args.importer.includes("@eforest-finance/agent-skills/lib/config")
        ) {
          return undefined;
        }
        return { path: "quote-http", namespace };
      });
      buildContext.onResolve({ filter: /^aelf-sdk$/ }, (args) => {
        if (!args.importer.includes("@eforest-finance/agent-skills/lib/api-client")) {
          return undefined;
        }
        return { path: "unsupported-aelf-sdk", namespace };
      });
      buildContext.onResolve({ filter: /^\.\/(signer-context|aelf-client)$/ }, (args) => {
        if (
          !args.importer.includes("@eforest-finance/agent-skills/lib/config") &&
          !args.importer.includes("@eforest-finance/agent-skills/lib/api-client")
        ) {
          return undefined;
        }
        return { path: args.path.slice(2), namespace };
      });
      buildContext.onLoad({ filter: /^quote-http$/, namespace }, () => ({
        loader: "ts",
        contents: `
          async function get(
            input: string,
            options: { params?: Record<string, unknown> } = {}
          ): Promise<{ data: unknown }> {
            const url = new URL(input);
            if (url.protocol !== "http:" && url.protocol !== "https:") {
              throw new Error("eForest quote endpoint must use HTTP(S)");
            }
            if (url.username.length > 0 || url.password.length > 0) {
              throw new Error("eForest quote endpoint must not contain credentials");
            }
            for (const [key, value] of Object.entries(options.params ?? {})) {
              if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
            }
            const response = await fetch(url, {
              method: "GET",
              headers: { accept: "application/json" }
            });
            if (!response.ok) throw new Error("eForest quote request failed");
            return { data: await response.json() };
          }

          export default Object.freeze({ get });
          export type AxiosInstance = never;
        `
      }));
      buildContext.onLoad({ filter: /^unsupported-aelf-sdk$/, namespace }, () => ({
        loader: "ts",
        contents: `
          function unavailable(): never {
            throw new Error("eForest chain SDK is unavailable in the read-only quote runtime");
          }
          export default Object.freeze({ utils: { sha256: unavailable }, wallet: { sign: unavailable } });
        `
      }));
      buildContext.onLoad({ filter: /^signer-context$/, namespace }, () => ({
        loader: "ts",
        contents: `
          export function resolveSignerContext(): never {
            throw new Error("eForest signer context is unavailable in the read-only runtime");
          }
        `
      }));
      buildContext.onLoad({ filter: /^aelf-client$/, namespace }, () => ({
        loader: "ts",
        contents: `
          export function getWallet(): never {
            throw new Error("eForest wallet access is unavailable in the read-only runtime");
          }
          export function sleep(): never {
            throw new Error("eForest polling is unavailable in the read-only quote runtime");
          }
        `
      }));
    }
  };
}
