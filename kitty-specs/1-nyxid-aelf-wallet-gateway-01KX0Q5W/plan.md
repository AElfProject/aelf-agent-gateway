# Implementation Plan: 1.NyxID aelf Wallet Gateway

**Branch**: `feat/1-nyxid-aelf-wallet-gateway` | **Date**: 2026-07-08 | **Spec**: [spec.md](spec.md)  
**Input**: Feature specification from `kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/spec.md`

## Summary

Build a local, governed aelf wallet gateway that NyxID can expose as typed MCP tools through an OpenAPI contract. The Gateway owns wallet policy, approval, audit, idempotency, amount conversion, identity mapping, and secret redaction. NyxID handles agent authentication, MCP wrapping, credential injection, and Credential Node routing to localhost/private network. MVP focuses on EOA wallet create/list/get, balance, Explorer read-only queries, transfer prepare/send, transaction result, approval, audit, and security controls. CA wallet, guardian flows, contract allowlist, cross-chain, DEX, and hardware/MPC signer are designed as explicit extension paths.

## Technical Context

**Language/Version**: TypeScript 5.x on Node.js 20+ runtime; local tooling may use `pnpm` and bundled Node where system `npm` is unavailable.  
**Primary Dependencies**: Fastify 5.10.0, Zod 4.4.3, `@fastify/swagger` 9.7.0, `@fastify/swagger-ui` 6.0.0, Drizzle ORM 0.45.2, SQLite MVP driver, Pino 10.3.1, Decimal.js 10.6.0, Vitest 4.1.10, `@portkey/eoa-agent-skills` 1.2.6, `@portkey/ca-agent-skills` 2.3.0, `@blockchain-forever/aelf-node-skill` 0.1.3, `@aelfscan/agent-skills` 0.2.2.  
**Storage**: SQLite file database for MVP (`wallet_profiles`, `tx_intents`, `approval_events`, `audit_events`); repository interfaces isolate storage so Postgres can replace SQLite for production.  
**Testing**: Test-first with Vitest; unit tests for amount/address/policy/idempotency/approval/redaction/error mapping; contract tests against `contracts/aelf-wallet-gateway.openapi.yaml`; integration tests for read-only and mocked signer paths; manual tiny-amount E2E only behind allowlist and approval.  
**Target Platform**: Local/private Node service on macOS/Linux, listening on `localhost` by default and reachable by NyxID Credential Node through outbound WebSocket routing.  
**Project Type**: Single backend service with local approval UI/API and generated OpenAPI contract; no marketing frontend.  
**Performance Goals**: Local health, chain list, and wallet list p95 under 500ms; remote read queries p95 under 5s or return explicit retryable error; policy lookup remains linear or constant for 1,000 rules.  
**Constraints**: Secret exposure count must be 0; 100% chain writes must pass prepare -> approval -> send; 100% external responses include traceId; `sendAelfTransfer` accepts only `prepareId`; Explorer stays read-only.  
**Scale/Scope**: MVP supports AELF/tDVV, ELF token, one local workspace, EOA wallets, local approval, and admin policy config; V1/V2 add CA, guardian, contract allowlist, portfolio, mobile approval, multi-user workspace, eBridge/DEX, and signer hardening.

## Branch Contract

- Current branch at plan start: `feat/1-nyxid-aelf-wallet-gateway`
- Intended planning/base branch: `feat/1-nyxid-aelf-wallet-gateway`
- Final merge target for completed changes: `feat/1-nyxid-aelf-wallet-gateway`
- `branch_matches_target`: true

## Charter Check

Project charter is absent at `.kittify/charter/charter.md`; this is not blocking per Spec Kitty output. Apply built-in governance instead:

- Architectural Integrity: pass; plan uses route/service/repository/adapter boundaries.
- Decision Documentation: pass; material choices are recorded in [research.md](research.md).
- Specification Fidelity: pass; each implementation concern maps to FR/NFR/C IDs.
- Locality of Change: pass; this is a new service, and cross-cutting controls are isolated in policy/audit/security modules.
- Living Documentation Sync: pass; OpenAPI, quickstart, data model, and final completion audit are mission artifacts.

## Project Structure

### Documentation (this mission)

