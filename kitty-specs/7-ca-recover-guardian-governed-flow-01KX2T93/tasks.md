# Tasks: 7.CA Recover and Guardian Governed Flow

**Mission**: `7-ca-recover-guardian-governed-flow-01KX2T93`  
**Branch**: `feat/5-production-persistence-operator-readiness`  
**Generated**: 2026-07-09T14:58:00+08:00  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Add CA recover and guardian mutation default-off policy gates | WP01 | No |
| T002 | Add CA operation domain model, canonical payload hashing and public-field validation | WP01 | No |
| T003 | Add repository/storage support for CA operation intents or safe tx_intents extension | WP01 | No |
| T004 | Add policy/domain/repository tests for disabled gates, ownership and secret input rejection | WP01 | No |
| T005 | Extend Portkey CA adapter/provider seam for recover and guardian execution | WP02 | No |
| T006 | Add CA operation service prepare/send lifecycle with approval and terminal-state guards | WP02 | No |
| T007 | Add strict CA recover and guardian route schemas and register routes in app | WP02 | No |
| T008 | Add integration tests for prepare/approve/send, provider missing/failure and replay behavior | WP02 | No |
| T009 | Extend approval summaries and local approval UI for CA recover/guardian operations | WP03 | No |
| T010 | Extend audit metadata and dashboard-safe rendering for CA operation lifecycle | WP03 | No |
| T011 | Update NyxID catalog required/forbidden operation contract and send-schema verifier | WP03 | No |
| T012 | Add UI/catalog/security regression tests for CA operation redaction and raw tool absence | WP03 | No |
| T013 | Update operator guide, security review, completion audit and original-plan checker | WP04 | No |
| T014 | Run final verification matrix and record Mission 7 acceptance evidence | WP04 | No |

## Work Packages

### WP01 - CA Policy Domain and Persistence

- **Prompt**: [tasks/WP01-ca-policy-domain-persistence.md](tasks/WP01-ca-policy-domain-persistence.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: Default-off policy gates, CA wallet validation, canonical payload hashing, persistence shape and secret input rejection pass without provider execution.

Included subtasks:

- [x] T001 Add CA recover and guardian mutation default-off policy gates (WP01)
- [x] T002 Add CA operation domain model, canonical payload hashing and public-field validation (WP01)
- [x] T003 Add repository/storage support for CA operation intents or safe tx_intents extension (WP01)
- [x] T004 Add policy/domain/repository tests for disabled gates, ownership and secret input rejection (WP01)

Implementation sketch: Prefer extending existing `tx_intents` only if CA summaries stay clear and SQLite/Postgres constraints stay aligned; otherwise add a narrow repository/table.

### WP02 - CA Service Routes and Provider Seam

- **Prompt**: [tasks/WP02-ca-service-routes-provider.md](tasks/WP02-ca-service-routes-provider.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Recover and guardian prepare/approval/send flows work with mocked provider seams; send accepts only `prepareId`; provider errors fail closed.

Included subtasks:

- [x] T005 Extend Portkey CA adapter/provider seam for recover and guardian execution (WP02)
- [x] T006 Add CA operation service prepare/send lifecycle with approval and terminal-state guards (WP02)
- [x] T007 Add strict CA recover and guardian route schemas and register routes in app (WP02)
- [x] T008 Add integration tests for prepare/approve/send, provider missing/failure and replay behavior (WP02)

Implementation sketch: Mirror `ContractWriteService` patterns for payload hash, approval event, idempotency, expiry, provider unavailable and terminal result behavior.

### WP03 - Approval UI Audit and Catalog Boundary

- **Prompt**: [tasks/WP03-ca-approval-ui-audit-catalog.md](tasks/WP03-ca-approval-ui-audit-catalog.md)
- **Priority**: P0
- **Dependencies**: WP02
- **Independent Test**: CA approvals render as escaped local HTML, audit rows remain secret-free, curated operation IDs exist and raw CA operation IDs remain absent.

Included subtasks:

- [x] T009 Extend approval summaries and local approval UI for CA recover/guardian operations (WP03)
- [x] T010 Extend audit metadata and dashboard-safe rendering for CA operation lifecycle (WP03)
- [x] T011 Update NyxID catalog required/forbidden operation contract and send-schema verifier (WP03)
- [x] T012 Add UI/catalog/security regression tests for CA operation redaction and raw tool absence (WP03)

Implementation sketch: Add a CA operation summary type guard to approval UI and extend catalog validation to check CA send schemas are `prepareId` only.

### WP04 - Docs Security and Completion Audit

- **Prompt**: [tasks/WP04-docs-security-completion-audit.md](tasks/WP04-docs-security-completion-audit.md)
- **Priority**: P0
- **Dependencies**: WP03
- **Independent Test**: Docs and original-plan audit recognize governed CA recover/guardian provider seam as complete while live provider mutation evidence remains operator-gated.

Included subtasks:

- [x] T013 Update operator guide, security review, completion audit and original-plan checker (WP04)
- [x] T014 Run final verification matrix and record Mission 7 acceptance evidence (WP04)

Implementation sketch: Do not claim live hosted/mainnet CA mutation success. Claim only default-off Gateway-governed flow and mocked provider seam evidence.

## Parallelization Notes

- WP01 must land first because WP02 depends on policy/domain/persistence.
- WP02 must land before WP03 because UI/catalog need real route/service schemas.
- WP04 waits for WP03 so docs and completion audit cite final behavior.
- Subtasks inside WP01 and WP03 can be split among agents, but each WP should merge as one reviewable package.

## MVP Recommendation

Mission 7 is intentionally narrow: complete governed CA recover/guardian provider seams before mobile push approval, public dashboard, eBridge/cross-chain, Awaken DEX, DAO/governance, hardware wallet, MPC or signer daemon work.
