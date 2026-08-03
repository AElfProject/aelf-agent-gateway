import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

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
});
