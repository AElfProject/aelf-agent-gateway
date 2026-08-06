# WP04 Review Cycle 2 — Changes Requested

**Issue 1 [P1] — The later-stage failure tests still do not prove that a real confirmed prerequisite is never replayed.**

`tests/integration/domain-dispatch-exactly-once.test.ts:477-496` makes the supposed later-stage failure occur inside `DomainIntentService.prepare` by changing the create contract. No target intent is persisted or approved, and the worker/dispatch path is never entered. The test therefore proves only that invalid metadata is rejected before dispatch; it does not exercise a failure of a valid later stage while preserving the earlier confirmed effect. The crash fixture has the same blind spot: `tests/failpoint/dispatch-crash-matrix.test.ts:779-843` directly changes the prerequisite intent to `CONFIRMED`, and `:313-318` asserts that this prerequisite has no dispatch row. A prerequisite that was never dispatched cannot demonstrate non-replay. There is also no failing issue-stage case after a real confirmed create.

The prerequisite integrity checks at `tests/integration/domain-dispatch-exactly-once.test.ts:676-695` are implemented by a test-only helper rather than a production persistence/policy path, and the helper checks owner, wallet, kind, workflow, status, and txId but omits `workflowStage`. This leaves the explicitly required same-owner/same-workflow/same-kind/same-stage round trip only partially covered.

Required change: dispatch and durably record the representative purchase/create prerequisites through the production `DispatchService`/worker/journal path before confirming them. Then persist and approve valid create and issue targets, inject a later-stage planner/signer/submit failure, and prove the prerequisite dispatch row, journal identity, signer count, submit count, txId, and signed digest remain unchanged. Exercise both purchase -> create and create -> issue continuity. Make the prerequisite check assert the expected stage explicitly and route wrong-owner, wrong-wallet, wrong-workflow, wrong-kind, wrong-stage, unconfirmed, and txId-mismatch cases through the applicable production persistence/policy boundary.

**Issue 2 [P1] — The required deterministic fail-before-sign/submit tamper matrix remains incomplete.**

`tests/provider-contract/token-worker-dispatch.test.ts:305-415` covers 13 mutations through `EoaWorkerProvider`, but it has no changed valid operation/domain-kind case and no payload-hash case. Those cases are explicitly required by T023 and the cycle-1 remediation. The payload-hash assertion at `:132-134`, missing/extra-contract assertions at `:111-130`, and mutable-method/widened-effect assertions at `:150-180` run only the planner or metadata builder; they do not execute the common signer boundary or assert `signCount === 0` and `submitCount === 0`. Only the narrower table at `:257-296` supplies those counters. In addition, the table mutates already-hashed metadata without rebuilding it, so quote/cap/prerequisite/proxy cases can all pass for the same generic hash-mismatch reason rather than proving the individual binding where a coherent canonical input should be rejected.

Required change: consolidate every required negative into a table-driven fail-before-sign harness. Include changed operation/domain kind, chain, stage, workflow ID, summary, stale snapshot, payload hash, missing/extra/changed contracts, quote, cap, spender/amount, prerequisite reference, proxy issuer/hash/target/inner method, recipient/symbol/amount, and forbidden/widened fields. For each case assert the sanitized deterministic error (`DISPATCH_INTEGRITY_ERROR`, non-retriable) and zero signer/submit calls. Keep post-approval envelope tampering tests, and add coherent rebuilt-metadata cases for field-specific invariants so those checks are not masked solely by the outer payload hash.

## Verification Evidence

- Exact focused suites: PASS — 4 files / 196 tests and 2 files / 23 tests.
- Full suite: PASS — 115 files / 1,379 tests; 3 files / 18 tests skipped by existing conditions.
- Coverage: PASS — statements 86.35%, branches 80.81%, functions 91.13%, lines 86.65%; coverage policy verifier passed.
- Fresh Mission-owned PostgreSQL 16 release gate: PASS — repository/multi-instance dispatch 6 tests, multi-instance approval 1 test, approval delivery/load 28 tests; 1,000-row load reported zero duplicates and zero unauthorized claims.
- Shared-test contamination was reproduced and not accepted: immediately reusing the same database made `postgres-multi-instance-approval.test.ts:83` observe `createCalls === 5` instead of `1`. The exact Mission-owned database was recreated empty and the mandatory gate then passed. This is a non-WP04 test-isolation observation, not evidence used to waive a gate.
- `pnpm typecheck`, `pnpm lint`, `pnpm worker:build`, `pnpm build`, `pnpm test:provider`, `pnpm test:security`, `pnpm secret:scan`, `pnpm audit:dependencies`, and `pnpm docs:api:check`: PASS.
- The two prompt-form `pnpm test -- <files>` commands expanded to the full suite under this package script and timed out the built-runtime smoke while run concurrently; the true full suite passed when rerun alone, and the exact focused files passed via `pnpm exec vitest run`.

## Anti-pattern Checklist

1. Dead code — **PASS**: new worker catalog/planner surfaces have production callers in the journal, RPC supervisor/router, and EOA signer path.
2. Synthetic-fixture test — **FAIL**: Issue 1's test-only prerequisite checker and directly confirmed/no-dispatch prerequisite do not exercise the claimed production continuity behavior.
3. Silent empty return — **PASS**: no new silent empty-return path was found in WP04 production changes.
4. FR coverage — **FAIL**: FR-004/FR-009/NFR-001 failure-path continuity and T023's full tamper matrix are not completely exercised; see Issues 1 and 2.
5. Frozen surface — **N/A**: no frozen/untouchable file is identified for WP04, and no public Token route/schema was changed.
6. Locked decision — **PASS**: no provider-native dispatcher, composite Token write helper, raw transaction RPC, or widened public send body was introduced.
7. Shared-file ownership — **PASS**: all WP04 commit files are assigned to lane-d in `lanes.json`; dependency-lane files in the branch diff were not changed by WP04 commits.
8. Production fragility — **PASS**: new production throws are documented fail-closed integrity/capability checks and are sanitized at the worker boundary.

## Contract Round Trip

- `contracts/token-lifecycle.openapi.yaml` — in scope for the prepareId-only send boundary; WP04 does not modify routes/schemas, and internal worker RPC remains separate and exact-key parsed.
- `contracts/live-evidence.schema.json` — orthogonal to WP04.
- The exact ordered worker operation catalog mirrors the runtime Token SSOT and now passes stale/reordered catalog tests.

WP03 and WP06 depend on WP04 and must rebase after the next WP04 fix cycle.
