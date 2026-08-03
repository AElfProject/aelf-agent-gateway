# Implementation Plan: 7.CA Recover and Guardian Governed Flow

**Branch**: `feat/5-production-persistence-operator-readiness` | **Date**: 2026-07-09 | **Spec**: `kitty-specs/7-ca-recover-guardian-governed-flow-01KX2T93/spec.md`  
**Input**: Feature specification from `kitty-specs/7-ca-recover-guardian-governed-flow-01KX2T93/spec.md`

## Summary

Mission 7 turns the remaining V1 CA recover / guardian gap into a governed Gateway flow without widening the raw signer or raw Portkey CA tool boundary. The implementation extends the already proven transfer/contract-write pattern: config -> domain validation -> service prepare -> repository intent -> approval event -> local approval UI -> send with `prepareId` only -> provider seam -> public result/audit.

The core decision is to add Gateway-curated CA operations rather than expose `portkey-ca-agent-skills` directly to NyxID. Raw CA recover, guardian mutation, forward-call, manager operation, backup/import/export/delete and arbitrary contract send remain forbidden operation IDs. The new allowed operation IDs are narrow prepare/send contracts that are default-off, require human approval, persist immutable payload hashes, and reject secret-bearing inputs or provider outputs.

## Technical Context

**Language/Version**: TypeScript 5.9.3, Node.js >=20, ESM  
**Primary Dependencies**: Fastify 5.10, Zod 4.4, Drizzle ORM 0.45, sqlite/sqlite3, pg 8.22, Vitest 4.1, existing Portkey EOA bridge and `@portkey/eoa-agent-skills`; CA execution remains behind a local `PortkeyCaProvider` seam so maintained `portkey-ca-agent-skills` or operator tooling can be wired later without becoming an agent-facing dependency.  
**Storage**: Existing SQLite default and Postgres-ready repository bundle. CA operation state should reuse `tx_intents` when the existing operation enum can be safely extended; otherwise add a narrow `ca_operation_intents` repository/table with SQLite and Postgres parity. No provider raw payload or secret material may be persisted.  
**Testing**: Vitest unit, integration, contract, security and UI rendering tests. Provider execution is tested through mocks; no hosted NyxID, real CA recover, mainnet funds, guardian secret, verification code or external DB is required in CI.  
**Target Platform**: Local/private Fastify Gateway on macOS/Linux, normally used behind NyxID Credential Node and local approval browser pages.  
**Project Type**: Single backend service with OpenAPI, docs, scripts, tests and Spec Kitty artifacts.  
**Performance Goals**: CA prepare/send paths are single-wallet, single-intent operations; no unbounded scans. Audit/dashboard queries remain bounded by existing limits. Provider calls fail fast through adapter error mapping and do not block unrelated Gateway flows.  
**Constraints**: No private key, mnemonic, manager key, guardian secret, verification code, wallet password, raw keystore, raw signed tx, Authorization value, NyxID delegation token, DSN password, provider token, provider raw request or provider raw response in API, HTML, DB, audit, logs, examples, docs or tests.  
**Scale/Scope**: Implements governed CA recover and guardian mutation readiness with mocked provider execution and operator wiring seams. Live hosted/mainnet CA mutation evidence remains operator-gated; eBridge, DEX, DAO, mobile push approval, hardware wallet, MPC and signer daemon remain future missions.

## Charter Check

GATE status: PASS.

- SOLID / layered architecture: policy parsing stays in `src/config`, secret and payload validation stays in `src/domain`, orchestration stays in `src/services`, persistence stays in repositories, provider execution stays in adapters, routes stay thin.
- TDD: default-off, provider-missing, invalid action, secret input, secret provider response, approval-required, terminal replay, catalog send-schema and UI redaction tests are mandatory before declaring done.
- Security: CA recover and guardian mutation are CRITICAL operations by default; every send requires existing approval state machine and `prepareId` only.
- Business decoupling: provider implementation is config/provider-driven; no route/service branch should depend on a hardcoded third-party service string or secret value.
- Git/Spec Kitty: Mission 7 has its own indexed mission, coordination branch and WP commits. Each WP needs implementation evidence before merge.

