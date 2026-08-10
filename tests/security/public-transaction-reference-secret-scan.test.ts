import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";

const transactionId = "7".repeat(64);
const unrelatedHex = "a".repeat(64);
const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("public transaction reference secret scan", () => {
  it("allows canonical transaction references only in the three public live artifacts", async () => {
    const root = await createRoot();
    await writeFile(
      join(root, "docs/live-transaction-evidence.json"),
      `${JSON.stringify({ transactionReference: transactionId })}\n`,
      "utf8"
    );
    await writeFile(
      join(root, "docs/live-transaction-evidence.md"),
      `| CORE-01 | revision | UTC | tDVV | 0.001 ELF | PASS | 1 | ${transactionId} | confirmed | - | - |\n`,
      "utf8"
    );
    await writeFile(
      join(root, "docs/live-transaction-acceptance-report.md"),
      `https://explorer.aelf.io/tDVV/tx/${transactionId}\n`,
      "utf8"
    );

    await expect(scanSecretLeaks({ rootDir: root, includePaths: ["docs"] })).resolves.toEqual([]);
  });

  it("still rejects an additional 64-hex value on an allowlisted report line", async () => {
    const root = await createRoot();
    await writeFile(
      join(root, "docs/live-transaction-acceptance-report.md"),
      `https://explorer.aelf.io/tDVV/tx/${transactionId} ${unrelatedHex}\n`,
      "utf8"
    );

    const findings = await scanSecretLeaks({ rootDir: root, includePaths: ["docs"] });

    expect(findings).toEqual([
      {
        file: "docs/live-transaction-acceptance-report.md",
        line: 1,
        reason: "raw 32-byte hex secret candidate"
      }
    ]);
  });

  it.each([
    ["Effect count", `| CORE-02 | revision | UTC | tDVV | - | BLOCKED_EXTERNAL | ${transactionId} | - | unavailable | fixture | prerequisite |`],
    ["Verified read", `| CORE-02 | revision | UTC | tDVV | - | BLOCKED_EXTERNAL | 0 | - | ${transactionId} | fixture | prerequisite |`],
    ["Observation", `| CORE-02 | revision | UTC | tDVV | - | BLOCKED_EXTERNAL | 0 | - | unavailable | ${transactionId} | prerequisite |`],
    ["Prerequisite", `| CORE-02 | revision | UTC | tDVV | - | BLOCKED_EXTERNAL | 0 | - | unavailable | fixture | ${transactionId} |`]
  ])("still rejects a 64-hex value in the Markdown %s column", async (_column, row) => {
    const root = await createRoot();
    await writeFile(join(root, "docs/live-transaction-evidence.md"), `${row}\n`, "utf8");

    const findings = await scanSecretLeaks({ rootDir: root, includePaths: ["docs"] });

    expect(findings).toEqual([
      {
        file: "docs/live-transaction-evidence.md",
        line: 1,
        reason: "raw 32-byte hex secret candidate"
      }
    ]);
  });

  it("still rejects the same transaction-shaped value outside public live artifacts", async () => {
    const root = await createRoot();
    await writeFile(join(root, "docs/other.md"), `${transactionId}\n`, "utf8");

    const findings = await scanSecretLeaks({ rootDir: root, includePaths: ["docs"] });

    expect(findings).toEqual([
      {
        file: "docs/other.md",
        line: 1,
        reason: "raw 32-byte hex secret candidate"
      }
    ]);
  });
});

async function createRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "public-tx-secret-scan-"));
  temporaryRoots.push(root);
  await mkdir(join(root, "docs"));
  return root;
}
