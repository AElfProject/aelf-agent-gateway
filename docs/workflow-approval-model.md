# Workflow Approval Model / 工作流审批模型

This document explains the target authorization model for multi-step aelf agent tasks. It is a design contract, not a claim that workflow-level approval is already running. The current Gateway creates one `LOCAL` approval for each prepared transaction. Mission 11 plans NyxID Mobile delivery for that per-request approval. / 本文解释多步骤 aelf agent 任务的目标授权模型，是设计契约，不表示工作流级审批已经上线。当前 Gateway 为每个 prepared transaction 创建一次 `LOCAL` 审批；Mission 11 计划把这种 per-request 审批发送到 NyxID Mobile。

See the [workflow catalog](workflow-approval-catalog.md) for capability status and the [interaction guide](workflow-interaction-guide.md) for user-facing steps. / 能力状态见[工作流目录](workflow-approval-catalog.md)，用户步骤见[交互指南](workflow-interaction-guide.md)。

## Decision / 核心决策

Authorize one immutable, bounded user task rather than asking the owner to approve every child transaction. Each child remains an independently prepared, signed, dispatched and reconciled transaction. / 用户批准一个不可变且有边界的任务，而不是逐笔批准子交易；每个子交易仍独立 prepare、签名、dispatch 和 reconcile。

```text
Current / 当前
child prepare -> human approval -> child send
child prepare -> human approval -> child send

Target / 目标
workflow prepare -> one human approval -> execute(manifestId)
                                      -> child 1 prepare/send/exactly-once
                                      -> child 2 prepare/send/exactly-once
                                      -> final outcome
```

One approval does not mean one signature, one blockchain transaction, or guaranteed success. It means every allowed effect is already disclosed and provably inside the approved envelope. / 一次审批不等于一次签名、一笔链上交易或保证成功；它表示所有允许的效果均已披露，并能证明处于批准边界内。

## Approval Classes / 审批类型

| Class | Definition / 定义 | Safe one-approval condition / 一次审批条件 | Examples / 示例 |
| --- | --- | --- | --- |
| `SINGLE_ACTION` | One semantic action and one on-chain effect / 一个语义动作、一个链上效果 | Exact object, target, amount, fee and deadline / 对象、目标、金额、费用和期限确定 | Transfer, DAO vote, NFT transfer |
| `BOUNDED_COMPOSITE` | A finite closed child DAG / 有限封闭的子交易 DAG | Child count, order, bounds and residual effects disclosed / 子交易数量、顺序、边界与残留效果已披露 | Approve + swap, approve + list |
| `ASYNC_CONDITIONAL` | A child depends on external state or finality / 子交易依赖外部状态或最终性 | Every allowed branch has a verifiable predicate and fixed bounds / 每个分支都有可验证条件和固定边界 | NFT purchase, bridge claim, auction stage |
| `STANDING_POLICY` | Repeated future actions under a budget and time window / 在预算和期限内重复未来动作 | Independent policy, atomic budget use, revoke, short expiry / 独立 policy、原子预算、可撤销、短期限 | Daily capped transfer |

`STANDING_POLICY` is not part of Mission 11. A NyxID per-request approval must never be silently converted into a reusable grant. / `STANDING_POLICY` 不属于 Mission 11；不得把 NyxID per-request 审批静默转换成可复用授权。

## Workflow Manifest / 工作流清单

The Gateway must canonicalize security-significant fields and calculate `manifestHash = H(canonical(fields))`. NyxID receives a bounded human projection of the same meaning, never raw provider payloads or signer material. / Gateway 必须规范化安全相关字段并计算 `manifestHash = H(canonical(fields))`。NyxID 只接收同一语义的有界人类可读投影，不接收原始 provider payload 或 signer material。

```text
WorkflowApprovalManifest
  identity
    manifestId, schemaVersion, class
    ownerSubject, walletId, walletType, signerAddress
    createdAt, approveBy, executeBy, completeBy
  semantics
    operationFamily, requestedOutcome
    sourceChains, destinationChains
    assets, recipients, beneficiaries
    riskLevel, projectorVersion, projectionHash
  bounds
    exactAmounts, maximumAmounts, resultingAllowanceCaps
    maximumFeePerChild, maximumTotalFee
    minimumReceive, maximumSlippage
    price, quantity, supply and duration bounds
  children[]
    childId, kind, role, dependencies, maximumAttempts
    contract, method, codeOrImplementationEpoch
    payloadHash or typedTemplateHash
    preconditions, finalityRequirement, latestStartAt
  branches[]
    externallyVerifiablePredicate
    allowedNextChildren, terminalOutcome
  recovery
    idempotencyScope, ambiguityPolicy
    optionalPreapprovedCompensation
```

