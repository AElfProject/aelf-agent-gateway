# Mission Specification: DApp Live Reader Recovery

## Background / 背景

Gateway 的 canonical live catalog 包含 14 个 case。Mission 16 的最新 no-Mobile、read-only observation 得到 `1 PASS / 3 BLOCKED_EXTERNAL / 10 NOT_RUN`：`TOKEN-01` 已由真实 AELF SEED quote 验证；`CORE-02`、`DAO-01` 与 `TOKEN-04` 有 typed facts 支持的外部 prerequisite；`CORE-01` 因已有 confirmed effect 未重放；其余 `AWAKEN-01`、`DAO-02`、`NFT-01..05`、`TOKEN-02` 与 `TOKEN-03` 因 Gateway reader、provider contract、normalization 或 production composition 无法形成可信 typed facts，被如实记录为 `NOT_RUN/GATE_DEFECT`。

独立 skill repositories 已包含 Awaken、TomorrowDAO、eForest 与 Token lifecycle 的可运行调用方式，并在各自受控测试中通过。它们证明了请求结构、字段语义与候选业务流程，但其中 unit/mock/dry-run/skip 结果不能直接充当 Gateway live PASS。当前缺口是把已验证的上游调用契约以 curated read-only adapter、严格 normalization、chain/contract/identity/freshness guards 和 production-shaped tests 接入 Gateway，再以当前公共 provider 与链上状态重新判定 14 个 case。

## Goal / 目标

消除 9 个已知 production `GATE_DEFECT`，使全部 14 个 case 在一次 exact-14 no-Mobile read-only preflight 中都由真实 typed facts 得到可信终态。随后只对满足所有 gate 的普通 tDVV case，按单 case 与总预算上限执行一次小额、same-owner `LOCAL` approval 路径，并发布可公开核验的 txId/AelfScan reference；MainChain Token purchase/create 只完成 reader、cap 计算与执行准备，不在没有独立 Token 预算确认时广播。

## Non-Goals / 非目标

- 不把独立 skill repo 的 unit、mock、simulate、dry-run、skipped 或允许失败分支结果记为 Gateway live PASS。
- 不通过静态 fixture、case identity、默认 false/zero fact 或捕获异常后猜测 prerequisite 来消除 `GATE_DEFECT`。
- 不重复执行已有 confirmed `CORE-01` effect。
- 不在普通 case 上使用 AELF MainChain；普通 write 仅限 tDVV。
- 不把普通 2 ELF aggregate budget 用于 `TOKEN-02`/`TOKEN-03`，也不在缺少独立、完整、当前 Token cap 决策时购买 SEED 或创建 Token。
- 不发送 Mobile approval，不要求 operator 点击本地 UI；但不绕过 immutable preview、same-owner durable `LOCAL` approval、prepareId-only send 或 public reconciliation。
- 不公开 private key、credential、JWT、signed transaction、provider raw payload、private ledger、stack trace 或本机路径。
- 不执行 remote push，也不直接合并到 `main`。

## Actors And Core Scenario / 角色与核心场景

**Primary actor:** 持有测试钱包并运行 Gateway live acceptance catalog 的 operator。

**Trigger:** operator 要求先修通全部 case 的 Gateway 调用路径，再执行无需 Mobile approval 的安全小额验证。

**Desired outcome:** exact-14 preflight 对每个 case 给出由当前 typed facts 支持的 `READY`、`BLOCKED_EXTERNAL` 或已有 effect 的 non-replay terminal state；9 个已知 reader defect 不再出现。READY 的 tDVV case 可以进入 bounded execution，缺少真实链上 prerequisite 的 case 在 prepare 前停止并给出精确行动项。

**Primary invariant:** reader recovery 只能提升观测能力，不能放宽 write authority。未通过 chain、contract、identity、freshness、rights、asset、balance、allowance、quantity、fee 与 budget 任一 gate 的 case，不得 prepare、approve、sign 或 broadcast。

## Domain Language / 领域语言

