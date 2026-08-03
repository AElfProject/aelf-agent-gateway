# Implementation Plan: 5.Production Persistence and Operator Readiness

**Branch**: `feat/5-production-persistence-operator-readiness` | **Date**: 2026-07-09 | **Spec**: `kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/spec.md`  
**Input**: Feature specification from `kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/spec.md`

## Summary

Mission 5 turns the Gateway from a completed local/private MVP into a more production-ready operator surface without widening the agent-facing risk boundary. The implementation keeps SQLite as the default, adds a Postgres-ready storage backend seam, persists audit events through repositories, introduces an optional transaction poller, exposes admin-only operator readiness, adds read-only portfolio queries, and enforces advanced approval policy controls before intent creation.

The key architectural choice is to keep all new production capability behind existing layers: config -> domain policy -> services -> repositories/adapters -> routes. No business service should import concrete SQLite/Postgres drivers or external provider SDKs directly. New read-only tools may enter the NyxID catalog only when they are safe for agents; admin/operator endpoints stay admin-only and catalog-forbidden by default.

## Technical Context

**Language/Version**: TypeScript 5.9.3, Node.js >=20, ESM  
**Primary Dependencies**: Fastify 5.10, Zod 4.4, Drizzle ORM 0.45, sqlite/sqlite3, Vitest 4.1, existing Portkey EOA runtime bridge; planned Postgres path uses an isolated `pg`/node-postgres-style adapter or compatible driver boundary, not direct service imports.  
**Storage**: SQLite remains default. Postgres is optional through `GATEWAY_STORAGE_BACKEND=postgres` plus redacted connection config. Repository interfaces are the stable contract for wallet profiles, tx intents, approval events, and audit events.  
**Testing**: Vitest unit/integration/contract/security/ops tests; deterministic Postgres contract tests use fake or in-memory driver seams unless `GATEWAY_POSTGRES_TEST_DSN` is explicitly supplied by an operator. No external DB/funds/hosted NyxID are required in CI.  
**Target Platform**: Local/private Fastify Gateway on macOS/Linux, usually behind NyxID Credential Node.  
**Project Type**: Single backend service with OpenAPI, docs, scripts, tests, and Spec Kitty artifacts.  
**Performance Goals**: Poller and admin/audit queries are bounded by configured batch/limit; no unbounded scans on hot request paths. Portfolio and operator readiness calls should be read-only and bounded by request limit.  
**Constraints**: No private key, mnemonic, manager key, guardian secret, wallet password, raw keystore, raw signed tx, Authorization header value, NyxID delegation token, DSN password, or real registration token in repository/CI/logs/API examples. Poller must not sign or broadcast.  
**Scale/Scope**: Adds production persistence readiness, status reconciliation, operator visibility, portfolio read-only, advanced approval policy and load/smoke confidence. Excludes cross-chain/eBridge, DEX, hardware wallet, MPC, signer daemon, and live hosted NyxID proof.

## Charter Check

GATE status: PASS.

- SOLID / layered architecture: storage, poller, portfolio and policy logic must remain in config/domain/service/repository/adapter layers; routes stay thin.
- TDD: each high-risk seam needs denial/fail-closed tests: Postgres config, secret redaction, poller no-rebroadcast, admin auth, portfolio read-only, advanced caps.
- Security: admin endpoints are not agent tools; new read-only catalog entries must be explicitly safe; no secret-bearing config or provider data may leave local boundaries.
- Business decoupling: storage backend, poller, portfolio provider, and policy controls are config/provider driven. No `if service == "x"` business branching.
- Git/Spec Kitty: Mission 5 has a new feature branch and mission index. Each WP needs implementation and review evidence.

Re-check after Phase 1: PASS, because the design preserves the existing Gateway boundary and scopes new production readiness into independently reviewable concerns.

## Project Structure

### Documentation (this mission)

```
kitty-specs/5-production-persistence-operator-readiness-01KX1S4P/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── production-readiness-contract.md
└── tasks.md
```

### Source Code (repository root)

