import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  assertApiDocsSynchronized,
  extractGeneratedApiSection,
  generateRuntimeApiSection,
  replaceGeneratedApiSection
} from "../../scripts/generate-api-docs.js";
import { nyxIdV030RequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";

describe("README runtime API catalog synchronization", () => {
  it("matches the exact generated 65-operation v0.3 runtime OpenAPI catalog in both languages", async () => {
    const readmes = await Promise.all([
      readFile("README.md", "utf8"),
      readFile("README_EN.md", "utf8")
    ]);
    const generated = await generateRuntimeApiSection();

    for (const readme of readmes) {
      expect(() => assertApiDocsSynchronized(readme, generated)).not.toThrow();
      expect(extractGeneratedApiSection(readme)).toBe(generated);
    }
    expect(readmes[0]).toContain("[English](README_EN.md)");
    expect(readmes[1]).toContain("[中文](README.md)");
    expect(generated.match(/^\| (?:GET|POST|PUT|PATCH|DELETE) \|/gmu)).toHaveLength(
      nyxIdV030RequiredCatalogOperations.length
    );
    expect(nyxIdV030RequiredCatalogOperations).toHaveLength(65);
  });

  it("fails when one documented operationId is mutated", async () => {
    const readme = await readFile("README.md", "utf8");
    const generated = await generateRuntimeApiSection();
    const mutated = readme.replace("`getAelfChains`", "`getAelfChainsDrifted`");

    expect(() => assertApiDocsSynchronized(mutated, generated)).toThrow("out of sync");
  });

  it("rejects missing or duplicate markers and replaces exactly one generated section", () => {
    const generated = [
      "<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->",
      "generated",
      "<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->"
    ].join("\n");
    expect(() => extractGeneratedApiSection("no markers")).toThrow("missing");
    expect(() =>
      extractGeneratedApiSection("<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG --> only")
    ).toThrow("missing");
    expect(() => extractGeneratedApiSection(`${generated}\n${generated}`)).toThrow("duplicate");
    expect(replaceGeneratedApiSection(`before\n${generated}\nafter`, generated.replace("generated", "updated"))).toBe(
      `before\n${generated.replace("generated", "updated")}\nafter`
    );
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
