import { execFile, execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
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
      providers: ["aelfscan", "portkey-eoa", "aelf-node"]
    });
  }, 20_000);

  it("keeps every published bundle readable while concurrent rebuilds complete", async () => {
    await runProviderBuild();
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
