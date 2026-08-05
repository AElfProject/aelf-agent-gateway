# Workflow and Approval Catalog / 工作流与审批目录

This reference lists the known aelf agent workflows, what the Gateway exposes today, how approval works now, and the intended interaction. It distinguishes the checked-in v0.3 source from the older local process currently listening on port `8787`. / 本参考列出已知 aelf agent 工作流、Gateway 当前暴露能力、现行审批方式与目标交互，并区分已提交的 v0.3 源码和当前监听 `8787` 的旧本地进程。

## Status Snapshot / 状态快照

| Surface / 能力面 | Source at review / 评审源码 | Local `8787` process / 当前本地进程 | Approval reality / 实际审批 |
| --- | --- | --- | --- |
| Core Gateway | 38 operationIds | 38 operationIds | Writes create one `LOCAL` approval per prepared intent / 每个 prepared intent 一次本地审批 |
| Awaken, DAO and NFT | 27 additional operationIds; 65 total; domain flags default off / 新增 27 个，共 65 个，领域开关默认关闭 | Not registered / 未注册 | Same per-intent `LOCAL` approval when enabled / 启用后仍逐 intent 本地审批 |
| NyxID Mobile Push | Mission 11 design and implementation branch / Mission 11 设计与实现分支 | Not active / 未启用 | Intended to deliver the same per-request decision to Mobile / 计划把同一次请求审批投递到 Mobile |
| Workflow-level approval | This mission's target model / 本 Mission 的目标模型 | Not implemented / 未实现 | One bounded Manifest approval authorizes known children / 一次有界 Manifest 审批授权已知子交易 |

`R0` means no owner approval, `R1` means one owner approval, and `G(N)` means the independent CA guardian threshold proof. Read and operator calls still require normal Gateway/NyxID authentication where configured. / `R0` 表示无需 owner 审批，`R1` 表示一次 owner 审批，`G(N)` 表示独立的 CA guardian threshold proof。只读和运维接口在配置后仍需正常 Gateway/NyxID 身份认证。

## Exact v0.3 Gateway Catalog / v0.3 精确接口目录

Every checked-in v0.3 operationId appears exactly once below. The "target" column describes the recommended owner interaction, not shipped behavior. / 下表覆盖 v0.3 源码中的全部 operationId；“目标”列是推荐交互，不代表已经上线。

