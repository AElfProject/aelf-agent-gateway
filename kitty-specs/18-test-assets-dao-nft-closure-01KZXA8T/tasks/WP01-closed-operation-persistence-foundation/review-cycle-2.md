---
affected_files:
- src/services/dispatch-service.ts
- src/workers/dispatch-reconciler.ts
- tests/unit/fixture-operation-foundation.test.ts
- tests/failpoint/dispatch-service-coverage.test.ts
cycle_number: 2
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/unit/fixture-operation-foundation.test.ts tests/failpoint/dispatch-service-coverage.test.ts
reviewed_at: '2026-08-13T16:59:00Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP01
---

# WP01 review feedback, cycle 2

Verdict: reject and return to planned.

## Blocker

1. **Write-disable policy blocks recovery of already-persisted fixture dispatches.**

   `DispatchService.reconcile()` calls `loadContext()` at `src/services/dispatch-service.ts:159`. `loadContext()` unconditionally calls `assertFixtureDispatchEnabled()` at `src/services/dispatch-service.ts:202` before reading or resuming the persisted dispatch. With the required default/rollback posture (`daoCreateWriteEnabled=false` and `nftSeedWriteEnabled=false`), a recoverable `DAO_CREATE` or `NFT_SEED_PAYMENT_APPROVE` row is rejected as `PAYLOAD_MISMATCH` before the durable reconciler at `src/workers/dispatch-reconciler.ts:51` can inspect its worker journal or converge its terminal state.

   This contradicts Mission 18 `plan.md` restart and rollback rules: disabling writes must stop future prepares/sends while submitted or uncertain work remains reconciliation-only; rollback must preserve and reconcile existing dispatch/effect facts rather than strand or replace them. It also leaves WP01 T003's "rollback means application write shutdown, not destructive database downgrade" incomplete.

   **Required behavioral separation:**

   - A new `dispatch/send` attempt for either fixture operation must continue to fail closed unless its explicit write flag, chain cap, exact allowance policy, immutable payload, and durable same-owner `LOCAL` approval all pass.
   - Recovery of an already-persisted dispatch must not be blocked merely because future writes are disabled. The recovery path must remain bound to the same prepareId, payload hash, dispatch ref, worker journal, and persisted state.
   - This recovery exception must not create a replacement claim, sign a new transaction, broadcast/resubmit, or replay pending/ambiguous work. It may only inspect/reconcile the existing exactly-once journal/state and converge to the permitted terminal/hold result. Any missing or conflicting journal/effect remains blocked or quarantined.

   **Reproduction:** construct a valid persisted `DAO_CREATE` or `NFT_SEED_PAYMENT_APPROVE` intent plus an existing recoverable dispatch, instantiate `DispatchService` with the default-disabled fixture config, then call `service.reconcile(existingDispatch)`. The current implementation rejects from `assertFixtureDispatchEnabled()` before any existing-dispatch reconciliation. No test currently covers this; all fixture tests exercise `dispatch()`, while existing reconcile tests use `TRANSFER`.

   **Verifiable fix:** separate "may create/start a send" policy from "may reconcile an existing dispatch" integrity validation. Add tests for both fixture operations proving that disabled posture:

   1. still rejects a fresh `dispatch()` before claim/worker calls;
   2. permits reconciliation of an already-persisted eligible dispatch through the established recovery boundary;
   3. keeps claim/sign/prepare/submit/broadcast call counts at zero for submitted, signed, unknown, and ambiguous recovery cases where the contract requires reconciliation-only behavior;
   4. never creates a replacement prepare/dispatch or changes immutable identity;
   5. blocks missing/conflicting journal state without retry or replay.

## Cycle 2 checks that passed

- Cycle 1 production config wiring, dispatch/worker/poller closed sets, scanner-safe synthetic secret fixtures, and migration ledger `0009` corrections are present.
- Focused review suite: 14 files passed; 321 tests passed, 11 skipped.
- `pnpm lint`, `pnpm typecheck`, `pnpm secret:scan`, and `git diff --check` passed.
- SQLite and in-memory PostgreSQL contract coverage passed. Live PostgreSQL was not run because `GATEWAY_POSTGRES_TEST_DSN` is absent.

## Contract round-trip

- `contracts/governed-fixture-api.md`: WP01 operation identities, chain/stage placement, NFT asset/provider binding, exact allowance, dispatch closed set, and prepareId-only immutable boundary otherwise match. HTTP routes/payloads and postcondition reads are owned by WP02/WP03.
- `contracts/fixture-runner-contract.md`: WP01 default-disabled, durable `LOCAL`, caps, exact allowance, and existing-dispatch recovery boundaries are in scope. The recovery boundary fails as described above. Runner CLI/ledger/step orchestration/evidence output are orthogonal to WP01 and belong to WP04-WP06.

WP02, WP03, and WP04 depend on WP01; do not advance them from this rejected foundation until the fix is reviewed.
