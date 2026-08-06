import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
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
  createDefaultLiveCliComposition,
  createPrivateLedgerRepository,
  installLiveSignalHandlers,
  parseLiveAcceptanceArgs,
  parseReviewedCasePlan,
  runLiveAcceptance,
  runLiveAcceptanceCli,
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

  it("black-box exercises the production composeRuntime adapter through actual preview and durable public observation", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "cli-private-ledger.json");
    const casePlanPath = join(root, "reviewed-case-plan.json");
    await writeFile(casePlanPath, JSON.stringify(reviewedPlan()), { mode: 0o600 });
    const gateway = productionGatewayHarness();
    const composition = createDefaultLiveCliComposition(gateway.dependencies);
    const probe = await composition.composeRuntime(reviewedPlan());
    await expect(probe.runtime.readPreflight()).resolves.toEqual({
      readiness: "READY",
      unknownDispatchCount: 0,
      secretFindings: 0
    });
    await expect(probe.runtime.readConfiguration()).resolves.toEqual({
      gatewayWriteMode: "disabled",
      enabledDomains: [],
      approvalProvider: "NYXID"
    });
    await probe.close();
    const stdout: string[] = [];
    const stderr: string[] = [];

    const exitCode = await runLiveAcceptanceCli([
      "--execute",
      "--ledger", ledgerPath,
      "--case-plan", casePlanPath,
      "--ack-local-owner",
      "--ack-no-mobile"
    ], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    }, composition);

    expect(exitCode, `${stderr.join("\n")}\n${gateway.calls.join("\n")}`).toBe(0);
    expect(stderr).toEqual([]);
    expect(gateway.calls).toEqual(expect.arrayContaining([
      "POST /transfers/prepare",
      "POST /transfers/send",
      `GET /transactions/${gateway.txId}?chainId=tDVV`
    ]));
    expect(gateway.calls.filter((entry) => entry === "POST /transfers/prepare")).toHaveLength(1);
    expect(gateway.calls.filter((entry) => entry === "POST /transfers/send")).toHaveLength(1);
    expect((await repository(ledgerPath).load()).cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      confirmedEffects: {
        valueRaw: "800000",
        allowanceRaw: "0",
        feeRaw: "50000",
        effectCount: 1
      }
    });
    expect(stdout.join("\n")).toMatch(/mode=COMPLETE.*rollbackVerified=true/iu);
  });

  it("reconciles a persisted ledger with a fresh production composition and zero prepare/send", async () => {
    const root = await temporaryRoot();
    const ledgerPath = join(root, "fresh-production-restart.json");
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
    const durableLedger = repository(ledgerPath);
    await durableLedger.create(pending);
    const gateway = productionGatewayHarness();
    const composition = createDefaultLiveCliComposition(gateway.dependencies);
    const session = await composition.composeRuntime(reviewedPlan());

    try {
      const result = await runLiveAcceptance({
        request: executionRequest([coreTransferCase()]),
        runtime: session.runtime,
        repository: durableLedger,
        clock: fixedClock()
      });
      expect(result.mode).toBe("STOPPED");
    } finally {
      await session.close();
    }

    expect(gateway.calls.filter((entry) => entry === "POST /transfers/prepare")).toHaveLength(0);
    expect(gateway.calls.filter((entry) => entry === "POST /transfers/send")).toHaveLength(0);
    expect(gateway.calls).toContain(`GET /transactions/${gateway.txId}?chainId=tDVV`);
    expect((await durableLedger.load()).cases.find(({ caseId }) => caseId === "CORE-01")).toMatchObject({
      status: "PASS",
      dispatchState: "CONFIRMED",
      confirmedEffects: { valueRaw: "800000", allowanceRaw: "0", feeRaw: "50000", effectCount: 1 }
    });
  });

  it("fails closed when typed public actuals are unavailable or show duplicate effects", async () => {
    for (const gateway of [
      productionGatewayHarness({ omitConfirmedFacts: true }),
      productionGatewayHarness({ transferEffectCount: 2 }),
      productionGatewayHarness({ allowanceEffectRaw: "1" })
    ]) {
      const root = await temporaryRoot();
      const ledgerPath = join(root, `unsettled-${gateway.calls.length}.json`);
      const composition = createDefaultLiveCliComposition(gateway.dependencies);
      const session = await composition.composeRuntime(reviewedPlan());
      const durableLedger = repository(ledgerPath);

      try {
        const result = await runLiveAcceptance({
          request: executionRequest([coreTransferCase()]),
          runtime: session.runtime,
          repository: durableLedger,
          clock: fixedClock()
        });
        expect(result.mode).toBe("STOPPED");
      } finally {
        await session.close();
      }

      const saved = await durableLedger.load();
      expect(saved.cases.find(({ caseId }) => caseId === "CORE-01")?.status).not.toBe("PASS");
      expect(saved.normalBudget.confirmations).toHaveLength(0);
    }
  });

  it("derives one active domain and same-case preflight blocks from typed Gateway facts", async () => {
    const gateway = productionGatewayHarness();
    const session = await createDefaultLiveCliComposition(gateway.dependencies).composeRuntime({
      ...reviewedPlan(),
      cases: [{
        ...daoProposalCase(),
        preparePath: "/dao/proposals/prepare",
        sendPath: "/dao/proposals/send",
        prepareBody: {}
      }]
    });
    try {
      await session.runtime.setDomain("DAO", true);
      await expect(session.runtime.readConfiguration()).resolves.toMatchObject({
        gatewayWriteMode: "enabled",
        enabledDomains: ["DAO"],
        approvalProvider: "LOCAL"
      });
    } finally {
      await session.close();
    }

    for (const [options, prerequisiteCode] of [
      [{ nodeReady: false }, "ENDPOINT"],
      [{ balanceRaw: "1" }, "BALANCE"]
    ] as const) {
      const blockedGateway = productionGatewayHarness(options);
      const blockedSession = await createDefaultLiveCliComposition(blockedGateway.dependencies)
        .composeRuntime(reviewedPlan());
      try {
        await expect(blockedSession.runtime.readCaseGate("CORE-01")).resolves.toEqual({
          status: "BLOCKED_EXTERNAL",
          prerequisiteCode
        });
      } finally {
        await blockedSession.close();
      }
    }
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

  it("turns SIGINT/SIGTERM into a bounded abort signal and removes listeners", () => {
    const emitter = new EventEmitter();
    const controller = new AbortController();
    const cleanup = installLiveSignalHandlers(controller, emitter);

    expect(emitter.listenerCount("SIGINT")).toBe(1);
    expect(emitter.listenerCount("SIGTERM")).toBe(1);
    emitter.emit("SIGTERM");
    expect(controller.signal.aborted).toBe(true);
    cleanup();
    expect(emitter.listenerCount("SIGINT")).toBe(0);
    expect(emitter.listenerCount("SIGTERM")).toBe(0);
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

  it("records a fresh typed Token quote as a private verified read while publishing no candidate facts", async () => {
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
    const publicArtifact = JSON.stringify(sanitizeLiveEvidence(saved));
    expect(publicArtifact).toContain("Budget class: TOKEN");
    expect(publicArtifact).not.toContain("ABCDE");
    expect(publicArtifact).not.toContain("200000000");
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
      return { prepareId: body.prepareId, status: "IN_PROGRESS" as const };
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

function productionGatewayHarness(options: {
  readonly nodeReady?: boolean;
  readonly balanceRaw?: string;
  readonly omitConfirmedFacts?: boolean;
  readonly transferEffectCount?: number;
  readonly allowanceEffectRaw?: string;
} = {}) {
  const txId = "c".repeat(64);
  const calls: string[] = [];
  const runtimeConfig = {
    gateway: { gatewayBearerToken: "gateway-test-bearer" },
    identity: { mode: "trusted_headers", adminSubjectIds: new Set(["operator-owner"]) },
    approval: { provider: "NYXID", requirePush: true, pollIntervalMs: 250 },
    writeMode: "disabled",
    domainProviders: {
      awaken: liveProviderConfig(true),
      tomorrowDao: liveProviderConfig(true),
      eforest: liveProviderConfig(true)
    }
  };
  const durableBundle = {
    txIntentRepository: {
      async getByOwner(owner: string, prepareId: string) {
        if (owner !== "operator-owner" || prepareId !== "prepare-core-01") return undefined;
        return {
          id: prepareId,
          ownerNyxUserId: owner,
          operation: "TRANSFER",
          chainId: "tDVV",
          status: "CONFIRMED",
          txId
        };
      }
    },
    txDispatchRepository: {
      async getByOwner(owner: string, prepareId: string) {
        if (owner !== "operator-owner" || prepareId !== "prepare-core-01") return undefined;
        return { prepareId, ownerNyxUserId: owner, chainId: "tDVV", state: "SUBMITTED", txId };
      }
    },
    async close() {
      calls.push("close:durable");
    }
  };
  const dependencies = {
    loadConfig: () => runtimeConfig as never,
    openRepositoryBundle: async () => durableBundle as never,
    async buildGatewayApp(input: { readonly runtimeConfig: unknown }) {
      const config = input.runtimeConfig as typeof runtimeConfig;
      return {
        async ready() {
          calls.push(`ready:${config.writeMode}`);
        },
        async close() {
          calls.push(`close:${config.writeMode}`);
        },
        async inject(request: {
          readonly method: string;
          readonly url: string;
          readonly payload?: Readonly<Record<string, unknown>>;
        }) {
          calls.push(`${request.method} ${request.url}`);
          if (request.method === "GET" && request.url === "/admin/operator-readiness") {
            return gatewayResponse(200, liveReadiness(options.nodeReady !== false));
          }
          if (request.method === "GET" && request.url.startsWith("/balances?")) {
            return gatewayResponse(200, {
              chainId: "tDVV",
              address: "ELF_private_tDVV",
              symbol: "ELF",
              amount: "1",
              rawAmount: options.balanceRaw ?? "100000000",
              decimals: 8
            });
          }
          if (request.method === "POST" && request.url === "/transfers/prepare") {
            return gatewayResponse(200, {
              prepareId: "prepare-core-01",
              approvalId: "approval-core-01",
              preview: {
                operation: "TRANSFER",
                chainId: "tDVV",
                summary: {
                  symbol: "ELF",
                  rawAmount: "800000",
                  estimatedFee: { symbol: "ELF", rawAmount: "50000", decimals: 8 }
                },
                payloadHash: "a".repeat(64),
                riskLevel: "HIGH",
                expiresAt: "2030-01-01T00:05:00.000Z"
              }
            });
          }
          if (request.method === "GET" && request.url === "/approvals/approval-core-01") {
            return gatewayResponse(200, { status: "APPROVED", provider: "LOCAL" });
          }
          if (request.method === "POST" && request.url === "/transfers/send") {
            return gatewayResponse(200, {
              prepareId: "prepare-core-01",
              status: "CONFIRMED",
              chainId: "tDVV",
              txId
            });
          }
          if (request.method === "GET" && request.url === `/transactions/${txId}?chainId=tDVV`) {
            return gatewayResponse(200, {
              ok: true,
              traceId: "trace-public-transaction",
              chainId: "tDVV",
              txId,
              status: "CONFIRMED",
              rawDetails: options.omitConfirmedFacts === true
                ? {}
                : confirmedTransferRawDetails(
                    options.transferEffectCount ?? 1,
                    options.allowanceEffectRaw
                  )
            });
          }
          return gatewayResponse(404, { error: { code: "NOT_FOUND" } });
        }
      } as never;
    }
  };
  return { calls, dependencies, txId };
}

function liveProviderConfig(enabled: boolean) {
  return {
    enabled,
    chains: {
      AELF: { writeEnabled: false },
      tDVV: { writeEnabled: false }
    }
  };
}

function liveReadiness(nodeReady: boolean): Record<string, unknown> {
  const phase = { configured: true, status: "ready" };
  return {
    status: nodeReady ? "ready" : "degraded",
    storage: { status: "ready" },
    audit: { status: "ready" },
    identity: { status: "ready" },
    nodes: {
      status: nodeReady ? "ready" : "degraded",
      chains: {
        AELF: { configured: true, status: "ready" },
        tDVV: { configured: true, status: nodeReady ? "ready" : "degraded" }
      }
    },
    catalog: { status: "ready", forbiddenOperationIdsPresent: 0 },
    worker: { configured: true, healthy: true, status: "ready" },
    eoa: { configured: true, providerMode: "real", status: "ready" },
    dispatch: { unknownCount: 0, status: "ready" },
    domainProviders: {
      awaken: { enabled: true, read: phase, prepare: phase, send: phase },
      tomorrowDao: { enabled: true, read: phase, prepare: phase, send: phase },
      eforest: { enabled: true, read: phase, prepare: phase, send: phase }
    }
  };
}

function confirmedTransferRawDetails(effectCount: number, allowanceEffectRaw?: string): Record<string, unknown> {
  return {
    Transaction: {
      MethodName: "Transfer",
      Params: protobuf([
        protobufStringField(2, "ELF"),
        protobufVarintField(3, 800000n)
      ])
    },
    Logs: [
      ...Array.from({ length: effectCount }, () => ({
        Name: "Transferred",
        Indexed: [],
        NonIndexed: protobuf([
          protobufStringField(3, "ELF"),
          protobufVarintField(4, 800000n)
        ])
      })),
      ...(allowanceEffectRaw === undefined ? [] : [{
        Name: "Approved",
        Indexed: [],
        NonIndexed: protobuf([
          protobufStringField(3, "ELF"),
          protobufVarintField(4, BigInt(allowanceEffectRaw))
        ])
      }]),
      {
        Name: "TransactionFeeCharged",
        Indexed: [],
        NonIndexed: protobuf([
          protobufStringField(1, "ELF"),
          protobufVarintField(2, 50000n)
        ])
      }
    ]
  };
}

function protobuf(fields: readonly Buffer[]): string {
  return Buffer.concat(fields).toString("base64");
}

function protobufStringField(field: number, value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([protobufVarint(BigInt((field << 3) | 2)), protobufVarint(BigInt(bytes.length)), bytes]);
}

function protobufVarintField(field: number, value: bigint): Buffer {
  return Buffer.concat([protobufVarint(BigInt(field << 3)), protobufVarint(value)]);
}

function protobufVarint(value: bigint): Buffer {
  const bytes: number[] = [];
  let remaining = value;
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0n);
  return Buffer.from(bytes);
}

function gatewayResponse(statusCode: number, body: Record<string, unknown>) {
  return { statusCode, json: () => JSON.parse(JSON.stringify(body)) as Record<string, unknown> };
}
