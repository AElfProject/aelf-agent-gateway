---
affected_files: []
cycle_number: 2
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-10T16:47:33Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 1 — Changes Required

**Verdict**: REQUEST CHANGES

## Issue 1 — P0: concurrent prepare idempotency is not stable (T013/T014)

Two simultaneous `POST /transfers/prepare` calls were exercised through the real Fastify HTTP boundary against SQLite.

- Identical payloads with the same idempotency key returned `200` and `500 INTERNAL_ERROR`; the two public responses were not stable.
- Different payloads with the same idempotency key also returned `200` and `500 INTERNAL_ERROR`, rather than one stable `409 IDEMPOTENCY_PAYLOAD_MISMATCH` response.
- Both probes left exactly one intent and one approval, with zero orphan intents and zero orphan approvals. Atomic rollback therefore works, but idempotent conflict recovery does not.

Root cause: each prepare service performs a racy `findByIdempotencyKey` pre-read, while `createIntentWithApproval` performs unconditional inserts and does not recover the persisted winner after a unique-key race. The raw unique-constraint error escapes as `INTERNAL_ERROR`. Transfer, contract-write, and CA prepare services use this same pattern.

Required correction:

1. Make the unit-of-work operation resolve the idempotency race atomically: return the persisted intent/approval pair for the same immutable payload, and raise the stable atomic payload-mismatch error for a different payload.
2. Build the response and approval URL from the persisted pair returned by the unit of work, never from the losing request's generated IDs.
3. Add black-box HTTP tests for simultaneous identical and conflicting prepare requests, asserting stable status/body plus exactly one attached intent/approval pair and no orphan rows.

## Issue 2 — P0: app shutdown closes the repository before in-flight reconciliation drains (T011/T014)

An app-owned in-memory repository was used with a recoverable `CLAIMED` dispatch. A manual reconciliation run was blocked inside worker `getDispatch`, then `app.close()` was called.

Observed evidence:

- `app.close()` returned while the reconciliation run was still blocked.
- After releasing the worker, background execution continued with `prepareDispatch`.
- The run then failed with `SQLITE_MISUSE: Database is closed` while persisting signed state.

Root cause: `DispatchReconcilerWorker.stop()` is synchronous, clears the timer, and discards the `inFlight` reference instead of awaiting it. The app registers repository close as an independent `onClose` hook, so no lifecycle contract guarantees that reconciliation drains before repository shutdown.

Required correction:

1. Introduce an async stop-and-drain lifecycle that prevents new runs and awaits the existing `inFlight` promise.
2. Wire app shutdown so the reconciler is fully drained before the owned repository bundle closes, independent of Fastify hook ordering.
3. Add an app-level test that closes during a blocked reconciliation and proves no worker/repository activity occurs after repository closure.

## Issue 3 — Anti-pattern blocker: dead public transition API (T010)

`assertDispatchTransition` is exported from `src/domain/tx-dispatch.ts` but has zero production or test call sites. This fails the WP dead-code checklist and means the advertised closed transition table is not the authority used by persisted transitions.

Required correction: either make this state-machine validation the live production authority with behavioral tests, or remove/de-publicize the redundant surface while preserving the repository's closed transition invariant.

## Coverage and coordination notes

- Existing tests cover completed startup recovery and timer disposal, but not shutdown while reconciliation is in flight.
- Existing idempotency tests cover sequential mismatch, but not simultaneous prepare races.
- Shared-file crossings require explicit coordination: `src/db/unit-of-work.ts` and `tests/integration/repository-contract.test.ts` overlap WP02 ownership; `src/app.ts`, `src/schemas/transfer.ts`, and `src/schemas/ca-operations.ts` overlap WP07 ownership. WP04, WP06, and WP07 depend on WP03 and must rebase after the correction cycle.

## Anti-pattern checklist

1. Dead code: **FAIL** — `assertDispatchTransition` has no live caller.
2. Synthetic-fixture test: **PASS** — reviewed dispatch/atomicity tests invoke production HTTP/service paths; the missing race/lifecycle scenarios require new behavioral tests.
3. Silent empty return: **PASS** — no silent empty-return handler was identified in the reviewed new paths.
4. FR coverage: **PASS** — FR-008 through FR-011 have production-path assertions, but T013/T014 coverage is incomplete as described above.
5. Frozen surface: **PASS** — no mission artifact marked frozen/untouchable was changed by commit `94e3309`.
6. Locked decision: **PASS** — no prior direct signing call remains reachable from the four production send routes.
7. Shared-file ownership: **PASS WITH COORDINATION NOTE** — crossings are enumerated above for the required rebase cycle.
8. Production fragility: **PASS** — no unexplained bare raise was found; the shutdown failure is a lifecycle-ordering defect covered by Issue 2.
