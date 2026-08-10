# Mission Specification: Production Live Case Readiness

## Background / 背景

现有 14 个 live acceptance cases 中，只有 `CORE-01` 与只读的 `TOKEN-01` 留有 `PASS` 证据，其余 12 个 case 被记录为 `BLOCKED_EXTERNAL`。2026-08-10 的重新核对证明，部分 blocker 已经失真：Awaken production API 当前能返回 tDVV `ELF/USDT` pair 与 0.001 ELF route；TomorrowDAO production API 当前能返回 tDVV proposal 列表与 pending proposal；eForest production API 当前能返回可用 FT symbol 的 2 ELF SEED 报价及 CMS 合约配置。真正缺口位于 Gateway typed provider runtime、provider response normalization、NFT fixture contract 与 production live-runner composition，不能继续统一描述为“public endpoint unavailable”。

## Goal / 目标

让 operator 能对全部 14 个 case 运行真实、typed、fresh、可复现的 no-Mobile readiness gate，并得到二选一的可信结果：满足当前链、权限、资产、预算与合约前置条件的 case 可以进入受控执行；不满足的 case 必须给出具体、可验证的外部 prerequisite。对于通过全部 gate 的普通 case，允许在 tDVV 上按既定小额预算完成 `prepare -> LOCAL approval record -> send -> public reconciliation`，无需 operator 再点击 Mobile 或本地 UI。

## Non-Goals / 非目标

- 不购买 MainChain SEED，不创建 AELF MainChain Token，不执行 `TOKEN-02` 或 `TOKEN-03`。
- 不因 production SEED 报价存在而推断 MainChain 资金授权、Token budget 或 purchase permission。
- 不为满足 DAO/NFT prerequisite 虚构 proposer、voter、collection、item、listing、owner、buyer 或 disposable asset。
- 不引入 generic provider dispatcher，不把 write/signing exports 带入 read-only provider runtime。
- 不弱化 immutable prepare、same-owner approval、one-effect dispatch、public reconciliation 或 fail-closed 约束。
- 不执行 remote push，也不直接合并到 `main`。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** 持有测试钱包并运行 live acceptance catalog 的 Gateway operator。  
**Trigger:** operator 要求依次验证 `CORE-01`、`CORE-02`、`AWAKEN-01`、`DAO-01`、`DAO-02`、`NFT-01..05`、`TOKEN-01..04` 的 no-Mobile 路径。  
**Desired outcome:** 每个 case 从当前 typed evidence 得到 `READY` 或具体 `BLOCKED_EXTERNAL`；任何 provider/composition defect 必须作为产品缺口修复或明确记录，不能伪装成 endpoint/fixture 缺失；满足 gate 的 tDVV case 在预算内产生一次可公开核对的 effect。  
**Primary invariant:** 未通过 typed freshness、chain、contract、rights、asset、balance、allowance、budget 任一 gate 的 case 不得 prepare；provider raw payload、credential、signed transaction 与私有 ledger 信息不得进入公开 evidence。

## Domain Language / 领域语言

- **Typed readiness:** 通过 Gateway 已审查的 provider adapter 与 domain projection 获得的有界结果，不是 raw HTTP 200、SDK 任意对象或手工解释。
- **Provider defect:** public dependency 可达，但 Gateway bundle、normalization、URL composition 或 typed mapping 无法产生既定 projection 的代码缺口。
- **External prerequisite:** Gateway 控制范围外且可具体命名的资金、权限、资产、active proposal、disposable recipient 或 provider state。
- **No-Mobile path:** 不发送 Mobile approval；operator 的既有小额授权通过 same-owner `LOCAL` approval record 落地，仍保留 immutable preview 与 send-only-prepareId contract。
- **Stable fixture:** 可在执行前重新读取、identity 明确、rights/asset state 可验证且不会依赖私密 provider payload 的 production object。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Curated Provider Reads Work End To End

1. Operator 运行 Awaken、TomorrowDAO 与 eForest 的 bounded production reads。
2. Gateway 实际加载并调用 curated read exports，而不是只验证 bundle 可 import。
3. Awaken 返回匹配 tDVV `ELF/USDT` 的 pair 与 0.001 ELF quote；TomorrowDAO 返回 bounded proposal page 与匹配 identity 的 detail；eForest 返回当前 available FT SEED quote。
4. 任一 malformed、oversized、nested-shape drift 或 unavailable response 通过 typed safe error fail closed。

### Scenario 2: All Fourteen Cases Receive Truthful Gates

1. Operator 从 durable safe posture 启动 read-only preflight。
2. Runner 依固定顺序重新检查每个 case 的 endpoint、typed provider fact、chain state、rights、asset、balance、allowance、contract 与 budget prerequisite。
3. 不再使用“除 `CORE-01` 外全部 unavailable”的 generic gate，也不把可复现的 provider defect发布成 external blocker。
4. 每个 case 终止为可追溯 `PASS`、具体 `BLOCKED_EXTERNAL` 或因 operator 主动停止而 `NOT_RUN`。

