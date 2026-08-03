# Tasks: 5.Production Persistence and Operator Readiness

**Mission**: `5-production-persistence-operator-readiness-01KX1S4P`  
**Branch**: `feat/5-production-persistence-operator-readiness`  
**Generated**: 2026-07-09T05:18:00+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Add storage backend config for SQLite/Postgres and redacted validation | WP01 | No |
| T002 | Introduce Postgres client/repository bundle seam without service driver imports | WP01 | No |
| T003 | Add Postgres-compatible schema/migration contract and secret-column guard | WP01 | No |
| T004 | Add repository contract tests for wallet, tx intent, approval, and audit semantics | WP01 | No |
| T005 | Preserve SQLite default behavior and graceful rollback docs hooks | WP01 | No |
| T006 | Add repository-backed audit service with pagination/filter inputs | WP02 | No |
| T007 | Add admin-only operator readiness service and route | WP02 | No |
| T008 | Prove readiness response is redacted and absent from agent catalog | WP02 | No |
| T009 | Cover admin auth, audit filters, and operator status with integration tests | WP02 | No |
| T010 | Add tx poller config and one-shot service | WP03 | No |
| T011 | Add tx intent repository helpers for pollable rows and terminal updates | WP03 | No |
| T012 | Prove poller updates confirmed/failed/pending statuses idempotently | WP03 | No |
| T013 | Prove poller never signs, broadcasts, creates intents, or mutates payloads | WP03 | No |
| T014 | Add read-only portfolio provider, service, schema, and route | WP04 | No |
| T015 | Normalize token/NFT holdings and reject unsafe provider payloads | WP04 | No |
| T016 | Add `getAelfPortfolio` catalog contract while forbidding admin/raw portfolio ops | WP04 | No |
| T017 | Cover portfolio ownership, provider failure, and no-write behavior | WP04 | No |
| T018 | Add advanced approval policy config parser and domain evaluator | WP05 | No |
| T019 | Enforce address book deny/allow before transfer and contract write intent creation | WP05 | No |
| T020 | Enforce daily/weekly spend caps and per-operation caps | WP05 | No |
| T021 | Add tx intent historical spend query helpers with deterministic time windows | WP05 | No |
| T022 | Cover policy denial creates no tx intent/approval and does not bypass approval | WP05 | No |
| T023 | Add deterministic load/smoke script and tests | WP06 | No |
| T024 | Extend secret scan/security tests for Postgres, poller, readiness, portfolio, and policy artifacts | WP06 | [P] |
| T025 | Update operator guide, security review, quickstart, and completion audit | WP06 | [P] |
| T026 | Update catalog verifier and original-plan audit checker for Mission 5 evidence | WP06 | No |
| T027 | Run final verification matrix and record Mission 6/operator-gated follow-ups | WP06 | No |

## Work Packages

### WP01 - Storage Backend and Postgres Readiness

