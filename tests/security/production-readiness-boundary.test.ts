import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatDomainProviderDoctorReport,
  runDomainProviderDoctor
} from "../../scripts/domain-provider-doctor.js";
import { createPrivateLedgerRepository } from "../../scripts/live-acceptance.js";
import {
  FinalEvidenceError,
  ReleaseGateError,
  verifyFinalEvidence
} from "../../scripts/release-gate.js";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";
import { formatValidationFailures } from "../../scripts/verify-nyxid-catalog.js";
import {
  nyxIdForbiddenOperationIds,
  nyxIdRequiredCatalogOperations,
  validateNyxIdCatalogContract
} from "../../src/domain/nyxid-catalog-contract.js";
import {
  computeLiveConfigurationDigest,
  createInitialLiveLedger,
  sanitizeLiveEvidence,
  type PrivateLiveLedger
} from "../../src/domain/live-acceptance.js";

describe("production readiness security boundary", () => {
  it("keeps Mission 5 docs and readiness artifacts scanner-clean", async () => {
    await expect(scanSecretLeaks({ rootDir: process.cwd() })).resolves.toEqual([]);
  });

  it("flags Postgres, portfolio, poller, readiness, and advanced policy secret leaks", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "production-readiness-secret-scan-"));
    try {
      await writeFile(
        join(tempDir, "mission-5-evidence.md"),
        [
          "GATEWAY_POSTGRES_CONNECTION_STRING=postgres://gateway:db-password-value@db.internal/aelf_gateway",
          "GATEWAY_POSTGRES_PASSWORD = db-password-value",
          "{\"portfolio\":{\"privateKey\":\"provider-private-material\"}}",
          "tx_poller_provider_secret: provider-secret-value",
          "{\"advancedPolicy\":{\"walletPassword\":\"operator-secret-value\"}}"
        ].join("\n")
      );

      const findings = await scanSecretLeaks({
        rootDir: tempDir,
        includePaths: ["mission-5-evidence.md"]
      });

      expect(findings.map((finding) => finding.reason)).toEqual(
        expect.arrayContaining([
          "Postgres DSN credential",
          "Postgres password field",
          "private key field",
          "provider secret field",
          "wallet password field"
        ])
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("flags secrets and personal paths in all mission artifacts while allowing documented placeholders", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "mission-privacy-scan-"));
    try {
      const missionDir = join(tempDir, "kitty-specs", "example-mission");
      await mkdir(missionDir, { recursive: true });
      await writeFile(
        join(missionDir, "evidence.md"),
        [
          "workspace: /Users/local-developer/workspace/aelf-agent-gateway",
          "authorization: Bearer synthetic-token-value",
          "database: postgres://gateway:synthetic-password@db.invalid/gateway",
          "rawSignedTx = synthetic-signed-payload",
          "placeholder: /Users/project-owner/workspace/aelf-agent-gateway",
          '{"privateKey":true,"private_key":"synthetic-leaked-private-material"}',
          '{"privateKey":true}'
        ].join("\n")
      );
      await writeFile(
        join(missionDir, "evidence.csv"),
        [
          "kind,value",
          'auth,"authorization: Bearer synthetic-csv-token-value"',
          "database,postgres://gateway:synthetic-csv-password@db.invalid/gateway",
          'transaction,"rawSignedTx = synthetic-csv-signed-payload"',
          "workspace,/Users/csv-developer/workspace/aelf-agent-gateway"
        ].join("\n")
      );
      await writeFile(
        join(missionDir, "evidence.jsonl"),
        '{"database":"postgres://gateway:synthetic-jsonl-password@db.invalid/gateway"}\n'
      );

      const findings = await scanSecretLeaks({ rootDir: tempDir });

      expect(findings.map((finding) => finding.reason)).toEqual(
        expect.arrayContaining([
          "personal filesystem path",
          "bearer credential",
          "Postgres DSN credential",
          "raw signed tx field"
        ])
      );
      expect(findings).not.toContainEqual(
        expect.objectContaining({
          file: "kitty-specs/example-mission/evidence.md",
          line: 5
        })
      );
      expect(findings).toContainEqual({
        file: "kitty-specs/example-mission/evidence.md",
        line: 6,
        reason: "private key field"
      });
      expect(findings).not.toContainEqual(
        expect.objectContaining({
          file: "kitty-specs/example-mission/evidence.md",
          line: 7
        })
      );
      expect(findings.filter((finding) => finding.file.endsWith("evidence.csv"))).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ reason: "bearer credential" }),
          expect.objectContaining({ reason: "Postgres DSN credential" }),
          expect.objectContaining({ reason: "raw signed tx field" }),
          expect.objectContaining({ reason: "personal filesystem path" })
        ])
      );
      expect(findings).toContainEqual({
        file: "kitty-specs/example-mission/evidence.jsonl",
        line: 1,
        reason: "Postgres DSN credential"
      });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("keeps portfolio and approved operator readiness in the exact catalog", () => {
    expect(nyxIdRequiredCatalogOperations).toContainEqual({
      method: "get",
      path: "/wallets/{walletId}/portfolio",
      operationId: "getAelfPortfolio"
    });
    expect(nyxIdRequiredCatalogOperations.map((operation) => operation.operationId)).toContain(
      "getAelfOperatorReadiness"
    );
  });

  it("fails catalog validation for raw portfolio and operator mutation operation IDs", () => {
    const document = buildCatalogDocument();
    document.paths["/wallets/{walletId}/portfolio/raw"] = {
      get: { operationId: "rawAelfPortfolio" }
    };
    document.paths["/admin/tx-poller/run"] = {
      post: { operationId: "runAelfTxPoller" }
    };
    document.paths["/admin/policy"] = {
      post: { operationId: "configureAelfPolicy" }
    };

    const result = validateNyxIdCatalogContract(document);

    expect(nyxIdForbiddenOperationIds).toEqual(
      expect.arrayContaining(["rawAelfPortfolio", "runAelfTxPoller", "configureAelfPolicy"])
    );
    expect(result.valid).toBe(false);
    expect(result.unexpectedForbiddenOperationIds).toEqual([
      "rawAelfPortfolio",
      "runAelfTxPoller",
      "configureAelfPolicy"
    ]);
  });

  it("projects Mission 12 public evidence through the strict positive allowlist", () => {
    const ledger = initialLedger();
    const evidence = sanitizeLiveEvidence(ledger);

    expect(Object.keys(evidence).sort()).toEqual(["cases", "generatedAt", "revision"]);
    expect(evidence.cases).toHaveLength(14);
    for (const row of evidence.cases) {
      expect(Object.keys(row).sort()).toEqual([
        "caseId",
        "chainId",
        "executedAt",
        "observation",
        "status"
      ]);
      expect(row.status).toBe("NOT_RUN");
    }

    const addressSentinel = "2ZHaPV7WShN5Kk4icR1W3Hu4mWJx8XzYvQp7GaTnDsEeFkLmNo";
    expect(() => sanitizeLiveEvidence({
      ...ledger,
      cases: ledger.cases.map((entry, index) => index === 0
        ? { ...entry, traceId: addressSentinel }
        : entry)
    })).toThrow();
  });

  it("keeps doctor, catalog, release, coverage, and final-evidence failures secret-safe", async () => {
    const sentinels = [
      "security-provider-body-sentinel",
      ["/Users/security", "private/ledger.json"].join("/"),
      ["Bearer", "security-credential-sentinel"].join(" "),
      "security-raw-response-sentinel",
      "security-signed-bytes-sentinel"
    ];
    const doctor = await runDomainProviderDoctor({
      env: {
        NODE_ENV: "test",
        DOMAIN_PROVIDER_DOCTOR_BASE_URL: "https://gateway.invalid"
      },
      io: {
        readTextFile: async () => { throw new Error(sentinels.join("|")); },
        importModule: async () => { throw new Error(sentinels.join("|")); },
        requestJson: async () => { throw new Error(sentinels.join("|")); }
      }
    });
    const maliciousCatalog = buildCatalogDocument();
    maliciousCatalog.paths["/malicious"] = {
      get: { operationId: sentinels.join("_") }
    };
    const outputs = [
      formatDomainProviderDoctorReport(doctor),
      formatValidationFailures(validateNyxIdCatalogContract(maliciousCatalog)).join("\n"),
      JSON.stringify(new ReleaseGateError("RELEASE_GATE_FAILED", "security-test")),
      JSON.stringify(new FinalEvidenceError())
    ].join("\n");

    for (const sentinel of sentinels) {
      expect(outputs).not.toContain(sentinel);
    }
    expect(outputs).not.toContain("gateway.invalid");
  });

  it("fails closed for repository paths, symlinks, non-regular files, and permissive ledgers", async () => {
    const root = await mkdtemp(join(tmpdir(), "production-ledger-boundary-"));
    const ledgerPath = join(root, "private-ledger.json");
    const linkPath = join(root, "private-ledger-link.json");
    try {
      expect(() => createPrivateLedgerRepository({
        ledgerPath: join(process.cwd(), "private-ledger.json"),
        repositoryRoot: process.cwd()
      })).toThrow();

      await writeFile(ledgerPath, JSON.stringify(initialLedger()), { mode: 0o600 });
      await symlink(ledgerPath, linkPath);
      await expect(createPrivateLedgerRepository({
        ledgerPath: linkPath,
        repositoryRoot: process.cwd()
      }).load()).rejects.toThrow();
      await expect(createPrivateLedgerRepository({
        ledgerPath: root,
        repositoryRoot: process.cwd()
      }).load()).rejects.toThrow();
      await chmod(ledgerPath, 0o640);
      const failure = await createPrivateLedgerRepository({
        ledgerPath,
        repositoryRoot: process.cwd()
      }).load().catch((error: unknown) => error);

      expect(JSON.stringify(failure)).not.toContain(ledgerPath);
      expect(JSON.stringify(failure)).not.toContain(JSON.stringify(initialLedger()));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects fabricated PASS, unapproved Token spend, UNKNOWN dispatch, and incomplete closeout", async () => {
    const transactionReference = "a".repeat(64);
    const unapprovedTokenPass = {
      ...initialLedger(),
      cases: initialLedger().cases.map((entry) => entry.caseId === "TOKEN-02"
        ? {
            ...entry,
            status: "PASS" as const,
            dispatchState: "CONFIRMED" as const,
            observationCode: "CONFIRMED_ON_CHAIN" as const,
            transactionReference,
            confirmedEffects: {
              confirmationId: "token-confirmation",
              valueRaw: "1",
              allowanceRaw: "0",
              feeRaw: "0",
              effectCount: 1,
              symbol: "ELF",
              decimals: 8
            }
          }
        : entry)
    };
    expect(() => sanitizeLiveEvidence(unapprovedTokenPass)).toThrow();

    const root = await mkdtemp(join(tmpdir(), "production-closeout-boundary-"));
    const ledgerPath = join(root, "private-ledger.json");
    try {
      const incomplete = {
        ...completeLedger(),
        mode: "PREFLIGHT" as const,
        rollbackAudit: null,
        rollbackVerified: false,
        cases: completeLedger().cases.map((entry, index) => index === 0
          ? {
              ...entry,
              dispatchState: "UNKNOWN" as const,
              observationCode: "STOPPED_PENDING_RECONCILIATION" as const
            }
          : entry)
      };
      await writeFile(ledgerPath, JSON.stringify(incomplete), { mode: 0o600 });

      await expect(verifyFinalEvidence({
        ledgerPath,
        repositoryRoot: process.cwd()
      })).rejects.toMatchObject({ code: "FINAL_EVIDENCE_INVALID" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function buildCatalogDocument(): {
  openapi: string;
  paths: Record<string, Record<string, Record<string, unknown>>>;
} {
  const document: {
    openapi: string;
    paths: Record<string, Record<string, Record<string, unknown>>>;
  } = {
    openapi: "3.1.0",
    paths: {}
  };

  for (const operation of nyxIdRequiredCatalogOperations) {
    const pathItem = document.paths[operation.path] ?? {};
    document.paths[operation.path] = pathItem;
    pathItem[operation.method] =
      operation.operationId === "sendAelfTransfer" || operation.operationId === "sendAelfContractWrite"
        ? {
            operationId: operation.operationId,
            requestBody: {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["prepareId"],
                    properties: {
                      prepareId: { type: "string" }
                    },
                    additionalProperties: false
                  }
                }
              }
            }
          }
        : { operationId: operation.operationId };
  }

  return document;
}

function initialLedger(): PrivateLiveLedger {
  return createInitialLiveLedger({
    runId: "production-readiness-boundary",
    revision: "abcdef1",
    timestamp: "2030-01-01T00:00:00.000Z",
    normalCapRaw: "200000000",
    rollbackSnapshot: safeRollbackSnapshot()
  });
}

function completeLedger(): PrivateLiveLedger {
  const initial = initialLedger();
  return {
    ...initial,
    mode: "COMPLETE",
    rollbackAudit: {
      bindingDigest: initial.rollbackBindingDigest,
      attemptedAt: initial.updatedAt,
      verifiedAt: initial.updatedAt,
      outcome: "VERIFIED",
      observedSafeConfigDigest: computeLiveConfigurationDigest({
        gatewayWriteMode: "disabled",
        enabledDomains: [],
        approvalProvider: "NYXID"
      })
    },
    rollbackVerified: true
  };
}

function safeRollbackSnapshot() {
  return {
    gatewayWriteMode: "disabled" as const,
    approvalProvider: "NYXID" as const,
    domainWriteFlags: ["CORE", "AWAKEN", "DAO", "NFT", "TOKEN"].map((domain) => ({
      domain: domain as "CORE" | "AWAKEN" | "DAO" | "NFT" | "TOKEN",
      enabled: false
    }))
  };
}
