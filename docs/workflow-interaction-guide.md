# Workflow Interaction Guide / 工作流交互指南

This guide shows what an owner sees today and what the optimized workflow should feel like. The optimized screens are a product and security contract, not current production behavior. / 本指南说明 owner 现在会经历什么，以及优化后的工作流应如何交互。优化界面是产品与安全契约，不代表当前生产行为。

## Common Approval Card / 通用审批卡

Every approval must answer five questions without requiring the owner to understand calldata. / 每张审批卡都必须让 owner 无需理解 calldata 就能回答五个问题：

1. **Outcome / 结果**: What will be transferred, created, purchased, listed, changed or voted on?
2. **Maximum effect / 最大影响**: What are the maximum spend, allowance, fee, quantity, supply and slippage?
3. **Counterparties / 对手方**: Which chain, recipient, seller, spender, pool, DAO and contracts are involved?
4. **Timing / 时间**: When does approval expire and when must execution complete?
5. **Failure residue / 失败残留**: What may remain after partial success, and can execution resume without another approval?

The card displays a short business summary, an expandable child-transaction list, and the exact reason a new approval would be required. It never displays or transports private keys, guardian proofs, raw signed transactions or provider credentials. / 卡片展示简短业务摘要、可展开的子交易列表，以及必须重新审批的条件；不得展示或传输私钥、guardian proof、raw signed transaction 或 provider credential。

## Interaction Pattern / 统一交互模式

```text
Agent gathers read-only context
  -> Gateway builds immutable Workflow Manifest
  -> Owner receives one bounded NyxID Mobile or local approval
  -> Agent calls execute(manifestId)
  -> Gateway runs known children in dependency order
  -> Owner watches one workflow status and final receipt
```

Rejecting or ignoring the request creates no new chain effect. Approval does not guarantee completion; it only authorizes effects within the displayed bounds. / 拒绝或忽略请求不会产生新的链上效果。审批不保证完成，只授权展示边界内的效果。

## Wallet and Payments / 钱包与支付

### EOA wallet creation

**Current / 当前**: `createAelfWallet` creates or provisions the local wallet without owner approval. / 本地创建或注册 EOA，不经过 owner 审批。

**Optimized / 优化**: keep zero approval for a user-initiated local setup; require a confirmation only when an agent initiates creation unexpectedly. Show address, chain support, storage location class and that secrets cannot be exported through the Gateway. / 用户主动本地设置时保持零审批；agent 意外发起时增加确认，并展示地址、支持链、存储类别和不可通过 Gateway 导出秘密。

### CA wallet registration, recovery and guardian mutation

**Current / 当前**: registration uses a guardian authorization session. Recovery and guardian changes use one local owner approval plus required guardian proofs. / 注册使用 guardian auth session；恢复与修改 guardian 使用一次本地 owner 审批并另收集 guardian proof。

**Optimized / 优化**: NyxID Mobile carries the owner decision, while the CA verifier independently validates `G(N)`. The card shows target CA address, exact guardian-set diff, threshold, verifier, expiry and recovery destination. Never combine this with transfers, swaps or contract writes. / Mobile 承载 owner 决定，CA verifier 独立校验门限 proof；卡片展示目标 CA、guardian 变更 diff、门限、verifier、期限和恢复目标，不与其他业务打包。

### ELF or Token transfer

**Current / 当前**: prepare -> one `LOCAL` approval -> send. A CA wallet also needs a READY guardian authorization session bound to the prepare request. / prepare 后一次本地审批再 send；CA 还需要绑定 prepare 的 READY guardian session。

**Optimized / 优化**: still one approval. Show full recipient, checksum/address format, chain, symbol and decimals, exact amount, memo, post-transfer balance, estimated/max fee and execution deadline. The send step accepts only `manifestId` or the compatible `prepareId`. / 仍为一次审批，展示完整接收方、链、Token 精度、确切金额、memo、转后余额、费用上限和期限；send 只接收 manifestId 或兼容 prepareId。

## Awaken / Awaken 交易

### Swap

**Current / 当前**: quote is approval-free. If allowance is sufficient, swap has one local approval. If insufficient, the owner approves and sends an allowance transaction, waits for confirmation, then approves and sends the swap: two prompts. / 报价无需审批；allowance 足够时一次本地审批，不足时先批授权、确认后再批 swap，共两次。

