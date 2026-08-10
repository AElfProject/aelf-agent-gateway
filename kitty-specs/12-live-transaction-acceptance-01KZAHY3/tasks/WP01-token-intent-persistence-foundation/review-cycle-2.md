---
affected_files:
  - path: tests/integration/repositories.test.ts
cycle_number: 2
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: pnpm exec vitest run tests/integration/repositories.test.ts
reviewed_at: '2026-08-06T05:48:37Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP01
review_artifact_override_at: "2026-08-06T06:05:02Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP01"
review_artifact_override_reason: "Review passed with artifact override: cycle 3 commit 2b90dbe resolves review-cycle-2 by proving Token approval through UnitOfWork wrong-owner rollback and correct-owner terminal persistence; all WP01-owned tests, real PostgreSQL gates, prior findings, anti-pattern checks, and exact 13-file scope pass; only the three prompt-exempt WP04 compiler diagnostics remain"
---

# WP01 Review Cycle 2 — Changes Requested

## Findings

### Issue 1 — BLOCKER: same-owner approval compatibility is still manufactured by direct intent mutation

- `tests/integration/repositories.test.ts:351`–`371` creates and terminally approves a same-owner Token approval event.
- `tests/integration/repositories.test.ts:372`–`381` then separately calls `txIntentRepository.attachApproval(...)` and `txIntentRepository.updateStatus(..., { status: "APPROVED" })` to manufacture the approved intent state.
- `tests/integration/repositories.test.ts:382`–`385` therefore asserts only the state written by that direct mutation. It does not prove that a same-owner approval event drives the existing approval/intent aggregate path to `APPROVED`.
- The repository contract already demonstrates the intended aggregate API at `tests/integration/repository-contract.test.ts:113`–`129` with `createIntentWithApproval(...)` followed by `decideApprovalAndIntent(...)`; the Token acceptance case does not use it.

This leaves T004 step 9, FR-004 coverage, and the Definition of Done statement “same-owner approval 通过真实 approval event 证明” unsatisfied. Replace the direct `attachApproval`/`updateStatus` sequence in the Token acceptance case with the existing same-owner approval aggregate/event path, and assert both the approval event and Token intent terminal states after that single decision path. The test must fail if approval-to-intent propagation is removed; it must not assign `APPROVED` directly through the intent repository.

## Cycle-1 Finding Retest

- **PASS — Recursive secret-key rejection without `tokenName` false positives.** `src/domain/domain-intent.ts:189`–`192` applies one recursive public-JSON guard before canonicalization; `src/domain/token-operation.ts:149`–`176` and `:233`–`295` reject normalized credential-shaped keys recursively while leaving `tokenName` legal. Unit, canonical-metadata, and repository-boundary adversarial tests pass, and supplied secret fixture values do not appear in errors or persisted rows.
- **PARTIAL / BLOCKER — Approval compatibility.** Exact parity is fixed: `src/domain/approval-projection.ts:18`–`63` and `:98`–`119` cover all 21 dispatch operations, and `tests/contract/approval-provider-contract.test.ts:272`–`276` locks registry/projector/tool-name equality. The real same-owner approval-to-intent path remains untested because of the direct mutation above.
- **PASS — All-five marker migration convergence and legacy preservation.** `src/db/migrate.ts:251`–`350` requires every Token marker for both SQLite tables. `tests/integration/repositories.test.ts:467`–`641` verifies rerun convergence, exact ledger state, a missing-middle-marker repair, and byte-for-byte preservation of transfer plus representative Awaken/DAO/NFT rows seeded at `:1192`–`1254`.
- **PASS — Exact ledger assertions and real PostgreSQL.** Exact `0001`–`0008` arrays are asserted in `tests/integration/repositories.test.ts:584`–`600`, `tests/integration/repository-contract.test.ts:421`–`432`, and `tests/integration/postgres-approval-delivery.test.ts:768`–`785`, `:1048`–`1060`. The mandatory real-PostgreSQL gates passed using a process-only environment value; no DSN was persisted or printed.
- **PASS — Auditable RED and production-fix commits.** Test-only commit `e819689` precedes production-fix commit `e2162dc`. The RED commit adds behavioral tests for nested credentials, Token approval projection parity, and missing-middle SQLite markers; the parent implementation lacks the recursive guard, Token projectors, and all-five marker check that make those tests pass.
- **PASS — Exact scope.** The coordination-base diff contains exactly the 13 runtime-prompt-owned files and `git diff --check` is clean. The lane's untracked `.spec-kitty/` directory is not part of the committed diff and was not modified by the reviewer.

## Verification Results

- PASS — focused command: 3 files, 31 tests.
- PASS — all eight WP01-owned test files: 8 files, 78 tests passed, 10 environment-gated tests skipped in the non-live run.
- PASS — `pnpm test:integration`: 34 files passed, 3 skipped; 361 tests passed, 17 skipped.
- PASS — `pnpm test:postgres`: 2 files, 6 tests against real PostgreSQL.
- PASS — live WP01-owned PostgreSQL approval/migration suite: 1 file, 28 tests, including the 1,000-row delivery load case.
- PASS — `pnpm secret:scan`.
- EXPECTED DOWNSTREAM DIAGNOSTIC — `pnpm typecheck`, `pnpm lint`, and `pnpm build` report exactly the three prompt-exempt WP04 union-consumer errors at `provider-worker/providers/domain-contract-planner.ts:259`, `src/services/dispatch-service.ts:504`, and `tests/provider-contract/domain-worker-planner.test.ts:1229`. No additional compiler diagnostic appears; these are genuinely downstream-owned and do not show a missing WP01 inventory/projector change.
- EXPECTED DOWNSTREAM DIAGNOSTIC — `pnpm test` and `pnpm test:coverage` each have one failing built-runtime smoke test because it executes the same `tsc` command. All 1,337 other full-suite tests pass; the failure is caused by the same three WP04 diagnostics, not a WP01-owned runtime assertion. A scoped coverage run executes all 78 WP01 tests successfully but cannot satisfy repository-global thresholds when unrelated files are intentionally omitted.
- PASS — committed diff is exactly 13 files; RED/fix order is reviewable; no push was performed.

## Anti-pattern Checklist

1. Dead code: **PASS** — the new Token policy module is imported by `src/domain/domain-intent.ts`, and its public validators have production callers.
2. Synthetic-fixture test: **FAIL** — the claimed same-owner approval compatibility result is manufactured by direct `attachApproval` and `updateStatus` calls rather than the production approval/intent aggregate path.
3. Silent empty return: **PASS** — no unexplained silent empty return or catch-and-ignore path was added; the `undefined`/`null` returns found are bounded lookup/optional-value behavior.
4. FR coverage: **FAIL** — FR-004/T004 step 9 lacks a test proving a Token approval event advances the same-owner intent without direct intent mutation.
5. Frozen surface: **PASS** — the committed diff is limited to the exact 13 owned files; frozen send/OpenAPI/worker surfaces are untouched.
6. Locked decision: **PASS** — no raw signer, provider write, arbitrary dispatcher, batch/calls, or hard-coded 2 ELF authorization path was added.
7. Shared-file ownership: **PASS** — mission task metadata assigns the 13 changed files to WP01; no other WP task claims them.
8. Production fragility: **PASS** — new validation failures are explicit fail-closed domain/schema checks; no transient-path catch-and-ignore behavior was introduced.

## Downstream Coordination

WP02, WP03, WP04, and WP05 depend on WP01. After the same-owner approval acceptance is corrected, dependent lanes should rebase. The three compiler diagnostics above remain WP04-owned and are not a reason to widen WP01 beyond its 13-file surface.
