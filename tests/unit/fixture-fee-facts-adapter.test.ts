import { chmod, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FileFixtureFeeFactAdapter,
  FixtureFeeFactsUnavailableError
} from "../../src/adapters/fixture-fee-facts-adapter.js";
import { loadFixtureFeeFactsConfig } from "../../src/config/fixture-fee-facts.js";
import type { FixturePlanStep, ReviewedFixturePlan } from "../../src/domain/fixture-closure.js";
import { buildReviewedFixturePlan } from "../../scripts/fixture-plan-builder.js";

const checkedAt = "2026-08-20T00:10:00.000Z";

describe("external per-step fixture fee facts", () => {
  let directory: string;
  let feeFactsFile: string;
  let plan: ReviewedFixturePlan;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "fixture-fee-facts-"));
    feeFactsFile = join(directory, "facts.json");
    plan = reviewedPlan();
  });

  afterEach(async () => {
    await chmod(feeFactsFile, 0o600).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  });

  it("loads the exact current step fact from an owner-only 0600 closed document", async () => {
    await writeDocument(document(plan));

    await expect(readFact(plan.steps[0]!)).resolves.toMatchObject({
      runId: plan.runId,
      stepId: plan.steps[0]!.stepId,
      feeReserveRaw: "101",
      proofKind: "BOUNDED_RESERVE"
    });
  });

  it("is deny-by-default and rejects inline, relative, and repository-local sources", async () => {
    const unconfigured = new FileFixtureFeeFactAdapter(loadFixtureFeeFactsConfig({}));
    await expect(unconfigured.read(context(plan.steps[0]!))).rejects.toMatchObject({
      code: "FIXTURE_FEE_FILE_UNAVAILABLE"
    });

    for (const setting of [
      "FIXTURE_FEE_FACTS_JSON",
      "FIXTURE_FEE_FACTS_CONTENT",
      "FIXTURE_FEE_FACTS_FILE_CONTENT"
    ]) {
      expect(() => loadFixtureFeeFactsConfig({ [setting]: "operator-inline-content" }))
        .toThrow(new RegExp(setting, "u"));
    }
    expect(() => loadFixtureFeeFactsConfig({ FIXTURE_FEE_FACTS_FILE: "relative.json" }))
      .toThrow(/absolute path/u);
    expect(() => loadFixtureFeeFactsConfig({
      FIXTURE_FEE_FACTS_FILE: join(process.cwd(), "private-fee-facts.json")
    })).toThrow(/outside the repository/u);
  });

  it.each([
    ["group-readable", 0o640],
    ["owner-executable", 0o700],
    ["world-readable", 0o604]
  ] as const)("rejects %s permissions instead of accepting anything except exact 0600", async (_name, mode) => {
    await writeDocument(document(plan));
    await chmod(feeFactsFile, mode);

    await expect(readFact(plan.steps[0]!)).rejects.toMatchObject({
      code: "FIXTURE_FEE_FILE_PERMISSIONS"
    });
  });

  it("rejects missing files and symlinks without exposing the private path", async () => {
    const missing = await readFact(plan.steps[0]!).catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(FixtureFeeFactsUnavailableError);
    expect(missing).toMatchObject({ code: "FIXTURE_FEE_FILE_UNAVAILABLE" });
    expect(JSON.stringify(missing)).not.toContain(feeFactsFile);
    expect((missing as Error).message).not.toContain(feeFactsFile);

    const target = join(directory, "target.json");
    await writeFile(target, JSON.stringify(document(plan)), { mode: 0o600 });
    await symlink(target, feeFactsFile);
    await expect(readFact(plan.steps[0]!)).rejects.toMatchObject({
      code: "FIXTURE_FEE_FILE_UNSAFE"
    });
  });

  it("rejects malformed, oversized, open-schema, duplicate, and incomplete documents", async () => {
    const valid = document(plan);
    const invalidDocuments: unknown[] = [
      { ...valid, unexpected: true },
      { ...valid, facts: valid.facts.map((fact, index) => index === 0 ? { ...fact, unexpected: true } : fact) },
      { ...valid, facts: [...valid.facts.slice(0, -1), valid.facts[0]] },
      { ...valid, facts: valid.facts.slice(0, -1) },
      { ...valid, schemaVersion: 2 },
      { ...valid, facts: valid.facts.map((fact, index) => index === 0
        ? { ...fact, feeReserveRaw: "9223372036854775808" }
        : fact) }
    ];
    for (const invalid of invalidDocuments) {
      await writeDocument(invalid);
      await expect(readFact(plan.steps[0]!)).rejects.toMatchObject({
        code: "FIXTURE_FEE_FILE_INVALID"
      });
    }

    await writeFile(feeFactsFile, "x".repeat(65_537), { mode: 0o600 });
    await expect(readFact(plan.steps[0]!)).rejects.toMatchObject({
      code: "FIXTURE_FEE_FILE_TOO_LARGE"
    });
  });

  it.each([
    ["run", (fact: FeeFact) => { fact.runId = "another-run"; }],
    ["step", (fact: FeeFact) => { fact.stepId = "FT-SEED-PURCHASE"; }],
    ["chain", (fact: FeeFact) => { fact.chainId = "tDVV"; }],
    ["request", (fact: FeeFact) => { fact.requestDigest = "9".repeat(64); }],
    ["contract", (fact: FeeFact) => { fact.contractSetHash = "8".repeat(64); }],
    ["future observation", (fact: FeeFact) => { fact.observedAt = "2026-08-20T00:11:00.000Z"; }],
    ["expired", (fact: FeeFact) => { fact.expiresAt = checkedAt; }],
    ["beyond step expiry", (fact: FeeFact) => { fact.expiresAt = "2031-01-01T00:00:00.000Z"; }]
  ] as const)("rejects %s drift for the requested step", async (_name, mutate) => {
    const value = document(plan);
    mutate(value.facts[0]!);
    await writeDocument(value);

    await expect(readFact(plan.steps[0]!)).rejects.toMatchObject({
      code: "FIXTURE_FEE_FILE_INVALID"
    });
  });

  it.each([
    ["zero reserve with bounded proof", "0", "BOUNDED_RESERVE"],
    ["nonzero reserve with zero proof", "1", "ZERO_FEE"]
  ] as const)("rejects %s", async (_name, feeReserveRaw, proofKind) => {
    const value = document(plan);
    Object.assign(value.facts[0]!, { feeReserveRaw, proofKind });
    await writeDocument(value);

    await expect(readFact(plan.steps[0]!)).rejects.toMatchObject({
      code: "FIXTURE_FEE_FILE_INVALID"
    });
  });

  it("rereads the external authority on every decision", async () => {
    await writeDocument(document(plan));
    await expect(readFact(plan.steps[0]!)).resolves.toMatchObject({ feeReserveRaw: "101" });

    const changed = document(plan);
    changed.facts[0]!.feeReserveRaw = "0";
    changed.facts[0]!.proofKind = "ZERO_FEE";
    await writeDocument(changed);
    await expect(readFact(plan.steps[0]!)).resolves.toMatchObject({
      feeReserveRaw: "0",
      proofKind: "ZERO_FEE"
    });
  });

  function context(step: FixturePlanStep) {
    return { plan, step, checkedAt };
  }

  async function readFact(step: FixturePlanStep) {
    return await new FileFixtureFeeFactAdapter(loadFixtureFeeFactsConfig({
      FIXTURE_FEE_FACTS_FILE: feeFactsFile
    })).read(context(step));
  }

  async function writeDocument(value: unknown): Promise<void> {
    await writeFile(feeFactsFile, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    await chmod(feeFactsFile, 0o600);
  }
});

