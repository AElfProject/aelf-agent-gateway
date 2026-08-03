# Implementation Plan: Governed EOA DeFi, DAO, and NFT Capabilities

**Branch**: `codex/10-v0-3-0-agent-defi-dao-nft`  
**Date**: 2026-08-03  
**Spec**: `kitty-specs/10-v0-3-0-agent-defi-dao-nft-01KZ3H1H/spec.md`  
**Input**: Confirmed mission specification and pinned-provider source audit

## Summary / 摘要

Add Gateway-owned Awaken, TomorrowDAO, and eForest/NFT bounded contexts for a NyxID-authenticated EOA owner. Read operations call pinned official skills through narrow adapters. Write operations convert provider semantics into typed immutable domain intents, pass human approval, and reuse the existing durable dispatch and encrypted worker journal. No provider-native MCP/CLI/generic dispatcher or private-key input becomes agent-facing.

新增 Gateway-owned Awaken、TomorrowDAO 与 eForest/NFT bounded contexts。Read 通过 narrow adapter 使用固定官方 package；write 转换为 typed immutable intent，并复用现有人工审批、durable dispatch 与 encrypted worker journal。Provider-native MCP/CLI/generic dispatcher 和 private-key input 不进入 OpenAPI。

Allowance-dependent operations use an explicit two-stage protocol: prepare may return a provider-scoped exact/capped prerequisite intent; after that transaction is approved, sent, and confirmed, the agent re-prepares the target swap or purchase with a new idempotency key. One `prepareId` therefore always represents one signed transaction and one on-chain effect.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 20+; Bun 1.x for the isolated signer worker  
**Primary Dependencies**: Fastify 5, Zod 4, Drizzle ORM 0.45, aelf-sdk 3.5.1-beta.0, `@awaken-finance/agent-kit@1.2.4`, `@tomorrowdao/agent-skills@0.2.0`, `@eforest-finance/agent-skills@0.4.3`  
**Storage**: Existing SQLite and PostgreSQL repositories; expand-only `tx_intents` fields for domain payload/snapshot/workflow metadata  
**Testing**: Vitest ATDD/TDD; OpenAPI/catalog contracts, unit policy/adapter tests, SQLite/Postgres integration, provider-contract, worker failpoints, security scan, live read and controlled tDVV smoke  
**Target Platform**: Local/private Linux or macOS host; Fastify API plus owner-only Unix-socket Bun worker  
**Project Type**: Single TypeScript service with a separate local worker process  
**Performance Goals**: Local validation/repository work remains O(1)/O(log n); provider reads use bounded pagination and configured timeout; 100 duplicate sends resolve to one dispatch  
**Constraints**: No secret/raw signed material in Gateway surfaces; strict AELF/tDVV routing; mainnet domain writes default-off; send body is exactly `{prepareId}`  
**Scale/Scope**: 27 curated operationIds (38 existing + 27 = exact catalog 65), 12 internal domain write operation kinds, three pinned provider adapters

## Architecture Decisions / 架构决策

### ADR-01: Provider Anti-Corruption Layer

Routes depend on Gateway interfaces, not provider packages. Provider packages are bundled into read-only entrypoints; adapters normalize results and error codes. Provider CLIs, MCP servers, signer context, wallet context, generic dispatch, and write helpers are forbidden outside provider integration tests.

Reason: upstream models include generic `args`, dynamic skill names, env signer fallback, and combined sign/broadcast behavior. Gateway owns the public language and policy.

### ADR-02: Deterministic Worker Contract Plans

Each domain intent maps through a pure worker-side planner to one exact `{contractAddress, methodName, params}` call. The existing EOA SDK path performs `getSignedTx`, computes txId, persists encrypted bytes, then submits. Planner output is checked against the approved payload/snapshot hash.

Reason: preserves exactly-once crash recovery while reusing proven signing code.

### ADR-03: One Prepare ID, One Transaction

Allowance is never silently changed by swap or NFT purchase execution. When allowance is insufficient, prepare returns a bounded prerequisite intent of kind `AWAKEN_SWAP_APPROVE` or `NFT_BUY_APPROVE`. The target operation is prepared only after the prerequisite is confirmed.

Reason: avoids a hidden two-transaction side effect and keeps `tx_dispatches.prepare_id` and the North Star invariant intact.

### ADR-04: Snapshot and Expiry Binding

Provider name/version, chain, contract addresses, quote/simulation data, observed-at, expires-at and digest are persisted with the intent. Send does not call quote, CMS, route resolution, or provider config discovery. Expired intent requires a new prepare.

