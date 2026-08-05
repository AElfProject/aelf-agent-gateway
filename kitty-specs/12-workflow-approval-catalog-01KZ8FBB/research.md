# Research Synthesis / 调研汇总

## Question / 调研问题

Which wallet, payment, Awaken, NFT, Symbol Market, Token and DAO workflows are known; which ones the Gateway exposes; how many owner approvals they currently produce; and when multiple child transactions can safely share one approval. / 已知的钱包、支付、Awaken、NFT、Symbol Market、Token 与 DAO 工作流有哪些，Gateway 暴露了哪些，当前产生几次 owner 审批，以及多笔子交易何时可以安全共享一次审批。

## Evidence Boundary / 证据边界

- Gateway source truth was inspected at commit `c93028003b3c015fd22df1eb33a7d4063df6aa51`. The exact v0.3 catalog contains 65 operationIds: the v0.2 core 38 plus 27 Awaken, DAO and NFT operations. / Gateway 源码事实固定在该 commit，v0.3 精确 catalog 为 65 个 operationId。
- The local process on `127.0.0.1:8787` still publishes the 38-operation baseline. It is not evidence that the 27 v0.3 domain operations are running. / 当前 `8787` 进程仍是 38 个基线接口，不能证明新增 27 个领域接口已运行。
- Provider inventory was checked against the official aelf Skills Hub at upstream commit `ba15f2fb6ffeeabf5b3568df616659528bf6463c` and its generated catalog dated 2026-03-30. / Provider 清单固定在该官方上游 commit 和 2026-03-30 生成的 catalog。
- Documentation records current behavior separately from proposed workflow authorization. No live write was performed for this mission. / 文档把当前行为与目标授权分开；本 Mission 未执行真实写交易。

## Installed Provider Baseline / 固定 Provider 基线

| Provider | Version | Confirmed capability families / 已确认能力族 |
| --- | --- | --- |
| `@blockchain-forever/aelf-node-skill` | `0.1.3` | chain reads, contract view/send |
| `@aelfscan/agent-skills` | `0.2.2` | explorer search, address, transaction, block, token, NFT and statistics |
| `@portkey/eoa-agent-skills` | `1.2.6` | EOA wallet lifecycle, assets, transfer and contract calls |
| `@portkey/ca-agent-skills` | `2.3.0` | CA registration/recovery/guardian, assets, transfer and manager-forward |
| Awaken agent skills | `1.2.4` | quotes, pools, balances, allowances, positions, swap and liquidity |
| eForest agent skills | `0.4.3` | Symbol Market SEED, Token create/issue, NFT collection/item/listing/offer/trade |
| TomorrowDAO agent skills | `0.2.0` | DAO/proposal/discussion, votes, network governance, BP election and resources |

Package availability does not create a secure Gateway route. Provider writes remain unavailable until a curated route, exact catalog entry, typed projection, policy, recovery and tests exist. / 安装 package 不等于安全暴露 Gateway 路由；provider 写能力仍需受控适配、精确 catalog、typed projection、policy、恢复和测试。

## Gateway Behavior Findings / Gateway 行为结论

1. All implemented approval producers currently create `LOCAL` approvals. `NYXID` and `MOBILE` are schema/planning concepts, not the current execution path. / 当前所有审批 producer 都创建 `LOCAL`；`NYXID` 与 `MOBILE` 尚非实际执行路径。
2. The current unit of owner consent is a prepared intent. A two-transaction prerequisite flow therefore prompts twice. / 当前 owner 同意的单位是 prepared intent，所以两笔 prerequisite 流程会提示两次。
3. EOA wallet creation and read operations require no owner approval. CA registration uses guardian proof. CA write operations require owner approval plus a READY guardian authorization session. / EOA 创建和只读不需 owner 审批；CA 注册使用 guardian proof；CA 写操作同时需要 owner 审批与 READY guardian session。
4. Awaken swap, NFT collection creation, listing and purchase create a separate allowance transaction when allowance is insufficient. The owner currently approves the allowance and business action separately. / allowance 不足时，Awaken swap、NFT Collection、挂单和购买会生成独立授权交易，当前分别审批。
5. DAO vote preparation currently rejects insufficient `TOKEN_BALLOT` allowance rather than composing an approval prerequisite. / DAO 投票 allowance 不足时当前直接拒绝，而不是组装 prerequisite。
6. DApp write routes support EOA only and are default-off. / DApp 写路由目前仅支持 EOA 且默认关闭。

