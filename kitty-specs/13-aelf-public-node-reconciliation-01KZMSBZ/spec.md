# Mission Specification: AELF Public-Node Reconciliation

## Background / 背景

Mission 12 的 `CORE-01` 已通过 Gateway 完成一笔受控 tDVV transfer，公开节点确认交易为 `MINED`。但 Gateway transaction-result route 无法消费该节点的真实响应：transaction params 以 JSON text 返回，event 字段分布在 indexed 与 non-indexed fragments 中。结果是已确认交易被错误映射为 `AELF_NODE_UNAVAILABLE`，operator 只能绕过 Gateway 直接查询 public RPC。

## Goal / 目标

让 operator 能通过 Gateway 对真实 AELF/tDVV public-node transaction result 完成可靠 reconciliation：对已确认的 ELF transfer 返回准确、闭合、脱敏的 transaction effect；继续兼容既有节点响应；对缺失、冲突或模糊证据保持 fail closed。

## Non-Goals / 非目标

- 不发送、重放或构造任何新的链上 transaction。
- 不改变 prepare、approval、send、budget、write-mode 或 exactly-once dispatch 规则。
- 不新增 generic raw transaction、generic contract event decoder 或 provider-native dispatcher。
- 不扩展 Token、Awaken、DAO、NFT 等业务 workflow。
- 不要求 Mobile Approve，不要求 AELF MainChain 资金，也不公开 wallet address 或 private operator data。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** 需要确认 Gateway write 最终链上 effect 的 operator 或受权 agent。  
**Trigger:** actor 使用 chain ID 与 canonical txId 查询一笔 public node 已记录的 transaction。  
**Desired outcome:** Gateway 对 confirmed ELF transfer 返回 `CONFIRMED`、block 信息与准确 typed effect；pending/failed transaction 保持既有状态语义。  
**Primary invariant:** Gateway 只能从彼此一致的 transaction input 与 event evidence 生成 effect；任何关键字段缺失、重复冲突、金额不一致或无法唯一解释时必须 fail closed，不能猜测或返回部分 confirmed effect。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Production-Shaped Confirmed Transfer

1. Operator 查询 Mission 12 `CORE-01` 的去敏真实 tDVV response fixture。
2. Gateway 将 JSON-form transaction params 与 indexed/non-indexed event fragments 组合为一个一致的 ELF transfer effect。
3. 响应为 `CONFIRMED`，block 为 `332246938`，value 为 `0.001 ELF`，fee 为 `0.003175 ELF`，business effect count 为 `1`。

### Scenario 2: Backward-Compatible Confirmed Transfer

1. Operator 查询符合既有 encoded/protobuf contract 的 confirmed response。
2. Gateway 继续返回与现有 contract 相同的 typed effect。
3. 新增兼容性不得改变 pending、failed、chain routing、redaction 或 circuit-breaker 行为。

### Scenario 3: Conflicting Or Incomplete Evidence

1. Node response 缺少 transaction params、缺少 fee event、包含多个不一致的 symbol/amount，或 indexed 与 non-indexed fragments 不能唯一组合。
2. Gateway 返回既有 safe provider-unavailable error boundary。
3. 响应不得包含 guessed amount、partial confirmed effect、raw secret、wallet identity 或 provider internals。

### Scenario 4: Release And Evidence Closure

1. 新测试从 Gateway 的 public transaction-result boundary 验证 production-shaped fixture，而不直接调用内部 helper 伪造成功。
2. Mission 12 的 deferred reconciliation issue 关联到本 Mission 的验收证据。
3. 验证过程仅执行 read/test，不产生新链上 write 或 Mobile approval request。

## Functional Requirements / 功能需求