Reason: prevents price/route/config drift after human approval.

## Charter Check

| Gate | Result | Evidence / Action |
| --- | --- | --- |
| Explicit boundaries / no circular dependencies | PASS | Routes -> services -> domain/adapters/repositories; worker imports domain planner contracts only |
| Material decisions recorded | PASS | ADR-01..04 in plan; research alternatives retained |
| Test-first | REQUIRED | Each WP begins with black-box or stable-entry-point failing tests |
| Black-box integration | REQUIRED | New routes are exercised through Fastify injection/API schemas, not internal state assertions alone |
| Living documentation | REQUIRED | Generated catalog, README/README_EN, operator guide, security review and doctor update with behavior |
| PR-only protected main | PASS | Mission target is `codex/10-v0-3-0-agent-defi-dao-nft`; final delivery is a PR to `main` |
| Secret/write invariant | PASS | No new secret fields; prepare/approval/send and worker journal remain mandatory |

No charter violation is accepted. Any capability that cannot satisfy a gate remains `not_ready` rather than receiving an exception.

## Public API Contract / 公共接口

### Awaken (5 operationIds)

| Method | Path | operationId |
| --- | --- | --- |
| GET | `/defi/awaken/quotes` | `getAelfAwakenSwapQuote` |
| GET | `/defi/awaken/pairs` | `getAelfAwakenPair` |
| GET | `/wallets/{walletId}/defi/awaken/positions` | `getAelfAwakenLiquidityPositions` |
| POST | `/defi/awaken/swaps/prepare` | `prepareAelfAwakenSwap` |
| POST | `/defi/awaken/swaps/send` | `sendAelfAwakenSwap` |

`prepareAelfAwakenSwap` returns either a target swap intent or a bounded allowance prerequisite intent. Both use the same prepare/approval/send response envelope, with an explicit `stage` field.

### TomorrowDAO (8 operationIds)

| Method | Path | operationId |
| --- | --- | --- |
| GET | `/dao/network/proposals` | `listAelfDaoNetworkProposals` |
| GET | `/dao/network/proposals/{proposalId}` | `getAelfDaoNetworkProposal` |
| GET | `/dao/proposals/{proposalId}/context` | `getAelfDaoProposalContext` |
| GET | `/dao/proposals/{proposalId}/discussions` | `listAelfDaoProposalDiscussions` |
| POST | `/dao/proposals/prepare` | `prepareAelfDaoProposal` |
| POST | `/dao/proposals/send` | `sendAelfDaoProposal` |
| POST | `/dao/votes/prepare` | `prepareAelfDaoVote` |
| POST | `/dao/votes/send` | `sendAelfDaoVote` |

### eForest/NFT (14 operationIds)

| Method | Path | operationId |
| --- | --- | --- |
| GET | `/nfts/collections/{symbol}` | `getAelfNftCollection` |
| GET | `/nfts/items/{symbol}` | `getAelfNftItem` |
| GET | `/nfts/items/{symbol}/market` | `getAelfNftMarketDetail` |
| GET | `/nfts/items/{symbol}/quote` | `getAelfNftPriceQuote` |
| POST | `/nfts/collections/prepare` | `prepareAelfNftCollectionCreate` |
| POST | `/nfts/collections/send` | `sendAelfNftCollectionCreate` |
| POST | `/nfts/items/prepare` | `prepareAelfNftItemCreate` |
| POST | `/nfts/items/send` | `sendAelfNftItemCreate` |
| POST | `/nfts/listings/prepare` | `prepareAelfNftListing` |
| POST | `/nfts/listings/send` | `sendAelfNftListing` |
| POST | `/nfts/purchases/prepare` | `prepareAelfNftPurchase` |
| POST | `/nfts/purchases/send` | `sendAelfNftPurchase` |
| POST | `/nfts/transfers/prepare` | `prepareAelfNftTransfer` |
| POST | `/nfts/transfers/send` | `sendAelfNftTransfer` |

## Persistence and State Changes / 持久化与状态

Expand `tx_intents` for both SQLite and PostgreSQL with nullable fields:

- `domain_payload_json`: canonical public typed intent payload.
- `provider_snapshot_json`: normalized public provider snapshot.
- `domain_kind`: exact domain discriminator; legacy rows derive it from `operation`.
- `workflow_id`: groups a prerequisite and a later target intent without sharing approval/dispatch.
- `workflow_stage`: `PREREQUISITE` or `TARGET` where applicable.

Extend `txOperations` and `txDispatchOperations` with:

