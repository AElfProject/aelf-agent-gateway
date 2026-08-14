# Workflow and Approval Catalog / 工作流与审批目录

This catalog describes the checked-in Mission 18 runtime: exact 77 curated NyxID operations and their current approval/effect boundaries. It does not describe a future composite workflow as shipped behavior.

本目录描述已提交的 Mission 18 runtime：exact 77 个 curated NyxID operation 及其当前 approval/effect boundary。它不会把未来 composite workflow 写成已交付行为。

## Status snapshot / 状态快照

| Surface / 能力面 | Current contract / 当前 contract | Approval reality / 审批事实 |
| --- | --- | --- |
| Core Gateway | Original 38-operation v0.2 compatibility subset / 原 38-operation compatibility subset | Each prepared write intent receives its own owner approval / 每个 prepared write intent 独立审批 |
| Awaken, DAO, NFT | 27 curated operations added by Mission 10; feature flags default off / Mission 10 新增 27 个，默认关闭 | Allowance prerequisites and target writes are independently durable approvals/effects / allowance prerequisite 与目标 write 独立 |
| Fungible Token, DAO create, NFT SEED | 12 curated operations added across Missions 12 and 18; exact total 77 / Mission 12 与 18 共新增 12 个，总数精确为 77 | Quote has no approval; purchase/create/issue and fixture writes use staged per-intent LOCAL approvals / quote 无审批，write 分阶段逐 intent LOCAL 审批 |
| NyxID Mobile | Durable normal/default approval provider / 正常持久默认审批 provider | Not used during the Mission 12 controlled acceptance run / 本轮 acceptance 不使用 Mobile delivery |
| Controlled local approval | Temporary same-owner acceptance channel / 临时 same-owner 验收 channel | New window approvals bind `LOCAL`; old NyxID approvals remain `NYXID` / 新旧 approval 不重新解释 |

`R0` means no owner approval. `R1` means one owner approval for one immutable prepared effect. `G(N)` is an independent CA guardian threshold proof and never replaces owner approval.

`R0` 表示无需 owner approval。`R1` 表示一个 immutable prepared effect 对应一次 owner approval。`G(N)` 是独立 CA guardian threshold proof，不能替代 owner approval。

## Exact 77-operation Gateway catalog / Exact 77-operation Gateway 目录

Every operation ID from `nyxIdV030RequiredCatalogOperations` appears exactly once in this table. Approval counts are current and state-dependent where an allowance prerequisite is necessary.

下表精确覆盖 `nyxIdV030RequiredCatalogOperations` 的每个 operation ID 一次。需要 allowance prerequisite 时，当前 approval count 取决于状态。