## Safety Findings / 安全结论

Two blockers were found for enabling the v0.3 DApp writes. / 启用 v0.3 DApp 写入前有两个 blocker：

1. `src/services/approval-service.ts` does not have typed projectors for the DApp operation families, so its fallback can present unrelated requests with transfer-shaped approval details. / DApp 缺少 typed projector，fallback 可能显示错误的转账式摘要。
2. `src/plugins/write-mode.ts` does not include Awaken, DAO and NFT prepare/send routes in the global emergency write-disable list. Domain feature flags are useful but cannot replace the global kill switch. / 全局紧急写禁用未覆盖 DApp 路由；领域开关不能替代总开关。

These are documentation findings only in this mission. They must be resolved in implementation before the affected writes are enabled. / 本 Mission 只记录问题；受影响写入启用前必须在实现中解决。

## Approval Architecture Decision / 审批架构决策

One approval may authorize multiple child transactions only through an immutable `Workflow Manifest`. The Manifest binds the verified owner, wallet, semantic outcome, economic and time bounds, finite child DAG, provider/contract identities, prerequisites, allowed branches, residual effects and reapproval rules. / 多笔子交易只有通过不可变 `Workflow Manifest` 才能共享一次审批；Manifest 绑定 owner、wallet、业务结果、经济与时间边界、有限子交易 DAG、provider/合约、prerequisite、允许分支、残留效果和重批规则。

The existing `tx_intent` and `tx_dispatch` remain per child. `execute(manifestId)` cannot accept replacement business fields. Every child keeps exactly-once claim, signed-byte journaling and reconciliation. A workflow approval is therefore one user decision, not one chain transaction or one signature. / 现有 intent 与 dispatch 仍按子交易管理；`execute(manifestId)` 不接收替换业务字段；每个 child 保留 exactly-once、签名 journal 与对账。因此一次工作流审批是一次用户决策，不是一笔链交易或一个签名。

## Decision Matrix / 决策矩阵

| Case / 场景 | One owner approval? / 一次 owner 审批？ | Reason / 理由 |
| --- | --- | --- |
| Exact transfer, NFT transfer, DAO vote | Yes | One exact semantic effect / 一个精确语义效果 |
| Exact/capped allowance plus swap/list/buy/create | Yes | Finite prerequisite and bounded target / prerequisite 有限且目标有界 |
| Fixed-price SEED buy plus Token create plus one exact issue | Yes | Every child and maximum price known before consent / 审批前所有 child 与最高价已知 |
| SEED auction plus future Token creation | No, staged | Winning price and timing are not fixed / 成交价格与时间不确定 |
| Proposal submission plus future vote/execution | No | Different actors, decisions and future state / 不同参与者、决策与未来状态 |
| CA owner decision plus guardian threshold proof | No merge | Guardian proof is independent authorization evidence / guardian proof 是独立授权证据 |
| Unknown bridge route or generic opaque contract | No | Effects cannot be bounded or explained / 无法界定或解释效果 |
| Recurring agent spend | Separate policy | Reusable authority needs budget, expiry and revoke / 可复用权限需预算、期限与撤销 |

## Product Outcome / 产品结论

The preferred interaction is one approval per bounded user goal, not per implementation transaction. The approval card shows the goal, maximum effect, counterparties, timing and failure residue; a child list remains expandable for expert review. Reapproval is required whenever a security-significant identity, asset, recipient, route, contract, amount, allowance, fee, governance action or deadline crosses the approved boundary. / 推荐交互是每个有界用户目标一次审批，而不是每笔实现交易一次；审批卡展示目标、最大影响、对手方、时间和失败残留，并允许展开子交易。任何安全相关字段越界都需重新审批。

## Verification Result / 验证结果

The catalog contract tests previously passed 24 tests across `tests/contract/openapi.test.ts` and `tests/contract/nyxid-catalog.test.ts`. Final mission validation must additionally prove that all 65 operationIds appear exactly once in the published catalog, links resolve, docs formatting passes and repository secret scanning finds no new sensitive value. / catalog 契约测试已通过两个文件共 24 项；最终还需验证 65 个 operationId 在目录中恰好出现一次、链接有效、文档格式通过且秘密扫描无新增发现。

