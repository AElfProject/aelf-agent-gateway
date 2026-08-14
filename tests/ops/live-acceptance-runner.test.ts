import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
  LIVE_CASE_CATALOG,
  LIVE_DOMAINS,
  approveTokenBudget,
  computeLiveConfigurationDigest,
  confirmNormalReservation,
  createInitialLiveLedger,
  createUnapprovedTokenBudget,
  recordTokenQuoteObservation,
  reserveNormalBudget,
  sanitizeLiveEvidence,
  type PrivateLiveLedger,
  type RollbackSnapshot
} from "../../src/domain/live-acceptance.js";
import {
  createPrivateLedgerRepository,
  caseProviderGap,
  installLiveSignalHandlers,
  LiveLedgerError,
  loadReviewedCasePlan,
  parseLiveAcceptanceArgs,
  parseConfirmedCoreTransfer,
  parseReviewedCasePlan,
  projectGatewayImmutablePreview,
  projectOperationalPreflight,
  readCoreTransferGate,
  reviewedPreviewAccepts,
  runLiveAcceptance,
  runLiveAcceptanceCli,
  unavailableTypedCaseFact,
  type LiveAcceptanceRequest,
  type LiveCliComposition,
  type LiveExecutionCase,
  type LiveRuntimeBoundary,
  type PrivateLedgerRepository,
  type ReviewedLiveCasePlan
} from "../../scripts/live-acceptance.js";

const temporaryRoots: string[] = [];
const timestamp = "2030-01-01T00:00:00.000Z";
const revision = "abcdef1234567890";

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (path) => rm(path, { recursive: true, force: true })));
});

describe("owner-only private live ledger", () => {
  it("creates an outside-repository regular file with exact mode 0600", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "private-ledger.json");
    const repository = createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() });
    const ledger = liveLedger();

    await repository.create(ledger);

    const metadata = await lstat(ledgerPath);
    expect(metadata.isFile()).toBe(true);
    expect(metadata.isSymbolicLink()).toBe(false);
    expect(metadata.mode & 0o777).toBe(0o600);
    expect(await repository.load()).toEqual(ledger);
  });

  it("atomically persists reservations, confirmed spend, and stop state for restart", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "restart-ledger.json");
    const firstProcess = createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() });
    const initial = liveLedger();
    await firstProcess.create(initial);

    const reserved = reserveNormalBudget(initial.normalBudget, {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      symbol: "ELF",
      decimals: 8
    });
    const confirmed = confirmNormalReservation(reserved, {
      reservationId: "reservation-core-01",
      confirmationId: "confirmation-core-01",
      valueRaw: "700000",
      allowanceRaw: "50000",
      feeRaw: "50000",
      symbol: "ELF",
      decimals: 8
    });
    const stopped = {
      ...initial,
      mode: "STOPPED" as const,
      updatedAt: "2030-01-01T00:01:00.000Z",
      stopReason: "OPERATOR_STOP" as const,
      normalBudget: confirmed,
      cases: initial.cases.map((entry) => entry.caseId === "CORE-01" ? {
        ...entry,
        executedAt: "2030-01-01T00:01:00.000Z",
        status: "PASS" as const,
        dispatchState: "CONFIRMED" as const,
        observationCode: "CONFIRMED_ON_CHAIN" as const,
        prepareId: "prepare-core-01",
        transactionReference: "c".repeat(64),
        confirmedEffects: {
          confirmationId: "confirmation-core-01",
          valueRaw: "700000",
          allowanceRaw: "50000",
          feeRaw: "50000",
          effectCount: 1,
          symbol: "ELF",
          decimals: 8
        }
      } : entry)
    };

    await firstProcess.save(stopped);

    const restarted = await createPrivateLedgerRepository({
      ledgerPath,
      repositoryRoot: process.cwd()
    }).load();
    expect(restarted).toEqual(stopped);
    expect(restarted.normalBudget.confirmations).toHaveLength(1);
    expect(restarted.normalBudget.reservations).toHaveLength(0);
    expect(restarted.mode).toBe("STOPPED");
  });

  it("rejects relative paths and repository descendants before creating a file", async () => {
    const insidePath = resolve(process.cwd(), ".wp05-private-ledger.json");
    for (const ledgerPath of ["relative-ledger.json", process.cwd(), insidePath]) {
      expect(
        () => createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() }),
        ledgerPath
      ).toThrow(expect.objectContaining({ code: "LIVE_LEDGER_PATH_INVALID" }));
    }
    await expect(lstat(insidePath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects symlinks, directories, and group/world-readable files", async () => {
    const root = await temporaryRoot();
    const regular = join(root, "regular.json");
    const linked = join(root, "linked.json");
    const directory = join(root, "directory.json");
    await writeFile(regular, JSON.stringify(liveLedger()), { mode: 0o600 });
    await symlink(regular, linked);
    await mkdir(directory, { mode: 0o700 });

    await expect(repository(linked).load()).rejects.toMatchObject({ code: "LIVE_LEDGER_TYPE_INVALID" });
    await expect(repository(directory).load()).rejects.toMatchObject({ code: "LIVE_LEDGER_TYPE_INVALID" });

    await chmod(regular, 0o640);
    await expect(repository(regular).load()).rejects.toMatchObject({ code: "LIVE_LEDGER_PERMISSION_INVALID" });
    await chmod(regular, 0o604);
    await expect(repository(regular).save(liveLedger())).rejects.toMatchObject({
      code: "LIVE_LEDGER_PERMISSION_INVALID"
    });
  });

  it("rejects malformed JSON, unknown fields, oversized input, and unsafe diagnostics", async () => {
    const root = await temporaryRoot();
    const path = join(root, "invalid-ledger.json");
    const secretSentinel = "Bearer operator-secret-sentinel";

    await writeFile(path, `{not-json:${secretSentinel}`, { mode: 0o600 });
    let malformed: unknown;
    try {
      await repository(path).load();
    } catch (error) {
      malformed = error;
    }
    expect(malformed).toMatchObject({ code: "LIVE_LEDGER_FORMAT_INVALID" });
    expect(String(malformed)).not.toContain(secretSentinel);
    expect(String(malformed)).not.toContain(path);

    await writeFile(path, JSON.stringify({ ...liveLedger(), unexpected: true }), { mode: 0o600 });
    await expect(repository(path).load()).rejects.toMatchObject({ code: "LIVE_LEDGER_FORMAT_INVALID" });

    await writeFile(path, "x".repeat(1_048_577), { mode: 0o600 });
    await expect(repository(path).load()).rejects.toMatchObject({ code: "LIVE_LEDGER_FORMAT_INVALID" });

    let nested: unknown = "leaf";
    for (let depth = 0; depth < 80; depth += 1) nested = { nested };
    await writeFile(path, JSON.stringify(nested), { mode: 0o600 });
    await expect(repository(path).load()).rejects.toMatchObject({ code: "LIVE_LEDGER_FORMAT_INVALID" });
  });

  it("fails closed for existing targets, missing ledgers, and unavailable parent paths", async () => {
    const root = await temporaryRoot();
    const existing = join(root, "existing-ledger.json");
    await writeFile(existing, JSON.stringify(liveLedger()), { mode: 0o600 });

    await expect(repository(existing).create(liveLedger())).rejects.toMatchObject({
      code: "LIVE_LEDGER_TYPE_INVALID"
    });
    await expect(repository(join(root, "missing-ledger.json")).load()).rejects.toMatchObject({
      code: "LIVE_LEDGER_IO"
    });
    await expect(repository(join(root, "missing-parent", "ledger.json")).create(liveLedger())).rejects.toMatchObject({
      code: "LIVE_LEDGER_PATH_INVALID"
    });

    const linkedRepository = join(root, "linked-repository");
    await symlink(process.cwd(), linkedRepository);
    await expect(repository(join(linkedRepository, ".wp05-canonical-ledger.json")).create(liveLedger())).rejects.toMatchObject({
      code: "LIVE_LEDGER_PATH_INVALID"
    });
  });

  it("never treats an operator path as a cleanup target", async () => {
    const operatorRoot = await temporaryRoot();
    const operatorLedger = join(operatorRoot, "operator-ledger.json");
    await repository(operatorLedger).create(liveLedger());

    const fixtureRoot = await temporaryRoot();
    await writeFile(join(fixtureRoot, "fixture"), "temporary", "utf8");
    await rm(fixtureRoot, { recursive: true, force: true });
    temporaryRoots.splice(temporaryRoots.indexOf(fixtureRoot), 1);

    expect(JSON.parse(await readFile(operatorLedger, "utf8"))).toMatchObject({ runId: "run-2030-wp05" });
  });
});

