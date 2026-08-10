---
affected_files: []
cycle_number: 2
mission_slug: 16-truthful-live-blocker-classification-01KZPVDB
reproduction_command:
reviewed_at: '2026-08-10T23:19:31Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
review_artifact_override_at: "2026-08-10T23:52:56Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP01"
review_artifact_override_reason: "Arbiter approval: independent cycle-3 Reviewer Renata found no blockers and approved acea0f2 after 201 focused, 2091 full, static/build/security gates, contract round-trip, and three deletion-sensitive mutations. Override is limited to the stale latest cycle-2 rejected artifact because the generated cycle-3 approve prompt provides no approved-artifact writer."
---

# WP01 Review Cycle 2

## Verdict

REJECTED - a production revalidation defect still occurs after write-capable state changes, and the new closed defect contract lacks an exact mirror assertion.

## Finding R1 - Revalidation DEFECT occurs after reservation and domain enable

**Severity**: P0 / CRITICAL  
**Requirements**: FR-001, FR-003, C-003; contract execution invariant  
**Locations**: `scripts/live-acceptance.ts:2395`, `scripts/live-acceptance.ts:2410`, `scripts/live-acceptance.ts:2434`, `tests/ops/live-acceptance-production-composition.test.ts:131`

The cycle-2 production-composition test injects `DEFECT` on the first `readCaseGate()` call, so the new fixed `LiveAcceptanceError` fires before side effects. It does not cover the same production readiness service returning typed `READY` initially and `DEFECT` during `freshWriteStageDecision()` revalidation.

An independent temporary behavioral variant made `CORE-01` return complete typed READY facts on the first read and throw the private-looking sentinel on the second read. The run stopped with `EXCEPTION`, but observed `reservationWrites=4`, `domainEnableCalls=1`, and a persisted `reservation-core-01`; prepare, approval, sign, send, and broadcast remained zero. The ledger nevertheless reported `rollbackVerified=true`. This violates `contracts/truthful-blocker-classification.md:29` and the plan invariant that initial or revalidation defects fail closed before reservation and domain enable.

### Required Fix

1. Add a black-box production-composition case whose first readiness read is typed `READY` and whose next production revalidation returns `DEFECT`.
2. Ensure that path performs zero reservation and zero domain-enable calls, as well as zero prepare, approval, sign, send, and broadcast calls. A stopped ledger must not retain a reservation or claim rollback verification while one remains.
3. Keep the fixed exception bounded: do not attach/interpolate the raw cause or private trace, and do not convert `DEFECT` to `BLOCKED_EXTERNAL/ENDPOINT`.
4. Re-run the initial and revalidation deletion mutations; deleting either fail-closed guard must fail its corresponding behavioral test.

## Finding R2 - Closed defect code and field shape have no exact contract mirror

**Severity**: P1 / BLOCKER  
**Requirements**: contract round-trip SSOT; T002 closed outcome  
**Locations**: `src/domain/live-case-readiness.ts:41`, `tests/unit/live-case-readiness-service.test.ts:1`, `contracts/truthful-blocker-classification.md:5`

`LIVE_CASE_DEFECT_CODES` is introduced as the runtime closed tuple, but no test imports it or asserts byte-for-byte equality with the contract's exact singleton set `['READ_FACT_UNAVAILABLE']`. The current assertions use `objectContaining`, so widening the tuple or adding fields such as `nextAction`/`cause` would not make the contract test fail. This misses the mandatory closed-set round-trip guard.

### Required Fix

1. Add an exact assertion mirroring `LIVE_CASE_DEFECT_CODES` to `['READ_FACT_UNAVAILABLE']`.
2. Assert the runtime `DEFECT` key set is exactly `status`, `defectCode`, and `traceId`; retain the UUID bound and raw-cause negative assertions.
3. Keep `BLOCKED_EXTERNAL` exact with both `prerequisiteCode` and `nextAction`, and keep `DEFECT` free of either field.

## Independent Verification

- Focused readiness + production-composition + runner: 3 files, 199 tests passed.
- Full suite: 130 files, 2089 tests passed, 19 skipped.
- Typecheck and build: passed.
- Architectural: 2/2 passed.
- Security: 91/91 passed; secret-health 2/2 passed; secret scan passed.
- Dependency audit: two existing approved findings, policy-compliant.
- Cycle-2 deletion mutation: replacing the fixed throw with the prior `return evaluation.result` made the new test fail with actual `COMPLETE/0` instead of `STOPPED/1`.
- Cycle-1 catch mutation: restoring `blocked('ENDPOINT')` made all 14 reader-failure rows fail with actual `BLOCKED_EXTERNAL/ENDPOINT`.
- All temporary code/test mutations were restored and verified by SHA-256 and an empty tracked diff.

## Anti-Pattern Checklist

| Check | Result | Note |
|---|---|---|
| 1. Dead code | PASS | The result union and service path have production callers. |
| 2. Synthetic-fixture test | PASS | The 14-row test invokes the real service registry; the production test invokes composition and runner boundaries. |
| 3. Silent empty return | PASS | No new silent empty return was added. |
| 4. FR coverage | PASS | FR-001 and FR-003 have behavioral assertions through the service boundary. |
| 5. Frozen surface | PASS | No spec/contract-declared frozen surface changed. |
| 6. Locked decision | FAIL | Revalidation `DEFECT` occurs after reservation/domain enable, contradicting the explicit MUST fail-closed invariant. |
| 7. Shared-file ownership | PASS | The cycle-1 feedback and activity log explicitly coordinate the temporary WP01 integration edit on WP02-owned files. |
| 8. Production fragility | PASS | The fixed throw has a documented fail-loud safety rationale and contains no raw cause; the blocker is its late revalidation timing. |

## Downstream Coordination

WP02 depends on WP01 and owns `scripts/live-acceptance.ts` plus the production-composition test. Rebase or regenerate WP02's dependency base only after WP01 is corrected and approved.
