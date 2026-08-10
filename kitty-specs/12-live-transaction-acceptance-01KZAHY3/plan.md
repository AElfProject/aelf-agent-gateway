# Implementation Plan: Small-Value Live Transaction Acceptance

**Branch**: `codex/12-live-transaction-acceptance` | **Date**: 2026-08-06 | **Spec**: [spec.md](spec.md)  
**Mission**: `12-live-transaction-acceptance-01KZAHY3`

## Summary

Extend the exact Gateway catalog from 65 to 72 operations with a curated fungible-token lifecycle, then execute a controlled small-value acceptance run across core, Awaken, DAO, NFT, and Token domains. Token quote/purchase/create/issue use typed provider adapters and the existing immutable approval and exactly-once dispatch state machine. A private owner-only run ledger enforces the normal 2 ELF budget and an independently approved Token budget; a separate sanitizer produces bilingual public evidence.

Gateway exact catalog 将从 65 扩展到 72 个 operation，并新增 curated 同质化 Token lifecycle；随后对 core、Awaken、DAO、NFT 与 Token domain 执行受控小额验收。Token quote/purchase/create/issue 使用 typed provider adapter 和既有 immutable approval、exactly-once dispatch state machine。本机 owner-only ledger 执行常规 2 ELF 与独立 Token budget，另由 sanitizer 生成双语公开 evidence。

## Technical Context

**Language/Version**: TypeScript 5.9 on Node.js 24 and Bun worker runtime  
**Primary Dependencies**: Fastify 5, Zod 4, Drizzle ORM, PostgreSQL 16, SQLite, `@eforest-finance/agent-skills@0.4.3`, `@blockchain-forever/aelf-node-skill@0.1.3`, `@portkey/eoa-agent-skills@1.2.6`, AElf SDK  
**Storage**: Existing SQLite/PostgreSQL repositories for intents, approvals, dispatches, audits, and worker journal; owner-only local JSON evidence ledger outside the repository  
**Testing**: Vitest unit/contract/security/provider-contract/integration tests, real PostgreSQL multi-instance gates, deterministic crash/concurrency tests, opt-in live black-box checklist  
**Target Platform**: macOS/Linux local Gateway and Unix-socket Bun provider worker; AELF MainChain plus tDVV public nodes  
**Project Type**: Single backend service, isolated worker, operator scripts, and public Markdown documentation  
**Performance Goals**: 100 concurrent duplicate sends create one dispatch and one transaction; quote/provider calls obey existing timeout and circuit-breaker bounds  
**Constraints**: One signed transaction per intent; send body is prepareId-only; no raw signed bytes or credentials outside encrypted worker journal; exact allowances only; one live domain enabled at a time  
**Scale/Scope**: 7 new operationIds, 3 new domain intent kinds plus prerequisite stages, one live runner/evidence generator, and one controlled EOA acceptance run

## Branch Contract / 分支契约

- Current branch: `codex/12-live-transaction-acceptance`
- Planning/base branch: `codex/12-live-transaction-acceptance`
- Merge target: `codex/12-live-transaction-acceptance`
- `branch_matches_target=true`
- Remote `main` is unchanged; later publication uses a PR-bound feature branch.

## Charter Check

| Gate | Result | Plan response |
|---|---|---|
| Architectural integrity | PASS | Token domain, provider adapter, worker dispatch, live runner, and evidence sanitizer remain separate responsibilities |
| Decision documentation | PASS | Research D-001 through D-007 and contracts record material choices |
| Specification fidelity | PASS | Every FR/NFR/C maps to implementation concerns and acceptance evidence |
| Test/typecheck | PASS by design | Test-first WP ordering and full release gate are mandatory |
| Black-box integration | PASS by design | Live acceptance uses only public Gateway/provider/node interfaces |
| Living documentation | PASS by design | OpenAPI, READMEs, operator guide, workflow catalog, checklist, and evidence update together |
| High-risk operations | PASS | No push/merge to remote main; live writes require explicit cap, preflight, and rollback state |
| Secret boundary | PASS by design | Private ledger is outside repo; public projection has strict allowlist and secret scan |

Re-check after design: no charter exception is required. The additional provider strategy and sanitizer are necessary ownership boundaries, not new deployable services.

## Architecture / 架构

```text
Agent / operator
  -> typed Gateway route
  -> domain prepare service
       -> quote + contract/allowance read provider
       -> immutable intent + approval (+ prerequisite link)
  -> same-owner local approval
  -> prepareId-only send
       -> atomic dispatch claim
       -> isolated worker: one typed contract call
       -> encrypted signed journal -> submit same bytes
       -> node reconciliation
  -> private live ledger
  -> allowlist sanitizer -> public evidence
```

### Provider Strategy

