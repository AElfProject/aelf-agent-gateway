# Live Transaction Acceptance Report / Live 交易验收报告

## 1. Decision / 结论

**English**

Mission 12 completed a controlled, read-only live acceptance window for revision
`1925ebb2e498e7fac6f2b0e3b7e0e616caf78481`. The release gates passed, the public
nodes and selected provider read paths were reachable, and one current Token quote
observation was verified. No write window was opened because the required balance,
fixtures, authorities, contract roles, or current Token spending approval were
not all available inside the fixed safety envelope.

**中文**

Mission 12 已针对 revision
`1925ebb2e498e7fac6f2b0e3b7e0e616caf78481` 完成受控只读 live 验收。完整发布门禁通过，
公链节点与选定 provider 只读路径可访问，并验证了一次当前 Token quote。由于固定安全边界内所需的
余额、fixture、权限、合约角色或本轮 Token 支出授权并不完整，本轮没有打开 write window。

This report claims **zero live writes and zero Token spend**. / 本报告声明 **live write 为零，Token 支出为零**。

## 2. Run Identity / 运行标识

| Field / 字段 | Sanitized value / 脱敏值 |
| --- | --- |
| Candidate revision / 候选 revision | `1925ebb2e498e7fac6f2b0e3b7e0e616caf78481` |
| Catalog / 接口目录 | exact 72 operation IDs |
| Case catalog / Case 目录 | 14 closed cases |
| Observation time / 观察时间 | `2026-08-06T20:43:54.000Z` |
| Intended normal chain / 普通目标链 | `tDVV` |
| Token prerequisite chain / Token 前置链 | `AELF` |
| Approval baseline / 审批基线 | `NYXID` |
| Execution mode / 执行模式 | read-only preflight |
| Mobile approval / Mobile 审批 | not invoked / 未调用 |

The private ledger remains outside Git as an owner-only regular file with exact mode
`0600`. Its location and contents are not included in this report.

Private ledger 位于 Git 之外，是权限精确为 `0600` 的 owner-only 普通文件；本报告不包含其位置与原始内容。

## 3. Safety Envelope / 安全边界

| Control / 控制项 | Result / 结果 |
| --- | --- |
| Normal aggregate cap / 普通总上限 | `2 ELF`, including fees / 含手续费 |
| Normal confirmed spend / 普通已确认支出 | `0 ELF` |
| Normal reservations / 普通预留 | `0 ELF` |
| Per normal case cap / 普通单 case 上限 | `0.01 ELF`, including fees / 含手续费 |
| Token budget / Token 预算 | `UNAPPROVED` |
| Token confirmed spend / Token 已确认支出 | `0 ELF` |
| Unknown dispatches / 未知 dispatch | `0` |
| Duplicate on-chain effects / 重复链上 effect | `0` observed |

No historical balance, quote, approval, or earlier operator message was treated as
current write approval.

历史余额、quote、approval 或之前的 operator 消息均未被视为本轮 write 授权。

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

Zero write families were enabled because preflight never reached a safe GO decision.
No prepare, approval, signing, dispatch, or broadcast operation executed. During
safe-close verification, one synthetic send-route probe was rejected by the write-mode
guard with `WRITES_DISABLED` before intent, dispatch, signing, or broadcast handling.

由于 preflight 未达到安全 GO 条件，启用的 write family 数量始终为零；没有执行 prepare、approval、
signing、dispatch 或 broadcast。Safe-close 验证期间，一个 synthetic send-route probe 在进入
intent、dispatch、signing 或 broadcast 处理前即被 write-mode guard 以 `WRITES_DISABLED` 拒绝。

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

## 7. Read-Only Discovery / 只读发现

| Area / 范围 | Sanitized observation / 脱敏观察 |
| --- | --- |
| AELF public node | chain status reachable |
| tDVV public node | chain status and wallet balance reachable |
| Wallet balance | below the bounded transfer plus conservative fee envelope |
| Awaken | tiny non-zero routes observed repeatedly; exact allowance mode verified |
| TomorrowDAO | endpoints and contract roles verified; reusable authority fixture absent |
| eForest NFT | read endpoints reachable; disposable collection/item/buyer fixture absent |
| eForest configuration | NFT and Token API base expectations conflict in one combined runtime |
| Token quote | four uppercase FT candidates observed available at `2 ELF` each |

The Token quote was a short-lived read observation only. Its local acceptance TTL was
60 seconds. Fee estimate and reserve were not completed, so the quote did not produce
a complete Token cap and did not authorize a SEED purchase.

Token quote 仅为短期只读观察，本地验收 TTL 为 60 秒。由于 fee estimate 与 reserve 未完成，该 quote
没有形成完整 Token cap，也没有授权购买 SEED。

