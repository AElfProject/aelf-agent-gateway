---
affected_files: []
cycle_number: 2
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command:
reviewed_at: '2026-08-10T16:22:06Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-10T16:49:33Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Arbiter override: cycle-2 generatedAt parity blocker is closed by fdd790b. Exact unique metadata and JSON equality are enforced; missing, duplicate, format-drift, and value-mismatch mutations fail; cycle-1 regression mutations and all required release gates pass."
---

# WP05 Review Cycle 2

Verdict: **Changes requested**

## Blocking finding

### JSON/Markdown parity still omits the required top-level generation time

T023 step 3 requires JSON/Markdown semantic parity, and the Definition of Done requires the two published formats to remain semantically identical. The public JSON contract makes `generatedAt` a required top-level field, while the bilingual Markdown renderer publishes the same value as `Generated at / 生成时间`.

The cycle-2 parity test models only `revision` and `cases` in `PublicEvidenceProjection`. It compares the 11 case-table columns but never parses or compares the Markdown generation-time metadata with JSON `generatedAt`. An independent mutation deleting the two Markdown `Generated at` lines still passed all 15 tests in `tests/security/live-evidence-boundary.test.ts`. The gate therefore permits a required semantic field to disappear from one projection without detection.

Required remediation:

- Add required `generatedAt` to the test projection.
- Parse the exact Markdown `Generated at / 生成时间` metadata and compare it with JSON `generatedAt`; reject missing, duplicate, or mismatched metadata.
- Repeat deletion or value-substitution mutation for the Markdown generation time and prove the focused boundary test turns RED, then restore and rerun the focused gate.

Affected evidence: `contracts/live-evidence.schema.json:6`, `scripts/publish-live-evidence.ts:116`, `tests/security/live-evidence-boundary.test.ts:24`, T023 step 3, and the WP05 Definition of Done.

## Closed cycle-1 findings

- PASS: public output paths are confined to canonical repository-root descendants; outside, traversal, and symlink-parent cases are covered.
- PASS: current Mission 15 documentation targets the WP06-owned `docs/live-transaction-evidence.{json,md}` pair; historical destinations remain explicitly historical.
- PASS: all 14 case rows are parsed as exactly 11 columns and compared field-for-field; deleting `entry.observation` turns the boundary suite RED.

## Independent gate evidence

- Focused publisher/contracts: 37 passed.
- Contract suite: 66 passed.
- Security suite: 87 passed; secret health 2 passed / 6 skipped.
- Full suite: 2058 passed / 19 skipped.
- Architectural suite currently present in `tests/architectural`: 2 passed.
- Typecheck, lint, build, docs API check (72 operations), dependency audit, secret scan, and `git diff --check`: passed.
- Confinement mutation: failed precisely and was restored.
- Canonical-parent mutation: boundary suite failed and was restored.
- Markdown observation deletion mutation: failed precisely and was restored.
- Markdown generation-time deletion mutation: unexpectedly passed 15/15; restored; focused suite returned to 37/37.
- Cycle-2 implementation `bd18e0c` changes only 7 WP05-owned files and does not modify the WP06 evidence/report artifacts.

## Anti-pattern checklist

1. Dead code: PASS - the publisher remains reachable from the production CLI entry point.
2. Synthetic-fixture test: PASS - boundary tests invoke `publishLiveEvidence()` and inspect its filesystem artifacts.
3. Silent empty return: PASS - no new silent empty-return path was introduced.
4. FR coverage: PASS - the listed FR behavior has black-box assertions; the blocker is the separate T023/Definition-of-Done parity contract.
5. Frozen surface: PASS - WP06-owned evidence and report files are untouched.
6. Locked decision: PASS - no MainChain Token write, Mobile approval, remote push, or live write was added or performed.
7. Shared-file ownership: PASS - cycle-2 changes are limited to WP05-owned files.
8. Production fragility: PASS - new path-validation failures are stable fail-closed public errors with trace IDs.
