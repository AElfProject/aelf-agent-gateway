import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  auditOriginalPlan,
  validateV020ReleaseEvidence
} from "../../scripts/audit-original-plan.js";
import { nyxIdRequiredCatalogOperations } from "../../src/domain/nyxid-catalog-contract.js";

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
