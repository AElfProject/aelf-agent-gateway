# Live Transaction Evidence / Live 交易证据

Revision / 修订：`626117e5b510a18be3691b4cb2b70235566332ac`

Generated at / 生成时间：`2026-08-10T19:57:08.041Z`

## Status Contract / 状态契约

- PASS / 通过：write cases require a confirmed public-chain result; read-only cases require a verified observation. / write case 必须有公链确认结果；只读 case 必须有已验证观察。
- BLOCKED_EXTERNAL / 外部阻塞：a required endpoint, asset, authority, balance, fixture, liquidity, stable quote, or current Token approval is unavailable. / 缺少必要的外部前置条件。
- NOT_RUN / 未执行：no live-chain success is claimed. Automated, dry-run, mock, and provider submission results are not PASS. / 不声称 live-chain 成功；自动化、dry-run、mock 与 provider submitted 均不属于 PASS。

| Case | Revision | UTC | Chain | Bounded value / quantity | Status | Effect count | Transaction reference | Verified read | Observation / 观察 | Prerequisite / 前置条件 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CORE-01 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-07T11:00:01.255Z | tDVV | 0.001 ELF | PASS | 1 | 70b663f5f650adf103098e27761d49449202448e237065ecc8bc885b112fe6a1 | — | Confirmed on public chain. / 已在公链确认。 Budget class: NORMAL. / 预算类别：NORMAL。 | — |
| CORE-02 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:56:50.662Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Configure the reviewed harmless contract and method before retrying. |
| AWAKEN-01 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:56:53.719Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one fresh exact tDVV swap route with the reviewed contracts, bounded liquidity, balance, and exact allowance before retrying. |
| DAO-01 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:56:55.174Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Configure the reviewed harmless contract and method before retrying. |
| DAO-02 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:56:57.586Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one exact active reviewed DAO proposal and current voter authority before retrying. |
| NFT-01 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:56:59.404Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one unused uppercase disposable NFT symbol and current creator authority before retrying. |
| NFT-02 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:01.130Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one currently owned reviewed NFT collection and item with current creator authority before retrying. |
| NFT-03 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:02.066Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one currently owned reviewed NFT item, the exact reviewed market, and bounded listing terms before retrying. |
| NFT-04 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:04.208Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one exact active reviewed NFT listing with current buyer funding and the bounded payment allowance before retrying. |
| NFT-05 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:05.181Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: NORMAL. / 预算类别：NORMAL。 | Provide one currently owned reviewed NFT item and one reviewed disposable recipient before retrying. |
| TOKEN-01 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:06.185Z | AELF | — | PASS | 0 | — | TOKEN_SEED_QUOTE: NYXQA AVAILABLE at 2 ELF | Read-only result verified. / 已验证只读结果。 Budget class: TOKEN. / 预算类别：TOKEN。 Verified TOKEN_SEED_QUOTE: NYXQA AVAILABLE at 2 ELF; effect count: 0. | — |
| TOKEN-02 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:06.598Z | AELF | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Provide current AELF MainChain funding and a separate current run-bound Token cap approval; do not prepare before both are confirmed. |
| TOKEN-03 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:07.004Z | AELF | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Confirm the exact purchased SEED, current creator authority, reviewed Token configuration, and exact contracts; do not prepare before all are confirmed. |
| TOKEN-04 | 626117e5b510a18be3691b4cb2b70235566332ac | 2026-08-10T19:57:08.027Z | tDVV | — | BLOCKED_EXTERNAL | — | — | — | Blocked by an external prerequisite. / 受外部前置条件阻塞。 Budget class: TOKEN. / 预算类别：TOKEN。 | Confirm the exact Token create/sync state on tDVV, current issue authority, reviewed recipient, and bounded issue amount before retrying. |
