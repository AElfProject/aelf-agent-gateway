# Mission Specification: AELF Reconciliation Review Closure

## Background / 背景

Mission 13 已让 production-shaped `CORE-01` 交易通过 Gateway 返回准确的 confirmed ELF effect，但 post-merge mission review 证明 fail-closed contract 仍有一个结构性缺口：当 public-node payload 同时提供大小写或兼容 alias 时，部分字段仍采用“取第一个值”，相互冲突的 evidence 可以被确认为成功。该 review 同时发现 Mission 13 自身缺少 terminal issue matrix，且 accept 后的 PASS matrix、acceptance metadata 与 WP02 completion checklist 被后续 squash merge 覆盖成 stale 状态。

## Goal / 目标

让 operator 只能从单一、无歧义且与查询 identity 一致的 transaction-result evidence 获得 confirmed effect；让 maintainer 能从 current Mission 13 artifacts 还原真实 lifecycle：曾 accept、post-merge review 失败、finding 由 Mission 14 修复并重新验证，而不是看到 pending placeholder 或被改写的历史结论。

## Non-Goals / 非目标

- 不发送、准备、批准、重放或构造任何链上 transaction。
- 不要求 Mobile approval、NyxID login、钱包资金或 AELF MainChain Token。
- 不扩展 Token、Awaken、DAO、NFT、wallet 或其他 provider workflow。
- 不创建 generic provider decoder，也不改变其他 provider adapter 的 compatibility policy。
- 不新增 route、operationId、error code、authentication scope 或 public response field。
- 不改写 Mission 13 已提交的 FAIL mission-review report、historical review cycle 或 event history。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** 查询并核对 public-node transaction result 的 Gateway operator，以及审计 mission closure evidence 的 maintainer。  
**Trigger:** operator 查询 AELF/tDVV transaction，node 返回单一 alias payload、冲突 alias payload，或与请求 txId 不同的 result；maintainer 检查 Mission 13 terminal artifacts。  
**Desired outcome:** 单一、匹配的 payload 保持既有 confirmed/pending/failed semantics；任一 duplicated/conflicting identity、status、transaction input 或 event alias 返回既有 safe provider-unavailable boundary；Mission 13 current evidence 显示完整、terminal、可追溯的修复链。  
**Primary invariant:** Gateway 不得从多套 provider aliases 中选择一个“看起来可用”的值来生成 confirmed effect；任何 identity 或 effect evidence 的多义性都必须整体 fail closed。

## Domain Language / 领域语言

- **Provider alias:** public-node compatibility payload 对同一语义字段使用的备选名称，例如 `Status`/`status`。单独出现任一受支持 alias 是 compatible；同时出现多个 alias 是 ambiguous evidence。
- **Query identity:** operator 请求中的 canonical txId。provider 返回的 transaction identity 必须与其完全一致。
- **Terminal evidence:** verdict 与 evidence reference 均已确定，不是 empty、`unknown`、`pending` 或 surviving `in-mission` 状态。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Single Compatible Alias

1. Operator 查询一笔 confirmed AELF/tDVV transaction。
2. Provider 对每个语义只返回一套受支持 alias，transaction identity 与 query identity 一致。
3. Gateway 保持 Mission 13 的 exact CORE-01 effect 与 legacy protobuf behavior。

### Scenario 2: Conflicting Provider Aliases

1. Provider 同时返回任一对或任一组 compatibility aliases，无论值相同还是不同。
2. Gateway 将 evidence 视为 ambiguous，并通过既有 `AELF_NODE_UNAVAILABLE` boundary fail closed。
3. Public response 不包含 partial effect、被选中的 alias value、raw provider payload 或 parser detail。

### Scenario 3: Transaction Identity Mismatch

1. Operator 查询 canonical txId A，但 provider result 声明 canonical txId B。
2. Gateway 不得把 B 或其 effect 当作 A 的 reconciliation 结果。
3. 请求通过既有 safe error boundary 失败，诊断保持脱敏。

### Scenario 4: Mission 13 Lifecycle Closure

1. Maintainer 阅读 Mission 13 的 acceptance、task、issue 与 post-merge review artifacts。
2. Artifacts 保留原始 accept 与 FAIL review 的真实时间顺序，并引用 Mission 14 的 fix/review evidence。
3. 所有 current issue verdict 与 task markers 都达到 terminal state，不再显示 placeholder 或未完成状态。

## Functional Requirements / 功能需求