```
docs/
├── completion-audit.md
├── nyxid-aelf-gateway-operator-guide.md
└── security-review.md

scripts/
├── audit-original-plan.ts
├── load-smoke.ts
├── secret-scan.ts
└── verify-nyxid-catalog.ts

src/
├── adapters/
│   ├── aelf-node-adapter.ts
│   └── portfolio-adapter.ts
├── config/
│   ├── env.ts
│   ├── policy.ts
│   └── poller.ts
├── db/
│   ├── client.ts
│   ├── postgres-client.ts
│   ├── migrate.ts
│   ├── repositories/
│   └── schema.ts
├── domain/
│   ├── advanced-approval-policy.ts
│   ├── nyxid-catalog-contract.ts
│   └── secret-redaction.ts
├── routes/
│   ├── admin.ts
│   └── portfolio.ts
├── schemas/
│   ├── admin.ts
│   └── portfolio.ts
├── services/
│   ├── audit-service.ts
│   ├── operator-readiness-service.ts
│   ├── portfolio-service.ts
│   ├── transfer-service.ts
│   ├── contract-write-service.ts
│   └── tx-poller-service.ts
└── workers/
    └── tx-poller.ts

tests/
├── contract/
├── integration/
├── ops/
├── security/
└── unit/
```

**Structure Decision**: Keep a single backend service. Add narrow modules only where they isolate a new concern: Postgres client, poller service/worker, portfolio service/adapter, operator readiness service, and advanced approval policy. Reuse existing repositories and routes where that is simpler, but do not place poller or policy calculations inside route handlers.

## Complexity Tracking

No charter violations are planned.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |

## Phase 0 Research Summary

Research to capture in `research.md`:

- Node/Postgres driver options for Node 20 ESM and how to keep DSN values redacted.
- Drizzle SQLite vs Postgres schema portability risks and the minimal adapter boundary needed for this project.
- aelf transaction result status semantics already exposed by `AelfNodeAdapter`.
- Safe portfolio read-only patterns: provider seam first, no raw contract write or DEX/swap.
- Load/smoke approach that is deterministic in CI and can be extended by operators for live staging.

Expected decision: use a minimal Postgres client/repository adapter with explicit SQL or driver seam where Drizzle sqlite-proxy cannot be safely reused. Keep external Postgres integration optional and operator-triggered; CI covers config, SQL contract, and repository semantics with deterministic seams.

## Phase 1 Design Summary

Detailed models go into `data-model.md`; route/worker/policy contracts go into `contracts/production-readiness-contract.md`.

- `StorageBackendConfig` selects `sqlite` or `postgres`. Postgres requires redacted connection config and never appears in health/admin responses.
- `RepositoryBundle` owns wallet/tx/approval/audit repositories for the selected backend.
- `TxPollerService` reads pending/sent tx intents by bounded batch, calls transaction result reader, and updates status idempotently.
- `OperatorReadinessService` composes storage, migration, poller, audit, approval, and catalog health into a redacted admin response.
- `PortfolioService` reads public holdings through a read-only provider seam and rejects unsafe provider payloads.
- `AdvancedApprovalPolicy` evaluates address book, daily/weekly caps, and per-operation caps before tx intent creation.

## Implementation Concern Map

### IC-01 - Storage Backend And Postgres Readiness

- **Purpose**: Add a production storage backend seam while preserving SQLite default behavior.
- **Relevant requirements**: FR-001, FR-002, FR-003, NFR-003, NFR-006
- **Affected surfaces**: `src/db/client.ts`, `src/db/postgres-client.ts`, `src/db/migrate.ts`, `src/db/schema.ts`, repository tests, config tests
- **Sequencing/depends-on**: none
- **Risks**: Driver details may leak into services; DSN redaction and schema guard need explicit tests.

### IC-02 - Repository-Backed Audit And Operator Readiness

- **Purpose**: Persist audit events and expose admin-only readiness/status without entering the agent catalog.
- **Relevant requirements**: FR-005, FR-006, FR-011, NFR-001, NFR-004
- **Affected surfaces**: `src/services/audit-service.ts`, `src/routes/admin.ts`, `src/schemas/admin.ts`, `src/services/operator-readiness-service.ts`, admin/security/contract tests
- **Sequencing/depends-on**: IC-01 for repository bundle shape
- **Risks**: Admin response can accidentally expose config/DSN/provider internals; catalog verifier must forbid admin operationIds.

