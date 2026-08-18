# Work Packages: Test Assets DAO NFT Closure

**Mission**: `18-test-assets-dao-nft-closure-01KZXA8T`
**Planning/base branch**: `codex/18-test-assets-dao-nft-closure`
**Merge target**: `codex/18-test-assets-dao-nft-closure`
**Method**: Acceptance-first, RED -> GREEN -> REFACTOR, independent review per WP

## Delivery Strategy

Build the closed persistence/config foundation first. Then implement DAO create, NFT-specific SEED acquisition, and the fixture state machine on independent ownership surfaces. Integrate them only after all three pass review. Before live execution, apply the independently reviewed WP07 correction that keeps NFT SEED acquisition on AELF while moving the NFT collection lifecycle to tDVV and separating item supply from trade quantity. Real chain execution remains a final serialized WP after automated, security, evidence, and fresh cap gates are green.

No WP may push, merge to `main`, expose signer material, call official write skills directly, or broadcast outside WP06. WP07 is code/tests/docs only and must prove zero prepare/sign/send/broadcast. A confirmed live effect is never replayed or rewritten as a different case.

## Subtask Index

| ID | Description | WP | Parallel |
|---|---|---|---|
| T001 | Capture RED closed-catalog and migration compatibility tests | WP01 | No |
| T002 | Add typed operations and asset/config contracts | WP01 | No |
| T003 | Migrate SQLite/PostgreSQL persistence and workflow uniqueness | WP01 | No |
| T004 | Extend approval projection, intent metadata, and worker planner | WP01 | No |
| T005 | Prove foundation compatibility and security gates | WP01 | No |
| T006 | Capture RED DAO create route and policy behavior | WP02 | Yes |
| T007 | Implement descriptor-bound CreateDAO codec and reader | WP02 | Yes |
| T008 | Implement governed DAO create prepare/send routes | WP02 | Yes |
| T009 | Bind DAO postconditions to harmless proposal and vote | WP02 | Yes |
| T010 | Prove DAO fail-closed and exactly-once gates | WP02 | Yes |
| T011 | Capture RED NFT-type quote and purchase behavior | WP03 | Yes |
| T012 | Implement explicit NFT collection SEED quote normalization | WP03 | Yes |
| T013 | Implement capped NFT SEED approval/purchase workflow | WP03 | Yes |
| T014 | Bind confirmed NFT SEED to collection create/sync | WP03 | Yes |
| T015 | Prove NFT identity, allowance, and dispatch gates | WP03 | Yes |
| T016 | Capture RED fixture ledger, cap, and restart behavior | WP04 | Yes |
| T017 | Implement closed fixture plan, states, and exposure ledgers | WP04 | Yes |
| T018 | Implement readiness and predecessor revalidation | WP04 | Yes |
| T019 | Implement serialized LOCAL approval runner protocol | WP04 | Yes |
| T020 | Implement positive public fixture evidence projection | WP04 | Yes |
| T021 | Prove crash, duplicate, cap, and secret invariants | WP04 | Yes |
| T022 | Compose DAO/NFT/fixture services in the production app | WP05 | No |
| T023 | Add isolated candidate CLI, plan builder, and config doctor | WP05 | No |
| T024 | Add fixture evidence schema and atomic publisher | WP05 | No |
| T025 | Synchronize OpenAPI, catalogs, security, and operator docs | WP05 | No |
| T026 | Bridge confirmed fixtures into a fresh exact-14 plan | WP05 | No |
| T027 | Run full automated and deletion-sensitive release gates | WP05 | No |
| T032 | Capture RED chain-placement and supply/quantity separation tests | WP07 | No |
| T033 | Move NFT collection approval/create execution to tDVV | WP07 | No |
| T034 | Split item total supply 10,000 from trade quantity 1 | WP07 | No |
| T035 | Scope production NFT readiness to the actual tDVV contract set | WP07 | No |
| T036 | Run focused, deletion-sensitive, and full release gates | WP07 | No |
| T028 | Build isolated runtime and run fresh read-only preflight | WP06 | No |
| T029 | Execute the confirmed fixture graph serially | WP06 | No |
| T030 | Rebuild exact-14 and publish public transaction evidence | WP06 | No |
| T031 | Verify safe shutdown and record actual terminal state | WP06 | No |

## WP01: Closed Operation And Persistence Foundation

**Priority**: P0
**Prompt**: `tasks/WP01-closed-operation-persistence-foundation.md`
**Dependencies**: none
**Independent test**: New operation/config/persistence/projection contracts pass across SQLite/PostgreSQL and old intents remain readable while every new write switch defaults disabled.
**Estimated prompt size**: 260-360 lines