Re-check after Phase 1: PASS if the design keeps raw CA tooling outside NyxID catalog, adds no new secret-bearing DB fields, and proves default-off behavior in automated tests.

## Project Structure

### Documentation (this mission)

```
kitty-specs/7-ca-recover-guardian-governed-flow-01KX2T93/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── ca-governed-flow-contract.md
├── tasks.md
└── tasks/
    ├── WP01-policy-domain-and-persistence.md
    ├── WP02-ca-service-routes-and-provider-seam.md
    ├── WP03-approval-ui-audit-and-catalog.md
    └── WP04-docs-security-and-completion-audit.md
```

### Source Code (repository root)

```
docs/
├── completion-audit.md
├── nyxid-aelf-gateway-operator-guide.md
└── security-review.md

scripts/
├── audit-original-plan.ts
├── secret-scan.ts
└── verify-nyxid-catalog.ts

src/
├── adapters/
│   └── portkey-ca-adapter.ts
├── config/
│   └── policy.ts
├── db/
│   ├── postgres-client.ts
│   ├── repositories/
│   │   └── tx-intent-repository.ts or ca-operation-intent-repository.ts
│   └── schema.ts
├── domain/
│   ├── approval-state.ts
│   ├── ca-operation.ts
│   ├── nyxid-catalog-contract.ts
│   └── secret-redaction.ts
├── routes/
│   └── ca-operations.ts
├── schemas/
│   └── ca-operations.ts
├── services/
│   ├── approval-service.ts
│   ├── ca-operation-service.ts
│   └── audit-service.ts
└── ui/
    └── approval-page.ts

tests/
├── contract/
├── integration/
├── ops/
├── security/
└── unit/
```

**Structure Decision**: Keep a single backend service and reuse the existing approval and tx-intent architecture where safe. Add new modules only for CA-specific domain validation, schemas/routes, service orchestration and optional persistence extensions. Do not introduce a frontend stack or direct dependency from services to provider SDKs.

## Complexity Tracking

No charter violations are planned.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| None | N/A | N/A |

## Phase 0 Research Summary

Research to capture in `research.md`:

- aelf skill routing: CA register/recover/guardian belongs to Portkey CA tooling and should not be exposed raw to NyxID from this Gateway.
- `portkey-ca-agent-skills` capability shape: recover, guardian mutation and forward-call style operations are high-risk and need a Gateway policy/approval layer.
- Existing Gateway patterns: transfer and contract-write already provide `prepareId`, payload hash, approval event, approval UI and send-only body contracts that can be reused.
- Storage decision: extending `tx_intents.operation` is lower complexity if it can preserve migration compatibility; a separate `ca_operation_intents` table is safer if CA summary fields cannot map without overloading transfer columns.
- Live evidence decision: CI uses mocked provider seams; real CA recover/guardian mutation must remain a manual operator-gated checklist until credentials, funds and live environment are intentionally supplied.

Expected decision: implement a provider-neutral CA operation service and adapter seam first. Use existing `tx_intents` only if it can represent CA operation type, wallet, chain, public summary, payload hash, approval, status and txId without persisting raw provider payload; otherwise add a compact CA intent repository with SQLite/Postgres parity.

## Phase 1 Design Summary

Detailed models go into `data-model.md`; OpenAPI and provider contracts go into `contracts/ca-governed-flow-contract.md`.

- `GatewayPolicyConfig` gains `portkeyCaRecoveryEnabled` and `portkeyCaGuardianMutationEnabled`, both default `false`.
- `PortkeyCaProvider` extends from wallet creation to optional `recoverWallet` and `mutateGuardian` methods that accept sanitized execution requests and return normalized public transaction results.
- `PortkeyCaAdapter` enforces policy/provider availability, catches provider errors, rejects secret-bearing output and normalizes tx results.
- `CaOperationService` owns prepare/send orchestration, wallet owner validation, CA metadata checks, payload hash, idempotency key handling, approval event creation, send state machine and provider execution.
- CA operation routes expose `POST /ca/recover/prepare`, `POST /ca/recover/send`, `POST /ca/guardians/prepare`, and `POST /ca/guardians/send`.
- Send schemas allow only `prepareId`; prepare schemas allow only public fields and optional `idempotencyKey`.
- Approval UI renders CA operation summaries alongside transfer and contract write summaries.
- Audit metadata records operation, wallet, chain, risk, approval, txId/status and traceId without provider raw payload.
- Catalog verifier requires curated operation IDs and keeps raw CA operation IDs forbidden.

