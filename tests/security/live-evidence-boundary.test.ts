import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createInitialLiveLedger, type PrivateLiveLedger } from "../../src/domain/live-acceptance.js";
import { createPrivateLedgerRepository } from "../../scripts/live-acceptance.js";
import {
  parsePublishLiveEvidenceArgs,
  publishLiveEvidence,
  runPublishLiveEvidenceCli,
  writeArtifactPair
} from "../../scripts/publish-live-evidence.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

describe("live evidence public/private boundary", () => {
  it("requires explicit source and both explicit output paths", () => {
    expect(() => parsePublishLiveEvidenceArgs([])).toThrow(/ledger.*JSON.*Markdown/iu);
    expect(() => parsePublishLiveEvidenceArgs(["--ledger", "/tmp/private.json"])).toThrow(/JSON.*Markdown/iu);
    expect(parsePublishLiveEvidenceArgs([
      "--ledger", "/tmp/private.json",
      "--json-output", "/tmp/public.json",
      "--markdown-output", "/tmp/public.md"
    ])).toEqual({
      ledgerPath: "/tmp/private.json",
      jsonOutputPath: "/tmp/public.json",
      markdownOutputPath: "/tmp/public.md"
    });
    expect(() => parsePublishLiveEvidenceArgs([
      "--ledger", "/tmp/private.json",
      "--json-output", "/tmp/public.json",
      "--unknown", "/tmp/public.md"
    ])).toThrow(/only ledger/iu);
    expect(() => parsePublishLiveEvidenceArgs(["ledger", "/tmp/private.json"])).toThrow(/required/iu);
  });

  it("publishes deterministic JSON and Markdown without copying the private ledger", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "private-ledger.json");
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    const repository = createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() });
    await repository.create(privateLedger());

    const first = await publishLiveEvidence({
      ledgerPath,
      repositoryRoot: process.cwd(),
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    });
    const firstJson = await readFile(jsonPath, "utf8");
    const firstMarkdown = await readFile(markdownPath, "utf8");
    const privateJson = await readFile(ledgerPath, "utf8");
    const second = await publishLiveEvidence({
      ledgerPath,
      repositoryRoot: process.cwd(),
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    });

    expect(await readFile(jsonPath, "utf8")).toBe(firstJson);
    expect(await readFile(markdownPath, "utf8")).toBe(firstMarkdown);
    expect(second).toEqual(first);
    expect(firstJson).not.toBe(privateJson);
    expect(firstJson).not.toContain("rollbackSnapshot");
    expect(firstMarkdown).not.toContain("rollbackSnapshot");
    expect(firstJson).not.toContain("openingConfiguration");
    expect(firstJson).not.toContain("rollbackAudit");
    expect(firstMarkdown).not.toContain("rollbackBindingDigest");
    expect(JSON.parse(firstJson)).toMatchObject({ revision: "abcdef1234567890" });

    const stdout: string[] = [];
    const stderr: string[] = [];
    expect(await runPublishLiveEvidenceCli([
      "--ledger", ledgerPath,
      "--json-output", jsonPath,
      "--markdown-output", markdownPath
    ], {
      repositoryRoot: process.cwd(),
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(stdout.join("\n")).toMatch(/published.*cases=14/iu);
    expect(stderr).toEqual([]);
  });

  it("rejects overlapping and non-regular public targets before replacement", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "private-ledger.json");
    const directoryTarget = join(root, "directory-target");
    const symlinkTarget = join(root, "symlink-target.json");
    const regularTarget = join(root, "regular-target.json");
    await createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() }).create(privateLedger());
    await mkdir(directoryTarget);
    await writeFile(regularTarget, "old\n", "utf8");
    await symlink(regularTarget, symlinkTarget);

    await expect(publishLiveEvidence({
      ledgerPath,
      repositoryRoot: process.cwd(),
      jsonOutputPath: regularTarget,
      markdownOutputPath: regularTarget
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
    for (const [invalidTarget, suffix] of [[directoryTarget, "dir"], [symlinkTarget, "link"]] as const) {
      await expect(publishLiveEvidence({
        ledgerPath,
        repositoryRoot: process.cwd(),
        jsonOutputPath: invalidTarget,
        markdownOutputPath: join(root, `other-${suffix}.md`)
      })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
    }
    expect(await readFile(regularTarget, "utf8")).toBe("old\n");
  });

  it("rejects a permissive ledger and preserves old artifacts on publication failure", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "private-ledger.json");
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    await writeFile(ledgerPath, JSON.stringify(privateLedger()), { mode: 0o600 });
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");
    await chmod(ledgerPath, 0o644);

    await expect(publishLiveEvidence({
      ledgerPath,
      repositoryRoot: process.cwd(),
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    })).rejects.toMatchObject({ code: "LIVE_LEDGER_PERMISSION_INVALID" });
    expect(await readFile(jsonPath, "utf8")).toBe("old-json\n");
    expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");
  });

  it("restores both old artifacts when installation fails after the first replacement", async () => {
    const root = await temporaryRoot();
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");

    await expect(writeArtifactPair({
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath,
      json: "new-json\n",
      markdown: "new-markdown\n"
    }, {
      beforeRename({ phase }) {
        if (phase === "INSTALL_MARKDOWN") throw new Error("fault: second install");
      }
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_WRITE_FAILED" });

    expect(await readFile(jsonPath, "utf8")).toBe("old-json\n");
    expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");
  });

  it("retains the recoverable backup and surfaces a stable error when restore fails", async () => {
    const root = await temporaryRoot();
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");
    let retainedJsonBackup: string | undefined;

    await expect(writeArtifactPair({
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath,
      json: "new-json\n",
      markdown: "new-markdown\n"
    }, {
      beforeRename({ phase, source }) {
        if (phase === "INSTALL_MARKDOWN") throw new Error("fault: second install");
        if (phase === "RESTORE_JSON") {
          retainedJsonBackup = source;
          throw new Error("fault: restore json");
        }
      }
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_WRITE_FAILED" });

    expect(retainedJsonBackup).toBeDefined();
    expect(await readFile(retainedJsonBackup!, "utf8")).toBe("old-json\n");
    expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");
    await expect(readFile(jsonPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("cleans staged files when a fresh pair install fails before either target is visible", async () => {
    const root = await temporaryRoot();
    const jsonPath = join(root, "fresh-evidence.json");
    const markdownPath = join(root, "fresh-evidence.md");

    await expect(writeArtifactPair({
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath,
      json: "new-json\n",
      markdown: "new-markdown\n"
    }, {
      beforeRename({ phase }) {
        if (phase === "INSTALL_JSON") throw new Error("fault: first install");
      }
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_WRITE_FAILED" });

    await expect(readFile(jsonPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(markdownPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await import("node:fs/promises")).readdir(root)).resolves.not.toContainEqual(
      expect.stringMatching(/[.](?:tmp|bak)-/u)
    );
  });

  it("retains only the markdown backup when its restore fails", async () => {
    const root = await temporaryRoot();
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");
    let retainedMarkdownBackup: string | undefined;

    await expect(writeArtifactPair({
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath,
      json: "new-json\n",
      markdown: "new-markdown\n"
    }, {
      beforeRename({ phase, source }) {
        if (phase === "INSTALL_MARKDOWN") throw new Error("fault: second install");
        if (phase === "RESTORE_MARKDOWN") {
          retainedMarkdownBackup = source;
          throw new Error("fault: restore markdown");
        }
      }
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_WRITE_FAILED" });

    expect(await readFile(jsonPath, "utf8")).toBe("old-json\n");
    expect(retainedMarkdownBackup).toBeDefined();
    expect(await readFile(retainedMarkdownBackup!, "utf8")).toBe("old-markdown\n");
    await expect(readFile(markdownPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("maps non-ENOENT output metadata failures to a stable public error", async () => {
    const root = await temporaryRoot();
    const blockingFile = join(root, "blocking-file");
    await writeFile(blockingFile, "not-a-directory", "utf8");

    await expect(writeArtifactPair({
      jsonOutputPath: join(blockingFile, "evidence.json"),
      markdownOutputPath: join(root, "evidence.md"),
      json: "{}\n",
      markdown: "# evidence\n"
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
  });

  it("surfaces an unexpected backup hook fault without replacing either old artifact", async () => {
    const root = await temporaryRoot();
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");

    await expect(writeArtifactPair({
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath,
      json: "new-json\n",
      markdown: "new-markdown\n"
    }, {
      beforeRename({ phase }) {
        if (phase === "BACKUP_JSON") throw new Error("fault: backup json");
      }
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_WRITE_FAILED" });
    expect(await readFile(jsonPath, "utf8")).toBe("old-json\n");
    expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");
  });

  it("finds zero address, wallet, path, auth, provider, raw-response, or signed-byte sentinels in both formats and diagnostics", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "private-ledger.json");
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    const sentinel = "wallet-id-private-sentinel";
    const ledger = privateLedger();
    await writeFile(ledgerPath, JSON.stringify({
      ...ledger,
      cases: ledger.cases.map((entry, index) => index === 0 ? { ...entry, traceId: sentinel } : entry)
    }), { mode: 0o600 });
    const stdout: string[] = [];
    const stderr: string[] = [];

    const exitCode = await runPublishLiveEvidenceCli([
      "--ledger", ledgerPath,
      "--json-output", jsonPath,
      "--markdown-output", markdownPath
    ], {
      repositoryRoot: process.cwd(),
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    });

    expect(exitCode).toBe(1);
    const diagnostics = [...stdout, ...stderr].join("\n");
    expect(diagnostics).not.toContain(sentinel);
    expect(diagnostics).not.toContain(root);
    await expect(readFile(jsonPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(markdownPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not mutate private case status or write configuration while publishing", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "private-ledger.json");
    const jsonPath = join(root, "public-evidence.json");
    const markdownPath = join(root, "public-evidence.md");
    const repository = createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() });
    await repository.create(privateLedger());
    const before = await readFile(ledgerPath, "utf8");

    await publishLiveEvidence({
      ledgerPath,
      repositoryRoot: process.cwd(),
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    });

    expect(await readFile(ledgerPath, "utf8")).toBe(before);
  });
});

function privateLedger(): PrivateLiveLedger {
  return createInitialLiveLedger({
    runId: "run-2030-security",
    revision: "abcdef1234567890",
    timestamp: "2030-01-01T00:00:00.000Z",
    normalCapRaw: "200000000",
    rollbackSnapshot: {
      gatewayWriteMode: "disabled",
      approvalProvider: "NYXID",
      domainWriteFlags: [
        { domain: "CORE", enabled: false },
        { domain: "AWAKEN", enabled: false },
        { domain: "DAO", enabled: false },
        { domain: "NFT", enabled: false },
        { domain: "TOKEN", enabled: false }
      ]
    }
  });
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "aelf-public-evidence-"));
  roots.push(root);
  return root;
}
