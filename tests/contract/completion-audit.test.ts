import { access, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  auditOriginalPlan,
  validateV020ReleaseEvidence
} from "../../scripts/audit-original-plan.js";
import {
  LIVE_CASE_CATALOG,
  PUBLIC_EVIDENCE_STATUSES,
  assertPublicEvidenceBoundary,
  confirmNormalReservation,
  createInitialLiveLedger,
  reserveNormalBudget,
  sanitizeLiveEvidence,
  type PrivateLiveCase,
  type PrivateLiveLedger
} from "../../src/domain/live-acceptance.js";
import {
  nyxIdRequiredCatalogOperations,
  nyxIdV030RequiredCatalogOperations
} from "../../src/domain/nyxid-catalog-contract.js";

describe("v0.2.0 completion audit", () => {
  it("accepts the current explicit blocked release evidence and exact catalog", async () => {
    const failures = await auditOriginalPlan();
    const readme = await readFile(resolve("README.md"), "utf8");

    expect(failures).toEqual([]);
    expect(nyxIdRequiredCatalogOperations).toHaveLength(38);
    for (const operation of nyxIdRequiredCatalogOperations) {
      expect(readme).toContain(operation.operationId);
    }
  });

  it("rejects missing live surface statuses", () => {
    const evidence = validEvidence().replace("tdvv=blocked\n", "");

    expect(validateV020ReleaseEvidence(evidence)).toContain(
      "tdvv must be one of not_run, blocked, failed, passed"
    );
  });

  it("rejects an overall pass while external live work is blocked", () => {
    const evidence = validEvidence().replace("overall=blocked", "overall=passed");

    expect(validateV020ReleaseEvidence(evidence)).toEqual(
      expect.arrayContaining([
        "overall cannot pass while hosted_nyxid is blocked",
        "overall cannot pass while tdvv is blocked",
        "overall cannot pass before every external live surface passes"
      ])
    );
  });

  it("rejects status-only promotion of the current explicit blocker evidence", async () => {
    const current = await readFile(resolve("docs/v0.2.0-release-evidence.md"), "utf8");
    const promoted = current
      .replace("overall=blocked", "overall=passed")
      .replace("hosted_nyxid=blocked", "hosted_nyxid=passed")
      .replace("tdvv=blocked", "tdvv=passed")
      .replace("aelf=blocked", "aelf=passed")
      .replace("observation_48h=not_run", "observation_48h=passed");

    expect(validateV020ReleaseEvidence(promoted)).toEqual(
      expect.arrayContaining([
        "hosted_nyxid cannot pass with non-executed or blocked evidence",
        "tdvv cannot pass with non-executed or blocked evidence",
        "aelf cannot pass with non-executed or blocked evidence",
        "observation_48h cannot pass with non-executed or blocked evidence"
      ])
    );
  });

  it("rejects placeholder evidence and a false passed status", () => {
    const evidence = validEvidence()
      .replace("tdvv=blocked", "tdvv=passed")
      .replace("tdvv_evidence=No funded live fixture is available.", "tdvv_evidence=TBD");

    expect(validateV020ReleaseEvidence(evidence)).toContain(
      "tdvv_evidence must contain concrete evidence or an explicit blocker"
    );
  });
});

