# Mission Specification: Test Assets DAO NFT Closure

## Background / 背景

Gateway 的 canonical live catalog 已具备 Token lifecycle、TomorrowDAO proposal/vote 与 eForest NFT lifecycle 的受控读写能力，但当前测试钱包缺少一组由同一 operator 控制、身份与权限可连续验证的真实链上 fixture。现有结果因此只能证明 `TOKEN-01` 的 SEED quote；Token create/issue、DAO proposal/vote 以及 NFT collection/item/list/buy/transfer 仍因资产、authority 或 active fixture 缺失而无法形成完整 live PASS。

operator 已确认创建一组 disposable production fixtures：一个固定供应量的治理 Token、一个以该 Token 计票的测试 DAO，以及一个由 seller 上架、独立 buyer 购买并回转的测试 NFT。所有测试钱包地址、txId 与 AElfScan 链接可以公开；任何密钥、签名材料、credential、private ledger 或 provider raw payload 不得公开。

## Goal / 目标

建立一条可公开核验、可重复读取但不重复写入的 live fixture chain：

1. 创建 decimals=`8`、展示总供应量为 `1,000,000,000` 的 `NYXGOV` FT，并在 tDVV 向现有 `2i5Sb...` 测试钱包 issue `1,000 NYXGOV`。
2. 创建一个以 `NYXGOV` 为 governance token 的 REFERENDUM DAO，采用 TOKEN_BALLOT 与 `1 NYXGOV = 1 vote` 的计票语义。
3. 在该 DAO 中创建一个无资产转移、只影响该 disposable DAO 的测试提案，并以 `1 NYXGOV` 投赞成票。
4. 在 tDVV 创建专属 `NYXART-0` NFT collection 与单个 `NYXART-1` item；item 总供应量固定为 `10,000` 份，由 seller 上架 `1` 份、独立 `2reHd...` buyer 购买 `1` 份，再转回 seller，覆盖 collection、item、listing、purchase 与 transfer 的真实状态。
5. 将上述结果重新输入 canonical exact-14 preflight，公开每笔 confirmed transaction 的唯一 effect、txId 与 AElfScan reference，并在结束时恢复全部 writes disabled。

## Non-Goals / 非目标

- 不创建可公开募资、承载真实治理或生产业务的 Token、DAO 或 NFT。
- 不向测试地址之外的任何地址发行 `NYXGOV`，不 issue 超过 `1,000 NYXGOV`。
- 不执行资产转移、合约升级、生产配置修改或外部业务调用型 DAO proposal。
- 不把 seller 自买视为真实 purchase，不跳过独立 buyer identity、funding 与 allowance 验证。
- 不使用 Mobile approval，不绕过 immutable preview、same-owner durable LOCAL approval、prepareId-only send 或 exactly-once reconciliation。
- 不把 AELF `4.75 ELF` 或 tDVV `0.25 ELF` 预算视为必须花完的额度；只允许 fresh preflight 证明必要的最小暴露额。
- 不自动为测试钱包补充 AELF 资金，不重放任何 confirmed transaction，不自动重试 pending/ambiguous broadcast。
- 不推送远程分支，不合并到 `main`。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** 控制两个 disposable EOA、运行 Gateway live acceptance 并批准固定预算的 operator。

**Trigger:** operator 确认创建自有 Token、Token-governed DAO 与可交易 NFT，以消除 exact-14 的外部 fixture blockers。

**Happy path:** seller 在 AELF Symbol Market 购买两个当前可用的 SEED，创建 FT，并以 NFT SEED evidence 在 tDVV 创建 NFT collection；FT 在 tDVV 完成同步并 issue；DAO 使用该 FT 完成创建、无害 proposal 与一票赞成；NFT item 以总供应量 `10,000` 创建，其中 `1` 份完成上架、buyer 购买与回转；每一步均在下一步开始前获得 confirmed public evidence。

**Main exception:** symbol/SEED 不可用、fresh quote 超预算、Token/NFT 未同步、authority 不匹配、buyer 资金不足、allowance/market/DAO state 漂移或交易状态不确定时，流程在下一次 prepare 前停止，保留已经 confirmed 的真实状态且不创建替代交易。

