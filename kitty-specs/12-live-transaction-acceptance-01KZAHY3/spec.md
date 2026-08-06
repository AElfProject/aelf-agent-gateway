# Mission Specification: Small-Value Live Transaction Acceptance / 小额链上全场景验收

## Background / 背景

The Gateway has broad automated coverage and a curated agent catalog, but most domain writes still lack independently reviewable real-chain evidence. External users need a truthful, privacy-safe view of which workflows have actually completed on-chain and which remain blocked by permissions, assets, or provider conditions.

Gateway 已具备较广的自动化覆盖和 curated agent catalog，但多数领域写入仍缺少可独立复核的真实链上证据。外部用户需要一份真实、脱敏的状态视图，明确哪些工作流确实上链完成，哪些仍受权限、资产或 provider 条件阻塞。

## Goal / 目标

Use a dedicated test operator and disposable assets to exercise every known supported write family with deliberately small value, preserve the full prepare/approval/send safety boundary, add the missing curated fungible-token lifecycle, and publish sanitized evidence tied to exact revisions and public chain results.

使用专用测试 operator 与可承受损失的资产，以刻意较小的价值验收所有已知受支持写入族；保留完整 prepare/approval/send 安全边界；补齐缺失的同质化 Token lifecycle；发布绑定 exact revision 与公开链上结果的脱敏证据。

## Non-Goals / 非目标

- No CA recovery, guardian mutation, wallet import/export, raw transaction, private-key export, eBridge, ETransfer, recurring-spend policy, hardware wallet, MPC, or mainnet DApp experimentation outside the explicitly bounded SEED purchase.
- No claim that an automated, dry-run, mocked, schema, or provider-contract test is a live-chain PASS.
- No invented DAO authority, NFT ownership, active listing, SEED ownership, market price, or transaction result.
- No generalized multi-transaction Manifest approval in this mission; staged steps remain independently bounded and approved.
- 不执行 CA recovery、guardian mutation、钱包导入导出、raw transaction、私钥导出、eBridge、ETransfer、周期支出策略、硬件钱包或 MPC；除明确受限的 SEED purchase 外，不在主链试验 DApp 写入。
- 不把 automated、dry-run、mock、schema 或 provider-contract 测试表述为真实链上 PASS。
- 不虚构 DAO 权限、NFT ownership、active listing、SEED ownership、市场价格或交易结果。
- 本 Mission 不实现通用多交易 Manifest approval；阶段性步骤继续各自受限并独立审批。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** a test operator responsible for the funded EOA, budget, fixtures, and final public evidence.  
**Trigger:** the operator opens a controlled live window after read-only readiness and price discovery pass.  
**Desired outcome:** every case ends as `PASS`, `BLOCKED_EXTERNAL`, or `NOT_RUN`, with PASS backed by a confirmed public transaction and no secret disclosure.  
**Primary invariant:** no write may exceed its approved case cap or bypass immutable preparation, same-owner human approval, exactly-once dispatch, and result reconciliation.

**主要角色：** 对受资助 EOA、预算、fixture 与最终公开 evidence 负责的测试 operator。  
**触发条件：** read-only readiness 与价格探测通过后，operator 开启受控 live window。  
**期望结果：** 每个 case 最终只能是 `PASS`、`BLOCKED_EXTERNAL` 或 `NOT_RUN`；PASS 必须由已确认的公开 transaction 支撑，且不得泄露秘密。  
**核心不变量：** 任何 write 都不得超过 case cap，也不得绕过 immutable prepare、same-owner human approval、exactly-once dispatch 与结果 reconciliation。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Safe Live Window / 安全 Live Window

1. The operator records the exact revision, funded chain, available balance, approved budget, destination class, and rollback state without publishing account identity.
2. Mobile delivery is not used for this run; the same owner makes a local human decision after reviewing each immutable preview.
3. Only one write family is enabled at a time. A failed readiness check, unknown transaction outcome, or budget breach closes the window immediately.

