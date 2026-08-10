# Mission Review Report: 13-aelf-public-node-reconciliation-01KZMSBZ

**Reviewer**: Codex post-merge mission reviewer  
**Date**: 2026-08-10  
**Mission**: `13-aelf-public-node-reconciliation-01KZMSBZ` - 13. AELF Public-Node Reconciliation  
**Baseline commit**: `226d8fcea72b076035418cf2dcd721d15159e8b6`  
**HEAD at review**: `3e03484f37c0e5d5382a1c92ff864596c3b12a26`  
**WPs reviewed**: WP01, WP02 (2/2 `done`)

## Gate Results

### Gate 1 - Contract tests

- Command: `SPEC_KITTY_ENABLE_SAAS_SYNC=1 pnpm exec vitest run tests/contract --reporter=verbose`
- Exit code: `0`
- Result: **PASS**
- Notes: 7 files and 61 tests passed.

### Gate 2 - Architectural tests

- Command: `pnpm exec vitest run tests/architectural --reporter=verbose`
- Exit code: `0`
- Result: **PASS**
- Notes: 1 file and 2 tests passed; no provider-boundary violation was found.

### Gate 3 - Cross-repo E2E

- Command: not run; no Spec Kitty end-to-end-testing repository exists in the configured workspace.
- Exit code: N/A
- Result: **NOT APPLICABLE**
- Notes: This application mission changes an in-repository AELF read/projection route and claims no Spec Kitty cross-repo behavior. Its black-box boundary is covered by `tests/integration/public-transaction-effect-route.test.ts`.

### Gate 4 - Issue Matrix

- Command: `test -f kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/issue-matrix.md`
- Exit code: `1`
- Result: **FAIL**
- Notes: Mission 13 has no `issue-matrix.md`. The hard gate cannot verify terminal issue verdicts, even though Mission 12's `M12-POST-001` row was updated to `fixed`.

Gate 4 is a hard failure and forces the final verdict to FAIL.

## Supplemental Verification

| Command | Result |
|---|---|
| `pnpm test` | PASS: 128 files passed, 3 skipped; 1886 tests passed, 19 skipped |
| `pnpm typecheck` | PASS |
| `pnpm build` | PASS |
| `pnpm test:security` | PASS: secret scan clean; 84 security tests and 2 health-secret tests passed |
| `pnpm docs:api:check` | PASS: both READMEs match 72 runtime operations |
| `pnpm audit:dependencies` | PASS under repository policy; two approved findings |

The first full-suite run was intentionally concurrent with five other TypeScript/Vitest gates and one test exceeded its 10-second timeout. The same test passed alone in 5.18 seconds, and the full suite then passed serially. This was resource contention, not an assertion failure.

## FR Coverage Matrix

| FR ID | Description | WP Owner | Test/Evidence | Adequacy | Finding |
|---|---|---|---|---|---|
| FR-001 | Exact production-shaped CORE-01 reconciliation | WP01 | `tests/unit/aelf-node-adapter.test.ts`; public route integration | ADEQUATE | None |
| FR-002 | Legacy protobuf compatibility | WP01 | legacy protobuf and same-value tests | ADEQUATE | None |
| FR-003 | Unique indexed/non-indexed fragment merge | WP01 | duplicate, conflict, ordering, missing-field tests | ADEQUATE | None |
| FR-004 | Canonical closed typed effect at public route | WP01/WP02 | adapter and Fastify black-box assertions | ADEQUATE | None |
| FR-005 | All duplicated/conflicting evidence fails closed | WP01/WP02 | negative decoder matrix and safe-503 route test | PARTIAL | DRIFT-1 |
| FR-006 | Status, routing, circuit, and redaction compatibility | WP02 | unit, integration, full, and security suites | ADEQUATE | None |
| FR-007 | Deletion-sensitive production-shaped black-box route | WP02 | `tests/integration/public-transaction-effect-route.test.ts` | ADEQUATE | None |
| FR-008 | Mission 12 deferred issue closure | WP02/orchestrator | Mission 12 `issue-matrix.md`, row `M12-POST-001` | ADEQUATE | None |

**Legend**: ADEQUATE means the test constrains the production path. PARTIAL means useful coverage exists but a required behavior remains untested and unsatisfied.

## Drift Findings

### DRIFT-1: Conflicting provider aliases are accepted as confirmed evidence

**Type**: LOCKED-DECISION VIOLATION  
**Severity**: HIGH  
**Spec reference**: FR-005; primary fail-closed invariant  
**Locations**: `src/domain/transaction-effect.ts:45`, `src/domain/transaction-effect.ts:58`, `src/domain/transaction-effect.ts:395`, `src/domain/transaction-effect.ts:416`