- **Provider-contract fixture:** 从锁定版本独立 skill repo 的 production request/response contract 提炼出的 Gateway 测试 fixture；只保存结构与非敏感示例，不保存 credential 或 raw live payload。
- **Typed fact:** 经过 bounded schema、chain、contract、identity、freshness 和 domain normalization 后可供 readiness evaluator 使用的闭集数据。
- **Reader recovery:** 修复 curated import、URL/request composition、response normalization、timeout 或 production binding，使 reader 能产生 typed facts；不代表 case 已经 READY。
- **Exact-14 preflight:** 在 writes disabled、所有 domain flags=false、Token budget `UNAPPROVED` 的 posture 下，按 canonical order 对 14 个 case 各形成一个终态的只读运行。
- **No-Mobile execution:** 不投递 Mobile request，以 operator 已授权的小额边界创建 same-owner `LOCAL` approval record，send 仍只接受 immutable `prepareId`。
- **Token cap:** 与当前 MainChain quote、余额、allowance、SEED purchase、Token create、fee/reserve、tDVV sync/initial issue 全流程绑定的独立最大暴露额。

## User Scenarios And Acceptance / 用户场景与验收

### Scenario 1: Recover Awaken Readiness

1. Gateway 使用锁定 Awaken skill contract 读取 tDVV pair、route/quote、liquidity、钱包 balance 与 allowance。
2. 请求参数、chain identity、contract addresses、token direction、amount、deadline/freshness 和返回 identity 全部一致。
3. 完整 typed facts 进入 `evaluateAwakenSwap()`；可用 route 产生 `READY`，真实缺失项产生对应 `BLOCKED_EXTERNAL`，transport/schema/composition failure 仍为 `GATE_DEFECT`。

### Scenario 2: Recover TomorrowDAO Readiness

1. Gateway 以 bounded page 读取 proposal list，并按 exact proposal identity 读取 detail、proposal status、voter/proposer context、balance 与 allowance。
2. `DAO-02` 只能选择当前 active、可投票、chain/contract 一致的 proposal；不得把任意历史 proposal 当作 fixture。
3. `DAO-01` 与 `DAO-02` 共享经过审查的 contract/method identity，但分别验证 proposer authority 与 voter authority。

### Scenario 3: Recover eForest NFT Readiness

1. Gateway 读取 collection、item、market/listing、price quote、ownership、buyer/seller balance/allowance 与当前 CMS contract set。
2. `NFT-01` 使用未占用、符合链上规则的 disposable symbol；`NFT-02..05` 使用 identity 一致且 ownership/listing/recipient state 可复核的 fixture。
3. Collection create、item create、listing/purchase 与 transfer 的 facts 分开建模，不通过一个通用 false/zero object 代替缺失字段。

### Scenario 4: Recover MainChain Token Prerequisite Reads

1. `TOKEN-02` 从 AELF MainChain 读取当前可用 SEED quote、钱包 ELF balance/reserve、allowance 与完整 purchase cap。
2. `TOKEN-03` 读取已购买 SEED ownership、creator authority、symbol availability、Token contract identity、create fee/cap 与可执行状态。
3. `TOKEN-04` 读取 MainChain create confirmation 与 tDVV sync/initial-issue state；不得从 quote 或 symbol existence 推断 create/sync 已完成。
4. Read-only preflight 可判定 prerequisite，但在 operator 确认独立 Token cap 前，不创建 approval、prepare、signing 或 broadcast。

### Scenario 5: Exact-14 Read-Only Preflight

1. Runner 从 write-disabled、所有 domain flags=false、Token budget `UNAPPROVED` 的 safe posture 启动。
2. Runner 按 canonical order 完成 exactly 14 个唯一 case，reader error 不影响后续 case。
3. 9 个目标 case 不再产生 `GATE_DEFECT`；每个非 READY 结果都能追溯到本次成功 typed evaluation 的一个具体 prerequisite。
4. 本阶段 Mobile、prepare、approval、signing、send、broadcast、replacement 与 effect counters 全部为零。

### Scenario 6: Execute Ready tDVV Cases

1. 每个执行前重新读取 typed facts，确认 observation 未过期且仍为 READY。
2. 普通 case worst-case exposure 含 fee 不超过 `0.01 ELF`，普通累计 exposure 含 confirmed/reserved value 与 fee 不超过 `2 ELF`。
3. Gateway 仅启用当前 domain，生成 immutable preview，持久化 same-owner `LOCAL` approval，并以 `prepareId` 执行一次 signing/broadcast。
4. 只有 public reconciliation 确认 exactly one expected effect 后才发布 PASS、txId 与 AElfScan reference；pending/ambiguous/failed 不猜测重发。
5. 每个 case 结束后恢复 writes disabled、所有 domain flags=false，且后续 case 不继承 approval。

