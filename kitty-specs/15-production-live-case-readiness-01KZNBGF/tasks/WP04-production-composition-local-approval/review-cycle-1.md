---
affected_files:
- scripts/live-acceptance.ts
- tests/ops/live-acceptance-production-composition.test.ts
- tests/ops/live-acceptance-runner.test.ts
cycle_number: 1
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command: pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts
reviewed_at: '2026-08-10T13:10:53Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-10T14:30:12Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Cycle-2 arbiter override of historical review-cycle-1 rejection: fix 6148795 closes both blockers. Durable reservation is persisted before setDomain(true); reservation persistence failure enables zero domains; activation/configuration/fresh revalidation failures release the original reservation and safe-close. Default exact-fourteen composition now traverses authenticated buildApp Gateway routes for CORE balances/contract view, Awaken pair/quote, DAO list/detail/context, NFT collection/item/market/quote, TOKEN-01 quote and TOKEN-04 contract view; TOKEN-02/03 remain pre-prepare blocked. Independent deletion of Awaken quote reader changed READY to CASE_IDENTITY and failed the black-box exact-fourteen test; ack enforcement and both rollback boundaries also failed their behavior tests when deleted, all restored green. Focused 175/175; full 2051 passed/19 skipped; contract 62/62; architecture 2/2; security 84/84 plus secret integration 2/2; typecheck, lint, build, docs API, dependency audit, secret scan, diff ownership passed. LOCAL POST+GET same-owner immutable binding, prepareId-only send, post-prepare revalidation, duplicate one sign/broadcast/effect, Mobile zero verified. No live endpoint, chain write, real approval, push, or merge."
---

# WP04 Review Cycle 1

Verdict: REJECTED

## Blocking Findings

### 1. Production defaults publish static provider blockers instead of reading current typed facts

**Severity**: BLOCKER  
**Acceptance mapping**: FR-005, FR-007, FR-009, NFR-001, T017, T018, Definition of Done, locked-decision and synthetic-fixture gates.

`createProductionLiveCaseReadinessService()` only performs real Gateway reads for `CORE-01` and `TOKEN-01`. Its Awaken, DAO, NFT, `CORE-02`, and `TOKEN-04` readers manufacture constant false/zero facts. In particular, `AWAKEN-01` sets `endpointReady: false` without calling the configured `/defi/awaken/pairs` or `/defi/awaken/quotes` boundaries, while the mission records those production reads as working. The default-catalog test then locks in `ENDPOINT` for Awaken and static DAO/NFT prerequisites even when the same test supplies enabled providers and valid contract configuration.

This is typed in shape but not truthful or fresh in behavior. It can republish a reproducible provider capability as unavailable and does not verify current chain, contracts, rights, fixtures, balances, allowances, or fees before prepare as FR-007 requires. The injected-service catalog test is not evidence for the default production path because it replaces the complete readiness service with a synthetic evaluator.

**Required remediation**:

1. Construct the default fourteen-case readers from the existing production Gateway boundaries and the same app/runtime configuration. Use authenticated `app.inject` calls through the existing `/defi/awaken/pairs`, `/defi/awaken/quotes`, `/dao/network/proposals...`, `/nfts/...`, balance, contract-view, and other owner-scoped read surfaces as applicable; do not read provider SDK objects or repositories directly.
2. Return a specific blocker only after a real bounded read proves that exact prerequisite is missing. Provider failures must remain bounded and must not expose URLs, auth, raw payload, stack, IDs, or private paths.
3. Replace the default-catalog expectations that assert manufactured constants with route-backed fixtures for every case. Prove each case invokes its own production reader and add at least one READY and one case-specific blocker path wherever the reviewed prerequisites permit it. Deleting a reader call must fail the test.
4. Keep `TOKEN-02`/`TOKEN-03` hard-blocked before prepare and keep `TOKEN-01` read-only/UNAPPROVED; these exclusions do not justify static facts for the other cases.

### 2. The runner enables a write domain before durably reserving its budget

**Severity**: BLOCKER  
**Acceptance mapping**: C-003, FR-007, FR-009, NFR-005, T020 steps 2-4, WP04 objective and safety envelope.

In `runLiveAcceptance()`, `switchDomain()` executes before `reserveNormalBudget()`/`reserveTokenBudget()` is persisted. The required sequence is initial READY -> durable reserve -> enable exactly one domain -> immediate typed revalidation. The current order opens write capability while the ledger still has no reservation; if reservation calculation or persistence fails, cleanup is attempted, but the no-unreserved-write-window invariant has already been violated.

**Required remediation**:

1. Calculate and persist the exact normal/token reservation immediately after the initial READY result and before calling `setDomain(..., true)`.
2. Enable exactly one domain only after the reservation commit succeeds, then read configuration and rerun the typed gate before prepare.
3. If activation, configuration verification, or fresh revalidation blocks/fails, release the original reservation as appropriate, persist the exact case prerequisite/stop state, and safe-close with zero prepare/approval/send.
4. Add an order-sensitive production/runner test that records `save` and `setDomain` events and fails if enable precedes reservation persistence. Cover reservation persistence failure with zero domain-enable call, not merely eventual rollback.

## Verified Non-Blocking Surfaces

- Authenticated same-owner LOCAL approval uses the real POST and GET route, requires both acknowledgements, and verifies approval/prepare/provider/status/expiry/preview binding before send.
- Dispatch receives exactly `{prepareId}`; duplicate observation remains one prepare-dispatch/submit-dispatch/effect.
- Post-domain, post-prepare, and post-approval revalidation plus main and emergency rollback boundaries are deletion-sensitive.
- No Mobile request, real endpoint, real chain write, push, or merge occurred during review.

## Anti-Pattern Checklist

1. Dead code: PASS - the new app seam and runtime composition have production callers.
2. Synthetic-fixture test: FAIL - the injected fourteen-case evaluator and static default readers do not prove the production provider paths required by FR-005/FR-007.
3. Silent empty return: PASS - reviewed optional quote/hash returns are explicit fail-closed domain outcomes.
4. FR coverage: FAIL - FR-007 is not behaviorally covered for default Awaken/DAO/NFT/CORE-02/TOKEN-04 readers.
5. Frozen surface: PASS - only declared owned files changed.
6. Locked decision: FAIL - write enable occurs before durable reservation and default Awaken truth contradicts the mission's confirmed provider capability.
7. Shared-file ownership: PASS - the implementation commit is confined to WP04-owned files.
8. Production fragility: PASS - new fail-loud throws are bounded invariant failures; no bare transient-race raise was added.

## Verification Evidence

- Focused runtime/composition/integration/security: 171/171 passed.
- Contract: 62/62 passed; architecture: 2/2 passed; security: 84/84 plus secret integration 2/2 passed.
- Typecheck, build, API docs check, dependency policy, secret scan, and diff check passed.
- Approval-ack deletion mutation failed the negative approval test; after restoration it passed.
- Removing both the normal rollback call and outer emergency rollback failed the persistence-fault rollback test; after restoration it passed.

After remediation, rerun the focused suite and all static/contract/security gates. Also rerun the full suite and isolated mutations for route-backed reader deletion, reserve-before-enable ordering, approval acknowledgement, and outer rollback before requesting cycle-2 review.