- [x] T001 Capture RED closed-catalog and migration compatibility tests (WP01)
- [x] T002 Add typed operations and asset/config contracts (WP01)
- [x] T003 Migrate SQLite/PostgreSQL persistence and workflow uniqueness (WP01)
- [x] T004 Extend approval projection, intent metadata, and worker planner (WP01)
- [x] T005 Prove foundation compatibility and security gates (WP01)

Implementation sketch: define the closed operation names and NFT asset-type contract, update config validation, migrate both repository backends, then update projection/provider-worker exhaustiveness. Do not add DAO/NFT routes in this WP.

Risks: legacy CHECK constraints, enum drift across dispatch tables, broad approval schemas, default-enabled writes, atomic/display amount confusion.

## WP02: Governed DAO Creation

**Priority**: P0
**Prompt**: `tasks/WP02-governed-dao-creation.md`
**Dependencies**: WP01
**Independent test**: An authenticated seller can prepare one descriptor-bound tDVV `DAO_CREATE`, receive a safe immutable preview, approve/send by prepareId only, and reconcile a DAO whose Token/mechanism/thresholds exactly match; arbitrary/unsafe inputs fail before persistence.
**Estimated prompt size**: 300-420 lines

- [x] T006 Capture RED DAO create route and policy behavior (WP02)
- [x] T007 Implement descriptor-bound CreateDAO codec and reader (WP02)
- [x] T008 Implement governed DAO create prepare/send routes (WP02)
- [x] T009 Bind DAO postconditions to harmless proposal and vote (WP02)
- [x] T010 Prove DAO fail-closed and exactly-once gates (WP02)

Implementation sketch: model stable `ONE_TOKEN_TEST` policy, map it through current descriptors, encode/decode before persistence, add prepare/send, reconcile daoId/readback, and constrain the follow-on proposal to the new DAO `UpdateMetadata` path.

Parallel opportunity: runs alongside WP03 and WP04 after WP01.

Risks: threshold ABI drift, wrong enum values, daoId log decoding, accepting provider-only success, arbitrary proposal target leakage.

## WP03: NFT Collection SEED Acquisition

**Priority**: P0
**Prompt**: `tasks/WP03-nft-collection-seed-acquisition.md`
**Dependencies**: WP01
**Independent test**: NFT collection symbols use an explicit `NFT` quote, exact ELF allowance if needed, one confirmed Buy and ownership proof; the existing TokenAdapter collection path accepts only matching confirmed NFT SEED evidence.
**Estimated prompt size**: 300-420 lines

- [x] T011 Capture RED NFT-type quote and purchase behavior (WP03)
- [x] T012 Implement explicit NFT collection SEED quote normalization (WP03)
- [x] T013 Implement capped NFT SEED approval/purchase workflow (WP03)
- [x] T014 Bind confirmed NFT SEED to collection create/sync (WP03)
- [x] T015 Prove NFT identity, allowance, and dispatch gates (WP03)

Implementation sketch: generalize only safe shared quote/Buy primitives, persist asset type and provider token type, add NFT-specific endpoints, reconcile SEED logs/views, then strengthen collection prerequisite binding.

Parallel opportunity: runs alongside WP02 and WP04 after WP01.

Risks: eForest 0.4.3 defaults to FT, NFT symbol format differences, stale quote, accidental SEED reuse, collection sync race.

## WP04: Bounded Fixture State And Runner

**Priority**: P0
**Prompt**: `tasks/WP04-bounded-fixture-state-runner.md`
**Dependencies**: WP01
**Independent test**: A synthetic two-wallet fixture plan executes through published Gateway seams with separate AELF/tDVV reservations, immutable predecessors, durable LOCAL approval, restart reconciliation, zero duplicate send, and allowlisted public output.
**Estimated prompt size**: 360-480 lines

- [x] T016 Capture RED fixture ledger, cap, and restart behavior (WP04)
- [x] T017 Implement closed fixture plan, states, and exposure ledgers (WP04)
- [x] T018 Implement readiness and predecessor revalidation (WP04)
- [x] T019 Implement serialized LOCAL approval runner protocol (WP04)
- [x] T020 Implement positive public fixture evidence projection (WP04)
- [x] T021 Prove crash, duplicate, cap, and secret invariants (WP04)

Implementation sketch: build a sibling domain to exact-14, not catalog extensions. Parse a closed plan, persist a private `0600` ledger, reserve per-chain exposure, drive only injected Gateway interfaces, reconcile before progress, and project only public facts.

Parallel opportunity: runs alongside WP02 and WP03 after WP01.

Risks: double-counted allowance/value, replay after restart, seller/buyer identity collapse, provider response treated as confirmation, private ledger leakage.

## WP05: Production Composition And Evidence Contracts

