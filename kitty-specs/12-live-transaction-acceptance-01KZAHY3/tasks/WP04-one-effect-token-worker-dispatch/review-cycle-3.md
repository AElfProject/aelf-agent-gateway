---
affected_files:
- path: tests/integration/domain-dispatch-exactly-once.test.ts
- path: tests/provider-contract/token-worker-dispatch.test.ts
cycle_number: 3
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: pnpm exec vitest run tests/integration/domain-dispatch-exactly-once.test.ts tests/provider-contract/token-worker-dispatch.test.ts
reviewed_at: '2026-08-06T08:19:55Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-06T08:56:48Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Review passed in cycle 4 after closing the stale cycle-3 rejection: architecture commits b77423c/99aa1ad explicitly assign cross-row Token prerequisite authorization to downstream WP03 as a release blocker; d4e6b15 proves coherent rebuilt-metadata prerequisite/proxy-issuer/recipient integrity failures before sign/submit; WP04 one-effect dispatch, journal continuity, crash recovery, exact catalog/contract boundaries, and all focused/full/coverage/static/provider/security/docs/fresh PostgreSQL release gates pass."
---

# WP04 Review Cycle 3 — Changes Requested

## Findings

**Issue 1 [P1] — The cycle-2 production prerequisite-integrity matrix is still not closed.**

Cycle 3 now dispatches and confirms real purchase/create prerequisites through `DispatchService`, `EoaWorkerProvider`, and the encrypted journal, and its valid create/issue signer-failure cases preserve the prerequisite dispatch and journal objects plus signer/submit counts (`tests/integration/domain-dispatch-exactly-once.test.ts:344-549`). That closes the positive continuity/no-replay part of cycle 2.

The required negative continuity part is still absent. The only production-boundary prerequisite rejection remaining is a different owner (`tests/integration/domain-dispatch-exactly-once.test.ts:573-575`); `tokenPrepareDriftCases` covers only quote, cap, contract, and contract-set drift (`tests/integration/domain-dispatch-exactly-once.test.ts:777-802`). There are no current cases routing wrong wallet, wrong workflow, wrong kind, wrong stage, unconfirmed status, or prerequisite txId mismatch through a production persistence/policy boundary and proving failure before signing/submission, as required by T024 and cycle-2 Issue 1.

The worker tamper table does not substitute for these cases. Its `confirmed prerequisite drift` changes an already-hashed envelope without rebuilding metadata (`tests/provider-contract/token-worker-dispatch.test.ts:399-405`), so it passes only because the outer payload hash no longer matches. Production validation currently checks prerequisite evidence as bounded/self-consistent JSON (`src/domain/token-operation.ts:532-571`) and the planner only checks that prerequisite IDs are bounded before planning (`provider-worker/providers/domain-contract-planner.ts:358-386`); those paths do not prove that the referenced persisted row has the required owner, wallet, workflow, kind, `workflowStage`, `CONFIRMED` state, and txId.

Required remediation:

1. Add table-driven black-box cases through the applicable production Token prerequisite resolver/persistence boundary for purchase → create and create → issue: wrong owner, wallet, workflow, kind, `workflowStage`, unconfirmed status, and txId mismatch.
2. For every case, invoke the real target prepare/dispatch path and assert the deterministic non-retriable integrity/prerequisite error plus `signCount === 0` and `submitCount === 0`.
3. Keep the new real prerequisite dispatch/journal continuity tests and explicitly retain immutable prerequisite dispatch row, journal record, txId, signed digest, signer count, and submit count across valid later-stage create/issue failures.
4. If this production boundary is intentionally owned by WP03, update the mission/WP acceptance ownership before re-review and move these exact cases there; do not replace them with a test-only lookup/helper or an outer-hash-only mutation.

## Verification Evidence

- Focused worker/planner/RPC/catalog suites: PASS — 4 files / 204 tests.
- Focused dispatch/failpoint suites: PASS — 2 files / 23 tests.
- Full suite: PASS — 115 files / 1,387 tests; 3 files / 18 tests skipped by existing conditions.
- Coverage: PASS — statements 86.36%, branches 80.83%, functions 91.13%, lines 86.66%; sensitive-module coverage verifier passed.
- `pnpm typecheck`, `pnpm lint`, `pnpm worker:build`, and `pnpm build`: PASS.
- Provider gates: PASS — 318 passed / 1 skipped; official provider runtime smoke passed.
- Security, secret scan, dependency audit, and API docs sync: PASS.
- Fresh isolated PostgreSQL 16 `pnpm verify:release`: PASS — all 20 stages, including PostgreSQL multi-instance/approval and 1,000-row approval load smoke. The temporary cluster was stopped and removed after the gate.

## Anti-pattern Checklist

1. Dead code — **PASS**: the expanded closed catalog, planner, router, signer, and journal paths have live production callers.
2. Synthetic-fixture test — **PASS** for the cycle-3 positive continuity cases: they invoke production `DispatchService`/worker/journal paths. The missing negative production-boundary coverage is tracked as Issue 1, not waived by fixture assertions.
3. Silent empty return — **PASS**: no new undocumented silent empty-return production path was found.
4. FR coverage — **FAIL**: FR-004, FR-009, NFR-001, and T024 still lack the required production-boundary prerequisite mismatch matrix described in Issue 1.
5. Frozen surface — **N/A**: no frozen/untouchable WP04 surface was modified; public Token route/schema contracts were unchanged.
6. Locked decision — **PASS**: no generic provider dispatcher, composite Token write helper, widened public send body, or raw-transaction RPC was introduced.
7. Shared-file ownership — **PASS**: WP04 commits touch lane-d-owned files; dependency-lane files visible in the aggregate branch diff were not changed by WP04 commits.
8. Production fragility — **PASS**: new production throws are fail-closed integrity/capability checks sanitized at the worker boundary.

## Contract Round Trip

- `contracts/token-lifecycle.openapi.yaml` — in scope for the prepareId-only send boundary; the contract remains `{ prepareId }` with `additionalProperties: false`, and WP04 did not widen it.
- `contracts/live-evidence.schema.json` — orthogonal to WP04.
- The exact ordered worker operation catalog mirrors the runtime Token SSOT and passes exact/stale/reordered catalog tests.

## Downstream Impact

WP03, WP05, and WP06 depend on WP04. Rebase those lanes after the next WP04 fix cycle before relying on updated prerequisite-integrity behavior or tests.