| ID | Workflow / 工作流 | operationIds | Current approval / 当前审批 | Current effects / 当前 effect |
| --- | --- | --- | --- | --- |
| OPS-01 | Health and chains / 健康与链配置 | `getAelfGatewayHealth`, `getAelfChains` | `R0` | 0 |
| WAL-01 | Create and provision wallet / 创建与注册 wallet | `createAelfWallet`, `getAelfWalletProvisioning` | EOA `R0`; CA uses independent `G(N)` registration proof | EOA 0; CA provider-managed |
| WAL-02 | Select and inspect wallet / 选择与查看 wallet | `listAelfWallets`, `getAelfWallet`, `setAelfActiveWallet` | `R0` | 0 |
| AST-01 | Balance and portfolio / 余额与资产 | `getAelfBalance`, `getAelfPortfolio`, `getAelfTokenList` | `R0` | 0 |
| PAY-01 | Transfer / 转账 | `prepareAelfTransfer`, `sendAelfTransfer` | EOA `R1`; CA `R1 + G(N)` | 1 |
| CNT-01 | Contract view and curated write / 合约查询与受控写入 | `viewAelfContract`, `prepareAelfContractWrite`, `sendAelfContractWrite` | View `R0`; write `R1`; CA also `G(N)` | View 0; write 1 |
| CA-01 | Recover CA wallet / 恢复 CA wallet | `prepareAelfCaRecover`, `sendAelfCaRecover` | `R1 + G(N)` | 1 |
| CA-02 | Mutate guardian / 修改 guardian | `prepareAelfGuardianMutation`, `sendAelfGuardianMutation` | `R1 + G(N)` | 1 |
| CA-03 | CA authorization session / CA 授权 session | `startAelfCaAuthorization`, `sendAelfCaChallenge`, `submitAelfCaGuardianProof`, `getAelfCaAuthorizationStatus` | `G(N)` only; no owner-decision substitution | 0 Gateway write effects |
| APR-01 | Inspect and decide approval / 查看与决定审批 | `getAelfApproval`, `decideAelfApproval` | Approval control plane / 审批控制面 | 0 chain effects |
| TX-01 | Transaction result / 交易结果 | `getAelfTransactionResult` | `R0` | 0 |
| EXP-01 | Explorer reads / Explorer 查询 | `searchAelfscan`, `getAelfscanAddressDetail`, `getAelfscanTransactionDetail`, `getAelfscanBlockDetail`, `getAelfscanStatistics`, `getAelfscanTokenDetail`, `getAelfscanNftDetail`, `listAelfscanContractEvents` | `R0` | 0 |
| OPS-02 | Audit, metrics, readiness / 审计、指标、就绪 | `listAelfAuditEvents`, `exportAelfAuditEvents`, `listAelfGatewayMetrics`, `getAelfOperatorReadiness` | `R0`; admin authorization still required | 0 |
| AWK-01 | Quote, pair, positions / 报价、交易对、仓位 | `getAelfAwakenSwapQuote`, `getAelfAwakenPair`, `getAelfAwakenLiquidityPositions` | `R0` | 0 |
| AWK-02 | Swap / 兑换 | `prepareAelfAwakenSwap`, `sendAelfAwakenSwap` | Allowance sufficient: swap `R1`; insufficient: approve `R1`, then swap `R1` | 1 or 2 independent effects |
| DAO-01 | Proposal/discussion reads / 提案与讨论查询 | `listAelfDaoNetworkProposals`, `getAelfDaoNetworkProposal`, `getAelfDaoProposalContext`, `listAelfDaoProposalDiscussions` | `R0` | 0 |
| DAO-02 | Submit proposal / 发起提案 | `prepareAelfDaoProposal`, `sendAelfDaoProposal` | `R1` | 1 |
| DAO-03 | Vote / 投票 | `prepareAelfDaoVote`, `sendAelfDaoVote` | `R1`; any supported prerequisite stays independent | 1 plus any independent prerequisite |
| DAO-04 | Create reviewed fixture organization / 创建 reviewed fixture organization | `prepareAelfDaoOrganization`, `sendAelfDaoOrganization` | Durable same-owner `LOCAL` approval `R1`; descriptor and fixture facts must be current | 1 confirmed organization effect |
| NFT-01 | Collection/item/market reads / NFT 查询 | `getAelfNftCollection`, `getAelfNftItem`, `getAelfNftMarketDetail`, `getAelfNftPriceQuote` | `R0` | 0 |
| NFT-02 | Create collection / 创建 collection | `prepareAelfNftCollectionCreate`, `sendAelfNftCollectionCreate` | Allowance sufficient: create `R1`; insufficient: approve `R1`, then create `R1` | 1 or 2 independent effects |
| NFT-03 | Create item / 创建 item | `prepareAelfNftItemCreate`, `sendAelfNftItemCreate` | `R1` | 1 |
| NFT-04 | List item / 挂单 | `prepareAelfNftListing`, `sendAelfNftListing` | Allowance sufficient: list `R1`; insufficient: approve `R1`, then list `R1` | 1 or 2 independent effects |
| NFT-05 | Purchase item / 购买 NFT | `prepareAelfNftPurchase`, `sendAelfNftPurchase` | Allowance sufficient: buy `R1`; insufficient: approve `R1`, then buy `R1` | 1 or 2 independent effects |
| NFT-06 | Transfer item / 转移 NFT | `prepareAelfNftTransfer`, `sendAelfNftTransfer` | `R1` | 1 |
| NFT-07 | NFT collection SEED quote / NFT collection SEED 报价 | `getAelfNftCollectionSeedQuote` | `R0`; quote/readiness does not authorize spend or establish `PASS` | 0 |
| NFT-08 | NFT collection SEED purchase / NFT collection SEED 购买 | `prepareAelfNftCollectionSeedPurchase`, `sendAelfNftCollectionSeedPurchase` | Exact allowance `R1`, then purchase `R1`; each effect remains independent | 1 or 2 independent effects |
| TOK-01 | Current SEED quote / 当前 SEED quote | `getAelfTokenSeedQuote` | `R0`; quote does not authorize spend | 0 |
| TOK-02 | SEED purchase / 购买 SEED | `prepareAelfTokenSeedPurchase`, `sendAelfTokenSeedPurchase` | Required allowance `R1`, then purchase `R1`; each is independent | 1 or 2 independent effects |
| TOK-03 | Token create / 创建 Token | `prepareAelfTokenCreate`, `sendAelfTokenCreate` | Required prerequisite `R1`, then create `R1`; each is independent | 1 or more independent effects |
| TOK-04 | Initial issue / 初始发行 | `prepareAelfTokenIssue`, `sendAelfTokenIssue` | Required synchronization remains separate; issue `R1` | 1 or more independent effects |

