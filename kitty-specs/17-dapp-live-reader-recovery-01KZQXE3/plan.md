# Implementation Plan: DApp Live Reader Recovery

**Branch**: `kitty/mission-17-dapp-live-reader-recovery-01KZQXE3` | **Date**: 2026-08-11 | **Spec**: `kitty-specs/17-dapp-live-reader-recovery-01KZQXE3/spec.md`
**Input**: Mission 17 specification plus the audited, exact-pinned independent skill packages and Mission 16 truthful defect evidence.

## Summary

Repair the nine production live readers currently terminating as `GATE_DEFECT` by reusing the repository's existing curated provider adapters and authenticated Gateway routes. Add version-traceable provider-contract fixtures, close the missing Awaken/DAO/eForest/Token request and normalization paths, extend Token readiness with read-only MainChain funding/SEED/create facts and an independent cap proposal, and bind all fourteen cases through the existing `LiveCaseReadinessService`. Run an exact-14 write-disabled preflight first. Only freshly READY ordinary tDVV cases may then use the existing immutable prepare, same-owner `LOCAL` approval, prepareId-only send and public reconciliation flow.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js >=20; ESM; Bun only for the isolated provider worker build/runtime tests
**Primary Dependencies**: Fastify 5, Zod 4, aelf-sdk 3.5.1-beta.0, Drizzle ORM 0.45, Vitest 4; exact-pinned `@awaken-finance/agent-kit` 1.2.4, `@tomorrowdao/agent-skills` 0.2.0, `@eforest-finance/agent-skills` 0.4.3 and supporting official skill packages
**Storage**: Existing SQLite/PostgreSQL repositories for wallets, intents, approvals, dispatch and reconciliation; filesystem private live ledger and allowlisted public evidence; no schema migration planned
**Testing**: Vitest unit, provider-contract, integration, ops, architecture and security suites; RED -> GREEN -> REFACTOR; deletion-sensitive production composition tests; controlled live read-only preflight; public evidence parity and secret scan
**Target Platform**: Node.js service and CLI on macOS/Linux with public AELF/tDVV RPC and configured production provider endpoints
**Project Type**: Single backend/CLI repository with layered domain, service, adapter, route and worker boundaries
**Performance Goals**: Exactly 14 O(14) case evaluations; provider page size <=20; each external read timeout <=15 seconds; no retry amplification; one signing/broadcast/effect maximum per executed intent
**Constraints**: Writes disabled during repair/preflight; ordinary case <=0.01 ELF including fee and aggregate <=2 ELF; Token cap independent and unapproved; zero Mobile calls; no raw provider or signing material in evidence
**Scale/Scope**: 14 fixed cases, 9 reader recoveries, 4 provider/domain families, one test wallet, one sequential bounded execution window

## Charter Check

- **SOLID and layered architecture**: PASS. Domain evaluation remains in `src/domain/live-case-readiness.ts`; orchestration stays in services/scripts; provider and chain I/O remain behind adapters/routes.
- **No hard-coding of third-party services**: PASS with guard. Provider enablement, endpoint, chain and contract sets continue to come from `RuntimeConfig`; reviewed plan inputs provide case fixtures. No provider-name branching is added outside the existing closed composition.
- **Graceful degradation and Trace ID**: PASS. Provider failures remain sanitized `DEFECT` outcomes with safe trace identity and exact-14 continuation; no exception is silently interpreted as an external prerequisite.
- **Defensive input handling**: PASS. Existing payload depth/size, page, identity, amount, expiry, address and contract guards are retained and expanded through tests.
- **TDD**: PASS. Each production path is introduced via failing adapter/composition tests and mutation/deletion checks.
- **Git/Spec Kitty**: PASS. Mission has its own numbered coordination branch and is decomposed into independently reviewable WPs; one WP produces at least one implementation commit.
- **Security/privacy**: PASS. Fixtures and evidence use strict positive allowlists. Keys, credentials, signed transactions, provider payloads, local paths and stacks remain excluded.

## Architecture And Data Flow

```text
ReviewedLiveCasePlan
        |
        v
createProductionLiveCaseReadinessService
        |
        +--> authenticated Gateway read routes
        |      +--> AwakenAdapter / official read bundle
        |      +--> TomorrowDaoAdapter / official read bundle
        |      +--> EforestAdapter + EforestRuntimeSdk
        |      +--> ContractViewAdapter / DomainChainReadAdapter
        |
        v
strict typed LiveCaseFactsByCaseId
        |
        v
LiveCaseReadinessService -> evaluateLiveCaseReadiness
        |
        +--> READY
        +--> BLOCKED_EXTERNAL + one typed prerequisite
        +--> DEFECT -> private GATE_DEFECT / public NOT_RUN
```