The approval evidence binds the verified owner, manifest hash, provider request ID, decision, decision time and effective expiry. Tokens, private keys, wallet passwords, guardian proofs and signed transaction bytes are excluded. / 审批证据绑定已验证 owner、manifest hash、provider request ID、决策、决策时间和有效期；token、私钥、钱包密码、guardian proof 和 signed transaction bytes 均排除。

## Child Authorization / 子交易授权

- `SINGLE_ACTION` may use `manifestId == prepareId` for compatibility. / 单动作可令 `manifestId == prepareId` 保持兼容。
- Every composite child owns an independent `childId`, `prepareId`, payload hash and `tx_dispatch`. / 每个复合子交易拥有独立标识、payload hash 和 dispatch。
- Exact children bind an exact payload hash. Later materialized children bind a typed template plus numeric and target bounds. / 已确定子交易绑定精确 payload hash；后续实例化的子交易绑定 typed template 与数值/目标边界。
- The orchestrator, not the agent, controls child order and prerequisite checks. / 子交易顺序和 prerequisite 由 orchestrator 控制，agent 无权跳步。
- Signing is just in time. Approval never pre-signs future transactions. / 签名按执行时生成，审批不预签未来交易。
- Each `(manifestId, childId)` is single-use. Existing signed-byte journaling and transaction reconciliation remain authoritative. / 每个 `(manifestId, childId)` 只能使用一次，现有 signed-byte journal 与交易对账仍是权威。
- `execute` accepts only `manifestId`; it cannot accept replacement recipients, amounts, routes or arbitrary calldata. / `execute` 只接收 `manifestId`，不得接收替换后的接收方、金额、路由或任意 calldata。

## State Model / 状态模型

```text
DRAFT -> READY_FOR_APPROVAL -> APPROVED -> EXECUTING
                                      |-> WAITING_EXTERNAL
                                      |-> PARTIAL_RESUMABLE
                                      |-> REAPPROVAL_REQUIRED
                                      |-> COMPLETED
                                      |-> FAILED / EXPIRED / CANCELLED
                                      `-> BLOCKED_UNKNOWN