describe("Mission 12 public documentation completion audit", () => {
  it("publishes reciprocal exact-72 READMEs and a navigation-only output boundary", async () => {
    const [english, chinese, compatibility, outputIndex] = await Promise.all([
      readFile(resolve("README.md"), "utf8"),
      readFile(resolve("README.zh-CN.md"), "utf8"),
      readFile(resolve("README_EN.md"), "utf8"),
      readFile(resolve("docs/output/README.md"), "utf8")
    ]);

    expect(nyxIdV030RequiredCatalogOperations).toHaveLength(72);
    expect(english).toContain("[简体中文](README.zh-CN.md)");
    expect(chinese).toContain("[English](README.md)");
    expect(compatibility).toContain("[English README](README.md)");
    for (const readme of [english, chinese]) {
      expect(readme).toContain("### NyxID Exact Catalog (72)");
      expect(readme).toContain("docs/live-transaction-acceptance.md");
    }
    expect(chinese).toContain("docs/output/live-transaction-acceptance.json");
    expect(chinese).toContain("docs/output/live-transaction-acceptance.md");

    for (const destination of [
      "../../README.md",
      "../../README.zh-CN.md",
      "../live-transaction-acceptance.md",
      "../nyxid-aelf-gateway-operator-guide.md",
      "../workflow-approval-catalog.md",
      "../workflow-interaction-guide.md",
      "../v0.3.0-agent-capabilities-live-checklist.md",
      "live-transaction-acceptance.json",
      "live-transaction-acceptance.md"
    ]) {
      expect(outputIndex).toContain(`](${destination})`);
    }
    expect(outputIndex).not.toContain("| Case");
  });

  it("enumerates every canonical live case once with bounded bilingual operating semantics", async () => {
    const runbook = await readFile(resolve("docs/live-transaction-acceptance.md"), "utf8");
    const caseRows = runbook.split("\n").filter((line) => /^\| (?:CORE|AWAKEN|DAO|NFT|TOKEN)-\d{2} \|/u.test(line));

    expect(caseRows).toHaveLength(LIVE_CASE_CATALOG.length);
    for (const descriptor of LIVE_CASE_CATALOG) {
      const matchingRows = caseRows.filter((line) => line.startsWith(`| ${descriptor.caseId} |`));
      expect(matchingRows, descriptor.caseId).toHaveLength(1);
      expect(matchingRows[0]).toContain(`| ${descriptor.chainId} |`);
      expect(matchingRows[0]).toContain(descriptor.budgetClass === "NORMAL" ? "0.01 ELF" : "UNAPPROVED");
      expect(matchingRows[0]).toContain("BLOCKED_EXTERNAL");
      expect(matchingRows[0]).toContain("rollback / 回滚");
    }

    for (const literal of [
      "2 ELF including fees / 含手续费",
      "each smaller per-case cap / 每个更小的单 case cap",
      "UNAPPROVED",
      "0600",
      "PASS",
      "BLOCKED_EXTERNAL",
      "NOT_RUN",
      "UNKNOWN",
      "GATEWAY_WRITE_MODE=disabled",
      "GATEWAY_APPROVAL_PROVIDER=nyxid",
      "same-owner local human approval / 同 owner 本地人工审批",
      "Mobile delivery is not used / 不使用 Mobile delivery"
    ]) {
      expect(runbook).toContain(literal);
    }
  });

  it("locks public outcome, privacy, Token authorization, and safe closeout contracts", async () => {
    const documents = await Promise.all([
      "docs/live-transaction-acceptance.md",
      "docs/nyxid-aelf-gateway-operator-guide.md",
      "docs/v0.3.0-agent-capabilities-live-checklist.md",
      "docs/workflow-approval-catalog.md",
      "docs/workflow-interaction-guide.md"
    ].map((path) => readFile(resolve(path), "utf8")));
    const publicationContract = documents.join("\n");

    expect(PUBLIC_EVIDENCE_STATUSES).toEqual(["PASS", "BLOCKED_EXTERNAL", "NOT_RUN"]);
    expect(publicationContract).toContain("confirmed public transaction reference");
    expect(publicationContract).toMatch(/automated evidence cannot establish live `PASS`/iu);
    expect(publicationContract).toContain("status-token-only promotion");
    expect(publicationContract).toContain("`TBD` is forbidden");
    expect(publicationContract).toContain("strict public allowlist");
    expect(publicationContract).toContain("outside the repository");
    expect(publicationContract).toContain("newly explicit approved Token cap");
    expect(publicationContract).toContain("all domain write flags=false");
    expect(publicationContract).toContain("GATEWAY_WRITE_MODE=disabled");
    expect(publicationContract).toContain("GATEWAY_APPROVAL_PROVIDER=nyxid");
    expect(publicationContract).toContain("staged per-intent approvals");
    expect(publicationContract).not.toMatch(/\/(?:Users|home)\//u);
  });

  it("uses exact 72 for current operator preflight while preserving the historical 38 baseline", async () => {
    const operatorGuide = await readFile(resolve("docs/nyxid-aelf-gateway-operator-guide.md"), "utf8");

    expect(operatorGuide).toContain("legacy v0.2 38-operation baseline");
    expect(operatorGuide).toContain("exact generated 72-operation list");
    expect(operatorGuide).not.toContain("expected operation IDs from section 4");
    expect(operatorGuide).not.toContain("expected section 4 list");
  });

  it("documents every exact-72 operation once in the current approval catalog", async () => {
    const approvalCatalog = await readFile(resolve("docs/workflow-approval-catalog.md"), "utf8");

    for (const operation of nyxIdV030RequiredCatalogOperations) {
      expect(approvalCatalog.split(`\`${operation.operationId}\``), operation.operationId).toHaveLength(2);
    }
    expect(approvalCatalog).toContain("staged per-intent approvals");
    expect(approvalCatalog).toContain("not a composite one-approval Manifest");
  });

  it("is deletion-sensitive to the WP05 sanitizer and public boundary for privacy and false PASS claims", () => {
    const initial = auditLedger();
    const publicEvidence = sanitizeLiveEvidence(initial);
    assertPublicEvidenceBoundary(publicEvidence);

    for (const forbiddenKey of [
      "address",
      "walletId",
      "path",
      "credential",
      "providerPayload",
      "rawResponse",
      "signedBytes"
    ]) {
      expect(
        () => sanitizeLiveEvidence({ ...initial, [forbiddenKey]: "private-sentinel" }),
        forbiddenKey
      ).toThrow(/unknown/iu);
      expect(
        () => assertPublicEvidenceBoundary({
          ...publicEvidence,
          cases: publicEvidence.cases.map((entry, index) => index === 0
            ? { ...entry, [forbiddenKey]: "private-sentinel" }
            : entry)
        }),
        forbiddenKey
      ).toThrow(/unknown/iu);
    }

    const firstCase = initial.cases[0]!;
    expect(() => sanitizeLiveEvidence(replaceAuditCase(initial, {
      ...firstCase,
      traceId: "provider-payload-sentinel"
    }))).toThrow(/forbidden/iu);

    expect(() => sanitizeLiveEvidence(replaceAuditCase(initial, {
      ...firstCase,
      status: "BLOCKED_EXTERNAL",
      dispatchState: "NOT_STARTED",
      observationCode: "BLOCKED_BY_PREREQUISITE",
      prerequisiteCode: "TBD"
    } as unknown as PrivateLiveCase))).toThrow(/prerequisite/iu);

    expect(() => assertPublicEvidenceBoundary({
      ...publicEvidence,
      cases: publicEvidence.cases.map((entry, index) => index === 0
        ? { ...entry, status: "FAILED" }
        : entry)
    })).toThrow(/status/iu);

    const confirmed = confirmedAuditCase();
    const missingReference = { ...confirmed } as PrivateLiveCase & { transactionReference?: string };
    delete missingReference.transactionReference;
    expect(() => sanitizeLiveEvidence(settledAuditLedger(missingReference))).toThrow(/transaction reference/iu);

    expect(() => sanitizeLiveEvidence(settledAuditLedger({
      ...confirmed,
      confirmedEffects: { ...confirmed.confirmedEffects!, effectCount: 0 }
    }))).toThrow(/confirmed effect/iu);
  });

  it("resolves every local Markdown target with only the exact historical WP08 and current WP06 outputs allowlisted", async () => {
    const documents = await readPublishedMarkdownDocuments();
    const audit = await auditLocalMarkdownTargets(documents);

    expect(audit.links.length).toBeGreaterThan(0);
    expect(audit.disallowedMissing).toEqual([]);
    expect(new Set(audit.plannedTargets)).toEqual(plannedEvidenceTargets);

    const mutated = documents.map((document) => document.path.endsWith("README.md")
      ? {
          ...document,
          markdown: document.markdown.replace(
            "docs/live-transaction-acceptance.md",
            "docs/output/not-allowlisted-evidence.md"
          )
        }
      : document);
    const mutationAudit = await auditLocalMarkdownTargets(mutated);
    expect(mutationAudit.disallowedMissing).toContain(
      resolve("docs/output/not-allowlisted-evidence.md")
    );
  });
});

describe("Mission 15 production live-case documentation contract", () => {
  it("publishes current instructions only to the exact WP06 evidence pair", async () => {
    const [readme, runbook, operatorGuide] = await Promise.all([
      readFile(resolve("README.md"), "utf8"),
      readFile(resolve("docs/live-transaction-acceptance.md"), "utf8"),
      readFile(resolve("docs/nyxid-aelf-gateway-operator-guide.md"), "utf8")
    ]);
    const currentSections = [
      readme.split("## Mission 15 production live-case readiness")[1]?.split("## Approval and Token Lifecycle")[0],
      readme.split("## Documentation")[1],
      runbook.split("## 14. Publication destinations / 发布目标")[1],
      operatorGuide.split("## 16. Mission 15 Production Live-Case Procedure / Mission 15 生产 Case 流程")[1]
    ];

    for (const section of currentSections) {
      expect(section).toBeDefined();
      expect(section).toContain("docs/live-transaction-evidence.json");
      expect(section).toContain("docs/live-transaction-evidence.md");
      expect(section).not.toContain("docs/output/live-transaction-acceptance.json");
      expect(section).not.toContain("docs/output/live-transaction-acceptance.md");
    }
  });

  it("locks the exact typed gate matrix and next action for all fourteen cases", async () => {
    const runbook = await readFile(resolve("docs/live-transaction-acceptance.md"), "utf8");
    const caseRows = runbook.split("\n").filter((line) => /^\| (?:CORE|AWAKEN|DAO|NFT|TOKEN)-\d{2} \|/u.test(line));
    const expectedGates = new Map<string, string>([
      ["CORE-01", "`READY`"],
      ["CORE-02", "`READY`"],
      ["AWAKEN-01", "`READY`"],
      ["DAO-01", "`HARMLESS_CONTRACT`"],
      ["DAO-02", "`ENDPOINT`"],
      ["NFT-01", "`DISPOSABLE_SYMBOL`"],
      ["NFT-02", "`READY`"],
      ["NFT-03", "`READY`"],
      ["NFT-04", "`STABLE_QUOTE`"],
      ["NFT-05", "`READY`"],
      ["TOKEN-01", "`READY`"],
      ["TOKEN-02", "`MAINCHAIN_FUNDING`"],
      ["TOKEN-03", "`TOKEN_CREATE_SYNC`"],
      ["TOKEN-04", "`READY`"]
    ]);

    expect(caseRows).toHaveLength(14);
    expect(caseRows.map((row) => row.split(" | ")[0]?.slice(2))).toEqual(
      LIVE_CASE_CATALOG.map(({ caseId }) => caseId)
    );
    for (const [caseId, gate] of expectedGates) {
      expect(caseRows.find((row) => row.startsWith(`| ${caseId} |`)), caseId).toContain(gate);
    }
  });

  it("is deletion-sensitive to production evidence, approval, scope, and privacy rules", async () => {
    const [runbook, operatorGuide, securityReview, completionAudit] = await Promise.all([
      "docs/live-transaction-acceptance.md",
      "docs/nyxid-aelf-gateway-operator-guide.md",
      "docs/security-review.md",
      "docs/completion-audit.md"
    ].map((path) => readFile(resolve(path), "utf8")));
    const durableContract = [runbook, operatorGuide, securityReview, completionAudit].join("\n");

    for (const literal of [
      "Provider code defect is not an external prerequisite.",
      "Ordinary writes are tDVV-only.",
      "TOKEN-02 and TOKEN-03 MainChain purchase/create are excluded from Mission 15.",
      "--execute --ack-local-owner --ack-no-mobile",
      "durable same-owner `LOCAL` approval record",
      "prepare -> authenticated same-owner LOCAL approval -> send(prepareId) -> reconciliation",
      "TOKEN-01 verifiedRead is zero-effect evidence",
      "write `PASS` requires exactly one confirmed effect",
      "Public test wallet addresses are allowed",
      "provider raw payload",
      "signed transaction",
      "final write-disabled state"
    ]) {
      expect(durableContract, literal).toContain(literal);
    }

    expect(completionAudit).toContain("executable bundle smoke, not import-only checks");
    expect(completionAudit).toContain("14 explicit typed gates with zero fallback");
    expect(runbook).toContain("TOKEN-01 verifiedRead is zero-effect evidence");
    expect(runbook).toContain("TOKEN-02 and TOKEN-03 MainChain purchase/create are excluded from Mission 15.");
    expect(operatorGuide).toContain("durable same-owner `LOCAL` approval record");
    expect(operatorGuide).toContain("prepare -> authenticated same-owner LOCAL approval -> send(prepareId) -> reconciliation");
    expect(operatorGuide).toContain("final write-disabled state");
    expect(securityReview).toContain("one enabled domain at a time");
    expect(securityReview).toContain("duplicate send does not create a second effect");
    expect(securityReview).toContain("provider raw payload is never published");
    expect(durableContract).not.toMatch(/\/(?:Users|home)\//u);
  });
});

const auditTimestamp = "2030-01-01T00:00:00.000Z";
const auditTransactionReference = "c".repeat(64);
const publishedMarkdownPaths = [
  "README.md",
  "README_EN.md",
  "README.zh-CN.md",
  "docs/live-transaction-acceptance.md",
  "docs/nyxid-aelf-gateway-operator-guide.md",
  "docs/v0.3.0-agent-capabilities-live-checklist.md",
  "docs/workflow-approval-catalog.md",
  "docs/workflow-interaction-guide.md",
  "docs/output/README.md"
] as const;
const plannedEvidenceTargets = new Set([
  resolve("docs/output/live-transaction-acceptance.json"),
  resolve("docs/output/live-transaction-acceptance.md"),
  resolve("docs/live-transaction-evidence.json"),
  resolve("docs/live-transaction-evidence.md")
]);

interface MarkdownDocument {
  readonly path: string;
  readonly markdown: string;
}

interface LocalMarkdownLink {
  readonly sourcePath: string;
  readonly targetPath: string;
}

function auditLedger(): PrivateLiveLedger {
  return createInitialLiveLedger({
    runId: "run-2030-completion-audit",
    revision: "abcdef1234567890",
    timestamp: auditTimestamp,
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

function confirmedAuditCase(): PrivateLiveCase {
  return {
    ...auditLedger().cases[0]!,
    status: "PASS",
    dispatchState: "CONFIRMED",
    observationCode: "CONFIRMED_ON_CHAIN",
    prepareId: "prepare-core-01",
    transactionReference: auditTransactionReference,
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

function settledAuditLedger(privateCase: PrivateLiveCase): PrivateLiveLedger {
  const initial = auditLedger();
  const reservation = reserveNormalBudget(initial.normalBudget, {
    reservationId: "reservation-core-01",
    caseId: "CORE-01",
    operatorCaseCapRaw: "1000000",
    valueRaw: "800000",
    allowanceRaw: "100000",
    feeRaw: "100000",
    symbol: "ELF",
    decimals: 8
  });
  const normalBudget = confirmNormalReservation(reservation, {
    reservationId: "reservation-core-01",
    confirmationId: "confirmation-core-01",
    valueRaw: "700000",
    allowanceRaw: "50000",
    feeRaw: "50000",
    symbol: "ELF",
    decimals: 8
  });
  return replaceAuditCase({ ...initial, normalBudget }, privateCase);
}

function replaceAuditCase(ledger: PrivateLiveLedger, replacement: PrivateLiveCase): PrivateLiveLedger {
  return {
    ...ledger,
    cases: ledger.cases.map((entry) => entry.caseId === replacement.caseId ? replacement : entry)
  };
}

async function readPublishedMarkdownDocuments(): Promise<readonly MarkdownDocument[]> {
  return Promise.all(publishedMarkdownPaths.map(async (path) => {
    const absolutePath = resolve(path);
    return { path: absolutePath, markdown: await readFile(absolutePath, "utf8") };
  }));
}

function collectLocalMarkdownLinks(document: MarkdownDocument): readonly LocalMarkdownLink[] {
  const links: LocalMarkdownLink[] = [];
  for (const match of document.markdown.matchAll(/\[[^\]]+\]\(([^)]+)\)/gu)) {
    const destination = match[1]?.trim();
    if (
      destination === undefined ||
      destination.startsWith("#") ||
      /^[a-z][a-z0-9+.-]*:/iu.test(destination)
    ) {
      continue;
    }
    const pathWithoutFragment = destination.split("#", 1)[0];
    if (pathWithoutFragment === undefined || pathWithoutFragment === "") continue;
    links.push({
      sourcePath: document.path,
      targetPath: resolve(dirname(document.path), decodeURIComponent(pathWithoutFragment))
    });
  }
  return links;
}

async function auditLocalMarkdownTargets(documents: readonly MarkdownDocument[]): Promise<{
  readonly links: readonly LocalMarkdownLink[];
  readonly plannedTargets: readonly string[];
  readonly disallowedMissing: readonly string[];
}> {
  const links = documents.flatMap(collectLocalMarkdownLinks);
  const plannedTargets = [...new Set(
    links.map(({ targetPath }) => targetPath).filter((targetPath) => plannedEvidenceTargets.has(targetPath))
  )].sort();
  const missing = await Promise.all(links.map(async ({ targetPath }) => {
    try {
      await access(targetPath);
      return undefined;
    } catch {
      return targetPath;
    }
  }));
  const disallowedMissing = [...new Set(
    missing.filter((targetPath): targetPath is string =>
      targetPath !== undefined && !plannedEvidenceTargets.has(targetPath))
  )].sort();
  return { links, plannedTargets, disallowedMissing };
}

function validEvidence(): string {
  return `<!-- v0.2.0-release-evidence
overall=blocked
release_revision=c80119f
release_command=pnpm verify:release
local_release_gates=passed
local_release_gates_evidence=All local release gates passed on the recorded revision.
postgres=passed
postgres_evidence=PostgreSQL repository and multi-instance tests passed.
hosted_nyxid=blocked
hosted_nyxid_evidence=No hosted identity credentials are available.
tdvv=blocked
tdvv_evidence=No funded live fixture is available.
aelf=blocked
aelf_evidence=No approved mainnet pilot account is available.
observation_48h=not_run
observation_48h_evidence=The hosted observation window has not started.
sanitization=passed
sanitization_evidence=Automated secret and redaction checks passed.
-->`;
}
