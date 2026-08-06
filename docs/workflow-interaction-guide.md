# Workflow Interaction Guide / 工作流交互指南

This guide describes current Mission 12 interaction behavior. It distinguishes shipped staged intents from unshipped composite ideas and never treats a future `BOUNDED_COMPOSITE` as current authorization.

本指南描述当前 Mission 12 交互行为。它区分已交付的 staged intent 与未交付的 composite idea，绝不把未来 `BOUNDED_COMPOSITE` 当作当前授权。

## 1. Universal current write flow / 当前通用 write 流程

Every supported write uses the same durable boundary:

每个受支持 write 都使用同一 durable boundary：

1. Discover current read-only state and exact prerequisites. / 查询当前只读状态与 exact prerequisite。
2. Reserve worst-case value, allowance, and fees under the applicable aggregate and per-case caps. / 在适用总 cap 与单 case cap 下 reserve worst-case exposure。
3. Prepare one typed immutable effect. / Prepare 一个 typed immutable effect。
4. Review chain, operation, bounded amount/quantity, target class, contract/method, spender/allowance, fee/risk, expiry, and payload hash. / 审查完整 projection。
5. The same owner approves or denies that exact effect. / 同 owner 审批或拒绝 exact effect。
6. Send only the original `{prepareId}`. / Send 只提交原始 `{prepareId}`。
7. Reconcile public chain state and persist the confirmed or uncertain result. / 通过 public chain state reconcile 并持久化结果。
8. Retry the same reference only; never create a wider replacement to resolve `UNKNOWN`. / Retry 复用引用，禁止 replacement guess。

An approval authorizes only the immutable prepared effect it references. It does not authorize a user goal, provider session, account, future child transaction, different chain, or higher cap.

Approval 只授权其引用的 immutable prepared effect，不授权 user goal、provider session、account、future child transaction、其他 chain 或更高 cap。

## 2. Approval channels / 审批 channel

NyxID is the durable normal/default provider. A NyxID-bound approval keeps `NYXID` semantics for its full lifetime.

NyxID 是 durable normal/default provider。NyxID-bound approval 在整个生命周期保持 `NYXID` semantics。

The Mission 12 acceptance window temporarily creates new approvals through same-owner local human approval. Mobile delivery remains unused during this run. This is not an automatic fallback, Mobile fallback, approval bypass, or provider-outage workaround.

Mission 12 acceptance window 临时通过同 owner local human approval 创建新 approval。本轮不使用 Mobile delivery。这不是 automatic fallback、Mobile fallback、approval bypass 或 provider-outage workaround。

Changing configuration affects only later approvals. A pre-existing NyxID-bound approval cannot be decided locally, and a local approval cannot be reinterpreted as NyxID.

配置变化只影响之后创建的 approval。既有 NyxID-bound approval 不能在本地决定，local approval 也不能重新解释为 NyxID。

Closeout always restores `GATEWAY_APPROVAL_PROVIDER=nyxid`, all domain write flags=false, and `GATEWAY_WRITE_MODE=disabled`.

Closeout 始终恢复 `GATEWAY_APPROVAL_PROVIDER=nyxid`、all domain write flags=false 与 `GATEWAY_WRITE_MODE=disabled`。

## 3. Single-effect workflows / 单 effect 工作流

EOA transfer, curated contract write, DAO proposal, DAO vote, NFT item create, and NFT transfer normally create one target intent, one owner approval, and one confirmed chain effect.

EOA transfer、curated contract write、DAO proposal、DAO vote、NFT item create 与 NFT transfer 通常创建一个 target intent、一次 owner approval 与一个 confirmed chain effect。

The owner reviews the exact semantic projection, not raw provider arguments. Missing authority, active proposal, asset, endpoint, contract, balance, or fixture ends the exact case as `BLOCKED_EXTERNAL`.

Owner 审查 exact semantic projection，不审查 raw provider argument。缺少 authority、active proposal、asset、endpoint、contract、balance 或 fixture 时，exact case 终止为 `BLOCKED_EXTERNAL`。

## 4. Allowance-dependent workflows / 依赖 allowance 的工作流

Awaken swap, NFT collection create, NFT listing, NFT purchase, SEED purchase, and some Token create stages may require an allowance effect before the target effect.

Awaken swap、NFT collection create、NFT listing、NFT purchase、SEED purchase 与部分 Token create stage 可能在 target effect 前需要 allowance effect。

