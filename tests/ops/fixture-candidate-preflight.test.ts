import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { composeFixtureCandidateServices } from "../../src/app.js";
import { createDisabledFixtureCandidateConfig } from "../../src/config/fixture-closure.js";
import { createInitialFixtureLedger, FIXTURE_STEP_CATALOG } from "../../src/domain/fixture-closure.js";
import { parseFixtureClosureArgs } from "../../scripts/fixture-closure.js";
import {
  buildReviewedFixturePlan,
  runFixtureCandidatePreflight
} from "../../scripts/fixture-plan-builder.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

describe("fixture candidate preflight", () => {
  it("builds the closed plan from explicit public inputs and performs zero write-side calls", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const readPosture = vi.fn(async () => ({
      writeMode: "disabled" as const,
      enabledDomains: [],
      approvalProvider: "LOCAL" as const,
      mobileDeliveryCount: 0
    }));
    const readStepReadiness = vi.fn(async () => ({ status: "READY" as const }));
    const readStepExposureForecast = vi.fn(async (step: (typeof plan.steps)[number]) => ({
      status: "FORECAST" as const,
      stepId: step.stepId,
      chainId: step.chainId,
      checkedAt: "2026-08-17T00:00:00.000Z",
      expiresAt: step.expiresAt,
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    }));
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: { readPosture, readStepReadiness, readStepExposureForecast }
    });

    expect(plan.steps).toHaveLength(FIXTURE_STEP_CATALOG.length);
    expect(report).toMatchObject({
      mode: "PREFLIGHT_ONLY",
      status: "READY_FOR_OPERATOR_REVIEW",
      approvalProvider: "LOCAL",
      mobileDeliveryCount: 0,
      sideEffectCounters: { prepare: 0, sign: 0, send: 0, broadcast: 0 }
    });
    expect(readPosture).toHaveBeenCalledOnce();
    expect(readStepReadiness).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(readStepExposureForecast).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(JSON.stringify({ plan, report })).not.toMatch(/credential|privateKey|mnemonic|keystore|signedBytes/iu);
  });

  it("aggregates raw exposure independently for AELF and tDVV under both caps", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: candidateBoundary(plan, (step) => ({
        valueRaw: step.chainId === "AELF" ? "11" : "7",
        newAllowanceRaw: "0",
        feeReserveRaw: "1"
      }))
    });

    expect(report.status).toBe("READY_FOR_OPERATOR_REVIEW");
    expect(report.projectedExposure).toEqual({
      AELF: {
        valueRaw: "66",
        newAllowanceRaw: "0",
        feeReserveRaw: "6",
        projectedRaw: "72",
        capRaw: "475000000",
        remainingRaw: "474999928"
      },
      tDVV: {
        valueRaw: "84",
        newAllowanceRaw: "0",
        feeReserveRaw: "12",
        projectedRaw: "96",
        capRaw: "25000000",
        remainingRaw: "24999904"
      }
    });
  });

  it("deduplicates an adjacent exact allowance at the exact cap and remains review-ready", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const approval = plan.steps[0]!;
    const consumer = plan.steps[1]!;
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: candidateBoundary(plan, (step) => ({
        valueRaw: step.stepId === consumer.stepId ? "475000000" : "0",
        newAllowanceRaw: step.stepId === approval.stepId ? "475000000" : "0",
        feeReserveRaw: "0"
      }))
    });

    expect(report.status).toBe("READY_FOR_OPERATOR_REVIEW");
    expect(report.blockerCodes).toEqual([]);
    expect(report.projectedExposure.AELF).toMatchObject({
      valueRaw: "0",
      newAllowanceRaw: "475000000",
      projectedRaw: "475000000",
      capRaw: "475000000",
      remainingRaw: "0"
    });
  });

  it("blocks an over-cap projection with CAP_EXCEEDED and zero side effects", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: candidateBoundary(plan, (step) => ({
        valueRaw: step.stepId === plan.steps[1]!.stepId ? "475000001" : "0",
        newAllowanceRaw: "0",
        feeReserveRaw: "0"
      }))
    });

    expect(report.status).toBe("BLOCKED");
    expect(report.blockerCodes).toContain("CAP_EXCEEDED");
    expect(report.sideEffectCounters).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
  });

  it("fails closed with EXPOSURE_INVALID for malformed raw forecast input", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: candidateBoundary(plan, (step) => ({
        valueRaw: step.stepId === plan.steps[0]!.stepId ? "01" : "0",
        newAllowanceRaw: "0",
        feeReserveRaw: "0"
      }))
    });

    expect(report.status).toBe("BLOCKED");
    expect(report.blockerCodes).toEqual(["EXPOSURE_INVALID"]);
    expect(report.projectedExposure.AELF.projectedRaw).toBe("0");
    expect(report.sideEffectCounters).toEqual({ prepare: 0, sign: 0, send: 0, broadcast: 0 });
  });

  it("preserves valid future-step deferrals while independently forecasting all 18 exposures", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const readPosture = vi.fn(async () => ({
      writeMode: "disabled" as const,
      enabledDomains: [] as const,
      approvalProvider: "LOCAL" as const,
      mobileDeliveryCount: 0
    }));
    const evaluate = vi.fn(async (request: { readonly step: (typeof plan.steps)[number] }) =>
      request.step.predecessorStepIds.length === 0
        ? ({ status: "READY" as const })
        : ({
            status: "DEFERRED" as const,
            reason: "PREDECESSOR_UNCONFIRMED" as const,
            predecessorStepIds: request.step.predecessorStepIds
          }));
    const forecast = vi.fn(async (request: { readonly step: (typeof plan.steps)[number] }) => ({
      status: "FORECAST" as const,
      stepId: request.step.stepId,
      chainId: request.step.chainId,
      checkedAt: "2026-08-17T00:00:00.000Z",
      expiresAt: request.step.expiresAt,
      valueRaw: "0",
      newAllowanceRaw: "0",
      feeReserveRaw: "0"
    }));
    const services = composeFixtureCandidateServices({
      gateway: { readPosture } as never,
      readiness: { evaluate } as never,
      exposureForecast: { forecast } as never
    });
    if (services.status !== "READY") throw new Error("Fixture candidate services are unavailable");

    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: {
        readPosture: services.preflight.readPosture,
        readStepReadiness: async (step) => await services.preflight.readStepReadiness(plan, step),
        readStepExposureForecast: async (step) =>
          await services.preflight.readStepExposureForecast(plan, step)
      }
    });

    expect(report).toMatchObject({
      status: "READY_FOR_OPERATOR_REVIEW",
      checkedStepCount: FIXTURE_STEP_CATALOG.length,
      forecastStepCount: FIXTURE_STEP_CATALOG.length,
      blockerCodes: [],
      sideEffectCounters: { prepare: 0, sign: 0, send: 0, broadcast: 0 }
    });
    expect(evaluate).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
    expect(evaluate.mock.results.filter(({ value }) => value !== undefined)).toHaveLength(FIXTURE_STEP_CATALOG.length);
    expect(forecast).toHaveBeenCalledTimes(FIXTURE_STEP_CATALOG.length);
  });

  it("blocks a fabricated DEFERRED result for the predecessor-free root", async () => {
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const report = await runFixtureCandidatePreflight({
      plan,
      config: createDisabledFixtureCandidateConfig(),
      boundary: {
        readPosture: async () => ({
          writeMode: "disabled" as const,
          enabledDomains: [] as const,
          approvalProvider: "LOCAL" as const,
          mobileDeliveryCount: 0
        }),
        readStepReadiness: async (step) => step.stepId === plan.steps[0]!.stepId
          ? {
              status: "DEFERRED" as const,
              reason: "PREDECESSOR_UNCONFIRMED" as const,
              predecessorStepIds: [] as const
            }
          : {
              status: "DEFERRED" as const,
              reason: "PREDECESSOR_UNCONFIRMED" as const,
              predecessorStepIds: step.predecessorStepIds
            },
        readStepExposureForecast: async (step) => ({
          status: "FORECAST" as const,
          stepId: step.stepId,
          chainId: step.chainId,
          checkedAt: "2026-08-17T00:00:00.000Z",
          expiresAt: step.expiresAt,
          valueRaw: "0",
          newAllowanceRaw: "0",
          feeReserveRaw: "0"
        })
      }
    });

    expect(report).toMatchObject({
      status: "BLOCKED",
      forecastStepCount: FIXTURE_STEP_CATALOG.length,
      blockerCodes: ["PREDECESSOR_DRIFT"]
    });
  });

  it("requires an explicit run-bound acknowledgement for execution and keeps preflight default-safe", () => {
    expect(parseFixtureClosureArgs([
      "--preflight-only", "--plan", "/tmp/plan.json", "--ledger", "/tmp/ledger.json"
    ])).toEqual({ execute: false, planPath: "/tmp/plan.json", ledgerPath: "/tmp/ledger.json" });
    expect(() => parseFixtureClosureArgs([
      "--execute", "--plan", "/tmp/plan.json", "--ledger", "/tmp/ledger.json"
    ])).toThrow(/acknowledge|run/iu);
    expect(parseFixtureClosureArgs([
      "--execute", "--acknowledge-run", "fixture-run-18",
      "--plan", "/tmp/plan.json", "--ledger", "/tmp/ledger.json"
    ])).toMatchObject({ execute: true, runAcknowledgement: "fixture-run-18" });
  });

  it("runs the shipped pnpm CLI through isolated production preflight composition", async () => {
    const root = await mkdtemp(join(tmpdir(), "fixture-candidate-cli-"));
    temporaryRoots.push(root);
    const planPath = join(root, "reviewed-plan.json");
    const ledgerPath = join(root, "private-ledger.json");
    const processEnvironment = {
      GATEWAY_DB_PATH: join(root, "candidate.sqlite"),
      GATEWAY_BEARER_TOKEN: "fixture-candidate-test-token",
      GATEWAY_ADMIN_NYX_USER_IDS: "fixture-owner"
    };
    const plan = buildReviewedFixturePlan(publicPlanInput());
    const initialLedger = `${JSON.stringify(createInitialFixtureLedger(plan, new Date().toISOString()), null, 2)}\n`;
    await writeFile(planPath, `${JSON.stringify(plan)}\n`, { mode: 0o600 });
    await writeFile(ledgerPath, initialLedger, { mode: 0o600 });

    const preflight = await runFixtureClosureProcess([
      "--preflight-only", "--plan", planPath, "--ledger", ledgerPath
    ], processEnvironment);

    expect(preflight.exitCode).toBe(1);
    expect(preflight.stderr).not.toMatch(/fixture-closure: failed|production composition unavailable/iu);
    expect(preflight.stdout).toContain("mode=PREFLIGHT_ONLY");
    expect(preflight.stdout).toContain(`checkedStepCount=${FIXTURE_STEP_CATALOG.length}`);
    expect(preflight.stdout).toContain("status=BLOCKED");
    expect(preflight.stdout).toContain("blockers=ENDPOINT");
    expect(preflight.stdout).toContain("AELF.projectedRaw=0");
    expect(preflight.stdout).toContain("AELF.capRaw=475000000");
    expect(preflight.stdout).toContain("AELF.remainingRaw=475000000");
    expect(preflight.stdout).toContain("tDVV.projectedRaw=0");
    expect(preflight.stdout).toContain("tDVV.capRaw=25000000");
    expect(preflight.stdout).toContain("tDVV.remainingRaw=25000000");
    expect(preflight.stdout).toContain("prepare=0 sign=0 send=0 broadcast=0");
    expect(preflight.stdout).not.toContain("production composition unavailable");
    expect(`${preflight.stdout}${preflight.stderr}`).not.toMatch(/credential|privateKey|mnemonic|signedBytes/iu);
    expect(await readFile(ledgerPath, "utf8")).toBe(initialLedger);

    const unacknowledged = await runFixtureClosureProcess([
      "--execute", "--plan", planPath, "--ledger", ledgerPath
    ], processEnvironment);
    expect(unacknowledged.exitCode).toBe(1);
    expect(unacknowledged.stderr).toContain("FIXTURE_LEDGER_FORMAT_INVALID");
    expect(unacknowledged.stdout).not.toContain("fixture-closure: mode=");
    expect(unacknowledged.stdout).not.toContain("prepare=0 sign=0 send=0 broadcast=0");

    const ledgerBeforeWrongAcknowledgement = await readFile(ledgerPath, "utf8");
    const wrongAcknowledgement = await runFixtureClosureProcess([
      "--execute", "--acknowledge-run", "different-run",
      "--plan", planPath, "--ledger", ledgerPath
    ], processEnvironment);
    expect(wrongAcknowledgement.exitCode).toBe(1);
    expect(wrongAcknowledgement.stdout).not.toContain("fixture-closure: mode=");
    expect(wrongAcknowledgement.stdout).not.toMatch(/prepare=|sign=|send=|broadcast=/u);
    expect(await readFile(ledgerPath, "utf8")).toBe(ledgerBeforeWrongAcknowledgement);

    const matchingAcknowledgement = await runFixtureClosureProcess([
      "--execute", "--acknowledge-run", plan.runId,
      "--plan", planPath, "--ledger", ledgerPath
    ], processEnvironment);
    expect(matchingAcknowledgement.exitCode).toBe(1);
    expect(matchingAcknowledgement.stderr).not.toMatch(/compose|composition unavailable/iu);
    expect(matchingAcknowledgement.stdout, matchingAcknowledgement.stderr).toContain("mode=STOPPED");
    expect(matchingAcknowledgement.stdout).toContain("stopCode=ENDPOINT");
    expect(matchingAcknowledgement.stdout).toContain("prepare=0 sign=0 send=0 broadcast=0");
    expect(await readFile(ledgerPath, "utf8")).not.toBe(initialLedger);
  });

  it("rejects unknown or secret-bearing plan-builder inputs", () => {
    expect(() => buildReviewedFixturePlan({ ...publicPlanInput(), credential: "forbidden" } as never))
      .toThrow(/unknown|private/iu);
  });
});