## Implementation Concern Map

### IC-01 - Policy, Domain Validation And Persistence

- **Purpose**: Add default-off CA policy gates, operation taxonomy, payload hashing, secret-bearing input rejection and durable intent state.
- **Relevant requirements**: FR-001, FR-002, FR-005, FR-008, NFR-001, NFR-003, NFR-005
- **Affected surfaces**: `src/config/policy.ts`, `src/domain/ca-operation.ts`, `src/db/schema.ts`, `src/db/repositories/*`, `src/db/postgres-client.ts`, unit/repository/security tests
- **Sequencing/depends-on**: none
- **Risks**: Overloading `tx_intents` can make CA summaries ambiguous; adding a new table requires SQLite/Postgres parity and migration tests.

### IC-02 - CA Adapter, Service And Routes

- **Purpose**: Provide Gateway-curated prepare/send operations and provider execution without raw CA tool exposure.
- **Relevant requirements**: FR-003, FR-004, FR-008, FR-009, NFR-002
- **Affected surfaces**: `src/adapters/portkey-ca-adapter.ts`, `src/services/ca-operation-service.ts`, `src/routes/ca-operations.ts`, `src/schemas/ca-operations.ts`, `src/app.ts`, integration tests
- **Sequencing/depends-on**: IC-01
- **Risks**: Provider failures can leave ambiguous state; send must avoid replaying terminal intents and must not mark sent before public txId is available.

### IC-03 - Approval UI, Audit And Catalog Boundary

- **Purpose**: Make CA operations human-reviewable and auditable while proving the agent catalog remains curated.
- **Relevant requirements**: FR-006, FR-007, FR-009, NFR-001
- **Affected surfaces**: `src/services/approval-service.ts`, `src/ui/approval-page.ts`, `src/services/audit-service.ts`, `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, UI/security/contract tests
- **Sequencing/depends-on**: IC-02
- **Risks**: UI can leak public summary text that looks like secrets; renderer must escape and redact dynamic text.

### IC-04 - Docs, Security Review And Completion Audit

- **Purpose**: Synchronize operator docs and original-plan evidence without claiming live CA mutation success.
- **Relevant requirements**: FR-010, SC-005
- **Affected surfaces**: `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/security-review.md`, `docs/completion-audit.md`, `scripts/audit-original-plan.ts`, Spec Kitty quickstart/contracts
- **Sequencing/depends-on**: IC-01 through IC-03
- **Risks**: Documentation may overstate live recover/guardian readiness; it must clearly separate mocked provider seam completion from operator-gated live evidence.

## Risk And Rollback

- If CA recover/guardian support shows unexpected risk, leave `PORTKEY_CA_RECOVERY_ENABLED=false` and `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=false`; existing EOA, transfer, contract write, portfolio and audit flows remain unaffected.
- If provider integration is unavailable, adapter returns provider-unavailable errors and prepare/send remains testable through mocks; no raw provider fallback is allowed.
- If persistence migration risk grows, keep CA operation support behind policy gates and fail closed until repository parity is proven.
- If catalog exposure drifts, verifier must fail CI; rollback is removing curated operation IDs/routes while preserving forbidden raw IDs.
- If approval UI cannot safely render a field, render the payload hash and a redacted placeholder instead of raw field content.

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
pnpm test -- tests/unit/ca-operation-policy.test.ts
pnpm test -- tests/integration/ca-operation-prepare-send.test.ts
pnpm test -- tests/integration/approval-ui.test.ts
pnpm test -- tests/security/ca-operation-redaction.test.ts
pnpm test -- tests/contract/nyxid-catalog.test.ts
pnpm test -- tests/integration/repository-contract.test.ts
```

Manual/operator validation remains optional and explicitly gated:

```bash
# Only with operator-owned CA provider credentials and sanitized evidence capture.
PORTKEY_CA_RECOVERY_ENABLED=true PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true pnpm dev
```
