# Implementation Plan: 16. Truthful Live Blocker Classification

**Branch**: `codex/14-aelf-reconciliation-review-closure` | **Date**: 2026-08-11 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `kitty-specs/16-truthful-live-blocker-classification-01KZPVDB/spec.md`

## Summary

修复 live readiness 对 reader failure 的错误归因。readiness boundary 增加内部 `DEFECT` outcome，reader、timeout、normalization 或 composition 无法形成完整 typed facts 时返回闭集 `READ_FACT_UNAVAILABLE` 与安全 trace identity；只有成功形成 typed facts 并经 `evaluateLiveCaseReadiness()` 判定时才能产生 `BLOCKED_EXTERNAL`。runner 在 read-only preflight 中把 defect 持久化为 `NOT_RUN/GATE_DEFECT/NOT_STARTED` 并继续 canonical catalog，在 execution mode 中于任何 prepare 前 fail closed。public JSON/Markdown 保持现有三值 status enum，把 defect 投影为无 prerequisite 的 bounded `NOT_RUN`，并删除所有 `caseId + ENDPOINT` 根因改写。

## Engineering Alignment

- **Truth invariant**: reader failure 只能证明 typed facts 不可用；不得证明 liquidity、authority、asset、fixture、balance、allowance 或其他外部 prerequisite 缺失。
- **Outcome ownership**: readiness gate 负责选择 external prerequisite；runner 负责状态转换；publisher 只做 lossless allowlisted projection，不根据 case identity 推断原因。
- **Read-only behavior**: 单 case defect 不终止 complete preflight，全部 14 个 case 仍按 canonical order 获得一个 terminal row。
- **Execution behavior**: initial gate 或 revalidation 出现 defect 时必须在 domain enable、budget reservation、prepare、approval、sign、send 和 broadcast 前 fail closed，并恢复安全 posture。
- **Compatibility**: public status enum 继续是 `PASS | BLOCKED_EXTERNAL | NOT_RUN`；内部 `DEFECT` 不成为新的 public status。
- **Privacy**: private state 只保留闭集 defect code 与 bounded trace ID；raw error、provider payload、URL、credential、stack 和本机路径都不落盘、不发布。
- **Authorization**: 本 mission 只运行 no-Mobile、read-only exact-14 preflight；不使用 `--execute`，Token budget 保持 `UNAPPROVED`，不购买或创建 MainChain Token。

## Technical Context

**Language/Version**: TypeScript 5.9.3 on Node.js >=20  
**Primary Dependencies**: Vitest 4.1, Zod 4.4, Fastify 5.11, existing typed AElf/Awaken/TomorrowDAO/eForest read adapters  
**Storage**: Existing owner-only JSON live ledger; no database schema migration and no new public persistence  
**Testing**: Vitest stable-entry-point RED -> GREEN -> REFACTOR, unit decision-table tests, black-box production CLI/composition tests, public contract/security/docs gates  
**Target Platform**: Node.js Gateway service and operator CLI using bounded production-shaped public read dependencies  
**Project Type**: Single TypeScript backend service with domain, service, CLI orchestration, and evidence publisher layers  
**Performance Goals**: Provider page size remains <=20, timeout remains <=15 seconds, exact-14 evaluation remains O(14), and one failed read does not add retries or unbounded work  
**Constraints**: Zero Mobile and chain writes; no public enum widening; positive-allowlist evidence; no raw failure persistence; write-disabled final posture; no MainChain Token funding, approval, purchase, create, sign, or broadcast  
**Scale/Scope**: Fourteen fixed live cases, one readiness result union, one private observation variant, one runner boundary, JSON/Markdown evidence parity, and synchronized operator/security docs

## Branch Contract / 分支契约

- Current branch at plan start: `codex/14-aelf-reconciliation-review-closure`
- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- `branch_matches_target=true`
- Coordination branch: `kitty/mission-16-truthful-live-blocker-classification-01KZPVDB`
- No remote push or merge to `main` is in scope.

## Charter Check