| ID | Requirement | Status |
|---|---|---|
| FR-001 | Gateway MUST reject a transaction result when more than one supported transaction-id alias is present, and MUST reject a single provider transaction id that differs from the query identity. / transaction identity 必须唯一且与 query txId 一致。 | Confirmed |
| FR-002 | Gateway MUST reject simultaneous or conflicting status aliases and MUST NOT project a confirmed effect when status evidence is ambiguous. / status aliases 多义时不得产生 confirmed effect。 | Confirmed |
| FR-003 | Gateway MUST reject simultaneous aliases for result wrappers, transaction objects, methods, or params before decoding any selected value. / wrapper 与 transaction input aliases 必须唯一。 | Confirmed |
| FR-004 | Gateway MUST reject simultaneous aliases for logs, event names, indexed fragments, or non-indexed fragments before assembling effect evidence. / log 与 event aliases 必须唯一。 | Confirmed |
| FR-005 | Every ambiguity or identity mismatch in FR-001 through FR-004 MUST map to the existing safe provider-unavailable public boundary with no partial effect or raw evidence disclosure. / 所有冲突必须整体 fail closed 且脱敏。 | Confirmed |
| FR-006 | A single supported uppercase or lowercase alias MUST retain existing confirmed, pending, failed, CORE-01, and legacy protobuf semantics. / 单一 alias compatibility 不得回归。 | Confirmed |
| FR-007 | Public-route black-box tests MUST prove alias conflicts and identity mismatch fail at the Gateway boundary and MUST fail if the ambiguity guard is removed or bypassed. / public boundary 必须有 deletion-sensitive regression。 | Confirmed |
| FR-008 | Mission 13 MUST gain an issue matrix whose post-merge findings all have terminal verdicts and traceable Mission 14 evidence references. / Mission 13 issue matrix 必须 terminal。 | Confirmed |
| FR-009 | Mission 13 current acceptance metadata, acceptance criteria, and WP02 task markers MUST be synchronized without deleting or rewriting its historical FAIL review, rejection cycles, or status events. / 修复 current evidence，但保留历史事实。 | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement | Status |
|---|---|---|
| NFR-001 | 100% of the enumerated alias-pair and query-identity mismatch cases MUST return zero confirmed/partial transaction effects. | Confirmed |
| NFR-002 | The exact CORE-01 projection MUST remain `valueRaw=100000`, `feeRaw=317500`, `allowanceRaw=0`, `effectCount=1`, `ELF`, and 8 decimals in 100% of runs. | Confirmed |
| NFR-003 | Focused unit/integration, full, typecheck, build, contract, architectural, security, docs, dependency, and secret gates MUST have zero newly introduced failures. | Confirmed |
| NFR-004 | Alias validation MUST remain linear in the number of inspected fields and existing bounded payload/log limits MUST remain unchanged. | Confirmed |
| NFR-005 | Tracked code, fixtures, reports, and mission artifacts MUST have zero secret, credential, wallet identity, signed transaction, private payload, or personal absolute-path findings. | Confirmed |
| NFR-006 | Automated Mission 14 verification MUST perform zero network writes, zero chain transactions, zero wallet actions, and zero Mobile approval requests. | Confirmed |
| NFR-007 | Mission 13 current artifacts MUST contain zero placeholder acceptance rows, zero non-terminal issue verdicts, and zero unchecked completed WP02 task markers after closure. | Confirmed |

## Constraints / 约束

| ID | Constraint | Status |
|---|---|---|
| C-001 | Runtime changes follow RED -> GREEN -> REFACTOR through pre-existing adapter and HTTP entry points. | Confirmed |
| C-002 | The fix remains bounded to the AELF transaction-result reconciliation trust boundary and does not establish a repository-wide generic provider-field policy. | Confirmed |
| C-003 | Existing public API schemas, routes, status semantics, redaction, circuit, timeout, and error codes remain backward compatible. | Confirmed |
| C-004 | Historical Mission 13 review reports, review-cycle files, status events, public tx facts, and commit history are immutable evidence and MUST NOT be rewritten. | Confirmed |
| C-005 | No remote push and no merge to `main` occur without separate operator authorization. | Confirmed |

## Key Entities / 关键实体

- **Transaction Result Evidence:** provider result envelope, identity, status, transaction input 与 logs 的组合。
- **Alias Group:** 多个受支持 field names 对应的同一 semantic value；一次 payload 中最多允许出现一个成员。
- **Confirmed Transaction Effect:** 仅由单义、匹配的 input 与 event evidence 生成的 closed typed projection。
- **Mission Closure Evidence:** acceptance matrix、metadata、task markers、issue matrix、review report 与 status history 的可追溯集合。

## Assumptions And Dependencies / 假设与依赖

- Public-node compatibility 继续允许 uppercase 或 lowercase 单一 alias；本 Mission 只禁止同时存在多个 aliases。
- `CORE-01` 的 public txId、block、value 与 fee 仍是已批准的公开测试事实；钱包地址与 signer material 仍不可公开。
- Mission 13 accept commit `514acbe`、post-merge review commit `53fa16c` 与 lifecycle history 均可在本地 git 中复核。
- 完整 release gate 仍可能依赖外部 PostgreSQL/NyxID 环境；本 Mission 不为满足该 prerequisite 发起登录或 Mobile approval。

## Success Criteria / 成功标准

1. 枚举的所有 alias conflict 与 query txId mismatch cases 100% 返回 safe failure，零 confirmed/partial effect。
2. CORE-01 与 legacy protobuf positive cases 100% 保持原 exact output。
3. Mission 13 issue matrix、acceptance criteria 与 WP02 markers 达到 100% terminal consistency，同时原 FAIL review 与 event history 保持可见。
4. 相关 automated gates 全部通过，tracked sensitive finding 为零。
5. Mission 14 执行期间链上 transaction、wallet action、Mobile request 与 remote push 均为零。
