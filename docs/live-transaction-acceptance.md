# Mission 15 Production Live-Case Acceptance / Mission 15 生产真实 Case 验收

## 1. Authority and purpose / 权威与目的

This document is the canonical operator-to-reviewer runbook for Mission 15. It is governance and operating guidance, not authorization, a transaction request, or a source of synthetic live evidence.

本文是 Mission 15 的权威 operator-to-reviewer runbook。它是治理与操作指南，不是授权、交易请求或合成 live evidence 的来源。

An operator must supply all local configuration, reviewed case input, current external prerequisites, and human decisions through the private operating environment. Nothing in this repository grants access to an account, signer, provider, asset, contract, or budget.

Operator 必须在私有运行环境中提供全部本地配置、已审查的 case input、当前外部前置条件与人工决定。仓库内任何内容都不授予 account、signer、provider、asset、contract 或 budget 的访问权。

Mission 15 documents a controlled exception window. Normal behavior remains read-only with `GATEWAY_WRITE_MODE=disabled`, all domain write flags false, and `GATEWAY_APPROVAL_PROVIDER=nyxid`.

Mission 15 记录的是受控例外窗口。正常行为保持 read-only：`GATEWAY_WRITE_MODE=disabled`、所有 domain write flags 为 false、`GATEWAY_APPROVAL_PROVIDER=nyxid`。

## 2. Sources of truth / 事实来源

The exact operation list comes only from `nyxIdV030RequiredCatalogOperations` and runtime OpenAPI. The exact live case list comes only from `LIVE_CASE_CATALOG`. Public evidence fields come only from `contracts/live-evidence.schema.json`.

Exact operation list 只来自 `nyxIdV030RequiredCatalogOperations` 与 runtime OpenAPI。Exact live case list 只来自 `LIVE_CASE_CATALOG`。Public evidence field 只来自 `contracts/live-evidence.schema.json`。

The implementation and its tests define shipped behavior. This runbook does not create an operation, case, approval mode, fallback, composite workflow, or evidence status that the runtime does not expose.

实现与测试定义已交付行为。本文不会创造 runtime 未暴露的 operation、case、approval mode、fallback、composite workflow 或 evidence status。

The exact 72-operation catalog and automated gates prove contract availability and shape. They are not live-chain evidence and do not prove funding, authority, fixture availability, or permission to spend.

Exact 72-operation catalog 与 automated gate 只证明 contract 可用性与形状。它们不是 live-chain evidence，也不证明 funding、authority、fixture 可用性或花费权限。

Provider code defect is not an external prerequisite. A provider defect fails implementation/readiness review and must be fixed; `BLOCKED_EXTERNAL` is reserved for a typed current-world prerequisite such as authority, balance, fixture, liquidity, or MainChain scope.

Provider code defect 不是 external prerequisite。Provider defect 必须作为实现/readiness 问题修复；`BLOCKED_EXTERNAL` 只用于 authority、balance、fixture、liquidity 或 MainChain scope 等有类型的当前外部前置条件。

## 3. Non-negotiable safety envelope / 不可协商的安全包络

The normal aggregate maximum-loss cap is **2 ELF including fees / 含手续费**. The aggregate cap never replaces **each smaller per-case cap / 每个更小的单 case cap**.

普通 aggregate maximum-loss cap 是 **2 ELF including fees / 含手续费**。Aggregate cap 绝不替代 **each smaller per-case cap / 每个更小的单 case cap**。

Ordinary writes are tDVV-only. Every ordinary case has a maximum exposure of `0.01 ELF` including fee, while the normal aggregate remains at most `2 ELF` including fees. TOKEN-02 and TOKEN-03 MainChain purchase/create are excluded from Mission 15.

普通 write 仅限 tDVV。每个普通 case 的 exposure 上限为含 fee 的 `0.01 ELF`，normal aggregate 上限仍为含 fee 的 `2 ELF`。Mission 15 排除 TOKEN-02 与 TOKEN-03 的 MainChain purchase/create。

Before every normal write, confirmed exposure plus reserved worst-case value, allowance, and fees must remain at or below both caps. No rounding, provider estimate, or unused balance widens either cap.

每次普通 write 前，confirmed exposure 加 reserved worst-case value、allowance 与 fee 必须同时不超过两个 cap。不得用 rounding、provider estimate 或未使用 balance 扩大任一 cap。

The Token budget is a separate ledger and starts `UNAPPROVED`. It never inherits the normal 2 ELF cap or any earlier approval.

Token budget 使用独立 ledger 且从 `UNAPPROVED` 开始。它不会继承普通 2 ELF cap 或任何旧 approval。

A Token quote, fee estimate, reserve, balance, provider response, or old approval is information only. It does not authorize spending.

Token quote、fee estimate、reserve、balance、provider response 或旧 approval 只是信息，不授权花费。

SEED purchase remains forbidden until the owner reviews a current quote, worst-case prerequisite count, fee estimate, reserve, expiry, symbol, chain, and contract-set binding, then supplies a **newly explicit approved Token cap** for this run.