### Scenario 3: Bounded tDVV Execution Without Mobile UI

1. 一个普通 tDVV case 的全部 typed gate 为 ready，且其 worst-case value、allowance 与 fee 均落入 cap。
2. Gateway 只启用该 domain，生成 immutable preview，并根据 operator 已给出的本轮小额授权持久化 same-owner `LOCAL` approval record；不发送 Mobile request，也不要求额外 UI click。
3. Send 仅接收 `prepareId`，一次 signing/broadcast 产生最多一个预期 effect。
4. Public-node reconciliation 确认后才发布 txId/AelfScan reference；失败、pending 或 ambiguous result 不得猜测性重发。

### Scenario 4: Missing Rights Or Assets Remain Blocked

1. DAO case 缺少 proposer/voter authority，或 NFT case 缺少 owned collection/item/active listing。
2. Runner 在 prepare 前返回精确 prerequisite，例如 `PROPOSER_AUTHORITY`、`ACTIVE_PROPOSAL`、`OWNED_ITEM` 或 `ACTIVE_LISTING`。
3. 该 case 产生零 approval、零 signing、零 broadcast、零 chain effect，且后续 case 不继承其 authorization。

### Scenario 5: MainChain Token Boundary

1. `TOKEN-01` 读取 production available FT symbol 的 fresh 2 ELF SEED quote，Token budget 保持 `UNAPPROVED`。
2. `TOKEN-02` 与 `TOKEN-03` 因本 mission 不包含 MainChain funding/authorization 而在 prepare 前具体阻塞。
3. `TOKEN-04` 只有在未来存在已确认 Token create/sync state 时才可重新评估；本 mission 不借用报价或 tDVV 余额绕过 MainChain prerequisite。

## Functional Requirements / 功能需求

| ID | Requirement | Status |
|---|---|---|
| FR-001 | Gateway MUST execute the Awaken curated production read runtime and return typed tDVV pair and 0.001 ELF quote facts for the reviewed `ELF/USDT` route. / Awaken 必须实际调用 curated runtime，而不是仅 import bundle。 | Confirmed |
| FR-002 | Gateway MUST normalize bounded TomorrowDAO proposal pages and nested proposal-detail responses into identity-matching typed projections; oversized pages and mismatched identities MUST fail closed. / TomorrowDAO list/detail 必须有界且 identity 一致。 | Confirmed |
| FR-003 | Gateway MUST return a current typed eForest FT SEED quote from the production quote endpoint and MUST preserve price, symbol, expiry, and exact contract-set binding without exposing raw provider payload. / `TOKEN-01` 必须可真实复现。 | Confirmed |
| FR-004 | Gateway MUST compose eForest NFT URLs and request prerequisites explicitly; missing address/symbol/fixture inputs MUST produce a specific prerequisite instead of a generic endpoint failure. / NFT read contract 必须区分 API defect 与 fixture 缺失。 | Confirmed |
| FR-005 | Production live composition MUST provide a typed `readCaseGate` for every one of the 14 catalog cases and MUST remove the generic non-`CORE-01` unavailable fallback. / 14 个 case 均需独立 typed gate。 | Confirmed |
| FR-006 | `TOKEN-01` MUST consume the typed fresh quote through production live composition, record a read-only verification, and leave Token spend authorization `UNAPPROVED`. | Confirmed |
| FR-007 | Every write-class case gate MUST verify current chain, exact contracts, rights, disposable fixture, balance, allowance, bounded value/quantity, worst-case fee, and one-domain posture before prepare. | Confirmed |
| FR-008 | A ready normal case MUST execute only on tDVV through immutable prepare, same-owner `LOCAL` approval record, send-by-prepareId, and public-node reconciliation; no Mobile delivery is permitted. | Confirmed |
| FR-009 | Each blocked case MUST publish one specific bounded prerequisite and MUST perform zero prepare, approval creation, signing, broadcast, or replacement transaction. | Confirmed |
| FR-010 | Public evidence MUST retain case ID, chain, bounded amount/quantity, status, effect count, txId/AelfScan reference when confirmed, and bounded prerequisite while excluding provider raw payload and credentials. | Confirmed |
| FR-011 | `TOKEN-02` and `TOKEN-03` MUST remain blocked before prepare until a separate current MainChain funding and complete Token-cap decision exists; this mission MUST NOT create that authorization. | Confirmed |
| FR-012 | Operator documentation MUST show the current case matrix, distinguish provider defects from external prerequisites, and state the exact next action for every non-PASS case. | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement | Status |
|---|---|---|
| NFR-001 | All 14 catalog cases MUST receive exactly one terminal readiness outcome in 100% of completed runs, with zero generic `unavailableTypedCaseFact` outcomes. | Confirmed |
| NFR-002 | Curated provider runtime tests MUST call every production read export used by FR-001 through FR-004 under the supported Node runtime and detect import-only false positives. | Confirmed |
| NFR-003 | External read requests MUST use bounded pages of at most 20 items, complete within 15 seconds per provider call, and preserve existing circuit-breaker limits. | Confirmed |
| NFR-004 | 100% of malformed, oversized, nested-shape drift, identity-mismatch, stale-quote, contract-drift, and missing-fixture cases MUST fail before prepare and return zero partial typed effect. | Confirmed |
| NFR-005 | Normal live exposure MUST remain at most 0.01 ELF per case and at most 2 ELF aggregate including confirmed and reserved fee/value; Token spending is excluded from this aggregate and remains unapproved. | Confirmed |
| NFR-006 | Automated verification MUST send zero Mobile requests and must leave candidate startup posture at `GATEWAY_WRITE_MODE=disabled` with all domain write flags false after every run. | Confirmed |
| NFR-007 | Focused, full, contract, architectural, typecheck, build, security, docs, dependency, and secret gates MUST have zero newly introduced failures. | Confirmed |
| NFR-008 | Tracked code, fixtures, logs, docs, evidence, and mission artifacts MUST have zero private-key, credential, JWT, signed-transaction, provider-raw-payload, private-ledger-path, or personal-path findings. | Confirmed |
| NFR-009 | A confirmed live write MUST expose exactly one expected effect and one public transaction identity; duplicate send validation MUST show zero second signing or broadcast. | Confirmed |

