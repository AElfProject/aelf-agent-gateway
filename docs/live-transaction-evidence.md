# Live Transaction Evidence / Live 交易证据

Revision / 修订：`1925ebb2e498e7fac6f2b0e3b7e0e616caf78481`

Generated at / 生成时间：`2026-08-06T20:43:54.000Z`

## Status Contract / 状态契约

- PASS / 通过：write cases require a confirmed public-chain result; read-only cases require a verified observation. / write case 必须有公链确认结果；只读 case 必须有已验证观察。
- BLOCKED_EXTERNAL / 外部阻塞：a required endpoint, asset, authority, balance, fixture, liquidity, stable quote, or current Token approval is unavailable. / 缺少必要的外部前置条件。
- NOT_RUN / 未执行：no live-chain success is claimed. Automated, dry-run, mock, and provider submission results are not PASS. / 不声称 live-chain 成功；自动化、dry-run、mock 与 provider submitted 均不属于 PASS。

| Case | Revision | UTC | Chain | Bounded value / quantity | Status | Transaction reference | Observation / 观察 | Prerequisite / 前置条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CORE-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required bounded balance is unavailable. / 缺少所需有界余额。 |
| CORE-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live fixture is unavailable. / 缺少所需 live fixture。 |
| AWAKEN-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required bounded balance is unavailable. / 缺少所需有界余额。 |
| DAO-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live authority is unavailable. / 缺少所需 live authority。 |
| DAO-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live authority is unavailable. / 缺少所需 live authority。 |
| NFT-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live fixture is unavailable. / 缺少所需 live fixture。 |
| NFT-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live fixture is unavailable. / 缺少所需 live fixture。 |
| NFT-03 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required disposable asset is unavailable. / 缺少所需可丢弃资产。 |
| NFT-04 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live fixture is unavailable. / 缺少所需 live fixture。 |
| NFT-05 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required disposable asset is unavailable. / 缺少所需可丢弃资产。 |
| TOKEN-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | AELF | — | PASS | — | Read-only result verified. / 已验证只读结果。 Budget class: TOKEN. / 预算类别：TOKEN。 | — |
| TOKEN-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | AELF | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Current run-bound Token cap is unapproved. / 当前 run 绑定的 Token cap 未获批准。 |
| TOKEN-03 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | AELF | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Current run-bound Token cap is unapproved. / 当前 run 绑定的 Token cap 未获批准。 |
| TOKEN-04 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-06T20:43:54.000Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Current run-bound Token cap is unapproved. / 当前 run 绑定的 Token cap 未获批准。 |
