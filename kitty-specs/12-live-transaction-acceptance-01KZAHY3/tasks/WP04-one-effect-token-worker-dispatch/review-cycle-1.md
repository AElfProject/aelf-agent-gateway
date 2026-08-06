---
affected_files:
- provider-worker/providers/domain-contract-planner.ts
- tests/provider-contract/token-worker-dispatch.test.ts
- tests/unit/provider-worker-contract.test.ts
- tests/integration/domain-dispatch-exactly-once.test.ts
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: pnpm exec vitest run tests/unit/provider-worker-contract.test.ts
reviewed_at: '2026-08-06T06:48:40Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP04
---

**Issue 1 [P1] — The worker incorrectly makes the optional ELF allowance prerequisite mandatory.**

`provider-worker/providers/domain-contract-planner.ts:338-342` rejects `TOKEN_SEED_PURCHASE` whenever `paymentApprovalPrepareId` is `null`, and `tests/provider-contract/token-worker-dispatch.test.ts:137-145` codifies that rejection. This conflicts with the canonical WP01 payload (`src/domain/token-operation.ts:101` and `:419-420` explicitly permit `null`) and the locked lifecycle decision in `plan.md:70-73` and `:108-115`: the ELF approval intent is generated only when allowance is insufficient. The independent human-approved Token cap is represented by the purchase intent's quote/cap and approval boundary; it is not the same thing as an always-required on-chain allowance transaction. As written, an account with sufficient reviewed allowance cannot execute the valid one-effect `Buy` path and may be forced into an unnecessary extra approval effect.

Required change: align the planner with the canonical optional prerequisite semantics. Validate a non-null `paymentApprovalPrepareId` exactly when present, while retaining the immutable quote, cap, contract-set, payload-hash, and same-owner approval bindings. If stronger immutable allowance evidence is required for the null case, coordinate that typed shape with WP01 instead of treating absence as proof of an unapproved Token budget. Replace the current false-negative test with positive coverage for the sufficient-allowance/null path and negative coverage for genuinely missing or unapproved Token-cap evidence.

**Issue 2 [P1] — WP04 leaves the exact closed worker catalog regression suite red.**

`src/adapters/provider-worker-contract.ts:30-52` correctly appends the five Token operations, but `tests/unit/provider-worker-contract.test.ts:293-310` still asserts the pre-WP04 catalog. Both `pnpm test` and `pnpm test:coverage` fail only on this assertion (`1 failed, 1365 passed, 18 skipped`). This is a direct WP04 ownership gap: T019 and the Definition of Done require the complete deterministic ordered capability set and all exact-catalog/full gates green. The fact that this pre-existing invariant test is outside the initial `owned_files` map does not make it downstream-owned; the review policy permits a small, justified cross-map test update when a WP changes the governed surface.

Required change: update the exact ordered expectation to include all five Token worker operations and retain stale/reordered-list rejection coverage. Record the small out-of-map test crossing in the implementation/review note, then rerun the focused unit test, full suite, and coverage gate.

**Issue 3 [P1] — Required prerequisite-continuity and adversarial immutable-binding tests are missing.**

`tests/integration/domain-dispatch-exactly-once.test.ts:237-261` independently prepares and approves four Token intents, while its fixtures use string-only “confirmed” references at `:339-342`, `:414`, and `:463-470`; no real prerequisite intent is persisted and confirmed through the WP01 APIs. Consequently the suite does not exercise T024's wrong-prerequisite, unconfirmed-prerequisite, same-owner/same-workflow prerequisite, changed cap/quote/contract-set/payload, or “later-stage failure never resends an earlier confirmed prerequisite” requirements. The focused planner negatives at `tests/provider-contract/token-worker-dispatch.test.ts:111-178` cover missing/extra contracts, payload-hash drift, three mutable-field cases, and null payment binding, but omit the explicitly required chain, stage, workflow ID, summary, stale snapshot, quote, spender/amount, proxy issuer/hash, recipient, and prerequisite tamper matrix with zero signer/submit assertions.

Required change: persist and confirm representative prerequisite intents with the WP01 UnitOfWork APIs, bind target intents to those exact same-owner/same-workflow records, and assert wrong-owner/wrong-kind/unconfirmed/drifted evidence fails before signing. Add a later-target failure case proving the confirmed prerequisite is not dispatched again. Complete the table-driven planner tamper matrix and assert deterministic sanitized errors plus `signCount === 0` and `submitCount === 0` for every negative case.

Verification evidence:

- `pnpm exec vitest run tests/provider-contract/token-worker-dispatch.test.ts tests/provider-contract/domain-worker-planner.test.ts tests/provider-contract/provider-worker-rpc.test.ts` — PASS, 111 tests.
- `pnpm exec vitest run tests/integration/domain-dispatch-exactly-once.test.ts tests/failpoint/dispatch-crash-matrix.test.ts` — PASS, 23 tests.
- `pnpm exec vitest run tests/unit/provider-worker-contract.test.ts` — FAIL, stale exact operation catalog at line 293.
- `pnpm test` — FAIL, 1 failed / 1365 passed / 18 skipped; same stale catalog assertion only.
- `pnpm test:coverage` — FAIL; same stale catalog assertion only.
- `pnpm typecheck`, `pnpm lint`, `pnpm worker:build`, `pnpm build`, `pnpm secret:scan` — PASS.
- `pnpm test:provider` — PASS, 297 passed / 1 skipped.
- `pnpm test:security`, `pnpm audit:dependencies`, `pnpm docs:api:check` — PASS.

