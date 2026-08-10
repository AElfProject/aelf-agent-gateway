# Implementation Plan: 13. AELF Public-Node Reconciliation

**Branch**: `codex/13-aelf-public-node-reconciliation` | **Date**: 2026-08-10 | **Spec**: [spec.md](spec.md)  
**Mission**: `13-aelf-public-node-reconciliation-01KZMSBZ`

## Summary

在现有 transaction-result read path 内增加两个有界的 input decoding strategy：既有 canonical base64/protobuf，以及 public node 实际返回的 JSON-form transaction params。Event evidence 统一从 indexed/non-indexed fragments 解码并在同一 typed consistency boundary 合并；任何缺失、重复冲突或金额不一致继续抛错并映射为既有 safe provider error。HTTP route 同时补上传递 schema 已声明的 `transactionEffect`，由 production-shaped black-box test 防止再次丢失。

## Technical Context

**Language/Version**: TypeScript 5.9.3 on Node.js >=20  
**Primary Dependencies**: Fastify 5.11, Zod 4.4, pinned `@blockchain-forever/aelf-node-skill` 0.1.3  
**Storage**: N/A；纯 read/projection path，不新增持久化或 migration  
**Testing**: Vitest 4.1 unit + black-box Fastify integration；TDD；tracked secret scan  
**Target Platform**: Node.js backend and isolated provider runtime  
**Project Type**: Single backend service with provider adapter  
**Performance Goals**: 单次 projection 保持 O(payload bytes + log count)，在现有 5 秒 provider timeout 内完成  
**Constraints**: max 64 logs、每个 encoded/JSON payload <= 65,536 bytes、raw amount <= signed int64 max、zero network write  
**Scale/Scope**: one closed ELF transfer projector, one adapter integration, one HTTP route projection, focused tests and Mission 12 follow-up evidence

## Branch Contract / 分支契约

- Current branch: `codex/13-aelf-public-node-reconciliation`
- Planning/base branch: `codex/13-aelf-public-node-reconciliation`
- Final merge target: `codex/13-aelf-public-node-reconciliation`
- `branch_matches_target=true`
- Remote `main` 保持不变；本 Mission 不执行 push。

## Charter Check

| Gate | Result | Plan response |
|---|---|---|
| Architectural integrity | PASS | decoding、effect validation、adapter mapping 与 HTTP presentation 保持现有层级；不新增 service |
| Decision documentation | PASS | `research.md` 记录 dual-format、fragment merge、route propagation 与 fail-closed 决策 |
| Specification fidelity | PASS | 每个 FR/NFR/C 映射到 concern、test 与 evidence closure |
| Test/typecheck | PASS by design | production-shaped RED test 先行，focused/full/typecheck 必须通过 |
| Black-box integration | PASS by design | 通过 `/transactions/:txId` 注入真实字段布局，不只调用内部 projector |
| Living documentation | PASS by design | quickstart、contract 与 Mission 12 issue disposition 同步 |
| High-risk operations | PASS | read-only tests；无 chain write、Mobile approval、remote push |
| Secret boundary | PASS by design | fixture 去地址/credential/local path；tracked scanner 为零 finding |

Phase 1 复核：设计沿用既有 layers 与 schema，没有 charter exception。

## Architecture / 架构

```text
GET /transactions/:txId
  -> ChainQueryService
  -> HttpAelfNodeAdapter
  -> node result envelope normalization
  -> ConfirmedTransactionEffect projector
       -> Transfer params decoder
            -> JSON-form strategy
            -> canonical protobuf strategy
       -> event fragment decoder
            -> Indexed[] fragments
            -> NonIndexed fragment
       -> strict field merge and input/effect agreement
  -> redacted typed result
  -> HTTP response including transactionEffect
```

### Decoder Strategy

- `Transaction.Params` 先执行 bounded string normalization。
- 去除 leading whitespace 后以 `{` 开头时，只接受 JSON object；读取 exact `symbol` 与 integral `amount`，amount 仅接受 canonical decimal string 或 safe non-negative integer。
- 其他输入沿用 canonical base64/protobuf decoder，不放宽 base64、wire type、field count 或 int64 bounds。
- 两个 strategy 输出同一个 normalized `{symbol, amountRaw}` value object，再进入现有 effect agreement validation。

### Event Fragment Merge

- 每个 log 最多读取 bounded `Indexed[]` 加一个 `NonIndexed` fragment。
- 每个 fragment 独立按 canonical protobuf 解析，然后按 field number 合并。
- 同一 required field 缺失、出现多个 value 或跨 fragment 冲突时拒绝整个 projection。
- `Transferred` 必须唯一得到 field 3 `ELF` 与 field 4 exact transfer amount；`TransactionFeeCharged` 必须得到 field 1 `ELF` 与 field 2 amount。
- 只统计 closed set 中的 business effect 与 fee；unsupported method/asset 不自动泛化。

### HTTP Projection

`transactionResultResponseSchema` 已声明 optional `transactionEffect`，但 route 当前未转发 service result。实现只补齐已存在 contract 的 field propagation，不增加 operationId、route、authentication、query parameter 或 error code。

## Project Structure

### Mission Documentation

```text
kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── transaction-reconciliation.md
```

### Repository Surfaces