| ID | Workflow / 工作流 | operationIds | Wallet / 钱包 | Current approval / 当前审批 | Current child tx / 当前子交易 | Target interaction / 目标交互 |
| --- | --- | --- | --- | --- | ---: | --- |
| OPS-01 | Health and chains / 健康与链配置 | `getAelfGatewayHealth`, `getAelfChains` | Any / 任意 | `R0` | 0 | Direct read / 直接查询 |
| WAL-01 | Create and provision wallet / 创建与注册钱包 | `createAelfWallet`, `getAelfWalletProvisioning` | EOA, CA | EOA `R0`; CA `G(N)` during registration / EOA 无审批；CA 注册需 guardian proof | EOA 0; CA provider-managed / CA 由 provider 管理 | EOA confirmation may be optional; CA keeps guardian proof separate / EOA 可选确认；CA 独立 guardian proof |
| WAL-02 | Select and inspect wallet / 选择与查看钱包 | `listAelfWallets`, `getAelfWallet`, `setAelfActiveWallet` | EOA, CA | `R0` | 0 | Direct local preference change / 直接修改本地偏好 |
| AST-01 | Balance and portfolio / 余额与资产组合 | `getAelfBalance`, `getAelfPortfolio`, `getAelfTokenList` | EOA, CA | `R0` | 0 | Direct read / 直接查询 |
| PAY-01 | Fungible-token transfer / 同链代币转账 | `prepareAelfTransfer`, `sendAelfTransfer` | EOA, CA | EOA `R1`; CA `R1 + G(N)` / EOA 一次本地审批；CA 另需 guardian proof | 1 | One `SINGLE_ACTION` approval; guardian remains separate / 一次单动作审批；guardian 独立 |
| CNT-01 | Contract view and curated write / 合约查询与受控写入 | `viewAelfContract`, `prepareAelfContractWrite`, `sendAelfContractWrite` | EOA, CA | View `R0`; write `R1`, CA also `G(N)` | View 0; write 1 | One typed approval only for allowlisted semantic calls / 仅对有语义且 allowlisted 的调用一次审批 |
| CA-01 | Recover CA wallet / 恢复 CA 钱包 | `prepareAelfCaRecover`, `sendAelfCaRecover` | CA only / 仅 CA | `R1 + G(N)` | 1 | One critical owner decision plus independent threshold proofs / 一次关键 owner 决策加独立门限证明 |
| CA-02 | Mutate guardian / 修改 Guardian | `prepareAelfGuardianMutation`, `sendAelfGuardianMutation` | CA only / 仅 CA | `R1 + G(N)` | 1 | Same as recovery; never bundle with unrelated actions / 同恢复；不得与无关业务打包 |
| CA-03 | CA authorization session / CA 授权会话 | `startAelfCaAuthorization`, `sendAelfCaChallenge`, `submitAelfCaGuardianProof`, `getAelfCaAuthorizationStatus` | CA only / 仅 CA | `G(N)` | 0 | Short-lived proof collection; no owner decision substitution / 短期收集 proof，不替代 owner 决策 |
| APR-01 | Inspect and decide approval / 查看与决定审批 | `getAelfApproval`, `decideAelfApproval` | EOA, CA | Approval control plane / 审批控制面 | 0 | NyxID Mobile or local console resolves the same immutable request / Mobile 或本地控制台处理同一不可变请求 |
| TX-01 | Transaction result / 交易结果 | `getAelfTransactionResult` | EOA, CA | `R0` | 0 | Direct reconciliation read / 直接对账查询 |
| EXP-01 | AelfScan explorer / 区块浏览器 | `searchAelfscan`, `getAelfscanAddressDetail`, `getAelfscanTransactionDetail`, `getAelfscanBlockDetail`, `getAelfscanStatistics`, `getAelfscanTokenDetail`, `getAelfscanNftDetail`, `listAelfscanContractEvents` | Any / 任意 | `R0` | 0 | Direct read / 直接查询 |
| OPS-02 | Audit, metrics and readiness / 审计、指标与就绪 | `listAelfAuditEvents`, `exportAelfAuditEvents`, `listAelfGatewayMetrics`, `getAelfOperatorReadiness` | Any / 任意 | `R0`, admin authorization required / 无 owner 审批，需管理员授权 | 0 | Direct bounded operator read / 有界运维查询 |
| AWK-01 | Quote, pair and positions / 报价、交易对与仓位 | `getAelfAwakenSwapQuote`, `getAelfAwakenPair`, `getAelfAwakenLiquidityPositions` | EOA in current adapter / 当前 adapter 为 EOA | `R0` | 0 | Direct read / 直接查询 |
| AWK-02 | Swap / 兑换 | `prepareAelfAwakenSwap`, `sendAelfAwakenSwap` | EOA only / 仅 EOA | Allowance enough: `R1`; otherwise approve `R1` then swap `R1` / allowance 足够一次；不足两次 | 1 or 2 | One bounded `approve + swap` Manifest with capped allowance / 一次有上限的授权加兑换工作流审批 |
| DAO-01 | Proposal and discussion reads / 提案与讨论查询 | `listAelfDaoNetworkProposals`, `getAelfDaoNetworkProposal`, `getAelfDaoProposalContext`, `listAelfDaoProposalDiscussions` | Any authenticated reader / 任意已认证读者 | `R0` | 0 | Direct read / 直接查询 |
| DAO-02 | Submit proposal / 发起提案 | `prepareAelfDaoProposal`, `sendAelfDaoProposal` | EOA only / 仅 EOA | `R1` | 1 | One proposal approval containing complete actions and deposit/fee bounds / 一次展示完整动作和押金费用边界的审批 |
| DAO-03 | Vote / 投票 | `prepareAelfDaoVote`, `sendAelfDaoVote` | EOA only / 仅 EOA | `R1`; insufficient ballot allowance currently rejects / 一次；ballot allowance 不足时当前拒绝 | 1 | One bounded prerequisite plus vote approval when exact; otherwise staged / prerequisite 确定时一次审批，否则分阶段 |
| NFT-01 | Collection, item, market and quote reads / NFT 查询 | `getAelfNftCollection`, `getAelfNftItem`, `getAelfNftMarketDetail`, `getAelfNftPriceQuote` | Any authenticated reader / 任意已认证读者 | `R0` | 0 | Direct read / 直接查询 |
| NFT-02 | Create collection / 创建 Collection | `prepareAelfNftCollectionCreate`, `sendAelfNftCollectionCreate` | EOA only / 仅 EOA | SEED allowance enough: `R1`; otherwise approve `R1` then create `R1` / allowance 足够一次，不足两次 | 1 or 2 | One exact/capped `approve + create` Manifest / 一次有界授权加创建审批 |
| NFT-03 | Create item / 创建 NFT Item | `prepareAelfNftItemCreate`, `sendAelfNftItemCreate` | EOA only / 仅 EOA | `R1` | 1 | One mint approval with quantity and recipient bounds / 一次包含数量和接收方边界的 mint 审批 |
| NFT-04 | List item / 挂单 | `prepareAelfNftListing`, `sendAelfNftListing` | EOA only / 仅 EOA | Market allowance enough: `R1`; otherwise approve `R1` then list `R1` | 1 or 2 | One exact/capped `approve + list` Manifest / 一次有界授权加挂单审批 |
| NFT-05 | Purchase item / 购买 NFT | `prepareAelfNftPurchase`, `sendAelfNftPurchase` | EOA only / 仅 EOA | Payment allowance enough: `R1`; otherwise approve `R1` then buy `R1` | 1 or 2 | One bounded `approve + buy` Manifest with listing identity and max price / 一次绑定挂单和最高价的审批 |
| NFT-06 | Transfer item / 转移 NFT | `prepareAelfNftTransfer`, `sendAelfNftTransfer` | EOA only / 仅 EOA | `R1` | 1 | One `SINGLE_ACTION` approval / 一次单动作审批 |

