import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";

interface WorkflowStep {
  name?: string;
  run?: string;
}

interface WorkflowJob {
  env?: Record<string, string>;
  services?: Record<string, { image?: string; options?: string }>;
  steps?: WorkflowStep[];
}

interface WorkflowDocument {
  jobs?: Record<string, WorkflowJob>;
}

describe("PR CI versus funded live gate boundary", () => {
  it("runs the complete local/provider/Postgres matrix without funded chain execution", async () => {
    const workflow = parse(await readFile(".github/workflows/ci.yml", "utf8")) as WorkflowDocument;
    const job = workflow.jobs?.validate;
    const commands = (job?.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run]));

    expect(job?.services?.postgres?.image).toBe("postgres:16");
    expect(job?.services?.postgres?.options).toContain("pg_isready");
    expect(job?.env?.GATEWAY_POSTGRES_TEST_DSN).toContain("127.0.0.1:5432");
    expect(commands).toEqual(
      expect.arrayContaining([
        "pnpm secret:scan",
        "pnpm typecheck",
        "pnpm lint",
        "pnpm build",
        "pnpm worker:build",
        "pnpm test",
        "pnpm test:contract",
        "pnpm test:security",
        "pnpm test:provider",
        "pnpm test:provider-runtime",
        "pnpm verify:catalog",
        "pnpm docs:api:check",
        "pnpm verify:completion",
        "pnpm smoke:load",
        "pnpm test:coverage",
        "pnpm test:postgres",
        "pnpm audit:dependencies"
      ])
    );

    const secretScanIndex = commands.indexOf("pnpm secret:scan");
    const firstArtifactProducingIndex = commands.findIndex((command) =>
      ["pnpm build", "pnpm worker:build", "pnpm test:coverage"].includes(command)
    );
    expect(secretScanIndex).toBeGreaterThanOrEqual(0);
    expect(secretScanIndex).toBeLessThan(firstArtifactProducingIndex);
    expect(commands.join("\n")).not.toMatch(/funded|hosted-live|tdvv-live|aelf-live/iu);
  });
});
