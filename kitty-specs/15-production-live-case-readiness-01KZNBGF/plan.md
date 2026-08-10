# Implementation Plan: 15. Production Live Case Readiness

**Branch**: `codex/14-aelf-reconciliation-review-closure` | **Date**: 2026-08-10 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `kitty-specs/15-production-live-case-readiness-01KZNBGF/spec.md`

## Summary

修复已经证实的 production provider/runtime 缺口，并把全部 14 个 live acceptance case 从统一 fallback 改为逐 case typed gate。Awaken bundle 必须在 Node 20 下真实调用 read export；TomorrowDAO/eForest 必须在 anti-corruption layer 内归一化 production response 与 URL；live runner 必须重新读取 endpoint、chain、contract、rights、fixture、balance、allowance、quote 与 budget 后再决定 `READY` 或具体 `BLOCKED_EXTERNAL`。`TOKEN-01` 只记录 fresh production SEED quote；只有通过所有 gate 的普通 tDVV case 才能在单 domain 窗口内执行 `prepare -> same-owner LOCAL approval record -> send(prepareId) -> public reconciliation`，且不发送 Mobile request。

## Engineering Alignment

- **Operator intent**: 优先验证所有不需要 Mobile approve 的路径；CLI 启动时对本轮小额执行的显式 acknowledgements 作为 human decision source，随后通过既有 owner-scoped JSON approval route 持久化 `LOCAL` approval record，不要求额外浏览器/UI 点击。
- **Chain boundary**: 普通 write case 仅允许 tDVV；`TOKEN-02`、`TOKEN-03` 的 AELF MainChain purchase/create 不在本 mission 范围。
- **Budget boundary**: 单普通 case exposure（value + allowance + fee）不超过 `0.01 ELF`，全部 normal reservations 与 confirmations 合计不超过 `2 ELF`；Token budget 独立且保持 `UNAPPROVED`。
- **Evidence boundary**: 测试钱包地址、confirmed txId 与 AelfScan 链接可以公开；private key、JWT、signed transaction、provider raw payload、私有 ledger/path 不公开。
- **Execution invariant**: typed gate 未完全通过时零 prepare、零 approval、零 signing、零 broadcast；pending/unknown reconciliation 不猜测性重发。

## Technical Context

**Language/Version**: TypeScript 5.9.3 on Node.js >=20  
**Primary Dependencies**: Fastify 5.11, Zod 4.4, esbuild 0.28.1, Vitest 4.1, `@awaken-finance/agent-kit` 1.2.4, `@tomorrowdao/agent-skills` 0.2.0, `@eforest-finance/agent-skills` 0.4.3  
**Storage**: Existing SQLite/PostgreSQL approval/intent/dispatch repositories plus owner-only external live ledger; no schema migration  
**Testing**: Vitest stable-entry-point RED -> GREEN -> REFACTOR; provider contract tests, built-runtime executable smoke, Fastify black-box integration, ops runner tests, security/docs gates  
**Target Platform**: Node.js Gateway service and CLI on production-shaped HTTP/RPC dependencies, with writes limited to AElf tDVV  
**Project Type**: Single backend service with curated provider runtimes, adapters, HTTP routes, durable approval/dispatch, and an operator CLI  
**Performance Goals**: Each provider call completes or aborts within 15 seconds; provider pages contain at most 20 items; per-case gates remain O(number of bounded facts)  
**Constraints**: No generic provider dispatcher or signer export; one active write domain; immutable prepare; same-owner `LOCAL` approval; send accepts only `prepareId`; no Mobile delivery; normal case <=0.01 ELF and aggregate <=2 ELF; candidate closes write-disabled  
**Scale/Scope**: Three provider boundaries, fourteen fixed catalog cases, one live composition, focused docs/evidence updates, no new public route or database migration

## Branch Contract / 分支契约

- Current branch: `codex/14-aelf-reconciliation-review-closure`
- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- `branch_matches_target=true`
- Coordination branch: `kitty/mission-15-production-live-case-readiness-01KZNBGF`
- No remote push or merge to `main` is in scope.

## Charter Check

