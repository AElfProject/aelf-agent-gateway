import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { nyxIdV030RequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";
import { LIVE_CASE_CATALOG } from "../../src/domain/live-acceptance.js";

describe("fixture closure docs and generated catalog", () => {
  it("keeps the generated public operation contract at exact-77 while exact-14 stays closed", async () => {
    expect(nyxIdV030RequiredCatalogOperations).toHaveLength(77);
    expect(LIVE_CASE_CATALOG).toHaveLength(14);
    expect(new Set(LIVE_CASE_CATALOG.map(({ caseId }) => caseId))).toHaveLength(14);

    for (const path of ["README.md", "README.zh-CN.md", "docs/nyxid-aelf-gateway-operator-guide.md"]) {
      const content = await readFile(resolve(path), "utf8");
      expect(content).toMatch(/exact 77|77-operation/iu);
      expect(content).not.toMatch(/current[^\n]{0,80}exact 72|current[^\n]{0,80}72-operation/iu);
    }
  });

  it("documents candidate isolation, routes, flags, caps, evidence boundary, and safe shutdown", async () => {
    const guide = await readFile(resolve("docs/fixture-closure-operator-guide.md"), "utf8");
    for (const required of [
      "LOCAL", "Mobile", "4.75 ELF", "0.25 ELF", "FIXTURE_DAO_CREATE_WRITE_ENABLED",
      "FIXTURE_NFT_SEED_QUOTE_ENABLED", "/dao/organizations/prepare",
      "/nfts/collections/seeds/purchase/prepare", "public wallet", "signed bytes",
      "GATEWAY_WRITE_MODE=disabled", "FIXTURE_FEE_FACTS_FILE", "BOUNDED_RESERVE",
      "ZERO_FEE", "pnpm fixture:closure"
    ]) {
      expect(guide).toContain(required);
    }
  });
});