**Optimized / 优化**: one `BOUNDED_COMPOSITE` approval for exact/capped allowance plus swap. Display input and maximum spend, output and minimum receive, price impact, maximum slippage, route and pools, spender, recipient, residual allowance, maximum total fee and deadline. A refreshed quote may proceed only on the approved route and above the displayed minimum receive. / 一次审批覆盖精确或有上限的 allowance 与 swap，展示最大输入、最小到账、价格影响、滑点、路由、池、spender、接收方、残留授权、总费用上限和期限；刷新报价仍需满足原路由和最小到账。

### Add liquidity

**Current / 当前**: official provider support exists, but the Gateway has no curated route or approval flow. / 官方 provider 支持，但 Gateway 尚无受控路由和审批。

**Optimized / 优化**: one bounded approval may include two exact/capped token approvals and add-liquidity. Show both maximum deposits, minimum LP received, pool share, range/deadline where applicable, residual allowances and total fee. If either asset or pool changes, reapprove. / 一次有界审批可覆盖两种 Token 授权和加池，展示双币最大投入、最小 LP、池占比、期限、残留授权及总费用；资产或池变化需重批。

### Remove liquidity

**Current / 当前**: provider capability only. / 仅 provider 能力。

**Optimized / 优化**: one approval with exact LP spend, minimum output for both assets, recipient, fee and deadline. A route that converts outputs into different assets is a different workflow and requires reapproval. / 一次审批绑定 LP 数量、双币最小到账、接收方、费用和期限；若输出改成其他资产则需重新审批。

## NFT and Symbol Market / NFT 与 Symbol Market

### Create NFT collection

**Current / 当前**: one approval when SEED allowance is sufficient; otherwise one approval for allowance and another for collection creation. A suitable SEED balance is a prerequisite. / SEED allowance 足够时一次，不足时授权和创建各一次；还需已有合适 SEED。

**Optimized / 优化**: one approval for exact/capped SEED allowance plus collection creation. Show symbol, name, supply, decimals, issuer/owner, burnability, metadata, SEED identity, spender, maximum fee and residual allowance. / 一次审批覆盖有界 SEED 授权和创建，展示 symbol、名称、供应量、精度、issuer/owner、可销毁性、metadata、SEED、spender、费用和残留授权。

### Create or mint NFT item

**Current / 当前**: one local approval. / 一次本地审批。

**Optimized / 优化**: one approval showing collection, token ID/symbol, quantity, recipient, metadata hash, royalties if any, maximum fee and whether further issuance remains possible. / 一次审批展示 collection、Token ID、数量、接收方、metadata hash、版税、费用以及后续是否仍可发行。

### List or delist NFT

**Current / 当前**: listing is one approval when market allowance is sufficient, otherwise allowance and listing are two approvals. Delist is provider-only. / allowance 足够时挂单一次，不足时两次；下架仅 provider 支持。

**Optimized / 优化**: one bounded approval for exact/capped market allowance plus listing. Show NFT and quantity, exact price and payment symbol, marketplace/spender, seller, start/end time, fee/royalty, cancellability and residual approval. Delist is a later single action. / 一次审批覆盖授权和挂单，展示 NFT、数量、价格、支付币种、市场、seller、起止时间、费用/版税、可取消性和残留授权；下架另行单动作审批。

### Purchase NFT

**Current / 当前**: one approval when payment allowance is sufficient, otherwise payment approval then purchase approval. / 支付 allowance 足够时一次，不足时先授权再购买，共两次。

**Optimized / 优化**: one approval binds the exact listing ID, collection/item, seller, quantity, maximum total price, payment token, recipient, marketplace/spender, fees and expiry. If the listing changes or disappears, stop; do not select another seller automatically. / 一次审批绑定确切 listing、NFT、seller、数量、最高总价、支付币种、接收方、市场、费用和期限；挂单变化或消失即停止，不自动换卖家。

### Offer and auction

**Current / 当前**: provider capability only. / 仅 provider 能力。

