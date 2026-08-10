# Work Packages: 16-truthful-live-blocker-classification-01KZPVDB

## Subtask Index

| ID | Description | Work Package | Parallel |
|---|---|---|---|
| T001 | Capture all fourteen false blocker paths through stable entry points | WP01 | No |
| T002 | Define the closed internal DEFECT readiness outcome | WP01 | No |
| T003 | Convert bounded reader failures to safe defects | WP01 | No |
| T004 | Preserve typed external prerequisites and timeout limits | WP01 | No |
| T005 | Prove deletion sensitivity and focused quality gates | WP01 | No |
| T006 | Capture runner and public projection regressions | WP02 | No |
| T007 | Add the private GATE_DEFECT ledger invariant | WP02 | No |
| T008 | Continue read-only cases and fail execution closed | WP02 | No |
| T009 | Remove case-derived ENDPOINT reinterpretation | WP02 | No |
| T010 | Prove exact-fourteen parity, privacy, and zero-write behavior | WP02 | No |
| T011 | Run fresh no-Mobile read-only preflight and publish evidence | WP02 | No |
| T012 | Synchronize docs and close all repository gates | WP02 | Yes |

---

## Work Package WP01: Typed readiness defect outcome

**Goal**: Make reader, timeout, normalization, and composition failures return a safe internal `DEFECT` rather than an unproved `BLOCKED_EXTERNAL/ENDPOINT`, while preserving real typed prerequisite decisions.

**Priority**: P0 truth foundation

**Independent Test**: A table injects an exception through each of the fourteen existing reader bindings. Every row returns `DEFECT(READ_FACT_UNAVAILABLE)` with bounded safe trace identity, while a successfully returned typed fact with `endpointReady=false` still returns the exact `BLOCKED_EXTERNAL/ENDPOINT` result.

**Dependencies**: None

**Requirement Refs**: FR-001, FR-003, NFR-001, NFR-003, NFR-005, C-001, C-003

**Plan Concerns**: IC-01

**Owned Files**: `src/domain/live-case-readiness.ts`, `src/services/live-case-readiness-service.ts`, `tests/unit/live-case-readiness-service.test.ts`

**Included Subtasks**:

- [x] T001 Capture all fourteen false blocker paths through stable entry points (WP01)
- [x] T002 Define the closed internal DEFECT readiness outcome (WP01)
- [x] T003 Convert bounded reader failures to safe defects (WP01)
- [x] T004 Preserve typed external prerequisites and timeout limits (WP01)
- [x] T005 Prove deletion sensitivity and focused quality gates (WP01)

**Implementation Sketch**:

1. Write a behavioral RED table against `LiveCaseReadinessService.evaluate()` before changing the result union; record that the current observable status is `BLOCKED_EXTERNAL/ENDPOINT`.
2. Add the smallest closed `DEFECT` variant with `READ_FACT_UNAVAILABLE` and bounded trace identity; never store the caught cause.
3. Convert only thrown, aborted, timed-out, or otherwise unformed reads to `DEFECT`; keep all successfully formed typed facts in the pure gate evaluator.
4. Prove all fourteen bindings, no caching, page size <=20, timeout <=15 seconds, identity/freshness failures, and real typed `ENDPOINT` behavior.
5. Remove the defect catch temporarily to prove the regression is deletion-sensitive, restore it, and run focused tests, typecheck, build, architecture, security, dependency, secret, and diff checks relevant to the owned surface.

**Parallel Opportunities**: None. This is one short RED -> GREEN -> REFACTOR sequence over a shared discriminated union and service.

**Risks**: leaking raw error text, collapsing a valid typed endpoint fact into defect, using an unbounded trace identifier, missing one reader binding, or weakening existing page/timeout/identity guards.

**Estimated Prompt Size**: ~300 lines

**Prompt**: `tasks/WP01-typed-readiness-defect-outcome.md`

---

## Work Package WP02: Truthful runner and read-only evidence

