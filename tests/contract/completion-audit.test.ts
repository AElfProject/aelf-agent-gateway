import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  auditOriginalPlan,
  validateV020ReleaseEvidence
} from "../../scripts/audit-original-plan.js";
import {
  LIVE_CASE_CATALOG,
  PUBLIC_EVIDENCE_STATUSES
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
      expect(readme).toContain("docs/output/live-transaction-acceptance.json");
      expect(readme).toContain("docs/output/live-transaction-acceptance.md");
    }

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

  it("documents every exact-72 operation once in the current approval catalog", async () => {
    const approvalCatalog = await readFile(resolve("docs/workflow-approval-catalog.md"), "utf8");

    for (const operation of nyxIdV030RequiredCatalogOperations) {
      expect(approvalCatalog.split(`\`${operation.operationId}\``), operation.operationId).toHaveLength(2);
    }
    expect(approvalCatalog).toContain("staged per-intent approvals");
    expect(approvalCatalog).toContain("not a composite one-approval Manifest");
  });

  it("rejects synthetic forbidden public fields and status-only false PASS promotion", () => {
    const forbiddenFixtures = [
      "address=<ADDRESS>",
      "walletId=<WALLET_ID>",
      "path=<LOCAL_PATH>",
      "credential=<CREDENTIAL>",
      "providerPayload=<RAW_PROVIDER_PAYLOAD>",
      "rawResponse=<RAW_RESPONSE>",
      "signedBytes=<SIGNED_BYTES>"
    ];
    for (const fixture of forbiddenFixtures) {
      expect(findForbiddenPublicFields(fixture), fixture).not.toEqual([]);
    }

    const blocked = {
      status: "BLOCKED_EXTERNAL",
      effectCount: 0,
      prerequisite: "required endpoint unavailable"
    };
    expect(validateSyntheticPublicWrite(blocked)).toEqual([]);
    expect(validateSyntheticPublicWrite({ ...blocked, status: "PASS" })).toEqual(
      expect.arrayContaining([
        "PASS requires a confirmed public transaction reference",
        "PASS requires at least one confirmed public effect"
      ])
    );
    expect(validateSyntheticPublicWrite({ ...blocked, prerequisite: "TBD" })).toContain(
      "public evidence cannot contain TBD"
    );
    expect(validateSyntheticPublicWrite({ ...blocked, status: "FAILED" })).toContain(
      "public status is outside the closed vocabulary"
    );
  });
});

function findForbiddenPublicFields(value: string): string[] {
  const patterns = [
    /\baddress\s*=/iu,
    /\bwalletId\s*=/u,
    /\bpath\s*=/iu,
    /\bcredential\s*=/iu,
    /\bproviderPayload\s*=/iu,
    /\brawResponse\s*=/iu,
    /\bsignedBytes\s*=/iu
  ];
  return patterns.filter((pattern) => pattern.test(value)).map((pattern) => pattern.source);
}

function validateSyntheticPublicWrite(input: {
  status: string;
  effectCount: number;
  prerequisite?: string;
  transactionReference?: string;
}): string[] {
  const failures: string[] = [];
  if (!(PUBLIC_EVIDENCE_STATUSES as readonly string[]).includes(input.status)) {
    failures.push("public status is outside the closed vocabulary");
  }
  if (input.status === "PASS" && input.transactionReference === undefined) {
    failures.push("PASS requires a confirmed public transaction reference");
  }
  if (input.status === "PASS" && input.effectCount < 1) {
    failures.push("PASS requires at least one confirmed public effect");
  }
  if (input.prerequisite === "TBD") {
    failures.push("public evidence cannot contain TBD");
  }
  return failures;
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