```text
kitty-specs/1-nyxid-aelf-wallet-gateway-01KX0Q5W/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── aelf-wallet-gateway.openapi.yaml
├── checklists/
│   └── requirements.md
└── tasks/
```

### Source Code (repository root)

```text
src/
├── server.ts
├── app.ts
├── config/
│   ├── env.ts
│   └── policy.ts
├── plugins/
│   ├── trace.ts
│   ├── auth.ts
│   ├── openapi.ts
│   └── error-handler.ts
├── routes/
│   ├── health.ts
│   ├── chains.ts
│   ├── wallets.ts
│   ├── balances.ts
│   ├── transfers.ts
│   ├── transactions.ts
│   ├── explorer.ts
│   ├── approvals.ts
│   └── admin.ts
├── schemas/
│   ├── common.ts
│   ├── wallet.ts
│   ├── balance.ts
│   ├── transfer.ts
│   ├── approval.ts
│   ├── explorer.ts
│   └── errors.ts
├── domain/
│   ├── amount.ts
│   ├── address.ts
│   ├── risk-policy.ts
│   ├── approval-state.ts
│   ├── errors.ts
│   └── secret-redaction.ts
├── services/
│   ├── nyx-identity-service.ts
│   ├── wallet-service.ts
│   ├── transfer-service.ts
│   ├── approval-service.ts
│   ├── audit-service.ts
│   ├── chain-query-service.ts
│   └── explorer-service.ts
├── adapters/
│   ├── portkey-eoa-adapter.ts
│   ├── portkey-ca-adapter.ts
│   ├── aelf-node-adapter.ts
│   └── aelfscan-adapter.ts
└── db/
    ├── schema.ts
    ├── migrate.ts
    └── repositories/

tests/
├── unit/
├── contract/
├── integration/
├── security/
└── fixtures/
```

**Structure Decision**: Use a single TypeScript backend service. Routes are thin controllers, domain modules hold deterministic policy/state logic, services orchestrate use cases, adapters isolate third-party SDK/skill packages, and repositories isolate SQLite/Postgres storage. This keeps write-path safety testable without loading real wallet secrets.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Adapter layer around wallet/explorer packages | Required to prevent raw skill capabilities from leaking into agent-facing tools and to support graceful degradation | Direct SDK calls from routes would couple policy, signing, and HTTP and make forbidden tool exposure harder to prove |
| Explicit approval state machine | Required for irreversible chain writes and payload integrity | A boolean `approved` flag cannot represent expired/denied/sent/failed/idempotent states safely |
| Separate audit and redaction modules | Required for zero-secret invariant and traceable high-risk operations | Inline logging risks accidental Authorization/privateKey/mnemonic leakage |

## Implementation Concern Map

### IC-01 — Service Foundation and OpenAPI Contract

- **Purpose**: Establish the Node/TypeScript service, health/chains routes, schemas, traceId, error envelope, OpenAPI generation, and NyxID-friendly operation IDs.
- **Relevant requirements**: FR-001, FR-002, FR-004, NFR-003, NFR-006, NFR-007, C-001
- **Affected surfaces**: `package.json`, `src/app.ts`, `src/server.ts`, `src/plugins/`, `src/routes/health.ts`, `src/routes/chains.ts`, `src/schemas/`, `contracts/aelf-wallet-gateway.openapi.yaml`, `tests/contract/`
- **Sequencing/depends-on**: none
- **Risks**: Operation IDs must remain stable because NyxID exposes them as MCP tool names.

### IC-02 — Identity, Authorization, Audit, and Redaction

- **Purpose**: Parse NyxID identity headers, map user/agent to local permissions, create traceable audit records, and block secret leakage.
- **Relevant requirements**: FR-011, FR-012, FR-013, NFR-001, NFR-003, NFR-008, C-001, C-002, C-005
- **Affected surfaces**: `src/plugins/auth.ts`, `src/services/nyx-identity-service.ts`, `src/services/audit-service.ts`, `src/domain/secret-redaction.ts`, `src/routes/admin.ts`, `tests/security/`
- **Sequencing/depends-on**: IC-01
- **Risks**: Logs and error details can leak tokens unless all output passes through redaction.

### IC-03 — Persistence and Domain Model

