---
affected_files: []
cycle_number: 3
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-14T09:42:06Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-14T10:05:31Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Cycle 4 reviewer override of review-cycle-3.md: commit 342e1a1 removes the exported deletion-test seam and unchecked cast. Public renderers always parse before the production-used serializer/table-builder and output scanner. Independent mutations: JSON scanner deletion failed only JSON test (1 failed/5 passed); Markdown deletion failed only Markdown test (1 failed/5 passed); restored contract/security 19/19 and focused 28/28. Full 2446 passed/19 skipped; typecheck, lint, build, worker, security, secret, dependency, docs exact-77, catalog, completion, approval architecture, and exact-14/77 gates passed. No live call, signing, send, broadcast, or implementation mutation by review."
---

---
affected_files:
- scripts/publish-fixture-evidence.ts
- tests/contract/fixture-evidence-contract.test.ts
cycle_number: 3
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  rg -n 'fixtureEvidenceRendererDeletionTestSeam|acceptNormalizedFixtureEvidenceForDeletionTest' scripts tests
reviewed_at: '2026-08-14T09:40:33Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 3

## Blocking Finding

1. **P1 - The deletion tests add a test-only public bypass to the shipped production module.**

   `scripts/publish-fixture-evidence.ts:190-200` exports
   `fixtureEvidenceRendererDeletionTestSeam`. Its JSON and Markdown methods use
   `acceptNormalizedFixtureEvidenceForDeletionTest()`, which directly casts an
   unknown runtime value to `PublicFixtureEvidence` and deliberately bypasses
   `parsePublicFixtureEvidence()`.

   The seam has no production caller. Repository search finds its only import
   and calls in `tests/contract/fixture-evidence-contract.test.ts:8,93,99`.
   Although the tests now exercise the same stringify/table-builder and output
   scanner functions as production, the fix exposes a test-specific weakened
   API from the shipped module. Callers can use that export to bypass the
   structural, catalog, terminal-status, identity, and source-content checks
   that the public renderers always enforce. This violates the Cycle 3 review
   requirement that the deletion seam must not weaken the production API and
   also fails the WP dead-code gate for a new public surface with no live caller.

   Remove the exported test-only seam and the unchecked cast. Preserve the
   independently deletion-sensitive JSON and Markdown tests through a
   non-exported dependency-injected serializer/scanner boundary or a real
   public-path adversarial input. The shipped renderer API must continue to
   parse and validate every runtime input. After the fix, deleting only the
   JSON output scanner must fail only the JSON test, and deleting only the
   Markdown output scanner must fail only the Markdown test, without exposing
   a callable parse bypass from production code.

## Subtask Results

- T022: PASS - no Cycle 3 regression found in isolated app composition.
- T023: PASS - focused process tests retain the real production CLI preflight.
- T024: FAIL - scanner behavior is covered by introducing a forbidden public
  parse-bypass seam.
- T025: PASS - no docs/catalog change or drift was introduced by Cycle 3.
- T026: PASS - predecessor fail-closed regression tests remain green.
- T027: FAIL - deletion sensitivity is achieved through a dead test-only public
  production surface.

## Verification Evidence

- Baseline contract/security: 2 files, 19 tests passed.
- Delete JSON output scanner only: 1 JSON test failed, 5 tests passed; the
  Markdown test remained green.
- Restore JSON, delete Markdown output scanner only: 1 Markdown test failed,
  5 tests passed; the JSON test remained green.
- Restore both calls: focused 5 files, 28 tests passed, covering the real
  `pnpm fixture:closure` process, 18 readiness steps, zero
  prepare/sign/send/broadcast counters, predecessor fail-closed cases,
  Ajv2020 schema round-trip, and exact-14/exact-77 sync.
- All temporary mutations were restored; lane-e has no tracked diff.
- Full/static gates were not independently rerun after the blocker became
  conclusive and coordination requested immediate finalization. The Cycle 3
  implementation handoff records 2446 passed/19 skipped plus green
  typecheck/lint/build/worker/docs/catalog/completion/dependency/security gates;
  this review does not present those handoff claims as independent evidence.
- Existing coverage thresholds and absent `GATEWAY_POSTGRES_TEST_DSN` remain
  unchanged residuals and are not recast as Cycle 3 code failures.

## Anti-pattern Checklist

1. Dead code: **FAIL** - the newly exported deletion-test seam has only test
   callers and no production caller.
2. Synthetic-fixture test: **FAIL** - the tests reach the output scanners
   through an unchecked production-module cast unavailable to the real public
   renderer path.
3. Silent empty return: **PASS** - no silent empty-return path was added.
4. FR coverage: **FAIL** - T024/T027 coverage depends on a forbidden test-only
   public bypass.
5. Frozen surface: **PASS** - the canonical exact-14 catalog remains unchanged.
6. Locked decision: **FAIL** - the positive-validation boundary is bypassable
   through the newly exported seam.
7. Shared-file ownership: **PASS** - Cycle 3 changes remain within WP05-owned
   files on lane-e.
8. Production fragility: **PASS** - no transient bare rethrow was introduced.
