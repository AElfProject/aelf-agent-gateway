# Tasks: Governed EOA DeFi, DAO, and NFT Capabilities

## Branch Contract

- Planning/base branch: `codex/10-v0-3-0-agent-defi-dao-nft`
- Mission target branch: `codex/10-v0-3-0-agent-defi-dao-nft`
- Pull-request merge target: `main`
- Spec Kitty allocates isolated WP lanes after task finalization.
- Each WP requires at least one implementation commit and an independent review.

## Subtask Index

| ID | Description | WP | Parallel |
| --- | --- | --- | --- |
| T001 | Pin and lock the three official provider packages | WP01 | No |
| T002 | Bundle read-only provider entrypoints and block signer/generic imports | WP01 | No |
| T003 | Add strict per-domain/per-chain configuration and readiness contracts | WP01 | Yes |
| T004 | Freeze 65-operation and worker-domain contracts as planning artifacts/tests | WP01 | Yes |
| T005 | Add provider import/build/config RED tests | WP01 | Yes |
| T006 | Define canonical domain payloads, snapshots, hashes and policy values | WP02 | No |
| T007 | Expand SQLite/Postgres intent schema and migration | WP02 | No |
| T008 | Add repository/UoW support for domain and workflow metadata | WP02 | No |
| T009 | Preserve legacy intent compatibility and spend aggregation | WP02 | No |
| T010 | Add domain hash/policy/repository parity RED tests | WP02 | Yes |
| T011 | Implement Awaken read adapter and normalization | WP03 | Yes |
| T012 | Implement TomorrowDAO read adapter and normalization | WP03 | Yes |
| T013 | Implement eForest read adapter and normalization | WP03 | Yes |
| T014 | Add curated read schemas/services/routes with owner isolation | WP03 | No |
| T015 | Add timeout/circuit-breaker/provider-contract/read route tests | WP03 | Yes |
| T016 | Define exact-input swap and allowance prerequisite policy | WP04 | No |
| T017 | Implement quote/snapshot-bound Awaken prepare | WP04 | No |
| T018 | Implement prepareId-only Awaken send through injected dispatch | WP04 | No |
| T019 | Add swap precision/slippage/expiry/idempotency/allowance tests | WP04 | Yes |
| T020 | Add Awaken black-box route tests and approval summaries | WP04 | Yes |
| T021 | Define typed DAO proposal and vote policy/contracts | WP05 | No |
| T022 | Implement proposal-create prepare/send | WP05 | No |
| T023 | Implement vote prepare/send | WP05 | No |
| T024 | Add DAO target/option/amount/expiry/idempotency tests | WP05 | Yes |
| T025 | Add DAO black-box route tests and approval summaries | WP05 | Yes |
| T026 | Define typed NFT create/list/buy/transfer policy/contracts | WP06 | No |
| T027 | Implement collection/item create prepare/send | WP06 | No |
| T028 | Implement listing and transfer prepare/send | WP06 | Yes |
| T029 | Implement purchase prerequisite and buy prepare/send | WP06 | No |
| T030 | Add NFT precision/rights/value/expiry/idempotency tests | WP06 | Yes |
| T031 | Extend closed worker operation contract and deterministic planner | WP07 | No |
| T032 | Route new operations through worker journal and DispatchService | WP07 | No |
| T033 | Add 100-way concurrency, crash matrix and Postgres tests | WP07 | No |
| T034 | Compose all routes/providers and exact 65 catalog | WP07 | No |
| T035 | Extend readiness, metrics, architecture and secret gates | WP07 | Yes |
| T036 | Update bilingual README and generated API list | WP08 | No |
| T037 | Update operator/security/configuration/rollback docs | WP08 | Yes |
| T038 | Add sanitized provider doctor and live fixture checklist | WP08 | Yes |
| T039 | Run full automated release matrix and dependency audit | WP08 | No |
| T040 | Run permitted live reads/writes and record PASS/BLOCKED_EXTERNAL evidence | WP08 | No |

## WP01 - Provider Dependency and Contract Foundation

**Priority**: P0  
**Dependencies**: none  
**Prompt**: `tasks/WP01-provider-dependency-contracts.md`  
**Requirement refs**: FR-001, FR-002, FR-014, FR-016  
**Independent Test**: Exact packages bundle selected read APIs under Node 20 without importing MCP/CLI/signer entrypoints; invalid write configuration fails closed.

- [x] T001 Pin and lock the three official provider packages (WP01)
- [x] T002 Bundle read-only provider entrypoints and block signer/generic imports (WP01)
- [x] T003 Add strict per-domain/per-chain configuration and readiness contracts (WP01)
- [x] T004 Freeze 65-operation and worker-domain contracts as planning artifacts/tests (WP01)
- [x] T005 Add provider import/build/config RED tests (WP01)

## WP02 - Domain Intent, Policy, and Persistence

**Priority**: P0  
**Dependencies**: WP01  
**Prompt**: `tasks/WP02-domain-intent-persistence.md`  
**Requirement refs**: FR-012, FR-013, FR-015, FR-019  
**Independent Test**: SQLite and PostgreSQL persist identical canonical payload/snapshot/workflow data; legacy intents remain readable and tampering changes the verified hash.

- [x] T006 Define canonical domain payloads, snapshots, hashes and policy values (WP02)
- [x] T007 Expand SQLite/Postgres intent schema and migration (WP02)
- [x] T008 Add repository/UoW support for domain and workflow metadata (WP02)
- [x] T009 Preserve legacy intent compatibility and spend aggregation (WP02)
- [x] T010 Add domain hash/policy/repository parity RED tests (WP02)