Every send route accepts only the original `prepareId`. Every prepared effect keeps same-owner binding, immutable projection review, expiry, payload hash, exactly-once dispatch, and public reconciliation.

每个 send route 只接受原始 `prepareId`。每个 prepared effect 保留 same-owner binding、immutable projection review、expiry、payload hash、exactly-once dispatch 与 public reconciliation。

## Token lifecycle approval truth / Token lifecycle 审批事实

The read-only quote requires no owner approval and does not change the independent Token budget from `UNAPPROVED`.

Read-only quote 无需 owner approval，也不会把独立 Token budget 从 `UNAPPROVED` 改为已批准。

Before purchase, the owner separately approves a complete Token cap bound to the current quote, worst-case prerequisite count, fee estimate, reserve, expiry, chain, symbol, and exact contract set. That cap decision does not approve a transaction by itself.

Purchase 前，owner 另行批准绑定 current quote、worst-case prerequisite count、fee estimate、reserve、expiry、chain、symbol 与 exact contract set 的完整 Token cap。该 cap decision 本身不审批 transaction。

Each prepared allowance, purchase, create, synchronization, and issue effect receives its own same-owner approval and its own `prepareId`-only send. The shipped behavior is **staged per-intent approvals**, not a composite one-approval Manifest.

每个 prepared allowance、purchase、create、synchronization 与 issue effect 都有自己的 same-owner approval 与 `prepareId`-only send。已交付行为是 **staged per-intent approvals**，不是 composite one-approval Manifest。

The owner reviews chain, symbol, quote/cap, spender/allowance, token configuration, issue amount/recipient class, fee/risk, expiry, and payload hash at the applicable stage.

Owner 在适用阶段审查 chain、symbol、quote/cap、spender/allowance、token configuration、issue amount/recipient class、fee/risk、expiry 与 payload hash。

Confirmed purchase is never repeated when create fails. Confirmed create is never repeated when synchronization or issue fails. `UNKNOWN` quarantines the stage; no replacement intent may guess the outcome.

Create 失败时不得重复 confirmed purchase。Synchronization 或 issue 失败时不得重复 confirmed create。`UNKNOWN` 会 quarantine 当前 stage；禁止 replacement intent 猜测结果。

