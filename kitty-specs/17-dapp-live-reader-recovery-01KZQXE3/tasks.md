# Work Packages: 17-dapp-live-reader-recovery-01KZQXE3

## Subtask Index

| ID | Description | Work Package | Parallel |
|---|---|---|---|
| T001 | Record pinned upstream provider-contract provenance | WP01 | No | [D] | [D] | [D] |
| T002 | Add deletion-sensitive curated export and fixture tests | WP01 | No | [D] |
| T003 | Repair Awaken pair/quote direction and amount normalization | WP02 | Yes | [D] |
| T004 | Bind Awaken liquidity, wallet balance and exact allowance | WP02 | Yes | [D] |
| T005 | Repair bounded DAO proposal discovery/detail normalization | WP03 | Yes | [D] |
| T006 | Bind exact active proposal and voter context facts | WP03 | Yes | [D] |
| T007 | Repair eForest collection/item/listing/quote reads | WP04 | Yes | [D] |
| T008 | Bind NFT ownership, SEED, recipient, balance and allowance facts | WP04 | Yes | [D] |
| T009 | Define read-only Token cap proposal and closed facts | WP05 | Yes | [D] |
| T010 | Read MainChain funding, SEED ownership, authority and create/sync state | WP05 | Yes | [D] |
| T011 | Compose all recovered readers through authenticated Gateway routes | WP06 | No | [D] |
| T012 | Prove deletion-sensitive exact-14 no-write behavior | WP06 | No | [D] |
| T013 | Run fresh read-only preflight and publish truthful evidence | WP06 | No | [D] |
| T014 | Execute each freshly READY ordinary tDVV case serially | WP07 | No |
| T015 | Reconcile exactly-one effects and publish txId/AElfScan evidence | WP07 | No |
| T016 | Restore disabled posture and close all repository gates | WP07 | No |

---

## Work Package WP01: Versioned provider contract baseline

**Goal**: Make the exact upstream read contracts reviewable and deletion-sensitive without treating upstream simulated results as Gateway live PASS.

**Priority**: P0 contract foundation

**Independent Test**: Removing one required curated export, package version, request field or identity invariant makes the provider-contract suite fail while fixtures contain no secret or raw live payload.

**Dependencies**: None

**Requirement Refs**: FR-001, FR-007, NFR-002, NFR-003, NFR-007, NFR-008, C-002, C-003

**Plan Concerns**: IC-01

**Owned Files**: `tests/fixtures/provider-contracts/**`, `tests/provider-contract/domain-provider-bundles.test.ts`, new provider-contract provenance tests, `scripts/build-provider-skills.mjs` only if a missing read export is proven

**Included Subtasks**: T001, T002

**Prompt**: `tasks/WP01-versioned-provider-contract-baseline.md`

---

## Work Package WP02: Awaken live reader recovery

**Goal**: Produce complete, identity-bound `AWAKEN-01` pair, quote, liquidity, balance and allowance facts through curated reads.

**Priority**: P0 reader recovery

**Independent Test**: A production-shaped tDVV ELF/USDT route evaluates READY; reversed pair order, amount/decimals drift, contract drift, zero liquidity or missing allowance produce the exact safe outcome, and read failures remain DEFECT.

**Dependencies**: WP01

**Requirement Refs**: FR-002, FR-007, FR-008, NFR-001, NFR-002, NFR-003, C-001, C-002

**Plan Concerns**: IC-02

**Owned Files**: `src/adapters/awaken-adapter.ts`, Awaken read service/route/schema where required, Awaken provider-contract/unit tests; no live composition edits

**Included Subtasks**: T003, T004

**Prompt**: `tasks/WP02-awaken-live-reader-recovery.md`

---

## Work Package WP03: TomorrowDAO live reader recovery

**Goal**: Produce exact active proposal and current voter-context facts for `DAO-02`, while preserving truthful `DAO-01` prerequisites.

**Priority**: P0 reader recovery

**Independent Test**: Bounded list/detail/context reads select exactly one identity-matching active proposal and reject ambiguous, inactive, mismatched or unauthorized candidates before prepare.

**Dependencies**: WP01

**Requirement Refs**: FR-003, FR-007, FR-008, FR-013, NFR-001, NFR-002, NFR-003, C-001, C-002

**Plan Concerns**: IC-03

**Owned Files**: `src/adapters/tomorrowdao-adapter.ts`, DAO read service/route/schema where required, DAO provider-contract/unit tests; no live composition edits

**Included Subtasks**: T005, T006

**Prompt**: `tasks/WP03-tomorrowdao-live-reader-recovery.md`

---

## Work Package WP04: eForest NFT live reader recovery

