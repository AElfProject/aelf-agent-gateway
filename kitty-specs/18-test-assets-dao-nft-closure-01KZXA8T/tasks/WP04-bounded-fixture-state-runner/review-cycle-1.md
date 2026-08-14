---
affected_files:
- src/domain/fixture-closure.ts
- src/services/fixture-readiness-service.ts
- src/services/fixture-runner-service.ts
- src/adapters/fixture-gateway-client.ts
- scripts/fixture-closure.ts
- tests/ops/fixture-readiness-runner.test.ts
- tests/failpoint/fixture-runner-crash-matrix.test.ts
cycle_number: 1
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/unit/fixture-closure-state.test.ts tests/unit/fixture-exposure-ledger.test.ts tests/ops/fixture-readiness-runner.test.ts tests/failpoint/fixture-runner-crash-matrix.test.ts tests/security/fixture-ledger-boundary.test.ts --pool=threads --maxWorkers=1
reviewed_at: '2026-08-14T12:55:32+08:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP04
---

# WP04 review feedback, cycle 1

Verdict: reject and return to planned. The automated suites are green, but they do not enforce several safety properties required by the reviewed runner contract.

## Blockers

1. **Runtime freshness can extend a reviewed step beyond its plan-bound expiry.**

   `FixtureReadinessService.evaluateBlocker()` validates only the reader-supplied `facts.expiresAt` through `isFresh()` (`src/services/fixture-readiness-service.ts:192` and `:224`). It never compares that value or `checkedAt` with `step.expiresAt`. `readinessMatches()` repeats only `readiness.expiresAt > readiness.checkedAt`, and `sameFreshRead()` does not bind either read's expiry (`src/services/fixture-runner-service.ts:538-580`). A reader can therefore return a later expiry after the reviewed step has expired, and the runner can reserve, enable a domain, and prepare under an unreviewed time window.

   Reject `checkedAt >= step.expiresAt`, reject `facts.expiresAt > step.expiresAt`, and bind the effective expiry across the two immediate pre-prepare reads. Add a service test where the reviewed step is expired but facts advertise a later expiry, plus a runner test proving zero reserve/enable/prepare. Add a second test where the two reads return different expiries and expect typed drift.

2. **`COMPLETE` permits duplicate transaction/effect identities and does not bind the observed effect type to the closed plan.**

   Completion checks only that every step state is `CONFIRMED` (`src/services/fixture-runner-service.ts:136-137`). `confirmReconciliation()` checks per-intent counts but never checks whether another step already uses the same `transactionId` or `effectDigest`, nor whether `observation.effectKind` equals a reviewed expected effect (`src/services/fixture-runner-service.ts:387-424`). Ledger validation only de-duplicates exposure entries by `stepId` (`src/domain/fixture-closure.ts:503-506`), and the reviewed plan schema omits the per-step effect types required by `contracts/fixture-runner-contract.md`.

   The current crash harness demonstrates the gap: `observationFor()` derives tx/effect digests through `digestFor(seed % 16)` for an 18-step catalog (`tests/failpoint/fixture-runner-crash-matrix.test.ts:330-346`), so steps 1/17 and 2/18 reuse identities while the test still expects `COMPLETE`.

   Add the closed expected effect type to each reviewed step, validate it at reconciliation, and reject/quarantine any cross-step duplicate txId or effect digest before `COMPLETE`. Add a production-path runner test that deliberately reuses a confirmed observation for a second step and proves terminal failure with no later prepare.

3. **The crash matrix masks a broadcast inside reconciliation instead of proving reconciliation-only recovery.**

   For `AFTER_SIGN`, the fake Gateway throws with `signedCount=1` and `broadcastCount=0`, but its later `reconcile()` changes `broadcastCount` from 0 to 1 (`tests/failpoint/fixture-runner-crash-matrix.test.ts:248-265`). The test then calls this `COMPLETE` and asserts only `<=1`. That is a hidden write during the operation that is supposed to be read-only reconciliation, so T021 and the `SIGNED/SUBMITTED/UNKNOWN` restart rule are not actually proven.

   Make `findIntent()` and `reconcile()` observational: they must not change prepare/sign/broadcast/effect counters. A signed-but-not-broadcast fact must remain held/quarantined unless an independently modelled existing worker/public-node fact advances it; recovery must never manufacture that broadcast. Assert the counters are unchanged before/after every reconciliation call and that `send()` remains called at most once.

