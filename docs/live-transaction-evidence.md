# Live Transaction Evidence / Live 交易证据

Revision / 修订：`1925ebb2e498e7fac6f2b0e3b7e0e616caf78481`

Generated at / 生成时间：`2026-08-07T11:21:35.210Z`

## Status Contract / 状态契约

- PASS / 通过：write cases require a confirmed public-chain result; read-only cases require a verified observation. / write case 必须有公链确认结果；只读 case 必须有已验证观察。
- BLOCKED_EXTERNAL / 外部阻塞：a required endpoint, asset, authority, balance, fixture, liquidity, stable quote, or current Token approval is unavailable. / 缺少必要的外部前置条件。
- NOT_RUN / 未执行：no live-chain success is claimed. Automated, dry-run, mock, and provider submission results are not PASS. / 不声称 live-chain 成功；自动化、dry-run、mock 与 provider submitted 均不属于 PASS。

| Case | Revision | UTC | Chain | Bounded value / quantity | Status | Transaction reference | Observation / 观察 | Prerequisite / 前置条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CORE-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:00:01.255Z | tDVV | 0.001 ELF | PASS | 70b663f5f650adf103098e27761d49449202448e237065ecc8bc885b112fe6a1 | Confirmed on public chain. / 已在公链确认。 Budget class: NORMAL. / 预算类别：NORMAL。 | — |
| CORE-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required live fixture is unavailable. / 缺少所需 live fixture。 |
| AWAKEN-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| DAO-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| DAO-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| NFT-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| NFT-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| NFT-03 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| NFT-04 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| NFT-05 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Required public endpoint is unavailable. / 所需公共 endpoint 不可用。 |
| TOKEN-01 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | AELF | — | PASS | — | Read-only result verified. / 已验证只读结果。 Budget class: TOKEN. / 预算类别：TOKEN。 | — |
| TOKEN-02 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | AELF | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Required bounded balance is unavailable. / 缺少所需有界余额。 |
| TOKEN-03 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | AELF | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Required disposable asset is unavailable. / 缺少所需可丢弃资产。 |
| TOKEN-04 | 1925ebb2e498e7fac6f2b0e3b7e0e616caf78481 | 2026-08-07T11:21:35.210Z | tDVV | — | BLOCKED_EXTERNAL | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Required live fixture is unavailable. / 缺少所需 live fixture。 |