**Optimized / 优化**: exact offers and cancellation are single actions. Accepting an exact offer is a separate seller decision. Auctions use staged approvals because later price and counterparty are unknown; an approval may authorize one capped bid, never unlimited auto-bidding. / 精确 Offer 与取消各是单动作，接受 Offer 是卖方独立决策；拍卖因价格和对手方未知需阶段审批，只能授权一次有上限出价，不允许无限自动竞价。

### Transfer NFT

**Current / 当前**: one local approval. / 一次本地审批。

**Optimized / 优化**: one approval with exact collection, token ID, quantity, chain, full recipient and fee bound. / 一次审批绑定 collection、Token ID、数量、链、完整接收方和费用上限。

## Fungible Token Creation / 同质化 Token 创建

### Direct SEED purchase -> Token create -> initial issue

**Current / 当前**: the official eForest skill supports the underlying Symbol Market and token actions, but the Gateway exposes no curated workflow. Calling providers separately would create independent actions with no parent authorization. / 官方 eForest skill 支持底层动作，但 Gateway 没有受控工作流；直接分别调用 provider 只是彼此独立的动作。

**Optimized / 优化**: one `BOUNDED_COMPOSITE` approval is appropriate when the SEED is a fixed-price direct sale and every Token field is final. The card shows:

- requested symbol and selected SEED, seller, exact/max SEED price and payment token;
- Token name, symbol, decimals, total supply, issuer, owner, burnability and permissions;
- one exact initial issue amount and recipient;
- child order, maximum total fee, deadline and residual state if purchase succeeds but creation fails.

The Gateway purchases only that SEED, creates only the displayed Token and performs only the displayed initial issue. Further issue or authority changes require a new approval. / Gateway 只能购买指定 SEED、创建展示的 Token，并执行一次展示的首次发行；后续 issue 或权限变化必须重新审批。

### Auction SEED -> Token create -> issue

**Current / 当前**: not exposed. / 未暴露。

**Optimized / 优化**: use at least two stages. Stage 1 authorizes one capped bid or purchase attempt. After ownership and final cost are confirmed, Stage 2 authorizes Token creation and optional exact initial issue. Do not hide an open-ended auction mandate inside a creation approval. / 至少两阶段：第一阶段批准一次有上限竞价或购买；确认所有权和最终成本后，第二阶段批准创建及可选的精确首次发行，不得在创建审批中隐藏开放式竞价授权。

## DAO and Governance / DAO 与治理

### Submit proposal

**Current / 当前**: one local approval for the prepared proposal. / prepared proposal 一次本地审批。

**Optimized / 优化**: one approval shows DAO, title and summary, complete ordered action list, target contracts and methods, transferred assets, proposer deposit/lock, voting and execution windows, maximum fee and content hash. Editing any executable action creates a new Manifest. / 一次审批展示 DAO、标题摘要、完整有序动作、目标合约与方法、资产变化、押金/锁仓、投票与执行窗口、费用和内容 hash；修改可执行动作需新 Manifest。

### Vote

**Current / 当前**: one local approval when prerequisites are satisfied. `TOKEN_BALLOT` with insufficient allowance currently fails preparation rather than creating an allowance child. / prerequisite 满足时一次本地审批；`TOKEN_BALLOT` allowance 不足时当前 prepare 失败。

**Optimized / 优化**: one bounded composite may include an exact allowance/lock prerequisite and the vote when both are deterministic. Show proposal identity and summary, `approve/reject/abstain`, voting power or lock amount, lock duration, delegation impact, deadline and fee. Proposal submission, voting and future execution are never one approval. / prerequisite 确定时可一次审批覆盖精确授权/锁仓与投票，展示提案、选项、投票权或锁仓量、期限、delegation 影响和费用；发起提案、投票和未来执行绝不合并。

### Create/update DAO, discussion, BP election and resource trade

**Current / 当前**: official TomorrowDAO skills expose broader abilities, but the Gateway does not. / 官方 TomorrowDAO skill 能力更广，Gateway 尚未暴露。

**Optimized / 优化**: DAO creation/update is a critical typed action showing governance and authority changes. Discussions are low-risk content actions. BP election uses one exact vote/lock approval; later unlock is separate. Resource trading uses one approval with resource, side, quantity, limit price, payment and fee bounds. / DAO 创建或更新是展示治理和权限变化的关键 typed action；讨论属于低风险内容动作；BP election 一次绑定投票或锁仓，后续解锁另批；资源交易一次绑定资源、方向、数量、限价、支付和费用。

