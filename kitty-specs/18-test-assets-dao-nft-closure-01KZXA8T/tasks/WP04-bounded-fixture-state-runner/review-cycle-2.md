---
affected_files:
- src/domain/fixture-closure.ts
- src/services/fixture-runner-service.ts
- src/adapters/fixture-gateway-client.ts
- tests/failpoint/fixture-runner-crash-matrix.test.ts
cycle_number: 2
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/unit/fixture-closure-state.test.ts tests/unit/fixture-exposure-ledger.test.ts tests/ops/fixture-readiness-runner.test.ts tests/failpoint/fixture-runner-crash-matrix.test.ts tests/security/fixture-ledger-boundary.test.ts --pool=threads --maxWorkers=1
reviewed_at: '2026-08-14T13:52:00+08:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP04
---

# WP04 review feedback, cycle 2

Verdict: reject and return to planned. The cycle-2 tests and static gates pass, but reconciliation-only recovery can still hide new side effects and transaction uniqueness is not canonicalized.

## Blockers

1. **Reconciliation side-effect detection covers only `CONFIRMED` and omits `effectCount`.**

   `reconcileOnly()` persists a baseline containing only `signedCount` and `broadcastCount` (`src/services/fixture-runner-service.ts:384-387`). `reconcilePrepared()` compares that baseline only when the reconciliation result is `CONFIRMED` (`src/services/fixture-runner-service.ts:403-409`); `PENDING` and `UNKNOWN` return without a counter comparison, and `effectCount` is never part of the baseline. The non-confirmed reconciliation union exposes no counters (`src/adapters/fixture-gateway-client.ts:80-91`), so the production runner cannot prove the required zero-growth property on those results.

   A production-runner inline reproduction started from an `UNKNOWN` intent with `{signedCount:0,broadcastCount:0,effectCount:0}`. Its observationally invalid `reconcile()` incremented signing and effect counters and returned `PENDING`. The runner returned `PENDING_RECONCILIATION`, persisted `RECONCILING`, and accepted `{signedCount:1,broadcastCount:0,effectCount:1}` instead of returning `RECONCILIATION_SIDE_EFFECT`.

   Make every reconciliation outcome prove unchanged `signedCount`, `broadcastCount`, and `effectCount`, either through a unified authoritative reconciliation envelope or an immediate post-call immutable-intent reread. Compare and persist the complete baseline for `CONFIRMED`, `PENDING`, `UNKNOWN`, failure, and quarantine outcomes before accepting the status. Add production-path tests for each counter growing independently under both `PENDING` and `UNKNOWN`; all must stop with `RECONCILIATION_SIDE_EFFECT`, with no later prepare or send.

2. **Global transaction uniqueness can be bypassed with two accepted representations of the same hash.**

   Public observation parsing accepts both `<64-hex>` and `tx:<64-hex>` transaction IDs (`src/domain/fixture-closure.ts:1000-1006`). The ledger validator, runner duplicate guard, and exposure settlement compare those strings verbatim (`src/domain/fixture-closure.ts:669-672`, `src/services/fixture-runner-service.ts:725-733`, and `src/domain/fixture-closure.ts:750-755`). Consequently, one step can confirm `tx:<hash>` and another can confirm the same transaction as `<hash>` without triggering `DUPLICATE_EFFECT_IDENTITY`. The parser also validates the AElfScan URL shape without requiring its path hash to equal the normalized transaction ID, so NFR-004 consistency is not guaranteed.

   Canonicalize transaction identity at the public boundary and use the canonical hash for persistence and all global duplicate checks. Require the AElfScan URL transaction hash to equal that canonical identity. Add runner and ledger tests for the mixed-prefix duplicate and a mismatched URL; both must fail before confirmation/`COMPLETE` and before any later prepare.

## Checks passed

- WP04 focused suite: 5 files, 48 tests passed.
- Canonical exact-14 adjacent suite: 3 files, 150 tests passed; the frozen exact-14 runner/catalog files have no WP04 commits.
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm worker:build`, `pnpm docs:api:check`, `pnpm secret:scan`, dependency policy audit, and `git diff --check` passed.
- Commit `8e33864` is confined to WP04 owned files. It adds plan-bound expiry checks, expected-effect binding, read-only preflight, timeout contexts, and positive regression coverage without direct signer, official write-skill, network, or live-broadcast dependencies.
- The implementer recorded a full-suite result of 2268 passed and 19 skipped; the independent review did not rerun the full suite because the focused production-path reproduction is already blocking.

## Anti-pattern checklist

1. Dead code: **N/A** - production composition is explicitly owned by dependent WP05; WP04 owns the isolated CLI, orchestration ports, and pure runner boundary.
2. Synthetic-fixture test: **PASS** - cycle-2 tests invoke the production runner and the previous fake reconciliation broadcast mutation was removed. The missing negative matrix is tracked under FR coverage below.
3. Silent empty return: **PASS** - searched WP04 production paths; empty projection rows, missing-ledger lookup, and internal no-blocker/invalid-map sentinels are deliberate typed control flow rather than silent business failure.
4. FR coverage: **FAIL** - NFR-002/C-009 reconciliation-only zero-growth is untested for `PENDING`/`UNKNOWN` and `effectCount`; NFR-004 transaction/URL canonical consistency and mixed-form uniqueness are also untested.
5. Frozen surface: **PASS** - `git log <base>..HEAD` is empty for canonical exact-14 runner and catalog files.
6. Locked decision: **FAIL** - blockers 1 and 2 contradict the MUST requirements for reconciliation-only recovery, one expected effect, globally unique transaction evidence, and txId/AElfScan consistency.
7. Shared-file ownership: **PASS** - the cycle-2 commit changes only WP04 owned files; dependency-lane files in the aggregate branch diff are attributable to WP01 merges.
8. Production fragility: **PASS** - Gateway calls now have typed bounded outcomes and `finally` performs bounded shutdown; no new bare transient-path raise was found in this cycle.

WP05 depends on WP04 and must remain planned until these runner contracts receive an independent review. Do not change WP02, WP03, WP05, or WP06 status from this review.
