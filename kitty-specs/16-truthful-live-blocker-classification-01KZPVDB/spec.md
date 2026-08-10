# Mission Specification: Truthful Live Blocker Classification

## Background / 背景

Mission 15 的 post-merge review 发现一条会破坏 live evidence 可信度的链路：任意 readiness reader 异常都会被归类为 `BLOCKED_EXTERNAL/ENDPOINT`，随后部分 case 又把 `ENDPOINT` 改写为缺少流动性、权限、资产或 fixture 的具体行动建议。异常只能证明本次 gate 没有得到可信 typed fact，不能证明某一个外部 prerequisite 确实缺失。

## Goal / 目标

让 operator 在 14-case no-Mobile preflight 中清楚区分三种结果：已验证通过、由 typed facts 证明的外部 prerequisite、以及 Gateway/provider read 无法形成可信结论的 defect observation。公开 evidence 只能发布实际被 gate 证明的原因，不得根据 case identity 推测根因。

## Non-Goals / 非目标

- 不改变现有 PASS、`BLOCKED_EXTERNAL`、`NOT_RUN` public status 集合。
- 不执行任何 tDVV write，不创建 approval，不签名或广播交易。
- 不购买 MainChain SEED，不创建 AELF MainChain Token，不授权 Token budget。
- 不公开 provider raw error、payload、URL、credential、stack trace、私有 ledger 或本机路径。
- 不改变既有 CORE-01 链上事实或重复其 effect。
- 不执行 remote push，也不合并到 `main`。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** 运行 production live acceptance catalog 的 Gateway operator。

**Trigger:** operator 对全部 14 个 case 执行 no-Mobile read-only preflight。

**Desired outcome:** 每个 case 得到一个可追溯终态。只有完整 typed facts 明确指出缺少资金、权限、资产、fixture、allowance、contract 或 freshness 时，结果才是 `BLOCKED_EXTERNAL`；reader/route/normalization/composition 无法产生可信 typed facts 时，结果是 `NOT_RUN` defect observation，并提示修复或重试 Gateway/provider read，而不是要求 operator 提供未经证明的外部资产。

**Primary invariant:** defect observation 与 external prerequisite 在 private state、public evidence、docs 和 tests 中不得互相转换。

## Domain Language / 领域语言

- **External prerequisite:** 由成功读取并验证的 typed facts 证明、且位于 Gateway 控制范围外的资金、权限、资产、fixture 或 provider state。
- **Defect observation:** Gateway/provider read 未能形成可信 typed facts 的安全终态；可能来自 endpoint、payload drift、normalization、composition 或内部错误，但不推测未经证明的具体根因。
- **Truthful blocker:** 原因、状态和 next action 均由同一次 typed gate observation 直接支持，不由 case identity 补写。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Typed External Prerequisite

1. Reader 成功返回 identity、freshness、contract 和 rights 均可验证的 typed facts。
2. Gate 明确发现某一个外部 prerequisite 缺失，例如 `OWNED_ITEM`。
3. Private state 和 public evidence 保留同一个 prerequisite 语义，并产生零 prepare、approval、signing、broadcast 和 effect。

### Scenario 2: Reader Or Composition Defect

1. Reader 因 endpoint、malformed payload、normalization 或内部异常无法形成 typed facts。
2. Case 终止为 `NOT_RUN` defect observation，公开文本仅说明 Gateway/provider read 需要修复或重试。
3. 结果不得变为 `BLOCKED_EXTERNAL`，不得声称缺少 liquidity、authority、asset 或 fixture，并产生零 write-capable action。

### Scenario 3: Complete Read-Only Preflight

1. Operator 从 write-disabled、所有 domain flags=false、Token budget `UNAPPROVED` 的 posture 启动完整 14-case preflight。
2. Runner 按 canonical order 评估全部 case，并为每个 case 发布一个可信终态。
3. 本轮不使用 `--execute`，不触发 Mobile，也不创建任何新链上 effect。

### Scenario 4: Evidence Re-publication

1. Publisher 从同一受控 private state 生成 JSON、Markdown 和 acceptance report。
2. `BLOCKED_EXTERNAL` 只包含原始 typed prerequisite 对应的 bounded next action。
3. Defect observation 不包含 prerequisite 字段，且 JSON/Markdown 保持完整 parity。

## Functional Requirements / 功能需求