| Gate | Result | Plan response |
|---|---|---|
| Architectural integrity | PASS | Domain owns readiness types, service owns reader fault conversion, runner owns transitions, and publisher owns allowlisted projection. No provider-specific payload crosses these boundaries. |
| Decision documentation | PASS | `research.md`, `data-model.md`, and `contracts/truthful-blocker-classification.md` record the compatibility, truth, privacy, and fail-closed choices. |
| Specification fidelity | PASS | FR-001 through FR-006 map directly to implementation concerns; no live write, Mobile, MainChain Token, or public enum expansion is introduced. |
| Test/typecheck | PASS by design | The current false `BLOCKED_EXTERNAL` behavior is captured through stable entry points before source changes; focused and full static/runtime gates follow GREEN. |
| Test-first development | PASS by design | The first implementation commit must contain RED evidence for all 14 reader bindings and the production read-only runner before production code changes. |
| Black-box integration | PASS by design | Production composition is driven through the public CLI/runtime boundary with only provider/network/filesystem dependencies substituted; assertions target ledger and published artifacts. |
| Living documentation | PASS by design | Public evidence, acceptance report/checklist, completion audit, security review, README guidance, and executable contract tests change together. |
| High-risk operations | PASS | Implementation and live validation perform no remote push, no `main` merge, no deletion of tests, no chain write, and no Mobile request. |
| Secret boundary | PASS by design | Defect projection uses a closed code and generic action; raw cause, payload, endpoint URL, credential, stack, signed transaction, and private path are forbidden. |

Phase 1 re-check: the design adds no route, database table, signer surface, approval flow, provider write, public status, or charter exception. The existing immutable prepare and exactly-once dispatch model remains unchanged and unreachable in the read-only evidence run.

## Project Structure

### Documentation (this mission)

```text
kitty-specs/16-truthful-live-blocker-classification-01KZPVDB/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── truthful-blocker-classification.md
```

### Source Code (repository root)

```text
src/
├── domain/
│   ├── live-case-readiness.ts
│   └── live-acceptance.ts
└── services/
    └── live-case-readiness-service.ts

scripts/
├── live-acceptance.ts
└── publish-live-evidence.ts

tests/
├── unit/
│   ├── live-case-readiness-service.test.ts
│   └── live-evidence-sanitizer.test.ts
├── ops/
│   ├── live-acceptance-runner.test.ts
│   └── live-acceptance-production-composition.test.ts
├── contract/
│   ├── completion-audit.test.ts
│   └── live-read-evidence-contract.test.ts
└── security/
    ├── live-evidence-boundary.test.ts
    └── production-readiness-boundary.test.ts

docs/
├── live-transaction-acceptance.md
├── live-transaction-acceptance-report.md
├── live-transaction-evidence.json
├── live-transaction-evidence.md
├── v0.3.0-agent-capabilities-live-checklist.md
├── completion-audit.md
└── security-review.md
```

**Structure Decision**: 扩展现有 discriminated unions 和 orchestration 分支，不引入新的 service、repository、public route 或 generic error classifier。readiness service 将异常转换为 safe `DEFECT`；runner 把它转换为 private terminal observation；publisher 基于 observation code 做 allowlisted projection。该分层使 fault source、execution policy 与 public wording 各自只有一个修改理由。

## Complexity Tracking

No charter violations or exceptional complexity are required.

## Implementation Concern Map

### IC-01 - Typed defect outcome and bounded reader failure

- **Purpose**: Add a closed internal `DEFECT` result and make every one of the fourteen reader bindings return it for exception, timeout, or unreadable composition failure without fabricating `ENDPOINT`.
- **Relevant requirements**: FR-001, FR-003; NFR-001, NFR-003, NFR-005; C-001, C-003
- **Affected surfaces**: `src/domain/live-case-readiness.ts`, `src/services/live-case-readiness-service.ts`, `tests/unit/live-case-readiness-service.test.ts`
- **Sequencing/depends-on**: none
- **Risks**: raw exception leakage into trace fields; treating a valid typed `endpointReady=false` fact as a defect; unhandled union branches; timeout behavior drifting above 15 seconds

### IC-02 - Fail-closed runner and lossless public projection

- **Purpose**: Persist defects as `NOT_RUN/GATE_DEFECT/NOT_STARTED`, continue read-only catalog evaluation, stop execution before prepare, and remove case-specific `ENDPOINT` reinterpretation from JSON/Markdown projection.
- **Relevant requirements**: FR-002, FR-003, FR-004; NFR-002, NFR-005, NFR-006; C-001, C-002, C-003
- **Affected surfaces**: `src/domain/live-acceptance.ts`, `scripts/live-acceptance.ts`, `scripts/publish-live-evidence.ts`, unit/ops/security/contract tests
- **Sequencing/depends-on**: IC-01 defines the outcome and safe fields
- **Risks**: read-only run stopping at the first defect; execution continuing into budget reservation or domain enable; stale prerequisite remaining on a defect row; public JSON/Markdown parity drift

