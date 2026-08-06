# NyxID Mobile Approval Live Checklist / NyxID Mobile Approval 现场验收清单

**Scope / 范围**: one operator-approved private Mission 11 candidate on tDVV only. Mainnet writes and multi-host sharing of one human profile are forbidden. / 仅限一个 operator 批准的 private Mission 11 candidate 与 tDVV；禁止 mainnet write，禁止多 host 共享同一 human profile。

**Status vocabulary / 状态词汇**: `PASS`, `FAIL`, `BLOCKED_EXTERNAL`, `NOT_RUN`. File existence, configuration, screenshots, or unit tests alone never make a live row `PASS`. / 文件存在、配置、截图或 unit test 不能单独让 live row 变成 `PASS`。

## Evidence Sanitization / Evidence 脱敏

Record only: committed candidate revision, UTC observation time, test class, status, bounded result, HTTP status class, redacted Trace correlation, signer call count, broadcaster call count, and optionally an operator-approved public tDVV transaction ID. / 只记录 committed candidate revision、UTC observation time、test class、status、bounded result、HTTP status class、脱敏 Trace correlation、signer/broadcaster call count，以及可选的 operator-approved public tDVV transaction ID。

Never record raw request/response JSON, owner/approval/prepare/external-request IDs, wallet or recipient addresses, profile/home paths, DSNs, tokens, Authorization headers, device metadata, memos, provider payloads/projections, signatures, or signed bytes. Keep those values in operator-controlled runtime/audit systems only. / 禁止记录 raw request/response JSON、owner/approval/prepare/external-request ID、wallet/recipient address、profile/home path、DSN、token、Authorization header、device metadata、memo、provider payload/projection、signature 或 signed bytes；这些值只能保留在 operator 控制的 runtime/audit system。

## Stop Conditions / 立即停止条件

- Any target is mainnet, chain identity is uncertain, or amount differs from exactly `0.01 ELF` on tDVV.
- The private candidate revision, rollback funds, disposable EOA wallet, approved recipient, real Postgres, or explicit live-write window is not operator-approved.
- Doctor is not `ready`/exit `0`, or any provider/profile/session/owner/Push/worker/poller/catalog/ambiguity check is not `PASS`.
- Mobile projection omits or contradicts operation, chain, bounded amount/recipient evidence, fee/risk, expiry, or payload hash.
- Any unknown status, expiry, owner mismatch, provider outage/protocol error, duplicate correlation, `AMBIGUOUS`, secret exposure, signer call before verified approval, or unexplained broadcaster effect appears.
- Runtime endpoint belongs to an older/different candidate. Never treat another service on the expected port as Mission 11 evidence.

- Target 为 mainnet、chain identity 不确定，或 amount 不是 tDVV 上精确的 `0.01 ELF`。
- Private candidate revision、rollback funds、disposable EOA wallet、approved recipient、real Postgres 或 explicit live-write window 未获 operator 批准。
- Doctor 不是 `ready`/exit `0`，或 provider/profile/session/owner/Push/worker/poller/catalog/ambiguity 任一 check 不是 `PASS`。
- Mobile projection 缺少或错误显示 operation、chain、bounded amount/recipient evidence、fee/risk、expiry、payload hash。
- 出现 unknown status、expiry、owner mismatch、provider outage/protocol error、duplicate correlation、`AMBIGUOUS`、secret exposure、verified approval 前 signer call 或无法解释的 broadcaster effect。
- Runtime endpoint 属于旧/其他 candidate；不得把预期端口上的其他服务当作 Mission 11 evidence。

## Preflight / 前置检查