**Primary invariant:** 任何后续步骤只能消费前一步公开链上确认并通过 fresh identity/authority/state revalidation 的 exact fixture；readiness、preview 或 provider success 均不能替代链上 confirmation。

## Domain Language / 领域语言

- **Governance Token:** 本 Mission 创建的 `NYXGOV` FT；不是 ELF，也不是 NFT collection token。
- **Display amount:** 面向 operator 的 Token 数量；`NYXGOV` 使用 8 decimals。
- **Atomic amount:** 链上最小单位数量；必须与 display amount 和 decimals 精确对应。
- **One-token-one-vote:** 每个参与投票的完整 `1 NYXGOV` 对应一票权重；本次实际 vote amount 固定为 `1 NYXGOV`。
- **Harmless proposal:** 只更新或记录新建 disposable DAO 的测试治理意图，不转移资产、不调用其他业务合约、不影响任何现有 DAO。
- **Seller:** `2i5Sb...` 测试钱包，负责创建资产、DAO 与 listing。
- **Buyer:** `2reHd6xqabA312NEyqWP3JFSrfTVXQYiKbC5NgbKofHMK2NKcG` 独立 same-owner disposable EOA，负责真实 NFT buy，并在购买后把 NFT 转回 seller。
- **Fixture chain:** FT create/issue → DAO create/proposal/vote 与 NFT collection/item/list/buy/transfer 的有向依赖序列。
- **Fresh cap:** 与当前 quote、allowance、fee、reserve、buyer funding 和剩余预算绑定的短期最大暴露额。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Create Governance Token

1. 系统按顺序检查 `NYXGOV`、`NYXGOVA`、`NYXGOVB`，选择第一个当前可购买且符合 FT 规则的 symbol；不得在 prepare 后替换 symbol。
2. seller 在 AELF 购买 exact FT SEED，并在 chain confirmation 后读取实际 SEED ownership。
3. Token create 固定 decimals=`8`、display supply=`1,000,000,000`、issuer/owner=seller、issue chain=tDVV。
4. 系统确认 AELF create 与 tDVV sync 后，仅向 seller issue display amount `1,000 NYXGOV`。
5. 验收读取必须证明 symbol、name、decimals、total supply、issuer、owner、issue chain 与 seller balance 全部一致。

### Scenario 2: Create Token-Governed DAO

1. 系统使用链上可验证的 REFERENDUM + TOKEN_BALLOT scheme 创建 `Nyx Governance Test DAO`。
2. governance token 必须精确等于 Scenario 1 confirmed symbol，proposal threshold 与 vote thresholds 必须允许 seller 使用已发行的 `1 NYXGOV` 完成本次测试。
3. DAO 创建结果必须产生唯一、可公开读取的 daoId、proposal scheme 与 vote scheme identity。
4. 任何 provider/API 展示结果都必须与 DAO、Proposal 与 Vote 合约的链上 identity 一致。

### Scenario 3: Submit And Vote On Harmless Proposal

1. seller 创建标题为 `Start Gateway Governance Test` 的 GOVERNANCE proposal。
2. proposal target 只能是新建 DAO 的无害 metadata/test-state method；参数不得包含转账、第三方 contract target、权限升级或生产配置。
3. proposal 进入 active voting window 后，seller 以 exact `1 NYXGOV` 投 `APPROVED`。
4. 若投票机制需要 lock/allowance，只批准本次所需 exact atomic amount；confirmed approval 不得重复。
5. 验收读取必须证明 active proposal identity、voting token、vote amount、vote option、voter 与唯一 vote effect。

### Scenario 4: Create NFT Collection And Item

1. 系统选择第一个当前可用的 `NYXART-0` 或 `NYXARTA-0` collection symbol，并购买独立 NFT SEED。
2. NFT SEED quote、payment allowance 与 purchase 保留在 AELF Symbol Market；该 prerequisite 不改变后续 NFT contract execution chain。
3. seller 在 tDVV 创建 collection supply=`1`、decimals=`0` 的 disposable collection；不得要求未使用的 AELF eForest NFT contract/descriptor endpoint READY。
4. collection 可读取后，在 tDVV 创建同 prefix 的唯一 item `NYXART-1`，total supply=`10,000`、decimals=`0`。
5. 验收读取必须证明 collection/item ownership、symbol relationship、collection supply、item total supply、decimals、metadata 与实际使用的 tDVV contract set。