## Functional Requirements / 功能需求

| ID | Requirement | Status |
|---|---|---|
| FR-001 | Gateway MUST encode the locked upstream Awaken, TomorrowDAO, eForest and Token production request/response contracts as reviewed, non-secret provider-contract fixtures with source repo/tag/test traceability. | Confirmed |
| FR-002 | `AWAKEN-01` MUST execute curated tDVV pair, quote/route, liquidity, wallet balance and allowance reads and feed identity-consistent facts to the existing evaluator. | Confirmed |
| FR-003 | `DAO-02` MUST execute bounded proposal list/detail/context reads, require exact proposal identity and active eligibility, and read current voter authority, balance and allowance. | Confirmed |
| FR-004 | `NFT-01..05` MUST execute distinct collection, item, listing/market, quote, ownership, recipient, balance, allowance and contract-set reads required by each existing evaluator. | Confirmed |
| FR-005 | `TOKEN-02` and `TOKEN-03` MUST execute current AELF MainChain quote, funding/reserve, allowance, SEED ownership, authority, symbol, Token contract and fee/cap reads without creating spend authorization. | Confirmed |
| FR-006 | `TOKEN-04` MUST derive create/sync/initial-issue readiness only from confirmed MainChain and tDVV state reads; quote availability alone MUST NOT satisfy the gate. | Confirmed |
| FR-007 | Production composition MUST bind all 14 case readers to real curated Gateway/provider routes with bounded timeout and strict payload normalization; no targeted case may return a static unavailable/false/zero fact. | Confirmed |
| FR-008 | A reader/composition/schema/timeout failure MUST remain `NOT_RUN/GATE_DEFECT`; only successful typed evaluation may return `READY` or one explicit `BLOCKED_EXTERNAL` prerequisite. | Confirmed |
| FR-009 | One no-Mobile, read-only production preflight MUST publish exactly 14 canonical rows and MUST contain zero `GATE_DEFECT` for the nine targeted cases. | Confirmed |
| FR-010 | Each READY ordinary tDVV case MAY execute only after fresh revalidation, immutable prepare, same-owner durable `LOCAL` approval, prepareId-only send and exactly-once public reconciliation. | Confirmed |
| FR-011 | Confirmed live writes MUST publish allowlisted test wallet identity, case/chain/amount or quantity, txId, AElfScan URL and exactly-one effect while excluding all signing and provider-private material. | Confirmed |
| FR-012 | `TOKEN-02`/`TOKEN-03` execution MUST remain disabled until a separate current complete Token cap is calculated and explicitly confirmed; normal 2 ELF budget MUST NOT authorize it. | Confirmed |
| FR-013 | Existing `CORE-01` confirmed evidence MUST not be replayed; existing truthful `CORE-02`, `DAO-01`, `TOKEN-01` and `TOKEN-04` outcomes MUST be revalidated rather than overwritten by fixtures. | Confirmed |
| FR-014 | Operator evidence MUST list every remaining external prerequisite and distinguish it from implementation defects, transaction failures and deliberate non-replay outcomes. | Confirmed |

## Non-Functional Requirements / 非功能需求

| ID | Requirement | Status |
|---|---|---|
| NFR-001 | Provider calls MUST use bounded pages of at most 20 items, a timeout of at most 15 seconds, no unbounded retry, and O(14) catalog traversal. | Confirmed |
| NFR-002 | Production-shaped tests MUST be deletion-sensitive for every upstream read export, URL/request field and normalization branch used by the nine targeted cases. | Confirmed |
| NFR-003 | 100% of malformed, oversized, nested-shape drift, identity mismatch, stale quote, contract drift and missing fixture tests MUST fail closed before any write-capable action. | Confirmed |
| NFR-004 | Exact-14 preflight MUST produce 14 unique canonical rows with JSON/Markdown parity and zero Mobile, prepare, approval, signing, send, broadcast, replacement or effect. | Confirmed |
| NFR-005 | Ordinary execution MUST cap each case at `0.01 ELF` including fee and aggregate exposure at `2 ELF`; Token exposure is independent and defaults to `UNAPPROVED`. | Confirmed |
| NFR-006 | Duplicate send, timeout, restart and ambiguous reconciliation tests MUST prove at most one signing, one broadcast and one expected effect per intent. | Confirmed |
| NFR-007 | Full, focused, contract, architectural, typecheck, build, security, docs, dependency, secret, parity and diff-ownership gates MUST introduce zero failures. | Confirmed |
| NFR-008 | Tracked code, fixtures, logs, docs and evidence MUST contain zero private key, credential, JWT, signed transaction, provider raw payload, private ledger path, personal path or stack trace. | Confirmed |
| NFR-009 | Candidate configuration MUST begin and end with `GATEWAY_WRITE_MODE=disabled` and all domain write flags false; isolated execution enables only one domain for one current intent. | Confirmed |