The live runner must not call official skill write exports. It reads only through existing Gateway routes or a new narrow read service backed by existing adapters. Plan values identify the requested case; live responses must independently match chain, contract, address, proposal/listing/token identity and freshness before entering domain evaluation.

For execution, the existing path remains unchanged:

```text
fresh READY -> one domain enabled -> immutable prepare
            -> same-owner LOCAL approval -> send(prepareId)
            -> exactly-once worker -> public-node reconciliation
            -> PASS + txId/AElfScan, then all writes disabled
```

## Interface Decisions

1. **Provider fixtures are test contracts, not runtime data.** Add compact fixtures under `tests/fixtures/provider-contracts/` with repo, tag, source test/tool and reviewed request/response shape. Runtime values still come from the provider and chain.
2. **Reuse curated adapters.** Awaken uses `AwakenAdapter`; DAO uses `TomorrowDaoAdapter`; NFT/SEED uses `EforestAdapter` and `EforestRuntimeSdk`; balances/allowances/Token existence use `ContractViewAdapter` or `DomainChainReadAdapter`.
3. **Keep live facts closed.** Extend `TokenSeedPurchaseFacts` and `TokenCreateFacts` only with fields necessary to distinguish funding, confirmed SEED, authority, contract readiness and complete cap. Do not expose provider-native objects.
4. **Add a read-only Token cap projection.** `readTokenCap(caseId)` may return a current immutable proposal for `TOKEN-02/03`; it cannot change `TokenBudgetStatus`, prepare an intent or serve as approval.
5. **Preserve defect semantics.** Transport, timeout, parsing, normalization or composition failures throw into the Mission 16 `DEFECT` boundary. A typed false field is used only after the relevant read succeeded and identity was verified.
6. **Case selection is deterministic.** DAO and NFT discovery must either find exactly one reviewed matching candidate or return a concrete typed prerequisite; ambiguous/multiple identity is fail-closed, never first-item wins.

## Rollout And Rollback

1. Land provider-contract fixtures and focused RED tests with no runtime behavior change.
2. Repair adapters/read routes per domain, keeping production writes disabled.
3. Update production composition and exact-14 tests; run all automated gates.
4. Run a fresh exact-14 read-only preflight and publish new evidence tied to the tested revision.
5. For each READY ordinary tDVV case, revalidate, enable one domain, execute within cap, reconcile, publish, and restore disabled posture.
6. If any reader or write stage fails, disable all domains and retain the truthful non-PASS state. Do not revert confirmed approvals/effects and do not retry ambiguous broadcasts.

Rollback is configuration-first: `GATEWAY_WRITE_MODE=disabled` plus all domain `writeEnabled=false`. Reader code rollback may return affected cases to `GATE_DEFECT`; it must never synthesize `BLOCKED_EXTERNAL`. Confirmed chain effects are reconciled, not reversed or replayed.

## Risks And Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Upstream test uses mocks/dry-run while live payload differs | False confidence or new defect | Record provenance, add production-shaped fixtures, strict live normalization, and fresh preflight |
| Public provider state changes between preflight and prepare | Stale READY executes incorrectly | Short expiry and mandatory revalidation immediately before prepare |
| DAO/NFT discovery returns several candidates | Wrong proposal/asset selected | Exact identity and exactly-one matching rules; ambiguity fails closed |
| NFT case dependencies are sequential | Later case lacks collection/item/listing | Publish exact prerequisite; after a confirmed prior effect, re-read before advancing |
| Token quote cost exceeds ordinary budget | Unapproved MainChain spend | Independent immutable cap proposal and explicit operator confirmation before any Token write |
| Broadcast response is lost | Duplicate chain effect | Existing idempotent prepare/dispatch journal and public reconciliation; no automatic ambiguous retry |
| Provider response leaks sensitive/native fields | Privacy regression | Positive projection only, safe-payload guards, secret scan and public artifact tests |

## Project Structure

### Documentation (this mission)

```text
kitty-specs/17-dapp-live-reader-recovery-01KZQXE3/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── provider-reader-recovery.md
│   └── token-cap-proposal.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── adapters/
│   ├── awaken-adapter.ts
│   ├── tomorrowdao-adapter.ts
│   ├── eforest-adapter.ts
│   ├── eforest-runtime-sdk.ts
│   └── domain-chain-read-adapter.ts
├── domain/
│   └── live-case-readiness.ts
├── routes/
│   ├── awaken-read.ts
│   ├── dao-read.ts
│   ├── nft-read.ts
│   ├── balances.ts
│   └── contract-view.ts
└── services/
    └── live-case-readiness-service.ts

scripts/
├── build-provider-skills.mjs
├── live-acceptance.ts
└── publish-live-evidence.ts

tests/
├── fixtures/provider-contracts/
├── provider-contract/
├── unit/
├── integration/
├── ops/live-acceptance-production-composition.test.ts
└── security/
```

