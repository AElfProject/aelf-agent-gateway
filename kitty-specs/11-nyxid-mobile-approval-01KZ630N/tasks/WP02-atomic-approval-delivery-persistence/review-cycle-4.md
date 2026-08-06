---
affected_files:
- tests/integration/approval-atomicity.test.ts
- tests/integration/postgres-approval-delivery.test.ts
cycle_number: 4
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/integration/approval-atomicity.test.ts tests/integration/postgres-approval-delivery.test.ts
reviewed_at: '2026-08-05T16:22:01Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP02
---

# WP02 Cycle-4 Independent Re-review

**Verdict**: REJECT — move WP02 from `in_review` to `planned`.

**Scope reviewed independently**: final lane-b diff at `25269da`, including remediation commits `01dba05` and `944687f`, against the WP, spec, plan, data model, frozen NyxID adapter contract, cycle-3 canonical review, and ownership metadata commit `5470151`.

## Blocking findings

### 1. The persisted projection-drift regression test is vacuous

`tests/integration/approval-atomicity.test.ts:685-701` corrupts `projection_json`, then calls the local approval endpoint through `decide()` at `tests/integration/approval-atomicity.test.ts:1188-1198` and asserts only that the response is not HTTP 200. That request reaches `ApprovalService.decideAelfApproval` and `GatewayUnitOfWork.decideApprovalAndIntent`, which rejects every `provider=NYXID` approval at `src/db/unit-of-work.ts:293-295` before loading or validating the delivery row. The test therefore stays green if persisted projection validation in `assertPersistedExternalDeliveryBinding` is removed.

Independent runtime reproduction through `createIntentWithApproval` confirmed that the current implementation does fail closed for a distinct-generated-ID retry after persisted `projection_json` drift. The implementation behavior is presently correct, but the durable regression evidence required by DIRECTIVE_041 and the cycle-3 security closure is absent. There is also no equivalent direct Postgres retry/projection-drift case.

**Remediation**: replace the broad local-endpoint assertion with direct SQLite and real-Postgres tests that: create a NYXID aggregate, corrupt persisted canonical projection material, retry the same idempotency key with distinct generated intent/approval/delivery IDs, assert `ATOMIC_STATE_CONFLICT`, and assert the persisted approval/intent remain pending. The test must fail if `assertPersistedExternalDeliveryBinding` or canonical projection validation is removed.

### 2. The cycle-3 Postgres omitted-provider channel matrix is incomplete

Cycle 3 required omitted-provider tests for every historical channel value on both SQLite and Postgres. SQLite covers omitted provider for `NYXID`, `LOCAL`, and `MOBILE` at `tests/integration/approval-atomicity.test.ts:370-419`. Postgres covers omitted `provider` only for `channel=NYXID`, plus explicit `provider=LOCAL` precedence over `channel=NYXID`, at `tests/integration/postgres-approval-delivery.test.ts:94-138`; it has no omitted-provider Postgres cases for `LOCAL` or `MOBILE`.

The shared `resolveApprovalProvider` implementation is correctly used by the UoW and both repositories, and the observed Postgres cases pass. However, the exact cross-backend historical compatibility matrix requested by the canonical cycle-3 blocker is not durably verified.

**Remediation**: extend the Postgres integration case to cover omitted `provider` with `channel=LOCAL`, `MOBILE`, and `NYXID`, asserting persisted provider, delivery presence/absence, and explicit-provider precedence. Run it under `GATEWAY_REQUIRE_POSTGRES_TESTS=true`.

## Cycle-3 blocker verification

1. **Provider normalization / precedence**: implementation PASS; required Postgres historical-channel regression matrix FAIL as described in Finding 2. `resolveApprovalProvider` is shared by SQLite UoW/repository and Postgres repository; explicit provider wins.
2. **Distinct generated-ID retry / forged persisted evidence**: generated-ID winner rebinding PASS; forged persisted authorization hash PASS on SQLite and real Postgres; manual generated-ID projection-drift reproduction PASS fail-closed; durable projection-drift test FAIL as described in Finding 1.
3. **Immutable Postgres migration repair / provider CHECK parity**: PASS. New `0006_m11_approval_provider_convergence` and `0007_m11_external_approval_constraint_convergence` converge schemas already ledgered through `0005`, preserve historical V031 statements, backfill provider, restore default/not-null, and enforce `LOCAL | NYXID` CHECK parity. Real-Postgres raw provider CHECK rejects `BROKEN`.
4. **SQLite ledger repeatability / `applied_at` stability**: PASS. The suite compares complete ordered ledger rows before/after repeated migration; IDs and `applied_at` remain unchanged.
5. **Sensitive repository coverage**: PASS — lines 100% (93/93), branches 90.51% (105/116), functions 100%, statements 97.45%.
6. **Mandatory real Postgres failpoint matrix**: PASS — 17/17 tests with `GATEWAY_REQUIRE_POSTGRES_TESTS=true`; create and terminal failpoint matrices use separate mutation and observation clients.

## Verification evidence

- Real Postgres WP02 suite: PASS — 1 file, 17 tests; mandatory flag enabled; Unix socket used.
- Focused SQLite/repository contract: PASS — 3 files, 54 passed, 1 skipped.
- Full tests: PASS — 105 files passed, 2 skipped; 1029 tests passed, 15 skipped.
- Full coverage: PASS — lines 86.54%, branches 80.56%, functions 92.62%, statements 86.40%; configured global thresholds pass.
- Typecheck: PASS.
- Lint: PASS.
- Build: PASS.
- Secret scan: PASS — no forbidden fields or secret-looking values.
- Dependency audit: PASS — two policy-approved existing findings, no policy violation.
- Diff ownership: PASS at implementation handoff — all 12 changed files are covered by WP02 ownership after `5470151`. Review claim commit `8fe264b` removed the added `repository-contract.test.ts` ownership line while changing review metadata; this is a Spec Kitty review-surface metadata anomaly, not an implementation-lane edit.
- Contract round-trip: behavior PASS for subject/provider/hash/error/secret rules; approval remains blocked by the missing anti-vacuous projection-drift regression evidence.
- No push was performed; lane branch has no upstream shown.

## Anti-pattern checklist

1. Dead code: PASS — new domain/repository factories and validation helpers have production callers.
2. Synthetic/vacuous fixture: **FAIL** — Finding 1 does not exercise the claimed persisted projection-validation path.
3. Silent empty return: PASS — no undocumented silent empty-return path found in the WP diff.
4. FR coverage: **FAIL** — the projection-drift security behavior lacks durable direct SQLite/Postgres retry coverage; the Postgres omitted-provider historical matrix is incomplete.
5. Frozen surface: PASS — no mission contract/spec/plan file was changed by the lane implementation.
6. Locked decision: PASS — inspected implementation remains fail-closed and does not contradict a frozen `MUST NOT` rule.
7. Shared-file ownership: PASS with `5470151`; note the review claim metadata anomaly above.
8. Production fragility: PASS — fail-loud raises are persistence invariant/CAS boundaries, not transient request-handler bare raises.

## Downstream impact

WP04 depends on WP02. After remediation, WP04 must rebase onto the corrected WP02 review state. No production fix is requested by this review; the required changes are durable, anti-vacuous regression coverage and completion of the Postgres provider matrix.