## 8. Case Outcomes / Case 结果

| Case | Chain | Status | Bounded reason / 有界原因 |
| --- | --- | --- | --- |
| `CORE-01` | tDVV | `BLOCKED_EXTERNAL` | funded balance does not cover the catalog transfer plus conservative fee envelope |
| `CORE-02` | tDVV | `BLOCKED_EXTERNAL` | no reviewed harmless allowlisted contract fixture |
| `AWAKEN-01` | tDVV | `BLOCKED_EXTERNAL` | bounded balance and fee envelope are incomplete |
| `DAO-01` | tDVV | `BLOCKED_EXTERNAL` | proposer authority and harmless target fixture are absent |
| `DAO-02` | tDVV | `BLOCKED_EXTERNAL` | active eligible proposal and voter authority are absent |
| `NFT-01` | tDVV | `BLOCKED_EXTERNAL` | disposable collection creation fixture is absent |
| `NFT-02` | tDVV | `BLOCKED_EXTERNAL` | disposable collection and creator fixture are absent |
| `NFT-03` | tDVV | `BLOCKED_EXTERNAL` | owned disposable NFT asset is absent |
| `NFT-04` | tDVV | `BLOCKED_EXTERNAL` | active listing and independent buyer fixture are absent |
| `NFT-05` | tDVV | `BLOCKED_EXTERNAL` | owned disposable NFT asset is absent |
| `TOKEN-01` | AELF | `PASS` | current quote verified read-only; zero spend |
| `TOKEN-02` | AELF | `BLOCKED_EXTERNAL` | current run-bound complete Token cap is unapproved |
| `TOKEN-03` | AELF | `BLOCKED_EXTERNAL` | current Token cap and confirmed SEED prerequisite are absent |
| `TOKEN-04` | tDVV | `BLOCKED_EXTERNAL` | current Token cap and confirmed create/sync prerequisite are absent |

No blocked case was replaced with another account, fixture, contract, higher amount,
or guessed parameter.

任何 blocked case 都没有被替换为其他账户、fixture、contract、更高金额或猜测参数。

## 9. Public Evidence / 公开证据

The machine-readable and bilingual evidence files were generated from the private
ledger through the strict allowlist sanitizer:

- `docs/live-transaction-evidence.json`
- `docs/live-transaction-evidence.md`

Both projections contain exactly 14 rows and the same revision, UTC time, chain,
status, observation, and prerequisite semantics. The only PASS is read-only and
therefore has no transaction reference. There are no write PASS rows.

Schema validation, sanitizer projection parity, the public-content boundary, and an
explicit scan of all three WP08 artifacts passed with zero findings.

两个 projection 都包含精确 14 行，并保持相同的 revision、UTC time、chain、status、observation 与
prerequisite 语义。唯一 PASS 是只读 case，因此没有 transaction reference；不存在 write PASS。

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
| Normal spend / 普通支出 | `0 ELF` |
| Token spend / Token 支出 | `0 ELF` |

The service remains safe for read-only use. It is not evidence that every provider
write workflow is production-ready: DAO and NFT fixtures are still missing, the
eForest combined base-URL contract requires remediation, the normal fee/case-cap
envelope cannot currently authorize a positive-value transfer, and the Token budget
requires a fresh quote plus a new explicit numeric approval.

服务仍可安全用于只读能力，但这不代表所有 provider write workflow 已具备生产条件：DAO 与 NFT fixture
仍缺失，eForest 联合 base-URL contract 需要修复，当前普通 fee/case-cap 边界不能授权正数 transfer，
Token budget 也仍需要 fresh quote 与新的显式 numeric approval。

## 11. Reopen Conditions / 重新开启条件

A future write window may be considered only after all of the following are true:

1. A newly funded disposable wallet covers value and a conservative fee reserve.
2. The transfer fee estimator and the `0.01 ELF` case cap admit a positive amount.
3. A harmless allowlisted contract fixture is independently reviewed.
4. DAO proposer/voter rights and an active eligible proposal are independently verified.
5. Disposable NFT creator, owner, buyer, collection, item, and listing fixtures exist.
6. The eForest NFT/Token base-URL contract is separated or otherwise resolved.
7. A fresh Token quote, worst-case fees, reserve, and explicit numeric Token cap are reviewed for the new run.
8. The complete release gate and runtime doctors pass again on the exact new revision.
9. The human operator approves the exact next immutable preparation at that time.

未来 write window 只有在以上条件全部满足并重新获得当时的 exact human approval 后才能开启；
本报告及历史对话均不构成后续 transaction 授权。