在 owner 审查 current quote、worst-case prerequisite count、fee estimate、reserve、expiry、symbol、chain 与 contract-set binding，并为本轮给出 **newly explicit approved Token cap** 前，SEED purchase 始终禁止。

Exactly one domain write family may be enabled at a time. A second enabled domain closes the window before any new prepare.

任一时刻只能启用一个 domain write family。发现第二个已启用 domain 时，必须在任何新 prepare 前关闭窗口。

Every write requires **same-owner local human approval / 同 owner 本地人工审批** of an immutable projection. Send accepts only the original `prepareId`; it cannot replace route, amount, recipient, contract, allowance, or provider payload.

每个 write 都要求对 immutable projection 进行 **same-owner local human approval / 同 owner 本地人工审批**。Send 只接受原始 `prepareId`，不得替换 route、amount、recipient、contract、allowance 或 provider payload。

The acknowledged CLI flags `--execute --ack-local-owner --ack-no-mobile` are an explicit decision source, but they still create a durable same-owner `LOCAL` approval record. The invariant remains `prepare -> authenticated same-owner LOCAL approval -> send(prepareId) -> reconciliation`; no flag bypasses approval persistence.

CLI acknowledgement `--execute --ack-local-owner --ack-no-mobile` 是明确 decision source，但仍会创建 durable same-owner `LOCAL` approval record。固定流程仍是 `prepare -> authenticated same-owner LOCAL approval -> send(prepareId) -> reconciliation`；任何 flag 都不能绕过 approval persistence。

**Mobile delivery is not used / 不使用 Mobile delivery** in this acceptance run. Local approval is a narrow controlled channel, not a Mobile fallback, automatic fallback, provider outage workaround, or approval bypass.

本轮 acceptance **Mobile delivery is not used / 不使用 Mobile delivery**。Local approval 是狭窄受控 channel，不是 Mobile fallback、automatic fallback、provider outage workaround 或 approval bypass。

New approvals created inside the window bind `LOCAL`. Pre-existing approvals keep their persisted provider binding; a NyxID-bound approval is never reinterpreted as local.

窗口内新创建的 approval 绑定 `LOCAL`。既有 approval 保留持久化 provider binding；NyxID-bound approval 绝不重新解释为 local。

## 4. Closed public outcome vocabulary / 封闭的公开结果词汇

Public case outcomes are closed to `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN`. Internal dispatch observations such as `UNKNOWN`, `FAILED`, or `PENDING` are stop/reconciliation states, not additional public outcome values.

Public case outcome 只允许 `PASS`、`BLOCKED_EXTERNAL`、`NOT_RUN`。`UNKNOWN`、`FAILED`、`PENDING` 等内部 dispatch observation 是 stop/reconciliation state，不是新增 public outcome。

`PASS` means all applicable effects are confirmed publicly. A read `PASS` has zero effects and an allowlisted typed observation; write `PASS` requires exactly one confirmed effect plus a confirmed txId or AelfScan reference.

`PASS` 表示所有适用 effect 已被公开确认。Read `PASS` 必须是零 effect 与 allowlisted typed observation；write `PASS` 必须恰有一个 confirmed effect，并带 confirmed txId 或 AelfScan reference。

Automated evidence cannot establish live `PASS`. Unit, contract, schema, provider-contract, dry-run, mocked, configured-flag, doctor, catalog, OpenAPI, build, or release-gate success remains automated evidence.

Automated evidence 不能建立 live `PASS`。Unit、contract、schema、provider-contract、dry-run、mocked、configured-flag、doctor、catalog、OpenAPI、build 或 release-gate success 仍是 automated evidence。

`BLOCKED_EXTERNAL` means the exact original case cannot proceed because a required endpoint, balance, funding source, liquidity, asset, listing, authority, active proposal, stable quote, contract set, or fixture is unavailable or unverifiable.

`BLOCKED_EXTERNAL` 表示原始 exact case 因 required endpoint、balance、funding source、liquidity、asset、listing、authority、active proposal、stable quote、contract set 或 fixture 不可用/不可验证而无法继续。

An external blocker never permits a substitute action, account, chain, asset, fixture, contract, or larger value. The original case remains blocked and records the bounded prerequisite reason.

外部 blocker 不允许替换 action、account、chain、asset、fixture、contract 或扩大 value。原始 case 保持 blocked，并记录 bounded prerequisite reason。

`NOT_RUN` means the exact case was deliberately not attempted, with a bounded reason. Silence, omission, a runner exception, or lack of time is not a valid undocumented outcome.

`NOT_RUN` 表示 exact case 被有意不执行，并附有 bounded reason。静默、省略、runner exception 或时间不足都不是可接受的未记录结果。

A status-token-only promotion is invalid: changing `BLOCKED_EXTERNAL` or `NOT_RUN` to `PASS` without confirmed effects and a transaction reference is false evidence. `TBD` is forbidden in final public evidence.

