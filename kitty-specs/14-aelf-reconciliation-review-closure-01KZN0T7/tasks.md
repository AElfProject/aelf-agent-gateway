# Work Packages: 14-aelf-reconciliation-review-closure-01KZN0T7

## Subtask Index

| ID | Description | Work Package | Parallel |
|---|---|---|---|
| T001 | Add red adapter regressions for alias ambiguity and identity mismatch | WP01 | No |
| T002 | Add red public-route regressions for safe failure and redaction | WP01 | No |
| T003 | Implement the AELF transaction-result ambiguity assertion | WP01 | No |
| T004 | Preserve single-alias compatibility and exact effect semantics | WP01 | No |
| T005 | Run runtime quality gates | WP01 | No |
| T006 | Prepare exact Mission 13 closure evidence for the orchestrator | WP01 | No |
| T007 | Commit and hand off the runtime/evidence result for review | WP01 | No |

---

## Work Package WP01: Transaction-result alias trust boundary

**Goal**: Reject every ambiguous AELF transaction-result alias group and query/result identity mismatch before any status or effect value is selected, preserve valid Mission 13 behavior, and prepare exact evidence for orchestrator-owned artifact closure.

**Priority**: P0 runtime correctness

**Independent Test**: Table-driven adapter cases cover every contracted alias group; Fastify black-box cases prove ambiguous params/status/identity and mismatched txId return the existing redacted 503 with no partial effect; exact CORE-01, legacy protobuf, single lowercase, pending, and failed cases remain green.

**Dependencies**: None

**Requirement Refs**: FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007, FR-008, FR-009

**Plan Concerns**: IC-01

**Owned Files**: `src/domain/transaction-effect.ts`, `src/adapters/aelf-node-adapter.ts`, `tests/unit/aelf-node-adapter.test.ts`, `tests/integration/public-transaction-effect-route.test.ts`

**Included Subtasks**:

- [ ] T001 Add red adapter regressions for alias ambiguity and identity mismatch (WP01)
- [ ] T002 Add red public-route regressions for safe failure and redaction (WP01)
- [ ] T003 Implement the AELF transaction-result ambiguity assertion (WP01)
- [ ] T004 Preserve single-alias compatibility and exact effect semantics (WP01)
- [ ] T005 Run runtime quality gates (WP01)
- [ ] T006 Prepare exact Mission 13 closure evidence for the orchestrator (WP01)
- [ ] T007 Commit and hand off the runtime/evidence result for review (WP01)

**Implementation Sketch**:

1. Capture the shipped defect through the stable adapter and HTTP route before changing production code.
2. Validate closed alias groups and query identity at the transaction-result trust boundary before normalization/projection.
3. Reuse the same assertion for direct projector callers; retain existing strict protobuf/JSON/event decoding.
4. Prove single aliases, exact CORE-01, protobuf, pending/failed, routing, circuit, and redaction behavior remain compatible.
5. Collect RED/GREEN/deletion/full-gate evidence and the exact Mission 13 closure changes required after approval.
6. Commit the runtime/test change and hand the complete result to independent review.

**Parallel Opportunities**: None. Tests and production guard form one TDD unit, and splitting adapter/domain ownership would create a bypass risk.

**Risks**: validating after first-value selection, omitting a contracted alias group, accepting equal duplicate aliases, rejecting valid single lowercase aliases, or exposing raw conflict evidence.

**Estimated Prompt Size**: ~300 lines

**Prompt**: `tasks/WP01-transaction-result-alias-trust-boundary.md`

## Orchestrator Closeout After WP01 Approval

Spec Kitty intentionally forbids implementation WPs from owning paths under `kitty-specs/`. After WP01 is independently approved, the root orchestrator must use its reviewed commit/test evidence to:

1. Reconcile Mission 13 `meta.json` and `acceptance-matrix.json` without inventing timestamps or hiding the first FAIL review.
2. Create Mission 13 `issue-matrix.md` with terminal verdicts and exact Mission 14 evidence.
3. Check T006-T010 in Mission 13 `tasks.md` because authoritative status already reports WP02 `done`.
4. Prove Mission 13 FAIL report, events, review cycles, retrospective, and Mission 12 issue matrix remain unchanged.
5. Run JSON, issue-matrix, diff, status, and secret gates before Mission 14 acceptance.
