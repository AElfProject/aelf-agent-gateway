import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import {
  LIVE_DOMAINS,
  approveTokenBudget,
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
  installLiveSignalHandlers,
  parseLiveAcceptanceArgs,
  runLiveAcceptance,
  runLiveAcceptanceCli,
  type LiveAcceptanceRequest,
  type LiveExecutionCase,
  type LiveRuntimeBoundary,
  type PrivateLedgerRepository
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
      normalBudget: confirmed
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

  it("parses explicit CLI acknowledgements without inventing a live case plan", async () => {
    const snapshot = JSON.stringify(safeSnapshot());
    expect(parseLiveAcceptanceArgs([
      "--execute",
      "--run-id", "run-2030-cli",
      "--revision", revision,
      "--target-chain", "tDVV",
      "--normal-cap-raw", "200000000",
      "--approval-provider", "LOCAL",
      "--decision-owner", "operator-owner",
      "--intent-owner", "operator-owner",
      "--rollback-snapshot-json", snapshot,
      "--ack-local-owner",
      "--ack-no-mobile"
    ])).toMatchObject({
      execute: true,
      runId: "run-2030-cli",
      revision,
      targetChain: "tDVV",
      normalCapRaw: "200000000",
      approvalProvider: "LOCAL",
      localHumanAcknowledged: true,
      mobileDeliveryUnusedAcknowledged: true,
      rollbackSnapshot: safeSnapshot()
    });
    expect(() => parseLiveAcceptanceArgs(["--unknown", "value"])).toThrow(/unknown argument/iu);
    expect(() => parseLiveAcceptanceArgs(["--run-id"])).toThrow(/value is missing/iu);
    expect(() => parseLiveAcceptanceArgs(["not-a-flag", "value"])).toThrow(/arguments are invalid/iu);
    expect(() => parseLiveAcceptanceArgs(["--rollback-snapshot-json", "not-json"])).toThrow(/snapshot is invalid/iu);

    const stdout: string[] = [];
    const stderr: string[] = [];
    expect(await runLiveAcceptanceCli(["--execute"], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(0);
    expect(stdout.join("\n")).toMatch(/incomplete.*zero writes/iu);
    expect(await runLiveAcceptanceCli(["--unknown", "value"], {
      stdout: (message) => stdout.push(message),
      stderr: (message) => stderr.push(message)
    })).toBe(1);
    expect(stderr.join("\n")).toMatch(/LIVE_LEDGER_FORMAT_INVALID/iu);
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
    expect(parseLiveAcceptanceArgs([])).toEqual({ execute: false });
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

  it("stops before prepare for degraded readiness, UNKNOWN dispatch, two enabled domains, or allowance drift", async () => {
    const cases = [
      { preflight: { readiness: "DEGRADED" as const }, reason: "READINESS_DEGRADED" },
      { preflight: { unknownDispatchCount: 1 }, reason: "UNKNOWN_DISPATCH" },
      { config: { enabledDomains: ["CORE", "DAO"] as const }, reason: "CONTRACT_DRIFT" },
      { preflight: { allowanceStable: false }, reason: "ALLOWANCE_DRIFT" },
      { preflight: { providerStable: false }, reason: "PROVIDER_DRIFT" },
      { preflight: { contractSetStable: false }, reason: "CONTRACT_DRIFT" },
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
      request: executionRequest([{
        ...tokenCreateCase(),
        tokenQuote: { ...tokenQuote(), checkedAt: "2030-01-01T00:01:00.000Z" }
      }]),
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
        { ...tokenPurchaseCase(), tokenQuote: { ...tokenQuote(), checkedAt: "2030-01-01T00:01:00.000Z" } },
        { ...tokenCreateCase(), tokenQuote: { ...tokenQuote(), checkedAt: "2030-01-01T00:01:00.000Z" } },
        { ...tokenIssueCase(), tokenQuote: { ...tokenQuote(), checkedAt: "2030-01-01T00:01:00.000Z" } }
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
      "separate Token cap"
    );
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
        request: executionRequest([{ ...coreTransferCase(), ...malformed }]),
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

  it("treats a completed run as immutable and never reuses its approvals", async () => {
    const runtime = fakeRuntime();
    const repository = memoryLedger({
      ...liveLedger(),
      mode: "COMPLETE",
      rollbackVerified: true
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

function coreTransferCase(): LiveExecutionCase {
  return {
    caseId: "CORE-01",
    chainId: "tDVV",
    domain: "CORE",
    contract: "AElf.ContractNames.Token",
    method: "Transfer",
    valueRaw: "800000",
    allowanceRaw: "100000",
    feeCapRaw: "100000",
    operatorCaseCapRaw: "1000000",
    expiresAt: "2030-01-01T00:05:00.000Z",
    risk: "bounded-test-transfer",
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
    risk: "explicit-token-purchase",
    payloadHash: "b".repeat(64)
  };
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
    risk: "bounded-token-create",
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
    risk: "bounded-token-issue",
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
    risk: "bounded-dao-proposal",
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
        providerStable: true,
        contractSetStable: true,
        allowanceStable: true,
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
      return { prepareId: `prepare-${input.caseId.toLowerCase()}`, preview: { ...input } };
    },
    async requestLocalApproval() {
      calls.push("requestLocalApproval");
      return { approved: true, decisionOwner: "operator-owner", provider: "LOCAL" as const };
    },
    async sendPrepared(body) {
      calls.push(`sendPrepared:${body.prepareId}`);
      receivedSendBodies.push(body);
      return { prepareId: body.prepareId, status: "IN_PROGRESS" as const, duplicateEffectCount: 0 };
    },
    async reconcile({ prepareId }) {
      calls.push(`reconcile:${prepareId}`);
      const tokenPurchase = variation.tokenReconciliations === true && prepareId === "prepare-token-02";
      const tokenCreate = variation.tokenReconciliations === true && prepareId === "prepare-token-03";
      const tokenIssue = variation.tokenReconciliations === true && prepareId === "prepare-token-04";
      return {
        status: "CONFIRMED" as const,
        confirmationId: `confirmation-${prepareId.slice("prepare-".length)}`,
        transactionReference: variation.reconcileReference ?? (tokenCreate ? "d" : "c").repeat(64),
        valueRaw: tokenPurchase ? "200000000" : tokenCreate || tokenIssue ? "0" : "700000",
        allowanceRaw: tokenPurchase || tokenCreate || tokenIssue ? "0" : "50000",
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