### Scenario 2: Core EOA Writes / EOA 核心写入

1. Transfer `0.01 ELF` to the operator-confirmed disposable recipient on tDVV.
2. Execute one harmless allowlisted contract write with value exposure no greater than `0.01 ELF`.
3. Repeat send for the same prepared action and prove it does not create a second on-chain effect.
4. Reconcile the public result and the Gateway audit record.

### Scenario 3: Awaken / DAO / NFT Writes

1. Discover live read fixtures before any preparation.
2. Swap no more than `0.01 ELF`; any allowance is exact and limited to the prepared amount.
3. Submit a harmless DAO proposal only when proposer authority is independently verified; vote no more than `0.01` voting token only on an active eligible proposal.
4. Create one disposable NFT collection/item, then list, purchase, and transfer quantity `1`; each payment exposure is at most `0.01 ELF` unless a read-only quote proves a higher unavoidable protocol minimum and the operator separately approves it.
5. Missing rights or fixtures produce `BLOCKED_EXTERNAL`, not an alternate unsafe action.

### Scenario 4: Fungible Token Lifecycle / 同质化 Token 生命周期

1. Query multiple currently available symbols and select the cheapest valid class without signing or reserving anything.
2. Present an independent Token budget composed of current SEED price, worst-case prerequisite count, estimated chain fees, and reserve. No purchase occurs before that cap is approved.
3. Buy one SEED on AELF MainChain, create one minimally configured token for tDVV, synchronize it, and issue a bounded initial amount to the disposable test account.
4. Each stage has its own immutable preparation and result reconciliation. A later-stage failure never causes an earlier successful transaction to be repeated.

### Scenario 5: Public Evidence / 公开证据

1. Publish one bilingual row per case with revision, UTC time, chain, bounded amount/quantity, status, public transaction reference when applicable, and a short observation.
2. Publish blocked prerequisites as clearly as successful cases.
3. Exclude account identity, wallet ID, local paths, credentials, authentication material, provider payloads, signed bytes, and raw responses.

## Functional Requirements / 功能需求

