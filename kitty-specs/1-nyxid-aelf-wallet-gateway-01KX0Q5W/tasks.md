# Tasks: 1.NyxID aelf Wallet Gateway

**Mission**: `1-nyxid-aelf-wallet-gateway-01KX0Q5W`  
**Branch**: `feat/1-nyxid-aelf-wallet-gateway`  
**Generated**: 2026-07-08T11:27:14Z  
**Source Plan**: [plan.md](plan.md)

## Subtask Index

| ID | Description | Work Package | Parallel |
| --- | --- | --- | --- |
| T001 | Initialize TypeScript/pnpm project, scripts, lint/type/test tooling, and env example | WP01 | No |
| T002 | Build Fastify app/server bootstrap with traceId and shared error envelope | WP01 | No |
| T003 | Add OpenAPI generation and stable operationId route registration | WP01 | No |
| T004 | Implement health and chains routes with contract tests | WP01 | No |
| T005 | Add contract test harness for `contracts/aelf-wallet-gateway.openapi.yaml` | WP01 | No |
| T006 | Parse and validate NyxID identity/delegation headers without trusting user input | WP02 | No |
| T007 | Implement gateway bearer auth and role/scope helpers | WP02 | No |
| T008 | Implement audit service with request/response hashing and trace correlation | WP02 | No |
| T009 | Implement secret redaction denylist and security fixtures | WP02 | No |
| T010 | Add admin audit listing route with redacted output | WP02 | No |
| T011 | Create SQLite/Drizzle schema for wallet, tx intent, approval, and audit tables | WP03 | No |
| T012 | Implement database bootstrap/migration command and repository interfaces | WP03 | No |
| T013 | Implement wallet profile repository | WP03 | No |
| T014 | Implement tx intent and approval repositories with idempotency lookup | WP03 | No |
| T015 | Implement audit repository and repository integration tests | WP03 | No |
| T016 | Implement decimal-safe amount conversion | WP04 | [P] |
| T017 | Implement aelf address and chain suffix validation | WP04 | [P] |
| T018 | Implement Portkey EOA adapter with public-field whitelist | WP04 | No |
| T019 | Implement wallet service and wallet routes | WP04 | No |
| T020 | Implement balance service and balance route | WP04 | No |
| T021 | Add wallet/balance integration and secret leakage tests | WP04 | No |
| T022 | Implement AelfScan adapter for search/address/transaction detail | WP05 | [P] |
| T023 | Implement aelf-node adapter for transaction result and node reads | WP05 | [P] |
| T024 | Implement Explorer service and routes | WP05 | No |
| T025 | Implement transaction result route and polling-ready response mapping | WP05 | No |
| T026 | Add read-only integration tests proving no signer context is loaded | WP05 | No |
| T027 | Implement risk policy module with MVP defaults and admin override seam | WP06 | No |
| T028 | Implement approval state machine and payload hash logic | WP06 | No |
| T029 | Implement transfer prepare use case with validation, fee estimate seam, and idempotency | WP06 | No |
| T030 | Implement local approval API/page-compatible JSON endpoints | WP06 | No |
| T031 | Implement send use case with `prepareId` only, approval checks, signing seam, and duplicate-send guard | WP06 | No |
| T032 | Add transfer unit/integration tests for all forbidden state transitions | WP06 | No |
| T033 | Centralize environment and policy config with safe defaults | WP07 | No |
| T034 | Add graceful degradation errors for node/explorer/wallet provider failures | WP07 | No |
| T035 | Add metrics and structured logging with redaction | WP07 | No |
| T036 | Add CI/test scripts, security scan command, and build checks | WP07 | No |
| T037 | Add Postgres-ready repository notes and CA/contract allowlist default-off seams | WP07 | No |
| T038 | Add NyxID service/Credential Node operator docs generated from quickstart | WP08 | [P] |
| T039 | Add original方案 requirement completion audit template and checker | WP08 | No |
| T040 | Add E2E readonly smoke script and manual tiny-amount write checklist | WP08 | No |
| T041 | Add final security review checklist covering wallet secret exposure | WP08 | No |
| T042 | Run final verification matrix and document remaining V1/V2 follow-up missions if needed | WP08 | No |

## Work Packages

### WP01 — Service Foundation and OpenAPI Contract

