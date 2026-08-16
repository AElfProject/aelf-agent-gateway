import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
import { createPrivateLedgerRepository } from "../../scripts/live-acceptance.js";
import {
  computeLiveConfigurationDigest,
  createInitialLiveLedger,
  type PrivateLiveLedger
} from "../../src/domain/live-acceptance.js";
import {
  releaseGates,
  runReleaseGates,
  verifyApprovalCoverage,
  verifyFinalEvidence,
  type ReleaseGateRunner
} from "../../scripts/release-gate.js";

const exactReleaseGateIds = [
  "build",
  "lint",
  "typecheck",
  "worker-build",
  "full-test",
  "contract-test",
  "provider-contract",
  "provider-runtime",
  "security-test",
  "ops-test",
  "exact-catalog",
  "architecture-security",
  "coverage",
  "coverage-thresholds",
  "postgres",
  "load-smoke",
  "domain-provider-doctor",
  "nyxid-approval-doctor",
  "api-docs-sync",
  "completion-audit",
  "dependency-audit",
  "secret-scan"
] as const;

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

    await expect(runReleaseGates(releaseGates, runner, {
      env: { GATEWAY_POSTGRES_TEST_DSN: "postgresql://configured" },
      now: () => 0
    })).resolves.toEqual({
      status: "passed",
      completed: releaseGates.map((gate) => gate.id),
      stages: releaseGates.map((gate) => ({ id: gate.id, status: "passed", durationMs: 0 }))
    });
    expect(releaseGates.map((gate) => gate.id)).toEqual(exactReleaseGateIds);
    expect(calls).toEqual(exactReleaseGateIds);
    expect(calls[0]).toBe("build");
  });

  it("stops at the first failed child gate and preserves its failure", async () => {
    const attempted: string[] = [];
    const runner: ReleaseGateRunner = vi.fn(async (gate) => {
      attempted.push(gate.id);
      if (gate.id === releaseGates[1]?.id) {
        throw new Error("child gate failed");
      }
    });

    await expect(runReleaseGates(releaseGates, runner, {
      env: { GATEWAY_POSTGRES_TEST_DSN: "postgresql://configured" }
    })).rejects.toMatchObject({
      code: "RELEASE_GATE_FAILED",
      gateId: "lint"
    });
    expect(attempted).toEqual(releaseGates.slice(0, 2).map((gate) => gate.id));
  });

  it("preserves child process exit codes in the default runner", async () => {
    await expect(
      runReleaseGates([
        { id: "child-success", command: process.execPath, args: ["-e", "process.exit(0)"] }
      ])
    ).resolves.toMatchObject({ status: "passed", completed: ["child-success"] });
    await expect(
      runReleaseGates([
        { id: "child-failure", command: process.execPath, args: ["-e", "process.exit(7)"] }
      ])
    ).rejects.toMatchObject({ code: "RELEASE_GATE_FAILED", gateId: "child-failure" });
  });

  it("requires real Postgres evidence and never prints the configured DSN", async () => {
    const secretDsn = ["postgresql://operator", "secret@127.0.0.1:5432/gateway"].join(":");
    await expect(runReleaseGates(releaseGates, vi.fn(), { env: {} }))
      .rejects.toThrow("GATEWAY_POSTGRES_TEST_DSN is required");
    await expect(runReleaseGates([
      { id: "postgres", command: process.execPath, args: ["-e", "process.exit(1)"] }
    ], undefined, { env: { GATEWAY_POSTGRES_TEST_DSN: secretDsn } }))
      .rejects.not.toThrow(secretDsn);
  });

  it("exposes the Postgres DSN to both real database and load gates", async () => {
    const seen = new Map<string, NodeJS.ProcessEnv>();
    await runReleaseGates([
      { id: "full-test", command: "pnpm", args: ["test"] },
      { id: "postgres", command: "pnpm", args: ["test:postgres:release"] },
      { id: "load-smoke", command: "pnpm", args: ["smoke:approval-load"] },
      { id: "domain-provider-doctor", command: "pnpm", args: ["doctor:domain-providers"] },
      { id: "nyxid-approval-doctor", command: "pnpm", args: ["doctor:nyxid-approval"] }
    ], async (gate, context) => {
      seen.set(gate.id, context.env);
    }, {
      env: {
        GATEWAY_POSTGRES_TEST_DSN: "postgresql://configured",
        GATEWAY_REQUIRE_POSTGRES_TESTS: "true",
        DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN: "domain-doctor-secret",
        DOMAIN_PROVIDER_DOCTOR_BASE_URL: "https://gateway.invalid",
        NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN: "nyxid-doctor-secret",
        NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL: "https://private-gateway-sentinel.invalid",
        NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL:
          "https://private-readiness-sentinel.invalid/admin/operator-readiness",
        GATEWAY_APPROVAL_PROVIDER: "local",
        GATEWAY_BEARER_TOKEN: "ambient-gateway-secret"
      }
    });

    expect(seen.get("full-test")?.GATEWAY_POSTGRES_TEST_DSN).toBeUndefined();
    expect(seen.get("full-test")?.GATEWAY_REQUIRE_POSTGRES_TESTS).toBeUndefined();
    expect(seen.get("postgres")?.GATEWAY_POSTGRES_TEST_DSN).toBe("postgresql://configured");
    expect(seen.get("load-smoke")?.GATEWAY_POSTGRES_TEST_DSN).toBe("postgresql://configured");
    expect(seen.get("full-test")?.DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN).toBeUndefined();
    expect(seen.get("full-test")?.NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN).toBeUndefined();
    expect(seen.get("full-test")?.NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL).toBeUndefined();
    expect(seen.get("full-test")?.NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL).toBeUndefined();
    expect(seen.get("full-test")?.GATEWAY_APPROVAL_PROVIDER).toBeUndefined();
    expect(seen.get("full-test")?.GATEWAY_BEARER_TOKEN).toBeUndefined();
    expect(seen.get("domain-provider-doctor")?.DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN)
      .toBe("domain-doctor-secret");
    expect(seen.get("domain-provider-doctor")?.NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN).toBeUndefined();
    expect(seen.get("nyxid-approval-doctor")?.NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN)
      .toBe("nyxid-doctor-secret");
    expect(seen.get("nyxid-approval-doctor")?.NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL)
      .toBe("https://private-gateway-sentinel.invalid");
    expect(seen.get("nyxid-approval-doctor")?.NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL)
      .toBe("https://private-readiness-sentinel.invalid/admin/operator-readiness");
    expect(seen.get("nyxid-approval-doctor")?.GATEWAY_APPROVAL_PROVIDER).toBe("local");
    expect(seen.get("nyxid-approval-doctor")?.DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN).toBeUndefined();
    for (const [gateId, childEnv] of seen) {
      if (gateId === "nyxid-approval-doctor") continue;
      expect(childEnv.NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN).toBeUndefined();
      expect(childEnv.NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL).toBeUndefined();
      expect(childEnv.NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL).toBeUndefined();
      expect(childEnv.GATEWAY_APPROVAL_PROVIDER).toBeUndefined();
    }
  });

  it("aggregates the original and approval Postgres suites in the release database stage", async () => {
    const packageJson = JSON.parse(await readFile(join(process.cwd(), "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    const postgresGate = releaseGates.find((entry) => entry.id === "postgres");

    expect(postgresGate?.args).toEqual(["test:postgres:release"]);
    expect(packageJson.scripts?.["test:postgres:release"]).toContain("pnpm test:postgres");
    expect(packageJson.scripts?.["test:postgres:release"]).toContain("pnpm test:postgres:approval");
  });

  it("binds the approval load command to the explicit 1,000-row worker smoke", async () => {
    const packageJson = JSON.parse(await readFile(join(process.cwd(), "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(packageJson.scripts?.["smoke:approval-load"]).toContain("postgres-approval-delivery.test.ts");
    expect(packageJson.scripts?.["smoke:approval-load"]).toContain("claims 1,000 real Postgres deliveries once");
    expect(packageJson.scripts?.["smoke:approval-load"]).toContain("runtime-composition.test.ts");
    expect(packageJson.scripts?.["smoke:approval-load"]).toContain("drains 1,000 pending approval rows");
  });

  it("terminates a timed-out child and reports only stable gate context", async () => {
    await expect(runReleaseGates([
      {
        id: "bounded-timeout",
        command: process.execPath,
        args: ["-e", "setInterval(() => undefined, 1000)"]
      }
    ], undefined, { timeoutMs: 50 }))
      .rejects.toMatchObject({ code: "RELEASE_GATE_TIMED_OUT", gateId: "bounded-timeout" });
  });

  it("fails closed for missing or below-threshold sensitive coverage modules", async () => {
    const root = await mkdtemp(join(tmpdir(), "approval-coverage-"));
    try {
      const report = join(root, "coverage-summary.json");
      await writeFile(report, JSON.stringify(coverageSummary(96, 91)), "utf8");
      await expect(verifyApprovalCoverage(report)).resolves.toMatchObject({
        global: { lines: 96, functions: 96, statements: 96, branches: 91 },
        sensitiveModules: 9
      });

      const low = coverageSummary(96, 91);
      low["/workspace/src/adapters/nyxid-approval-session.ts"]!.branches.pct = 89;
      await writeFile(report, JSON.stringify(low), "utf8");
      await expect(verifyApprovalCoverage(report)).rejects.toThrow("sensitive coverage threshold");
      await rm(report);
      await expect(verifyApprovalCoverage(report)).rejects.toThrow("coverage summary is required");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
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
      ).rejects.toMatchObject({ code: "RELEASE_GATE_SIGNALED", gateId: "child-signal" });
    }
    await expect(
      runReleaseGates([{ id: "child-missing", command: "/definitely/missing/release-gate", args: [] }])
    ).rejects.toMatchObject({ code: "RELEASE_GATE_SPAWN_FAILED", gateId: "child-missing" });
  });

  it("validates synthetic final evidence through the WP05 ledger and sanitizer seams", async () => {
    const root = await mkdtemp(join(tmpdir(), "final-evidence-release-"));
    const ledgerPath = join(root, "private-ledger.json");
    try {
      await createPrivateLedgerRepository({ ledgerPath, repositoryRoot: process.cwd() })
        .create(completeLedger());

      await expect(verifyFinalEvidence({
        ledgerPath,
        repositoryRoot: process.cwd()
      })).resolves.toEqual({
        status: "passed",
        revision: "abcdef1",
        caseCount: 14,
        passCount: 0,
        blockedExternalCount: 0,
        notRunCount: 14
      });

      await chmod(ledgerPath, 0o644);
      await expect(verifyFinalEvidence({
        ledgerPath,
        repositoryRoot: process.cwd()
      })).rejects.toMatchObject({ code: "FINAL_EVIDENCE_INVALID" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each([
    [
      "fabricated PASS",
      (ledger: PrivateLiveLedger) => ({
        ...ledger,
        cases: ledger.cases.map((entry, index) => index === 0
          ? { ...entry, status: "PASS" as const }
          : entry)
      })
    ],
    [
      "unresolved UNKNOWN",
      (ledger: PrivateLiveLedger) => ({
        ...ledger,
        cases: ledger.cases.map((entry, index) => index === 0
          ? {
              ...entry,
              dispatchState: "UNKNOWN" as const,
              observationCode: "STOPPED_PENDING_RECONCILIATION" as const
            }
          : entry)
      })
    ],
    [
      "incomplete closeout",
      (ledger: PrivateLiveLedger) => ({
        ...ledger,
        mode: "PREFLIGHT" as const,
        rollbackAudit: null,
        rollbackVerified: false
      })
    ]
  ])("rejects %s without leaking the ledger path", async (_case, mutate) => {
    const root = await mkdtemp(join(tmpdir(), "invalid-final-evidence-"));
    const ledgerPath = join(root, "private-ledger.json");
    try {
      await writeFile(ledgerPath, JSON.stringify(mutate(completeLedger())), { mode: 0o600 });
      const failure = await verifyFinalEvidence({
        ledgerPath,
        repositoryRoot: process.cwd()
      }).catch((error: unknown) => error);

      expect(failure).toMatchObject({ code: "FINAL_EVIDENCE_INVALID" });
      expect(JSON.stringify(failure)).not.toContain(ledgerPath);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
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

function coverageSummary(lines: number, branches: number) {
  const metric = (pct = lines) => ({ total: 100, covered: 100, skipped: 0, pct });
  const entry = () => ({
    lines: metric(),
    functions: metric(),
    statements: metric(),
    branches: metric(branches)
  });
  return {
    total: entry(),
    "/workspace/src/domain/approval-provider.ts": entry(),
    "/workspace/src/adapters/nyxid-approval-session.ts": entry(),
    "/workspace/src/services/approval-delivery-service.ts": entry(),
    "/workspace/src/workers/approval-delivery-worker.ts": entry(),
    "/workspace/src/domain/secret-redaction.ts": entry(),
    "/workspace/src/domain/live-acceptance.ts": entry(),
    "/workspace/src/services/operator-readiness-service.ts": entry(),
    "/workspace/src/services/dispatch-service.ts": entry(),
    "/workspace/src/plugins/auth.ts": entry()
  };
}

function completeLedger(): PrivateLiveLedger {
  const timestamp = "2030-01-01T00:00:00.000Z";
  const initial = createInitialLiveLedger({
    runId: "release-final-evidence",
    revision: "abcdef1",
    timestamp,
    normalCapRaw: "200000000",
    rollbackSnapshot: {
      gatewayWriteMode: "disabled",
      approvalProvider: "NYXID",
      domainWriteFlags: ["CORE", "AWAKEN", "DAO", "NFT", "TOKEN"].map((domain) => ({
        domain: domain as "CORE" | "AWAKEN" | "DAO" | "NFT" | "TOKEN",
        enabled: false
      }))
    }
  });
  return {
    ...initial,
    mode: "COMPLETE",
    activeDomain: null,
    rollbackAudit: {
      bindingDigest: initial.rollbackBindingDigest,
      attemptedAt: timestamp,
      verifiedAt: timestamp,
      outcome: "VERIFIED",
      observedSafeConfigDigest: computeLiveConfigurationDigest({
        gatewayWriteMode: "disabled",
        enabledDomains: [],
        approvalProvider: "NYXID"
      })
    },
    rollbackVerified: true,
    degraded: false
  };
}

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
