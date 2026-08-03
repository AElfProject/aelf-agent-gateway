import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import vitestConfig, {
  coverageExcludes,
  coverageIncludes,
  coverageThresholds
} from "../../vitest.config.js";
import {
  evaluateDependencyAudit,
  parsePnpmAuditReport,
  type DependencyAuditAllowlist
} from "../../scripts/dependency-audit.js";
import { auditOriginalPlan } from "../../scripts/audit-original-plan.js";
import {
  releaseGates,
  runReleaseGates,
  type ReleaseGateRunner
} from "../../scripts/release-gate.js";

const ellipticAllowlist: DependencyAuditAllowlist = {
  schemaVersion: 1,
  exceptions: [
    {
      advisoryId: "GHSA-848j-6mx2-7j84",
      package: "elliptic",
      version: "6.6.1",
      severity: "low",
      rationale: "Pinned transitive dependency of the approved aelf provider SDKs.",
      owner: "gateway-security",
      expiresOn: "2026-10-01"
    }
  ]
};

const lowEllipticAudit = {
  advisories: {
    "1112030": {
      findings: [{ version: "6.6.1", paths: [".>aelf-sdk>elliptic"] }],
      id: 1112030,
      title: "Elliptic Uses a Cryptographic Primitive with a Risky Implementation",
      module_name: "elliptic",
      severity: "low",
      github_advisory_id: "GHSA-848j-6mx2-7j84"
    }
  }
};