- **Purpose**: Create database schema and repository interfaces for wallets, transfer intents, approvals, audit events, idempotency, and future policy state.
- **Relevant requirements**: FR-003, FR-004, FR-007, FR-009, FR-010, FR-011, NFR-002, C-007
- **Affected surfaces**: `src/db/`, `src/services/*`, `tests/integration/`
- **Sequencing/depends-on**: IC-01
- **Risks**: Stored `storage_ref` must never become raw secret material.

### IC-04 — EOA Wallet and Balance Read Path

- **Purpose**: Implement EOA wallet create/list/get and balance query while returning only public metadata and decimal-safe balances.
- **Relevant requirements**: FR-003, FR-004, FR-005, NFR-001, NFR-004, C-002, C-003
- **Affected surfaces**: `src/adapters/portkey-eoa-adapter.ts`, `src/services/wallet-service.ts`, `src/routes/wallets.ts`, `src/routes/balances.ts`, `src/domain/amount.ts`, `src/domain/address.ts`
- **Sequencing/depends-on**: IC-02, IC-03
- **Risks**: Portkey-compatible wallet actions may expose mnemonic/privateKey fields; adapter must whitelist response fields.

### IC-05 — Explorer and Transaction Read Path

- **Purpose**: Implement AelfScan address/transaction/search and transaction result query as read-only operations.
- **Relevant requirements**: FR-006, FR-010, NFR-006, C-004
- **Affected surfaces**: `src/adapters/aelfscan-adapter.ts`, `src/adapters/aelf-node-adapter.ts`, `src/services/explorer-service.ts`, `src/services/chain-query-service.ts`, `src/routes/explorer.ts`, `src/routes/transactions.ts`
- **Sequencing/depends-on**: IC-01, IC-02
- **Risks**: Read paths must not load signer context or mutate wallet state.

### IC-06 — Transfer Prepare, Approval, Send, and Idempotency

- **Purpose**: Implement policy-checked transfer intent creation, local approval, payload hash verification, single-broadcast send, and tx status association.
- **Relevant requirements**: FR-007, FR-008, FR-009, FR-010, NFR-002, NFR-004, NFR-006, NFR-008, C-006
- **Affected surfaces**: `src/domain/risk-policy.ts`, `src/domain/approval-state.ts`, `src/services/transfer-service.ts`, `src/services/approval-service.ts`, `src/routes/transfers.ts`, `src/routes/approvals.ts`, `tests/unit/`, `tests/integration/`
- **Sequencing/depends-on**: IC-02, IC-03, IC-04, IC-05
- **Risks**: Any parameter accepted by send besides `prepareId` can undermine user approval.

### IC-07 — Production Hardening and Extension Seams

- **Purpose**: Add config hardening, graceful degradation, metrics, secret scanning, policy admin, CI gates, and documented seams for CA/contract allowlist/V1/V2.
- **Relevant requirements**: FR-012, FR-014, NFR-001, NFR-006, NFR-008, C-003, C-006, C-007
- **Affected surfaces**: `src/config/`, `src/adapters/portkey-ca-adapter.ts`, `src/routes/admin.ts`, `quickstart.md`, CI config, `tests/security/`
- **Sequencing/depends-on**: IC-01 through IC-06
- **Risks**: Expanding CA/contract write too early increases signing attack surface; keep default-off until allowlist tests exist.

## Phase Plan

1. **Phase 0 Spike**: Service foundation, OpenAPI exposure, NyxID registration quickstart, local routing assumptions, mocked EOA wallet create and balance.
2. **Phase 1 MVP Read + Wallet Create**: Persistence, wallet profiles, EOA create/list/get, balances, Explorer address/tx/search, audit and redaction.
3. **Phase 2 Transfer Prepare/Send**: Amount/address validation, risk policy, approval state machine, idempotency, send, tx polling.
4. **Phase 3 Production Hardening**: Admin policy, metrics, CI, secret scanner, node-offline behavior, Postgres-ready repository boundary.
5. **Phase 4 Extension Seams**: CA, guardian, contract view/write allowlist, approve caps, portfolio, mobile approval, multi-user workspace.

## Post-Design Gate

- No unresolved planning clarifications remain.
- Bulk-edit classification is not applicable; this mission creates a new service rather than renaming existing occurrences.
- Implementation must start with contract/security/domain tests before production code.