The projector rejects duplicate `Indexed`/`indexed` and `NonIndexed`/`nonIndexed` aliases, but transaction, params, logs, and name aliases still use nullish first-value selection. A payload containing valid `Params` and conflicting `params` is therefore accepted instead of being treated as ambiguous.

Read-only reproduction at reviewed HEAD returned a confirmed effect with `valueRaw=100000`:

```text
Transaction.Params = {"symbol":"ELF","amount":100000}
Transaction.params = {"symbol":"ELF","amount":999999}
projectAelfConfirmedTransactionEffect(...) => CONFIRMED effect for 100000
```

This violates the explicit requirement that duplicated or conflicting confirmed evidence MUST fail closed. The existing negative matrix tests duplicate JSON keys and protobuf fields, but does not cover provider-level aliases.

### DRIFT-2: Merge overwrote accepted mission evidence with pending placeholders

**Type**: NFR-MISS  
**Severity**: MEDIUM  
**Spec reference**: NFR-004; release/evidence closure  
**Locations**: `kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/acceptance-matrix.json:5`; `meta.json`

Commit `514acbe` is an ancestor of HEAD and contains the accepted metadata plus a complete PASS acceptance matrix. Squash merge commit `a174568` restored the coordination branch's stale files: current `acceptance-matrix.json` is `pending` with eight TODO rows, and current `meta.json` no longer contains `accepted_at`, `accepted_by`, or `acceptance_history`.

This does not invalidate the runtime tests, but it removes the canonical accepted evidence from the merged artifact and makes mission lifecycle state internally inconsistent.

### DRIFT-3: WP02 completion checklist is stale after `done`

**Type**: NFR-MISS  
**Severity**: LOW  
**Spec reference**: delivery evidence closure  
**Location**: `kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/tasks.md:80`

The authoritative event log and task-status command report WP02 as `done`, while T006-T010 remain unchecked in `tasks.md`. The shipped code and review history prove completion, so this is documentation drift rather than an implementation gap.

## Risk Findings

No additional runtime risk beyond DRIFT-1 was found. The new decoder has a live adapter caller, route passthrough is deletion-sensitive, relevant loops are bounded, and errors cross the existing redacted provider boundary.

## Silent Failure Candidates

No new critical path introduced by this mission returns an empty string, `undefined`, empty collection, or success value after a decoder malfunction. Confirmed projection errors are wrapped as `AelfNodeProviderUnavailableError` and map to the existing safe 503 envelope.

## Security Notes

| Finding | Location | Risk class | Recommendation |
|---|---|---|---|
| No new credential, path traversal, shell execution, or unbounded HTTP behavior found | Mission implementation diff | None | Keep the tracked secret and security gates mandatory |
| Conflicting provider aliases can cross the trust boundary | `src/domain/transaction-effect.ts` | INPUT-AMBIGUITY | Reject simultaneous canonical/alternate aliases before reading either value |

## Review History Resolution

- WP01 cycle 1 regression was resolved by migrating every confirmed integration/provider-smoke fixture to the closed evidence contract.
- WP01 cycle 2 ownership overlap was resolved by coordination commit `5ca936b`; final WP ownership is non-overlapping.
- WP01 cycle 3 independently approved the unchanged green implementation and corrected lane metadata.
- WP02 passed independent review without a rejection cycle.
- No reviewer self-approval or arbiter-forced approval appears in the event log.

## Final Verdict

**FAIL**

### Verdict rationale

The exact CORE-01 behavior, legacy compatibility, public route propagation, redaction, contract, architecture, security, and serial full-suite gates all pass. Release is still blocked because Mission 13 has no required issue matrix and because conflicting provider-level aliases can be accepted as a confirmed effect, violating FR-005's fail-closed contract. The merged acceptance artifacts are also stale after the squash merge and must be restored before the mission can be treated as cleanly accepted.

### Open items

1. Reject simultaneous upper/lower provider aliases for transaction, params, logs, and event names; add adapter and public-route regressions.
2. Restore the accepted matrix and acceptance metadata without rewriting historical review events.
3. Add a terminal Mission 13 issue matrix and synchronize WP02 completion checkboxes.
4. Re-run mission acceptance and post-merge review after the fixes land.

## Retrospective Reminder

The runtime-authored record exists at `kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/retrospective.yaml`. `spec-kitty retrospect summary` completed but reported zero aggregated missions in this repository layout. `spec-kitty agent retrospect synthesize --mission 13-aelf-public-node-reconciliation-01KZMSBZ` completed in dry-run mode with no planned applications. Do not apply retrospective proposals until the blocking mission-review findings are fixed and re-reviewed.
