# Live Transaction Acceptance Report / Live 交易验收报告

## 1. Decision / 结论

**English**

Mission 12 completed a controlled live acceptance window for revision
`1925ebb2e498e7fac6f2b0e3b7e0e616caf78481`. One bounded tDVV transfer was confirmed
on the public chain, one current production Token quote was verified read-only, and
the other twelve cases were stopped before prepare because their exact external
prerequisites were unavailable.

**中文**

Mission 12 已针对 revision
`1925ebb2e498e7fac6f2b0e3b7e0e616caf78481` 完成受控 live 验收。一个有界 tDVV transfer
已在公链确认，一个 production Token quote 已完成只读验证；其余十二个 case 因 exact external
prerequisite 不可用，在 prepare 前停止。

This report claims **one live write with 0.004175 ELF total confirmed exposure and
zero Token spend**. / 本报告声明 **一笔 live write，已确认总 exposure 为 0.004175 ELF，Token 支出为零**。

## 2. Run Identity / 运行标识

| Field / 字段 | Sanitized value / 脱敏值 |
| --- | --- |
| Candidate revision / 候选 revision | `1925ebb2e498e7fac6f2b0e3b7e0e616caf78481` |
| Catalog / 接口目录 | exact 72 operation IDs |
| Case catalog / Case 目录 | 14 closed cases |
| Observation time / 观察时间 | `2026-08-07T11:21:35.210Z` |
| Intended normal chain / 普通目标链 | `tDVV` |
| Token prerequisite chain / Token 前置链 | `AELF` |
| Approval baseline / 审批基线 | `NYXID` |
| Execution mode / 执行模式 | one bounded write plus read-only/blocker checks |
| Approval interaction / 审批交互 | no Mobile or manual click; one internal `LOCAL` audit decision |

The private ledger remains outside Git as an owner-only regular file with exact mode
`0600`. Its location and contents are not included in this report.

Private ledger 位于 Git 之外，是权限精确为 `0600` 的 owner-only 普通文件；本报告不包含其位置与原始内容。

## 3. Safety Envelope / 安全边界

| Control / 控制项 | Result / 结果 |
| --- | --- |
| Normal aggregate cap / 普通总上限 | `2 ELF`, including fees / 含手续费 |
| Normal confirmed spend / 普通已确认支出 | `0.004175 ELF` (`0.001 ELF` value + `0.003175 ELF` fee) |
| Normal reservations / 普通预留 | `0 ELF` |
| Per normal case cap / 普通单 case 上限 | `0.01 ELF`, including fees / 含手续费 |
| Token budget / Token 预算 | not opened; AELF funding and executable contract set unavailable |
| Token confirmed spend / Token 已确认支出 | `0 ELF` |
| Unknown dispatches / 未知 dispatch | `0` |
| Duplicate on-chain effects / 重复链上 effect | `0` observed |

The delegated operator instruction applied only to the bounded acceptance run. It
did not widen the 2 ELF aggregate cap, the 0.01 ELF per-case cap, or authorize a
MainChain Token purchase without funding and an executable contract set.

本轮 delegated operator instruction 仅适用于有界验收，不扩大 2 ELF aggregate cap、0.01 ELF
单 case cap，也不在缺少 MainChain 资金与可执行 contract set 时授权 Token purchase。

## 4. Opening Configuration / 初始配置

| Setting / 配置 | Opening value / 初始值 |
| --- | --- |
| Global write mode / 全局写模式 | `disabled` |
| Core writes / Core 写入 | disabled |
| Awaken writes / Awaken 写入 | disabled |
| TomorrowDAO writes / TomorrowDAO 写入 | disabled |
| eForest NFT writes / eForest NFT 写入 | disabled |
| Token AELF writes / Token AELF 写入 | disabled |
| Token tDVV writes / Token tDVV 写入 | disabled |
| Approval provider / 审批 provider | `NYXID` |

The run started from the safe configuration above. A temporary isolated CORE-only
window used the Gateway prepare, internal `LOCAL` decision record, send, signer, and
broadcast path for `CORE-01`; duplicate send returned the same transaction reference.
Closeout then restored the safe configuration above. No Mobile request was emitted.

本轮从上述安全配置启动。临时隔离的 CORE-only window 为 `CORE-01` 执行 Gateway prepare、内部
`LOCAL` decision record、send、signer 与 broadcast；duplicate send 返回同一 transaction
reference。收尾后恢复上述安全配置，未发送 Mobile 请求。

## 5. Automated Release Gate / 自动发布门禁

The exact candidate passed the standard `pnpm verify:release` sequence with a fresh,
temporary PostgreSQL 16 instance. All 22 required gates completed successfully.

Exact candidate 使用全新临时 PostgreSQL 16 实例通过标准 `pnpm verify:release`，22 个必需 gate 全部成功。

