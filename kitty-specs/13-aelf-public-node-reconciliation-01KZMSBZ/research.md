# Research: AELF Public-Node Reconciliation

## Scope / 范围

本研究固定 Mission 12 live defect 的 provider contract、兼容策略与测试边界。公开 tDVV RPC 在 planning 时只读请求超时，因此不把实时网络可用性作为实现前置条件；canonical evidence 使用 Mission 12 已记录的去敏观察与 public tx facts。

## Decisions / 决策

### D-001: Dual-Format Params, One Normalized Value

**Decision:** JSON-form 与 canonical protobuf-form `Transaction.Params` 使用独立 bounded decoder，输出同一 `{symbol, amountRaw}` value object。  
**Rationale:** 真实 public node 与 pinned/legacy SDK shape 都已存在；在 effect logic 中分散格式判断会复制 invariants。  
**Alternatives considered:** 仅切换为 JSON 会破坏已有 compatibility；把 JSON 重新编码成 protobuf 增加不必要转换与 ambiguity。

### D-002: Strict Fragment Merge By Field Number

**Decision:** `Indexed[]` 与 `NonIndexed` 分别解码后按 field number 合并；required field 缺失、重复或冲突即拒绝。  
**Rationale:** 真实 `Transferred` event 将 required data 分布在 fragments；静默 last-write-wins 会伪造或错配 effect。  
**Alternatives considered:** 只读取 `NonIndexed` 已被 live response 证伪；拼接 base64 bytes 可能形成非法 protobuf 或改变 field semantics。

### D-003: Route Must Propagate The Existing Typed Field

**Decision:** `/transactions/:txId` 返回 service result 中的 `transactionEffect`。  
**Rationale:** schema 已声明该 optional field，service/redaction boundary 已支持，但 handler 当前丢弃它；这是 passing internal test、failing public contract 的典型 gap。  
**Alternatives considered:** 让 operator 读取 `rawDetails` 会突破 closed typed boundary，且无法安全做 budget/effect accounting。

### D-004: Preserve Existing Fail-Closed Error Boundary

**Decision:** parser/consistency error 继续映射为 retriable `AELF_NODE_UNAVAILABLE`，本 Mission 不新增 error code。  
**Rationale:** API compatibility 与安全优先；confirmed evidence 不足时不能返回 partial success。  
**Alternatives considered:** 返回 `CONFIRMED` 但省略 effect 会让 caller 误以为 reconciliation 完成；暴露 parser detail 会泄漏 provider internals。

### D-005: Offline Sanitized Fixture Is Canonical Test Evidence

**Decision:** automated regression 使用最小、去敏、production-shaped fixture；public RPC 只作为可选 read-only confirmation。  
**Rationale:** planning 时 public endpoint 可长时间无响应；CI 与 TDD 不能依赖网络稳定性。  
**Alternatives considered:** live-only test 不可重复；保存完整 raw response 增加地址与 provider payload 泄漏风险。

## Risks And Mitigations / 风险与缓解

| Risk | Mitigation |
|---|---|
| JSON amount 超出 safe integer | 仅接受 safe integer number 或 canonical decimal string，并检查 signed-int64 bound |
| Duplicate fragment field 被覆盖 | merge 前要求每个 required field 唯一；重复/冲突拒绝 |
| Fee 被重复累计 | 每个 fee log 独立验证 symbol/amount，bounded checked sum |
| Route/schema drift | black-box response test 直接断言 `transactionEffect` |
| Fixture 泄漏 wallet identity | 保留字段布局与经济数值，替换或省略地址/非必要 payload |
| Public RPC unavailable | offline fixture 为 gate source；live recheck 不阻塞 implementation |

## Open External Prerequisites / 外部前置条件

- Complete `pnpm verify:release` 仍需既有 PostgreSQL 与 NyxID login/runtime prerequisite。
- 本 Mission 的 focused/full/security acceptance 不需要 AELF funding、Mobile Approve 或任何 chain write。
