# Implementation Plan: 8.Read-only Explorer, Active Wallet and Audit Export

**Branch**: `kitty/mission-8-readonly-explorer-active-wallet-audit-export-01KX32BX` | **Date**: 2026-07-09 | **Spec**: `kitty-specs/8-readonly-explorer-active-wallet-audit-export-01KX32BX/spec.md`  
**Input**: Feature specification from `/kitty-specs/8-readonly-explorer-active-wallet-audit-export-01KX32BX/spec.md`

## Summary

Mission 8 closes the next low-risk original-plan gap after Mission 7. The technical approach is to keep the current TypeScript/Fastify Gateway architecture and add only Gateway-curated, read-only or admin-bounded surfaces:

- owner-scoped active wallet switching,
- token list as an explicit read-only operation,
- extended AelfScan read-only queries for block/statistics/token/NFT/contract events,
- admin-only bounded audit export,
- public-only transaction preview evidence for prepared write intents,
- catalog/docs/security audit synchronization.

The plan deliberately rejects raw upstream MCP tool passthrough and does not implement bridge/swap/DAO/hardware/MPC write behavior. Those remain future high-risk missions with separate provider, allowlist, approval and live evidence requirements.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js >=20, ESM modules  
**Primary Dependencies**: Fastify 5.10, Zod 4.4, `@fastify/swagger`, `@fastify/swagger-ui`, Pino, `@portkey/eoa-agent-skills`, existing Gateway adapter seams  
**Storage**: SQLite by default; Postgres-ready repository parity for persisted wallet/audit data; no new migration expected unless preview requires persisted schema changes  
**Testing**: Vitest unit/integration/contract/security suites; catalog verifier; original-plan audit checker; secret scanner  
**Target Platform**: Local/private Gateway behind NyxID Credential Node, with optional private network deployment  
**Project Type**: Single TypeScript service with REST/OpenAPI routes and local server-rendered HTML  
**Performance Goals**: Read-only explorer/export requests remain bounded; no unbounded DB export or provider scan; active wallet switch is O(number of owner wallets) using existing repository semantics  
**Constraints**: No private key/mnemonic/wallet password/raw signed transaction/provider token/Authorization/delegation token in API, HTML, audit export, docs or tests; no signer/broadcast side effects for read-only operations  
**Scale/Scope**: Single local/private Gateway workspace first; multiple NyxID owners already isolated by repository owner fields; Mission 8 adds read-only/admin-safe completion surfaces, not public SaaS multi-tenant dashboard

## Charter Check

GATE status: PASS.

- SOLID/SRP: route handlers remain thin; services own business logic; adapters own provider normalization.
- KISS/DRY: reuse existing `ExplorerService`, `PortfolioService`, `AuditService`, repository and catalog verifier patterns.
- Security: high-risk bridge/swap/DAO/signer behavior stays forbidden; all new outputs pass redaction and secret scan.
- Configuration: no hardcoded external secrets or provider credentials; use existing env/provider abstractions.
- Testing: each new operation has integration/contract/security coverage proportional to its blast radius.

## Project Structure

### Documentation (this mission)

```
kitty-specs/8-readonly-explorer-active-wallet-audit-export-01KX32BX/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── readonly-completion-contract.md
├── tasks.md
└── tasks/
```

### Source Code (repository root)

```
src/
├── adapters/
│   ├── aelfscan-adapter.ts
│   └── portfolio-adapter.ts
├── domain/
│   ├── nyxid-catalog-contract.ts
│   └── secret-redaction.ts
├── routes/
│   ├── admin.ts
│   ├── explorer.ts
│   ├── portfolio.ts
│   ├── transfers.ts
│   ├── contract-write.ts
│   ├── ca-operations.ts
│   └── wallets.ts
├── schemas/
│   ├── admin.ts
│   ├── explorer.ts
│   ├── portfolio.ts
│   ├── transfer.ts
│   ├── contract-write.ts
│   ├── ca-operations.ts
│   └── wallet.ts
├── services/
│   ├── audit-service.ts
│   ├── explorer-service.ts
│   ├── portfolio-service.ts
│   ├── transfer-service.ts
│   ├── contract-write-service.ts
│   ├── ca-operation-service.ts
│   └── wallet-service.ts
└── ui/
    └── approval-page.ts

tests/
├── contract/
├── integration/
├── security/
└── unit/

docs/
├── completion-audit.md
├── nyxid-aelf-gateway-operator-guide.md
└── security-review.md

scripts/
├── audit-original-plan.ts
└── verify-nyxid-catalog.ts
```

**Structure Decision**: Keep the existing single-service Fastify architecture. No frontend app or separate worker is introduced; export and preview are route/service/schema additions inside current module boundaries.

## Complexity Tracking

No charter violations are planned. The mission uses existing service/adapter/repository seams instead of adding new infrastructure.

## Implementation Concern Map

### IC-01 — Active Wallet Operation

- **Purpose**: Expose owner-scoped active wallet switching as a Gateway-curated operation and audit event.
- **Relevant requirements**: FR-001, FR-009, NFR-001, NFR-003
- **Affected surfaces**: `src/routes/wallets.ts`, `src/services/wallet-service.ts`, `src/schemas/wallet.ts`, wallet repository tests, `tests/integration/wallet-balance.test.ts` or dedicated wallet active test
- **Sequencing/depends-on**: none
- **Risks**: Active wallet must not become global state or leak another owner’s wallet existence.