- Use the pinned eForest package for quote/CMS/schema/domain compatibility.
- Do not invoke high-level provider writes that may issue multiple transactions internally.
- Map each reviewed Token intent to exactly one contract method and one worker dispatch.
- Generate an exact prerequisite intent when allowance is insufficient:
  - ELF approve before SEED buy.
  - SEED approve before Token create.
- Re-prepare the target with `prerequisitePrepareId` only after public confirmation.

### Token Lifecycle Contract

The catalog becomes exactly 72 operations:

1. `getAelfTokenSeedQuote`
2. `prepareAelfTokenSeedPurchase`
3. `sendAelfTokenSeedPurchase`
4. `prepareAelfTokenCreate`
5. `sendAelfTokenCreate`
6. `prepareAelfTokenIssue`
7. `sendAelfTokenIssue`

Every send schema contains only required `prepareId` with `additionalProperties:false`.

### Budget Enforcement

- The live runner is read-only by default.
- Execution requires explicit run ID, target chain, local-approval acknowledgement, normal cap, case cap, and rollback snapshot.
- The normal ledger reserves worst-case value plus fee before prepare and replaces the reservation with confirmed spend after reconciliation.
- Token budget begins `UNAPPROVED`; observed SEED price, worst-case fee estimate, and reserve are recorded before a separate operator cap is accepted.
- Budget uncertainty, stale quote, unexpected allowance, or unknown dispatch closes the window.

### Evidence Projection

The private ledger may retain public IDs and operational context with owner-only permissions. The committed artifact is generated through a field allowlist and then manually reviewed. Transaction references may be published because they are public verification evidence; account identity, Gateway wallet ID, addresses, local paths, credentials, provider payloads, raw responses, and signed bytes are always omitted.

## API And State Design

Detailed request/response contracts are in [contracts/token-lifecycle.openapi.yaml](contracts/token-lifecycle.openapi.yaml). Existing `domain_intent_metadata` and dispatch tables are extended rather than adding a parallel transaction system.

Intent stages:

```text
TOKEN_SEED_PAYMENT_APPROVE (optional prerequisite)
  -> TOKEN_SEED_PURCHASE
TOKEN_SEED_APPROVE (optional prerequisite)
  -> TOKEN_CREATE
TOKEN_ISSUE
```

Each arrow is a confirmed prerequisite reference, not a multi-transaction send. Token create stores enough confirmed evidence to derive the proxy issuer for issue without accepting a mutable value from the agent.

## Project Structure

### Mission Documentation

```text
kitty-specs/12-live-transaction-acceptance-01KZAHY3/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── token-lifecycle.openapi.yaml
│   └── live-evidence.schema.json
├── research/
└── tasks/
```

### Repository Surfaces

```text
src/
├── domain/                 # token quote/payload invariants and catalog contract
├── schemas/                # typed request/response schemas
├── routes/                 # token quote/prepare/send routes
├── services/               # token prepare/send orchestration and projections
├── adapters/               # eForest token read/contract mapping strategy
├── worker/                 # one-effect typed token dispatch
└── config/                 # per-chain flags, exact contracts, caps, timeouts

scripts/
├── live-acceptance.ts      # default-read-only private ledger runner
└── publish-live-evidence.ts# strict public projection

tests/
├── unit/                   # value objects, budget, sanitizer, adapter mapping
├── contract/               # 72 exact operations and send schemas
├── integration/            # prepare/approval/send/prerequisite/recovery
├── provider-contract/      # pinned eForest boundaries and worker dispatch
└── security/               # write-disable, auth, redaction, raw payload exclusion

docs/
├── live-transaction-acceptance.md
├── live-transaction-evidence.md
└── existing README/operator/workflow/live-checklist surfaces
```

**Structure Decision**: extend existing layers and worker RPC rather than adding a second service or generic provider dispatcher. The live runner remains an operator tool, not a public API.

## Implementation Concern Map

### IC-01 — Token Contract And Catalog

- **Purpose**: define seven exact operations, typed schemas, intent kinds, prerequisite stages, OpenAPI, and catalog invariants.
- **Relevant requirements**: FR-001, FR-006, FR-007, FR-008, FR-012; C-003, C-004
- **Affected surfaces**: `src/domain`, `src/schemas`, `src/routes`, generated READMEs, contract tests
- **Sequencing/depends-on**: none
- **Risks**: ambiguous chain/value units; accidental generic payload; catalog drift

### IC-02 — Provider And Worker Exactly-Once Dispatch

- **Purpose**: adapt quote/CMS reads and map each Token stage to one durable signed effect.
- **Relevant requirements**: FR-004, FR-006, FR-008, FR-009; NFR-001
- **Affected surfaces**: `src/adapters`, `src/worker`, worker RPC contracts, provider-contract tests
- **Sequencing/depends-on**: IC-01
- **Risks**: provider high-level helper performs hidden approve; cross-chain sync ambiguity; signed payload leakage