仅修改 status token 的 status-token-only promotion 无效：没有 confirmed effect 与 transaction reference 时，把 `BLOCKED_EXTERNAL` 或 `NOT_RUN` 改成 `PASS` 属于虚假证据。最终 public evidence 中 `TBD` is forbidden。

## 5. Canonical live case catalog / 权威 live case 目录

The table below contains every `LIVE_CASE_CATALOG` case exactly once. “Approval/effects” describes current staged behavior; counts are state-dependent when an allowance prerequisite is required.

下表精确列出 `LIVE_CASE_CATALOG` 的每个 case 一次。“Approval/effects” 描述当前 staged behavior；需要 allowance prerequisite 时数量取决于状态。

| Case | Domain | Chain | Mission 15 typed gate / exact next action | Prerequisite / 前置 | Per-case cap / 单 case cap | Approval and effects / 审批与 effect | PASS contract / PASS 契约 | Blocker / 阻塞 | Closeout / 收尾 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CORE-01 | CORE EOA transfer / EOA 转账 | tDVV | `READY`; rerun fresh gate before prepare; readiness is not `PASS` | Funded owner-confirmed disposable recipient / 有资金且 owner 确认的 disposable recipient | `0.01 ELF` maximum exposure including fee / 最大 exposure 含 fee | 1 immutable transfer intent, 1 same-owner approval, 1 effect / 一个 intent、一次审批、一个 effect | Confirmed transfer plus public transaction reference / 已确认转账与公开交易引用 | Missing endpoint, balance, funding, or recipient becomes `BLOCKED_EXTERNAL` / 缺失即外部阻塞 | Disable CORE and reconcile; rollback / 回滚 preserves confirmed effect |
| CORE-02 | CORE curated contract write / 受控合约写 | tDVV | `READY`; rerun fresh gate before prepare; readiness is not `PASS` | Allowlisted harmless contract and method / allowlisted 无害 contract 与 method | `0.01 ELF` maximum exposure including fee / 最大 exposure 含 fee | 1 immutable contract intent, 1 same-owner approval, 1 effect / 一个 intent、一次审批、一个 effect | Confirmed allowlisted effect plus public transaction reference / 已确认 effect 与公开交易引用 | Missing contract, allowlist, endpoint, or authority becomes `BLOCKED_EXTERNAL` | Disable CORE and reconcile; rollback / 回滚 never substitutes a raw call |
| AWAKEN-01 | AWAKEN swap / 兑换 | tDVV | `READY`; rerun pair/quote/liquidity gate before prepare; readiness is not `PASS` | Current pair, quote, liquidity, balance, and exact contracts / 当前 pair、quote、liquidity、balance、exact contracts | `0.01 ELF` maximum exposure including fee / 最大 exposure 含 fee | 1 swap approval/effect; insufficient allowance adds an independent approve approval/effect / allowance 不足时独立 staged | Confirmed exact/capped allowance when needed and confirmed swap reference / 必要 allowance 与 swap 均确认 | Missing pair, quote, liquidity, endpoint, balance, or contracts becomes `BLOCKED_EXTERNAL` | Disable AWAKEN; rollback / 回滚 does not repeat confirmed allowance |
| DAO-01 | DAO proposal / 提案 | tDVV | `HARMLESS_CONTRACT`; configure the reviewed harmless contract and method | Verified proposer authority, harmless target allowlist, deposit/fee bound / 已验证 proposer authority 与有界 target | `0.01 ELF` maximum exposure including fee / 最大 exposure 含 fee | 1 proposal intent, 1 same-owner approval, 1 effect / 一个 proposal intent、一次审批、一个 effect | Confirmed proposal transaction and publicly discoverable proposal result / 已确认交易与可公开发现结果 | Missing authority, endpoint, contract, or proposal fixture becomes `BLOCKED_EXTERNAL` | Disable DAO and preserve proposal identity; rollback / 回滚 never creates a substitute proposal |
| DAO-02 | DAO vote / 投票 | tDVV | `ENDPOINT`; restore the required bounded public read endpoint | Active eligible proposal, verified voter authority, bounded vote amount / active proposal、voter authority、有界 vote | `0.01 ELF` maximum exposure including fee / 最大 exposure 含 fee | 1 vote approval/effect; any bounded prerequisite remains a separate stage / prerequisite 独立 staged | Confirmed vote transaction and public vote effect / 已确认交易与公开 vote effect | Missing active proposal, authority, balance, or endpoint becomes `BLOCKED_EXTERNAL` | Disable DAO and reconcile; rollback / 回滚 never changes proposal or voter |
| NFT-01 | NFT collection create / 创建 collection | tDVV | `DISPOSABLE_SYMBOL`; provide one unused uppercase disposable symbol | Disposable symbol, creator authority, exact contracts, SEED/allowance state / disposable symbol、creator authority 与 exact state | `0.01 ELF` maximum exposure including fee; quantity `1` / 含 fee 且数量 1 | Collection create approval/effect; required allowance is independently approved and confirmed / allowance 独立 | Confirmed collection creation and public transaction reference / 已确认创建与公开交易引用 | Missing symbol, authority, contract, balance, or SEED fixture becomes `BLOCKED_EXTERNAL` | Disable NFT; rollback / 回滚 retains confirmed allowance/collection |
| NFT-02 | NFT item create / 创建 item | tDVV | `READY`; rerun owned-collection gate before prepare; readiness is not `PASS` | Confirmed owned collection, item metadata, recipient, exact contracts / 已确认自有 collection 与 exact input | `0.01 ELF` maximum exposure including fee; quantity `1` | 1 item-create approval and 1 effect / 一次审批与一个 effect | Confirmed item creation and public transaction reference / 已确认创建与公开交易引用 | Missing collection, creator authority, contract, or fixture becomes `BLOCKED_EXTERNAL` | Disable NFT; rollback / 回滚 never recreates a confirmed item |
| NFT-03 | NFT listing / 挂单 | tDVV | `READY`; rerun owned-item gate before prepare; readiness is not `PASS` | Owned item quantity 1, marketplace contract, bounded listing terms / owned item 与有界 listing | `0.01 ELF` maximum exposure including fee; quantity `1` | Listing approval/effect; required marketplace allowance is an independent stage / allowance 独立 staged | Confirmed listing transaction and publicly active listing / 已确认交易与公开 active listing | Missing ownership, item, market, allowance state, or endpoint becomes `BLOCKED_EXTERNAL` | Disable NFT; rollback / 回滚 preserves confirmed listing state |
| NFT-04 | NFT purchase / 购买 | tDVV | `STABLE_QUOTE`; refresh one stable current quote for the exact listing | Active listing, price quote, payment balance, exact/capped allowance / active listing、quote、balance、allowance | `0.01 ELF` maximum exposure including fee; quantity `1` | Purchase approval/effect; payment allowance approval/effect is independent when required | Confirmed purchase transaction and public ownership effect / 已确认交易与公开 ownership effect | Missing listing, liquidity, balance, asset, allowance state, or endpoint becomes `BLOCKED_EXTERNAL` | Disable NFT; rollback / 回滚 never substitutes listing or buyer |
| NFT-05 | NFT transfer / 转移 | tDVV | `READY`; rerun ownership/recipient gate before prepare; readiness is not `PASS` | Confirmed ownership, recipient fixture, quantity 1, exact contracts / ownership、recipient fixture 与 exact contract | `0.01 ELF` maximum exposure including fee; quantity `1` | 1 transfer approval and 1 effect / 一次审批与一个 effect | Confirmed transfer and public ownership result / 已确认转移与公开 ownership result | Missing ownership, asset, recipient fixture, contract, or endpoint becomes `BLOCKED_EXTERNAL` | Disable NFT; rollback / 回滚 never sends a replacement transfer |
| TOKEN-01 | TOKEN read-only SEED quote / 只读报价 | AELF | `READY`; publish only the fresh typed quote observation with zero effects | Available uppercase symbol, current endpoint and exact contract set / 可用 symbol、当前 endpoint、exact contract set | Token budget remains `UNAPPROVED`; zero spend / Token budget 未批准且零花费 | 0 approval, 0 effect / 零审批、零 effect | Current bounded quote observation only; never a write `PASS` / 仅当前有界 quote observation | Missing/stale quote, symbol, endpoint, or contract set becomes `BLOCKED_EXTERNAL` | Keep TOKEN writes disabled; rollback / 回滚 invalidates stale quote binding |
| TOKEN-02 | TOKEN SEED purchase / 购买 SEED | AELF | `MAINCHAIN_FUNDING`; excluded, do not fund or prepare in Mission 15 | Current quote, MainChain funding, fee/reserve, exact/capped allowance, new complete cap / current quote 与新 cap | `UNAPPROVED`; no Mission 15 execution | No approval, prepare, send, or effect in Mission 15 | No Mission 15 write `PASS` is permitted | Scope remains `BLOCKED_EXTERNAL`; MainChain purchase is excluded rather than substituted | Keep TOKEN MainChain writes disabled; rollback / 回滚 preserves zero effect |
| TOKEN-03 | TOKEN create / 创建 Token | AELF | `TOKEN_CREATE_SYNC`; excluded, do not purchase/create or prepare in Mission 15 | Confirmed purchased SEED and create synchronization are outside scope | `UNAPPROVED`; no Mission 15 execution | No approval, prepare, send, or effect in Mission 15 | No Mission 15 write `PASS` is permitted | Scope remains `BLOCKED_EXTERNAL`; MainChain create is excluded rather than substituted | Keep TOKEN MainChain writes disabled; rollback / 回滚 preserves zero effect |
| TOKEN-04 | TOKEN initial issue / 初始发行 | tDVV | `READY`; rerun create/sync/issue-authority gate before prepare; readiness is not `PASS` | Confirmed create/synchronization state, issue authority, amount/recipient, exact contracts / confirmed state 与 issue input | Independent Token budget is `UNAPPROVED` until newly approved; bounded issue quantity | Synchronization when required and issue are independent intents, approvals, sends, and effects | Confirmed issue transaction and public supply/balance effect / 已确认 issue 与公开 effect | Missing synchronization, authority, recipient fixture, contract, balance, or cap becomes `BLOCKED_EXTERNAL` | Disable TOKEN; rollback / 回滚 never repeats confirmed create or synchronization |