## Known Skill Workflows Beyond the Gateway / Gateway 尚未暴露的已知 Skill 工作流

The official aelf Skills Hub contains broader provider capability than the current curated Gateway. These rows are backlog or explicitly excluded surfaces; they are not callable through the exact 65-operation NyxID catalog. / 官方 aelf Skills Hub 的 provider 能力更广；下表是 backlog 或明确排除项，不能通过当前 65 个 NyxID operationId 调用。

| ID | Provider workflow / Provider 工作流 | Gateway status / Gateway 状态 | Wallet / 钱包 | Current approval and child tx / 当前审批与子交易 | Recommended approval / 推荐审批 |
| --- | --- | --- | --- | --- | --- |
| WAL-03 | Import, backup, delete EOA/CA wallet / 导入、备份、删除钱包 | Deliberately forbidden from agent catalog / 明确禁止进入 agent catalog | EOA, CA | None; no Gateway child / 无 | Keep local operator-only; never expose secrets / 仅本地运维，不暴露秘密 |
| AST-02 | NFT holdings, history and prices / NFT 持仓、历史与价格 | Provider capability; no curated route / Provider 有，Gateway 无 | Provider-defined / 由 provider 定义 | None; 0 / 无审批、零交易 | `R0` reads / 只读 |
| PAY-02 | Allowance inspect, exact approve and revoke / allowance 查询、授权与撤销 | Embedded in selected DApp prepares; no standalone route / 部分嵌入 DApp，无独立路由 | EOA in current DApp adapters / 当前仅 EOA | Per child where embedded; 1 / 嵌入时逐笔审批 | Use exact or capped allowance inside the parent Manifest / 作为父 Manifest 中的有界子交易 |
| AWK-03 | Add liquidity / 添加流动性 | Provider capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; commonly 1-3 children / 无；通常 1-3 笔 | One bounded composite for two approvals plus add-liquidity / 一次覆盖两个授权及加池 |
| AWK-04 | Remove liquidity / 移除流动性 | Provider capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; provider-defined children / 无 | One bounded composite with minimum token outputs / 一次审批并约束最小双币到账 |
| AWK-05 | K-line and extended pool analytics / K 线与池分析 | Provider capability; no curated route | Any reader / 任意读者 | None; 0 / 无审批、零交易 | `R0` reads / 只读 |
| NFT-07 | Delist, offer create/cancel/accept, auction and trade / 下架、Offer、拍卖与成交 | eForest capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; provider-defined children / 无 | Single action when exact; staged when counterparty or auction result is unknown / 精确时单动作，结果不确定时分阶段 |
| TOK-01 | Search and inspect SEED / 查询 SEED | eForest Symbol Market capability; no curated route | Any reader / 任意读者 | None; 0 / 无审批、零交易 | `R0` read / 只读 |
| TOK-02 | Direct-buy common SEED / 直接购买普通 SEED | No curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 expected child / 无；预计 1 笔 | One approval with symbol, seller, exact/max price, payment and expiry / 一次绑定 symbol、卖家、最高价、支付与期限 |
| TOK-03 | Auction SEED / 竞拍 SEED | No curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; stage-dependent / 无；取决于阶段 | Staged approval per bid/settlement boundary; never an open-ended bid / 每次竞价或结算阶段审批，不允许开放式竞价 |
| TOK-04 | Create fungible Token / 创建同质化 Token | No curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 expected child / 无；预计 1 笔 | One typed create approval with symbol, decimals, supply, issuer and permissions / 一次展示 Token 全部参数的审批 |
| TOK-05 | Initial issue / 首次发行 | No curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 expected child / 无；预计 1 笔 | May share TOK-06 Manifest only for one exact issuance / 仅一次精确发行可并入 TOK-06 |
| TOK-06 | Buy SEED -> create Token -> initial issue / 买 SEED、创建 Token、首次发行 | Not implemented as a Gateway workflow | Provider-defined; Gateway unsupported / Gateway 不支持 | No Gateway approval; 3 expected children / Gateway 无审批；预计 3 笔 | One bounded composite only for direct sale with fixed price and exact issue; auction stays staged / 固定价直接购买可一次审批，竞拍仍分阶段 |
| DAO-04 | Create or update DAO / 创建或更新 DAO | TomorrowDAO capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 expected child / 无；预计 1 笔 | Separate critical approval; show governance rules and authority changes / 独立关键审批，展示治理规则和权限变化 |
| DAO-05 | Create/update discussion / 创建或更新讨论 | TomorrowDAO capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 expected child / 无；预计 1 笔 | Confirmation or low-risk content approval; no asset authority / 低风险内容确认，不授予资产权限 |
| DAO-06 | BP election / 节点竞选与投票 | TomorrowDAO capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 or more provider-defined children / 无 | One exact vote/lock approval; unlock/withdraw is a later decision / 一次精确投票或锁仓，解锁另行决策 |
| DAO-07 | Resource buy/sell / 资源买卖 | TomorrowDAO capability; no curated route | Provider-defined; Gateway unsupported / Gateway 不支持 | None; 1 expected child / 无；预计 1 笔 | One trade approval with quantity, price and fee bounds / 一次绑定数量、价格和费用的审批 |
| XCH-01 | Cross-chain transfer, eBridge or ETransfer / 跨链转账 | Explicitly outside current Gateway scope / 当前明确不在范围 | Unsupported / 不支持 | None; asynchronous children unknown / 无；异步子交易未知 | Dedicated asynchronous Manifest or staged approvals after route integration / 接入后使用异步 Manifest 或分阶段审批 |
| POL-01 | Recurring or autonomous spend / 周期性或自主支出 | Not implemented / 未实现 | EOA/CA only after policy design / 待 policy 设计 | None; unbounded future children forbidden / 无；禁止无界 child | Separate standing-policy system with budget, expiry and revoke / 独立 policy，含预算、期限和撤销 |