`AWAKEN_SWAP_APPROVE`, `AWAKEN_SWAP`, `DAO_PROPOSAL_CREATE`, `DAO_VOTE`, `NFT_COLLECTION_CREATE_APPROVE`, `NFT_COLLECTION_CREATE`, `NFT_ITEM_CREATE`, `NFT_LIST_APPROVE`, `NFT_LIST`, `NFT_BUY_APPROVE`, `NFT_BUY`, `NFT_TRANSFER`.

Migration is expand-only. Existing rows, repositories and poller behavior remain compatible. The payload hash includes canonical domain payload plus provider snapshot digest; dynamic timestamps that are not part of the approval contract are excluded.

## Configuration / 配置

New configuration groups are parsed by dedicated modules and represented in readiness:

- `AWAKEN_PROVIDER_ENABLED`, API URL, swap-hook/token contract per chain, quote TTL, max slippage bps, max amount by symbol, exact allowance mode.
- `TOMORROWDAO_PROVIDER_ENABLED`, API/auth URL, DAO/proposal/vote contracts per chain, proposal target allowlist, max vote amount, proposal TTL.
- `EFOREST_PROVIDER_ENABLED`, API/CMS URL, collection/multitoken/market contracts per chain, symbol/metadata/royalty/supply/value bounds.
- Per-domain `*_WRITE_ENABLED_AELF` and `*_WRITE_ENABLED_TDVV`; all default false.

Endpoint and contract configuration is explicit. No production write readiness derives from an upstream package default or CMS response alone.

## Project Structure

```text
src/
├── adapters/
│   ├── awaken-adapter.ts
│   ├── tomorrowdao-adapter.ts
│   └── eforest-adapter.ts
├── config/
│   └── domain-providers.ts
├── domain/
│   ├── domain-intent.ts
│   ├── awaken-swap.ts
│   ├── dao-operation.ts
│   ├── nft-operation.ts
│   └── domain-contract-plan.ts
├── routes/
│   ├── awaken.ts
│   ├── dao.ts
│   └── nft.ts
├── schemas/
│   ├── awaken.ts
│   ├── dao.ts
│   └── nft.ts
└── services/
    ├── domain-intent-service.ts
    ├── awaken-service.ts
    ├── dao-service.ts
    └── nft-service.ts

provider-worker/
└── providers/
    └── domain-contract-planner.ts

scripts/provider-skill-entrypoints/
├── awaken.ts
├── tomorrowdao.ts
└── eforest.ts

tests/
├── contract/
├── integration/
├── provider-contract/
├── security/
└── unit/
```

**Structure Decision**: retain the existing single service and isolated worker. Each provider gets a narrow adapter; shared immutable-intent orchestration is centralized once, while business validation remains in domain-specific modules.

## Implementation Concern Map

### IC-01 - Dependency and Provider Runtime Boundary

- **Purpose**: Pin and bundle three TS-source packages while exporting read-only functions and schemas only.
- **Requirements**: FR-001, FR-002, FR-014, NFR-004.
- **Affected surfaces**: `package.json`, lockfile, provider entrypoints, build script, provider contract tests.
- **Depends on**: none.
- **Risks**: package source import resolution and transitive signer code entering bundles.

### IC-02 - Domain Contracts, Persistence, and Policy

- **Purpose**: Define typed payloads, snapshots, hashes, operation enums, migrations and value policies.
- **Requirements**: FR-004..FR-16, NFR-003, NFR-006, NFR-008.
- **Affected surfaces**: domain/config/schema/repository/unit-of-work modules.
- **Depends on**: IC-01 provider types and observed schemas.
- **Risks**: canonicalization mismatch, Postgres/SQLite drift, legacy row compatibility.

### IC-03 - Curated Read APIs

- **Purpose**: Add normalized Awaken, DAO and NFT reads with independent degradation.
- **Requirements**: FR-003, FR-006, FR-009, FR-016, FR-018.
- **Affected surfaces**: adapters, services, schemas, routes, app composition, readiness.
- **Depends on**: IC-01, IC-02 config.
- **Risks**: upstream response drift, API auth ambiguity, pagination abuse.

### IC-04 - Governed Prepare Workflows

- **Purpose**: Build quote/simulation-bound intents, approval summaries and explicit prerequisite stages.
- **Requirements**: FR-004, FR-005, FR-007, FR-008, FR-010..FR-12, FR-015.
- **Affected surfaces**: domain services, policy, UoW/repository and routes.
- **Depends on**: IC-02, IC-03.
- **Risks**: stale quote, allowance race, metadata/value precision and insufficient rights.

### IC-05 - Deterministic Worker Dispatch