describe("read-only-first one-domain live runner", () => {
  it("projects closed readiness, provider gaps, and typed unavailable facts", async () => {
    const ready = {
      dispatch: { unknownCount: 0 },
      storage: { status: "ready" },
      audit: { status: "ready" },
      identity: { status: "ready" },
      nodes: {
        status: "ready",
        chains: {
          AELF: { configured: true, status: "ready" },
          tDVV: { configured: true, status: "ready" }
        }
      },
      catalog: { status: "ready", forbiddenOperationIdsPresent: 0 },
      eoa: { configured: true, providerMode: "real", status: "ready" },
      worker: { configured: true, healthy: true, status: "ready" },
      domainProviders: {
        awaken: readyProvider(),
        tomorrowDao: readyProvider(),
        eforest: readyProvider()
      }
    };
    expect(projectOperationalPreflight(ready)).toEqual({
      readiness: "READY",
      unknownDispatchCount: 0,
      secretFindings: 0
    });
    expect(projectOperationalPreflight({
      ...ready,
      dispatch: { unknownCount: -1 },
      storage: [],
      privateValue: "Bearer private-readiness-sentinel"
    })).toMatchObject({ readiness: "DEGRADED", unknownDispatchCount: 1, secretFindings: 1 });

    expect(caseProviderGap(ready, coreTransferCase())).toBeUndefined();
    for (const executionCase of [
      { ...coreTransferCase(), caseId: "AWAKEN-01", domain: "AWAKEN" as const },
      daoProposalCase(),
      { ...coreTransferCase(), caseId: "NFT-01", domain: "NFT" as const },
      tokenReadCase()
    ]) {
      expect(caseProviderGap(ready, executionCase)).toBeUndefined();
    }
    expect(caseProviderGap({ ...ready, nodes: { status: "degraded", chains: {} } }, coreTransferCase())).toBe("ENDPOINT");
    expect(caseProviderGap({ ...ready, catalog: { status: "degraded", forbiddenOperationIdsPresent: 1 } }, coreTransferCase())).toBe("FIXTURE");
    expect(caseProviderGap({ ...ready, worker: { configured: true, healthy: false, status: "degraded" } }, coreTransferCase())).toBe("ENDPOINT");
    expect(caseProviderGap({ ...ready, domainProviders: { ...ready.domainProviders, awaken: {} } }, {
      ...coreTransferCase(), caseId: "AWAKEN-01", domain: "AWAKEN"
    })).toBe("ENDPOINT");

    expect(unavailableTypedCaseFact(tokenCreateCase())).toBe("STABLE_QUOTE");
    expect(unavailableTypedCaseFact({ ...coreTransferCase(), domain: "AWAKEN" })).toBe("LIQUIDITY");
    expect(unavailableTypedCaseFact(daoProposalCase())).toBe("AUTHORITY");
    expect(unavailableTypedCaseFact({ ...coreTransferCase(), domain: "NFT" })).toBe("FIXTURE");
    expect(unavailableTypedCaseFact(coreTransferCase())).toBe("FIXTURE");
  });

  it("classifies every CORE balance boundary without raw-response evidence", async () => {
    const executionCase: LiveExecutionCase = {
      ...coreTransferCase(),
      preparePath: "/transfers/prepare",
      sendPath: "/transfers/send",
      prepareBody: {
        fromWalletId: "private-disposable-wallet",
        to: "private-disposable-recipient",
        symbol: "ELF",
        amount: "0.008",
        chainId: "tDVV",
        idempotencyKey: "run-2030-wp05-core-gate"
      }
    };
    const response = (statusCode: number, body: Record<string, unknown>) =>
      readCoreTransferGate({ executionCase, injectGateway: async () => ({ statusCode, body }) });

    await expect(response(404, {})).resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "AUTHORITY" });
    await expect(response(403, {})).resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "AUTHORITY" });
    await expect(response(409, {})).resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "BALANCE" });
    await expect(response(503, {})).resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "ENDPOINT" });
    await expect(response(200, { chainId: "AELF", symbol: "ELF", decimals: 8, rawAmount: "1000000" }))
      .resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "ASSET" });
    await expect(response(200, { chainId: "tDVV", symbol: "ELF", decimals: 8, rawAmount: "1" }))
      .resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "BALANCE" });
    await expect(response(200, { chainId: "tDVV", symbol: "ELF", decimals: 8, rawAmount: "1000000" }))
      .resolves.toEqual({ status: "READY" });
    await expect(readCoreTransferGate({
      executionCase: { ...executionCase, prepareBody: { ...executionCase.prepareBody, amount: "invalid" } },
      injectGateway: async () => ({ statusCode: 200, body: {} })
    })).resolves.toEqual({ status: "BLOCKED_EXTERNAL", prerequisiteCode: "FIXTURE" });
  });

  it("projects immutable Gateway previews and confirmed typed effects fail closed", () => {
    const executionCase = coreTransferCase();
    const gatewayPreview = {
      operation: "TRANSFER",
      chainId: "tDVV",
      summary: {
        symbol: "ELF",
        rawAmount: executionCase.valueRaw,
        estimatedFee: { symbol: "ELF", rawAmount: executionCase.feeCapRaw, decimals: 8 }
      },
      expiresAt: executionCase.expiresAt,
      riskLevel: executionCase.risk,
      payloadHash: executionCase.payloadHash
    };
    const preview = projectGatewayImmutablePreview(gatewayPreview, executionCase);
    expect(reviewedPreviewAccepts(preview, executionCase, new Date("2030-01-01T00:00:00.000Z"))).toBe(true);
    expect(reviewedPreviewAccepts({ ...preview, feeCapRaw: "100001" }, executionCase)).toBe(false);
    expect(reviewedPreviewAccepts({ ...preview, expiresAt: "2030-01-01T00:06:00.000Z" }, executionCase, new Date("2030-01-01T00:00:00.000Z"))).toBe(false);
    expect(reviewedPreviewAccepts({ ...preview, expiresAt: "2030-01-01T00:04:00.000Z" }, executionCase, new Date("2030-01-01T00:00:00.000Z"))).toBe(true);
    expect(() => projectGatewayImmutablePreview({ ...gatewayPreview, operation: "WRITE" }, executionCase)).toThrow(/typed live projection/iu);
    expect(() => projectGatewayImmutablePreview({
      ...gatewayPreview,
      summary: { ...gatewayPreview.summary, estimatedFee: { symbol: "USDT", rawAmount: "1", decimals: 6 } }
    }, executionCase)).toThrow(/asset unit/iu);

    const transaction = {
      chainId: "tDVV",
      txId: "c".repeat(64),
      transactionEffect: {
        schemaVersion: 1,
        confirmationId: "c".repeat(64),
        operation: "TRANSFER",
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        effectCount: 1,
        symbol: "ELF",
        decimals: 8
      }
    };
    expect(parseConfirmedCoreTransfer(transaction as never, executionCase, transaction.txId)).toMatchObject({
      status: "CONFIRMED",
      valueRaw: "800000",
      feeRaw: "50000"
    });
    expect(() => parseConfirmedCoreTransfer({ ...transaction, chainId: "AELF" } as never, executionCase, transaction.txId))
      .toThrow(/binding mismatch/iu);
    expect(() => parseConfirmedCoreTransfer({ ...transaction, transactionEffect: undefined } as never, executionCase, transaction.txId))
      .toThrow(/typed transfer observation/iu);
  });
  it("wires safe operator commands and documents the read-only default", async () => {
    const packageJson = JSON.parse(await readFile(join(process.cwd(), "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(packageJson.scripts?.["live:acceptance"]).toBe("tsx scripts/live-acceptance.ts");
    expect(packageJson.scripts?.["live:evidence:publish"]).toBe("tsx scripts/publish-live-evidence.ts");

    const stdout: string[] = [];
    const stderr: string[] = [];
    expect(await runLiveAcceptanceCli([], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout.join("\n")).toMatch(/read-only preflight.*default/iu);
    expect(stdout.join("\n")).toMatch(/outside.*repository.*0600/iu);
    expect(stdout.join("\n")).toMatch(/--execute.*explicit/iu);
  });

  it("parses only explicit ledger/case-plan paths and current-run acknowledgements", async () => {
    expect(parseLiveAcceptanceArgs([
      "--",
      "--execute",
      "--ledger", "/tmp/private-live-ledger.json",
      "--case-plan", "/tmp/reviewed-live-plan.json",
      "--ack-local-owner",
      "--ack-no-mobile"
    ])).toEqual({
      execute: true,
      ledgerPath: "/tmp/private-live-ledger.json",
      casePlanPath: "/tmp/reviewed-live-plan.json",
      localHumanAcknowledged: true,
      mobileDeliveryUnusedAcknowledged: true
    });
    expect(() => parseLiveAcceptanceArgs(["--unknown", "value"])).toThrow(/unknown argument/iu);
    expect(() => parseLiveAcceptanceArgs(["--run-id"])).toThrow(/value is missing/iu);
    expect(() => parseLiveAcceptanceArgs(["not-a-flag", "value"])).toThrow(/arguments are invalid/iu);

    const stdout: string[] = [];
    const stderr: string[] = [];
    expect(await runLiveAcceptanceCli(["--execute"], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(await runLiveAcceptanceCli(["--", "--execute"], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(stdout.join("\n")).toMatch(/missing.*zero.*writes/iu);
    expect(await runLiveAcceptanceCli(["--unknown", "value"], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(1);
    expect(stderr.join("\n")).toMatch(/LIVE_LEDGER_FORMAT_INVALID/iu);
  });

  it("keeps every missing CLI acknowledgement read-only without composing runtime or creating a ledger", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "must-not-exist.json");
    let composed = 0;
    const composition: LiveCliComposition = {
      repositoryRoot: process.cwd(),
      clock: fixedClock(),
      async loadCasePlan() {
        composed += 1;
        return reviewedPlan();
      },
      async composeRuntime() {
        composed += 1;
        return { runtime: fakeRuntime(), close: async () => undefined };
      }
    };
    for (const args of [
      ["--execute", "--ledger", ledgerPath, "--case-plan", join(root, "plan.json")],
      ["--execute", "--ledger", ledgerPath, "--case-plan", join(root, "plan.json"), "--ack-local-owner"],
      ["--execute", "--ledger", ledgerPath, "--case-plan", join(root, "plan.json"), "--ack-no-mobile"]
    ]) {
      expect(await runLiveAcceptanceCli(args, { stdout: () => undefined, stderr: () => undefined }, composition)).toBe(0);
    }
    for (const args of [
      ["--execute", "--ack-local-owner", "--ack-no-mobile"],
      ["--execute", "--ledger", ledgerPath, "--ack-local-owner", "--ack-no-mobile"],
      ["--execute", "--case-plan", join(root, "plan.json"), "--ack-local-owner", "--ack-no-mobile"]
    ]) {
      expect(await runLiveAcceptanceCli(args, { stdout: () => undefined, stderr: () => undefined }, composition)).toBe(1);
    }
    expect(composed).toBe(0);
    await expect(lstat(ledgerPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("accepts only an exact reviewed case-plan envelope and case-to-route mapping", () => {
    const plan = reviewedPlan();
    expect(parseReviewedCasePlan(plan)).toEqual(plan);
    expect(() => parseReviewedCasePlan({ ...plan, unknown: true })).toThrow(/unknown/iu);
    expect(() => parseReviewedCasePlan({ ...plan, normalCapRaw: "200000001" })).toThrow(/bounds/iu);
    expect(() => parseReviewedCasePlan({ ...plan, decisionOwner: "different-owner" })).toThrow(/bounds/iu);
    expect(() => parseReviewedCasePlan({
      ...plan,
      cases: plan.cases.map((entry) => ({ ...entry, preparePath: "/contracts/write/prepare" }))
    })).toThrow(/route/iu);
    expect(() => parseReviewedCasePlan({
      ...plan,
      cases: plan.cases.map((entry) => ({ ...entry, providerPayload: "forbidden-extra" }))
    })).toThrow(/unknown/iu);
    const readPlan = parseReviewedCasePlan({ ...plan, cases: [reviewedTokenReadCase()] });
    expect(readPlan.cases[0]).toMatchObject({
      caseId: "TOKEN-01",
      valueRaw: "0",
      allowanceRaw: "0",
      feeCapRaw: "0",
      operatorCaseCapRaw: "0"
    });
  });

  it("rejects every malformed reviewed-plan scalar and bounded file variant", async () => {
    const plan = reviewedPlan();
    const writeCase = plan.cases[0]!;
    const invalidPlans: unknown[] = [
      null,
      { ...plan, schemaVersion: 2 },
      { ...plan, targetChain: "AELF" },
      { ...plan, approvalProvider: "NYXID" },
      { ...plan, cases: "not-an-array" },
      { ...plan, cases: [] },
      { ...plan, cases: Array.from({ length: LIVE_CASE_CATALOG.length + 1 }, () => writeCase) },
      { ...plan, cases: [writeCase, writeCase] },
      { ...plan, revision: "not-hex" },
      { ...plan, normalCapRaw: "0" },
      { ...plan, normalCapRaw: "9223372036854775808" },
      { ...plan, runId: "" },
      { ...plan, runId: "x" },
      { ...plan, runId: 18 },
      { ...plan, runId: "x".repeat(513) },
      { ...plan, runId: "run\ninvalid" },
      { ...plan, cases: [{ ...writeCase, caseId: "UNKNOWN-01" }] },
      { ...plan, cases: [{ ...writeCase, chainId: "AELF" }] },
      { ...plan, cases: [{ ...writeCase, chainId: "unknown" }] },
      { ...plan, cases: [{ ...writeCase, valueRaw: "01" }] },
      { ...plan, cases: [{ ...writeCase, publicValueCapRaw: "1" }] },
      { ...plan, cases: [{ ...writeCase, publicValueCapRaw: "1", publicValueSymbol: "ELF", publicValueDecimals: 1.5 }] },
      { ...plan, cases: [{ ...writeCase, risk: "UNKNOWN" }] },
      { ...plan, cases: [{ ...writeCase, prepareBody: { oversized: "x".repeat(65_537) } }] },
      { ...plan, cases: [{ ...reviewedTokenReadCase(), chainId: "tDVV" }] },
      { ...plan, cases: [{ ...reviewedTokenReadCase(), chainId: "unknown" }] },
      { ...plan, cases: [{ ...reviewedTokenReadCase(), domain: "unknown" }] }
    ];
    for (const invalid of invalidPlans) {
      expect(() => parseReviewedCasePlan(invalid)).toThrow(LiveLedgerError);
    }
    expect(parseReviewedCasePlan({
      ...plan,
      cases: [{
        ...writeCase,
        publicValueCapRaw: "1",
        publicValueSymbol: "ELF",
        publicValueDecimals: 8
      }]
    }).cases[0]).toMatchObject({ publicValueCapRaw: "1", publicValueDecimals: 8 });
    for (const risk of ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"] as const) {
      expect(parseReviewedCasePlan({
        ...plan,
        cases: [{ ...writeCase, risk, verifyDuplicateSend: risk === "CRITICAL" }]
      }).cases[0]).toMatchObject({ risk, verifyDuplicateSend: risk === "CRITICAL" });
    }
    expect(parseReviewedCasePlan({
      ...plan,
      cases: [{ ...writeCase, domain: "unknown" }]
    }).cases[0]?.domain).toBe("CORE");

    const root = await temporaryRoot();
    const validPath = join(root, "valid-plan.json");
    const invalidPath = join(root, "invalid-plan.json");
    const largePath = join(root, "large-plan.json");
    const linkedPath = join(root, "linked-plan.json");
    await writeFile(validPath, JSON.stringify(plan), { mode: 0o600 });
    await writeFile(invalidPath, "{invalid", { mode: 0o600 });
    await writeFile(largePath, "x".repeat(1_048_577), { mode: 0o600 });
    await symlink(validPath, linkedPath);

    await expect(loadReviewedCasePlan(validPath)).resolves.toEqual(plan);
    await expect(loadReviewedCasePlan("relative-plan.json")).rejects.toMatchObject({ code: "LIVE_LEDGER_PATH_INVALID" });
    for (const path of [join(root, "missing.json"), root, linkedPath, largePath]) {
      await expect(loadReviewedCasePlan(path)).rejects.toMatchObject({ code: "LIVE_LEDGER_TYPE_INVALID" });
    }
    await expect(loadReviewedCasePlan(invalidPath)).rejects.toMatchObject({ code: "LIVE_LEDGER_FORMAT_INVALID" });
  });

  it("turns SIGINT/SIGTERM into a bounded abort signal and removes listeners", () => {
    const emitter = new EventEmitter();
    const controller = new AbortController();
    const cleanup = installLiveSignalHandlers(controller, emitter);

    expect(emitter.listenerCount("SIGINT")).toBe(1);
    expect(emitter.listenerCount("SIGTERM")).toBe(1);
    emitter.emit("SIGTERM");
    expect(controller.signal.aborted).toBe(true);
    cleanup();
    cleanup();
    expect(emitter.listenerCount("SIGINT")).toBe(0);
    expect(emitter.listenerCount("SIGTERM")).toBe(0);
  });

  it("runs the complete CLI lifecycle and always closes the composed session", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "cli-ledger.json");
    const planPath = join(root, "plan.json");
    const stdout: string[] = [];
    const stderr: string[] = [];
    let closed = 0;
    const composition: LiveCliComposition = {
      repositoryRoot: process.cwd(),
      clock: fixedClock(),
      async loadCasePlan() {
        return reviewedPlan();
      },
      async composeRuntime() {
        return {
          runtime: fakeRuntime(),
          async close() {
            closed += 1;
          }
        };
      }
    };

    expect(await runLiveAcceptanceCli([
      "--execute", "--ledger", ledgerPath, "--case-plan", planPath,
      "--ack-local-owner", "--ack-no-mobile"
    ], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    }, composition)).toBe(0);
    expect(closed).toBe(1);
    expect(stdout.join("\n")).toContain("mode=COMPLETE");
    expect(stderr).toEqual([]);

    composition.composeRuntime = async () => ({
      runtime: fakeRuntime(),
      async close() {
        throw new Error("close fault");
      }
    });
    expect(await runLiveAcceptanceCli([
      "--execute", "--ledger", join(root, "close-fault-ledger.json"), "--case-plan", planPath,
      "--ack-local-owner", "--ack-no-mobile"
    ], { stdout: () => undefined, stderr: (message) => stderr.push(message) }, composition)).toBe(1);
  });

  it("keeps an incomplete path-only CLI request read-only without composition", async () => {
    let composed = 0;
    const composition: LiveCliComposition = {
      repositoryRoot: process.cwd(),
      clock: fixedClock(),
      async loadCasePlan() {
        composed += 1;
        return reviewedPlan();
      },
      async composeRuntime() {
        composed += 1;
        return { runtime: fakeRuntime(), close: async () => undefined };
      }
    };
    expect(await runLiveAcceptanceCli([
      "--ledger", "/tmp/read-only-ledger.json"
    ], { stdout: () => undefined, stderr: () => undefined }, composition)).toBe(0);
    expect(composed).toBe(0);
  });

  it("parses no arguments and every incomplete execution request as read-only preflight", async () => {
    expect(parseLiveAcceptanceArgs([])).toEqual({
      execute: false,
      localHumanAcknowledged: false,
      mobileDeliveryUnusedAcknowledged: false
    });
    const complete = executionRequest([coreTransferCase()]);
    const incomplete: LiveAcceptanceRequest[] = [
      { ...complete, runId: undefined },
      { ...complete, revision: undefined },
      { ...complete, targetChain: undefined },
      { ...complete, rollbackSnapshot: undefined },
      { ...complete, normalCapRaw: undefined },
      { ...complete, localHumanAcknowledged: false },
      { ...complete, mobileDeliveryUnusedAcknowledged: false },
      { ...complete, approvalProvider: "NYXID" },
      { ...complete, decisionOwner: undefined },
      { ...complete, intentOwner: undefined },
      { ...complete, cases: [] }
    ];

    for (const request of incomplete) {
      const runtime = fakeRuntime();
      const result = await runLiveAcceptance({ request, runtime });
      expect(result.mode).toBe("PREFLIGHT");
      expect(runtime.calls).not.toEqual(expect.arrayContaining(["prepare", "sendPrepared", "setDomain"]));
    }
  });

  it("executes reserve -> immutable prepare -> same-owner local approval -> prepareId-only send -> reconcile", async () => {
    const runtime = fakeRuntime();
    const privateLedger = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([{ ...coreTransferCase(), verifyDuplicateSend: true }]),
      runtime,
      repository: privateLedger
    });

    expect(result).toMatchObject({ mode: "COMPLETE", exitCode: 0, rollbackVerified: true });
    expect(runtime.calls.filter((entry) => entry === "prepare")).toHaveLength(1);
    expect(runtime.calls.filter((entry) => entry === "sendPrepared:prepare-core-01")).toHaveLength(2);
    expect(runtime.receivedSendBodies).toEqual([{ prepareId: "prepare-core-01" }, { prepareId: "prepare-core-01" }]);
    expect(runtime.calls).toEqual(
      expect.arrayContaining([
        "setDomain:CORE:true",
        "prepare",
        "requestLocalApproval",
        "sendPrepared:prepare-core-01",
        "reconcile:prepare-core-01",
        "rollbackToSafeDefaults",
        "readConfiguration"
      ])
    );

    const saved = await privateLedger.load();
    const core = saved.cases.find(({ caseId }) => caseId === "CORE-01");
    expect(core).toMatchObject({ status: "PASS", dispatchState: "CONFIRMED" });
    expect(saved.normalBudget.confirmations).toHaveLength(1);
    expect(saved.normalBudget.reservations).toHaveLength(0);
    expect(saved.rollbackVerified).toBe(true);
  });

  it("durably persists the exact reservation before enabling its write domain", async () => {
    const events: string[] = [];
    const runtime = fakeRuntime();
    const originalSetDomain = runtime.setDomain.bind(runtime);
    runtime.setDomain = async (domain, enabled) => {
      events.push(`domain:${domain}:${String(enabled)}`);
      await originalSetDomain(domain, enabled);
    };
    const delegate = memoryLedger(liveLedger());
    const repository: PrivateLedgerRepository = {
      create: (ledger) => delegate.create(ledger),
      load: () => delegate.load(),
      async save(ledger) {
        if (ledger.normalBudget.reservations.some(({ caseId }) => caseId === "CORE-01")) {
          events.push("save:reservation-core-01");
        }
        await delegate.save(ledger);
      }
    };

    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository,
      clock: fixedClock()
    });

    expect(result.mode).toBe("COMPLETE");
    expect(events.indexOf("save:reservation-core-01")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("save:reservation-core-01")).toBeLessThan(events.indexOf("domain:CORE:true"));
  });

  it("never enables a write domain when durable reservation persistence fails", async () => {
    const runtime = fakeRuntime();
    const delegate = memoryLedger(liveLedger());
    let reservationFailureInjected = false;
    const repository: PrivateLedgerRepository = {
      create: (ledger) => delegate.create(ledger),
      load: () => delegate.load(),
      async save(ledger) {
        if (
          !reservationFailureInjected &&
          ledger.normalBudget.reservations.some(({ caseId }) => caseId === "CORE-01")
        ) {
          reservationFailureInjected = true;
          throw new Error("fault: reservation persistence");
        }
        await delegate.save(ledger);
      }
    };

    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository,
      clock: fixedClock()
    });

    expect(reservationFailureInjected).toBe(true);
    expect(result).toMatchObject({ mode: "STOPPED", exitCode: 1, rollbackVerified: true });
    expect(runtime.calls.filter((entry) => entry === "setDomain:CORE:true")).toHaveLength(0);
    expect(runtime.calls).not.toContain("prepare");
    expect(runtime.calls).not.toContain("requestLocalApproval");
    expect(runtime.calls.some((entry) => entry.startsWith("sendPrepared:"))).toBe(false);
  });

  it.each(["activation", "configuration"] as const)(
    "releases the original reservation when domain %s fails",
    async (failure) => {
      const runtime = fakeRuntime();
      if (failure === "activation") {
        const originalSetDomain = runtime.setDomain.bind(runtime);
        runtime.setDomain = async (domain, enabled) => {
          if (domain === "CORE" && enabled) throw new Error("fault: domain activation");
          await originalSetDomain(domain, enabled);
        };
      } else {
        const originalReadConfiguration = runtime.readConfiguration.bind(runtime);
        let injectDrift = false;
        const originalSetDomain = runtime.setDomain.bind(runtime);
        runtime.setDomain = async (domain, value) => {
          await originalSetDomain(domain, value);
          if (domain === "CORE" && value) injectDrift = true;
        };
        runtime.readConfiguration = async () => {
          const configuration = await originalReadConfiguration();
          if (!injectDrift) return configuration;
          injectDrift = false;
          return { ...configuration, enabledDomains: ["DAO"] };
        };
      }
      const repository = memoryLedger(liveLedger());

      const result = await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime,
        repository,
        clock: fixedClock()
      });

      expect(result).toMatchObject({ mode: "STOPPED", exitCode: 1, rollbackVerified: true });
      expect((await repository.load()).normalBudget.reservations).toHaveLength(0);
      expect(runtime.calls).not.toContain("prepare");
      expect(runtime.calls).not.toContain("requestLocalApproval");
      expect(runtime.calls.some((entry) => entry.startsWith("sendPrepared:"))).toBe(false);
    }
  );

  it("persists confirmed spend before the next case and disables the prior domain before switching", async () => {
    const runtime = fakeRuntime();
    const privateLedger = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase(), daoProposalCase()]),
      runtime,
      repository: privateLedger
    });

    expect(result.mode).toBe("COMPLETE");
    const firstConfirmation = privateLedger.snapshots.findIndex((entry) =>
      entry.normalBudget.confirmations.some(({ caseId }) => caseId === "CORE-01")
    );
    const secondReservation = privateLedger.snapshots.findIndex((entry) =>
      entry.normalBudget.reservations.some(({ caseId }) => caseId === "DAO-01")
    );
    expect(firstConfirmation).toBeGreaterThanOrEqual(0);
    expect(secondReservation).toBeGreaterThan(firstConfirmation);
    expect(runtime.calls.indexOf("setDomain:CORE:false")).toBeLessThan(
      runtime.calls.indexOf("setDomain:DAO:true")
    );
    expect((await privateLedger.load()).normalBudget.confirmations).toHaveLength(2);
  });

  it("stops before prepare for degraded readiness, UNKNOWN dispatch, multiple domains, or secret findings", async () => {
    const cases = [
      { preflight: { readiness: "DEGRADED" as const }, reason: "READINESS_DEGRADED" },
      { preflight: { unknownDispatchCount: 1 }, reason: "UNKNOWN_DISPATCH" },
      { config: { enabledDomains: ["CORE", "DAO"] as const }, reason: "CONTRACT_DRIFT" },
      { preflight: { secretFindings: 1 }, reason: "SECRET_FINDING" }
    ];

    for (const variation of cases) {
      const runtime = fakeRuntime(variation);
      const ledger = memoryLedger(liveLedger());
      const result = await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime,
        repository: ledger
      });
      expect(result).toMatchObject({ mode: "STOPPED", exitCode: 1 });
      expect((await ledger.load()).stopReason).toBe(variation.reason);
      expect(runtime.calls).not.toContain("prepare");
      expect(runtime.calls).toContain("rollbackToSafeDefaults");
    }
  });

  it("never lets the normal two-ELF budget authorize Token purchase, creation, or issuance", async () => {
    for (const executionCase of [tokenPurchaseCase(), tokenCreateCase(), tokenIssueCase()]) {
      const runtime = fakeRuntime();
      const ledger = memoryLedger(liveLedger());
      const result = await runLiveAcceptance({
        request: executionRequest([executionCase]),
        runtime,
        repository: ledger
      });

      expect(result.mode).toBe("COMPLETE");
      expect(runtime.calls).not.toContain("prepare");
      expect((await ledger.load()).cases.find(({ caseId }) => caseId === executionCase.caseId)).toMatchObject({
        status: "BLOCKED_EXTERNAL",
        prerequisiteCode: "TOKEN_APPROVAL"
      });
      expect((await ledger.load()).normalBudget.capRaw).toBe("200000000");
    }
  });

  it("persists a configured-provider quote observation but keeps Token creation UNAPPROVED", async () => {
    const runtime = fakeRuntime();
    const ledger = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([tokenCreateCase()]),
      runtime,
      repository: ledger
    });

    expect(result.mode).toBe("COMPLETE");
    expect(runtime.calls).not.toContain("prepare");
    expect((await ledger.load()).tokenBudget).toMatchObject({
      status: "UNAPPROVED",
      quoteObservation: {
        quoteSymbol: "ABCDE",
        priceRaw: "200000000",
        quoteObservedAt: timestamp,
        quoteExpiresAt: "2030-01-01T00:05:00.000Z"
      }
    });
  });

  it("records a fresh typed Token quote while publishing only allowlisted read facts", async () => {
    const runtime = fakeRuntime();
    const ledger = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([tokenReadCase()]),
      runtime,
      repository: ledger,
      clock: fixedClock()
    });

    expect(result.mode).toBe("COMPLETE");
    expect(runtime.calls).toContain("readTokenQuote:TOKEN-01");
    expect(runtime.calls).not.toContain("prepare");
    expect(runtime.calls.some((entry) => entry.startsWith("sendPrepared:"))).toBe(false);
    const saved = await ledger.load();
    expect(saved.tokenBudget).toMatchObject({
      status: "UNAPPROVED",
      quoteObservation: {
        quoteSymbol: "ABCDE",
        priceRaw: "200000000",
        quoteObservedAt: timestamp,
        quoteExpiresAt: "2030-01-01T00:05:00.000Z"
      }
    });
    expect(saved.cases.find(({ caseId }) => caseId === "TOKEN-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      verifiedRead: { observationDigest: "a".repeat(64) }
    });
    const publicEvidence = sanitizeLiveEvidence(saved);
    const publicArtifact = JSON.stringify(publicEvidence);
    expect(publicEvidence.cases.find(({ caseId }) => caseId === "TOKEN-01")).toMatchObject({
      status: "PASS",
      effectCount: 0,
      observation: expect.stringContaining("Verified TOKEN_SEED_QUOTE: ABCDE AVAILABLE at 2 ELF; effect count: 0.")
    });
    expect(publicArtifact).toContain("Budget class: TOKEN");
    expect(publicArtifact).not.toContain("200000000");
    expect(publicArtifact).not.toContain("a".repeat(64));
    expect(publicArtifact).not.toContain("b".repeat(64));
    expect(publicArtifact).not.toMatch(/quoteId|quoteDigest|contractSetHash|authorization|provider.?payload|raw.?response/iu);
  });

  it("accounts approved Token stages against the Token cap without consuming normal budget", async () => {
    const runtime = fakeRuntime({ tokenReconciliations: true });
    const initial = liveLedger();
    const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), tokenQuote());
    const approved = approveTokenBudget(observed, {
      ...tokenQuote(),
      approvedCapRaw: "202000000",
      approvedAt: timestamp
    });
    const ledger = memoryLedger({ ...initial, tokenBudget: approved });
    const result = await runLiveAcceptance({
      request: executionRequest([
        tokenPurchaseCase(),
        tokenCreateCase(),
        tokenIssueCase()
      ]),
      runtime,
      repository: ledger
    });

    expect(result.mode).toBe("COMPLETE");
    const saved = await ledger.load();
    expect(saved.normalBudget.confirmations).toHaveLength(0);
    expect(saved.tokenBudget).toMatchObject({
      status: "APPROVED",
      reservations: [],
      confirmations: [{ caseId: "TOKEN-02" }, { caseId: "TOKEN-03" }, { caseId: "TOKEN-04" }]
    });
    expect(sanitizeLiveEvidence(saved).cases.find(({ caseId }) => caseId === "TOKEN-04")?.boundedValue).toBe(
      "Confirmed 0.005 ELF <= separately approved 2.02 ELF"
    );
  });

  it("invalidates an approved Token cap against a fresh runtime quote or contract-set drift", async () => {
    for (const quoteDrift of [
      { priceRaw: "200000001" },
      { contractSetHash: "d".repeat(64) }
    ]) {
      const initial = liveLedger();
      const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), tokenQuote());
      const approved = approveTokenBudget(observed, {
        ...tokenQuote(),
        approvedCapRaw: "202000000",
        approvedAt: timestamp
      });
      const runtime = fakeRuntime({ tokenQuoteOverride: { ...tokenQuote(), ...quoteDrift } });
      const ledger = memoryLedger({ ...initial, tokenBudget: approved });

      const result = await runLiveAcceptance({
        request: executionRequest([tokenCreateCase()]),
        runtime,
        repository: ledger,
        clock: fixedClock()
      });

      expect(result.mode).toBe("COMPLETE");
      expect(runtime.calls).toContain("readTokenQuote:TOKEN-03");
      expect(runtime.calls).not.toContain("prepare");
      expect((await ledger.load()).tokenBudget).toEqual({ status: "UNAPPROVED", runId: initial.runId });
    }
  });

  it("records every external gap against the original case without a substitute write", async () => {
    for (const prerequisiteCode of [
      "ENDPOINT",
      "ASSET",
      "AUTHORITY",
      "BALANCE",
      "FIXTURE",
      "LIQUIDITY",
      "STABLE_QUOTE"
    ] as const) {
      const runtime = fakeRuntime({ caseGate: prerequisiteCode });
      const ledger = memoryLedger(liveLedger());
      await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime,
        repository: ledger
      });

      expect(runtime.calls).not.toContain("prepare");
      expect((await ledger.load()).cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
        caseId: "CORE-01",
        status: "BLOCKED_EXTERNAL",
        prerequisiteCode
      });
    }
  });

  it("rejects malformed preview fields before reservation, domain enablement, or prepare", async () => {
    for (const malformed of [
      { payloadHash: "not-a-digest" },
      { valueRaw: "0.1" },
      { feeCapRaw: "-1" },
      { contract: "raw signed transaction" },
      { method: "" },
      { risk: "Bearer private-sentinel" }
    ]) {
      const runtime = fakeRuntime();
      const ledger = memoryLedger(liveLedger());
      const result = await runLiveAcceptance({
        request: executionRequest([{ ...coreTransferCase(), ...malformed } as unknown as LiveExecutionCase]),
        runtime,
        repository: ledger
      });
      expect(result.mode).toBe("STOPPED");
      expect(runtime.calls).not.toContain("prepare");
      expect(runtime.calls.some((entry) => entry.startsWith("setDomain:"))).toBe(false);
    }
  });

  it("stops without PASS when reconciliation returns a non-canonical or private reference", async () => {
    const runtime = fakeRuntime({
      reconcileReference: "https://localhost/tx/" + "c".repeat(64) + "?token=private"
    });
    const ledger = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: ledger
    });

    expect(result.mode).toBe("STOPPED");
    expect((await ledger.load()).stopReason).toBe("SECRET_FINDING");
    expect((await ledger.load()).cases.find(({ caseId }) => caseId === "CORE-01")?.status).not.toBe("PASS");
  });

  it("attempts rollback on exception and fails non-zero when write-disabled NyxID cannot be verified", async () => {
    const runtime = fakeRuntime({ prepareError: true, rollbackVerificationFails: true });
    const ledger = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: ledger
    });

    expect(result).toMatchObject({ mode: "STOPPED", exitCode: 1, rollbackVerified: false });
    expect(runtime.calls).toContain("rollbackToSafeDefaults");
    expect((await ledger.load()).mode).toBe("STOPPED");
    expect((await ledger.load()).stopReason).toBe("ROLLBACK_FAILED");
  });

  it("never starts a new write after restart with UNKNOWN work or after a signal", async () => {
    const unknownLedger = {
      ...liveLedger(),
      mode: "EXECUTING" as const,
      cases: liveLedger().cases.map((entry, index) => index === 0
        ? {
            ...entry,
            dispatchState: "UNKNOWN" as const,
            observationCode: "STOPPED_PENDING_RECONCILIATION" as const,
            prepareId: "prepare-core-01"
          }
        : entry)
    };
    const unknownRuntime = fakeRuntime();
    const unknownRepository = memoryLedger(unknownLedger);
    const unknownResult = await runLiveAcceptance({
      request: executionRequest([daoProposalCase()]),
      runtime: unknownRuntime,
      repository: unknownRepository
    });
    expect(unknownResult.mode).toBe("STOPPED");
    expect(unknownRuntime.calls).not.toContain("prepare");
    expect((await unknownRepository.load()).stopReason).toBe("UNKNOWN_DISPATCH");

    const controller = new AbortController();
    controller.abort();
    const signalRuntime = fakeRuntime();
    const signalRepository = memoryLedger(liveLedger());
    const signalResult = await runLiveAcceptance({
      request: { ...executionRequest([coreTransferCase()]), abortSignal: controller.signal },
      runtime: signalRuntime,
      repository: signalRepository
    });
    expect(signalResult.mode).toBe("STOPPED");
    expect(signalRuntime.calls).not.toContain("prepare");
    expect((await signalRepository.load()).stopReason).toBe("SIGNAL");
    expect(signalRuntime.calls).toContain("rollbackToSafeDefaults");
  });

  it("persists PREPARED, APPROVED, or PENDING before honoring an abort after awaited write boundaries", async () => {
    for (const boundary of ["prepare", "approval", "send"] as const) {
      const controller = new AbortController();
      const runtime = fakeRuntime({
        onPrepare: boundary === "prepare" ? () => controller.abort() : undefined,
        onApproval: boundary === "approval" ? () => controller.abort() : undefined,
        onSend: boundary === "send" ? () => controller.abort() : undefined
      });
      const ledger = memoryLedger(liveLedger());
      const result = await runLiveAcceptance({
        request: { ...executionRequest([coreTransferCase()]), abortSignal: controller.signal },
        runtime,
        repository: ledger,
        clock: fixedClock()
      });
      const saved = await ledger.load();
      expect(result.mode).toBe("STOPPED");
      expect(saved.stopReason).toBe("SIGNAL");
      expect(saved.cases.find(({ caseId }) => caseId === "CORE-01")?.dispatchState).toBe(
        boundary === "prepare" ? "PREPARED" : boundary === "approval" ? "APPROVED" : "PENDING"
      );
      if (boundary === "prepare") expect(runtime.calls).not.toContain("requestLocalApproval");
      if (boundary === "send") expect(runtime.calls).not.toContain("reconcile:prepare-core-01");
    }
  });

  it("honors an abort raised while persisting the reservation before prepare", async () => {
    const controller = new AbortController();
    const delegate = memoryLedger(liveLedger());
    const repositoryWithAbort: PrivateLedgerRepository = {
      create: (ledger) => delegate.create(ledger),
      load: () => delegate.load(),
      async save(ledger) {
        await delegate.save(ledger);
        if (ledger.normalBudget.reservations.some(({ caseId }) => caseId === "CORE-01")) {
          controller.abort();
        }
      }
    };
    const runtime = fakeRuntime();

    const result = await runLiveAcceptance({
      request: { ...executionRequest([coreTransferCase()]), abortSignal: controller.signal },
      runtime,
      repository: repositoryWithAbort,
      clock: fixedClock()
    });

    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).not.toContain("prepare");
    expect(runtime.calls).toContain("rollbackToSafeDefaults");
  });

  it("rechecks the single active domain after reservation persistence and before prepare", async () => {
    const runtime = fakeRuntime();
    const delegate = memoryLedger(liveLedger());
    let driftInjected = false;
    const repositoryWithDomainDrift: PrivateLedgerRepository = {
      create: (ledger) => delegate.create(ledger),
      load: () => delegate.load(),
      async save(ledger) {
        await delegate.save(ledger);
        if (!driftInjected && ledger.normalBudget.reservations.some(({ caseId }) => caseId === "CORE-01")) {
          driftInjected = true;
          await runtime.setDomain("DAO", true);
        }
      }
    };

    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: repositoryWithDomainDrift,
      clock: fixedClock()
    });

    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).not.toContain("prepare");
    expect((await delegate.load()).stopReason).toBe("CONTRACT_DRIFT");
    expect(runtime.calls).toContain("rollbackToSafeDefaults");
  });

  it.each([
    "ENDPOINT",
    "ASSET",
    "AUTHORITY",
    "BALANCE",
    "FIXTURE",
    "LIQUIDITY",
    "STABLE_QUOTE"
  ] as const)("persists READY to %s drift on the original case before any prepare/send", async (prerequisiteCode) => {
    const runtime = fakeRuntime();
    let gateRead = 0;
    runtime.readCaseGate = async () => {
      runtime.calls.push("readCaseGate");
      gateRead += 1;
      return gateRead === 1
        ? { status: "READY" as const }
        : { status: "BLOCKED_EXTERNAL" as const, prerequisiteCode };
    };
    const ledger = memoryLedger(liveLedger());

    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: ledger,
      clock: fixedClock()
    });

    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).not.toContain("prepare");
    expect(runtime.calls.some((entry) => entry.startsWith("sendPrepared:"))).toBe(false);
    expect((await ledger.load()).cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      caseId: "CORE-01",
      status: "BLOCKED_EXTERNAL",
      dispatchState: "NOT_STARTED",
      observationCode: "BLOCKED_BY_PREREQUISITE",
      prerequisiteCode
    });
    expect((await ledger.load()).normalBudget.reservations).toHaveLength(0);
  });

  it.each(["initial-executing", "restart-settlement", "active-domain", "final-audit"] as const)(
    "attempts rollback when %s persistence fails",
    async (fault) => {
      const base = liveLedger();
      const pending = fault === "restart-settlement"
        ? {
            ...base,
            mode: "EXECUTING" as const,
            normalBudget: reserveNormalBudget(base.normalBudget, {
              reservationId: "reservation-core-01",
              caseId: "CORE-01",
              operatorCaseCapRaw: "1000000",
              valueRaw: "800000",
              allowanceRaw: "0",
              feeRaw: "100000",
              symbol: "ELF",
              decimals: 8
            }),
            cases: base.cases.map((entry) => entry.caseId === "CORE-01" ? {
              ...entry,
              dispatchState: "PENDING" as const,
              observationCode: "NOT_EXECUTED" as const,
              prepareId: "prepare-core-01"
            } : entry)
          }
        : base;
      const delegate = memoryLedger(pending);
      let injected = false;
      const failingRepository: PrivateLedgerRepository = {
        create: (ledger) => delegate.create(ledger),
        load: () => delegate.load(),
        async save(ledger) {
          const shouldFail = !injected && (
            (fault === "initial-executing" && ledger.mode === "EXECUTING" && ledger.activeDomain === null) ||
            (fault === "restart-settlement" && ledger.cases.some((entry) => entry.status === "PASS")) ||
            (fault === "active-domain" && ledger.activeDomain === "CORE") ||
            (fault === "final-audit" && ledger.rollbackAudit !== null)
          );
          if (shouldFail) {
            injected = true;
            throw new Error(`fault: ${fault}`);
          }
          await delegate.save(ledger);
        }
      };
      const runtime = fakeRuntime();

      await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime,
        repository: failingRepository,
        clock: fixedClock()
      }).catch(() => undefined);

      expect(injected).toBe(true);
      expect(runtime.calls, fault).toContain("rollbackToSafeDefaults");
      expect(runtime.calls.at(-1), fault).toBe("readConfiguration");
    }
  );

  it.each([
    "prepare-id",
    "preview-drift",
    "approval-denied",
    "first-send-binding",
    "duplicate-send-binding",
    "duplicate-observation-missing",
    "duplicate-observation-drift",
    "reconcile-failed",
    "reconcile-pending",
    "reconcile-unknown",
    "effect-budget"
  ] as const)("fails closed for %s provider evidence drift", async (variation) => {
    const runtime = fakeRuntime();
    const originalPrepare = runtime.prepare.bind(runtime);
    const originalSend = runtime.sendPrepared.bind(runtime);
    const originalReconcile = runtime.reconcile.bind(runtime);
    let sends = 0;

    if (variation === "prepare-id" || variation === "preview-drift") {
      runtime.prepare = async (input) => {
        const prepared = await originalPrepare(input);
        return variation === "prepare-id"
          ? { ...prepared, prepareId: "x" }
          : { ...prepared, preview: { ...prepared.preview, valueRaw: "1" } };
      };
    }
    if (variation === "approval-denied") {
      runtime.requestLocalApproval = async () => ({
        approved: false,
        decisionOwner: "operator-owner",
        provider: "LOCAL"
      });
    }
    if (variation.includes("send") || variation.includes("observation")) {
      runtime.sendPrepared = async (body) => {
        sends += 1;
        const response = await originalSend(body);
        if (variation === "first-send-binding" && sends === 1) return { ...response, prepareId: "wrong-prepare-id" };
        if (variation === "duplicate-send-binding" && sends === 2) return { ...response, prepareId: "wrong-prepare-id" };
        if (variation === "duplicate-observation-missing") return { prepareId: response.prepareId, status: response.status };
        if (variation === "duplicate-observation-drift" && sends === 2 && response.observation !== undefined) {
          return {
            ...response,
            observation: { ...response.observation, transactionReference: "d".repeat(64) }
          };
        }
        return response;
      };
    }
    if (variation.startsWith("reconcile-")) {
      const status = variation.slice("reconcile-".length).toUpperCase() as "FAILED" | "PENDING" | "UNKNOWN";
      runtime.reconcile = async () => ({ status });
    }
    if (variation === "effect-budget") {
      runtime.reconcile = async (input) => {
        const reconciled = await originalReconcile(input);
        return reconciled.status === "CONFIRMED"
          ? { ...reconciled, feeRaw: "100001" }
          : reconciled;
      };
    }

    const duplicate = variation.includes("duplicate") || variation.includes("observation");
    const result = await runLiveAcceptance({
      request: executionRequest([{ ...coreTransferCase(), verifyDuplicateSend: duplicate }]),
      runtime,
      repository: memoryLedger(liveLedger()),
      clock: fixedClock()
    });

    expect(result).toMatchObject({ mode: "STOPPED", exitCode: 1, rollbackVerified: true });
    expect(runtime.calls).toContain("rollbackToSafeDefaults");
  });

  it.each([
    "before-loop",
    "preflight",
    "configuration",
    "gate",
    "domain",
    "approval",
    "first-send",
    "duplicate-send",
    "reconcile",
    "settlement",
    "token-quote"
  ] as const)("persists and rolls back when aborted at the %s boundary", async (boundary) => {
    const controller = new AbortController();
    const runtime = fakeRuntime();
    const repository = memoryLedger(liveLedger());
    const originalPreflight = runtime.readPreflight.bind(runtime);
    const originalConfiguration = runtime.readConfiguration.bind(runtime);
    const originalGate = runtime.readCaseGate.bind(runtime);
    const originalSetDomain = runtime.setDomain.bind(runtime);
    const originalApproval = runtime.requestLocalApproval.bind(runtime);
    const originalSend = runtime.sendPrepared.bind(runtime);
    const originalReconcile = runtime.reconcile.bind(runtime);
    const originalQuote = runtime.readTokenQuote.bind(runtime);
    let preflights = 0;
    let configurations = 0;
    let sends = 0;

    if (boundary === "before-loop") controller.abort();
    runtime.readPreflight = async () => {
      const value = await originalPreflight();
      preflights += 1;
      if (boundary === "preflight" && preflights === 2) controller.abort();
      return value;
    };
    runtime.readConfiguration = async () => {
      const value = await originalConfiguration();
      configurations += 1;
      if (boundary === "configuration" && configurations === 2) controller.abort();
      return value;
    };
    runtime.readCaseGate = async (caseId) => {
      const value = await originalGate(caseId);
      if (boundary === "gate") controller.abort();
      return value;
    };
    runtime.setDomain = async (domain, enabled) => {
      await originalSetDomain(domain, enabled);
      if (boundary === "domain" && enabled) controller.abort();
    };
    runtime.requestLocalApproval = async (input) => {
      const value = await originalApproval(input);
      if (boundary === "approval") controller.abort();
      return value;
    };
    runtime.sendPrepared = async (body) => {
      const value = await originalSend(body);
      sends += 1;
      if (boundary === "first-send" && sends === 1) controller.abort();
      if (boundary === "duplicate-send" && sends === 2) controller.abort();
      return value;
    };
    runtime.reconcile = async (input) => {
      const value = await originalReconcile(input);
      if (boundary === "reconcile") controller.abort();
      return value;
    };
    runtime.readTokenQuote = async (caseId) => {
      const value = await originalQuote(caseId);
      if (boundary === "token-quote") controller.abort();
      return value;
    };
    const savingRepository: PrivateLedgerRepository = {
      create: (ledger) => repository.create(ledger),
      load: () => repository.load(),
      async save(ledger) {
        await repository.save(ledger);
        if (boundary === "settlement" && ledger.normalBudget.confirmations.length === 1) controller.abort();
      }
    };
    const executionCase = boundary === "token-quote"
      ? tokenReadCase()
      : { ...coreTransferCase(), verifyDuplicateSend: boundary === "duplicate-send" };

    const result = await runLiveAcceptance({
      request: { ...executionRequest([executionCase]), abortSignal: controller.signal },
      runtime,
      repository: savingRepository,
      clock: fixedClock()
    });

    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).toContain("rollbackToSafeDefaults");
  });

  it("records rollback verification failure and preserves the original fault when cleanup also fails", async () => {
    const failedRollback = fakeRuntime({ rollbackVerificationFails: true });
    const failedResult = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime: failedRollback,
      repository: memoryLedger(liveLedger()),
      clock: fixedClock()
    });
    expect(failedResult).toEqual({ mode: "STOPPED", exitCode: 1, rollbackVerified: false });

    const cleanupFault = fakeRuntime();
    const readConfiguration = cleanupFault.readConfiguration.bind(cleanupFault);
    let configurationReads = 0;
    cleanupFault.rollbackToSafeDefaults = async () => {
      cleanupFault.calls.push("rollbackToSafeDefaults");
      throw new Error("rollback cleanup fault");
    };
    cleanupFault.readConfiguration = async () => {
      configurationReads += 1;
      if (configurationReads === 1) return readConfiguration();
      cleanupFault.calls.push("readConfiguration");
      throw new Error("verification cleanup fault");
    };
    const failingRepository = memoryLedger(liveLedger());
    failingRepository.save = async () => {
      throw new Error("authoritative persistence fault");
    };

    await expect(runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime: cleanupFault,
      repository: failingRepository,
      clock: fixedClock()
    })).rejects.toThrow(/authoritative persistence fault/iu);
    expect(cleanupFault.calls).toEqual(expect.arrayContaining(["rollbackToSafeDefaults", "readConfiguration"]));
  });

  it.each([
    { label: "unknown descriptor", entry: { ...coreTransferCase(), caseId: "UNKNOWN-01" } },
    { label: "domain drift", entry: { ...coreTransferCase(), domain: "DAO" as const } },
    { label: "chain drift", entry: { ...coreTransferCase(), chainId: "AELF" as const } },
    { label: "contract syntax", entry: { ...coreTransferCase(), contract: "x" } },
    { label: "method syntax", entry: { ...coreTransferCase(), method: "-bad" } },
    { label: "risk", entry: { ...coreTransferCase(), risk: "INVALID" as never } },
    { label: "payload hash", entry: { ...coreTransferCase(), payloadHash: "not-a-hash" } },
    { label: "raw unit", entry: { ...coreTransferCase(), valueRaw: "01" } },
    { label: "zero cap", entry: { ...coreTransferCase(), operatorCaseCapRaw: "0" } },
    { label: "over cap", entry: { ...coreTransferCase(), valueRaw: "1000001" } },
    { label: "overflow", entry: { ...coreTransferCase(), valueRaw: "9223372036854775808", operatorCaseCapRaw: "9223372036854775808" } },
    { label: "expired", entry: { ...coreTransferCase(), expiresAt: timestamp } },
    { label: "partial public value", entry: { ...coreTransferCase(), publicValueCapRaw: "1" } },
    { label: "missing token public value", entry: (() => {
      const entry = { ...tokenIssueCase() };
      delete entry.publicValueCapRaw;
      delete entry.publicValueSymbol;
      delete entry.publicValueDecimals;
      return entry;
    })() },
    { label: "unsafe read write fields", entry: { ...tokenReadCase(), preparePath: "/forbidden" } }
  ])("rejects $label before any live prepare", async ({ entry }) => {
    const runtime = fakeRuntime();
    const result = await runLiveAcceptance({
      request: executionRequest([entry]),
      runtime,
      repository: memoryLedger(liveLedger()),
      clock: fixedClock()
    });
    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).not.toContain("prepare");
  });

  it.each(["preflight-abort", "configuration-abort", "degraded", "configuration-drift", "gate-abort"] as const)(
    "revalidates the fresh write stage for %s",
    async (fault) => {
      const controller = new AbortController();
      const runtime = fakeRuntime();
      const originalPreflight = runtime.readPreflight.bind(runtime);
      const originalConfiguration = runtime.readConfiguration.bind(runtime);
      const originalGate = runtime.readCaseGate.bind(runtime);
      let preflights = 0;
      let configurations = 0;
      let gates = 0;
      runtime.readPreflight = async () => {
        const value = await originalPreflight();
        preflights += 1;
        if (fault === "preflight-abort" && preflights === 3) controller.abort();
        return fault === "degraded" && preflights === 3 ? { ...value, readiness: "DEGRADED" } : value;
      };
      runtime.readConfiguration = async () => {
        const value = await originalConfiguration();
        configurations += 1;
        if (fault === "configuration-abort" && configurations === 5) controller.abort();
        return fault === "configuration-drift" && configurations === 5
          ? { ...value, approvalProvider: "NYXID" }
          : value;
      };
      runtime.readCaseGate = async (caseId) => {
        const value = await originalGate(caseId);
        gates += 1;
        if (fault === "gate-abort" && gates === 2) controller.abort();
        return value;
      };

      const result = await runLiveAcceptance({
        request: { ...executionRequest([coreTransferCase()]), abortSignal: controller.signal },
        runtime,
        repository: memoryLedger(liveLedger()),
        clock: fixedClock()
      });
      expect(result.mode).toBe("STOPPED");
      expect(runtime.calls).not.toContain("prepare");
    }
  );

  it.each(["FAILED", "PENDING", "UNKNOWN", "CONFIRMED_UNSAFE"] as const)(
    "restarts with %s reconciliation and performs zero writes",
    async (status) => {
      const initial = liveLedger();
      const pending = {
        ...initial,
        mode: "EXECUTING" as const,
        normalBudget: reserveNormalBudget(initial.normalBudget, {
          reservationId: "reservation-core-01",
          caseId: "CORE-01",
          operatorCaseCapRaw: "1000000",
          valueRaw: "800000",
          allowanceRaw: "0",
          feeRaw: "100000",
          symbol: "ELF",
          decimals: 8
        }),
        cases: initial.cases.map((entry) => entry.caseId === "CORE-01" ? {
          ...entry,
          dispatchState: "PENDING" as const,
          observationCode: "NOT_EXECUTED" as const,
          prepareId: "prepare-core-01"
        } : entry)
      };
      const runtime = fakeRuntime();
      if (status !== "CONFIRMED_UNSAFE") {
        runtime.reconcile = async () => ({ status });
      } else {
        runtime.reconcile = async () => ({
          status: "CONFIRMED",
          confirmationId: "unsafe confirmation",
          transactionReference: "not-public",
          valueRaw: "800000",
          allowanceRaw: "0",
          feeRaw: "50000",
          effectCount: 2
        });
      }
      const repository = memoryLedger(pending);

      const result = await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime,
        repository,
        clock: fixedClock()
      });
      expect(result.mode).toBe("STOPPED");
      expect(runtime.calls).not.toContain("prepare");
      expect(runtime.calls.some((entry) => entry.startsWith("sendPrepared:"))).toBe(false);
      expect((await repository.load()).cases.find(({ caseId }) => caseId === "CORE-01")?.dispatchState)
        .toBe(status === "FAILED" ? "FAILED" : status === "PENDING" ? "PENDING" : "UNKNOWN");
    }
  );

  it("rejects an invalid trusted clock and preserves rollback attempts", async () => {
    const runtime = fakeRuntime();
    await expect(runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: memoryLedger(liveLedger()),
      clock: { now: () => new Date(Number.NaN), sleep: async () => undefined }
    })).rejects.toThrow(/invalid timestamp/iu);
    expect(runtime.calls).toContain("rollbackToSafeDefaults");
  });

  it("creates the initial ledger only after a typed missing-file result", async () => {
    const delegate = memoryLedger(liveLedger());
    let missing = true;
    let created = 0;
    const repository: PrivateLedgerRepository = {
      async load() {
        if (missing) throw new LiveLedgerError("LIVE_LEDGER_IO", "missing", "typed-missing");
        return delegate.load();
      },
      async create(ledger) {
        missing = false;
        created += 1;
        await delegate.create(ledger);
      },
      save: (ledger) => delegate.save(ledger)
    };

    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime: fakeRuntime(),
      repository,
      clock: fixedClock()
    });
    expect(result.mode).toBe("COMPLETE");
    expect(created).toBe(1);
  });

  it.each([
    { runId: "different-run" },
    { revision: "fedcba9876543210" },
    { normalBudget: { ...liveLedger().normalBudget, capRaw: "1" } },
    { mode: "STOPPED" as const, stopReason: "OPERATOR_STOP" as const },
    { degraded: true }
  ])("stops for persisted binding drift %#", async (patch) => {
    const runtime = fakeRuntime();
    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: memoryLedger({ ...liveLedger(), ...patch }),
      clock: fixedClock()
    });
    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).not.toContain("prepare");
  });

  it.each([null, "future", "expired"] as const)("blocks a read with a %s typed quote", async (quoteState) => {
    const quote = tokenQuote();
    const runtime = fakeRuntime({
      tokenQuoteOverride: quoteState === null
        ? null
        : quoteState === "future"
          ? { ...quote, quoteObservedAt: "2030-01-01T00:01:00.000Z" }
          : { ...quote, quoteExpiresAt: timestamp }
    });
    const repository = memoryLedger(liveLedger());
    const result = await runLiveAcceptance({
      request: executionRequest([tokenReadCase()]),
      runtime,
      repository,
      clock: fixedClock()
    });
    expect(result.mode).toBe("COMPLETE");
    expect((await repository.load()).cases.find(({ caseId }) => caseId === "TOKEN-01")).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisiteCode: "STABLE_QUOTE"
    });
  });

  it("keeps an approved Token case blocked when the fresh typed quote disappears", async () => {
    const initial = liveLedger();
    const observed = recordTokenQuoteObservation(createUnapprovedTokenBudget(initial.runId), tokenQuote());
    const approved = approveTokenBudget(observed, {
      ...tokenQuote(),
      approvedCapRaw: "202000000",
      approvedAt: timestamp
    });
    const runtime = fakeRuntime({ tokenQuoteOverride: null });
    const repository = memoryLedger({ ...initial, tokenBudget: approved });

    const result = await runLiveAcceptance({
      request: executionRequest([tokenCreateCase()]),
      runtime,
      repository,
      clock: fixedClock()
    });
    expect(result.mode).toBe("COMPLETE");
    expect(runtime.calls).not.toContain("prepare");
    expect((await repository.load()).cases.find(({ caseId }) => caseId === "TOKEN-03")).toMatchObject({
      status: "BLOCKED_EXTERNAL",
      prerequisiteCode: "TOKEN_APPROVAL"
    });
  });

  it.each(["current-preflight", "switch-precheck", "switch-postcheck", "after-prepare", "after-approval"] as const)(
    "stops on %s revalidation drift",
    async (fault) => {
      const runtime = fakeRuntime();
      const originalPreflight = runtime.readPreflight.bind(runtime);
      const originalConfiguration = runtime.readConfiguration.bind(runtime);
      const originalGate = runtime.readCaseGate.bind(runtime);
      let preflights = 0;
      let configurations = 0;
      let gates = 0;
      runtime.readPreflight = async () => {
        const value = await originalPreflight();
        preflights += 1;
        return fault === "current-preflight" && preflights === 2
          ? { ...value, readiness: "DEGRADED" }
          : value;
      };
      runtime.readConfiguration = async () => {
        const value = await originalConfiguration();
        configurations += 1;
        if (fault === "switch-precheck" && configurations === 3) {
          return { gatewayWriteMode: "enabled", enabledDomains: ["DAO"], approvalProvider: "LOCAL" };
        }
        if (fault === "switch-postcheck" && configurations === 4) {
          return { gatewayWriteMode: "enabled", enabledDomains: ["DAO"], approvalProvider: "LOCAL" };
        }
        return value;
      };
      runtime.readCaseGate = async (caseId) => {
        const value = await originalGate(caseId);
        gates += 1;
        const blockingGate = fault === "after-prepare" ? 3 : fault === "after-approval" ? 4 : -1;
        return gates === blockingGate
          ? { status: "BLOCKED_EXTERNAL", prerequisiteCode: "LIQUIDITY" }
          : value;
      };

      const result = await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime,
        repository: memoryLedger(liveLedger()),
        clock: fixedClock()
      });
      expect(result.mode).toBe("STOPPED");
      expect(runtime.calls).toContain("rollbackToSafeDefaults");
    }
  );

  it("records a rollback exception as an unverified rollback", async () => {
    const runtime = fakeRuntime();
    runtime.rollbackToSafeDefaults = async () => {
      runtime.calls.push("rollbackToSafeDefaults");
      throw new Error("rollback provider fault");
    };
    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: memoryLedger(liveLedger()),
      clock: fixedClock()
    });
    expect(result).toEqual({ mode: "STOPPED", exitCode: 1, rollbackVerified: false });
  });

  it("attempts rollback and verification even when STOPPED persistence throws", async () => {
    const delegate = memoryLedger(liveLedger());
    const failingRepository: PrivateLedgerRepository = {
      create: (ledger) => delegate.create(ledger),
      load: () => delegate.load(),
      async save(ledger) {
        if (ledger.mode === "STOPPED") throw new Error("fault: stopped persistence");
        await delegate.save(ledger);
      }
    };
    const runtime = fakeRuntime({ prepareError: true });

    await expect(runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository: failingRepository,
      clock: fixedClock()
    })).rejects.toThrow(/stopped persistence/iu);

    expect(runtime.calls).toContain("rollbackToSafeDefaults");
    expect(runtime.calls.at(-1)).toBe("readConfiguration");
  });

  it("reconciles persisted in-flight work atomically on restart with zero new prepare or send", async () => {
    const initial = liveLedger();
    const normalBudget = reserveNormalBudget(initial.normalBudget, {
      reservationId: "reservation-core-01",
      caseId: "CORE-01",
      operatorCaseCapRaw: "1000000",
      valueRaw: "800000",
      allowanceRaw: "100000",
      feeRaw: "100000",
      symbol: "ELF",
      decimals: 8
    });
    const pending = {
      ...initial,
      mode: "EXECUTING" as const,
      normalBudget,
      cases: initial.cases.map((entry) => entry.caseId === "CORE-01" ? {
        ...entry,
        dispatchState: "PENDING" as const,
        observationCode: "NOT_EXECUTED" as const,
        prepareId: "prepare-core-01"
      } : entry)
    };
    const runtime = fakeRuntime();
    const repository = memoryLedger(pending);

    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository,
      clock: fixedClock()
    });

    expect(result.mode).toBe("STOPPED");
    expect(runtime.calls).toContain("reconcile:prepare-core-01");
    expect(runtime.calls).not.toContain("prepare");
    expect(runtime.calls.some((entry) => entry.startsWith("sendPrepared:"))).toBe(false);
    const saved = await repository.load();
    expect(saved.cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED"
    });
    expect(saved.normalBudget).toMatchObject({ reservations: [], confirmations: [{ caseId: "CORE-01" }] });
    expect(saved.rollbackAudit).toMatchObject({
      bindingDigest: saved.rollbackBindingDigest,
      outcome: "VERIFIED"
    });
  });

  it("treats a completed run as immutable and never reuses its approvals", async () => {
    const runtime = fakeRuntime();
    const complete = liveLedger();
    const repository = memoryLedger({
      ...complete,
      mode: "COMPLETE",
      rollbackVerified: true,
      rollbackAudit: {
        bindingDigest: complete.rollbackBindingDigest,
        attemptedAt: timestamp,
        verifiedAt: timestamp,
        outcome: "VERIFIED",
        observedSafeConfigDigest: computeLiveConfigurationDigest({
          gatewayWriteMode: "disabled",
          enabledDomains: [],
          approvalProvider: "NYXID"
        })
      }
    });
    const result = await runLiveAcceptance({
      request: executionRequest([coreTransferCase()]),
      runtime,
      repository
    });

    expect(result).toEqual({ mode: "COMPLETE", exitCode: 0, rollbackVerified: true });
    expect(runtime.calls).not.toContain("prepare");
    expect(runtime.calls.some((entry) => entry.startsWith("setDomain:"))).toBe(false);
  });
});