### Scenario 5: List, Buy And Return NFT

1. seller 以 `0.001 ELF`、quantity=`1`、当前有效期限上架 item。
2. buyer 独立读取 listing、quote、seller identity、buyer ELF balance 与 exact allowance；不足时只批准 `0.001 ELF`。
3. buyer 完成一次 buy，链上 ownership 从 seller 变为 buyer，seller 不能作为 buyer。
4. buyer 再把 quantity=`1` 的同一 item 转回 seller。
5. 每个阶段均确认唯一 effect 后才能继续；无成交、部分成交、过期或 identity drift 均停止流程。

### Scenario 6: Exact-14 Closure And Safe Shutdown

1. 使用 freshly confirmed Token、DAO 与 NFT identities 重跑 canonical exact-14 preflight。
2. 已有 confirmed writes 不重放；case 通过当前状态和 transaction evidence 转为 PASS 或可信 terminal result。
3. Public evidence 只包含 allowlisted case/chain/amount-or-quantity/test-wallet/txId/AElfScan/effect 字段。
4. 最终 `GATEWAY_WRITE_MODE=disabled`、所有 domain write flags=false、无 Mobile delivery、无 unresolved non-quarantined dispatch。

## Functional Requirements / 功能需求

| ID | Requirement | Status |
|---|---|---|
| FR-001 | 系统 MUST 在 prepare 前按固定 fallback 顺序发现一个当前可购买的 FT symbol，并将 selected symbol、quote 与 contract set 绑定到整个 Token workflow。 | Confirmed |
| FR-002 | Token create MUST 表示 decimals=`8`、display supply=`1,000,000,000`，并证明 atomic supply 与 decimals 精确对应且未超过链上整数范围。 | Confirmed |
| FR-003 | Token issue MUST 在 AELF create confirmed 且 tDVV sync verified 后，向 seller issue exact display amount `1,000 NYXGOV`，不得向其他地址额外发行。 | Confirmed |
| FR-004 | Gateway MUST 提供受控 DAO create workflow，绑定 DAO metadata、REFERENDUM mechanism、TOKEN_BALLOT scheme、governance Token、thresholds、contracts 与 creator identity。 | Confirmed |
| FR-005 | 新 DAO MUST 使用 Scenario 1 的 confirmed FT symbol 作为唯一 governance token，并实现 `1 Token = 1 vote` 的权重语义。 | Confirmed |
| FR-006 | DAO proposal MUST 绑定新 daoId、active window、scheme identity、title/description、harmless target/method/params 与 payload digest。 | Confirmed |
| FR-007 | DAO vote MUST 绑定 proposal/voting-item identity、seller voter、`APPROVED`、display amount `1 NYXGOV`、atomic amount、token balance/allowance/lock context 与 expiry。 | Confirmed |
| FR-008 | Gateway MUST 提供 AELF NFT SEED prerequisite workflow，并在独立 SEED confirmed 后于 tDVV 创建 supply=`1`、decimals=`0` 的 disposable collection；readiness 只要求计划实际使用的 NFT contract set。 | Confirmed |
| FR-009 | NFT item create MUST 在 tDVV 使用 confirmed collection、同 prefix item symbol、total supply=`10,000` 与 seller authority；listing/buy/return 的 trade quantity 独立固定为 `1`。 | Confirmed |
| FR-010 | NFT listing MUST 固定 quantity=`1`、price=`0.001 ELF`、seller、market、start/expiry 与 exact allowance state。 | Confirmed |
| FR-011 | NFT buy MUST 使用独立 buyer、fresh active listing、exact `0.001 ELF` payment/allowance，并证明 ownership 从 seller 转移到 buyer。 | Confirmed |
| FR-012 | NFT return transfer MUST 在 buyer ownership confirmed 后把 exact quantity=`1` 转回 seller，并证明最终 ownership。 | Confirmed |
| FR-013 | 每个 live write MUST 使用 immutable prepare、same-owner durable LOCAL approval、prepareId-only send、at-most-one signing/broadcast 和 public-node reconciliation。 | Confirmed |
| FR-014 | Runner MUST 序列化 fixture chain，只有 predecessor confirmed 且 fresh reread 仍匹配时才允许下一个 prepare。 | Confirmed |
| FR-015 | Runner MUST 单独计算 AELF 与 tDVV fresh cap，分别不得超过 `4.75 ELF` 与 `0.25 ELF`，且不得把自有 Token/NFT 数量折算为 ELF 预算。 | Confirmed |
| FR-016 | Mission MUST 发布 Token、DAO、proposal/vote、NFT lifecycle 的 public evidence 并用它们重跑 exact-14，不覆盖或伪造已有 evidence。 | Confirmed |
| FR-017 | 任一 symbol/quote/fee/authority/sync/listing/transaction drift MUST 在下一次 prepare 前停止，并给出唯一 typed blocker 或 reconciliation state。 | Confirmed |
| FR-018 | 完成或停止后 MUST 恢复全局及所有 domain write flags 为 disabled，并保留 confirmed chain effects 与未消费预算。 | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement | Status |
|---|---|---|
| NFR-001 | 每次 provider/chain preflight 调用 MUST 在 15 秒内得到 bounded result 或 fail closed；不得进行无界 retry。 | Confirmed |
| NFR-002 | 每个 intent MUST 最多产生一次 signing、一次 broadcast 与一个 expected effect；duplicate-send、timeout、restart 与 ambiguous tests 的通过率为 100%。 | Confirmed |
| NFR-003 | 100% 的 amount/decimals/int64、chain/contract/identity、authority、freshness、allowance 与 predecessor tamper tests MUST 在 broadcast 前失败。 | Confirmed |
| NFR-004 | Public evidence MUST 对每个 confirmed transaction 提供一个可访问的 AElfScan URL，并与 public node transaction/effect 读取一致。 | Confirmed |
| NFR-005 | Public/tracked artifacts 与 logs 中 private key、mnemonic、keystore password、JWT、signed bytes、credential、raw provider payload、private ledger path 和 stack trace 数量 MUST 为零。 | Confirmed |
| NFR-006 | 所有新增或变更行为 MUST 通过 focused、integration、security、typecheck、build、docs、dependency、secret 与 evidence parity gates，新增失败数为零。 | Confirmed |
| NFR-007 | 流程开始、每个 intent 结束及最终关闭时 MUST 验证安全姿态；任何时刻最多只启用一个当前 domain write flag。 | Confirmed |
| NFR-008 | Exact-14 closure MUST 输出 14 个唯一 canonical rows，JSON/Markdown parity 为 100%，Mobile delivery count 为零。 | Confirmed |