## 6. Read-only preflight / 只读预检

Preflight performs no prepare, approval, send, signer, or broadcast call. It starts from the durable safe posture and records only bounded results.

Preflight 不调用 prepare、approval、send、signer 或 broadcast。它从 durable safe posture 开始，只记录有界结果。

The operator records the exact revision, UTC start time, target chain set, reviewed case-plan digest, and rollback snapshot. These identifiers stay bounded and contain no operator identity.

Operator 记录 exact revision、UTC start time、target chain set、reviewed case-plan digest 与 rollback snapshot。这些 identifier 保持有界且不包含 operator identity。

The private ledger location is supplied locally as an obvious placeholder such as `<PRIVATE_LEDGER_ABSOLUTE_PATH>`. The actual value is never committed, logged, copied into evidence, or shown in review notes.

Private ledger location 在本地以 `<PRIVATE_LEDGER_ABSOLUTE_PATH>` 这类明显 placeholder 表示。真实值绝不 commit、log、复制进 evidence 或出现在 review note。

Before opening the ledger, verify that it is outside the repository, is not a symlink, is an owner-only regular file, and has exact Unix mode `0600`.

打开 ledger 前，必须验证它位于 repository 外、不是 symlink、是 owner-only regular file，且 Unix mode 精确为 `0600`。