function liveLedger() {
  return createInitialLiveLedger({
    runId: "run-2030-wp05",
    revision,
    timestamp,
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

function executionRequest(cases: readonly LiveExecutionCase[]): LiveAcceptanceRequest {
  return {
    execute: true,
    runId: "run-2030-wp05",
    revision,
    targetChain: "tDVV",
    rollbackSnapshot: safeSnapshot(),
    normalCapRaw: "200000000",
    localHumanAcknowledged: true,
    mobileDeliveryUnusedAcknowledged: true,
    approvalProvider: "LOCAL",
    decisionOwner: "operator-owner",
    intentOwner: "operator-owner",
    cases
  };
}

function reviewedPlan(): ReviewedLiveCasePlan {
  return {
    schemaVersion: 1,
    runId: "run-2030-wp05",
    revision,
    targetChain: "tDVV",
    normalCapRaw: "200000000",
    approvalProvider: "LOCAL",
    decisionOwner: "operator-owner",
    intentOwner: "operator-owner",
    cases: [{
      ...coreTransferCase(),
      preparePath: "/transfers/prepare",
      sendPath: "/transfers/send",
      prepareBody: {
        fromWalletId: "private-disposable-wallet",
        to: "private-disposable-recipient",
        symbol: "ELF",
        amount: "0.008",
        chainId: "tDVV",
        idempotencyKey: "run-2030-wp05-core-01"
      }
    }]
  };
}

function fixedClock() {
  return {
    now: () => new Date(timestamp),
    sleep: async () => undefined
  };
}

function coreTransferCase(): LiveExecutionCase {
  return {
    caseId: "CORE-01",
    chainId: "tDVV",
    domain: "CORE",
    contract: "AElf.ContractNames.Token",
    method: "Transfer",
    valueRaw: "800000",
    allowanceRaw: "0",
    feeCapRaw: "100000",
    operatorCaseCapRaw: "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "HIGH",
    payloadHash: "a".repeat(64)
  };
}

function tokenPurchaseCase(): LiveExecutionCase {
  return {
    caseId: "TOKEN-02",
    chainId: "AELF",
    domain: "TOKEN",
    contract: "AElf.ContractNames.TokenHolder",
    method: "Buy",
    valueRaw: "200000000",
    allowanceRaw: "0",
    feeCapRaw: "1000000",
    operatorCaseCapRaw: "201000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "HIGH",
    payloadHash: "b".repeat(64)
  };
}

function tokenReadCase(): LiveExecutionCase {
  return {
    caseId: "TOKEN-01",
    chainId: "AELF",
    domain: "TOKEN",
    contract: "AElf.ContractNames.TokenHolder",
    method: "GetSeedQuote",
    readInput: { symbol: "NYXQA" },
    valueRaw: "0",
    allowanceRaw: "0",
    feeCapRaw: "0",
    operatorCaseCapRaw: "0",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "LOW",
    payloadHash: "9".repeat(64)
  };
}

function reviewedTokenReadCase() {
  const { valueRaw: _value, allowanceRaw: _allowance, feeCapRaw: _fee, operatorCaseCapRaw: _cap, ...reviewed } = tokenReadCase();
  return reviewed;
}

function tokenCreateCase(): LiveExecutionCase {
  return {
    caseId: "TOKEN-03",
    chainId: "AELF",
    domain: "TOKEN",
    contract: "AElf.ContractNames.Token",
    method: "CreateToken",
    valueRaw: "0",
    allowanceRaw: "0",
    feeCapRaw: "1000000",
    operatorCaseCapRaw: "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "HIGH",
    payloadHash: "e".repeat(64)
  };
}

function tokenIssueCase(): LiveExecutionCase {
  return {
    caseId: "TOKEN-04",
    chainId: "tDVV",
    domain: "TOKEN",
    contract: "AElf.ContractNames.Token",
    method: "Issue",
    valueRaw: "0",
    allowanceRaw: "0",
    feeCapRaw: "1000000",
    operatorCaseCapRaw: "1000000",
    publicValueCapRaw: "100000000000",
    publicValueSymbol: "WP05",
    publicValueDecimals: 8,
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "HIGH",
    payloadHash: "f".repeat(64)
  };
}

function tokenQuote() {
  return {
    runId: "run-2030-wp05",
    quoteDigest: "a".repeat(64),
    contractSetHash: "b".repeat(64),
    chainId: "AELF" as const,
    quoteStatus: "AVAILABLE" as const,
    quoteSymbol: "ABCDE",
    quoteObservedAt: timestamp,
    quoteExpiresAt: "2030-01-01T00:05:00.000Z",
    priceRaw: "200000000",
    feeEstimateRaw: "1000000",
    reserveRaw: "1000000",
    prerequisiteCount: 2,
    symbol: "ELF",
    decimals: 8
  };
}

function daoProposalCase(): LiveExecutionCase {
  return {
    caseId: "DAO-01",
    chainId: "tDVV",
    domain: "DAO",
    contract: "AElf.ContractNames.Parliament",
    method: "CreateProposal",
    valueRaw: "600000",
    allowanceRaw: "100000",
    feeCapRaw: "100000",
    operatorCaseCapRaw: "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "HIGH",
    payloadHash: "d".repeat(64)
  };
}

function safeSnapshot(): RollbackSnapshot {
  return {
    gatewayWriteMode: "disabled",
    approvalProvider: "NYXID",
    domainWriteFlags: LIVE_DOMAINS.map((domain) => ({ domain, enabled: false }))
  };
}

function readyProvider() {
  return {
    enabled: true,
    read: { configured: true, status: "ready" },
    prepare: { configured: true, status: "ready" },
    send: { configured: true, status: "ready" }
  };
}

function memoryLedger(initial: PrivateLiveLedger): PrivateLedgerRepository & { snapshots: PrivateLiveLedger[] } {
  let current = structuredClone(initial);
  const snapshots: PrivateLiveLedger[] = [];
  return {
    snapshots,
    async create(ledger) {
      current = structuredClone(ledger);
      snapshots.push(structuredClone(ledger));
    },
    async load() {
      return structuredClone(current);
    },
    async save(ledger) {
      current = structuredClone(ledger);
      snapshots.push(structuredClone(ledger));
    }
  };
}

function fakeRuntime(variation: {
  preflight?: Partial<Awaited<ReturnType<LiveRuntimeBoundary["readPreflight"]>>>;
  config?: { enabledDomains: readonly (typeof LIVE_DOMAINS)[number][] };
  caseGate?: "ENDPOINT" | "ASSET" | "AUTHORITY" | "BALANCE" | "FIXTURE" | "LIQUIDITY" | "STABLE_QUOTE";
  prepareError?: boolean;
  rollbackVerificationFails?: boolean;
  reconcileReference?: string;
  tokenReconciliations?: boolean;
  onPrepare?: (() => void) | undefined;
  onApproval?: (() => void) | undefined;
  onSend?: (() => void) | undefined;
  tokenQuoteOverride?: ReturnType<typeof tokenQuote> | null | undefined;
} = {}): LiveRuntimeBoundary & { calls: string[]; receivedSendBodies: Array<{ prepareId: string }> } {
  const calls: string[] = [];
  const receivedSendBodies: Array<{ prepareId: string }> = [];
  const sendCounts = new Map<string, number>();
  let enabledDomains = [...(variation.config?.enabledDomains ?? [])];
  let writeMode: "disabled" | "enabled" = enabledDomains.length > 0 ? "enabled" : "disabled";
  let approvalProvider: "LOCAL" | "NYXID" = enabledDomains.length > 0 ? "LOCAL" : "NYXID";
  return {
    calls,
    receivedSendBodies,
    async readPreflight() {
      calls.push("readPreflight");
      return {
        readiness: "READY",
        unknownDispatchCount: 0,
        secretFindings: 0,
        ...variation.preflight
      };
    },
    async readConfiguration() {
      calls.push("readConfiguration");
      return { gatewayWriteMode: writeMode, enabledDomains, approvalProvider };
    },
    async readCaseGate() {
      calls.push("readCaseGate");
      return variation.caseGate === undefined
        ? { status: "READY" as const }
        : { status: "BLOCKED_EXTERNAL" as const, prerequisiteCode: variation.caseGate };
    },
    async readTokenQuote(caseId) {
      calls.push(`readTokenQuote:${caseId}`);
      if (!caseId.startsWith("TOKEN-") || variation.tokenQuoteOverride === null) return undefined;
      return variation.tokenQuoteOverride ?? tokenQuote();
    },
    async setDomain(domain, enabled) {
      calls.push(`setDomain:${domain}:${String(enabled)}`);
      enabledDomains = enabled
        ? [domain]
        : enabledDomains.filter((candidate) => candidate !== domain);
      writeMode = enabledDomains.length > 0 ? "enabled" : "disabled";
      approvalProvider = enabledDomains.length > 0 ? "LOCAL" : approvalProvider;
    },
    async prepare(input) {
      calls.push("prepare");
      if (variation.prepareError === true) throw new Error("provider failure with private context");
      variation.onPrepare?.();
      return { prepareId: `prepare-${input.caseId.toLowerCase()}`, preview: { ...input } };
    },
    async requestLocalApproval() {
      calls.push("requestLocalApproval");
      variation.onApproval?.();
      return { approved: true, decisionOwner: "operator-owner", provider: "LOCAL" as const };
    },
    async sendPrepared(body) {
      calls.push(`sendPrepared:${body.prepareId}`);
      receivedSendBodies.push(body);
      variation.onSend?.();
      const sendOrdinal = (sendCounts.get(body.prepareId) ?? 0) + 1;
      sendCounts.set(body.prepareId, sendOrdinal);
      return {
        prepareId: body.prepareId,
        status: "IN_PROGRESS" as const,
        ...(body.prepareId !== "prepare-core-01" ? {} : {
          observation: {
            sendOrdinal: sendOrdinal as 1 | 2,
            transactionReference: "c".repeat(64),
            transactionEffect: {
              schemaVersion: 1 as const,
              confirmationId: "c".repeat(64),
              operation: "TRANSFER" as const,
              valueRaw: "700000",
              allowanceRaw: "0",
              feeRaw: "50000",
              effectCount: 1,
              symbol: "ELF" as const,
              decimals: 8 as const
            }
          }
        })
      };
    },
    async reconcile({ prepareId }) {
      calls.push(`reconcile:${prepareId}`);
      const tokenPurchase = variation.tokenReconciliations === true && prepareId === "prepare-token-02";
      const tokenCreate = variation.tokenReconciliations === true && prepareId === "prepare-token-03";
      const tokenIssue = variation.tokenReconciliations === true && prepareId === "prepare-token-04";
      const daoProposal = prepareId === "prepare-dao-01";
      return {
        status: "CONFIRMED" as const,
        confirmationId: `confirmation-${prepareId.slice("prepare-".length)}`,
        transactionReference: variation.reconcileReference ?? (tokenCreate ? "d" : "c").repeat(64),
        valueRaw: tokenPurchase ? "200000000" : tokenCreate || tokenIssue ? "0" : daoProposal ? "500000" : "700000",
        allowanceRaw: "0",
        feeRaw: tokenPurchase || tokenCreate ? "500000" : "50000",
        effectCount: 1,
        ...(tokenIssue ? {
          feeRaw: "500000",
          publicValueRaw: "100000000000",
          publicValueSymbol: "WP05",
          publicValueDecimals: 8
        } : {})
      };
    },
    async rollbackToSafeDefaults() {
      calls.push("rollbackToSafeDefaults");
      if (!variation.rollbackVerificationFails) {
        enabledDomains = [];
        writeMode = "disabled";
        approvalProvider = "NYXID";
      }
    }
  };
}

function repository(ledgerPath: string) {
  return createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() });
}

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "aelf-live-acceptance-"));
  temporaryRoots.push(root);
  return root;
}