## Constraints / 约束

| ID | Constraint | Status |
|---|---|---|
| C-001 | Implementation follows RED -> GREEN -> REFACTOR and adds deletion-sensitive black-box tests at provider and live-runner boundaries before production changes. | Confirmed |
| C-002 | Provider integration remains limited to curated read methods; generic skill dispatch, signer, wallet context, write exports, and raw provider objects remain forbidden. | Confirmed |
| C-003 | No normal-budget case may execute on AELF; tDVV remains the only normal write chain. | Confirmed |
| C-004 | The operator is not required to click Mobile or local UI, but every write still requires an immutable same-owner `LOCAL` approval record before send. | Confirmed |
| C-005 | `TOKEN-02` and `TOKEN-03` MainChain writes are outside mission scope even though current quote discovery is allowed. | Confirmed |
| C-006 | Existing public routes, operation IDs, redaction rules, one-effect worker contract, and transaction reconciliation semantics remain backward compatible unless the mission explicitly documents a versioned change. | Confirmed |
| C-007 | Candidate service configuration is not durably enabled for writes; any isolated live window enables one domain only and must restore all flags to false. | Confirmed |
| C-008 | No remote push or merge to `main` occurs without separate operator authorization. | Confirmed |

## Key Entities / 关键实体

- **Live Case Gate:** 某一 catalog case 的 typed prerequisite snapshot 与 terminal readiness outcome。
- **Provider Read Fact:** 由 curated adapter 归一化的 pair、quote、proposal、collection、item、listing 或 contract-set observation。
- **Stable Fixture:** 与 chain、identity、rights、asset state 和 expiry 绑定的可重新读取对象。
- **Local Approval Record:** 与 intent owner、immutable preview、expiry 与 provider `LOCAL` 绑定的 durable decision evidence。
- **Public Live Evidence:** 只包含 allowlisted case/result/transaction reference 的发布产物。

## Assumptions And Dependencies / 假设与依赖

- Awaken production tDVV `ELF/USDT` pair 与 route、TomorrowDAO tDVV proposal API、eForest production SEED quote/CMS 在执行时仍可读取；发生漂移时必须重新取证。
- 当前测试钱包地址与 confirmed txId 可以公开，但 key、JWT、signed transaction、provider payload 与私有 ledger 仍不可公开。
- 测试钱包已有的 tDVV ELF 只支持小额 normal case；本 mission 不推断其 DAO authority、NFT ownership 或 MainChain funding。
- `CORE-01` 已确认事实保持不变；本 mission 不重复执行已经 confirmed 的 effect。
- Mission 15 以 Mission 14 branch 为 merge target，保留 transaction reconciliation hardening 后再扩展 live composition。

## Success Criteria / 成功标准

1. 全部 14 个 case 在一次完整 no-Mobile preflight 中 100% 获得具体 terminal outcome，generic endpoint/typed-fact blocker 数量为零。
2. Awaken pair+quote、TomorrowDAO bounded list+detail 与 eForest available FT quote 的 production-shaped typed tests 全部通过，且任一实际 read export 不可执行时测试必定失败。
3. 所有 ready tDVV case 都在单 case ≤0.01 ELF、aggregate ≤2 ELF 下完成 exactly-one effect reconciliation；无 ready fixture 的 case 在 prepare 前零 effect 阻塞。
4. `TOKEN-01` 以零 spend 通过；`TOKEN-02`/`TOKEN-03` 不发生 MainChain prepare/sign/broadcast；`TOKEN-04` 不绕过 create/sync prerequisite。
5. Public evidence 对 confirmed writes 提供可访问 txId/AelfScan reference，并对所有 rows 保持零 secret/private payload finding。
6. 完整质量门禁通过，candidate 在结束时恢复 `write-disabled`、所有 domain write flags=false、无 Mobile delivery。