```text
src/
├── domain/transaction-effect.ts       # closed decoder + consistency projection
├── adapters/aelf-node-adapter.ts      # confirmed result integration/error mapping
└── routes/transactions.ts             # public transactionEffect propagation

tests/
├── unit/aelf-node-adapter.test.ts      # legacy + production-shaped decoder contracts
└── integration/transaction-result.test.ts # black-box HTTP response/error contracts

kitty-specs/12-live-transaction-acceptance-01KZAHY3/
└── issue-matrix.md                     # deferred issue closure after acceptance
```

**Structure Decision**: 扩展现有 domain projector、adapter 与 route；不新增 parser service、database entity 或 generic codec package。

## Data Flow And Error Semantics

1. Adapter 仅在 normalized status 为 `CONFIRMED` 时请求 effect projection。
2. Projector 解码 transaction input，再解码 bounded logs。
3. Transfer event value/symbol 必须与 input 完全一致；fee logs checked-sum。
4. Projection 成功时，adapter 返回 closed typed effect；route 原样传递该 value object。
5. 任一 decode/consistency error 向 adapter 抛出；adapter 继续包装为 `AelfNodeProviderUnavailableError`，service 继续映射为 retriable `AELF_NODE_UNAVAILABLE`。
6. Raw payload 仅通过既有 redaction boundary 暴露，fixture 不记录真实 wallet identity。

## Test Strategy

1. RED：在 unit test 加去敏 production-shaped fixture，证明当前 JSON params 触发 safe error。
2. RED：在 integration test 通过 `/transactions/:txId` 断言 `transactionEffect`；当前 route 因字段丢失失败。
3. GREEN：实现 JSON params strategy 与 indexed/non-indexed fragment merge。
4. GREEN：route 传递 `transactionEffect`，schema 不变。
5. REFACTOR：提取 normalized field/evidence helper，保持每个函数单一职责与线性复杂度。
6. Negative matrix：invalid JSON、wrong symbol、unsafe/non-integral amount、missing fee、duplicate/conflicting fields、amount mismatch、oversized fragments、unsupported method。
7. Regression：既有 protobuf fixture、pending/failed、routing、redaction、circuit tests 全部通过。
8. Gates：focused tests、typecheck、full suite、contract/security/docs/dependency/secret scan；完整 release gate 在 NyxID/PostgreSQL prerequisite 可用时运行。

## Implementation Concern Map

### IC-01 — Dual-Format Transfer Input

- **Purpose**: 将 production JSON params 与 legacy protobuf params 归一为同一 verified transfer input。
- **Relevant requirements**: FR-001, FR-002, FR-004, FR-005; NFR-001, NFR-002, NFR-003; C-001, C-002
- **Affected surfaces**: `src/domain/transaction-effect.ts`, `tests/unit/aelf-node-adapter.test.ts`
- **Sequencing/depends-on**: none
- **Risks**: number precision loss、JSON ambiguity、意外放宽 unsupported asset/method

### IC-02 — Indexed/Non-Indexed Effect Assembly

- **Purpose**: 从多个 protobuf fragments 唯一组装 transfer 与 fee fields，并拒绝冲突 evidence。
- **Relevant requirements**: FR-001, FR-003, FR-004, FR-005; NFR-001, NFR-002; C-002
- **Affected surfaces**: `src/domain/transaction-effect.ts`, `tests/unit/aelf-node-adapter.test.ts`
- **Sequencing/depends-on**: IC-01
- **Risks**: duplicate field 被静默覆盖、fee double-count、跨 log 错配

### IC-03 — Public Route Contract And Closure

- **Purpose**: 把已验证 typed effect 传递到公开 route，并完成 black-box/security/follow-up evidence。
- **Relevant requirements**: FR-006, FR-007, FR-008; NFR-004, NFR-005, NFR-006; C-003, C-004, C-005
- **Affected surfaces**: `src/routes/transactions.ts`, `tests/integration/transaction-result.test.ts`, Mission 13 artifacts, Mission 12 `issue-matrix.md`
- **Sequencing/depends-on**: IC-01, IC-02
- **Risks**: schema 声明与 handler 再次 drift、fixture 泄露地址、文档提前声明 PASS

## Delivery And Rollback

### Delivery

1. 提交 production-shaped RED tests。
2. 实现 dual-format decoder 与 fragment merge。
3. 补齐 route projection，跑 focused/full/security gates。
4. 独立 review 后更新 Mission 12 deferred issue evidence。

### Rollback

1. 回退 Mission 13 implementation commit 即恢复原 parser；不涉及 DB migration 或链上补偿。
2. 保留 Mission 12 public tx evidence 与 FAIL review history，不重写链上事实。
3. 若 production shape 仍不明确，Gateway 继续 fail closed，不使用 direct RPC 结果伪造 API success。

## Cost And Schedule

- 预计 1–2 engineer-days。
- 链上成本：`0 ELF`；本 Mission 不发送 transaction。
- 外部依赖：public RPC 只用于可选 read-only recheck；automated tests 使用 tracked sanitized fixture。

## Planning Readiness

所有 architecture、compatibility、error 与 privacy 决策已确定，无 unresolved clarification。Plan 可进入 `/spec-kitty.tasks`，由 tasks phase 将三个 implementation concerns 切分为可 review work packages。
