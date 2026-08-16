---
affected_files:
- src/services/fixture-runner-service.ts
- tests/failpoint/fixture-runner-crash-matrix.test.ts
cycle_number: 3
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/unit/fixture-closure-state.test.ts tests/unit/fixture-exposure-ledger.test.ts tests/ops/fixture-readiness-runner.test.ts tests/failpoint/fixture-runner-crash-matrix.test.ts tests/security/fixture-ledger-boundary.test.ts --pool=threads --maxWorkers=1
reviewed_at: '2026-08-14T14:55:30+08:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-14T07:23:49Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Cycle 4 review passed: fresh and restart reconciliation capture authoritative pre/post baselines for signed, broadcast, and effect counters; all eight deletion-sensitive fresh-path cases, transaction normalization, chain-bound AElfScan validation, focused, exact-14, full, and static gates passed."
---

# WP04 Review Cycle 3

Verdict: reject and return to planned.

## Blocker 1: Fresh PENDING/UNKNOWN reconciliation skips the required authoritative reread

`FixtureRunnerService.executeStep()` calls `reconcilePrepared()` immediately after a fresh `send()` without a `recoveryBaseline` (`src/services/fixture-runner-service.ts:358-372`). The Cycle 3 counter comparison and second `findIntent()` reread are guarded by `if (recoveryBaseline !== undefined)` (`src/services/fixture-runner-service.ts:417-431`), so they run only for restart/reconcile-only recovery. A Gateway `reconcile()` that returns `PENDING` or `UNKNOWN`, or mutates `signedCount`, `broadcastCount`, or `effectCount` and then returns/throws/times out during the same fresh execution, is accepted into `RECONCILING`/`PENDING_RECONCILIATION` without proving zero counter growth and without returning `RECONCILIATION_SIDE_EFFECT`.

This violates the Cycle 3 review contract requiring every PENDING/UNKNOWN reconciliation, including throw/timeout/mutate-then-throw paths, to perform a second authoritative reread and reject any counter growth as `RECONCILIATION_SIDE_EFFECT`. The current tests cover only a restart seeded by `AFTER_SIGN`, so their baseline exists and they do not exercise the fresh-send gap.

Required remediation:

1. Capture an immutable pre-reconciliation counter baseline for every prepared intent, including the fresh send path, and perform the authoritative `findIntent()` reread after every reconcile return, throw, timeout, or mutation.
2. Compare `signedCount`, `broadcastCount`, and `effectCount` for every PENDING/UNKNOWN outcome; any increase must stop immediately with `RECONCILIATION_SIDE_EFFECT`, disable the active domain, and prevent the next prepare/send.
3. Add deletion-sensitive production-runner tests for fresh-send `PENDING` and `UNKNOWN` outcomes with each counter growing independently, plus mutate-then-throw and mutate-then-timeout. Assert the typed stop code and zero later prepare/send calls.

## Verification

- WP04 focused suite: 5 files, 67 tests passed.
- Canonical exact-14 adjacent suite: 3 files, 83 tests passed; supplementary live evidence/runner boundary suite: 6 files, 244 tests passed.
- Full repository suite: 139 files passed, 3 skipped; 2287 tests passed, 19 skipped.
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm worker:build`, `pnpm secret:scan`, `pnpm audit:dependencies`, `pnpm verify:catalog`, and `git diff --check` passed. Dependency audit reported only the two existing policy-approved findings.

## Anti-pattern checklist

1. Dead code: **N/A** - WP04 orchestration/CLI composition remains intentionally isolated for dependent WP05.
2. Synthetic-fixture test: **FAIL** - Cycle 3 mutation tests exercise only restart baselines and leave the fresh-send PENDING/UNKNOWN path untested.
3. Silent empty return: **PASS** - empty public projections and cleanup fallbacks are deliberate typed boundary behavior.
4. FR coverage: **FAIL** - the required all-outcome reconciliation zero-growth contract is not covered for fresh sends.
5. Frozen surface: **PASS** - canonical exact-14 files remain untouched by WP04 commits.
6. Locked decision: **FAIL** - fresh reconciliation can accept PENDING/UNKNOWN without the required authoritative counter proof.
7. Shared-file ownership: **PASS** - the implementation and tests are within WP04's owned surface; only WP04 task metadata is changed for this review cycle.
8. Production fragility: **PASS** - Gateway calls are bounded and shutdown is attempted; the blocker is a missing invariant check, not an unbounded await.

WP05 depends on WP04 and must remain planned until this fresh reconciliation path is fixed and independently reviewed.
