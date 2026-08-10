---
affected_files:
  - path: scripts/live-acceptance.ts
  - path: tests/ops/live-acceptance-production-composition.test.ts
cycle_number: 4
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts
reviewed_at: '2026-08-06T15:05:00Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-06T15:38:35Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Review passed: independent cycle 5 evidence supersedes rejected cycle 4 artifact; restart guard mutation is red, fresh child zero-write durable invariants and all WP05 gates passed"
---

**Issue 1 [P1] - The fresh-process restart test is not deletion-sensitive to the guard that prevents restart writes.**

The production restart path currently sets `stopReason = "UNKNOWN_DISPATCH"` after `reconcileOnlyRestart()` (`scripts/live-acceptance.ts`), which correctly skips the write loop. However, deleting that assignment in an isolated detached clone still leaves `tests/ops/live-acceptance-production-composition.test.ts` green: 5/5 tests pass.

The child worker throws on any non-`health` method, but the runner converts such a fault to the same expected `STOPPED` result. The test does not return/assert worker method calls, Gateway POST calls, durable intent/dispatch counts, or the persisted `UNKNOWN_DISPATCH` stop reason. The already reconciled `PASS` row therefore also survives an attempted restart path, so the current assertions cannot distinguish safe reconcile-only recovery from a restart that continues toward prepare/send and then fails. This leaves FR-013/NFR-004's zero-new-write restart invariant unproven.

Required change: make the fresh child report and assert zero Gateway prepare/send calls and zero non-health worker calls, compare durable transaction/effect state before and after restart, and assert the persisted restart stop reason/control state. Keep the real imported `buildApp`, fresh process, same SQLite, and same private ledger; do not replace the app or repositories. Add an explicit mutation/deletion check (or equivalent behavioral assertion) so removing the post-reconcile stop guard makes this production test fail.

## Cycle-3 closure

- Imported `buildApp` and one-domain route guard: **PASS** — provider window locks CORE mutation; deleting the route-domain guard makes the real `buildApp` test fail.
- Closed typed transaction-effect and duplicate evidence: **PASS** — runner ignores `rawDetails`; missing typed effect fails; duplicate uses two send observations and one durable worker submit.
- Fresh process / persistent repositories: **PARTIAL** — child PID, same SQLite, and same private ledger are real, but zero restart write is not deletion-sensitive as described above.
- READY→BLOCKED_EXTERNAL same-case persistence: **PASS** — all seven prerequisite classes persist on the original case before prepare/send; bypassing persistence fails seven tests.
- Outer cleanup and publisher pair rollback: **PASS** — initial EXECUTING/restart settlement/active-domain/final-audit and pair install/restore fault tests pass; deleting emergency rollback makes focused tests fail.
- Critical coverage: **PASS** — runner 95.12% lines / 91.17% branches; publisher 97.60% / 97.26%; domain 95.70% / 93.46%; thresholds are fail-closed in `vitest.config.ts`.
- Token/public boundary: **PASS** — Token remains `UNAPPROVED`; no live transport was used; secret scan and cross-format address/path/auth/provider/raw-response/signed-byte checks pass. Removing the private-source boundary scan makes security tests fail.

## Anti-pattern checklist

1. Dead code: **PASS** — new modules have production callers and package entry points.
2. Synthetic-fixture test: **FAIL** — deleting the restart stop guard leaves the claimed fresh-process zero-write proof green.
3. Silent empty return: **PASS** — intentional `undefined`/catch paths are typed fail-closed outcomes or documented cleanup behavior.
4. FR coverage: **FAIL** — FR-013/NFR-004 restart zero-new-write behavior lacks deletion-sensitive proof.
5. Frozen surface: **PASS** — cycle-4 commit changes only expanded WP05-owned files.
6. Locked decision: **PASS** — no current production path was found contradicting the closed safety decisions.
7. Shared-file ownership: **PASS** — production composition/write-mode ownership was explicitly transferred from approved WP03.
8. Production fragility: **PASS** — no silent transient failure or unsafe bare throw was found in the reviewed path.

## Verification evidence

- Expanded focused: 9 files, 221/221 tests passed.
- Prompt gates: typecheck, lint, build, and secret scan passed.
- Near-full coverage excluding four dependency-owned baseline failures: 122 files, 1,734 tests passed, 18 skipped; all global and WP05 per-file thresholds passed.
- Full suite: 4 failures, 122 passed files, 3 skipped; 1,770 tests passed, 18 skipped. The same four README/readiness/doctor failures reproduce at `4ce2e16^` and cycle 4 does not modify their files, so they are recorded as dependency-lane regressions rather than this WP05 blocker.
- Contract round-trip: `contracts/live-evidence.schema.json` is byte-identical to the mission contract and the closed root/row/status/chain sets have a runtime mirror assertion; Token lifecycle contract examples are orthogonal except for unchanged guarded route names.
- No live transaction, production edit, push, or merge was performed.

WP06 and WP07 depend on WP05 and must rebase after the next WP05 implementation commit.