| Check | Required observation | Current status | Stop/remediation |
| --- | --- | --- | --- |
| Private candidate | Exact committed Mission 11 revision running on private/loopback endpoint with writes disabled | `PASS` | Stop if the revision or private routing changes; do not reuse an older service |
| Dedicated profile safety | Owner-only directory; four required regular non-symlink token/metadata files; directory `0700`, files `0600` or stricter | `PASS` | Recreate/repair with the same process owner; never copy contents |
| Human session | Same-account CLI current-user succeeds and access session is refreshable | `PASS` | Interactive re-login; never inject raw token aliases |
| Owner match | Verified Gateway caller owner equals dedicated profile current user | `PASS` | Stop writes and correct the identity/profile binding |
| Push readiness | Push enabled and bounded registered-device count is positive | `PASS` | Same-account Mobile setup; do not bypass required Push |
| Runtime worker | Candidate readiness reports approval delivery worker ready | `PASS` | Re-run after restart or routing change |
| Runtime poller | Candidate readiness reports poller ready and fresh | `PASS` | Re-run after restart or routing change |
| Catalog coverage | Candidate readiness reports exactly 65 required operation IDs | `PASS` | Re-run the catalog gate on the actual candidate after any deployment change |
| Ambiguity | Candidate readiness reports zero ambiguous deliveries | `PASS` | Quarantine/review if nonzero; never guess a correlation |
| Real Postgres | Candidate and required acceptance/recovery gates use operator-approved real Postgres | `PASS` | Re-run after storage/config changes; never record the connection value |
| Disposable tDVV EOA | Funded, operator-owned, loss-bounded wallet plus fee/rollback funds | `BLOCKED_EXTERNAL` | Fund and approve a disposable tDVV wallet; no mainnet substitute |
| Approved recipient | Operator-approved tDVV recipient and exact `0.01 ELF` cap | `BLOCKED_EXTERNAL` | Approve out of band; never record the address |
| Live-write window | Explicit operator authorization covers approve, deny, duplicate-send, and restart drill | `BLOCKED_EXTERNAL` | Obtain bounded authorization before enabling writes |

## Read-Only Doctor / 只读 Doctor

1. Keep `GATEWAY_WRITE_MODE=disabled`.
2. For an authenticated proxy/edge, configure the exact `NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL`; its path must end in `/admin/operator-readiness`. Use legacy `NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL` only for a compatible root edge or direct loopback development. Set exactly one, never both.
   For hosted routing, construct or copy the exact URL from the approved service slug route. Do not blindly use a service-list UUID template; the observed template returned `404` while the verified slug-based exact route succeeded.
3. Inject target-edge bearer `NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN` from local secret management without printing it; a hosted Nyx proxy uses its short-lived caller token. A direct JWT/trusted-header Gateway cannot authenticate the doctor from this bearer alone; use an edge that injects verified Gateway identity/delegation. The doctor itself never reads those JWTs.
4. Reject a source with non-loopback HTTP, credentials, query, fragment, redirect, braces/template syntax, control characters, a wrong exact suffix, or a non-root legacy path. Keep timeout within `1000..10000` ms.
5. Run `pnpm doctor:nyxid-approval`. The command may read the dedicated profile and issue bounded GETs only; it must not prepare, decide, sign, broadcast, or mutate storage.
6. Require all nine checks to `PASS`, overall `ready`, exit `0`. A missing runtime endpoint produces four `RUNTIME_READINESS_UNAVAILABLE` failures and remains `BLOCKED_EXTERNAL`.
7. Store only a bounded summary and redacted Trace correlation in [live evidence](nyxid-mobile-approval-live-evidence.md).

1. 保持 `GATEWAY_WRITE_MODE=disabled`。
2. Authenticated proxy/edge 使用 exact `NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL`，其 path 必须以 `/admin/operator-readiness` 结尾。Legacy `NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL` 只用于兼容的 root edge 或 direct loopback development；两个变量只能设置一个。
   Hosted routing 应从已批准的 service slug route 构造或复制 exact URL。不要盲用 service-list UUID template；已观察的 template 返回 `404`，而验证过的 slug-based exact route 成功。
