# Implementation Plan: Test Assets DAO NFT Closure

**Branch**: `codex/18-test-assets-dao-nft-closure` | **Date**: 2026-08-13 | **Spec**: `kitty-specs/18-test-assets-dao-nft-closure-01KZXA8T/spec.md`
**Input**: Confirmed Mission 18 specification, Mission 17 live-reader baseline, exact-pinned official TomorrowDAO/eForest packages, deployed contract descriptors, and operator-approved AELF/tDVV caps.

## Summary

Extend the existing governed Gateway rather than dispatching official write skills directly. Add typed `DAO_CREATE` and NFT-specific SEED quote/purchase operations to the current domain-intent, durable LOCAL approval, prepareId-only dispatch, public-node reconciliation, and approval-projection boundaries. Add a separate bounded fixture runner that owns the FT -> DAO/proposal/vote and NFT collection/item/list/buy/return dependency graph, two public test-wallet roles, per-chain ELF caps, and immutable predecessor evidence. The NFT SEED prerequisite remains on the AELF Symbol Market, while collection approval/create, the single 10,000-supply item, and all trade operations execute on tDVV with trade quantity fixed independently at one. Once fixtures are confirmed, generate a fresh canonical exact-14 plan and reuse the existing live-acceptance runner without changing its 14-row catalog semantics.

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js >=20; ESM; Bun only for the already isolated provider worker build/runtime tests
**Primary Dependencies**: Fastify 5, Zod 4, aelf-sdk 3.5.1-beta.0, Drizzle ORM 0.45, Vitest 4; exact-pinned `@tomorrowdao/agent-skills` 0.2.0 and `@eforest-finance/agent-skills` 0.4.3 as reviewed contract references
**Storage**: Existing SQLite/PostgreSQL intent, approval, dispatch, and reconciliation repositories; a private outside-repository `0600` fixture ledger; allowlisted public JSON/Markdown evidence; schema migration required for new operation enums and workflow indexes
**Testing**: Acceptance-first and RED -> GREEN -> REFACTOR; black-box route tests, domain policy/unit tests, provider/descriptor contract tests, SQLite/PostgreSQL repository tests, failpoint/exactly-once tests, security/secret scans, typecheck/build/docs/evidence parity gates, then controlled read-only and live preflight
**Target Platform**: Local/private Node.js Gateway and CLI on macOS/Linux using configured production AELF/tDVV public RPC, TomorrowDAO contracts, eForest API/contracts, and the approved same-owner seller/buyer disposable EOA signers
**Project Type**: Single backend/CLI repository with domain, service, adapter, route, provider-worker, repository, and operator-runner boundaries
**Performance Goals**: Each external read bounded to <=15 seconds; no unbounded retry; constant-size symbol fallback sets; O(number of fixture steps + 14) orchestration; at most one signing, broadcast, and confirmed effect per immutable intent
**Constraints**: `LOCAL` approval only; zero Mobile deliveries; AELF exposure <=4.75 ELF and tDVV exposure <=0.25 ELF; exact allowances only; one active domain at a time; pending/ambiguous transactions never auto-replayed; writes disabled before/after execution
**Scale/Scope**: Two public disposable test wallets, one FT, one DAO, one harmless proposal/vote, one tDVV NFT collection, one 10,000-supply NFT item, one-unit listing/purchase/return, two independent AELF Symbol Market SEEDs, one sequential fixture run, and one canonical exact-14 closure

## Engineering Alignment

- The current Gateway remains the only write authority. Official skills and production descriptors are evidence for request encoding and expected effects, not alternate signing/broadcast paths.
- A fixture step transitions only after its predecessor has a confirmed public-node effect and a fresh state reread matches wallet, chain, contract, symbol/ID, amount, and authority.
- `DAO_CREATE` is a new typed operation because generic contract write cannot establish the required DAO-specific input, threshold, governance-token, and resulting daoId invariants.
- NFT SEED acquisition is a new NFT-specific prerequisite. Existing FT quote/purchase code is not reused until it is generalized with an explicit `tokenType` binding and tested against the production NFT quote/Buy semantics.
- The fixture runner is separate from the canonical exact-14 runner. It may create dependencies once; it does not add rows to, remove rows from, or reinterpret the 14-case catalog.
- Confirmed chain effects are durable facts. Rollback means disable future writes, release unused reservations, reconcile uncertain dispatches, and preserve public evidence, never reverse or conceal confirmed effects.

## Charter Check