| ID | Requirement | Status |
|---|---|---|
| FR-001 | Any reader, route, normalization, timeout, or composition failure that prevents formation of trusted typed facts MUST remain distinguishable from `BLOCKED_EXTERNAL`. | Confirmed |
| FR-002 | A defect observation MUST terminate the affected case as `NOT_RUN`, contain a bounded safe operator action, and perform zero prepare, approval, signing, send, broadcast, replacement, or chain effect. | Confirmed |
| FR-003 | `BLOCKED_EXTERNAL` MUST be produced only from a successful typed fact evaluation that selects one explicit prerequisite code; case identity MUST NOT reinterpret `ENDPOINT` as an asset, authority, fixture, liquidity, balance, or allowance conclusion. | Confirmed |
| FR-004 | Public JSON and Markdown MUST preserve the private outcome class: typed external prerequisite becomes a bounded prerequisite, while defect observation has no prerequisite field and exposes no raw failure detail. | Confirmed |
| FR-005 | The complete canonical fourteen-case no-Mobile read-only preflight MUST publish one terminal row per case from current observations, with no write-capable action and no MainChain Token authorization. | Confirmed |
| FR-006 | Operator documentation and acceptance evidence MUST explicitly distinguish external prerequisites from defect observations and state the correct next action for each non-PASS case. | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement | Status |
|---|---|---|
| NFR-001 | 100% of injected reader exceptions across all 14 case bindings MUST be deletion-sensitive and MUST never yield `BLOCKED_EXTERNAL`. | Confirmed |
| NFR-002 | A completed preflight MUST publish exactly 14 unique rows in canonical order, with JSON/Markdown metadata and row-field parity. | Confirmed |
| NFR-003 | Provider calls MUST remain bounded to page size <=20 and timeout <=15 seconds; defect handling MUST not weaken existing payload, depth, identity, freshness, or contract guards. | Confirmed |
| NFR-004 | Full, focused, contract, architectural, typecheck, build, security, docs, dependency, secret, and diff gates MUST introduce zero failures. | Confirmed |
| NFR-005 | Tracked artifacts MUST contain zero credential, provider raw payload, signed transaction, private ledger path, personal path, or stack-trace finding. | Confirmed |
| NFR-006 | The evidence run MUST send zero Mobile requests, create zero new prepare/approval/sign/send/broadcast/effect, and finish write-disabled with all domain flags false. | Confirmed |

## Constraints / 约束

| ID | Constraint | Status |
|---|---|---|
| C-001 | Preserve the existing public status enum; use `NOT_RUN` for safe defect observations rather than adding a breaking status. | Confirmed |
| C-002 | Preserve immutable prepare, same-owner LOCAL approval, prepareId-only send, exactly-once dispatch, and public reconciliation behavior for future READY writes. | Confirmed |
| C-003 | The remediation follows RED -> GREEN -> REFACTOR with black-box production-composition coverage and a deletion-sensitive negative test. | Confirmed |
| C-004 | No normal write case executes in this mission; the refreshed acceptance window is read-only regardless of readiness. | Confirmed |
| C-005 | TOKEN-02 and TOKEN-03 remain outside scope; no MainChain funding inference, approval, purchase, create, signing, or broadcast is permitted. | Confirmed |
| C-006 | CORE-01 and TOKEN-01 existing public facts may be revalidated but must not be fabricated, repeated, or treated as spend authorization. | Confirmed |
| C-007 | Public evidence remains a strict positive allowlist and may expose the approved test wallet/transaction reference but no private material. | Confirmed |
| C-008 | No remote push or merge to `main` occurs without separate operator authorization. | Confirmed |

## Assumptions And Dependencies / 假设与依赖

- Mission 15 public and private evidence formats remain readable so the remediation can prove backward-compatible parsing.
- Public provider and node state may drift; a fresh read-only observation is authoritative and may legitimately change case outcomes.
- A defect observation is safer and more truthful than an inferred external prerequisite when the reader cannot supply typed facts.
- The operator has already authorized autonomous Kitty workflow and no-Mobile, zero-write verification; no additional product decision is needed.

## Success Criteria / 成功标准

1. Injecting an exception into any one of the 14 production case readers produces `NOT_RUN` defect evidence and never `BLOCKED_EXTERNAL`.
2. Every published `BLOCKED_EXTERNAL` row can be traced to one typed prerequisite code produced by successful fact evaluation, with no `caseId + ENDPOINT` reinterpretation table.
3. A fresh read-only run publishes exactly 14 canonical rows and zero new prepare, approval, signing, send, broadcast, Mobile request, Token spend, or chain effect.
4. Public evidence and operator documentation truthfully separate external actions from Gateway/provider remediation while passing all privacy and parity gates.
5. All repository quality gates pass and final configuration is write-disabled with all domain flags false.