## Constraints / 约束

| ID | Constraint | Status |
|---|---|---|
| C-001 | Mission 使用 software-dev workflow，并按 RED → GREEN → REFACTOR 与独立 review 推进。 | Confirmed |
| C-002 | seller 为 `2i5Sb6qKSVMh86Nj5pTHnmQwj8tJzMTu5Z4MC4uTFkRjXxpvzQ`，buyer 为 `2reHd6xqabA312NEyqWP3JFSrfTVXQYiKbC5NgbKofHMK2NKcG`；两者均为 `local-operator` 所有、可公开且 base address 不同的 disposable test wallet，角色不得在 buy 阶段互换或合并。 | Confirmed |
| C-003 | FT symbol fallback 仅限 `NYXGOV`、`NYXGOVA`、`NYXGOVB`；NFT collection fallback 仅限 `NYXART-0`、`NYXARTA-0`。超出列表必须重新获得 operator 决策。 | Confirmed |
| C-004 | AELF exposure hard cap=`4.75 ELF`，tDVV exposure hard cap=`0.25 ELF`；fresh projected exposure 超出任一 cap 时零新增 prepare。 | Confirmed |
| C-005 | DAO proposal 只能影响新建 disposable DAO 的 metadata/test state；资产转移、第三方 target、upgrade 与生产配置调用均为 FORBIDDEN。 | Confirmed |
| C-006 | Allowance 只能是本次需要的 exact amount，不允许 unlimited approval；confirmed approval 不得为追求单行 PASS 而重复。 | Confirmed |
| C-007 | FT SEED purchase 与 `TOKEN_CREATE` 在 AELF 执行；NFT SEED quote/purchase 仍使用 AELF Symbol Market。Token issue、DAO，以及 NFT collection approval/create、item、market、purchase、transfer 全部在 tDVV 执行。 | Confirmed |
| C-008 | 不发送 Mobile approval；但 operator 的本次确认不替代每个 immutable intent 的 same-owner durable LOCAL approval record。 | Confirmed |
| C-009 | Pending/ambiguous transaction 不自动重发；必须先 reconcile 到 confirmed、failed 或 quarantined terminal state。 | Confirmed |
| C-010 | 不直接推送或合并到 `main`，remote push 与跨 Mission landing 需要独立 operator authorization。 | Confirmed |

