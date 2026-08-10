import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  assertApiDocsSynchronized,
  extractGeneratedApiSection,
  generateRuntimeApiSection,
  replaceGeneratedApiSection
} from "../../scripts/generate-api-docs.js";
import { nyxIdV030RequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";

const authoritativeReadmePaths = ["README.md", "README.zh-CN.md"] as const;
const mission12TokenOperations = [
  ["GET", "/tokens/seeds/quote", "getAelfTokenSeedQuote"],
  ["POST", "/tokens/seeds/purchase/prepare", "prepareAelfTokenSeedPurchase"],
  ["POST", "/tokens/seeds/purchase/send", "sendAelfTokenSeedPurchase"],
  ["POST", "/tokens/create/prepare", "prepareAelfTokenCreate"],
  ["POST", "/tokens/create/send", "sendAelfTokenCreate"],
  ["POST", "/tokens/issues/prepare", "prepareAelfTokenIssue"],
  ["POST", "/tokens/issues/send", "sendAelfTokenIssue"]
] as const;

describe("README runtime API catalog synchronization", () => {
  it("matches the exact generated 72-operation v0.3 runtime OpenAPI catalog in both languages", async () => {
    const readmes = await Promise.all(authoritativeReadmePaths.map((path) => readFile(path, "utf8")));
    const generated = await generateRuntimeApiSection();

    for (const readme of readmes) {
      expect(() => assertApiDocsSynchronized(readme, generated)).not.toThrow();
      expect(extractGeneratedApiSection(readme)).toBe(generated);
    }
    expect(readmes[0]).toContain("[简体中文](README.zh-CN.md)");
    expect(readmes[0]).not.toContain("[English](README.md)");
    expect(readmes[1]).toContain("[English](README.md)");
    expect(readmes[1]).not.toContain("[简体中文](README.zh-CN.md)");
    expect(generated.match(/^\| (?:GET|POST|PUT|PATCH|DELETE) \|/gmu)).toHaveLength(
      nyxIdV030RequiredCatalogOperations.length
    );
    expect(nyxIdV030RequiredCatalogOperations).toHaveLength(72);
    for (const [method, path, operationId] of mission12TokenOperations) {
      const row = `| ${method} | \`${path}\` | \`${operationId}\` |`;
      expect(generated.split(row)).toHaveLength(2);
    }
  });

  it("keeps README_EN.md as a non-authoritative compatibility link", async () => {
    const compatibilityReadme = await readFile("README_EN.md", "utf8");

    expect(compatibilityReadme).toContain("[English README](README.md)");
    expect(compatibilityReadme).toContain("[简体中文](README.zh-CN.md)");
    expect(compatibilityReadme).toContain("compatibility");
    expect(compatibilityReadme).not.toContain("<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->");
  });

  it("fails when one documented operationId is mutated", async () => {
    const readme = await readFile("README.md", "utf8");
    const generated = await generateRuntimeApiSection();
    const mutated = readme.replace("`getAelfChains`", "`getAelfChainsDrifted`");

    expect(() => assertApiDocsSynchronized(mutated, generated)).toThrow("out of sync");
  });

  it("rejects missing, duplicated, or reversed markers and replaces exactly one generated section", () => {
    const begin = "<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->";
    const end = "<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->";
    const generated = [
      begin,
      "generated",
      end
    ].join("\n");
    expect(() => extractGeneratedApiSection(`missing begin\n${end}`)).toThrow(/exactly one/iu);
    expect(() => extractGeneratedApiSection(`${begin}\nmissing end`)).toThrow(/exactly one/iu);
    expect(() => extractGeneratedApiSection(`${begin}\n${begin}\ngenerated\n${end}`)).toThrow(/exactly one/iu);
    expect(() => extractGeneratedApiSection(`${begin}\ngenerated\n${end}\n${end}`)).toThrow(/exactly one/iu);
    expect(() => extractGeneratedApiSection(`${end}\ngenerated\n${begin}`)).toThrow(/order/iu);
    expect(replaceGeneratedApiSection(`before\n${generated}\nafter`, generated.replace("generated", "updated"))).toBe(
      `before\n${generated.replace("generated", "updated")}\nafter`
    );
  });

  it("keeps replacement idempotent in both authoritative READMEs", async () => {
    const generated = await generateRuntimeApiSection();
    const readmes = await Promise.all(authoritativeReadmePaths.map((path) => readFile(path, "utf8")));

    for (const readme of readmes) {
      const once = replaceGeneratedApiSection(readme, generated);
      expect(replaceGeneratedApiSection(once, generated)).toBe(once);
    }
  });
});

describe("FR-020 live evidence contract", () => {
  it("requires auditable provenance for every evidence row and forbids sensitive local values", async () => {
    const evidence = await readFile("docs/v0.3.0-agent-capabilities-live-evidence.md", "utf8");
    const rows = evidence
      .split("\n")
      .filter((line) => /^\|.*`(?:PASS|BLOCKED_EXTERNAL|NOT_RUN)`.*\|$/u.test(line));

    expect(evidence).toContain(
      "| Check | Revision | UTC execution time | Sanitized command/request class | Status | HTTP | Bounded observation |"
    );
    expect(rows.length).toBeGreaterThanOrEqual(15);

    for (const row of rows) {
      const cells = row.split("|").slice(1, -1).map((cell) => cell.trim());
      expect(cells).toHaveLength(7);
      const [check, revision, utc, requestClass, status, http, observation] = cells;
      expect(check).not.toBe("");
      expect(revision).toMatch(/^`[0-9a-f]{7,40}`$/u);
      expect(utc).toMatch(/^`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z`$/u);
      expect(requestClass).not.toBe("");
      expect(["`PASS`", "`BLOCKED_EXTERNAL`", "`NOT_RUN`"] as const).toContain(status);
      expect(http).toMatch(/^`(?:HTTP \d{3}|n\/a)`$/u);
      expect(observation).not.toBe("");
    }

    expect(evidence).not.toMatch(/\/(?:Users|home)\//u);
    expect(evidence).not.toMatch(/postgres(?:ql)?:\/\//iu);
    expect(evidence).not.toMatch(
      /\b(?:GATEWAY_POSTGRES_(?:TEST_DSN|CONNECTION_STRING)|PG(?:HOST|PORT|USER|DATABASE))\s*=\s*(?!["']?<)[^\s|]+/iu
    );
    expect(evidence).not.toMatch(/[?&](?:host|port|user|dbname|database)=(?!<)[^\s|]+/iu);
    expect(evidence).not.toMatch(/Bearer\s+(?!<)[A-Za-z0-9._~-]{8,}/u);
    expect(evidence).not.toMatch(/\b(?:0x)?[0-9a-f]{128,}\b/iu);
    expect(evidence).not.toMatch(/(?:TOKEN|PASSWORD|MNEMONIC|PRIVATE_KEY)\s*=\s*(?![<$])["']?[^\s"']+/iu);
  });
});

describe("Mission 15 README production readiness summary", () => {
  it("links the durable runbook without overstating live execution", async () => {
    const readme = await readFile("README.md", "utf8");

    expect(readme).toContain("Mission 15 production live-case readiness");
    expect(readme).toContain("Ordinary write execution is tDVV-only");
    expect(readme).toContain("`TOKEN-02` and `TOKEN-03` MainChain purchase/create are excluded");
    expect(readme).toContain("TOKEN-01 verifiedRead is zero-effect evidence");
    expect(readme).toContain("docs/live-transaction-acceptance.md");
    expect(readme).toContain("docs/nyxid-aelf-gateway-operator-guide.md");
    expect(readme).toContain("docs/live-transaction-evidence.json");
    expect(readme).toContain("docs/live-transaction-evidence.md");
    expect(readme).not.toContain("docs/output/live-transaction-acceptance.json");
    expect(readme).not.toContain("docs/output/live-transaction-acceptance.md");
    expect(readme).not.toMatch(/Mission 15[^\n]*(?:all cases passed|live writes passed)/iu);
  });
});