When current allowance is sufficient and policy-valid, only the target effect is prepared. When it is insufficient, current behavior is:

当前 allowance 足够且符合 policy 时，只 prepare target effect。Allowance 不足时，当前行为是：

1. Prepare an exact or capped allowance effect. / Prepare exact 或 capped allowance effect。
2. Review spender, token/symbol, amount, chain, expiry, fee/risk, and payload hash. / 审查 allowance projection。
3. Approve, send by `prepareId`, and reconcile the allowance effect. / 独立 approve、send、reconcile allowance。
4. Reread allowance and all dependent state. / 重新读取 allowance 与 dependent state。
5. Prepare the target effect only when the confirmed prerequisite still matches. / Confirmed prerequisite 仍匹配时才 prepare target。
6. Review, approve, send, and reconcile the target independently. / Target 独立 review、approve、send、reconcile。

Approve plus target is not hidden behind one send or one approval. Confirmed allowance survives a later target failure and is recorded as residual state.

Approve 加 target 不会隐藏在一个 send 或一次 approval 后面。Confirmed allowance 在后续 target 失败后仍存在，并记录为 residual state。

An allowance revoke is not a rollback side effect. If required, it is a separately authorized operator action and separately observed public effect.

Allowance revoke 不是 rollback side effect。必要时它是另行授权的 operator action 与独立观测的 public effect。

## 5. Fungible Token lifecycle / 同质化 Token lifecycle

Mission 12 ships one read-only quote and prepare/send pairs for SEED purchase, Token create, and initial issue. The complete user goal uses **staged per-intent approvals**.

Mission 12 交付一个 read-only quote，以及 SEED purchase、Token create、initial issue 的 prepare/send pair。完整 user goal 使用 **staged per-intent approvals**。

### 5.1 Quote and cap / Quote 与 cap

The quote stage has zero owner approvals and zero chain effects. It records symbol availability, current price, expiry, chain, and contract-set binding.

Quote stage 为零 owner approval、零 chain effect。它记录 symbol availability、current price、expiry、chain 与 contract-set binding。

The independent Token budget remains `UNAPPROVED`. Quote, fee estimate, reserve, balance, provider output, or old approval does not authorize spending.

独立 Token budget 保持 `UNAPPROVED`。Quote、fee estimate、reserve、balance、provider output 或 old approval 不授权花费。

Before purchase, the owner separately gives a newly explicit approved Token cap bound to the current quote, worst-case prerequisite count, fees, reserve, symbol, expiry, chain, and exact contract set.

Purchase 前，owner 另行给出绑定 current quote、worst-case prerequisite count、fee、reserve、symbol、expiry、chain 与 exact contract set 的 newly explicit approved Token cap。

The cap decision allows the runner to test reservations; it is not an approval for allowance, purchase, create, synchronization, or issue.

Cap decision 允许 runner 检查 reservation，但不审批 allowance、purchase、create、synchronization 或 issue。

### 5.2 Purchase stages / Purchase 阶段

If purchase needs allowance, the allowance receives its own immutable prepare, same-owner approval, `prepareId`-only send, and reconciliation. Purchase is prepared only after that effect is confirmed and reread.

Purchase 需要 allowance 时，allowance 有自己的 immutable prepare、same-owner approval、`prepareId`-only send 与 reconciliation。只有该 effect confirmed 并重新读取后才 prepare purchase。

The purchase owner review covers chain, symbol, current quote and cap, seller/market class, spender/allowance, value, fee/risk, expiry, contract set, and payload hash.

Purchase 的 owner review 覆盖 chain、symbol、current quote/cap、seller/market class、spender/allowance、value、fee/risk、expiry、contract set 与 payload hash。

Confirmed purchase is durable. If create fails, times out, is denied, or becomes blocked, do not repeat purchase.

Confirmed purchase 是 durable 的。Create 失败、timeout、deny 或 blocked 时不得重复 purchase。

### 5.3 Create stages / Create 阶段

Token create uses a separate typed intent and approval. The owner reviews chain, symbol, token name, decimals, total supply, issuer/owner authority, burnability or other bounded configuration, fee/risk, expiry, contracts, and payload hash.

Token create 使用独立 typed intent 与 approval。Owner 审查 chain、symbol、token name、decimals、total supply、issuer/owner authority、burnability 等有界 configuration、fee/risk、expiry、contracts 与 payload hash。

Any required prerequisite remains a separately prepared and confirmed effect. The create send contains only its own `prepareId`.