- **Prompt**: [tasks/WP01-service-foundation-openapi.md](tasks/WP01-service-foundation-openapi.md)
- **Priority**: P0
- **Dependencies**: none
- **Independent Test**: `pnpm test:contract` passes for health/chains/OpenAPI and validates stable operation IDs.
- **Estimated Prompt Size**: ~360 lines

Included subtasks:

- [x] T001 Initialize TypeScript/pnpm project, scripts, lint/type/test tooling, and env example (WP01)
- [x] T002 Build Fastify app/server bootstrap with traceId and shared error envelope (WP01)
- [x] T003 Add OpenAPI generation and stable operationId route registration (WP01)
- [x] T004 Implement health and chains routes with contract tests (WP01)
- [x] T005 Add contract test harness for `contracts/aelf-wallet-gateway.openapi.yaml` (WP01)

Implementation sketch: Establish the service skeleton and public contract before domain work. Use schemas as the single route validation source and make `operationId` stability a testable contract.

### WP02 — Identity, Authorization, Audit, and Redaction

- **Prompt**: [tasks/WP02-identity-audit-redaction.md](tasks/WP02-identity-audit-redaction.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Security tests prove trusted NyxID headers are parsed, forged user input is ignored, and forbidden secret strings are redacted from responses/log/audit fixtures.
- **Estimated Prompt Size**: ~420 lines

Included subtasks:

- [x] T006 Parse and validate NyxID identity/delegation headers without trusting user input (WP02)
- [x] T007 Implement gateway bearer auth and role/scope helpers (WP02)
- [x] T008 Implement audit service with request/response hashing and trace correlation (WP02)
- [x] T009 Implement secret redaction denylist and security fixtures (WP02)
- [x] T010 Add admin audit listing route with redacted output (WP02)

Implementation sketch: Build the security boundary before wallet features. All downstream services should receive a typed identity context and audit writer rather than reading headers directly.

### WP03 — Persistence and Repositories

- **Prompt**: [tasks/WP03-persistence-repositories.md](tasks/WP03-persistence-repositories.md)
- **Priority**: P0
- **Dependencies**: WP01
- **Independent Test**: Repository integration tests can create wallet profiles, intents, approvals, audit events, and idempotency records without storing raw secrets.
- **Estimated Prompt Size**: ~400 lines

Included subtasks:

- [x] T011 Create SQLite/Drizzle schema for wallet, tx intent, approval, and audit tables (WP03)
- [x] T012 Implement database bootstrap/migration command and repository interfaces (WP03)
- [x] T013 Implement wallet profile repository (WP03)
- [x] T014 Implement tx intent and approval repositories with idempotency lookup (WP03)
- [x] T015 Implement audit repository and repository integration tests (WP03)

Implementation sketch: Build storage once behind interfaces. Keep schema names aligned to `data-model.md` and leave Postgres migration as a repository concern.

### WP04 — EOA Wallet and Balance Read Path

- **Prompt**: [tasks/WP04-wallet-balance-read-path.md](tasks/WP04-wallet-balance-read-path.md)
- **Priority**: P1
- **Dependencies**: WP02, WP03
- **Independent Test**: A mocked Portkey EOA adapter can create/list/get wallets and query balances while response fixtures contain zero secret fields.
- **Estimated Prompt Size**: ~480 lines

Included subtasks:

- [x] T016 Implement decimal-safe amount conversion (WP04)
- [x] T017 Implement aelf address and chain suffix validation (WP04)
- [x] T018 Implement Portkey EOA adapter with public-field whitelist (WP04)
- [x] T019 Implement wallet service and wallet routes (WP04)
- [x] T020 Implement balance service and balance route (WP04)
- [x] T021 Add wallet/balance integration and secret leakage tests (WP04)

Implementation sketch: Keep adapter output whitelisted, not blacklisted. Amount and address functions are pure and test-first so transfer work can reuse them.

### WP05 — Explorer and Transaction Read Path

- **Prompt**: [tasks/WP05-explorer-transaction-read-path.md](tasks/WP05-explorer-transaction-read-path.md)
- **Priority**: P1
- **Dependencies**: WP02
- **Independent Test**: Explorer and transaction result routes return read-only data and tests prove no signer/wallet mutation path is invoked.
- **Estimated Prompt Size**: ~360 lines

Included subtasks:

- [x] T022 Implement AelfScan adapter for search/address/transaction detail (WP05)
- [x] T023 Implement aelf-node adapter for transaction result and node reads (WP05)
- [x] T024 Implement Explorer service and routes (WP05)
- [x] T025 Implement transaction result route and polling-ready response mapping (WP05)
- [x] T026 Add read-only integration tests proving no signer context is loaded (WP05)

Implementation sketch: Keep Explorer and node reads separate from wallet signer dependencies. Fail gracefully with retriable errors for provider downtime.

### WP06 — Transfer Prepare, Approval, Send, and Idempotency

- **Prompt**: [tasks/WP06-transfer-approval-send.md](tasks/WP06-transfer-approval-send.md)
- **Priority**: P0
- **Dependencies**: WP03, WP04, WP05
- **Independent Test**: Attempted send without approval, with expired approval, with denied approval, with payload mismatch, and duplicate send all behave exactly as specified.
- **Estimated Prompt Size**: ~560 lines

Included subtasks:

- [x] T027 Implement risk policy module with MVP defaults and admin override seam (WP06)
- [x] T028 Implement approval state machine and payload hash logic (WP06)
- [x] T029 Implement transfer prepare use case with validation, fee estimate seam, and idempotency (WP06)
- [x] T030 Implement local approval API/page-compatible JSON endpoints (WP06)
- [x] T031 Implement send use case with `prepareId` only, approval checks, signing seam, and duplicate-send guard (WP06)
- [x] T032 Add transfer unit/integration tests for all forbidden state transitions (WP06)

Implementation sketch: Test the state machine first. `sendAelfTransfer` must reject any body field except `prepareId`, recompute payload hash, and never broadcast more than once.

### WP07 — Production Hardening and Extension Seams

- **Prompt**: [tasks/WP07-production-hardening-extension-seams.md](tasks/WP07-production-hardening-extension-seams.md)
- **Priority**: P1
- **Dependencies**: WP01, WP02, WP03, WP06
- **Independent Test**: Build, typecheck, security scan, graceful-degradation tests, and metrics/logging tests pass with safe defaults.
- **Estimated Prompt Size**: ~440 lines

Included subtasks:

- [x] T033 Centralize environment and policy config with safe defaults (WP07)
- [x] T034 Add graceful degradation errors for node/explorer/wallet provider failures (WP07)
- [x] T035 Add metrics and structured logging with redaction (WP07)
- [x] T036 Add CI/test scripts, security scan command, and build checks (WP07)
- [x] T037 Add Postgres-ready repository notes and CA/contract allowlist default-off seams (WP07)

Implementation sketch: Harden the product after the main path works. Keep CA and contract write code default-off until allowlist policy exists.

### WP08 — Operator Docs, Completion Audit, and Security Review

- **Prompt**: [tasks/WP08-operator-docs-completion-audit.md](tasks/WP08-operator-docs-completion-audit.md)
- **Priority**: P0
- **Dependencies**: WP01, WP02, WP04, WP05, WP06, WP07
- **Independent Test**: Final audit maps every MVP item in `NyxID+本地aelfWalletGateway方案.md` to code/test/doc evidence or opens a follow-up Kitty mission.
- **Estimated Prompt Size**: ~420 lines

Included subtasks:

- [x] T038 Add NyxID service/Credential Node operator docs generated from quickstart (WP08)
- [x] T039 Add original方案 requirement completion audit template and checker (WP08)
- [x] T040 Add E2E readonly smoke script and manual tiny-amount write checklist (WP08)
- [x] T041 Add final security review checklist covering wallet secret exposure (WP08)
- [x] T042 Run final verification matrix and document remaining V1/V2 follow-up missions if needed (WP08)

Implementation sketch: Treat completion as unproven until evidence exists. This WP owns the final comparison to the source方案 and the wallet-secret security review.

## Parallelization Notes

- WP02 and WP03 can run after WP01 and mostly in parallel.
- WP04 depends on WP02/WP03 but its pure amount/address subtasks can be prepared independently.
- WP05 can run after WP02 and in parallel with WP03/WP04.
- WP06 waits for persistence, wallet, and read-path seams.
- WP07 can start after WP01/WP02 but should finish after WP06.
- WP08 is final verification and should run after implementation WPs are approved.

## MVP Recommendation

MVP requires WP01 through WP06 plus the relevant hardening checks from WP07 and final audit from WP08. CA, guardian, contract allowlist, mobile approval, cross-chain, DEX and hardware/MPC signer remain extension seams unless the final audit opens follow-up missions.