## Constraints / 约束

| ID | Constraint | Status |
|---|---|---|
| C-001 | Implementation follows RED -> GREEN -> REFACTOR with production-boundary and evaluator tests added before reader changes. | Confirmed |
| C-002 | Only curated read exports are imported from independent skills; generic dispatch, signer, wallet context, write exports and raw provider objects remain forbidden. | Confirmed |
| C-003 | Exact package versions remain pinned; provider-contract fixtures record the audited repo tag and cannot silently follow upstream latest. | Confirmed |
| C-004 | Existing public API, status enum, immutable prepare, same-owner approval, prepareId-only send, exactly-once worker and public reconciliation contracts remain backward compatible. | Confirmed |
| C-005 | Ordinary writes are tDVV-only and use the approved test wallet; no Mobile approval is sent or awaited. | Confirmed |
| C-006 | `CORE-01` is evidence-only in this mission and cannot be replayed merely to make the current run green. | Confirmed |
| C-007 | `TOKEN-02`/`TOKEN-03` MainChain reads are in scope; their writes require a separately confirmed current Token cap and are not implied by this mission approval. | Confirmed |
| C-008 | Public evidence may expose the approved test wallet address, txId and AElfScan link, but remains a strict positive allowlist. | Confirmed |
| C-009 | No remote push or merge to `main` occurs without separate operator authorization. | Confirmed |

## Assumptions And Dependencies / 假设与依赖

- Locked independent skill repo versions remain the contract source: `aelf-node v0.1.3`, `aelfscan v0.2.2`, `Awaken v1.2.4`, `eForest v0.4.3`, `Portkey CA v2.3.0`, `Portkey EOA v1.2.6` and `TomorrowDAO v0.2.0`.
- Public provider and chain state can drift. Production-shaped fixtures prove Gateway compatibility; the live preflight at execution time is authoritative for READY or blocker status.
- The test wallet address and confirmed transaction references may be public, while secrets and signed material remain private.
- Existing tDVV funding is sufficient only for bounded ordinary cases. The exact MainChain Token cap is unknown until recovered readers obtain a fresh quote and fee/reserve facts.
- A remaining typed external prerequisite is a valid outcome of this mission; a remaining targeted `GATE_DEFECT` is not.

## Success Criteria / 成功标准

1. `AWAKEN-01`、`DAO-02`、`NFT-01..05`、`TOKEN-02` 与 `TOKEN-03` 的 production readers 均由真实 curated calls 和 strict normalization 支撑，删除任一关键调用或 identity guard 会使 focused test 失败。
2. 一次 fresh no-Mobile exact-14 read-only preflight 产生 14 个 canonical terminal rows，9 个目标 case 的 `GATE_DEFECT` 数量为零，且所有 `BLOCKED_EXTERNAL` 均来自同次成功 typed evaluation。
3. Read-only 阶段产生零 Mobile、prepare、approval、signing、send、broadcast、replacement 与 effect，Token budget 保持 `UNAPPROVED`。
4. 每个 READY ordinary tDVV case 在 fresh revalidation 后以单 case不超过 `0.01 ELF`、aggregate 不超过 `2 ELF` 执行；每个 confirmed write 只有一个 effect、一个 txId 和一个可访问 AElfScan reference。
5. `CORE-01` 不重放；非 READY case 在 prepare 前停止；任何 ambiguous transaction 不自动重发。
6. MainChain Token reader 能给出完整、当前、独立的 maximum exposure proposal；在 operator 明确确认该 cap 前，`TOKEN-02`/`TOKEN-03` 保持零 prepare/sign/broadcast。
7. 全部 repository quality/security/privacy gates 通过，run 结束时 writes disabled、所有 domain flags=false、无 Mobile delivery。
