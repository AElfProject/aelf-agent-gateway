# Work Packages: 13-aelf-public-node-reconciliation-01KZMSBZ

## Subtask Index

| ID | Description | Work Package | Parallel |
|---|---|---|---|
| T001 | Add production-shaped and legacy decoder regression fixtures | WP01 | No |
| T002 | Implement bounded dual-format transfer params decoding | WP01 | No |
| T003 | Merge indexed and non-indexed event fragments strictly | WP01 | No |
| T004 | Enforce fail-closed consistency and bounded evidence rules | WP01 | No |
| T005 | Migrate existing confirmed fixtures and run decoder/full regressions | WP01 | No |
| T006 | Add a public-route production-shaped RED regression | WP02 | No |
| T007 | Propagate the verified transaction effect through the route | WP02 | No |
| T008 | Prove public error, status, routing, and redaction compatibility | WP02 | No |
| T009 | Run full local quality and safety gates | WP02 | No |
| T010 | Prepare traceable evidence for Mission 12's deferred issue closure | WP02 | No |

---

## Work Package WP01: Dual-format effect decoder and fragment consistency

**Goal**: Reconcile both the real public-node JSON params shape and the existing protobuf shape into one exact ELF transaction effect, while rejecting any incomplete or ambiguous evidence.

**Priority**: P0 foundation

**Independent Test**: The unit adapter suite proves the sanitized `CORE-01` shape returns `valueRaw=100000`, `feeRaw=317500`, `allowanceRaw=0`, and `effectCount=1`; legacy fixtures remain green; every malformed or conflicting variant fails through the existing provider-safe boundary.

**Dependencies**: None

**Requirement Refs**: FR-001, FR-002, FR-003, FR-004, FR-005

**Plan Concerns**: IC-01, IC-02

**Owned Files**: `src/domain/transaction-effect.ts`, `tests/unit/aelf-node-adapter.test.ts`, `tests/integration/transaction-result.test.ts`, `scripts/provider-sdk-smoke.mjs`

**Included Subtasks**:

- [x] T001 Add production-shaped and legacy decoder regression fixtures (WP01)
- [x] T002 Implement bounded dual-format transfer params decoding (WP01)
- [x] T003 Merge indexed and non-indexed event fragments strictly (WP01)
- [x] T004 Enforce fail-closed consistency and bounded evidence rules (WP01)
- [x] T005 Migrate existing confirmed fixtures and run decoder/full regressions (WP01)

**Implementation Sketch**:

1. Start with a sanitized production-shaped fixture and negative variants so the current parser fails for the right reason.
2. Normalize JSON-form and canonical protobuf-form params into the same `{symbol, amountRaw}` boundary.
3. Decode every indexed/non-indexed protobuf fragment independently and merge fields only when unique and consistent.
4. Preserve all closed-world ELF, size, log-count, int64, amount-agreement, and provider-error invariants.
5. Migrate all pre-existing confirmed fixtures to the closed evidence contract and require the full suite to pass before handing the decoder to WP02.

**Parallel Opportunities**: None inside this WP. Tests and production behavior deliberately move together under TDD, and both owned files form one reviewable decoder contract.

**Risks**: JavaScript number precision, JSON ambiguity, duplicate protobuf fields, fee double-counting, or accidental acceptance of unsupported assets/methods. All must fail closed rather than produce a partial effect.

**Estimated Prompt Size**: ~280 lines

**Prompt**: `tasks/WP01-dual-format-effect-decoder.md`

---

## Work Package WP02: Public route contract and follow-up closure

**Goal**: Expose the already verified transaction effect at the public transaction-result boundary, prove compatibility through black-box tests and repository gates, and close Mission 12's deferred issue with traceable evidence.

**Priority**: P0 completion

**Independent Test**: A Fastify black-box request for the production-shaped fixture returns HTTP 200, `CONFIRMED`, block `332246938`, the canonical txId, and the exact typed effect. Pending, failed, wrong-chain, provider-error, circuit, and redaction tests remain unchanged.

**Dependencies**: WP01

**Requirement Refs**: FR-004, FR-006, FR-007, FR-008

**Plan Concerns**: IC-03

**Owned Files**: `src/routes/transactions.ts`, `tests/integration/public-transaction-effect-route.test.ts`

**Included Subtasks**:

- [x] T006 Add a public-route production-shaped RED regression (WP02)
- [x] T007 Propagate the verified transaction effect through the route (WP02)
- [x] T008 Prove public error, status, routing, and redaction compatibility (WP02)
- [x] T009 Run full local quality and safety gates (WP02)
- [x] T010 Prepare traceable evidence for Mission 12's deferred issue closure (WP02)

**Implementation Sketch**:

1. Add a route-level test whose injected node response retains the real JSON params and indexed/non-indexed field layout.
2. Pass the service's existing `transactionEffect` value into the already-declared response schema without changing the API surface.
3. Extend negative black-box coverage and verify no parser detail or private identity crosses the public boundary.
4. Run focused, full, typecheck, contract, security, docs, dependency, and secret gates locally; treat NyxID login as an external release-gate prerequisite and never trigger Mobile.
5. Prepare exact commit/test evidence for the orchestrator to update Mission 12's issue matrix after Mission 13 passes accept; governance artifacts remain outside implementation ownership.

**Parallel Opportunities**: None. WP02 consumes WP01's normalized behavior and must review the exact public result after that dependency is complete.

**Risks**: Schema/handler drift, synthetic fixtures bypassing the real parser, sensitive data in fixtures or evidence, or prematurely claiming Mission 12 closure before the relevant gates pass.

**Estimated Prompt Size**: ~260 lines

**Prompt**: `tasks/WP02-public-route-and-followup-closure.md`