**Goal**: Persist defects as `NOT_RUN/GATE_DEFECT`, continue all fourteen cases in read-only mode, fail execution before prepare, publish no inferred prerequisite, and replace stale Mission 15 blocker claims with a fresh zero-write observation.

**Priority**: P0 public truth and acceptance

**Independent Test**: A black-box production CLI/composition run with one failing provider read produces exactly fourteen canonical terminal rows; the affected row is `NOT_RUN` without a prerequisite; JSON/Markdown agree; prepare, approval, signing, send, broadcast, Mobile, and chain-effect counts remain zero; final posture is write-disabled/all domains false/Token budget `UNAPPROVED`.

**Dependencies**: WP01

**Requirement Refs**: FR-002, FR-003, FR-004, FR-005, FR-006, NFR-002, NFR-004, NFR-005, NFR-006, C-001, C-002, C-003, C-004, C-005, C-006, C-007, C-008

**Plan Concerns**: IC-02, IC-03

**Owned Files**: `src/domain/live-acceptance.ts`, `scripts/live-acceptance.ts`, `scripts/publish-live-evidence.ts`, live runner/production/evidence/security/contract tests, `README.md`, and Mission 16 affected live acceptance/completion/security docs

**Included Subtasks**:

- [ ] T006 Capture runner and public projection regressions (WP02)
- [ ] T007 Add the private GATE_DEFECT ledger invariant (WP02)
- [ ] T008 Continue read-only cases and fail execution closed (WP02)
- [ ] T009 Remove case-derived ENDPOINT reinterpretation (WP02)
- [ ] T010 Prove exact-fourteen parity, privacy, and zero-write behavior (WP02)
- [ ] T011 Run fresh no-Mobile read-only preflight and publish evidence (WP02)
- [ ] T012 Synchronize docs and close all repository gates (WP02)

**Implementation Sketch**:

1. Add RED behavior through the existing runner and evidence publisher boundaries; do not make the reproduction depend only on a new symbol introduced by WP01.
2. Add `GATE_DEFECT` to private ledger validation with `NOT_RUN/NOT_STARTED`, optional safe trace ID, no prerequisite, and no write/read-success fields.
3. Handle `DEFECT` exhaustively: continue in read-only exact-14 preflight; in execution mode stop before reservation, domain enable, prepare, approval, signing, send, or broadcast and always restore safe configuration.
4. Project `GATE_DEFECT` as bounded public `NOT_RUN`, delete seven case-specific `ENDPOINT` overrides, and keep typed prerequisite actions exact and generic.
5. Prove JSON/Markdown parity, canonical order, privacy allowlists, no stale prerequisite, no Mobile, no write call, and deletion sensitivity through black-box production composition.
6. After all automated gates are green, run the CLI without `--execute` using owner-only external plan/ledger paths; publish current evidence and verify zero new effect plus Token budget `UNAPPROVED`.
7. Synchronize acceptance matrix/report, checklist, README, completion audit, security review, and evidence artifacts, then run the complete repository gate set and commit the real outcome without promoting `NOT_RUN` or `BLOCKED_EXTERNAL` to PASS.

**Parallel Opportunities**: T012 documentation sections can be drafted alongside final automated gate execution after T006-T010 are GREEN. The package itself remains serial after WP01 because it owns the shared runner/evidence boundary.

**Risks**: read-only run stopping at first defect, execution reaching a write-capable action, stale prerequisite fields surviving state transition, public trace leakage, stale timestamps being republished, accidental `--execute`, or endpoint drift changing legitimate current outcomes.

**Estimated Prompt Size**: ~440 lines

**Prompt**: `tasks/WP02-truthful-runner-read-only-evidence.md`

---

## Dependency Summary

```text
WP01 -> WP02
```

WP01 is the minimum independently reviewable remediation foundation. Mission acceptance requires both packages because the public evidence and fresh exact-14 observation are part of the specification.