describe("release quality gates", () => {
  it("keeps V8 coverage active for all production sources with non-vacuous thresholds", () => {
    const configuredCoverage = vitestConfig.test?.coverage;

    expect(configuredCoverage?.provider).toBe("v8");
    expect(configuredCoverage?.include).toEqual(coverageIncludes);
    expect(configuredCoverage?.exclude).toEqual(coverageExcludes);
    expect(configuredCoverage?.thresholds).toBe(coverageThresholds);
    expect(coverageIncludes).toEqual(["src/**/*.ts", "provider-worker/**/*.ts", "scripts/**/*.ts"]);
    expect(coverageExcludes).not.toEqual(expect.arrayContaining(["src/**", "provider-worker/**", "scripts/**"]));
    expect(coverageThresholds).toMatchObject({
      statements: 85,
      functions: 85,
      branches: 80,
      lines: 85,
      "src/services/dispatch-service.ts": { lines: 95, branches: 90 },
      "src/plugins/auth.ts": { lines: 95, branches: 90 },
      "src/domain/secret-redaction.ts": { lines: 95, branches: 90 }
    });
  });

  it("runs every local release gate in declared order", async () => {
    const calls: string[] = [];
    const runner: ReleaseGateRunner = vi.fn(async (gate) => {
      calls.push(gate.id);
    });

    await expect(runReleaseGates(releaseGates, runner)).resolves.toEqual({
      completed: releaseGates.map((gate) => gate.id)
    });
    expect(calls).toEqual(releaseGates.map((gate) => gate.id));
    expect(calls[0]).toBe("secret-scan");
    expect(calls).toEqual(
      expect.arrayContaining([
        "full-test",
        "contract-test",
        "security-test",
        "provider-contract",
        "provider-runtime",
        "exact-catalog",
        "api-docs-sync",
        "completion-audit",
        "load-smoke",
        "coverage",
        "postgres",
        "dependency-audit"
      ])
    );
  });

  it("stops at the first failed child gate and preserves its failure", async () => {
    const attempted: string[] = [];
    const runner: ReleaseGateRunner = vi.fn(async (gate) => {
      attempted.push(gate.id);
      if (gate.id === releaseGates[1]?.id) {
        throw new Error("child gate failed");
      }
    });

    await expect(runReleaseGates(releaseGates, runner)).rejects.toThrow("child gate failed");
    expect(attempted).toEqual(releaseGates.slice(0, 2).map((gate) => gate.id));
  });

  it("preserves child process exit codes in the default runner", async () => {
    await expect(
      runReleaseGates([
        { id: "child-success", command: process.execPath, args: ["-e", "process.exit(0)"] }
      ])
    ).resolves.toEqual({ completed: ["child-success"] });
    await expect(
      runReleaseGates([
        { id: "child-failure", command: process.execPath, args: ["-e", "process.exit(7)"] }
      ])
    ).rejects.toThrow("exit code 7");
  });

  it("reports child signals and spawn failures without continuing", async () => {
    if (process.platform !== "win32") {
      await expect(
        runReleaseGates([
          {
            id: "child-signal",
            command: process.execPath,
            args: ["-e", "process.kill(process.pid, 'SIGTERM')"]
          }
        ])
      ).rejects.toThrow("from signal SIGTERM");
    }
    await expect(
      runReleaseGates([{ id: "child-missing", command: "/definitely/missing/release-gate", args: [] }])
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("executes the canonical original-plan audit without stale evidence", async () => {
    await expect(auditOriginalPlan()).resolves.toEqual([]);
  });

  it("reports both missing files and missing evidence from an incomplete checkout", async () => {
    const root = await mkdtemp(join(tmpdir(), "completion-audit-incomplete-"));
    try {
      await mkdir(join(root, "docs"), { recursive: true });
      await writeFile(join(root, "docs/nyxid-aelf-gateway-operator-guide.md"), "incomplete baseline\n", "utf8");
      const failures = await auditOriginalPlan(root);
      expect(failures).toEqual(expect.arrayContaining([
        {
          path: "docs/nyxid-aelf-gateway-operator-guide.md",
          reason: expect.stringContaining("missing required evidence")
        },
        { path: "docs/security-review.md", reason: "missing file" }
      ]));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("dependency audit policy", () => {
  it("allows only the exact, unexpired low elliptic finding", () => {
    const findings = parsePnpmAuditReport(lowEllipticAudit);

    expect(evaluateDependencyAudit(findings, ellipticAllowlist, new Date("2026-07-11T00:00:00.000Z"))).toEqual({
      approved: findings,
      violations: []
    });
  });

  it("rejects high or critical findings even when an exception tries to allow them", () => {
    const report = structuredClone(lowEllipticAudit);
    report.advisories["1112030"].severity = "high";
    const allowlist = structuredClone(ellipticAllowlist);
    allowlist.exceptions[0]!.severity = "high";

    const result = evaluateDependencyAudit(
      parsePnpmAuditReport(report),
      allowlist,
      new Date("2026-07-11T00:00:00.000Z")
    );

    expect(result.violations).toEqual([
      expect.objectContaining({ advisoryId: "GHSA-848j-6mx2-7j84", reason: "HIGH_OR_CRITICAL" })
    ]);
  });

  it("rejects unapproved findings and expired exceptions", () => {
    const findings = parsePnpmAuditReport(lowEllipticAudit);
    const unapproved = evaluateDependencyAudit(
      findings,
      { schemaVersion: 1, exceptions: [] },
      new Date("2026-07-11T00:00:00.000Z")
    );
    const expired = evaluateDependencyAudit(findings, ellipticAllowlist, new Date("2026-10-02T00:00:00.000Z"));

    expect(unapproved.violations).toEqual([
      expect.objectContaining({ advisoryId: "GHSA-848j-6mx2-7j84", reason: "UNAPPROVED" })
    ]);
    expect(expired.violations).toEqual([
      expect.objectContaining({ advisoryId: "GHSA-848j-6mx2-7j84", reason: "EXPIRED_EXCEPTION" })
    ]);
  });

  it("rejects malformed audit reports instead of treating them as clean", () => {
    expect(() => parsePnpmAuditReport({ metadata: {} })).toThrow("advisories");
  });

  it("deduplicates audit versions and rejects malformed advisory fields", () => {
    const duplicate = structuredClone(lowEllipticAudit);
    duplicate.advisories["1112030"].findings.push({ version: "6.6.1", paths: ["duplicate"] });
    expect(parsePnpmAuditReport(duplicate)).toHaveLength(1);
    expect(parsePnpmAuditReport({ advisories: {} })).toEqual([]);

    const malformedValues: unknown[] = [
      { advisories: { one: null } },
      { advisories: { one: { ...lowEllipticAudit.advisories["1112030"], github_advisory_id: "" } } },
      { advisories: { one: { ...lowEllipticAudit.advisories["1112030"], module_name: 42 } } },
      { advisories: { one: { ...lowEllipticAudit.advisories["1112030"], severity: "unknown" } } },
      { advisories: { one: { ...lowEllipticAudit.advisories["1112030"], title: "" } } },
      { advisories: { one: { ...lowEllipticAudit.advisories["1112030"], findings: [] } } },
      {
        advisories: {
          one: { ...lowEllipticAudit.advisories["1112030"], findings: [{ version: "", paths: [] }] }
        }
      }
    ];
    for (const malformed of malformedValues) {
      expect(() => parsePnpmAuditReport(malformed)).toThrow();
    }
  });

  it("validates every exact dependency exception field and duplicate key", () => {
    const invalidAllowlists: unknown[] = [
      { schemaVersion: 2, exceptions: [] },
      { schemaVersion: 1, exceptions: null },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], advisoryId: "" }] },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], package: "" }] },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], version: "" }] },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], severity: "unknown" }] },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], rationale: "" }] },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], owner: "" }] },
      { schemaVersion: 1, exceptions: [{ ...ellipticAllowlist.exceptions[0], expiresOn: "2026-13-99" }] },
      {
        schemaVersion: 1,
        exceptions: [ellipticAllowlist.exceptions[0], ellipticAllowlist.exceptions[0]]
      }
    ];
    const findings = parsePnpmAuditReport(lowEllipticAudit);
    for (const allowlist of invalidAllowlists) {
      expect(() => evaluateDependencyAudit(findings, allowlist as DependencyAuditAllowlist)).toThrow();
    }
  });

  it("allows an exception through its expiry day and always blocks critical findings", () => {
    const findings = parsePnpmAuditReport(lowEllipticAudit);
    expect(
      evaluateDependencyAudit(findings, ellipticAllowlist, new Date("2026-10-01T23:59:59.999Z")).violations
    ).toEqual([]);

    const critical = structuredClone(lowEllipticAudit);
    critical.advisories["1112030"].severity = "critical";
    expect(
      evaluateDependencyAudit(parsePnpmAuditReport(critical), ellipticAllowlist).violations
    ).toEqual([expect.objectContaining({ reason: "HIGH_OR_CRITICAL", severity: "critical" })]);
  });
});
