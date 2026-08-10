import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pinnedVersions = {
  "@awaken-finance/agent-kit": "1.2.4",
  "@tomorrowdao/agent-skills": "0.2.0",
  "@eforest-finance/agent-skills": "0.4.3"
} as const;

const bundleContracts = [
  {
    file: "awaken-agent-kit.mjs",
    exports: ["getAwakenLiquidityPositions", "getAwakenPair", "getAwakenSwapQuote"],
    runtimeExports: ["getAwakenPair", "getAwakenSwapQuote"]
  },
  {
    file: "tomorrowdao-agent-skills.mjs",
    exports: [
      "getTomorrowDaoProposalContext",
      "getTomorrowDaoNetworkProposal",
      "listTomorrowDaoNetworkProposals",
      "listTomorrowDaoProposalDiscussions"
    ],
    runtimeExports: ["listTomorrowDaoNetworkProposals", "getTomorrowDaoNetworkProposal"]
  },
  {
    file: "eforest-agent-skills.mjs",
    exports: [
      "getEforestTokenSeedQuote",
      "getForestSchema",
      "getReadonlyForestNetworkConfig",
      "validateForestSchema"
    ],
    runtimeExports: ["getEforestTokenSeedQuote"]
  }
] as const;
const nodeRequireCompatibilityMarker = "__aelfGatewayCreateRequire";

const forbiddenRuntimeSymbols = [
  "executeSwap",
  "callSend",
  "dispatchForestSkill",
  "defaultContractInvoker",
  "getWalletByPrivateKey",
  "resolveSignerContext",
  "AELF_PRIVATE_KEY",
  "TMRW_PRIVATE_KEY",
  "privateKey",
  "walletContext",
  "createMcpServer",
  "startMcpServer",
  "buySeed",
  "createToken",
  "issueToken",
  "fetchAuthToken",
  "createApiClient",
  "saveTokenInfos",
  "syncToken",
  "getSyncResult",
  "getTokenExist",
  "synchronizeLoop",
  "syncResultExistLoop",
  "dispatchForestSkill",
  "callContractSend",
  "writeWalletContext",
  "readWalletContext"
] as const;

describe("curated domain provider bundle boundary", () => {
  it("pins the three reviewed official packages to exact versions", () => {
    const packageJson = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };

    expect(packageJson.dependencies).toMatchObject(pinnedVersions);
  });

  it("builds Node-safe bundles with only the approved read and schema exports", async () => {
    execFileSync(process.execPath, ["scripts/build-provider-skills.mjs"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });

    for (const contract of bundleContracts) {
      const bundlePath = resolve("dist/provider-skills", contract.file);
      const providerModule = (await import(
        `${pathToFileURL(bundlePath).href}?contract=${Date.now().toString()}`
      )) as Record<string, unknown>;

      expect(Object.keys(providerModule).sort()).toEqual([...contract.exports].sort());
      for (const exportName of contract.exports) {
        expect(providerModule[exportName]).toBeTypeOf("function");
      }

      if (contract.file === "eforest-agent-skills.mjs") {
        const directNodeExports = JSON.parse(execFileSync(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            `const loaded = await import(${JSON.stringify(pathToFileURL(bundlePath).href)}); process.stdout.write(JSON.stringify(Object.keys(loaded).sort()));`
          ],
          { cwd: process.cwd(), encoding: "utf8" }
        )) as string[];
        expect(directNodeExports).toEqual([...contract.exports].sort());
      }

      const bundleSource = readFileSync(bundlePath, "utf8");
      for (const forbiddenSymbol of forbiddenRuntimeSymbols) {
        expect(bundleSource, `${contract.file} contains ${forbiddenSymbol}`).not.toContain(forbiddenSymbol);
      }
      expect(bundleSource.includes(nodeRequireCompatibilityMarker)).toBe(
        contract.file === "awaken-agent-kit.mjs"
      );
    }

    expect(readFileSync(resolve("dist/provider-skills/aelf-node-skill.cjs"), "utf8"))
      .not.toContain(nodeRequireCompatibilityMarker);
  }, 20_000);

  it("executes every export claimed by the Mission 15 runtime smoke", () => {
    execFileSync(process.execPath, ["scripts/build-provider-skills.mjs"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });
    const summary = JSON.parse(execFileSync(process.execPath, ["scripts/provider-sdk-smoke.mjs"], {
      cwd: process.cwd(),
      encoding: "utf8"
    })) as { exports: string[] };
    const closedRuntimeExports = bundleContracts.flatMap((contract) => [...contract.runtimeExports]);

    expect(summary.exports).toEqual(closedRuntimeExports);
    expect(new Set(summary.exports).size).toBe(summary.exports.length);
    for (const exportName of summary.exports) {
      const exportOwners = bundleContracts.filter((contract) =>
        contract.exports.some((candidate) => candidate === exportName)
      );
      expect(exportOwners).toHaveLength(1);
    }
  }, 20_000);
});
