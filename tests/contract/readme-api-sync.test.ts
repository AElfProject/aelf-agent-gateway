import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  assertApiDocsSynchronized,
  extractGeneratedApiSection,
  generateRuntimeApiSection,
  replaceGeneratedApiSection
} from "../../scripts/generate-api-docs.js";
import { nyxIdRequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";

describe("README runtime API catalog synchronization", () => {
  it("matches the exact 38-operation runtime OpenAPI catalog in both languages", async () => {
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
      nyxIdRequiredCatalogOperations.length
    );
    expect(nyxIdRequiredCatalogOperations).toHaveLength(38);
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