| Gate group / 门禁组 | Outcome / 结果 |
| --- | --- |
| Build, lint, typecheck, worker build | PASS |
| Full, contract, provider, provider-runtime tests | PASS |
| Security and operations tests | PASS |
| Exact catalog and architecture security | PASS |
| Coverage and sensitive-module thresholds | PASS |
| Real PostgreSQL release tests | PASS |
| Approval load smoke | PASS |
| Domain provider doctor | PASS, read-only/static configuration |
| NyxID approval doctor | PASS, 9/9 checks |
| API docs and completion audit | PASS |
| Dependency audit | PASS |
| Secret scan | PASS, zero findings |

The full suite passed 126 test files with 1,826 tests; three files and 18 tests were
explicitly skipped by their existing environment contracts. A Vitest deprecation
warning remains for one un-awaited assertion and is not represented as a live PASS.

Full suite 通过 126 个 test file、1,826 个 test；另有 3 个 file、18 个 test 按既有环境契约明确 skipped。
一个未 `await` assertion 的 Vitest deprecation warning 仍待后续处理，且不计为 live PASS。

## 6. Runtime Remediation / 运行时修复

During preflight, the generated OpenAPI handler was observed sending a response
without returning the Fastify reply. That could re-enter the error handler after the
catalog body was emitted. The candidate now returns the reply explicitly and includes
a regression test that proves the request does not enter `onError`.

Preflight 期间发现 generated OpenAPI handler 发出响应后没有 return Fastify reply，可能在 catalog body
已经发送后再次进入 error handler。候选版本现已显式 return reply，并增加回归测试证明请求不会进入
`onError`。

This remediation changed no operation ID, response schema, provider contract, budget,
or write policy.

该修复未改变 operation ID、response schema、provider contract、预算或 write policy。

After the confirmed write, the Gateway reconciliation route returned
`AELF_NODE_UNAVAILABLE` for the mined transaction. Direct tDVV RPC independently
reported `MINED` at block `332246938` with one `Transferred` and one
`TransactionFeeCharged` log. The adapter currently expects protobuf bytes in
`Transaction.Params`, while this public node returns JSON text and splits indexed
transfer fields across `Indexed` and `NonIndexed`. This is a recorded reconciliation
defect; it does not change the public-chain transaction result.

Confirmed write 后，Gateway reconciliation route 对该已上链交易返回
`AELF_NODE_UNAVAILABLE`。直接 tDVV RPC 独立确认交易在 block `332246938` 为 `MINED`，包含一个
`Transferred` 与一个 `TransactionFeeCharged` log。当前 adapter 假设
`Transaction.Params` 是 protobuf bytes，但 public node 返回 JSON text，并把 transfer 字段拆分在
`Indexed` 与 `NonIndexed`。这是已记录的 reconciliation 缺陷，不改变公链交易结果。

## 7. Read-Only Discovery / 只读发现

| Area / 范围 | Sanitized observation / 脱敏观察 |
| --- | --- |
| AELF public node | chain status reachable |
| tDVV public node | chain status and wallet balance reachable |
| tDVV balance | `0.013 ELF` after the confirmed transfer and fee |
| AELF MainChain balance | `0 ELF` for the active Gateway owner |
| Contract write | empty reviewed allowlist; no harmless live fixture |
| Awaken | provider and write configuration disabled; endpoint/contracts/liquidity unavailable |
| TomorrowDAO | provider disabled; proposer/voter authority and active proposal unavailable |
| eForest NFT | provider disabled; collection/item/listing/buyer fixtures unavailable |
| Token quote | production symbol `NYXQA`, FT, available at `2 ELF / 1 SEED` |

The Token quote was a current read observation only. The SEED purchase and create
prerequisites execute on AELF MainChain, while initial issue targets tDVV. MainChain
funding, complete contract configuration, fee estimate, and reserve are still missing.

Token quote 仅为当前只读观察。SEED purchase 与 create prerequisite 在 AELF MainChain 执行，
initial issue 目标为 tDVV；当前仍缺 MainChain 资金、完整 contract configuration、fee estimate 与 reserve。

## 8. Case Outcomes / Case 结果