- **Architectural integrity / SOLID**: PASS. DAO create policy is added to the DAO bounded context, NFT SEED behavior to the NFT/SEED bounded context, orchestration to a dedicated fixture runner, and external I/O behind adapters. No generic provider dispatcher leaks into routes.
- **Decision traceability and specification fidelity**: PASS. Material choices and rejected alternatives are captured in `research.md`; every concern maps to FR/NFR/C IDs.
- **Configuration and graceful degradation**: PASS with implementation gate. New contract addresses, provider endpoints, token types, caps, fallback symbols, and write switches must be config/plan inputs. Provider/descriptor failures return typed fail-closed states with trace IDs.
- **TDD and black-box integration**: PASS. Each stable route/runner behavior starts with a failing observable test; new helper APIs cannot substitute for red-first route or CLI evidence.
- **Security/privacy**: PASS. Wallet addresses, txIds, AElfScan URLs, public IDs, and public effects are allowlisted. Keys, signer inputs, credentials, raw provider payloads, signed bytes, private ledger paths, and stack traces remain forbidden.
- **Git/Spec Kitty**: PASS. Mission 18 owns branch `codex/18-test-assets-dao-nft-closure`; one WP has at least one implementation commit and independent review; no direct push/merge to protected branches.
- **Post-design recheck**: PASS. The data model and contracts keep immutable intents, owner scoping, exactly-once dispatch, cap reservation, evidence parity, and write-disabled shutdown as explicit boundaries.

## Architecture And Data Flow

```text
ReviewedFixturePlan (private, immutable identity/cap inputs)
        |
        v
FixtureReadinessService ----> public RPC / curated provider readers
        |                             |
        | READY + fresh cap           v
        v                      typed observed facts
FixtureRunner
        |
        +--> Gateway prepare route
        +--> durable same-owner LOCAL approval
        +--> Gateway send({ prepareId })
        +--> exactly-once dispatch + public-node reconciliation
        +--> confirmed effect -> predecessor binding -> next step
        |
        v
PublicFixtureEvidence + private fixture ledger
        |
        v
fresh ReviewedLiveCasePlan -> existing canonical exact-14 runner
        |
        v
14-row public JSON/Markdown + all writes disabled
```

The fixture graph is deterministic:

```text
FT quote -> exact ELF allowance? -> FT SEED buy -> SEED allowance? -> FT create
   -> tDVV sync -> issue 1,000 -> DAO create -> harmless proposal -> vote 1 Token

NFT quote (AELF Symbol Market) -> exact ELF allowance? -> NFT SEED buy
   -> tDVV SEED/collection allowance? -> tDVV collection -> item supply 10,000
   -> listing allowance? -> list quantity 1
   -> buyer payment allowance? -> buyer purchase -> buyer return transfer
```

No branch may race another branch: both graphs execute serially under one AELF/tDVV cap ledger because they share seller funds and write posture. A predecessor reference contains the confirmed txId/effect digest and current state digest; the next prepare recomputes both.

## Interface Decisions

1. **Add narrow DAO creation endpoints.** `POST /dao/organizations/prepare` accepts a typed reviewed DAO input; `POST /dao/organizations/send` accepts only `prepareId`. The service packs `CreateDAOInput`, simulates/decodes it, persists `DAO_CREATE`, and verifies daoId/config through public-node views/logs after confirmation.
2. **Generalize SEED discovery/purchase by asset type.** Add explicit `assetType: FT | NFT_COLLECTION` to internal quote/purchase policy and persist the exact provider `tokenType`, selected symbol, price, expiry, contract set, and issueTo. Public FT route compatibility is preserved; a new NFT collection SEED route exposes only the NFT-bound form.
3. **Keep collection creation as governed TokenAdapter execution on tDVV.** After the AELF NFT SEED purchase evidence and exact execution-time prerequisite confirmation, `NFT_COLLECTION_CREATE` calls the configured tDVV TokenAdapter path. It must not depend on the unavailable AELF eForest descriptor/contract endpoint, and direct MultiToken `Create` is not an acceptable shortcut.
4. **Use atomic quantities everywhere.** `TOKEN_CREATE.totalSupply=100000000000000000` and `TOKEN_ISSUE.amount=100000000000`; approval projections also show display supply/amount at 8 decimals. DAO vote amount is `100000000` atomic for display `1 NYXGOV`.
5. **Derive DAO thresholds from current descriptors and validate post-create.** The approved product rule is non-zero threshold with one-token proposal/vote usability. Exact numeric fields are selected only after descriptor/view validation; they are bound into the immutable plan and cannot be changed after prepare.
6. **Restrict the proposal target structurally.** Only the new DAO's configured `UpdateMetadata` path is allowed. The target must equal the configured DAO contract; `daoId`, metadata digest, scheme identity, and zero ELF value are bound. Transfer, arbitrary target, upgrade, treasury, and production-config methods fail before persistence.
7. **Model both wallet roles explicitly.** Each step binds `walletId`, resolved address, ownerNyxUserId, chain, and expected role. NFT buy must use buyer; creation/listing use seller; return uses buyer as sender and seller as recipient. The runner rejects equal base addresses.
8. **Use per-chain exposure reservations.** AELF and tDVV each track value + exact new allowance + fee reserve. Existing sufficient allowance contributes zero new approval exposure. A reservation is persisted before prepare, settled from reconciled facts after confirmation, and released only when no dispatch/effect exists.
9. **Publish positive-allowlist evidence.** Public evidence includes operation, chain, public wallet address/role, symbol or public ID, display/atomic amount as appropriate, txId, AElfScan URL, effect, and observed state digest. It excludes internal provider snapshots and approval/storage identifiers.
10. **Resume by reconciliation, not replay.** On restart, any prepared/sent step is looked up by workflow and idempotency binding. `SIGNED/SUBMITTED/UNKNOWN` prevents a replacement prepare until public reconciliation reaches confirmed, failed, or quarantined terminal state.