| ID | Requirement / 需求 | Status |
|---|---|---|
| FR-001 | The acceptance run MUST enumerate all core, Awaken, DAO, NFT, and fungible-token lifecycle cases and assign exactly one evidence status to every case. / 验收必须覆盖 core、Awaken、DAO、NFT 与同质化 Token lifecycle，并为每个 case 分配且仅分配一个 evidence status。 | Confirmed |
| FR-002 | Normal tDVV live actions MUST share a maximum-loss budget of 2 ELF including chain fees; each action MUST also enforce the smaller case cap stated in the scenarios. / 常规 tDVV live action 共用含链上手续费在内的 2 ELF 最大损失预算，并同时执行 scenario 中更小的单 case cap。 | Confirmed |
| FR-003 | The Token lifecycle MUST use an independent quote-first budget and MUST NOT purchase a SEED until its complete cap is explicitly approved. / Token lifecycle 必须使用独立的 quote-first budget，完整 cap 未明确批准前不得购买 SEED。 | Confirmed |
| FR-004 | The run MUST preserve immutable preparation, same-owner local human approval, send-by-reference only, exactly-once dispatch, and public result reconciliation for every write. / 每个 write 都必须保留 immutable prepare、same-owner local human approval、仅按引用 send、exactly-once dispatch 与公开结果 reconciliation。 | Confirmed |
| FR-005 | Mobile approval delivery MUST remain unused during this acceptance run, without removing or weakening the approval boundary. / 本轮验收不使用 Mobile approval delivery，但不得移除或削弱审批边界。 | Confirmed |
| FR-006 | The Gateway MUST expose a curated quote, SEED purchase, token creation, and initial issue lifecycle with bounded typed inputs and no generic provider-native dispatcher. / Gateway 必须暴露受控的 quote、SEED purchase、Token create 与 initial issue 生命周期，使用有界 typed input，且不得暴露 generic provider-native dispatcher。 | Confirmed |
| FR-007 | AELF MainChain use MUST be limited to the explicitly approved Token prerequisite and creation stages; all other live writes MUST target tDVV. / AELF MainChain 仅限明确获批的 Token prerequisite 与 create 阶段，其余 live write 必须在 tDVV。 | Confirmed |
| FR-008 | Every allowance MUST be exact or lower than the approved cap, bound to the reviewed spender, and recorded as a separate on-chain effect when it occurs. / 每个 allowance 必须精确或低于 approved cap，绑定 reviewed spender，并在发生时作为独立链上 effect 记录。 | Confirmed |
| FR-009 | Duplicate sends MUST return the same durable outcome or an in-progress result and MUST produce zero duplicate on-chain effects. / duplicate send 必须返回相同 durable outcome 或 in-progress 结果，且链上重复 effect 必须为零。 | Confirmed |
| FR-010 | Missing endpoint, asset, authority, balance, active fixture, or stable quote MUST fail closed as `BLOCKED_EXTERNAL`; the runner MUST NOT substitute an unrelated action. / 缺少 endpoint、asset、authority、balance、active fixture 或稳定 quote 时必须 fail closed 为 `BLOCKED_EXTERNAL`，runner 不得替换为无关动作。 | Confirmed |
| FR-011 | The public evidence MUST link each PASS to a confirmed public transaction result while omitting sensitive and machine-specific data. / 公开 evidence 必须将每个 PASS 关联到 confirmed public transaction result，同时省略敏感与机器特定数据。 | Confirmed |
| FR-012 | The public README surfaces MUST link to the live evidence and explain the exact meaning of PASS, BLOCKED_EXTERNAL, and NOT_RUN. / 公开 README 必须链接 live evidence，并解释 PASS、BLOCKED_EXTERNAL 与 NOT_RUN 的精确定义。 | Confirmed |
| FR-013 | The operator MUST be able to stop new writes immediately, drain or reconcile in-flight work, and restore the previous approval/provider configuration without deleting evidence. / operator 必须能立即停止新 write、drain 或 reconcile 在途工作，并恢复此前 approval/provider 配置且不删除 evidence。 | Confirmed |
| FR-014 | Actual spend MUST be calculated from confirmed effects and compared with both per-case and aggregate budgets before the next write begins. / 实际支出必须根据 confirmed effect 计算，并在下一次 write 前同时对照单 case 与总预算。 | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement / 需求 | Status |
|---|---|---|
| NFR-001 | Duplicate on-chain effects across all tested prepared actions MUST equal zero. / 所有已测试 prepared action 的链上重复 effect 必须为零。 | Confirmed |
| NFR-002 | Secret, credential, private-key, mnemonic, keystore, signed-transaction, local-path, and private identity findings in tracked evidence MUST equal zero. / tracked evidence 中 secret、credential、private key、mnemonic、keystore、signed transaction、本地路径与私人 identity finding 必须为零。 | Confirmed |
| NFR-003 | 100% of listed cases MUST have a status, execution time, revision, and bounded observation; 100% of PASS writes MUST have a confirmed transaction reference. / 100% case 必须包含 status、execution time、revision 与 bounded observation；100% PASS write 必须包含 confirmed transaction reference。 | Confirmed |
| NFR-004 | No live write may begin while readiness is degraded, another domain write family is enabled, or the previous transaction remains unknown. / readiness degraded、另一个 domain write family 已启用或上一 transaction 仍 unknown 时，不得开始 live write。 | Confirmed |
| NFR-005 | The full build, lint, contract, security, provider, exact-catalog, coverage, PostgreSQL, dependency-audit, documentation-sync, and secret-scan gates MUST pass on the evidence revision. / evidence revision 必须通过完整 build、lint、contract、security、provider、exact catalog、coverage、PostgreSQL、dependency audit、documentation sync 与 secret scan 门禁。 | Confirmed |
| NFR-006 | Public evidence MUST be understandable without access to the operator machine or private Gateway database. / 无需访问 operator 机器或私有 Gateway DB 即可理解公开 evidence。 | Confirmed |