Start with `GATEWAY_WRITE_MODE=disabled`, all domain write flags=false, and `GATEWAY_APPROVAL_PROVIDER=nyxid`. Stop new prepares and drain or quarantine in-flight work before changing approval mode.

启动姿态必须是 `GATEWAY_WRITE_MODE=disabled`、all domain write flags=false、`GATEWAY_APPROVAL_PROVIDER=nyxid`。切换 approval mode 前停止新 prepare，并 drain 或 quarantine in-flight work。

Read-only doctors and the complete release gate must be healthy for the exact revision. A degraded report, nonzero ambiguity, `UNKNOWN`, catalog drift, provider/contract drift, or secret finding closes preflight.

Read-only doctor 与完整 release gate 必须对 exact revision 健康。Degraded report、非零 ambiguity、`UNKNOWN`、catalog drift、provider/contract drift 或 secret finding 都会关闭 preflight。

Verify same-owner isolation before selecting local approval. The `intentOwner` and `decisionOwner` must match exactly, and every newly created approval must persist provider `LOCAL`.

选择 local approval 前验证 same-owner isolation。`intentOwner` 与 `decisionOwner` 必须精确一致，每个新建 approval 都要持久化 provider `LOCAL`。

Take a rollback snapshot of non-secret flag values and recovery state. A snapshot is a recovery binding, not permission to enable writes.

记录 non-secret flag value 与 recovery state 的 rollback snapshot。Snapshot 是 recovery binding，不是启用 write 的权限。

## 7. Ascending execution order / 递增执行顺序

The fixed order is: read-only preflight, `CORE-01`, `CORE-02`, `AWAKEN-01`, `DAO-01`, `DAO-02`, `NFT-01` through `NFT-05`, then `TOKEN-01` through `TOKEN-04`.

固定顺序为：read-only preflight、`CORE-01`、`CORE-02`、`AWAKEN-01`、`DAO-01`、`DAO-02`、`NFT-01` 至 `NFT-05`，最后 `TOKEN-01` 至 `TOKEN-04`。

The order does not promise execution. Each case may truthfully terminate as `BLOCKED_EXTERNAL` or `NOT_RUN`; no later case may borrow authorization or fixtures from an earlier case.

顺序不承诺执行。每个 case 都可如实终止为 `BLOCKED_EXTERNAL` 或 `NOT_RUN`；后续 case 不得借用前一 case 的授权或 fixture。

Before each write, rerun fresh readiness and prerequisite checks, confirm only the target domain is enabled, and recompute confirmed plus reserved exposure.

每次 write 前重跑 fresh readiness 与 prerequisite check，确认只启用目标 domain，并重新计算 confirmed 加 reserved exposure。

Reserve worst-case value, exact/capped allowance, and fee before prepare. If either aggregate or case budget does not fit, do not prepare.

Prepare 前 reserve worst-case value、exact/capped allowance 与 fee。Aggregate 或 case budget 任一不满足时都不得 prepare。

Review chain, operation, bounded amount or quantity, recipient class, contract and method, allowance/spender, fee/risk, expiry, and payload hash in the immutable projection.

在 immutable projection 中审查 chain、operation、有界 amount/quantity、recipient class、contract/method、allowance/spender、fee/risk、expiry 与 payload hash。