### IC-03 - Transaction Poller Worker

- **Purpose**: Reconcile existing transfer and contract write txIds with chain status without signing or rebroadcasting.
- **Relevant requirements**: FR-004, NFR-002, NFR-005
- **Affected surfaces**: `src/services/tx-poller-service.ts`, `src/workers/tx-poller.ts`, `src/config/poller.ts`, `src/app.ts`, tx intent repository, poller integration tests
- **Sequencing/depends-on**: IC-01 for repository query methods
- **Risks**: Poller may update wrong owner/intent or terminal rows; batch limits and idempotency tests are mandatory.

### IC-04 - Portfolio Read-Only Surface

- **Purpose**: Add safe portfolio holdings reads without signer, approval, tx intent, swap, bridge or write behavior.
- **Relevant requirements**: FR-007, FR-011, NFR-001
- **Affected surfaces**: `src/adapters/portfolio-adapter.ts`, `src/services/portfolio-service.ts`, `src/routes/portfolio.ts`, `src/schemas/portfolio.ts`, catalog verifier, portfolio integration/security tests
- **Sequencing/depends-on**: none
- **Risks**: Provider payloads can include raw internals; sanitizer and read-only assertions are required.

### IC-05 - Advanced Approval Policy

- **Purpose**: Enforce address book, daily/weekly caps, and per-operation caps before transfer/contract write intent creation.
- **Relevant requirements**: FR-008, FR-009, NFR-006
- **Affected surfaces**: `src/domain/advanced-approval-policy.ts`, `src/config/policy.ts`, `src/services/transfer-service.ts`, `src/services/contract-write-service.ts`, tx intent repository query helpers, unit/integration tests
- **Sequencing/depends-on**: IC-01 for historical spend queries when caps are enabled
- **Risks**: Counting windows incorrectly can block valid users or allow overspend; use deterministic clock tests.

### IC-06 - Load/Smoke, Docs, Security And Completion Audit

- **Purpose**: Record production readiness evidence and keep original-plan audit synchronized.
- **Relevant requirements**: FR-010, FR-011, FR-012, NFR-001
- **Affected surfaces**: `scripts/load-smoke.ts`, `scripts/secret-scan.ts`, `scripts/verify-nyxid-catalog.ts`, `scripts/audit-original-plan.ts`, `docs/*`, Spec Kitty contracts/checklists
- **Sequencing/depends-on**: IC-01 through IC-05
- **Risks**: Load tests must remain deterministic and not require external credentials; docs must not imply hosted/live evidence that was not collected.

## Risk And Rollback

- If Postgres implementation risk grows, keep `postgres` mode config-gated and fail closed while preserving SQLite default. Rollback: set `GATEWAY_STORAGE_BACKEND=sqlite` and remove Postgres env.
- If poller causes unexpected status churn, disable `TX_POLLER_ENABLED` and rely on explicit transaction result queries while investigating.
- If portfolio provider is unavailable or unsafe, keep portfolio route disabled or return provider unavailable; no write path is affected.
- If advanced approval config is invalid, reject startup/config load rather than silently weakening policy.
- If admin readiness risks catalog exposure, keep operationIds forbidden from NyxID catalog and require admin bearer identity.

## Validation Plan

Run at minimum:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

Targeted tests expected from this mission:

```bash
pnpm test -- tests/unit/advanced-approval-policy.test.ts
pnpm test -- tests/unit/postgres-config.test.ts
pnpm test -- tests/integration/operator-readiness.test.ts
pnpm test -- tests/integration/tx-poller.test.ts
pnpm test -- tests/integration/portfolio-readonly.test.ts
pnpm test -- tests/ops/load-smoke.test.ts
pnpm test -- tests/security/production-readiness-boundary.test.ts
```

Manual/operator-gated validation:

- Optional external Postgres staging run using sanitized environment values.
- Optional hosted NyxID live evidence update, still outside CI.
- Optional live poller dry run against a testnet txId, with sanitized tx evidence only.