async function runFixtureClosureProcess(
  args: readonly string[],
  environment: Readonly<Record<string, string>> = {}
): Promise<{
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}> {
  return await new Promise((resolveResult, reject) => {
    const child = spawn("pnpm", ["fixture:closure", "--", ...args], {
      cwd: process.cwd(),
      env: { ...process.env, ...environment },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (exitCode) => resolveResult({ exitCode, stdout, stderr }));
  });
}

function publicPlanInput() {
  return {
    runId: "fixture-run-18",
    revision: "aaaaaaa",
    wallets: {
      seller: { walletId: "fixture-seller", ownerNyxUserId: "fixture-owner", address: `2${"A".repeat(49)}` },
      buyer: { walletId: "fixture-buyer", ownerNyxUserId: "fixture-owner", address: `o${"B".repeat(49)}` }
    },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  } as const;
}

function candidateBoundary(
  plan: ReturnType<typeof buildReviewedFixturePlan>,
  exposure: (step: (typeof plan.steps)[number]) => {
    readonly valueRaw: string;
    readonly newAllowanceRaw: string;
    readonly feeReserveRaw: string;
  }
) {
  return {
    readPosture: async () => ({
      writeMode: "disabled" as const,
      enabledDomains: [] as const,
      approvalProvider: "LOCAL" as const,
      mobileDeliveryCount: 0 as const
    }),
    readStepReadiness: async () => ({ status: "READY" as const }),
    readStepExposureForecast: async (step: (typeof plan.steps)[number]) => ({
      status: "FORECAST" as const,
      stepId: step.stepId,
      chainId: step.chainId,
      checkedAt: "2026-08-17T00:00:00.000Z",
      expiresAt: step.expiresAt,
      ...exposure(step)
    })
  };
}