The same owner decides locally. A denial or expiry is terminal for that prepared effect. Never edit the projection or create a wider replacement to obtain approval.

同一 owner 在本地决定。Deny 或 expiry 对该 prepared effect 是 terminal。不得编辑 projection 或创建更宽 replacement 来取得 approval。

Send only `{prepareId}`. Retry or duplicate-send proof must show zero second signing or broadcast effect for the same prepared action.

Send 只能提交 `{prepareId}`。Retry 或 duplicate-send proof 必须证明同一 prepared action 没有第二次 signing/broadcast effect。

Reconcile through public chain state. Update confirmed spend only after a confirmed result; unresolved dispatch becomes `UNKNOWN`, closes the window, and forbids a guessed replacement prepare.

通过 public chain state reconciliation。只有结果 confirmed 后才更新 confirmed spend；未解析 dispatch 变为 `UNKNOWN`、关闭窗口，并禁止猜测性 replacement prepare。

Disable the active domain before moving to the next domain. Preserve all durable intents, approvals, dispatches, confirmations, and bounded audit correlation.

进入下一 domain 前关闭当前 active domain。保留全部 durable intent、approval、dispatch、confirmation 与 bounded audit correlation。

## 8. Token-specific stage contract / Token 专属阶段契约

`TOKEN-01` is read-only quote discovery. It records quote state but cannot change the Token budget from `UNAPPROVED`.

`TOKEN-01` 是 read-only quote discovery。它记录 quote state，但不能把 Token budget 从 `UNAPPROVED` 改为已批准。

TOKEN-01 verifiedRead is zero-effect evidence: it may publish only the allowlisted quote symbol, availability status, price symbol, and price amount. It has `effectCount=0`, no transaction reference, and no approval or budget implication.

TOKEN-01 的 verifiedRead 是零 effect evidence：仅允许发布 quote symbol、availability status、price symbol 与 price amount。它的 `effectCount=0`，没有 transaction reference，也不产生 approval 或 budget 含义。

The owner receives one complete cap decision containing current quote price, worst-case prerequisite count, fee estimate, reserve, symbol, expiry, chain, and contract-set digest. Partial, inferred, default, observed, or old caps are invalid. This contract does not authorize the excluded MainChain cases.

Owner 必须收到包含 current quote price、worst-case prerequisite count、fee estimate、reserve、symbol、expiry、chain、contract-set digest 的完整 cap decision。Partial、inferred、default、observed 或 old cap 均无效。

The runtime supports staged per-intent approvals, but Mission 15 does not execute MainChain purchase or create. TOKEN-02 and TOKEN-03 MainChain purchase/create are excluded from Mission 15. Their gates remain visible and no approval, prepare, send, or effect is created.

Runtime 支持 staged per-intent approvals，但 Mission 15 不执行 MainChain purchase/create。TOKEN-02 与 TOKEN-03 的 gate 仍可见，但不会创建 approval、prepare、send 或 effect。

Confirmed SEED purchase is durable and is never repeated because Token create later fails. Confirmed Token create is never repeated because synchronization or issue later fails.

Confirmed SEED purchase 是 durable 的，不会因后续 Token create 失败而重复。Confirmed Token create 不会因后续 synchronization 或 issue 失败而重复。

Quote or contract drift, stale expiry, changed prerequisite count, unexpected allowance, MainChain funding loss, or unit mismatch resets authorization to `UNAPPROVED` and closes Token writes.

Quote/contract drift、stale expiry、prerequisite count 变化、unexpected allowance、MainChain funding 丢失或 unit mismatch 会把授权重置为 `UNAPPROVED` 并关闭 Token write。

Mission 15 does not ship a `BOUNDED_COMPOSITE`, provider-native workflow, or one-approval Manifest for purchase through issue. Future interaction ideas do not authorize current execution.

Mission 15 没有交付用于 purchase 到 issue 的 `BOUNDED_COMPOSITE`、provider-native workflow 或 one-approval Manifest。未来交互设想不授权当前执行。

## 9. Private ledger and strict public allowlist / 私有 ledger 与公开 allowlist

The private ledger remains outside the repository as an owner-only regular file with exact mode `0600`. It may contain operational recovery state that is never published.

Private ledger 保持在 repository 外，是 exact mode `0600` 的 owner-only regular file。它可包含永不公开的 operational recovery state。

Committed evidence is generated only through the strict public allowlist. Allowed top-level fields are revision, UTC generation time, and cases.

Committed evidence 只能通过 strict public allowlist 生成。允许的 top-level field 是 revision、UTC generation time 与 cases。

Allowed case fields are case ID, UTC execution time, chain, bounded amount or quantity, status, effect count, confirmed public transaction reference when applicable, bounded typed verifiedRead, bounded observation, and bounded prerequisite.

允许的 case field 是 case ID、UTC execution time、chain、有界 amount/quantity、status、effect count、适用时的 confirmed public transaction reference、bounded observation 与 bounded prerequisite。

