import { readFile, readdir } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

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

describe("domain provider architecture", () => {
  it("limits provider package imports to curated read bridges and isolated workers", async () => {
    const files = await sourceFiles(["src", "provider-worker", "scripts/provider-skill-entrypoints"]);
    const violations: string[] = [];

    for (const file of files) {
      const source = await readFile(resolve(root, file), "utf8");
      for (const packageName of providerPackages) {
        if (!importsPackage(source, packageName)) continue;
        if (!(approvedImports[packageName] ?? []).includes(file)) {
          violations.push(`${file} imports ${packageName}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps curated read bridges free of write, generic-dispatch, and signer APIs", async () => {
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
