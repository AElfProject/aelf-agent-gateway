import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LIVE_CASE_CATALOG,
  confirmNormalReservation,
  createInitialLiveLedger,
  livePrerequisiteNextAction,
  recordTokenQuoteObservation,
  reserveNormalBudget,
  type PrivateLiveLedger
} from "../../src/domain/live-acceptance.js";
import { createPrivateLedgerRepository } from "../../scripts/live-acceptance.js";
import {
  parsePublishLiveEvidenceArgs,
  publishLiveEvidence,
  runPublishLiveEvidenceCli,
  writeArtifactPair
} from "../../scripts/publish-live-evidence.js";

const roots: string[] = [];
const expectedLiveEvidenceHelp = "Usage: pnpm live:evidence:publish --ledger <ledger-path> --json-output <json-path> --markdown-output <markdown-path>";

interface PublicEvidenceProjection {
  readonly revision: string;
  readonly generatedAt: string;
  readonly cases: readonly PublicEvidenceProjectionRow[];
}

interface PublicEvidenceProjectionRow {
  readonly caseId: string;
  readonly executedAt: string;
  readonly chainId: string;
  readonly boundedValue?: string;
  readonly status: string;
  readonly effectCount?: number;
  readonly transactionReference?: string;
  readonly verifiedRead?: {
    readonly kind: string;
    readonly symbol: string;
    readonly status: string;
    readonly priceAmount: string;
    readonly priceSymbol: string;
  };
  readonly observation: string;
  readonly prerequisite?: string;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

describe("live evidence public/private boundary", () => {
  it("returns safe help without touching the ledger or output paths and fails closed on other argument shapes", async () => {
    const root = await temporaryRoot();
    const stdout: string[] = [];
    const stderr: string[] = [];

    expect(await runPublishLiveEvidenceCli(["--help"], {
      repositoryRoot: join(root, "unavailable-repository"),
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(stdout).toEqual([expectedLiveEvidenceHelp]);
    expect(stdout.join("\n")).toMatch(/usage:.*live:evidence:publish.*--ledger.*--json-output.*--markdown-output/iu);
    expect(stdout.join("\n")).not.toMatch(/(?:\/Users\/|\/home\/|file:\/\/|Bearer|private[_-]?key)/iu);
    expect(stderr).toEqual([]);

    for (const args of [
      ["--help", "--ledger", "ignored"],
      ["--unknown", "ignored"]
    ]) {
      const failedStdout: string[] = [];
      const failedStderr: string[] = [];
      expect(await runPublishLiveEvidenceCli(args, {
        repositoryRoot: join(root, "unavailable-repository"),
        stdout: (message) => failedStdout.push(message),
        stderr: (message) => failedStderr.push(message)
      })).toBe(1);
      expect(failedStdout).toEqual([]);
      expect(failedStderr).toHaveLength(1);
      expect(failedStderr[0]).toMatch(/LIVE_EVIDENCE_ARGUMENT_INVALID/u);
    }
    expect(await readdir(root)).toEqual([]);
  });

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
    const { repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
    const repository = createPrivateLedgerRepository({ ledgerPath, repositoryRoot });
    await repository.create(privateLedger());

    const first = await publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    });
    const firstJson = await readFile(jsonPath, "utf8");
    const firstMarkdown = await readFile(markdownPath, "utf8");
    const privateJson = await readFile(ledgerPath, "utf8");
    const second = await publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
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
      repositoryRoot,
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(stdout.join("\n")).toMatch(/published.*cases=14/iu);
    expect(stderr).toEqual([]);
  });

  it("publishes the complete ordered readiness matrix with JSON and Markdown semantic parity", async () => {
    const { repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
    await createPrivateLedgerRepository({ ledgerPath, repositoryRoot }).create(curatedLedger());

    await publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
      jsonOutputPath: jsonPath,
      markdownOutputPath: markdownPath
    });

    const publicEvidence = JSON.parse(await readFile(jsonPath, "utf8")) as PublicEvidenceProjection;
    const markdown = await readFile(markdownPath, "utf8");
    const markdownRows = parseMarkdownEvidenceRows(markdown);

    expect(parseMarkdownGeneratedAt(markdown)).toBe(publicEvidence.generatedAt);
    expect(markdownRows).toHaveLength(14);
    expect(publicEvidence.cases.map(({ caseId }) => caseId)).toEqual(
      LIVE_CASE_CATALOG.map(({ caseId }) => caseId)
    );
    expect(markdownRows.map(([caseId]) => caseId)).toEqual(
      LIVE_CASE_CATALOG.map(({ caseId }) => caseId)
    );
    expect(parseMarkdownTableRow(markdown.split("\n").find((line) => line.startsWith("| Case |"))!)).toEqual([
      "Case",
      "Revision",
      "UTC",
      "Chain",
      "Bounded value / quantity",
      "Status",
      "Effect count",
      "Transaction reference",
      "Verified read",
      "Observation / 观察",
      "Prerequisite / 前置条件"
    ]);
    expect(markdownRows).toEqual(publicEvidence.cases.map((row) => [
      row.caseId,
      publicEvidence.revision,
      row.executedAt,
      row.chainId,
      row.boundedValue ?? "—",
      row.status,
      row.effectCount?.toString() ?? "—",
      row.transactionReference ?? "—",
      renderExpectedVerifiedRead(row.verifiedRead),
      row.observation,
      row.prerequisite ?? "—"
    ]));

    const tokenRead = publicEvidence.cases.find(({ caseId }) => caseId === "TOKEN-01");
    expect(tokenRead).toEqual(expect.objectContaining({
      status: "PASS",
      effectCount: 0,
      verifiedRead: {
        kind: "TOKEN_SEED_QUOTE",
        symbol: "TSEED",
        status: "AVAILABLE",
        priceSymbol: "ELF",
        priceAmount: "2"
      }
    }));
    expect(tokenRead).not.toHaveProperty("transactionReference");
    expect(tokenRead).not.toHaveProperty("boundedValue");
    expect(markdownRows.find(([caseId]) => caseId === "TOKEN-01")?.slice(6, 9)).toEqual([
      "0", "—", "TOKEN_SEED_QUOTE: TSEED AVAILABLE at 2 ELF"
    ]);

    const confirmedWrite = publicEvidence.cases.find(({ caseId }) => caseId === "CORE-01");
    expect(confirmedWrite).toEqual(expect.objectContaining({
      status: "PASS",
      boundedValue: "0.007 ELF",
      effectCount: 1,
      transactionReference: `https://testnet.aelfscan.io/tx/${"c".repeat(64)}`
    }));
    expect(markdownRows.find(([caseId]) => caseId === "CORE-01")?.slice(4, 9)).toEqual([
      "0.007 ELF",
      "PASS",
      "1",
      `https://testnet.aelfscan.io/tx/${"c".repeat(64)}`,
      "—"
    ]);

    for (const [caseId, expectedPrerequisite] of [
      ["DAO-01", livePrerequisiteNextAction("PROPOSER_AUTHORITY")],
      ["NFT-04", livePrerequisiteNextAction("ACTIVE_LISTING")],
      [
        "TOKEN-02",
        "Provide current AELF MainChain funding and a separate current run-bound Token cap approval; do not prepare before both are confirmed."
      ]
    ] as const) {
      const row = publicEvidence.cases.find((entry) => entry.caseId === caseId);
      expect(row).toEqual(expect.objectContaining({
        status: "BLOCKED_EXTERNAL",
        prerequisite: expectedPrerequisite
      }));
      expect(markdownRows.find(([rowCaseId]) => rowCaseId === caseId)?.[10]).toBe(
        expectedPrerequisite
      );
      expect(row?.prerequisite).not.toMatch(/https?:|(?:wallet|owner|provider)[_-]?id|[1-9A-HJ-NP-Za-km-z]{45,60}/iu);
      expect((row?.prerequisite as string).length).toBeLessThanOrEqual(500);
    }

    for (const row of publicEvidence.cases.filter(({ status }) => status === "NOT_RUN")) {
      expect(row).not.toHaveProperty("effectCount");
      expect(row).not.toHaveProperty("transactionReference");
      expect(row).not.toHaveProperty("verifiedRead");
      expect(row).not.toHaveProperty("prerequisite");
    }
  });

  it("rejects overlapping and non-regular public targets before replacement", async () => {
    const { repositoryRoot, ledgerPath, outputRoot } = await publicationFixture();
    const directoryTarget = join(outputRoot, "directory-target");
    const symlinkTarget = join(outputRoot, "symlink-target.json");
    const regularTarget = join(outputRoot, "regular-target.json");
    await createPrivateLedgerRepository({ ledgerPath, repositoryRoot }).create(privateLedger());
    await mkdir(directoryTarget);
    await writeFile(regularTarget, "old\n", "utf8");
    await symlink(regularTarget, symlinkTarget);

    await expect(publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
      jsonOutputPath: regularTarget,
      markdownOutputPath: regularTarget
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
    for (const [invalidTarget, suffix] of [[directoryTarget, "dir"], [symlinkTarget, "link"]] as const) {
      await expect(publishLiveEvidence({
        ledgerPath,
        repositoryRoot,
        jsonOutputPath: invalidTarget,
        markdownOutputPath: join(outputRoot, `other-${suffix}.md`)
      })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
    }
    expect(await readFile(regularTarget, "utf8")).toBe("old\n");
  });

  it("rejects outside, parent traversal, and symlink-parent escapes without replacing old artifacts", async () => {
    const { root, repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
    await createPrivateLedgerRepository({ ledgerPath, repositoryRoot }).create(privateLedger());
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");
    const outsideJsonPath = join(root, "outside-evidence.json");
    const outsideMarkdownPath = join(root, "outside-evidence.md");
    await writeFile(outsideJsonPath, "old-outside-json\n", "utf8");
    await writeFile(outsideMarkdownPath, "old-outside-markdown\n", "utf8");

    for (const [candidateJson, candidateMarkdown] of [
      [outsideJsonPath, markdownPath],
      [`${repositoryRoot}/docs/../../traversal-evidence.json`, markdownPath]
    ] as const) {
      await expect(publishLiveEvidence({
        ledgerPath,
        repositoryRoot,
        jsonOutputPath: candidateJson,
        markdownOutputPath: candidateMarkdown
      })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
      expect(await readFile(jsonPath, "utf8")).toBe("old-json\n");
      expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");
      expect(await readFile(outsideJsonPath, "utf8")).toBe("old-outside-json\n");
    }

    const outsideDirectory = join(root, "outside-directory");
    const escapeDirectory = join(repositoryRoot, "escape-directory");
    await mkdir(outsideDirectory);
    await symlink(outsideDirectory, escapeDirectory);
    const escapedJsonPath = join(escapeDirectory, "public-evidence.json");
    await writeFile(escapedJsonPath, "old-escaped-json\n", "utf8");
    await expect(publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
      jsonOutputPath: escapedJsonPath,
      markdownOutputPath: markdownPath
    })).rejects.toMatchObject({ code: "LIVE_EVIDENCE_OUTPUT_INVALID" });
    expect(await readFile(escapedJsonPath, "utf8")).toBe("old-escaped-json\n");
    expect(await readFile(markdownPath, "utf8")).toBe("old-markdown\n");
    expect(await readFile(outsideMarkdownPath, "utf8")).toBe("old-outside-markdown\n");
  });

  it("rejects a permissive ledger and preserves old artifacts on publication failure", async () => {
    const { repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
    await writeFile(ledgerPath, JSON.stringify(privateLedger()), { mode: 0o600 });
    await writeFile(jsonPath, "old-json\n", "utf8");
    await writeFile(markdownPath, "old-markdown\n", "utf8");
    await chmod(ledgerPath, 0o644);

    await expect(publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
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
    const { root, repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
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
      repositoryRoot,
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

  it("rejects closed-schema private material without leaking it through artifacts or diagnostics", async () => {
    const privateFields = [
      ["privateKey", `0x${"1".repeat(64)}`],
      ["authorization", "Bearer header.payload.signature"],
      ["signedTransaction", `0x${"ab".repeat(128)}`],
      ["providerRawResponse", "provider-payload-private-sentinel"],
      ["internalApprovalId", "approval-private-sentinel"],
      ["walletRepository", "wallet-id-private-sentinel"],
      ["privateLedgerPath", "/Users/example/private-ledger.json"],
      ["unknownField", "unknown-private-sentinel"]
    ] as const;

    for (const [field, sentinel] of privateFields) {
      const { repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
      await writeFile(ledgerPath, JSON.stringify({ ...curatedLedger(), [field]: sentinel }), { mode: 0o600 });
      const stdout: string[] = [];
      const stderr: string[] = [];

      expect(await runPublishLiveEvidenceCli([
        "--ledger", ledgerPath,
        "--json-output", jsonPath,
        "--markdown-output", markdownPath
      ], {
        repositoryRoot,
        stdout: (message) => stdout.push(message),
        stderr: (message) => stderr.push(message)
      }), field).toBe(1);
      expect([...stdout, ...stderr].join("\n"), field).not.toContain(sentinel);
      await expect(readFile(jsonPath, "utf8"), field).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(markdownPath, "utf8"), field).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("does not mutate private case status or write configuration while publishing", async () => {
    const { repositoryRoot, ledgerPath, jsonPath, markdownPath } = await publicationFixture();
    const repository = createPrivateLedgerRepository({ ledgerPath, repositoryRoot });
    await repository.create(privateLedger());
    const before = await readFile(ledgerPath, "utf8");

    await publishLiveEvidence({
      ledgerPath,
      repositoryRoot,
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

function curatedLedger(): PrivateLiveLedger {
  const initial = privateLedger();
  const reserved = reserveNormalBudget(initial.normalBudget, {
    reservationId: "reservation-core-01",
    caseId: "CORE-01",
    operatorCaseCapRaw: "1000000",
    valueRaw: "700000",
    allowanceRaw: "100000",
    feeRaw: "100000",
    symbol: "ELF",
    decimals: 8
  });
  const normalBudget = confirmNormalReservation(reserved, {
    reservationId: "reservation-core-01",
    confirmationId: "confirmation-core-01",
    valueRaw: "700000",
    allowanceRaw: "50000",
    feeRaw: "50000",
    symbol: "ELF",
    decimals: 8
  });
  const quoteDigest = "a".repeat(64);
  const initialTokenBudget = initial.tokenBudget;
  if (initialTokenBudget.status !== "UNAPPROVED") throw new Error("Test ledger must start unapproved");
  const tokenBudget = recordTokenQuoteObservation(initialTokenBudget, {
    runId: initial.runId,
    quoteDigest,
    contractSetHash: "b".repeat(64),
    chainId: "AELF",
    quoteStatus: "AVAILABLE",
    quoteSymbol: "TSEED",
    quoteObservedAt: "2030-01-01T00:00:00.000Z",
    quoteExpiresAt: "2030-01-01T00:01:00.000Z",
    priceRaw: "200000000",
    feeEstimateRaw: "1000000",
    reserveRaw: "0",
    prerequisiteCount: 0,
    symbol: "ELF",
    decimals: 8
  });

  return {
    ...initial,
    normalBudget,
    tokenBudget,
    cases: initial.cases.map((entry) => {
      if (entry.caseId === "CORE-01") {
        return {
          ...entry,
          status: "PASS",
          dispatchState: "CONFIRMED",
          observationCode: "CONFIRMED_ON_CHAIN",
          prepareId: "prepare-core-01",
          transactionReference: `https://testnet.aelfscan.io/tx/${"c".repeat(64)}`,
          confirmedEffects: {
            confirmationId: "confirmation-core-01",
            valueRaw: "700000",
            allowanceRaw: "50000",
            feeRaw: "50000",
            effectCount: 1,
            symbol: "ELF",
            decimals: 8
          }
        };
      }
      if (entry.caseId === "TOKEN-01") {
        return {
          ...entry,
          status: "PASS",
          dispatchState: "CONFIRMED",
          observationCode: "READ_ONLY_CONFIRMED",
          verifiedRead: {
            verificationId: "verification-token-01",
            observedAt: "2030-01-01T00:00:00.000Z",
            observationDigest: quoteDigest
          }
        };
      }
      const prerequisiteCode = entry.caseId === "DAO-01"
        ? "PROPOSER_AUTHORITY"
        : entry.caseId === "NFT-04"
          ? "ACTIVE_LISTING"
          : entry.caseId === "TOKEN-02"
            ? "MAINCHAIN_FUNDING"
            : undefined;
      return prerequisiteCode === undefined ? entry : {
        ...entry,
        status: "BLOCKED_EXTERNAL",
        dispatchState: "NOT_STARTED",
        observationCode: "BLOCKED_BY_PREREQUISITE",
        prerequisiteCode
      };
    })
  };
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "aelf-public-evidence-"));
  roots.push(root);
  return root;
}

async function publicationFixture(): Promise<{
  readonly root: string;
  readonly repositoryRoot: string;
  readonly outputRoot: string;
  readonly ledgerPath: string;
  readonly jsonPath: string;
  readonly markdownPath: string;
}> {
  const root = await temporaryRoot();
  const repositoryRoot = join(root, "repository");
  const outputRoot = join(repositoryRoot, "docs");
  await mkdir(outputRoot, { recursive: true });
  return {
    root,
    repositoryRoot,
    outputRoot,
    ledgerPath: join(root, "private-ledger.json"),
    jsonPath: join(outputRoot, "live-transaction-evidence.json"),
    markdownPath: join(outputRoot, "live-transaction-evidence.md")
  };
}

function parseMarkdownEvidenceRows(markdown: string): readonly (readonly string[])[] {
  return markdown
    .split("\n")
    .filter((line) => /^\| (?:CORE|AWAKEN|DAO|NFT|TOKEN)-\d{2} \|/u.test(line))
    .map(parseMarkdownTableRow);
}

function parseMarkdownGeneratedAt(markdown: string): string {
  const metadata = markdown
    .split("\n")
    .filter((line) => line.startsWith("Generated at / 生成时间"));
  expect(metadata).toHaveLength(1);
  const match = /^Generated at \/ 生成时间：`([^`]+)`$/u.exec(metadata[0]!);
  expect(match).not.toBeNull();
  return match![1]!;
}

function parseMarkdownTableRow(row: string): readonly string[] {
  const cells = row.slice(2, -2).split(" | ");
  expect(cells).toHaveLength(11);
  return cells;
}

function renderExpectedVerifiedRead(read: PublicEvidenceProjectionRow["verifiedRead"]): string {
  return read === undefined
    ? "—"
    : `${read.kind}: ${read.symbol} ${read.status} at ${read.priceAmount} ${read.priceSymbol}`;
}