### IC-02 — Token List and Extended Explorer Read-only

- **Purpose**: Add missing read-only original-plan explorer/token coverage without signer, tx intent, approval or write side effects.
- **Relevant requirements**: FR-002, FR-003, FR-004, FR-005, FR-006, NFR-002, NFR-003
- **Affected surfaces**: `src/adapters/aelfscan-adapter.ts`, `src/services/explorer-service.ts`, `src/routes/explorer.ts`, `src/schemas/explorer.ts`, `src/services/portfolio-service.ts`, `src/routes/portfolio.ts`, `src/schemas/portfolio.ts`, `tests/integration/explorer-readonly.test.ts`, `tests/integration/portfolio-readonly.test.ts`
- **Sequencing/depends-on**: none
- **Risks**: Provider payload variance and oversized result sets; use bounded schemas and redacted rawDetails.

### IC-03 — Admin Audit Export

- **Purpose**: Provide enterprise audit evidence export while preserving redaction, admin-only access and bounded DB reads.
- **Relevant requirements**: FR-007, NFR-001, NFR-002
- **Affected surfaces**: `src/routes/admin.ts`, `src/services/audit-service.ts`, `src/schemas/admin.ts`, `tests/integration/admin-audit.test.ts`, `tests/security/production-readiness-boundary.test.ts`
- **Sequencing/depends-on**: can run after or parallel with IC-01/IC-02
- **Risks**: CSV/JSONL escaping and accidental raw DB dump; implement explicit export row projection.

### IC-04 — Public Preview Evidence

- **Purpose**: Add public-only preview evidence to prepared write intents and approval UI without creating a signable transaction.
- **Relevant requirements**: FR-008, NFR-001, NFR-003
- **Affected surfaces**: `src/services/transfer-service.ts`, `src/services/contract-write-service.ts`, `src/services/ca-operation-service.ts`, `src/schemas/transfer.ts`, `src/schemas/contract-write.ts`, `src/schemas/ca-operations.ts`, `src/ui/approval-page.ts`, `tests/integration/transfer-prepare-send.test.ts`, `tests/integration/contract-write-prepare-send.test.ts`, `tests/integration/ca-operation-prepare-send.test.ts`, `tests/security/local-ui-boundary.test.ts`
- **Sequencing/depends-on**: independent of IC-01/IC-02/IC-03
- **Risks**: Users may confuse preview with raw signed tx; field names and docs must make it clearly non-signable.

### IC-05 — Catalog, Docs and Completion Audit

- **Purpose**: Lock new operation IDs, keep forbidden raw/high-risk IDs absent and update original-plan evidence.
- **Relevant requirements**: FR-009, FR-010
- **Affected surfaces**: `src/domain/nyxid-catalog-contract.ts`, `scripts/verify-nyxid-catalog.ts`, `scripts/audit-original-plan.ts`, `docs/completion-audit.md`, `docs/security-review.md`, `docs/nyxid-aelf-gateway-operator-guide.md`, `tests/contract/openapi.test.ts`, `tests/contract/nyxid-catalog.test.ts`
- **Sequencing/depends-on**: after IC-01 through IC-04 define final route names and response shapes
- **Risks**: Audit docs can accidentally mark high-risk V2 funds paths complete; keep bridge/swap/DAO/hardware/MPC explicitly operator-gated.

## Data Flow

1. NyxID agent calls a Gateway-curated operationId.
2. Auth plugin extracts NyxID identity and admin scope if needed.
3. Route schema validates chain/query/page/export bounds.
4. Service layer resolves owner/wallet and calls read-only adapter or repository projection.
5. Adapter/service normalizes provider/DB data into public DTO and redacts dynamic fields.
6. Audit metadata records operationId, traceId, walletId/chainId/risk/status as applicable.
7. Response returns public JSON or bounded export content; no signer or raw provider payload is returned.

## Rollout / Rollback

- New read-only operation IDs are safe to expose once contract/security tests pass.
- Audit export remains admin-only; rollback removes operationId from catalog and keeps repository data unchanged.
- Preview fields are additive to prepare responses; existing send behavior remains prepareId-only.
- If provider methods are unstable, route them behind deterministic adapter seams returning `EXPLORER_UNAVAILABLE` without widening catalog to raw tools.

## Validation Strategy

Required commands:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

Targeted evidence:

- Active wallet integration and repository owner isolation tests
- Token list/explorer read-only integration tests with signer/tx side-effect assertions
- Audit export integration/security tests for admin scope, bounds, CSV/JSONL parsing and redaction
- Preview tests for transfer, contract write, CA operations and approval HTML
- Contract/catalog tests for new required operation IDs and forbidden raw/high-risk IDs

## Open Questions

| Question | Working Answer |
| --- | --- |
| Should `getAelfTokenList` live under `/tokens` or wallet portfolio route? | Prefer `/tokens` or `/wallets/{walletId}/tokens` if implementation shows cleaner schema; final route must have stable `getAelfTokenList`. |
| Should audit export be JSON response or downloadable text? | Use explicit `format=jsonl|csv` response text while tests parse content; keep OpenAPI schema conservative. |
| Should preview be persisted? | Prefer derived public DTO first; avoid migration unless existing summaries cannot supply stable evidence. |