Provider capability is evidence that a workflow can be integrated, not evidence that the Gateway has secured or exposed it. Every new write family still requires a curated adapter, typed projection, feature flag, global write-disable coverage, tests and operator readiness. / Provider 具备能力只说明可以接入，不代表 Gateway 已安全暴露。新增写入族仍需 curated adapter、typed projection、feature flag、全局写禁用覆盖、测试和 readiness。

## Current Approval Counts by User Goal / 按用户目标汇总当前审批次数

| User goal / 用户目标 | Current owner prompts / 当前 owner 审批 | Target owner prompts / 目标 owner 审批 | Other proofs / 其他证明 |
| --- | ---: | ---: | --- |
| Transfer ELF or Token / 转账 | 1 | 1 | CA: `G(N)` |
| Awaken swap, allowance sufficient / 兑换且 allowance 足够 | 1 | 1 | None |
| Awaken swap, allowance insufficient / 兑换且 allowance 不足 | 2 | 1 | None |
| Create NFT collection, allowance sufficient / 创建 Collection 且 allowance 足够 | 1 | 1 | None |
| Create NFT collection, allowance insufficient / allowance 不足 | 2 | 1 | None |
| Mint NFT item / 铸造 NFT | 1 | 1 | None |
| List or buy NFT, allowance sufficient / 挂单或购买且 allowance 足够 | 1 | 1 | None |
| List or buy NFT, allowance insufficient / allowance 不足 | 2 | 1 | None |
| Transfer NFT / 转移 NFT | 1 | 1 | None |
| Submit DAO proposal / 发起 DAO 提案 | 1 | 1 | None |
| Vote with sufficient ballot allowance / allowance 足够时投票 | 1 | 1 | None |
| Vote with insufficient ballot allowance / allowance 不足时投票 | Currently rejected / 当前拒绝 | 1 when prerequisite is bounded / prerequisite 有界时一次 | None |
| Direct SEED buy + Token create + exact initial issue / 直接买 SEED、创建 Token、精确首次发行 | Not exposed / 未暴露 | 1 | None |
| Auction SEED + Token create + issue / 竞拍 SEED 后创建和发行 | Not exposed / 未暴露 | At least 2 staged decisions / 至少两阶段 | Auction settlement evidence |
| CA recovery or guardian change / CA 恢复或 Guardian 修改 | 1 | 1 | `G(N)` remains separate |
| Cross-chain transfer / 跨链转账 | Not exposed / 未暴露 | 1 only for a fully bounded route; otherwise staged / 路由完全有界时一次，否则分阶段 | Finality/relayer evidence |