| ID | Requirement | Status |
|---|---|---|
| FR-001 | Gateway MUST reconcile the sanitized production-shaped `CORE-01` public-node result as a confirmed ELF transfer with the exact observed block, value, fee, and effect count. / Gateway 必须将 `CORE-01` 去敏真实 public-node result 解析为准确的 confirmed ELF transfer。 | Confirmed |
| FR-002 | Gateway MUST continue to reconcile the previously supported encoded/protobuf transaction and log representation without observable contract drift. / Gateway 必须继续兼容既有 encoded/protobuf transaction 与 log 表示。 | Confirmed |
| FR-003 | Gateway MUST combine indexed and non-indexed fragments only when they form one unambiguous event whose symbol and amount agree with the transaction input. / 仅当 fragments 能唯一组成且与 transaction input 一致时，才能合并 indexed/non-indexed event evidence。 | Confirmed |
| FR-004 | Confirmed ELF transfer projection MUST report canonical txId, raw value, raw fee, zero allowance, exact business effect count, `ELF`, and 8 decimals. / confirmed ELF transfer projection 必须返回闭合、准确的 typed effect。 | Confirmed |
| FR-005 | Missing, malformed, oversized, duplicated, conflicting, unsupported, or ambiguous evidence MUST fail closed through the existing safe error boundary and MUST NOT fabricate a confirmed effect. / 任一不可唯一验证的 evidence 必须 fail closed。 | Confirmed |
| FR-006 | Pending and failed node statuses, strict AELF/tDVV routing, timeout/circuit behavior, and redacted diagnostics MUST retain their existing observable behavior. / 非 confirmed 状态、chain routing、timeout/circuit 与脱敏诊断不得回归。 | Confirmed |
| FR-007 | The public transaction-result route MUST be covered by a production-shaped black-box regression that would fail if the reconciliation implementation were removed or bypassed. / public route 必须有 production-shaped black-box regression，且不能依赖 synthetic success fixture。 | Confirmed |
| FR-008 | Mission 12's deferred reconciliation issue MUST reference this Mission's accepted fix evidence before Mission 13 closeout. / Mission 13 收尾前必须闭环 Mission 12 deferred issue。 | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement | Status |
|---|---|---|
| NFR-001 | The sanitized `CORE-01` fixture MUST deterministically produce `valueRaw=100000`, `feeRaw=317500`, `allowanceRaw=0`, and `effectCount=1` in 100% of runs. | Confirmed |
| NFR-002 | All malformed/conflicting fixture variants MUST produce zero partial or fabricated confirmed effects. | Confirmed |
| NFR-003 | Existing unit and integration reconciliation tests MUST remain 100% passing, including the legacy encoded/protobuf path. | Confirmed |
| NFR-004 | Full test, typecheck, contract/security, documentation sync, dependency, and secret-scan gates MUST pass; the complete release gate MUST pass when its existing external NyxID/PostgreSQL prerequisites are configured. | Confirmed |
| NFR-005 | Tracked fixtures, reports, logs, and mission artifacts MUST contain zero secret, credential, key material, signed transaction, personal absolute path, or private identity findings. | Confirmed |
| NFR-006 | Default automated verification MUST perform zero network writes, zero chain transactions, and zero Mobile approval requests. | Confirmed |

## Constraints / 约束

| ID | Constraint | Status |
|---|---|---|
| C-001 | Implementation follows TDD: production-shaped failing tests are committed before or with the parser behavior they require. | Confirmed |
| C-002 | The parser remains bounded to the closed ELF transfer/fee effect contract; unsupported methods or assets are not generalized silently. | Confirmed |
| C-003 | Existing public API schemas and error codes remain backward compatible. | Confirmed |
| C-004 | Raw node payloads may be retained only inside existing redacted diagnostics; public fixtures and artifacts use explicit field allowlists. | Confirmed |
| C-005 | No remote push and no merge to `main` occur without separate operator authorization. | Confirmed |

## Key Entities / 关键实体

- **Transaction Result:** public node 对 txId 返回的状态、block、transaction input 与 logs。
- **Event Fragment:** indexed 或 non-indexed 的 event field segment；只有唯一、一致的组合才构成 evidence。
- **Confirmed Transaction Effect:** Gateway 对 verified ELF transfer 输出的闭合 typed projection。
- **Production-Shaped Fixture:** 从 `CORE-01` public response 去敏并最小化得到、仍保留真实字段布局的 test contract。

## Assumptions And Dependencies / 假设与依赖

- `CORE-01` public txId、block、value、fee 与 event count 已由 public tDVV RPC 独立确认。
- Public node 允许同一语义存在 JSON-form 与 encoded/protobuf-form response；两者都属于需要支持的 provider contract。
- 当前 Gateway safe error boundary `AELF_NODE_UNAVAILABLE` 与 redaction policy 保持不变。
- NyxID login/runtime availability 是 complete release gate 的既有外部 prerequisite，不属于本 parser Mission 的行为变更。

## Success Criteria / 成功标准

1. 对去敏 `CORE-01` response 的 Gateway route 查询 100% 返回准确 `CONFIRMED` effect，不再返回 `AELF_NODE_UNAVAILABLE`。
2. 既有 encoded/protobuf reconciliation 行为 100% 保持通过。
3. 所有 malformed、conflicting 与 ambiguous evidence test 都 fail closed，零 fabricated/partial effect。
4. 相关 automated gate 与 secret scan 全部通过，tracked sensitive finding 为零。
5. Mission 13 验证期间链上 transaction 与 Mobile approval request 均为零。