| Gate | Result | Plan response |
|---|---|---|
| Architectural integrity | PASS | Provider-specific parsing remains in the Awaken/TomorrowDAO/eForest adapter boundary; live orchestration consumes typed facts only. |
| Decision documentation | PASS | `research.md` records bundle compatibility, response normalization, URL composition, gate taxonomy, approval automation, and MainChain exclusion. |
| Specification fidelity | PASS | FR-001 through FR-012 map to explicit implementation concerns and verification artifacts without adding MainChain writes. |
| Test/typecheck | PASS by design | Every production defect starts with a stable-entry-point failing regression, followed by focused/full/typecheck/build gates. |
| Black-box integration | PASS by design | Runtime smoke calls built exports; Fastify/CLI tests substitute only public HTTP/RPC dependencies and assert observable results. |
| Living documentation | PASS by design | Live matrix, operator guide, evidence, OpenAPI checks, completion audit, and security evidence are synchronized where behavior changes. |
| High-risk operations | PASS | No remote push/main merge; live execution requires reviewed plan, explicit acknowledgements, bounded tDVV exposure, and safe rollback. |
| Secret boundary | PASS by design | Only allowlisted provider projections and public chain references cross the evidence boundary; secret scanning covers code, fixtures, logs, docs, and mission artifacts. |

Phase 1 re-check: the design adds no route, signer surface, generic dispatcher, database table, MainChain authorization, or charter exception. The existing approval and exactly-once dispatch aggregates remain authoritative.

## Project Structure

### Documentation (this mission)

```text
kitty-specs/15-production-live-case-readiness-01KZNBGF/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── live-case-readiness.md
```

### Source Code (repository root)

```text
scripts/
├── build-provider-skills.mjs
├── provider-sdk-smoke.mjs
├── live-acceptance.ts
└── publish-live-evidence.ts

src/
├── adapters/
│   ├── awaken-adapter.ts
│   ├── tomorrowdao-adapter.ts
│   ├── eforest-adapter.ts
│   └── eforest-runtime-sdk.ts
├── domain/live-acceptance.ts
├── services/
│   ├── awaken-read-service.ts
│   ├── dao-read-service.ts
│   ├── nft-read-service.ts
│   └── token-lifecycle-service.ts
└── app.ts

tests/
├── provider-contract/
│   ├── built-runtime-provider-smoke.test.ts
│   ├── domain-provider-bundles.test.ts
│   └── domain-read-providers.test.ts
├── integration/domain-read-routes.test.ts
├── ops/
│   ├── live-acceptance-production-composition.test.ts
│   └── live-acceptance-runner.test.ts
└── security/
    ├── live-evidence-boundary.test.ts
    └── production-readiness-boundary.test.ts

docs/
├── live-transaction-acceptance.md
├── live-transaction-acceptance-report.md
├── live-transaction-evidence.json
└── live-transaction-evidence.md
```

**Structure Decision**: 扩展现有 provider anti-corruption layers 和 live runner public boundary；不新增跨 provider dispatcher、shadow approval service、parallel ledger 或 provider-owned write helper。Built bundle compatibility 由 build/smoke surface 负责，provider payload translation 由各 adapter 负责，case policy 与执行顺序由 live acceptance domain/CLI 负责。

## Implementation Concern Map

### IC-01 - Executable curated provider runtimes

- **Purpose**: Ensure every bundled production read export used by live gates can execute under Node 20, including Awaken dependencies that currently issue CJS dynamic `require` from an ESM bundle.
- **Relevant requirements**: FR-001, FR-003; NFR-002, NFR-003, NFR-007; C-001, C-002
- **Affected surfaces**: `scripts/build-provider-skills.mjs`, `scripts/provider-sdk-smoke.mjs`, `scripts/provider-skill-entrypoints/*`, `tests/provider-contract/built-runtime-provider-smoke.test.ts`, `tests/provider-contract/domain-provider-bundles.test.ts`
- **Sequencing/depends-on**: none
- **Risks**: import-only tests passing while exports fail; adding compatibility code to CJS bundles unnecessarily; accidentally bundling wallet/signing exports

### IC-02 - Provider response and URL normalization

- **Purpose**: Normalize bounded TomorrowDAO nested detail responses and canonical eForest collection/item/listing requests without leaking provider shapes into domain services.
- **Relevant requirements**: FR-002, FR-003, FR-004; NFR-003, NFR-004; C-002, C-006
- **Affected surfaces**: `src/adapters/tomorrowdao-adapter.ts`, `src/adapters/eforest-runtime-sdk.ts`, `src/adapters/eforest-adapter.ts`, provider/read route tests
- **Sequencing/depends-on**: IC-01 for built-runtime executable coverage
- **Risks**: `/api/api` URL duplication; treating owner-scoped lists as symbol detail; accepting identity mismatch; page sizes above 20; breaking Token quote base URL semantics while fixing NFT reads