**Structure Decision**: Extend the existing layered single project. Runtime provider adapters stay in `src/adapters`; case facts/evaluators stay in `src/domain`; live orchestration stays in `scripts/live-acceptance.ts`; tests mirror their owning boundary. No parallel SDK wrapper or generic dispatcher is introduced.

## Complexity Tracking

No charter exception is required. The narrow Token cap projection is justified by an authorization boundary that cannot be represented by the ordinary budget, but it remains a read-only domain value rather than a new service tier.

## Implementation Concern Map

### IC-01 — Versioned Provider Contract Fixtures

- **Purpose**: Make the exact upstream call and response assumptions reviewable and deletion-sensitive without treating mocked results as live evidence.
- **Relevant requirements**: FR-001, FR-007, NFR-002, C-002, C-003
- **Affected surfaces**: `tests/fixtures/provider-contracts/`, provider-contract tests, `package.json`, lockfile audit
- **Sequencing/depends-on**: none
- **Risks**: Fixtures can drift from pinned packages; provenance and runtime export smoke checks are mandatory.

### IC-02 — Awaken Typed Reader

- **Purpose**: Supply `AWAKEN-01` with pair, quote/liquidity, wallet balance and exact allowance facts bound to tDVV contracts and requested amount.
- **Relevant requirements**: FR-002, FR-007, FR-008, NFR-001, NFR-003
- **Affected surfaces**: `src/adapters/awaken-adapter.ts`, Awaken routes/services, `scripts/live-acceptance.ts`, provider/ops tests
- **Sequencing/depends-on**: IC-01
- **Risks**: Pair token ordering, decimals and quote shape can differ; normalize direction explicitly.

### IC-03 — TomorrowDAO Typed Reader

- **Purpose**: Discover and verify one active proposal plus voter context without selecting an arbitrary list entry.
- **Relevant requirements**: FR-003, FR-007, FR-008, FR-013
- **Affected surfaces**: `src/adapters/tomorrowdao-adapter.ts`, DAO routes/services, `scripts/live-acceptance.ts`, provider/ops tests
- **Sequencing/depends-on**: IC-01
- **Risks**: Network proposal and DAO proposal identities differ; exact route semantics and target/method allowlist must remain explicit.

### IC-04 — eForest NFT Typed Readers

- **Purpose**: Provide distinct collection/item/listing/purchase/transfer facts with ownership, market, quote, balance, allowance and recipient state.
- **Relevant requirements**: FR-004, FR-007, FR-008, NFR-003
- **Affected surfaces**: `src/adapters/eforest-adapter.ts`, `src/adapters/eforest-runtime-sdk.ts`, NFT routes/services, `scripts/live-acceptance.ts`, provider/ops tests
- **Sequencing/depends-on**: IC-01
- **Risks**: Fixture dependencies are sequential and provider APIs use mixed IDs/symbols; ambiguity and absent ownership must be typed blockers.

### IC-05 — MainChain Token Readiness And Cap

- **Purpose**: Replace static TOKEN-02/03 facts with current quote, funding/reserve, allowance, SEED ownership, create authority/configuration and sync observations while preserving `UNAPPROVED` authorization.
- **Relevant requirements**: FR-005, FR-006, FR-012, FR-013, NFR-005
- **Affected surfaces**: `src/domain/live-case-readiness.ts`, `src/adapters/domain-chain-read-adapter.ts`, Token routes/services, `scripts/live-acceptance.ts`, provider/ops tests, `contracts/token-cap-proposal.md`
- **Sequencing/depends-on**: IC-01
- **Risks**: A quote is not purchase authority; cap completeness must include value, fee, reserve and allowance and remain immutable/current.

### IC-06 — Production Composition And Exact-14 Preflight

- **Purpose**: Bind recovered readers through the authenticated app, keep failure classification truthful, and publish a complete current zero-write observation.
- **Relevant requirements**: FR-007, FR-008, FR-009, FR-014, NFR-004, NFR-007, NFR-009
- **Affected surfaces**: `scripts/live-acceptance.ts`, `scripts/publish-live-evidence.ts`, ops/unit/security tests, public evidence docs
- **Sequencing/depends-on**: IC-02, IC-03, IC-04, IC-05
- **Risks**: Static test doubles can hide missing calls; black-box request observation and mutation tests must prove each binding.

### IC-07 — Bounded No-Mobile Execution

- **Purpose**: Execute only fresh READY ordinary tDVV cases using the existing safe write path and publish exactly-one public evidence.
- **Relevant requirements**: FR-010, FR-011, FR-012, FR-013, NFR-005, NFR-006, NFR-009
- **Affected surfaces**: live plan/ledger, existing domain prepare/send routes, reconciliation worker, evidence artifacts
- **Sequencing/depends-on**: IC-06
- **Risks**: Live state drift and ambiguous broadcast; revalidate per case, serialize execution and never auto-retry ambiguity.