interface FeeFact {
  runId: string;
  stepId: string;
  chainId: "AELF" | "tDVV";
  requestDigest: string;
  contractSetHash: string;
  feeReserveRaw: string;
  proofKind: "BOUNDED_RESERVE" | "ZERO_FEE";
  observedAt: string;
  expiresAt: string;
}

function document(plan: ReviewedFixturePlan): { schemaVersion: 1; facts: FeeFact[] } {
  return {
    schemaVersion: 1,
    facts: plan.steps.map((step, index) => ({
      runId: plan.runId,
      stepId: step.stepId,
      chainId: step.chainId,
      requestDigest: step.requestDigest,
      contractSetHash: plan.contractSetHashes[step.chainId],
      feeReserveRaw: String(101 + index),
      proofKind: "BOUNDED_RESERVE",
      observedAt: "2026-08-20T00:00:00.000Z",
      expiresAt: "2026-08-20T01:00:00.000Z"
    }))
  };
}

function reviewedPlan(): ReviewedFixturePlan {
  return buildReviewedFixturePlan({
    runId: "fixture-fee-fact-unit",
    revision: "fee12345",
    wallets: {
      seller: {
        walletId: "fixture-fee-seller",
        ownerNyxUserId: "fixture-fee-owner",
        address: `2${"A".repeat(49)}`
      },
      buyer: {
        walletId: "fixture-fee-buyer",
        ownerNyxUserId: "fixture-fee-owner",
        address: `o${"B".repeat(49)}`
      }
    },
    contractSetHashes: { AELF: "a".repeat(64), tDVV: "b".repeat(64) },
    descriptorHashes: { TOKEN: "c".repeat(64), DAO: "d".repeat(64), NFT: "e".repeat(64) },
    expiresAt: "2030-01-01T00:00:00.000Z"
  });
}