4. **`--preflight-only` returns success without performing the documented preflight.**

   When `execute=false`, `FixtureRunnerService.run()` checks only opening posture and persists `mode=PREFLIGHT` (`src/services/fixture-runner-service.ts:94-105`). It never calls readiness, checks either SEED quote, validates wallet access/identity, evaluates both chain caps, checks descriptors/contracts, or searches workflow conflicts. This contradicts the READY contract in `quickstart.md:47-52` and lets the CLI return exit code 0 without establishing any execution precondition.

   Implement a read-only preflight result that evaluates the closed plan's global and step prerequisites without prepare/approval/send/broadcast. Add black-box tests where a quote, identity, descriptor, cap, and pending workflow each produce one typed blocker and zero write counters; READY must prove both independent cap projections.

5. **Only readiness-reader calls are bounded; Gateway calls can hang the runner and prevent shutdown.**

   `FixtureReadinessService` has a 15-second abort boundary, but `FixtureRunnerService` directly awaits `readPosture`, `findIntent`, `setActiveDomain`, `prepare`, `approveLocal`, `send`, and `reconcile` without a timeout. A never-settling `reconcile()` leaves a domain enabled and prevents the `finally` shutdown path from running, violating NFR-001 and the typed fail-closed shutdown contract.

   Apply a bounded, abort-aware Gateway boundary with distinct typed timeout outcomes. Add fake-clock or short-timeout tests for at least posture, prepare, send, reconcile, and shutdown; prove no replacement send, a durable hold state where an intent may exist, and best-effort disable/verification where the boundary still responds.

## Checks passed

- WP04 focused review suite: 5 files, 30 tests passed.
- Full repository suite: 139 files passed, 3 skipped; 2250 tests passed, 19 skipped.
- Canonical exact-14 adjacent suite: 3 files, 83 tests passed; no WP04 diff in the frozen exact-14 catalog files.
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm worker:build`, `pnpm docs:api:check`, `pnpm secret:scan`, dependency policy audit, and `git diff --check` passed.
- The implementation uses independent AELF/tDVV caps, distinct seller/buyer roles, LOCAL approval checks, prepareId-only send, an atomic `0600` non-symlink ledger, and a positive public projection.
- No direct skill, signer, network, or live broadcast dependency was introduced by WP04.

## Anti-pattern checklist

1. Dead code: **N/A** - WP04 owns the orchestration ports and safe, composition-free CLI; production Gateway composition is explicitly deferred to dependent WP05 and live execution to WP06.
2. Synthetic-fixture test: **FAIL** - the `AFTER_SIGN` fake mutates `broadcastCount` inside `reconcile()`, masking the prohibited recovery behavior described in blocker 3.
3. Silent empty return: **PASS** - empty projection and cleanup catches are deliberate boundary behavior; no business failure is silently converted to an empty success.
4. FR coverage: **FAIL** - plan-bound expiry, duplicate effect/tx rejection, real preflight, and bounded Gateway timeout behavior lack assertions, as described above.
5. Frozen surface: **PASS** - WP04 did not modify the canonical exact-14 catalog or runner files.
6. Locked decision: **FAIL** - blockers 1-5 contradict expiry, terminal uniqueness, reconciliation-only, preflight, and bounded-read MUST clauses.
7. Shared-file ownership: **PASS** - implementation changes are confined to WP04 owned files; the WP task metadata cleanup is scoped to WP04.
8. Production fragility: **FAIL** - unbounded Gateway awaits can strand the runner before fail-closed shutdown, as described in blocker 5.

WP05 depends on WP04 and must remain planned until these runner contracts receive an independent review. Do not change WP02, WP03, WP05, or WP06 status from this review.