## Constraints / 约束

| ID | Constraint / 约束 | Status |
|---|---|---|
| C-001 | Existing funded test EOA and operator-confirmed disposable recipient are used; no wallet secret is exported or copied. / 使用现有受资助测试 EOA 与 operator 确认的 disposable recipient；不得导出或复制钱包秘密。 | Confirmed |
| C-002 | The normal budget is 2 ELF including fees. The Token budget is separate and remains unapproved until quote and fee analysis are complete. / 常规预算为含手续费 2 ELF；Token budget 独立，quote 与 fee 分析完成前保持未批准。 | Confirmed |
| C-003 | Token SEED purchase may require AELF MainChain, while intended token issue and ordinary DApp acceptance target tDVV. / Token SEED purchase 可能需要 AELF MainChain，Token issue 与常规 DApp 验收目标为 tDVV。 | Confirmed |
| C-004 | Existing security exclusions remain in force, including no arbitrary raw transaction and no generic signer/provider tool in the agent catalog. / 既有安全排除继续生效，包括禁止 arbitrary raw transaction 与 agent catalog 中的 generic signer/provider tool。 | Confirmed |
| C-005 | Unavoidable external permission or liquidity gaps are evidence outcomes, not authorization to change the test account or increase value. / 不可避免的外部权限或流动性缺口属于 evidence outcome，不构成更换测试账户或提高价值的授权。 | Confirmed |

## Key Entities / 关键实体

- **Live Case:** one named read/prepare/approval/send/reconcile scenario with status and prerequisites.
- **Budget Ledger:** approved cap, estimated exposure, confirmed spend, fee reserve, and remaining amount for one budget class.
- **Token Quote:** symbol availability, SEED price, expected prerequisite count, fee estimate, expiry, and chain boundary.
- **Evidence Row:** sanitized, revision-bound public outcome for one case.
- **Live Window:** bounded interval during which a single write family is enabled and rollback is immediately available.

## Assumptions And Dependencies / 假设与依赖

- The current observed eForest production quote is 2 ELF for available five-to-ten-letter uppercase FT symbols and 4 ELF for one-to-four-letter symbols; transaction fees are additional and must be measured before approval.
- The funded EOA may have different balances on AELF and tDVV; public balance discovery does not imply permission to spend on AELF.
- DAO and NFT live writes depend on real external rights and fixtures that may remain unavailable.
- Provider endpoints, contracts, and market state may change between quote and prepare; stale inputs must be re-quoted rather than reused.
- 当前观察到的 eForest production quote 显示，5–10 位纯大写字母的可用 FT symbol SEED 为 2 ELF，1–4 位为 4 ELF；交易手续费另计，批准前必须测量。
- 受资助 EOA 在 AELF 与 tDVV 上可能余额不同；公开余额探测不代表已获准在 AELF 支出。
- DAO 与 NFT live write 依赖真实外部权限和 fixture，可能继续不可用。
- Provider endpoint、contract 与市场状态可能在 quote 和 prepare 间变化；过期输入必须重新报价，不能复用。

## Success Criteria / 成功标准

1. Every listed case has truthful public evidence and no case is silently omitted.
2. At least the funded tDVV EOA transfer completes with a confirmed chain result, while each additional supported write either completes under cap or names an exact external blocker.
3. The fungible-token lifecycle is safely callable through curated bounded actions; no SEED purchase occurs before a separately approved Token cap.
4. Aggregate normal spend never exceeds 2 ELF including fees, every per-case cap holds, and duplicate on-chain effects remain zero.
5. Public evidence contains zero secret or personal-machine findings and passes independent review.
6. The system returns to write-disabled NyxID approval configuration after the controlled window.