**Goal**: Produce distinct typed collection, item, listing, purchase and transfer observations for `NFT-01..05`.

**Priority**: P0 reader recovery

**Independent Test**: Production-shaped eForest and chain reads prove symbol availability, exact ownership/listing/quote/recipient state and reject ambiguity, stale quote, identity drift or missing rights without returning fabricated facts.

**Dependencies**: WP01

**Requirement Refs**: FR-004, FR-007, FR-008, NFR-001, NFR-002, NFR-003, C-001, C-002

**Plan Concerns**: IC-04

**Owned Files**: `src/adapters/eforest-adapter.ts`, `src/adapters/eforest-runtime-sdk.ts`, NFT read service/route/schema where required, eForest/NFT provider-contract tests; no live composition edits

**Included Subtasks**: T007, T008

**Prompt**: `tasks/WP04-eforest-nft-live-reader-recovery.md`

---

## Work Package WP05: MainChain Token readiness and cap

**Goal**: Replace static TOKEN-02/03 facts with current MainChain funding, SEED, create authority/config and complete unapproved cap observations; keep TOKEN-04 tied to confirmed sync state.

**Priority**: P0 authorization boundary

**Independent Test**: Current quote/funding/fee/reserve/allowance produces an immutable `UNAPPROVED` cap proposal; confirmed SEED/create state is accepted only from exact chain evidence; missing/stale parts prevent prepare and create zero effects.

**Dependencies**: WP01

**Requirement Refs**: FR-005, FR-006, FR-008, FR-012, FR-013, NFR-003, NFR-005, NFR-008, C-004, C-007

**Plan Concerns**: IC-05

**Owned Files**: `src/domain/live-case-readiness.ts`, `src/adapters/domain-chain-read-adapter.ts`, narrow Token read service/route/schema, Token provider-contract/unit tests; no live composition edits

**Included Subtasks**: T009, T010

**Prompt**: `tasks/WP05-mainchain-token-readiness-cap.md`

---

## Work Package WP06: Production composition and exact-14 preflight

**Goal**: Bind all recovered domain reads into the real live runtime, eliminate the nine targeted GATE_DEFECT outcomes and publish a fresh no-Mobile, zero-write exact-14 observation.

**Priority**: P0 integration truth

**Independent Test**: A black-box production composition run observes each required authenticated route/export, yields 14 canonical rows and zero targeted GATE_DEFECT, while deleting any domain binding fails the test and all write/Mobile counters remain zero.

**Dependencies**: WP02, WP03, WP04, WP05

**Requirement Refs**: FR-007, FR-008, FR-009, FR-012, FR-013, FR-014, NFR-001, NFR-002, NFR-003, NFR-004, NFR-007, NFR-008, NFR-009, C-004, C-006, C-008

**Plan Concerns**: IC-06

**Owned Files**: `scripts/live-acceptance.ts`, `scripts/publish-live-evidence.ts`, `tests/ops/live-acceptance-production-composition.test.ts`, relevant runner/evidence/security tests, read-only ledger/evidence and operator docs

**Included Subtasks**: T011, T012, T013

**Prompt**: `tasks/WP06-production-composition-exact14-preflight.md`

---

## Work Package WP07: Bounded no-Mobile live execution

**Goal**: Execute every freshly READY ordinary tDVV case once within approved caps, reconcile exactly one effect, publish public transaction evidence and leave the service safely disabled.

**Priority**: P1 controlled acceptance

**Independent Test**: Each executed case has fresh READY facts, one LOCAL approval, at most one signing/broadcast/effect and a public txId/AElfScan reference; blocked/non-replay/Token-unapproved cases have zero write actions; final flags are all false.

**Dependencies**: WP06

**Requirement Refs**: FR-010, FR-011, FR-012, FR-013, FR-014, NFR-005, NFR-006, NFR-007, NFR-008, NFR-009, C-004, C-005, C-006, C-007, C-008, C-009

**Plan Concerns**: IC-07

**Owned Files**: controlled live plan/private ledger, allowlisted public evidence, acceptance report/checklist/operator docs; production code only if a verified execution defect requires a reviewed fix cycle

**Included Subtasks**: T014, T015, T016

**Prompt**: `tasks/WP07-bounded-no-mobile-live-execution.md`

---

## Dependency Summary

```text
WP01 -> WP02 --\
     -> WP03 ---\
     -> WP04 ----> WP06 -> WP07
     -> WP05 ---/
```

WP02-WP05 own disjoint provider/domain surfaces and may proceed after WP01. WP06 alone owns shared production composition. WP07 cannot begin until the fresh exact-14 read-only evidence is accepted.