## Rollout And Rollback

1. Land operation/schema/config/projection contracts and migrations behind write-disabled defaults.
2. Add DAO create and NFT SEED readers/codecs/routes through TDD; keep all production domain writes disabled.
3. Add the bounded fixture ledger/runner and public evidence generator; pass failpoint, restart, cap, identity, secret, and parity tests.
4. Build one isolated candidate runtime using real EOA signers, durable LOCAL approval, and no Mobile transport. Validate final config but do not broadcast.
5. Run fresh read-only preflight: seller/buyer identities and balances, AELF FT/NFT SEED quotes, descriptor hashes, symbol availability, Token/DAO contract sets, the actually used tDVV NFT contract set, DAO thresholds, market state, item supply/trade quantity separation, and exact projected per-chain exposure.
6. If and only if every gate is READY and both caps hold, execute serially. Confirm and reread each effect before preparing its successor.
7. Rebuild and run the exact-14 plan from confirmed fixture identities, publish public evidence, and restore global/domain writes disabled.

Rollback is configuration-first: disable global and every domain write switch, stop creating new prepares, release only reservations with no persisted dispatch, reconcile submitted/unknown transactions, and retain all confirmed effects. Code rollback must preserve DB compatibility for already persisted new operations; downgrade is not allowed until migration compatibility tests prove old readers tolerate the rows.

## Project Structure

### Documentation (this mission)

```text
kitty-specs/18-test-assets-dao-nft-closure-01KZXA8T/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── governed-fixture-api.md
│   └── fixture-runner-contract.md
└── tasks.md                 # created only by /spec-kitty.tasks
```

### Source Code (repository root)

```text
src/
├── adapters/                # DAO/NFT descriptor codecs and public-node readers
├── config/                  # feature flags, contracts, asset-type and cap configuration
├── db/                      # operation enum migrations and exactly-once repositories
├── domain/                  # DAO create, typed SEED, fixture/cap invariants
├── routes/                  # narrow prepare/send/read HTTP boundaries
├── schemas/                 # OpenAPI schemas and positive public shapes
└── services/                # DAO/NFT services and readiness orchestration
provider-worker/providers/   # reviewed simulation/packing paths only
scripts/                     # bounded fixture CLI, evidence publisher, config doctor
tests/
├── contract/
├── failpoint/
├── integration/
├── ops/
├── provider-contract/
├── security/
└── unit/
```

**Structure Decision**: Preserve the current single-project layered architecture. Add capabilities to their existing DAO, NFT/Token, dispatch, and live-ops boundaries; do not introduce a second service, generic skill proxy, or signer-bearing fixture script.

## Complexity Tracking

No charter violations require justification. The separate fixture runner is an orchestration boundary, not a new service or write path; it invokes only published Gateway interfaces.

## Implementation Concern Map

### IC-01 - Typed asset amounts, configuration, and persistence

- **Purpose**: Extend closed operation enums, schemas, migrations, policy caps, approval projections, and provider-worker contracts for `DAO_CREATE` and asset-typed NFT SEED prerequisites.
- **Relevant requirements**: FR-002, FR-004, FR-008, FR-013, FR-015, FR-018; NFR-002, NFR-003, NFR-005, NFR-007; C-004, C-006, C-007, C-008
- **Affected surfaces**: `src/db/`, `src/config/`, `src/domain/approval-*`, `src/services/domain-intent-service.ts`, `src/adapters/provider-worker-contract.ts`, `provider-worker/providers/domain-contract-planner.ts`
- **Sequencing/depends-on**: none
- **Risks**: SQLite/PostgreSQL enum drift, atomic/display confusion, existing approval projection compatibility, accidentally enabling writes by default

