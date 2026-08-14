---
affected_files:
- src/services/dispatch-service.ts
- tests/failpoint/dispatch-service-coverage.test.ts
cycle_number: 3
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/failpoint/dispatch-service-coverage.test.ts
reviewed_at: '2026-08-14T01:48:00+08:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP01
review_artifact_override_at: "2026-08-14T03:47:52Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP01"
review_artifact_override_reason: "Arbiter override for superseded cycle-3 artifact: operator-authorized cycle 4 at b0e164ed5c independently reviewed and passed. Atomic CLAIMED/SIGNED worker-SUBMITTED convergence, journal operation/chain identity, idempotency/rollback, poller visibility, no-replay boundaries, full/static/build gates verified; live PostgreSQL DSN unavailable."
---

# WP01 review feedback, cycle 3

Verdict: reject and return to planned.

## Blocker

1. **A worker-journal `SUBMITTED` crash window is held forever instead of converged.**

   The new fixture-only recovery path calls `getWorkerDispatch()` at `src/services/dispatch-service.ts:251`, discards the returned journal state, and always returns `SEND_IN_PROGRESS` at line 252 for both persisted `CLAIMED` and `SIGNED` dispatches. A valid worker journal may already be `SUBMITTED` when the Gateway crashed after provider submission but before `markDispatchSubmitted()` committed the dispatch/intent state. In that case the database intent remains `APPROVED` with no pollable `txId` while the worker has the immutable `txId` and signed digest.

   There is no later convergence path: `DispatchReconciler` repeatedly invokes the same hold-only branch, and `TxPollerService` scans only intents in `SENT` or `TX_PENDING`. Therefore the fixture remains unresolved forever, the public-node result is never polled, and the runner cannot reach the required confirmed/failed/quarantined terminal state.

   This violates the cycle-2 requirement that disabled recovery inspect the existing exactly-once journal and **converge to the permitted terminal/hold result**, as well as Mission 18 restart semantics and C-009. It does not require replay: when `getDispatch` returns a matching `SUBMITTED` journal, persist the already-existing immutable tx metadata through an atomic recovery transition (or equivalent), without calling worker `prepareDispatch` or `submitDispatch`, then allow normal public-node reconciliation. A matching `SIGNED` journal may remain held; missing/conflicting journals must remain quarantined/blocked.

   Add tests for both `DAO_CREATE` and `NFT_SEED_PAYMENT_APPROVE` covering `DB CLAIMED/SIGNED + worker SUBMITTED`. They must prove the existing txId/digest is converged into a pollable persisted state, no replacement claim or worker prepare/submit occurs, and a repeated recovery is idempotent. The current test at `tests/failpoint/dispatch-service-coverage.test.ts:336` always returns a `SIGNED` worker journal and therefore does not exercise this crash window.

## Checks passed

- Fresh fixture sends remain disabled before claim/worker access.
- Recovery validates immutable intent payload/hash, dispatch identity, and same-owner persisted `LOCAL`/`APPROVED` approval.
- `SUBMITTED` database state is read-only; `FAILED`/`UNKNOWN` are blocked; missing/conflicting signed journals become `UNKNOWN`; worker transient errors remain retryable without replay.
- Focused review suite: 4 files, 136 tests passed.
- Full suite: 134 files passed, 3 skipped; 2201 tests passed, 19 skipped.
- `pnpm lint`, `pnpm typecheck`, `pnpm secret:scan`, and `git diff --check` passed.
- Live PostgreSQL was not run because `GATEWAY_POSTGRES_TEST_DSN` is absent; SQLite and in-memory PostgreSQL coverage passed in the full suite.

## Anti-pattern checklist

1. Dead code: **PASS** - the new recovery methods are called by production `DispatchService.reconcile()`.
2. Synthetic-fixture test: **PASS** for the covered states - tests invoke production `DispatchService`; **coverage gap/blocker** remains for a worker `SUBMITTED` journal as described above.

WP02, WP03, and WP04 depend on WP01; do not advance them from this rejected foundation until this recovery convergence is reviewed.