## WP03 - Curated Provider Read APIs

**Priority**: P1  
**Dependencies**: WP01, WP02  
**Prompt**: `tasks/WP03-curated-provider-reads.md`  
**Requirement refs**: FR-003, FR-006, FR-009, FR-018  
**Independent Test**: The 13 new read operations return normalized bounded values, reject unknown/secret data and degrade independently on timeout or missing configuration.

- [x] T011 Implement Awaken read adapter and normalization (WP03)
- [x] T012 Implement TomorrowDAO read adapter and normalization (WP03)
- [x] T013 Implement eForest read adapter and normalization (WP03)
- [x] T014 Add curated read schemas/services/routes with owner isolation (WP03)
- [x] T015 Add timeout/circuit-breaker/provider-contract/read route tests (WP03)

## WP04 - Governed Awaken Swap

**Priority**: P0  
**Dependencies**: WP02, WP03  
**Prompt**: `tasks/WP04-governed-awaken-swap.md`  
**Requirement refs**: FR-004, FR-005, FR-013, FR-015  
**Independent Test**: Prepare fixes route/min output/deadline and returns either exact allowance prerequisite or swap intent; send accepts only prepareId and never re-quotes.

- [x] T016 Define exact-input swap and allowance prerequisite policy (WP04)
- [x] T017 Implement quote/snapshot-bound Awaken prepare (WP04)
- [x] T018 Implement prepareId-only Awaken send through injected dispatch (WP04)
- [x] T019 Add swap precision/slippage/expiry/idempotency/allowance tests (WP04)
- [x] T020 Add Awaken black-box route tests and approval summaries (WP04)

## WP05 - Governed TomorrowDAO Proposal and Vote

**Priority**: P0  
**Dependencies**: WP02, WP03  
**Prompt**: `tasks/WP05-governed-dao-proposal-vote.md`  
**Requirement refs**: FR-007, FR-008, FR-013, FR-015  
**Independent Test**: Typed proposal/vote inputs bind exact contracts/methods/values/options/expiry and cross-route or expired sends fail before worker access.

- [x] T021 Define typed DAO proposal and vote policy/contracts (WP05)
- [x] T022 Implement proposal-create prepare/send (WP05)
- [x] T023 Implement vote prepare/send (WP05)
- [x] T024 Add DAO target/option/amount/expiry/idempotency tests (WP05)
- [x] T025 Add DAO black-box route tests and approval summaries (WP05)

## WP06 - Governed NFT Lifecycle

**Priority**: P0  
**Dependencies**: WP02, WP03  
**Prompt**: `tasks/WP06-governed-nft-lifecycle.md`  
**Requirement refs**: FR-010, FR-011, FR-013, FR-015  
**Independent Test**: Collection/item creation, listing, purchase and transfer create typed immutable intents; `NFT_LIST_APPROVE`, single-item `BatchBuyNow`, `NFT_BUY_NO_FILL`, explicit allowances, and all value/recipient/expiry checks are enforced.

- [x] T026 Define typed NFT create/list/buy/transfer policy/contracts (WP06)
- [x] T027 Implement collection/item create prepare/send (WP06)
- [x] T028 Implement listing and transfer prepare/send (WP06)
- [x] T029 Implement purchase prerequisite and buy prepare/send (WP06)
- [x] T030 Add NFT precision/rights/value/expiry/idempotency tests (WP06)

## WP07 - Deterministic Dispatch, Composition, and Security Gates

**Priority**: P0  
**Dependencies**: WP04, WP05, WP06  
**Prompt**: `tasks/WP07-dispatch-composition-security.md`  
**Requirement refs**: FR-014, FR-016, FR-017, FR-018, FR-019  
**Independent Test**: All new writes map to exact worker plans; 100 concurrent/failpoint/two-instance sends produce one signed digest and txId; runtime catalog is exactly 65 with no generic skills.

- [x] T031 Extend closed worker operation contract and deterministic planner (WP07)
- [x] T032 Route new operations through worker journal and DispatchService (WP07)
- [x] T033 Add 100-way concurrency, crash matrix and Postgres tests (WP07)
- [x] T034 Compose all routes/providers and exact 65 catalog (WP07)
- [x] T035 Extend readiness, metrics, architecture and secret gates (WP07)

## WP08 - Documentation, Doctor, and Live Evidence

**Priority**: P1  
**Dependencies**: WP07  
**Prompt**: `tasks/WP08-docs-doctor-live-evidence.md`  
**Requirement refs**: FR-020  
**Independent Test**: Generated bilingual catalog equals runtime OpenAPI; doctor is read-only; release evidence records actual PASS/BLOCKED_EXTERNAL results with zero secret findings.

- [x] T036 Update bilingual README and generated API list (WP08)
- [x] T037 Update operator/security/configuration/rollback docs (WP08)
- [x] T038 Add sanitized provider doctor and live fixture checklist (WP08)
- [x] T039 Run full automated release matrix and dependency audit (WP08)
- [x] T040 Run permitted live reads/writes and record PASS/BLOCKED_EXTERNAL evidence (WP08)

## Dependency Summary

```text
WP01 -> WP02 -> WP03 -> WP04 --+
                  |      WP05 --+-> WP07 -> WP08
                  +----> WP06 --+
```

WP04, WP05 and WP06 are parallel-safe after shared persistence and read adapters are complete. WP07 owns shared worker/composition/catalog files to avoid concurrent edits to the security-critical integration boundary.