3. 从 local secret management 注入 target-edge bearer `NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN`，不得输出；hosted Nyx proxy 使用其短期 caller token。Direct JWT/trusted-header Gateway 无法只凭该 bearer 验证 doctor；必须由 edge 注入 Gateway 要求的 verified identity/delegation，doctor 本身不读取这些 JWT。
4. 遇到非 loopback HTTP、credential、query、fragment、redirect、brace/template syntax、control character、错误 exact suffix 或非 root legacy path 必须拒绝；timeout 保持在 `1000..10000` ms。
5. 运行 `pnpm doctor:nyxid-approval`。该命令只能读取专用 profile 与执行 bounded GET；不得 prepare、decide、sign、broadcast 或修改 storage。
6. 九项 check 必须全部 `PASS`，overall 为 `ready`、exit `0`。缺少 runtime endpoint 会产生四项 `RUNTIME_READINESS_UNAVAILABLE`，状态保持 `BLOCKED_EXTERNAL`。
7. 只把 bounded summary 与脱敏 Trace correlation 写入 [live evidence](nyxid-mobile-approval-live-evidence.md)。

## Controlled Scenarios / 受控场景

| Scenario | Procedure | Required proof | Current status |
| --- | --- | --- | --- |
| Mobile approve + send | Prepare exactly `0.01 ELF` tDVV EOA transfer; compare operation/chain/amount/bounded recipient evidence/fee-risk/expiry/payload hash; approve in Mobile; send only original `prepareId` once | Success/public in-progress class; exactly one signer and at most one broadcaster effect; optional approved public tDVV tx ID | `BLOCKED_EXTERNAL` |
| Expiry fail-closed | Prepare an exact `0.01 ELF` tDVV EOA transfer, allow it to expire without a Mobile decision, then send only the original `prepareId` | Stable `APPROVAL_EXPIRED`; no tx result, dispatch claim, signer call, or broadcaster effect | `PASS` |
| Duplicate send | Repeat send with the same original `prepareId` | Same public result or `202 SEND_IN_PROGRESS`; zero additional signer/broadcaster effect | `BLOCKED_EXTERNAL` |
| Mobile deny | Prepare a second controlled request; verify projection; deny in Mobile; attempt send | Stable terminal denial; signer `0`, broadcaster `0` | `BLOCKED_EXTERNAL` |
| Restart recovery | Restart during the approved delivery/correlation window without making a replacement intent | Unique owner + original correlation is recovered; multiple matches stay quarantined; no duplicate signer/broadcast | `BLOCKED_EXTERNAL` |

Do not manufacture ambiguity against shared or production data. Unknown, expired, unavailable, owner-mismatched, or ambiguous cases must contain no successful signer/broadcaster evidence. / 不得在 shared/production data 上人为制造 ambiguity。Unknown、expired、unavailable、owner mismatch 或 ambiguous case 不能包含任何成功 signer/broadcaster evidence。

## Containment And Rollback / 事故控制与回滚

1. Disable writes and stop new prepares immediately on any stop condition.
2. Drain safe delivery leases and durable dispatch claims; quarantine uncertainty and preserve DB/audit/Trace/encrypted-journal evidence.
3. Stop delivery/poller/signer workers and the Gateway. Never create a replacement intent to guess status.
4. Preserve the dedicated profile and expand-only rows. Never reinterpret a Nyx-bound approval as local.
5. Restart the prior binary only in explicit `local` plus read-only/disabled-write mode; never run it concurrently after Nyx-bound rows exist.
6. Restore controlled writes only after doctor/readiness and operator authorization are green again.

1. 任何 stop condition 出现时立即 disable writes 并停止新 prepare。
2. Drain 安全的 delivery lease 与 durable dispatch claim；quarantine uncertainty，并保留 DB/audit/Trace/encrypted-journal evidence。
3. 停止 delivery/poller/signer worker 与 Gateway；不得创建 replacement intent 猜测状态。
4. 保留专用 profile 与 expand-only row；不得把 Nyx-bound approval 重解释为 local。
5. Prior binary 只能以显式 `local` + read-only/disabled-write mode 重启；存在 Nyx-bound row 后禁止并发运行。
6. Doctor/readiness 与 operator authorization 全部恢复 green 后，才可重新开启 controlled writes。
