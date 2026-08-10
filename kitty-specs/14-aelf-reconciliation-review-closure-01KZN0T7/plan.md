# Implementation Plan: 14. AELF Reconciliation Review Closure

**Branch**: `codex/14-aelf-reconciliation-review-closure` | **Date**: 2026-08-10 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `kitty-specs/14-aelf-reconciliation-review-closure-01KZN0T7/spec.md`

## Summary

在现有 AELF transaction-result mapping/projection trust boundary 前增加一个共享的 ambiguity assertion：任何 compatibility alias group 同时出现多个成员时，无论值是否相同都拒绝；provider transaction id 存在时必须与 query txId 完全一致。Assertion 在 adapter normalization 前执行，并由 projector 的 direct entry point 再次保护，随后沿用既有 decoding、safe error、redaction 与 route contract。Runtime fix 独立 review 通过后，再同步 Mission 13 的 current acceptance/task/issue evidence，同时保留原 FAIL report 与历史 events。

## Technical Context

**Language/Version**: TypeScript 5.9.3 on Node.js >=20  
**Primary Dependencies**: Fastify 5.11, Zod 4.4, pinned `@blockchain-forever/aelf-node-skill` 0.1.3  
**Storage**: No runtime storage change; tracked Markdown/JSON mission artifacts only  
**Testing**: Vitest 4.1 table-driven unit tests plus Fastify black-box integration; RED -> GREEN -> REFACTOR  
**Target Platform**: Node.js Gateway service and isolated provider runtime  
**Project Type**: Single backend service with provider adapters  
**Performance Goals**: Alias validation is O(inspected fields + logs) and completes within the existing provider timeout  
**Constraints**: Existing max 64 logs, max 65,536-byte payload fragments, signed-int64 amounts, no public schema drift, no network write  
**Scale/Scope**: One AELF transaction-result trust boundary, two runtime source files, focused tests, and Mission 13 closure artifacts

## Branch Contract / 分支契约

- Current branch: `codex/14-aelf-reconciliation-review-closure`
- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- `branch_matches_target=true`
- Coordination branch: `kitty/mission-14-aelf-reconciliation-review-closure-01KZN0T7`
- No remote push or `main` merge is in scope.

## Charter Check

| Gate | Result | Plan response |
|---|---|---|
| Architectural integrity | PASS | Alias validation remains in the existing AELF result trust boundary; route and service layering remain unchanged. |
| Decision documentation | PASS | `research.md` records alias uniqueness, query identity, validation placement, and evidence-repair decisions. |
| Specification fidelity | PASS | Every FR/NFR/C maps to a runtime or governance concern and explicit verification. |
| Test/typecheck | PASS by design | Stable adapter and HTTP entry points receive red-first conflict and mismatch regressions. |
| Black-box integration | PASS by design | Fastify tests replace only the outside public-node dependency and assert the public safe boundary. |
| Living documentation | PASS by design | Mission 13 acceptance/task/issue evidence is synchronized after runtime approval. |
| High-risk operations | PASS | All verification is offline/read-only; no wallet, Mobile, chain, or remote write. |
| Secret boundary | PASS by design | Fixtures use synthetic aliases and existing approved public tx facts only. |

Phase 1 re-check: no new API, storage, provider, or authentication boundary is introduced; no charter exception is required.

## Project Structure

### Documentation (this mission)

```text
kitty-specs/14-aelf-reconciliation-review-closure-01KZN0T7/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── alias-and-evidence-closure.md
```

### Source Code (repository root)
```text
src/
├── adapters/aelf-node-adapter.ts
└── domain/transaction-effect.ts

tests/
├── unit/aelf-node-adapter.test.ts
└── integration/public-transaction-effect-route.test.ts

kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/
├── acceptance-matrix.json
├── issue-matrix.md
├── meta.json
├── mission-review-report.md
└── tasks.md
```

**Structure Decision**: 扩展既有 domain/adaptor validation seam，并在原 public route test file 内验证外部行为；不新增 service、DTO、route 或跨 provider utility package。Mission 13 FAIL report 保持 read-only，current evidence files 在 runtime WP approved 后由 governance WP 更新。

## Implementation Concern Map

### IC-01 - Transaction-result alias trust boundary

- **Purpose**: Validate every result/effect alias group and provider/query identity before the existing mapper or projector can select values.
- **Relevant requirements**: FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007; NFR-001 through NFR-006; C-001 through C-003
- **Affected surfaces**: `src/domain/transaction-effect.ts`, `src/adapters/aelf-node-adapter.ts`, `tests/unit/aelf-node-adapter.test.ts`, `tests/integration/public-transaction-effect-route.test.ts`
- **Sequencing/depends-on**: none
- **Risks**: guarding only one alias family, rejecting valid single lowercase payloads, validating after a value is selected, or producing parser details in public errors

### IC-02 - Mission 13 terminal evidence repair

- **Purpose**: Restore current acceptance/task evidence, add a terminal issue matrix, and link the approved Mission 14 fix without rewriting historical failure evidence.
- **Relevant requirements**: FR-008, FR-009; NFR-003, NFR-005, NFR-006, NFR-007; C-004, C-005
- **Affected surfaces**: Mission 13 `acceptance-matrix.json`, `meta.json`, `tasks.md`, new `issue-matrix.md`; Mission 14 acceptance/review artifacts
- **Sequencing/depends-on**: IC-01 approved with stable implementation commit/test evidence
- **Risks**: false PASS before runtime approval, changing original review timestamps, losing Mission 13 mission number, or reintroducing personal paths/placeholders

## Validation And Rollback

### Validation

1. Prove the current code is RED for simultaneous `Params`/`params`, ambiguous status, ambiguous transaction identity, and query/result txId mismatch through stable adapter/HTTP entries.
2. Make table-driven alias-family cases green while retaining single uppercase/lowercase, pending, failed, CORE-01, and protobuf cases.
3. Run focused, full, typecheck, build, contract, architectural, security, docs, dependency, and secret gates serially where timing-sensitive.
4. Validate Mission 13 artifact counts: eight FR rows with no placeholders, five completed WP02 markers, terminal issue verdicts only, and preserved FAIL report/history.

### Rollback

1. Revert Mission 14 runtime implementation commit to restore the prior parser without schema or data migration.
2. Revert the governance commit separately; the original Mission 13 FAIL report and git history remain authoritative throughout.
3. If any alias behavior is uncertain, keep the result fail closed rather than selecting a compatibility value.
