import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";

const transactionId = "70b663f5f650adf103098e27761d49449202448e237065ecc8bc885b112fe6a1";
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
      `| CORE-01 | revision | UTC | tDVV | 0.001 ELF | PASS | ${transactionId} | confirmed | - |\n`,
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

  it("still rejects a 64-hex value outside the Markdown transaction-reference column", async () => {
    const root = await createRoot();
    await writeFile(
      join(root, "docs/live-transaction-evidence.md"),
      `| CORE-02 | revision | UTC | tDVV | - | BLOCKED_EXTERNAL | - | ${unrelatedHex} | fixture |\n`,
      "utf8"
    );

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