### IC-03 - Fresh read-only evidence and release closure

- **Purpose**: Re-run the complete no-Mobile preflight after remediation, replace Mission 15's inferred blocker claims with current truthful rows, and prove all repository/privacy/posture gates.
- **Relevant requirements**: FR-005, FR-006; NFR-002, NFR-004, NFR-005, NFR-006; C-004, C-005, C-006, C-007, C-008
- **Affected surfaces**: `docs/live-transaction-acceptance*`, `docs/live-transaction-evidence.*`, `docs/v0.3.0-agent-capabilities-live-checklist.md`, `docs/completion-audit.md`, `docs/security-review.md`, focused docs/security tests
- **Sequencing/depends-on**: IC-01 and IC-02 must be GREEN before live read-only observation
- **Risks**: republishing stale timestamps; mistaking `NOT_RUN` for PASS; invoking `--execute`; changing Token budget; publishing private paths or raw provider text; public endpoint drift changing legitimate outcomes

## Data Flow And State Transitions

1. `LiveCaseReadinessService.evaluate()` validates case ID, UTC timestamp, page size, and timeout, then invokes exactly one bounded reader.
2. A successful reader returns identity-bound typed facts. `evaluateLiveCaseReadiness()` alone returns either `READY` or one exact `BLOCKED_EXTERNAL(prerequisiteCode)`.
3. A reader rejection, timeout, normalization failure, or composition failure returns `DEFECT(READ_FACT_UNAVAILABLE, traceId)` without persisting the cause.
4. In read-only mode, runner stores `NOT_RUN/GATE_DEFECT/NOT_STARTED`, clears prerequisite/write fields, and advances to the next canonical case.
5. In execution mode, the same defect selects a fail-closed stop before reservation, domain enable, prepare, approval, sign, send, or broadcast.
6. Publisher maps typed prerequisites to `BLOCKED_EXTERNAL` with the exact generic prerequisite action, and maps `GATE_DEFECT` to bounded `NOT_RUN` text with no prerequisite field.

## Validation And Rollback

### Validation

1. Add stable-entry-point RED tests showing each of the fourteen reader exceptions currently becomes `BLOCKED_EXTERNAL`; require the expected observable result to be `DEFECT`/public `NOT_RUN`.
2. Add a black-box production-composition RED test with one failing provider read and require exactly fourteen canonical terminal rows, no external prerequisite on the defect row, and zero write/Mobile requests.
3. Implement the internal union, exhaustive runner handling, and allowlisted projection; then run focused unit, ops, contract, and security tests.
4. Perform deletion/mutation sensitivity: removing the `DEFECT` catch/projection path or restoring a `caseId + ENDPOINT` mapping must fail focused tests.
5. Run full test, typecheck, build, contract, architecture, security, docs, dependency, secret, and diff gates.
6. Run the CLI without `--execute` from write-disabled/all-domain-false posture; publish fresh JSON/Markdown; require exactly 14 unique canonical rows, Token budget `UNAPPROVED`, zero prepare/approval/sign/send/broadcast/effect, and zero Mobile request.

### Rollback

1. Source changes require no migration; revert the implementation commit to restore the prior executable behavior while retaining Mission 16's failed review evidence as the reason not to republish old blockers as trustworthy.
2. If a focused or full gate fails, do not run live preflight; keep existing evidence marked superseded/pending remediation rather than inventing replacements.
3. If the read-only preflight fails operationally, retain the private ledger outside tracked output, restore write-disabled/all-domain-false configuration, and rerun only after the reader defect is diagnosed.
4. No chain effect is created by this mission, so application rollback has no on-chain compensation requirement.

## Branch Contract Confirmation / 分支契约复核

- Plan generated on `codex/14-aelf-reconciliation-review-closure`.
- Planning/base branch is `codex/14-aelf-reconciliation-review-closure`.
- Completed Mission 16 changes merge locally into `codex/14-aelf-reconciliation-review-closure`.
- `branch_matches_target=true`; remote push and merge to `main` remain excluded.