任何 required prerequisite 都是独立 prepared/confirmed effect。Create send 只包含自己的 `prepareId`。

Confirmed create is durable. If later synchronization or issue fails, do not repeat create or purchase.

Confirmed create 是 durable 的。后续 synchronization 或 issue 失败时不得重复 create 或 purchase。

### 5.4 Synchronization and issue / Synchronization 与 issue

When synchronization is required, it is independently prepared, approved, sent, and reconciled before issue. It is not an implicit child of issue.

需要 synchronization 时，它在 issue 前独立 prepare、approve、send、reconcile；不是 issue 的隐含 child。

Issue review covers chain, symbol, issue amount, recipient class, memo/purpose when present, fee/risk, expiry, exact contracts, and payload hash.

Issue review 覆盖 chain、symbol、issue amount、recipient class、适用时的 memo/purpose、fee/risk、expiry、exact contracts 与 payload hash。

Only the issue effect's own same-owner approval authorizes its `prepareId`-only send. A prior purchase/create approval cannot be reused.

只有 issue effect 自己的 same-owner approval 才授权其 `prepareId`-only send。不得复用此前 purchase/create approval。

## 6. Residual state and interruption / Residual state 与中断

After each confirmed effect, persist public confirmation and update the applicable budget before preparing the next effect.

每个 effect confirmed 后，在 prepare 下一 effect 前持久化 public confirmation 并更新适用 budget。

If a later stage fails:

后续 stage 失败时：

- Preserve confirmed allowance, purchase, create, synchronization, or issue state. / 保留已 confirmed state。
- Do not delete an intent, approval, dispatch, confirmation, or audit correlation. / 不删除 durable record。
- Do not repeat a confirmed prerequisite. / 不重复 confirmed prerequisite。
- Mark the exact unresolved stage `BLOCKED_EXTERNAL` or `NOT_RUN` only when its public outcome contract is satisfied. / 按 exact public outcome contract 记录当前 stage。
- Treat `UNKNOWN` as quarantine and stop all new writes. / `UNKNOWN` 进入 quarantine 并停止全部新 write。

## 7. Composite ideas are not current behavior / Composite idea 不是当前行为

`BOUNDED_COMPOSITE`, generalized multi-transaction Manifest approval, provider-native workflow approval, and one-approval purchase-through-issue are not shipped in Mission 12.

Mission 12 未交付 `BOUNDED_COMPOSITE`、generalized multi-transaction Manifest approval、provider-native workflow approval 或 purchase-through-issue one-approval。

Documentation, UI copy, operators, and agents must not summarize current staged approvals as one approval, even when they belong to one user goal.

即使多个 stage 属于同一个 user goal，文档、UI copy、operator 与 agent 也不得把当前 staged approval 总结为一次 approval。

Generic provider/MCP dispatch, arbitrary raw transactions, recurring/open-ended spend, auctions, unrelated mainnet DApp writes, and cross-chain workflows remain unsupported.

Generic provider/MCP dispatch、arbitrary raw transaction、recurring/open-ended spend、auction、无关 mainnet DApp write 与 cross-chain workflow 继续不支持。

## 8. Controlled acceptance evidence / 受控 acceptance evidence

For Mission 12, every write follows the [live runbook](live-transaction-acceptance.md) and [WP08 checklist](v0.3.0-agent-capabilities-live-checklist.md). Normal spend remains within `2 ELF` including fees and each smaller case cap; Token accounting remains separate.

Mission 12 每个 write 都遵循 [live runbook](live-transaction-acceptance.md) 与 [WP08 checklist](v0.3.0-agent-capabilities-live-checklist.md)。普通 spend 同时满足含手续费 2 ELF 与更小 case cap；Token accounting 保持独立。

`PASS` requires confirmed public effects and a confirmed public transaction reference. Automated evidence cannot establish live `PASS`; external gaps remain `BLOCKED_EXTERNAL`.

`PASS` 要求 confirmed public effect 与 confirmed public transaction reference。Automated evidence 不能建立 live `PASS`；外部 gap 保持 `BLOCKED_EXTERNAL`。

Final closure proves all domain write flags false, `GATEWAY_WRITE_MODE=disabled`, and `GATEWAY_APPROVAL_PROVIDER=nyxid`.

最终 closure 证明 all domain write flags=false、`GATEWAY_WRITE_MODE=disabled`、`GATEWAY_APPROVAL_PROVIDER=nyxid`。