## Release Blockers for Workflow Approval / 工作流审批上线阻断项

1. DApp operation families need typed approval projectors. The current generic fallback can render a transfer-shaped summary for an unrelated DApp request. / DApp 操作需要 typed approval projector；当前通用 fallback 可能把 DApp 请求显示成转账样式。
2. The emergency `GATEWAY_WRITE_MODE` route guard must cover Awaken, DAO and NFT prepare/send routes. Domain feature flags do not replace a global kill switch. / 全局写禁用必须覆盖 Awaken、DAO 和 NFT 路由；领域 feature flag 不能替代紧急总开关。
3. A durable parent Manifest, child membership validation and parent/child recovery state do not exist yet. / 尚无持久化父 Manifest、子交易成员校验和父子恢复状态。
4. Mobile approval must bind the verified owner, immutable manifest hash, decision and expiry. / Mobile 审批必须绑定已验证 owner、不可变 manifest hash、决定和期限。
5. New provider workflows need provider-contract tests and live small-value evidence before catalog registration. / 新 provider 工作流进入 catalog 前需 provider contract 测试和真实小额证据。

## Sources / 来源

- Gateway truth: `src/domain/nyxid-catalog-contract.ts`, route schemas, services and contract tests at source commit `c93028003b3c015fd22df1eb33a7d4063df6aa51`. / Gateway 事实来源为该源码提交中的 catalog、路由、服务和契约测试。
- Provider inventory: [official aelf Skills Hub](https://github.com/AElfProject/aelf-skills), [skills catalog](https://raw.githubusercontent.com/AElfProject/aelf-skills/main/skills-catalog.json), [routing matrix](https://raw.githubusercontent.com/AElfProject/aelf-skills/main/docs/SKILL_ROUTING_MATRIX.md), and [E2E scenarios](https://raw.githubusercontent.com/AElfProject/aelf-skills/main/docs/AI_E2E_SCENARIOS.md), inspected at upstream commit `ba15f2fb6ffeeabf5b3568df616659528bf6463c`. / Provider 清单来自上述官方资料及对应 commit。
- Target authorization rules: [workflow approval model](workflow-approval-model.md). / 目标授权规则见工作流审批模型。