**Priority**: P1
**Prompt**: `tasks/WP05-production-composition-evidence-contracts.md`
**Dependencies**: WP02, WP03, WP04
**Independent test**: An isolated production-like candidate composes all new readers/writers and fixture runner with writes disabled by default; CLI preflight, publisher, docs, and fresh exact-14 bridge pass black-box/security/deletion gates without a live broadcast.
**Estimated prompt size**: 340-480 lines

- [x] T022 Compose DAO/NFT/fixture services in the production app (WP05)
- [x] T023 Add isolated candidate CLI, plan builder, and config doctor (WP05)
- [x] T024 Add fixture evidence schema and atomic publisher (WP05)
- [x] T025 Synchronize OpenAPI, catalogs, security, and operator docs (WP05)
- [x] T026 Bridge confirmed fixtures into a fresh exact-14 plan (WP05)
- [x] T027 Run full automated and deletion-sensitive release gates (WP05)

Implementation sketch: wire reviewed components into runtime config/app, add an operator CLI with preflight-only default, publish schema-bound fixture evidence, update all behavior docs, and generate rather than mutate exact-14 inputs.

Risks: current runtime config mutation, route/catalog drift, evidence schema overexposure, live side effect during tests, stale docs.

## WP07: tDVV Limited-Edition NFT Correction

**Priority**: P0 / corrective prerequisite
**Prompt**: `tasks/WP07-tdvv-limited-edition-nft-correction.md`
**Dependencies**: WP05
**Independent test**: An isolated candidate retains AELF NFT SEED acquisition but prepares collection approval/create only on tDVV, creates one `10000`-supply item, lists/buys/returns only quantity `1`, and does not require unused AELF NFT endpoints; all write counters remain zero under tests.
**Estimated prompt size**: 260-380 lines

- [x] T032 Capture RED chain-placement and supply/quantity separation tests (WP07)
- [x] T033 Move NFT collection approval/create execution to tDVV (WP07)
- [x] T034 Split item total supply 10,000 from trade quantity 1 (WP07)
- [x] T035 Scope production NFT readiness to the actual tDVV contract set (WP07)
- [x] T036 Run focused, deletion-sensitive, and full release gates (WP07)

Implementation sketch: update the closed fixture step catalog and prepare resolver, relax only the mission collection execution policy from AELF to tDVV, introduce separate immutable `itemSupply` and `tradeQuantity` fields, select the tDVV NFT contracts for successor reads, and preserve AELF Symbol Market SEED quote/purchase semantics. Cover each behavior with RED-first and deletion-sensitive tests before release gates.

Risks: basing from stale lane-f instead of approved lane-e, treating AELF SEED purchase as AELF NFT execution, requiring both NFT contract sets when only tDVV is used, sending `10000` as listing/buy/transfer quantity, or weakening collection SEED evidence.

## WP06: Controlled Live Fixture And Exact-14 Closure

**Priority**: P1 / operator-authorized live stage
**Prompt**: `tasks/WP06-controlled-live-fixture-exact14-closure.md`
**Dependencies**: WP07
**Independent test**: Fresh preflight proves both caps and every prerequisite, each executed intent has at most one confirmed public effect, exact-14 publishes 14 truthful rows, Mobile count remains zero, and all writes finish disabled.
**Estimated prompt size**: 240-340 lines

- [ ] T028 Build isolated runtime and run fresh read-only preflight (WP06)
- [ ] T029 Execute the confirmed fixture graph serially (WP06)
- [ ] T030 Rebuild exact-14 and publish public transaction evidence (WP06)
- [ ] T031 Verify safe shutdown and record actual terminal state (WP06)

Implementation sketch: use the existing two disposable EOA signers without reading their secrets, run a fresh cap/identity/descriptor preflight, broadcast only when all gates are READY, reconcile every effect before the next prepare, then publish and close safely.

Risks: two SEED quotes exceed 4.75 ELF after fee reserve, buyer balance/allowance changes, descriptor/provider drift, pending/ambiguous transaction, partial but irreversible fixture completion.

## Dependency Graph

```text
WP01
 |-- WP02 --\
 |-- WP03 ----> WP05 -> WP07 -> WP06
 `-- WP04 --/
```

## Acceptance Boundary

- WP01-WP05 and WP07 are automated/code/documentation work and must not broadcast.
- WP06 may broadcast only after its fresh read-only preflight is entirely READY and both chain caps hold.
- AELF cap: `475000000` raw ELF (`4.75 ELF`).
- tDVV cap: `25000000` raw ELF (`0.25 ELF`).
- Public test wallet addresses are allowed; all signer, credential, raw provider, internal approval, signed transaction, and private ledger material remains forbidden.
- Completion requires actual chain truth. A typed blocker or quarantine is truthful but does not satisfy fixture success criteria.