### IC-03 - Fourteen-case typed readiness composition

- **Purpose**: Replace `unavailableTypedCaseFact()` with a closed per-case gate registry that consumes typed provider/chain facts and makes `TOKEN-01` a real fresh read verification.
- **Relevant requirements**: FR-005, FR-006, FR-007, FR-009, FR-010, FR-011; NFR-001, NFR-003, NFR-004, NFR-005; C-005
- **Affected surfaces**: `scripts/live-acceptance.ts`, `src/domain/live-acceptance.ts`, `src/app.ts`, live composition/runner tests
- **Sequencing/depends-on**: IC-01 and IC-02
- **Risks**: generic blocker aliases hiding missing rights; one gate borrowing facts from another case; Token quote being misread as spend authorization; production readiness requiring write capability before a read-only gate can run

### IC-04 - No-Mobile LOCAL approval and execution safety

- **Purpose**: Turn the operator's explicit bounded CLI acknowledgement into the existing same-owner `LOCAL` approval record, then preserve immutable prepare, prepareId-only send, exactly-one dispatch, reconciliation, and unconditional safe-close.
- **Relevant requirements**: FR-007, FR-008, FR-009, FR-010; NFR-005, NFR-006, NFR-009; C-003, C-004, C-007
- **Affected surfaces**: `scripts/live-acceptance.ts`, existing `/approvals/:approvalId` JSON route/service, durable repositories, ops/integration/security tests
- **Sequencing/depends-on**: IC-03 must return `READY` immediately before prepare
- **Risks**: approval record without same-owner proof; Mobile delivery accidentally enabled; approval before final gate; duplicate signing/broadcast; rollback skipped on persistence or reconciliation failure

### IC-05 - Operator evidence and release gates

- **Purpose**: Publish exact terminal outcomes and next prerequisites for all 14 cases while keeping public transaction references useful and private provider/ledger material absent.
- **Relevant requirements**: FR-010, FR-012; NFR-001, NFR-006, NFR-007, NFR-008, NFR-009; C-007, C-008
- **Affected surfaces**: `docs/live-transaction-acceptance*`, `docs/live-transaction-evidence.*`, `scripts/publish-live-evidence.ts`, completion/security docs and tests
- **Sequencing/depends-on**: IC-03 for preflight truth; IC-04 for any newly confirmed live effect
- **Risks**: automated readiness mislabeled as live PASS; raw payload or private path in evidence; stale blocker text; missing txId/AelfScan link; candidate left write-enabled

## Validation And Rollback

### Validation

1. Prove RED through stable existing entry points for Awaken export execution, TomorrowDAO nested detail, eForest canonical NFT URLs, and non-CORE production live gate fallback.
2. Make provider/runtime regressions GREEN with malformed, oversized, identity-mismatch, missing owner/fixture, stale quote, and contract-drift negative cases.
3. Run a complete 14-case read-only preflight and require exactly one terminal outcome per case with zero `unavailableTypedCaseFact` result.
4. For any ready normal case, rerun the gate immediately before prepare, enforce budgets, create same-owner LOCAL approval through the JSON boundary, send only the immutable `prepareId`, reconcile publicly, and prove duplicate send adds zero signing/broadcast.
5. Run focused, full, typecheck, build, contract, architectural, security, docs, dependency, secret, and diff gates serially where timing-sensitive.
6. Re-read candidate configuration and require `GATEWAY_WRITE_MODE=disabled`, all domain write flags=false, no Mobile delivery, and no unresolved/pending dispatch before closure.

### Rollback

1. Provider changes are source-only and have no migration; revert the provider runtime/normalization implementation commit to restore the prior read behavior.
2. Gate composition and approval automation remain separate from provider parsing so they can be reverted independently without touching the durable approval/dispatch model.
3. A live failure never triggers a replacement transaction. Disable the active domain, restore the captured safe configuration, and reconcile/quarantine the existing `prepareId` or txId until terminal.
4. Confirmed chain effects are not reversible by code rollback; public evidence retains their txId/AelfScan reference and the normal budget ledger continues counting confirmed exposure.