## Generic Contract and Cross-chain / 通用合约与跨链

### Curated contract write

**Current / 当前**: one local approval per exact prepared call. The existing approval projector covers curated contract semantics but new DApp operation families need dedicated projectors. / 每个精确 prepared call 一次本地审批；受控合约已有语义投影，但新 DApp 操作族仍需专用 projector。

**Optimized / 优化**: allow one action only when chain, contract, method, typed parameters, asset/allowance caps and expected state change are understandable. High-risk upgrades, ownership changes, delegate calls, opaque payloads and unlimited approvals require a dedicated adapter or remain forbidden. / 仅当链、合约、方法、typed 参数、资产边界和预期状态变化可理解时允许一次审批；高风险升级、所有权变更、delegate call、不透明 payload 和无限授权需专用 adapter 或保持禁止。

### Cross-chain transfer

**Current / 当前**: eBridge/ETransfer and arbitrary bridge operations are outside Gateway scope. / eBridge、ETransfer 与任意 bridge 不在当前范围。

**Optimized / 优化**: one asynchronous approval is safe only for a fixed source and destination chain, bridge route and contracts, token and amount, recipient, minimum destination amount, maximum total fee, finality, timeout and refund behavior. Otherwise present staged source-lock and destination-claim decisions. / 只有源目标链、bridge 路由与合约、Token、金额、接收方、最小到账、总费用、最终性、超时和退款行为都固定时才可一次异步审批，否则分阶段展示锁定和领取决策。

## Autonomous and Recurring Tasks / 自主与周期任务

**Current / 当前**: every prepared write needs a fresh approval; no recurring policy exists. / 每个 prepared write 都需新审批，不存在周期 policy。

**Optimized / 优化**: keep this separate from NyxID per-request approval. A future `STANDING_POLICY` must define wallet, allowed operation families, recipients/contracts, per-action and aggregate budgets, fee cap, frequency, start/end time, revocation, notification and atomic budget consumption. High-risk governance, CA changes and arbitrary contracts stay per-request. / 与 NyxID 单次审批分离；未来 policy 必须定义 wallet、允许操作、接收方/合约、单次及累计预算、费用、频率、起止、撤销、通知和原子预算扣减；高风险治理、CA 修改和任意合约仍逐次审批。

## Resume and Reapproval / 恢复与重新审批

| Situation / 情况 | User interaction / 用户交互 |
| --- | --- |
| No child submitted and approval expires / 未提交任何子交易即过期 | No effect; prepare a new workflow / 无影响，重新 prepare |
| Allowance confirmed, business child temporarily fails / 授权已确认，业务子交易暂时失败 | Resume the same bounded child without another prompt while valid / 有效期内恢复同一有界子交易，无需再批 |
| Price, seller, recipient, route, contract, amount or fee exceeds a bound / 任一关键边界超出 | Stop and request a new approval / 停止并重新审批 |
| Submission outcome is unknown / 提交结果未知 | Quarantine and reconcile by txId/signed digest; never re-sign blindly / 隔离并按 txId 或签名摘要对账，不盲目重签 |
| Earlier child succeeded but the workflow cannot continue / 前序成功但无法继续 | Show residual allowance/assets and safe next choices / 展示残留授权或资产及安全选项 |
| Owner cancels during execution / 执行中取消 | Prevent unsubmitted children; confirmed effects remain / 阻止未提交子交易，已确认效果保留 |

## Operator Acceptance / 运维验收

Before enabling a workflow family, verify its feature flag, provider readiness, typed approval projection, global write-disable behavior, exact catalog membership, prepare/send contract, idempotency, crash recovery, secret redaction and a small-value live scenario. The [catalog](workflow-approval-catalog.md) identifies current gaps; the [approval model](workflow-approval-model.md) defines the security invariants. / 启用工作流前需验证 feature flag、provider readiness、typed projection、全局写禁用、精确 catalog、prepare/send 契约、幂等、崩溃恢复、秘密脱敏和真实小额场景；当前差距见工作流目录，安全不变量见审批模型。