### IC-02 - Governed DAO creation and harmless governance

- **Purpose**: Add typed CreateDAO prepare/send/reconcile behavior and bind the resulting DAO to the existing proposal/vote workflow without permitting arbitrary actions.
- **Relevant requirements**: FR-004, FR-005, FR-006, FR-007, FR-013, FR-017; C-005, C-007, C-009
- **Affected surfaces**: `src/domain/dao-operation.ts`, `src/services/dao-write-service.ts`, `src/adapters/domain-chain-read-adapter.ts`, `src/routes/dao-write.ts`, `src/schemas/dao-write.ts`, DAO tests/docs
- **Sequencing/depends-on**: IC-01
- **Risks**: descriptor field/version mismatch, threshold unit errors, non-deterministic daoId extraction, proposal scheme mismatch, Token allowance/lock assumptions

### IC-03 - NFT SEED purchase and collection prerequisite

- **Purpose**: Acquire and prove one NFT collection SEED through the typed AELF Symbol Market workflow, then execute collection/item/market operations through the configured tDVV NFT path.
- **Relevant requirements**: FR-008, FR-009, FR-010, FR-011, FR-012, FR-013, FR-017; C-003, C-006, C-007
- **Affected surfaces**: `src/adapters/eforest-*`, `src/domain/nft-operation.ts`, `src/services/nft-write-service.ts`, `src/routes/nft-write.ts`, `src/schemas/nft-write.ts`, provider/contract tests
- **Sequencing/depends-on**: IC-01
- **Risks**: official 0.4.3 quote helper defaults to FT, NFT symbol/SEED semantics differ, AELF SEED evidence and tDVV execution are conflated, unused AELF NFT endpoints remain hard prerequisites, item total supply leaks into trade quantity, stale listing/allowance state

### IC-04 - Bounded fixture orchestration and public evidence

- **Purpose**: Serialize the two dependency graphs, two wallet roles, fresh per-chain caps, reconciliation, restart behavior, and allowlisted evidence.
- **Relevant requirements**: FR-001, FR-003, FR-005, FR-009 through FR-018; NFR-001 through NFR-008; C-002 through C-010
- **Affected surfaces**: `scripts/`, `src/domain/live-acceptance.ts` or a sibling fixture domain module, `src/services/live-case-readiness-service.ts`, ops/failpoint/security/evidence tests and operator docs
- **Sequencing/depends-on**: IC-02, IC-03
- **Risks**: shared AELF budget double counting, second-wallet ownership leakage, duplicate broadcast on restart, treating provider success as chain confirmation, evidence parity drift

### IC-05 - Controlled live closure

- **Purpose**: Prove readiness with fresh public reads, execute only within approved caps, feed confirmed fixtures to exact-14, and restore write-disabled posture.
- **Relevant requirements**: FR-014, FR-015, FR-016, FR-017, FR-018; NFR-004, NFR-005, NFR-007, NFR-008; C-004, C-008, C-009, C-010
- **Affected surfaces**: private reviewed plan/ledger outside repo, `scripts/live-acceptance.ts`, public evidence artifacts, runtime configuration and operator verification
- **Sequencing/depends-on**: IC-04
- **Risks**: live quote/fee drift near the AELF cap, insufficient buyer fee/payment balance, ambiguous transaction, runtime not restored, partially completed fixture graph

### IC-06 - Corrective tDVV limited-edition NFT contract

- **Purpose**: Replace the blocked AELF NFT collection execution assumption without rewriting approved WP history: keep AELF Symbol Market SEED acquisition, move collection approval/create to tDVV, set item total supply to `10000`, and keep listing/buy/return quantity at `1`.
- **Relevant requirements**: FR-008, FR-009, FR-010, FR-011, FR-012, FR-014, FR-017; NFR-002, NFR-003, NFR-006; C-002, C-003, C-004, C-006, C-007, C-009
- **Affected surfaces**: `src/domain/fixture-closure.ts`, `src/services/fixture-prepare-resolver.ts`, `src/services/nft-write-service.ts`, `src/adapters/production-fixture-readers.ts`, `scripts/fixture-plan-builder.ts`, focused unit/integration/ops/provider/security tests, and synchronized operator docs
- **Sequencing/depends-on**: approved IC-01 through IC-04 / WP05; blocks IC-05 / WP06 until independently reviewed
- **Risks**: stale lane base omits approved WP05, chain-specific contract selection remains over-constrained, collection supply and item supply are swapped, or trade quantity accidentally becomes `10000`