## Assumptions And Dependencies / 假设与依赖

- 两个现有 disposable EOA 均能由本机受控 signer 访问；若 buyer signer/profile 不可用，NFT buy 在 prepare 前停止。
- AELF seller 已知约有 `5 ELF`，但 fresh public-node balance 与 SEED quotes 才是执行依据；预算不会自动扩张。
- FT 和 NFT 分别需要独立 AELF Symbol Market SEED；该 prerequisite 的 AELF chain placement 不允许 NFT collection execution 回退到不可用的 AELF eForest endpoint，也不能扩大 scope 或发行量。
- DAO threshold 的链上单位与约束由 current contract descriptor/view 验证；最终值必须允许 exact `1 NYXGOV` proposal/vote，同时不能放宽为零门槛。
- NFT market 必须允许 buyer 与 seller 为两个不同 EOA；self-buy 不作为 fallback。
- Provider 和链上状态会漂移；任何先前 read、测试 fixture 或文档快照都不能替代 execution-time revalidation。
- Mission 17 的 readers、approval、dispatch 与 public evidence contracts 是本 Mission 的基线依赖；Mission 18 不回写 Mission 17 的历史事实。

## Key Entities / 核心实体

- **GovernanceTokenFixture:** selected symbol、name、decimals、display/atomic supply、owner、issuer、issue chain、issued amount 与 create/sync evidence。
- **DaoFixture:** daoId、metadata、governance token、mechanism、scheme/threshold identities、creator 与 current state。
- **ProposalFixture:** proposal/voting item、harmless action、active window、scheme、vote token 与 current status。
- **NftFixture:** collection/item symbols、SEED、supply、owner、listing、buyer、price、allowance 与 ownership history。
- **FixtureRun:** ordered step ledger、fresh caps、immutable intent references、transaction/effect evidence 与 final safe posture。

## Success Criteria / 成功标准

1. 链上可读取一个 decimals=`8`、display supply=`1,000,000,000` 的 selected governance Token，seller tDVV balance 精确增加 `1,000 Token`，额外 issue 数量为零。
2. 链上可读取一个以该 Token 为唯一 governance token 的 REFERENDUM/TOKEN_BALLOT DAO，`1 Token` 的赞成票产生一个且仅一个 confirmed vote effect。
3. 测试 proposal 不产生资产转移或第三方 contract effect，其 identity、active state 与 vote result 可公开查询。
4. tDVV 可读取 collection `NYXART-0` 与唯一 item `NYXART-1`，item total supply 精确为 `10,000`；其中 exact quantity=`1` 依次证明 seller ownership、active `0.001 ELF` listing、buyer ownership与最终 seller ownership，每个阶段至多一个 effect。
5. 实际 AELF/tDVV ELF 暴露分别不超过 `4.75` 与 `0.25`，exact allowances 不超过对应 transaction 所需数量。
6. Canonical exact-14 输出 14 个唯一终态，目标 Token/DAO/NFT cases 均由本次 typed facts 与 confirmed evidence 支撑，零 Mobile、零 duplicate broadcast。
7. 流程结束时全局与所有 domain writes disabled，所有 broadcast 均已 confirmed、failed 或 quarantined，public evidence 中敏感信息计数为零。