Public test wallet addresses are allowed by operator policy when an existing schema and verification purpose require one; the current evidence schema does not require an address, so minimization omits it. Public output always excludes private/account identity, wallet repository IDs, local or private absolute paths, credentials, private keys, JWT or authentication material, provider raw payload, raw provider or node responses, private ledger/database values, and unsigned or signed transaction bytes.

Operator policy 允许在既有 schema 与验证目的确有需要时公开 test wallet address；当前 evidence schema 不需要 address，因此按最小化原则省略。Public output 始终排除 private/account identity、wallet repository ID、本地/private absolute path、credential、private key、JWT/authentication material、provider raw payload、raw provider/node response、private ledger/database value、未签名或已签名 transaction bytes。

Examples use only obvious placeholders. A placeholder never satisfies a prerequisite and never supports `PASS`.

Example 只使用明显 placeholder。Placeholder 永远不能满足 prerequisite，也不能支持 `PASS`。

The sanitizer must fail closed on unknown fields, forbidden content, invalid status, duplicate or missing cases, malformed transaction references, or secret findings.

Sanitizer 遇到 unknown field、forbidden content、invalid status、duplicate/missing case、malformed transaction reference 或 secret finding 时必须 fail closed。

After generation, an operator manually inspects both JSON and bilingual Markdown output before publication. Manual review does not permit editing blocked outcomes into pass outcomes.

生成后，operator 在发布前手工检查 JSON 与双语 Markdown output。Manual review 不允许把 blocked outcome 编辑成 pass outcome。

## 10. Immediate stop and incident handling / 立即停止与 incident 处理

Any `UNKNOWN` dispatch state stops new writes, disables the active domain, preserves the prepare and dispatch references privately, and enters reconciliation or quarantine.

任何 `UNKNOWN` dispatch state 都会停止新 write、关闭 active domain、私下保留 prepare/dispatch reference，并进入 reconciliation 或 quarantine。

Degraded readiness, a second enabled domain, cap mismatch, budget drift, quote drift, changed contract set, unexpected allowance, provider drift, or sanitizer/secret finding has the same stop effect.

Degraded readiness、第二个 enabled domain、cap mismatch、budget drift、quote drift、contract set 变化、unexpected allowance、provider drift 或 sanitizer/secret finding 具有相同 stop effect。

Do not delete, recreate, or silently revoke a confirmed effect. An allowance revoke, when required, is a separately authorized operator action and separate public effect.

不得删除、重建或静默撤销 confirmed effect。必要的 allowance revoke 是另行授权的 operator action 与独立 public effect。

Do not infer success from provider acceptance, HTTP success, a queued state, a signed payload, or an explorer search without a confirmed matching public effect.

不得从 provider acceptance、HTTP success、queued state、signed payload 或缺少 confirmed matching public effect 的 explorer search 推断成功。

If an external prerequisite disappears before prepare, mark the exact case `BLOCKED_EXTERNAL` and perform zero write effects. If it disappears after prepare, preserve the intent and reconcile or quarantine before closure.

外部 prerequisite 若在 prepare 前消失，把 exact case 标记为 `BLOCKED_EXTERNAL` 且产生零 write effect；若在 prepare 后消失，保留 intent，并在 closure 前 reconcile 或 quarantine。

## 11. Mandatory closeout / 强制收尾

Closeout runs after success, block, operator stop, signal, error, or incident. There is no “successful enough” shortcut.

无论 success、block、operator stop、signal、error 或 incident，均必须执行 closeout；不存在“足够成功”的捷径。

1. Stop new prepares and approvals. / 停止新 prepare 与 approval。
2. Disable the active domain, then verify all domain write flags=false. / 关闭 active domain，并验证所有 domain write flags=false。
3. Set and verify `GATEWAY_WRITE_MODE=disabled`. / 设置并验证 `GATEWAY_WRITE_MODE=disabled`。
4. Reconcile every in-flight effect; quarantine each unresolved `UNKNOWN`. / Reconcile 每个 in-flight effect，并 quarantine 每个未解析 `UNKNOWN`。
5. Restore and verify `GATEWAY_APPROVAL_PROVIDER=nyxid`. / 恢复并验证 `GATEWAY_APPROVAL_PROVIDER=nyxid`。
6. Restart only in read-only posture and rerun domain-provider, NyxID approval, catalog, and release checks. / 仅以 read-only posture 重启并重跑 doctor、catalog 与 release check。
7. Preserve the private ledger, database, encrypted journal, audit correlation, rollback snapshot, and public identifiers. / 保留 private ledger、database、encrypted journal、audit correlation、rollback snapshot 与 public identifier。
8. Generate public evidence through the allowlist, run secret/security checks, and manually inspect it. / 通过 allowlist 生成 public evidence，运行 secret/security check 并手工检查。
9. Publish truthful outcomes without rewriting `BLOCKED_EXTERNAL` or `NOT_RUN`. / 如实发布 outcome，不改写 `BLOCKED_EXTERNAL` 或 `NOT_RUN`。