- **Purpose**: Resolve approved operation kinds to exact contract plans and reuse encrypted signed dispatch.
- **Requirements**: FR-013, FR-014, NFR-001, NFR-003.
- **Affected surfaces**: worker contract, EOA provider, planner, dispatch service/reconciler, failpoint tests.
- **Depends on**: IC-02, IC-04.
- **Risks**: provider ABI mismatch, multi-step ambiguity, payload hash mismatch.

### IC-06 - Catalog, Security, and Operator Controls

- **Purpose**: Freeze exact 65-operation catalog, feature/readiness state, architecture denials and redaction.
- **Requirements**: FR-016..FR-19, NFR-002, NFR-007, NFR-008.
- **Affected surfaces**: catalog, OpenAPI, readiness, doctor, secret scan, security tests.
- **Depends on**: IC-03..IC-05.
- **Risks**: accidental generic tool exposure or enabled-but-not-ready writes.

### IC-07 - Documentation and Live Evidence

- **Purpose**: Publish bilingual usage/acceptance docs and run safe live checks.
- **Requirements**: FR-020 and Definition of Done.
- **Affected surfaces**: README files, operator guide, API generator, live checklist/evidence.
- **Depends on**: all prior concerns.
- **Risks**: unavailable DAO/NFT fixture, irreversible mainnet action, sensitive fixture leakage.

## Test-First and Verification Strategy / 测试与验证

1. Contract RED: expected 65 exact operationIds, strict send schemas, no forbidden generic IDs.
2. Domain RED: decimal strings, slippage/amount/deadline/recipient, proposal/vote and NFT bounds, canonical snapshot hash.
3. Adapter RED: pinned fixture normalization, timeout/circuit breaker and secret/provider-error sanitization.
4. Integration RED: read routes, owner isolation, idempotent prepare, prerequisite stage, expiry and cross-send rejection.
5. Worker RED: each new operation resolves only allowed contract/method/params; tampered snapshots fail before signing.
6. Concurrency/failpoint RED: 100 sends and crash matrix produce one signed digest/txId per prepareId.
7. PostgreSQL RED: two instances share one dispatch for every representative domain operation.
8. Security/architecture RED: forbidden provider imports/calls, private-key fields, raw args and generic skills fail the gate.
9. Provider smoke: bundle/import selected reads without loading CLI/MCP/signer entrypoints.
10. Live: read first, then capped tDVV transaction only where fixture and explicit operator constraints exist.

Full gate: `pnpm build`, `pnpm lint`, `pnpm test`, contract, provider, security, coverage, real PostgreSQL, dependency audit, exact catalog, docs sync and load smoke.

## Rollout and Rollback / 发布与回滚

1. Ship dependencies and read adapters with all new writes disabled.
2. Enable tDVV read and prepare in a local/private environment; confirm readiness and approval summaries.
3. Enable one write family at a time: Awaken, DAO, then NFT, only with controlled fixtures.
4. Observe dispatch/error/secret metrics; AELF writes remain disabled until separate operator approval.

Rollback sets `GATEWAY_WRITE_MODE=disabled`, waits for no in-flight domain dispatch, stops worker, and rolls back application code. Database changes are expand-only and remain readable by the previous release; no new columns are physically removed during rollback.

## Milestones and Cost / 里程碑与成本

| Milestone | Deliverable | Rough cost |
| --- | --- | --- |
| M1 | Provider bundles, config, schemas, data migration | 4-6 engineer-days |
| M2 | Curated reads and readiness | 4-6 engineer-days |
| M3 | Awaken governed swap and allowance prerequisite | 5-7 engineer-days |
| M4 | TomorrowDAO proposal/vote | 5-7 engineer-days |
| M5 | NFT create/list/buy/transfer | 7-10 engineer-days |
| M6 | Security, concurrency/Postgres, docs and live evidence | 5-8 engineer-days |

Total estimate: 30-44 engineer-days plus external fixture wait time. Work packages may run in parallel only after shared contracts and migration are reviewed.

## Exit Criteria / 退出标准

- Exact catalog is 65/65 and all existing 38 contracts remain compatible.
- Selected provider reads run through pinned bundles and bounded adapters.
- Every enabled write has typed prepare, human approval, prepareId-only send and deterministic worker plan.
- Concurrency/failpoint/Postgres tests show one signed digest and txId per prepareId.
- Secret findings and generic provider operationIds are zero.
- Documentation and doctor match runtime readiness.
- Live evidence records PASS or exact `BLOCKED_EXTERNAL`; no unsupported capability is labeled complete.