```

Approval decisions are monotonic terminal facts. Workflow and child execution states evolve separately. Cancellation prevents unsubmitted children but cannot undo confirmed chain effects. / 审批决策是单调终态事实；workflow 与 child 执行状态独立演进。取消只能阻止尚未提交的子交易，不能撤销已确认的链上效果。

## Reapproval / 重新审批

Create a new Manifest when any of these changes. / 以下任一变化必须创建新 Manifest：

| Boundary / 边界 | Reapproval trigger / 触发条件 |
| --- | --- |
| Identity | Owner, wallet, signer or wallet type changes |
| Network | Source/destination chain or bridge route changes |
| Economic | Asset, amount, supply, price, quantity, allowance or fee exceeds the approved bound |
| Recipient | Recipient, beneficiary, seller, issuer or owner changes |
| Execution | Contract, method, spender, code hash/proxy epoch, child count/order/dependency or executor changes |
| Market | Pool/route changes, `minReceive` fails, slippage or listing terms exceed bounds |
| Governance | Proposal content, DAO, vote option, voting power/lock amount or window changes |
| CA | Guardian set, threshold, verifier or target payload changes |
| Time/policy | Manifest expires, policy is revoked or budget is exhausted |
| Integrity | Provider correlation is ambiguous, dispatch is `UNKNOWN`, or payload cannot prove membership |

The following may change without reapproval only when business meaning stays inside the envelope: reference block, nonce, lower fee estimate, and a refreshed quote on the same route that still satisfies the displayed minimum receive and maximum slippage. / 仅在业务语义仍处于批准边界内时，reference block、nonce、更低费用，以及同一路由且仍满足最小到账和最大滑点的刷新报价可以不重新审批。

## Failure and Resume / 失败与恢复

| Failure point / 故障点 | Required behavior / 必须行为 |
| --- | --- |
| Before any child submission | Cancel or expire with no chain effect; prepare a new Manifest if needed |
| Signed but submission unknown | Enter `BLOCKED_UNKNOWN`; query by signed digest/txId; never blindly re-sign |
| Prerequisite confirmed, target temporarily unavailable | `PARTIAL_RESUMABLE`; resume the same child while Manifest remains valid |
| Prerequisite confirmed, target bound expired | `REAPPROVAL_REQUIRED`; never extend deadline silently |
| Target transaction failed | Preserve residual allowance/asset state; retry only the same semantic child within `maximumAttempts` |
| Gateway restart | Resume from the first non-terminal child, not from workflow start |
| External condition invalid | Mark branch skipped/failed; never substitute a different listing, seller, route or proposal |

Compensation is another transaction, not a chain rollback. It may run automatically only when the owner approved its trigger, target and economic bound in the original Manifest. / 补偿是另一笔交易，不是链上回滚；只有原 Manifest 已批准其触发条件、目标与经济边界时才能自动执行。

## Domain Rules / 领域规则

### Transfer

Normally `SINGLE_ACTION`. Show asset precision, exact amount, chain, full recipient, memo, estimated/max fee, post-transfer balance and deadline. A CA transfer still requires its independent guardian proof session. / 通常为单动作；展示资产精度、确切金额、链、完整接收方、memo、预计/最大费用、交易后余额和期限。CA 转账仍需独立 guardian proof session。

### Awaken

Allowance sufficient: `SINGLE_ACTION`. Allowance insufficient: `BOUNDED_COMPOSITE` with exact/capped approve then swap. Bind spender, contracts, input, output, route, pools, recipient, minimum output, maximum slippage, residual allowance, total fee and deadline. / allowance 足够时为单动作；不足时为 exact/capped approve 后 swap 的有界复合流程，并绑定 spender、合约、输入输出、路由、池、接收方、最小到账、最大滑点、残留 allowance、总费用和期限。

### NFT and Token

Transfer/item mint are usually single actions. Collection creation, listing and purchase may include exact approval prerequisites. Token creation may combine direct SEED purchase, token create and one exact initial issue only when all fields and maximum SEED price are known. Auctions require staged approval. / NFT transfer 与 item mint 通常是单动作；collection 创建、listing 和 purchase 可能包含精确授权 prerequisite。Token 创建只有在全部字段及 SEED 最高价格确定时，才能合并直接购买 SEED、create 和一次精确初始 issue；拍卖必须阶段审批。

### DAO

Proposal submission and voting are separate user decisions. A proposal approval never includes future votes or execution. An approve/lock prerequisite may share the vote Manifest when exact and bounded. / 提交提案与投票是独立决策，提案审批不包含未来投票或执行；精确有界的 approve/lock prerequisite 可与投票共享 Manifest。

### CA

Nyx owner approval cannot replace guardian threshold proofs. Recovery and guardian mutation are critical actions and cannot be bundled with unrelated transfer, swap or contract work. / Nyx owner 审批不能替代 guardian threshold proof；恢复与 guardian mutation 属于关键动作，不得与无关转账、swap 或合约任务打包。

### Generic Contract

Only `SINGLE_ACTION` with exact chain/address/method, typed parameter schema, semantic projection, spend/allowance caps and preferably a simulation/state diff. Hash-only high-risk calls, upgrades, ownership changes, delegate calls and unbounded approval require a dedicated adapter or remain forbidden. / 仅允许精确链、地址、方法、typed 参数、语义投影、支出/allowance cap，并优先提供 simulation/state diff 的单动作。仅显示 hash 的高风险调用、升级、所有权变更、delegate call 与无限授权必须使用专用 adapter 或保持禁止。

### Cross-chain

Model as an `ASYNC_CONDITIONAL` saga. One approval is safe only when source/destination chains, bridge contracts, token, amount, recipient, minimum destination amount, maximum total fee, finality, timeout and refund path are fixed. Otherwise use staged approvals. / 建模为异步条件 saga；只有源/目标链、bridge 合约、Token、金额、接收方、最小到账、最大总费用、最终性、超时和退款路径均固定时，才可一次审批，否则采用阶段审批。

## Never Force One Approval / 禁止强行一次审批

- Unlimited allowance or policy without a spend cap. / 无限 allowance 或无支出上限 policy。
- CA owner approval merged with guardian threshold proof. / 把 CA owner 审批与 guardian proof 合为一种审批。
- Proposal submission, future voting and governance execution together. / 把提案、未来投票和治理执行打包。
- Opaque generic calls represented only by a hash. / 仅以 hash 表示的不透明合约调用。
- Contract upgrades or ownership changes bundled with later business actions. / 合约升级或所有权变更与后续业务动作打包。
- Unknown bridge route, destination call, fee or refund behavior. / bridge 路由、目标调用、费用或退款行为不确定。
- Unbounded child count or open-ended branches. / 子交易数或分支无界。
- Ambiguous external approval or chain submission state. / 外部审批或链提交状态不明确。
- Arbitrary recipients, contracts, methods or future mint/issue authority. / 任意接收方、合约、方法或未来 mint/issue 权限。

## Implementation Priority / 实施优先级

1. **P0**: typed projectors for every current operation family; unknown operations must not fall back to transfer UI.
2. **P0**: global emergency write-disable coverage for every current and future write route.
3. **P0**: parent Workflow Manifest and one-time approval evidence.
4. **P1**: transfer compatibility, then Awaken/NFT bounded composites.
5. **P1**: durable parent/child recovery and `UNKNOWN` quarantine.
6. **P2**: DAO typed UX and fungible Token creation service.
7. **P2**: dedicated cross-chain saga.
8. **P3**: independent standing-policy system and security audit.

Until P0 is complete, the optimized model is documentation only. Existing per-intent approval and domain feature flags remain authoritative. / P0 完成前，优化模型仅是文档设计；现有 per-intent 审批和领域 feature flags 仍是权威。

## Delivery Roadmap and Rough Cost / 交付路线与粗估成本

Estimates are engineer-weeks, exclude external environment waiting time, and must be refined after provider contract research. / 以下为 engineer-week 粗估，不含外部环境等待时间；完成 provider contract 调研后需再校准。

| Milestone / 里程碑 | Scope / 范围 | Rough cost / 粗估 | Exit gate / 退出门槛 |
| --- | --- | ---: | --- |
| M0 Safety baseline / 安全基线 | Typed projectors, DApp global kill switch, negative projection tests / typed 摘要、DApp 总开关、负向测试 | 1-2 | Unknown operation fails closed; every write route disables globally / 未知操作 fail closed，所有写路由可全局禁用 |
| M1 Mobile per-request / Mobile 单请求 | Complete Mission 11 provider delivery without changing per-intent authorization / 完成 Mission 11，不改变逐 intent 授权 | 2-3 | Local and Mobile resolve the same immutable approval; replay and owner-binding tests pass |
| M2 Workflow core / 工作流核心 | Manifest persistence, child binding, execute API, recovery; transfer plus Awaken/NFT composites / Manifest、child、执行与恢复 | 6-9 | Concurrent execute and crash injection produce no duplicate chain effect; bounded composites need one owner prompt |
| M3 Token and DAO / Token 与 DAO | Direct SEED buy/create/issue, typed DAO proposal/vote prerequisites / 固定价 Token 创建和 DAO typed 流程 | 4-6 | Fixed-price Token workflow completes under one Manifest; auctions/governance stages still require explicit boundaries |
| M4 Asynchronous and policy / 异步与 Policy | Dedicated cross-chain saga, then separate standing-policy service / 跨链 saga 与独立长期 policy | 9-16 | External security review, atomic budget accounting, revoke and ambiguous-state quarantine pass |

M0-M2 are the recommended first production slice, roughly 9-14 engineer-weeks before contingency. M3 and M4 are independent extensions and must not delay the safer transfer/Awaken/NFT experience. / 建议首个生产切片为 M0-M2，未含缓冲约 9-14 engineer-weeks；M3 与 M4 是独立扩展，不应阻塞更安全的转账、Awaken 和 NFT 体验。

## Metrics / 指标

- North Star: `bounded_workflow_completion_without_unplanned_reapproval_rate`. / 北极星：有界工作流无意外重批完成率。
- Safety guardrails: `unauthorized_child_dispatch_total = 0`, `workflow_manifest_mismatch_total = 0`, `duplicate_onchain_effect_total = 0`.
- Interaction guardrails: approval prompts per completed bounded workflow, abandonment after prerequisite disclosure, and reapproval reason distribution. / 交互护栏：每个完成工作流的审批次数、展示 prerequisite 后的放弃率、重批原因分布。
- Release gate: typed projection coverage 100%, write-route kill-switch coverage 100%, secret findings 0, and no unresolved `UNKNOWN` dispatch. / 发布门槛：typed projection 与写路由总开关覆盖 100%、秘密发现 0、无未解决 UNKNOWN dispatch。