Closure is not complete until the final observed state is write-disabled NyxID approval, not merely a stopped process.

只有最终观测状态为 write-disabled NyxID approval 时 closure 才完成；仅停止 process 不足以完成收尾。

## 12. Controlled-run handoff / 受控运行交接

The controlled runner consumes this case catalog and may execute an in-scope case only after the local operator supplies current prerequisites and explicit acknowledgements. Documentation and publication tooling perform no live write.

Controlled runner 使用本 case catalog；只有本地 operator 提供 current prerequisite 与 explicit acknowledgement 后才可执行范围内 case。文档与发布工具不执行 live write。

The runner and publisher preserve all 14 cases in canonical order. Missing prerequisites stay `BLOCKED_EXTERNAL`; deliberately unattempted cases stay `NOT_RUN` with a reason.

Runner 与 publisher 必须按 canonical order 保留全部 14 个 case。缺少 prerequisite 时保持 `BLOCKED_EXTERNAL`；有意未执行时保持带 reason 的 `NOT_RUN`。

Every write `PASS` must come from confirmed public reconciliation with a confirmed transaction reference and effect count. Automated tests, dry runs, doctors, and catalog checks may never promote a case.

每个 write `PASS` 必须来自带 confirmed transaction reference 与 effect count 的公开 reconciliation。Automated test、dry run、doctor 与 catalog check 绝不能提升 case 状态。

Token purchase is prohibited while the independent Token budget is `UNAPPROVED`, regardless of quote availability, balance, observed price, or old approval.

只要独立 Token budget 仍为 `UNAPPROVED`，就禁止 Token purchase，无论 quote、balance、observed price 或 old approval 状态如何。

The controlled run finishes by proving the mandatory closeout state, publishing through the strict allowlist, and retaining blocked cases unchanged.

Controlled run 以证明 mandatory closeout state、通过 strict allowlist 发布、保持 blocked case 不变作为结束条件。

## 13. Reviewer checklist / Reviewer 检查表

- [ ] The revision and UTC times are bounded and internally consistent. / Revision 与 UTC time 有界且一致。
- [ ] The exact 72-operation catalog is generated, not hand-maintained. / Exact 72-operation catalog 由 generator 生成。
- [ ] All 14 canonical live cases appear exactly once. / 14 个 canonical live case 各出现一次。
- [ ] Normal confirmed plus reserved exposure stays within 2 ELF including fees and every smaller case cap. / 普通 exposure 同时满足总 cap 与 case cap。
- [ ] Token accounting is independent and begins `UNAPPROVED`. / Token accounting 独立且初始未批准。
- [ ] No quote, estimate, reserve, balance, provider response, or old approval is treated as spending authorization. / 信息不被当作花费授权。
- [ ] Exactly one domain is enabled at a time. / 任一时刻只启用一个 domain。
- [ ] Every write uses immutable prepare, same-owner local approval, `prepareId`-only send, duplicate-send proof, and reconciliation. / 每个 write 保留完整 boundary。
- [ ] Mobile delivery is absent from the acceptance path. / Acceptance path 不使用 Mobile delivery。
- [ ] Every `PASS` write has confirmed public effects and a transaction reference. / 每个 write PASS 有公开确认。
- [ ] Every external gap remains `BLOCKED_EXTERNAL`; every deliberate omission is reasoned `NOT_RUN`. / 外部缺口与未执行如实记录。
- [ ] Public output contains only allowlisted fields and no operator-specific value. / 公开输出只含 allowlisted field。
- [ ] The private ledger is outside the repository, regular, owner-only, and exact `0600`. / Private ledger 符合位置、类型、owner 与 mode 约束。
- [ ] Stop conditions close writes without guessing or replacement actions. / Stop condition 不允许猜测或替换 action。
- [ ] Final state proves all domain flags false, global writes disabled, and NyxID approval restored. / 最终状态恢复 safe default。

## 14. Publication destinations / 发布目标

The strict sanitizer writes the revision-bound JSON artifact to `docs/output/live-transaction-acceptance.json` and the bilingual Markdown projection to `docs/output/live-transaction-acceptance.md` only after a controlled run supplies a valid private ledger.

只有 controlled run 提供有效 private ledger 后，strict sanitizer 才把 revision-bound JSON artifact 写入 `docs/output/live-transaction-acceptance.json`，并把双语 Markdown projection 写入 `docs/output/live-transaction-acceptance.md`。

The absence of those destinations is not permission to synthesize evidence. The navigation index may link them as planned outputs.

这些 destination 缺失时不允许合成 evidence。Navigation index 可以将其链接为 planned output。

The published pair is revision-bound. Later corrections require regeneration from the preserved private ledger and another privacy review; direct hand-editing cannot establish a new result.

发布的两份 artifact 绑定 revision。后续修正必须从保留的 private ledger 重新生成并再次进行 privacy review；直接手工编辑不能建立新结果。