- **Prompt**: [tasks/WP01-storage-postgres-readiness.md](tasks/WP01-storage-postgres-readiness.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: SQLite default remains green; Postgres mode validates required config, redacts DSN values, exposes repository-compatible seams, and schema guard rejects secret-looking columns.
- **Estimated Prompt Size**: ~330 lines

Included subtasks:

- [x] T001 Add storage backend config for SQLite/Postgres and redacted validation (WP01)
- [x] T002 Introduce Postgres client/repository bundle seam without service driver imports (WP01)
- [x] T003 Add Postgres-compatible schema/migration contract and secret-column guard (WP01)
- [x] T004 Add repository contract tests for wallet, tx intent, approval, and audit semantics (WP01)
- [x] T005 Preserve SQLite default behavior and graceful rollback docs hooks (WP01)

Implementation sketch: Keep SQLite as default. Add Postgres as optional/config-gated. Services must continue receiving repository interfaces only.

### WP02 - Audit Persistence and Operator Readiness

- **Prompt**: [tasks/WP02-audit-operator-readiness.md](tasks/WP02-audit-operator-readiness.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Admin-only readiness returns redacted storage/poller/audit/approval/catalog status, audit list supports bounded filters, and operator endpoints stay out of the NyxID agent catalog.
- **Estimated Prompt Size**: ~300 lines

Included subtasks:

- [x] T006 Add repository-backed audit service with pagination/filter inputs (WP02)
- [x] T007 Add admin-only operator readiness service and route (WP02)
- [x] T008 Prove readiness response is redacted and absent from agent catalog (WP02)
- [x] T009 Cover admin auth, audit filters, and operator status with integration tests (WP02)

Implementation sketch: Keep routes thin and admin-protected. Do not expose DSNs, bearer values, wallet paths, provider internals, or signer details.

### WP03 - Transaction Poller Worker

- **Prompt**: [tasks/WP03-transaction-poller-worker.md](tasks/WP03-transaction-poller-worker.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: One-shot poller reconciles `SENT`/`TX_PENDING` tx intents with mocked chain results and repeated runs are idempotent with no signer/broadcast calls.
- **Estimated Prompt Size**: ~300 lines

Included subtasks:

- [x] T010 Add tx poller config and one-shot service (WP03)
- [x] T011 Add tx intent repository helpers for pollable rows and terminal updates (WP03)
- [x] T012 Prove poller updates confirmed/failed/pending statuses idempotently (WP03)
- [x] T013 Prove poller never signs, broadcasts, creates intents, or mutates payloads (WP03)

Implementation sketch: Build `TxPollerService.runOnce()` first; interval worker remains a thin optional wrapper behind `TX_POLLER_ENABLED`.

### WP04 - Portfolio Read-Only Surface

- **Prompt**: [tasks/WP04-portfolio-readonly-surface.md](tasks/WP04-portfolio-readonly-surface.md)
- **Priority**: P1
- **Dependencies**: none
- **Independent Test**: Portfolio route returns normalized public token/NFT holdings for an owned wallet, rejects unsafe provider payloads, and never creates approval/tx intent or calls signer/broadcast.
- **Estimated Prompt Size**: ~280 lines

Included subtasks:

- [x] T014 Add read-only portfolio provider, service, schema, and route (WP04)
- [x] T015 Normalize token/NFT holdings and reject unsafe provider payloads (WP04)
- [x] T016 Add `getAelfPortfolio` catalog contract while forbidding admin/raw portfolio ops (WP04)
- [x] T017 Cover portfolio ownership, provider failure, and no-write behavior (WP04)

Implementation sketch: Provider seam first; no DEX, bridge, swap, NFT transfer, approve, or write behavior.

### WP05 - Advanced Approval Policy Controls

- **Prompt**: [tasks/WP05-advanced-approval-policy-controls.md](tasks/WP05-advanced-approval-policy-controls.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Address deny/allow and daily/weekly/per-operation cap overflows block transfer/contract write prepare before tx intent or approval creation, while allowed requests still require normal approval before send.
- **Estimated Prompt Size**: ~340 lines

Included subtasks:

- [x] T018 Add advanced approval policy config parser and domain evaluator (WP05)
- [x] T019 Enforce address book deny/allow before transfer and contract write intent creation (WP05)
- [x] T020 Enforce daily/weekly spend caps and per-operation caps (WP05)
- [x] T021 Add tx intent historical spend query helpers with deterministic time windows (WP05)
- [x] T022 Cover policy denial creates no tx intent/approval and does not bypass approval (WP05)

Implementation sketch: Policy is an additional pre-intent check, not an approval bypass. Invalid config fails closed.

### WP06 - Load, Security, Docs, and Completion Audit

- **Prompt**: [tasks/WP06-load-security-docs-completion-audit.md](tasks/WP06-load-security-docs-completion-audit.md)
- **Priority**: P0
- **Dependencies**: WP02, WP03, WP04, WP05
- **Independent Test**: Load/smoke, catalog verifier, secret scan, operator docs, security review and completion audit all agree that Mission 5 is implemented and Mission 6/operator-gated work remains explicit.
- **Estimated Prompt Size**: ~320 lines

Included subtasks:

- [ ] T023 Add deterministic load/smoke script and tests (WP06)
- [ ] T024 Extend secret scan/security tests for Postgres, poller, readiness, portfolio, and policy artifacts (WP06)
- [ ] T025 Update operator guide, security review, quickstart, and completion audit (WP06)
- [ ] T026 Update catalog verifier and original-plan audit checker for Mission 5 evidence (WP06)
- [ ] T027 Run final verification matrix and record Mission 6/operator-gated follow-ups (WP06)

Implementation sketch: Do not claim live hosted NyxID, live external Postgres, real CA recover/guardian mutation, cross-chain/DEX/MPC, or real mainnet write evidence unless an operator provides sanitized evidence.

## Parallelization Notes

- WP01 and WP04 can start in parallel because storage backend and portfolio read-only provider touch mostly separate surfaces.
- WP02, WP03, and WP05 depend on WP01 for repository bundle/query helpers.
- WP02 and WP03 can proceed in parallel after WP01.
- WP05 can proceed after WP01 and should coordinate with WP03 on tx intent query helpers.
- WP06 can draft docs early, but final catalog/security/completion audit work waits for WP02-WP05.

## MVP Recommendation

For this mission, WP01, WP03 and WP05 are production-safety P0 work. WP02 is required for operator readiness. WP04 is safe product expansion if it stays read-only. WP06 is required for acceptance because the project requires security review and original-plan completion audit after each implementation loop.