The Mission 12 controlled acceptance channel is local human approval by the same owner. Mobile delivery remains unused during this run. Normal closeout restores NyxID as the approval provider.

Mission 12 的受控 acceptance channel 是同 owner local human approval。本轮不使用 Mobile delivery。正常 closeout 恢复 NyxID approval provider。

## Current approval counts by user goal / 按用户目标汇总当前审批次数

| User goal / 用户目标 | Current owner approvals / 当前 owner approval | Notes / 说明 |
| --- | --- | --- |
| Transfer or curated contract write / 转账或受控合约写 | 1 | CA guardian proof remains separate |
| Awaken swap / Awaken swap | 1 when allowance is sufficient; otherwise 2 staged | Approve effect is independent |
| DAO proposal or vote / DAO 提案或投票 | 1 per prepared target effect | Unsupported prerequisites are not hidden |
| NFT item create or transfer / NFT item 创建或转移 | 1 | Quantity remains bounded |
| NFT collection/list/purchase / collection、挂单、购买 | 1 when allowance is sufficient; otherwise 2 staged | Allowance effect is independent |
| SEED quote / SEED quote | 0 | Read-only and no spending authority |
| SEED purchase / 购买 SEED | 1 purchase approval plus any independently required allowance approval | Requires newly explicit quote-bound Token cap |
| Token create / Token create | 1 create approval plus independently required prerequisites | Confirmed purchase is not repeated |
| Initial issue / 初始发行 | 1 issue approval plus independently required synchronization | Confirmed create is not repeated |

Counts are state-dependent facts, not a promise that a multi-stage goal will use one prompt. No current section may collapse several durable effects into one approval.

数量是取决于状态的事实，不承诺 multi-stage goal 只出现一个 prompt。当前文档不得把多个 durable effect 折叠成一次 approval。

## Explicitly unsupported surfaces / 明确不支持的能力面

- Generic provider/MCP dispatch, arbitrary raw transaction, raw contract send/forward, or signer bytes. / Generic dispatch 与 raw/signer surface。
- A generalized multi-transaction Manifest or current one-approval Token lifecycle. / Generalized Manifest 与当前 one-approval Token lifecycle。
- Unlimited, recurring, or open-ended allowance/spend. / Unlimited、recurring、open-ended allowance/spend。
- Auction SEED workflows and unrelated eForest auction/offer/trade operations. / Auction SEED 与无关 eForest auction/offer/trade。
- Awaken liquidity management, unrelated DAO/mainnet writes, cross-chain bridge/ETransfer, and autonomous policy spend. / 未受控的 DApp、cross-chain 与 autonomous spend。
- Mobile delivery as part of the Mission 12 controlled acceptance path. / 本轮 Mission 12 path 中的 Mobile delivery。

Provider capability is not Gateway exposure. A new write family still requires a curated typed adapter, immutable projection, feature flags, global write-disable coverage, tests, readiness, and separately authorized live evidence.

Provider capability 不等于 Gateway exposure。新增 write family 仍需 curated typed adapter、immutable projection、feature flag、global write-disable coverage、tests、readiness 与另行授权的 live evidence。

## Compatibility and sources / 兼容性与来源

- Runtime catalog truth: `src/domain/nyxid-catalog-contract.ts` and runtime OpenAPI. / Runtime catalog 事实来源。
- Token lifecycle contract: `contracts/token-lifecycle.openapi.yaml` plus checked-in domain/service tests. / Token lifecycle contract 来源。
- Approval/effect truth: persisted intent/provider binding, service implementations, and exactly-once dispatch tests. / Approval/effect 事实来源。
- Live safety truth: [Mission 12 runbook](live-transaction-acceptance.md) and [WP08 checklist](v0.3.0-agent-capabilities-live-checklist.md). / Live safety 来源。
- Historical 38- and 65-operation artifacts retain their recorded revision meaning and are not rewritten as current live evidence. / 历史 artifact 保留原 revision 语义。