| Case | Chain | Status | Bounded reason / 有界原因 |
| --- | --- | --- | --- |
| `CORE-01` | tDVV | `PASS` | `0.001 ELF` transferred; `0.003175 ELF` fee; [txId / AelfScan](https://explorer.aelf.io/tDVV/tx/70b663f5f650adf103098e27761d49449202448e237065ecc8bc885b112fe6a1) |
| `CORE-02` | tDVV | `BLOCKED_EXTERNAL` | no reviewed harmless allowlisted contract fixture |
| `AWAKEN-01` | tDVV | `BLOCKED_EXTERNAL` | provider endpoint/contracts and bounded liquidity are not configured |
| `DAO-01` | tDVV | `BLOCKED_EXTERNAL` | provider configuration, proposer authority, and harmless target fixture are absent |
| `DAO-02` | tDVV | `BLOCKED_EXTERNAL` | provider configuration, active proposal, and voter authority are absent |
| `NFT-01` | tDVV | `BLOCKED_EXTERNAL` | provider configuration and disposable collection fixture are absent |
| `NFT-02` | tDVV | `BLOCKED_EXTERNAL` | provider configuration and creator/collection fixture are absent |
| `NFT-03` | tDVV | `BLOCKED_EXTERNAL` | provider configuration and owned disposable NFT are absent |
| `NFT-04` | tDVV | `BLOCKED_EXTERNAL` | provider configuration, active listing, and buyer fixture are absent |
| `NFT-05` | tDVV | `BLOCKED_EXTERNAL` | provider configuration and owned disposable NFT are absent |
| `TOKEN-01` | AELF | `PASS` | production `NYXQA` FT quote verified at `2 ELF / 1 SEED`; zero spend |
| `TOKEN-02` | AELF | `BLOCKED_EXTERNAL` | active owner has `0 ELF` on AELF; contracts, fee estimate, and reserve are incomplete |
| `TOKEN-03` | AELF | `BLOCKED_EXTERNAL` | no confirmed SEED prerequisite and complete MainChain contract set |
| `TOKEN-04` | tDVV | `BLOCKED_EXTERNAL` | no confirmed create/sync prerequisite or tDVV Token fixture |

No blocked case was replaced with another account, fixture, contract, higher amount,
or guessed parameter.

任何 blocked case 都没有被替换为其他账户、fixture、contract、更高金额或猜测参数。

## 9. Public Evidence / 公开证据

The machine-readable and bilingual evidence files were generated from the private
ledger through the strict allowlist sanitizer:

- `docs/live-transaction-evidence.json`
- `docs/live-transaction-evidence.md`

Both projections contain exactly 14 rows and the same revision, UTC time, chain,
status, observation, and prerequisite semantics. They contain two PASS rows: one
confirmed write with a public txId and one read-only quote.

Schema validation, sanitizer projection parity, the public-content boundary, and an
explicit scan of all three WP08 artifacts passed with zero findings.

两个 projection 都包含精确 14 行，并保持相同的 revision、UTC time、chain、status、observation 与
prerequisite 语义。共有两个 PASS：一个带公开 txId 的 confirmed write，以及一个只读 quote。

Schema validation、sanitizer projection parity、public-content boundary 与三份 WP08 artifact 的显式扫描
均已通过，finding 为零。

## 10. Closeout / 收尾

| Final control / 最终控制项 | Verified value / 已验证值 |
| --- | --- |
| Global write mode / 全局写模式 | `disabled` |
| Enabled write families / 已启用 write family | `0` |
| Approval provider / 审批 provider | `NYXID` |
| In-flight dispatch / 在途 dispatch | `0` |
| Unknown dispatch / 未知 dispatch | `0` |
| Rollback audit / 回滚审计 | `VERIFIED` |
| Private ledger mode / Private ledger 权限 | `0600` |
| Normal spend / 普通支出 | `0.004175 ELF` |
| Token spend / Token 支出 | `0 ELF` |

The service is back in its read-only posture. CORE transfer is now proven live, but
the reconciliation parser defect remains. Contract write, Awaken, DAO, NFT, and Token
writes still require the exact provider configuration, contract set, authority,
fixtures, liquidity, and funding listed above.

服务已恢复 read-only 姿态。CORE transfer 已获得 live 证明，但 reconciliation parser 缺陷仍待修复。
Contract write、Awaken、DAO、NFT 与 Token write 仍需要上文列出的 exact provider configuration、
contract set、authority、fixture、liquidity 与 funding。

## 11. Reopen Conditions / 重新开启条件

A future write window may be considered only after all of the following are true:

1. Fix and verify the public-node transaction reconciliation parser.
2. Add a reviewed harmless contract allowlist fixture for `CORE-02`.
3. Configure Awaken endpoint/contracts and verify a bounded live route.
4. Configure TomorrowDAO and provide proposer/voter rights plus an active eligible proposal.
5. Configure eForest NFT and provide disposable creator, owner, buyer, collection, item, and listing fixtures.
6. Configure the AELF Token contract set and fund the active AELF address with at least the `2 ELF` quote plus measured MainChain fees and reserve.
7. Complete `TOKEN-02`, then reuse its confirmed SEED for `TOKEN-03`; complete create/sync before `TOKEN-04` on tDVV.
8. Rerun readiness, sanitizer, security, and release gates for the exact execution revision.

后续执行继续沿用本轮 delegated operator instruction 与既定金额边界；任何缺少 exact prerequisite
的 case 仍在 prepare 前停止，不以替代账户、合约、资产或更高金额绕过。