### IC-03 — Prepare, Approval, And Prerequisite Orchestration

- **Purpose**: re-use the existing atomic intent/approval/dispatch state machine for Token stages and enforce same-owner confirmed prerequisites.
- **Relevant requirements**: FR-004, FR-005, FR-008, FR-009, FR-010
- **Affected surfaces**: services, unit-of-work, domain metadata, approval projection, integration tests
- **Sequencing/depends-on**: IC-01, IC-02
- **Risks**: repeating confirmed prerequisite; mutable quote or proxy issuer; wrong-owner reference

### IC-04 — Live Budget And Safety Runner

- **Purpose**: make read-only preflight the default and enforce per-case, normal aggregate, and separately approved Token budgets.
- **Relevant requirements**: FR-002, FR-003, FR-007, FR-013, FR-014; NFR-004; C-001 through C-005
- **Affected surfaces**: `scripts/live-acceptance.ts`, closed typed transaction-effect projection, production `buildApp`/write-mode composition, local ledger schema, operator docs, runner and fresh-process tests
- **Sequencing/depends-on**: IC-01, IC-02, IC-03
- **Risks**: fee uncertainty; interrupted run; unsafe default; local file permissions

### IC-05 — Sanitized Public Evidence

- **Purpose**: produce externally useful PASS/BLOCKED_EXTERNAL/NOT_RUN evidence without operator or credential leakage.
- **Relevant requirements**: FR-001, FR-010, FR-011, FR-012; NFR-002, NFR-003, NFR-006
- **Affected surfaces**: evidence schema/generator, docs, README links, secret-scan rules and tests
- **Sequencing/depends-on**: IC-04
- **Risks**: transaction reference reveals more account linkage than intended; raw response copied into observation

### IC-06 — Release And Live Execution

- **Purpose**: pass automated gates, configure one domain at a time, execute bounded cases, reconcile public results, and restore safe defaults.
- **Relevant requirements**: all; especially FR-013 and NFR-005
- **Affected surfaces**: tests, CI/release scripts, private environment, public evidence
- **Sequencing/depends-on**: IC-01 through IC-05
- **Risks**: external permissions/liquidity; no MainChain funding; provider drift during run

## Test Strategy

1. Write failing contract tests for the exact 72-operation catalog and send-body restriction.
2. Add unit tests for quote normalization, decimal/cap comparisons, prerequisite binding, projection redaction, and one-effect contract mapping.
3. Add provider-contract tests that detect any hidden multi-send or mutable re-quote at send time.
4. Add black-box integration tests for each prerequisite/target flow, wrong owner, stale quote, changed contract set, budget breach, duplicate send, crash recovery, and `UNKNOWN` stop.
5. Add security tests for global write-disable, per-chain flags, local-only approval window, raw response/signed bytes exclusion, and evidence sanitizer adversarial fields.
6. Run full release gate against isolated real PostgreSQL.
7. Execute opt-in live checks in ascending risk order and record exact evidence statuses.

Coverage remains at least global lines/functions/statements 85%, branches 80%; dispatch/auth/redaction and new budget/sanitizer modules require lines 95%, branches 90%.

## Delivery And Rollback

### Delivery

1. Land contracts and failing tests.
2. Implement quote/domain/provider and one-effect worker dispatch.
3. Integrate approval/prerequisite and catalog.
4. Implement budget runner and evidence sanitizer.
5. Pass release gate and independent review.
6. Run read-only preflight.
7. Execute tDVV cases one domain at a time.
8. Execute Token purchase only after MainChain funding and separate cap approval.
9. Publish reviewed evidence and restore defaults.

### Rollback

1. Set `GATEWAY_WRITE_MODE=disabled` and every domain write flag false.
2. Stop new approvals; drain confirmed dispatches; treat `UNKNOWN` as an incident.
3. Preserve database, encrypted journal, private ledger, audit, and public identifiers.
4. Restore `GATEWAY_APPROVAL_PROVIDER=nyxid`, restart read-only, and rerun doctors.
5. Do not delete or recreate confirmed prerequisites. Any allowance revoke is a separate operator-authorized action.

## Cost And Schedule

- Estimated implementation: 12–18 engineer-days, dominated by secure Token lifecycle and worker contracts.
- Automated/live preparation: 2–4 days.
- External waiting time for DAO/NFT rights, liquidity, and AELF funding is excluded.
- Normal transaction maximum loss: 2 ELF including fees.
- Token maximum loss: unapproved until quote + worst-case fee + reserve are presented; current fixed SEED quote is 2 ELF.

## Planning Readiness

All product and architectural decisions required for task slicing are resolved. MainChain funding, Token cap approval, DAO/NFT rights, and market fixtures are runtime external gates and must remain visible in evidence rather than blocking implementation.
