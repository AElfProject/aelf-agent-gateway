---
affected_files: []
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T04:54:02Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 1 — Changes Requested

## Findings

### Issue 1 — BLOCKER: nested secret-shaped Token metadata is accepted and persistable

- `src/domain/token-operation.ts:493`–`504` validates `externalInfo.value` only as a bounded string map; it does not reject credential-shaped keys.
- `src/domain/domain-intent.ts:78`–`97` omits exact sensitive keys such as `token`, `authToken`/`accessToken`, `credential`, and `journal` from the recursive forbidden-key policy.
- Independent probes demonstrated both affected surfaces:
  - direct `assertTokenOperationPayload("TOKEN_CREATE", ...)` accepted `externalInfo.value.privateKey` (`ACCEPTED_NESTED_SECRET_KEY`);
  - the complete `buildDomainIntentMetadata(...)` path accepted and included `externalInfo.value.token` in `domainPayloadJson` (`PERSISTABLE_NESTED_TOKEN_KEY`).

This violates the WP safety-negative matrix, the plan constraint that credentials remain outside persistence, and the DoD secret/provider-payload boundary. Reuse one recursive secret-key policy in the standalone Token validator and canonical metadata path. Reject exact normalized credential keys without rejecting legitimate names such as `tokenName`. Add nested adversarial tests through both validator and repository creation paths, and assert the supplied value never reaches persisted JSON or error output.

### Issue 2 — BLOCKER: WP01 breaks the closed operation/type contracts and required quality gates

- `src/db/schema.ts:6`–`23` widens the authoritative domain/dispatch inventory, but the existing approval registry remains narrower. `tests/contract/approval-provider-contract.test.ts:158`–`162` proves `governedApprovalOperations`, `approvalProjectors`, and `toolNameByGovernedOperation` no longer equal `txDispatchOperations`.
- `tests/integration/repositories.test.ts:350`–`365` moves a Token intent directly to `APPROVED` and creates a dispatch without a Token approval event, so it does not prove FR-004 same-owner approval compatibility.
- `pnpm typecheck`, `pnpm lint`, and `pnpm build` fail at `provider-worker/providers/domain-contract-planner.ts:259`, `src/services/dispatch-service.ts:504`, and `tests/provider-contract/domain-worker-planner.test.ts:1229` after the union expansion.
- `pnpm test` and `pnpm test:coverage` each fail 6 tests: approval inventory parity, the old 12-operation schema assertion, three exact migration-ledger assertions, and the build-smoke test derived from the typecheck failure.

The planner/parser type errors are genuinely owned by downstream WP04: WP04 explicitly owns `src/adapters/provider-worker-contract.ts`, `provider-worker/providers/domain-contract-planner.ts`, and `tests/provider-contract/domain-worker-planner.test.ts` and requires consuming WP01's Token kinds. That ownership does not make WP01 approvable: WP01 explicitly requires typecheck, build, lint, full suite, coverage, and compatibility gates to be green, while approval-registry and ledger regressions are not all assigned to WP04. Coordinate task ownership or land the closed-contract updates atomically so the WP01 review branch is green. Add a Token approval persistence assertion instead of directly assigning `APPROVED`.

### Issue 3 — BLOCKER: migration convergence is not exact enough and acceptance coverage is incomplete

- `src/db/migrate.ts:254`–`258` and `:293`–`300` treat a SQLite table as current when only the first and last Token markers are present. A drifted check missing any middle Token operation is accepted as current and can receive ledger `0008` without exact convergence.
- `tests/integration/repositories.test.ts:381`–`495` migrates one legacy `TRANSFER` graph only; `readMission11Rows` at `:939`–`946` contains no Awaken, DAO, or NFT intent/dispatch rows. This does not satisfy T005's explicit legacy transfer + Awaken + DAO + NFT preservation matrix or prove every Token operation can be written after an actual upgrade.
- Existing exact ledger tests remain stale at `tests/integration/repository-contract.test.ts:421`–`432` and `tests/integration/postgres-approval-delivery.test.ts:768`–`784`, `:1042`–`1058`.
- `pnpm test:postgres` failed closed because `GATEWAY_POSTGRES_TEST_DSN` was absent, so there is no independent real-PostgreSQL evidence for V034 atomic migration, rerun, row preservation, or ledger convergence.

Detect the complete expected operation/check/index shape before the SQLite no-op path and add a missing-middle-marker drift case. Expand legacy fixtures to preserve representative transfer, Awaken, DAO, NFT, approval, delivery, dispatch, audit, idempotency, and ledger rows; then write all five Token operations after upgrade and rerun bootstrap. Synchronize all exact ledger assertions with `0008`, and provide a green mandatory real-PostgreSQL run with the DSN supplied only through the secret environment.

### Issue 4 — MAJOR: required RED evidence is not reviewable

The branch has one WP01 implementation commit (`25c45f1`) containing tests and production code together, and neither the commit history nor WP activity contains the required RED evidence for policy, canonical metadata, and migration failures. Record reproducible RED causes mapped to T002–T005 before the next review; do not manufacture history, but provide auditable command/result evidence showing failures were behavioral rather than fixture/import/environment errors.

## Verification Results

- PASS — focused suite: 3 files, 27 tests.
- PASS — `pnpm secret:scan` (source scan only; it did not exercise runtime nested keys).
- FAIL — `pnpm typecheck`, `pnpm lint`, `pnpm build`: same three operation-union errors.
- FAIL — `pnpm test`: 109 files passed, 5 failed, 3 skipped; 1327 tests passed, 6 failed, 18 skipped.
- FAIL — `pnpm test:integration`: 32 files passed, 2 failed, 3 skipped; 356 tests passed, 3 failed, 17 skipped.
- FAIL — `pnpm test:coverage`: same 6 failures as the full suite.
- FAIL CLOSED / NOT VERIFIED — `pnpm test:postgres`: mandatory DSN absent; 1 suite failed and 1 skipped.
- PASS — committed diff contains exactly the seven WP01 owned files, `git diff --check` is clean, one English git-cz/Emoji implementation commit exists, and no push/upstream evidence was observed.

## Anti-pattern Checklist

1. Dead code: **PASS** — `src/domain/token-operation.ts` is imported by `src/domain/domain-intent.ts`, and all three public runtime validators have production callers.
2. Synthetic-fixture test: **PASS** — focused policy, canonical metadata, and repository assertions invoke production code; the shortcomings are missing cases, not literal-only FR claims.
3. Silent empty return: **PASS** — no new silent empty return/catch-and-ignore path was found.
4. FR coverage: **FAIL** — FR-004 approval compatibility is not proven and the established approval inventory test is red; migration compatibility assertions are also incomplete.
5. Frozen surface: **PASS** — only the seven owned files changed; the frozen Token OpenAPI/send contract was untouched.
6. Locked decision: **FAIL** — nested credential-shaped metadata can enter canonical persistence despite the plan's no-credentials-outside-worker-journal constraint.
7. Shared-file ownership: **PASS** — `lanes.json` assigns the seven changed files only to lane-a/WP01.
8. Production fragility: **N/A** — TypeScript code adds fail-loud validation `throw`s, not transient-path bare `raise`s; no catch-and-ignore behavior was introduced.

## Downstream Coordination

WP02, WP03, WP04, and WP05 depend on WP01. After the corrected WP01 foundation lands, those lanes must rebase and rerun their closed-inventory, approval, worker-contract, and full-suite gates.
