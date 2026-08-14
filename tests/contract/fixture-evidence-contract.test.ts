import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { PublicFixtureEvidence } from "../../src/domain/fixture-closure.js";
import {
  parsePublicFixtureEvidence,
  renderFixtureEvidenceJson,
  renderFixtureEvidenceMarkdown,
  writeFixtureEvidenceArtifacts
} from "../../scripts/publish-fixture-evidence.js";

describe("fixture evidence contract", () => {
  it("keeps JSON and Markdown projections in parity under a strict positive allowlist", () => {
    const evidence = fixtureEvidence();
    const normalized = parsePublicFixtureEvidence(evidence);
    const json = renderFixtureEvidenceJson(normalized);
    const markdown = renderFixtureEvidenceMarkdown(normalized);

    expect(JSON.parse(json)).toEqual(normalized);
    expect(markdown).toContain("FT-CREATE");
    expect(markdown).toContain(normalized.steps[0]!.transactionId);
    expect(markdown).toContain(normalized.steps[0]!.aelfScanUrl);
    expect(() => parsePublicFixtureEvidence({ ...evidence, credential: "forbidden" })).toThrow(/unknown|allowlist/iu);
    expect(() => parsePublicFixtureEvidence({
      ...evidence,
      steps: [{ ...evidence.steps[0], terminalStatus: "READY" }]
    })).toThrow(/terminal|CONFIRMED/iu);
  });

  it("rolls both artifacts back atomically and refuses incompatible historical evidence", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-evidence-contract-"));
    const jsonPath = join(root, "fixture.json");
    const markdownPath = join(root, "fixture.md");
    const oldJson = renderFixtureEvidenceJson(fixtureEvidence());
    await writeFile(jsonPath, oldJson, "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");

    await expect(writeFixtureEvidenceArtifacts({
      evidence: fixtureEvidence(),
      repositoryRoot: root,
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    }, {
      beforeRename({ phase }) {
        if (phase === "INSTALL_MARKDOWN") throw new Error("failpoint");
      }
    })).rejects.toMatchObject({ code: "FIXTURE_EVIDENCE_WRITE_FAILED" });
    expect(await readFile(jsonPath, "utf8")).toBe(oldJson);
    expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");

    await writeFile(jsonPath, JSON.stringify({ ...fixtureEvidence(), revision: "bbbbbbb" }), "utf8");
    await expect(writeFixtureEvidenceArtifacts({
      evidence: fixtureEvidence(),
      repositoryRoot: resolve(root),
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    })).rejects.toMatchObject({ code: "FIXTURE_EVIDENCE_HISTORY_CONFLICT" });
  });
});

function fixtureEvidence(): PublicFixtureEvidence {
  const txId = "1".repeat(64);
  return {
    schemaVersion: 1,
    runId: "fixture-run-18",
    revision: "aaaaaaa",
    generatedAt: "2030-01-01T00:00:00.000Z",
    terminalStatus: "COMPLETE",
    steps: [{
      stepId: "FT-CREATE",
      operation: "TOKEN_CREATE",
      chainId: "AELF",
      walletRole: "seller",
      address: `2${"A".repeat(49)}`,
      symbol: "NYXGOV",
      transactionId: `tx:${txId}`,
      aelfScanUrl: `https://aelfscan.io/AELF/tx/${txId}`,
      effect: { kind: "TOKEN_CREATE", digest: `sha256:${"2".repeat(64)}` },
      observedStateDigest: `sha256:${"3".repeat(64)}`,
      terminalStatus: "CONFIRMED"
    }]
  };
}
