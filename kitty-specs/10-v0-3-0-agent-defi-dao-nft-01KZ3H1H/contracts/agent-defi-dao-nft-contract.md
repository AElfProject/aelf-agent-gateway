# v0.3.0 Agent DeFi, DAO, and NFT Contract / v0.3.0 Agent DeFi、DAO 与 NFT 契约

This mission adds 27 curated operations to the existing 38-operation Gateway catalog. The resulting NyxID catalog is exactly 65 operations and does not expose provider-native generic dispatch, arbitrary contract arguments, private-key APIs, or independent unlimited token approval.

本 mission 在原有 38 个 Gateway operation 基础上新增 27 个 curated operation。最终 NyxID catalog 固定为 65 个 operation，不暴露 provider-native generic dispatch、任意 contract argument、private-key API 或独立的 unlimited token approval。

## Runtime Contract / 运行时契约

- Awaken provides typed quote, pair, position, and exact-input swap prepare/send operations.
- TomorrowDAO provides typed proposal reads plus proposal-create and vote prepare/send operations.
- eForest provides typed NFT reads plus collection create, item create, list, buy, and transfer prepare/send operations.
- Every write is owner-scoped and follows `prepare -> approval -> send`.
- Every send request body is exactly `{ "prepareId": "..." }`.
- Allowance changes are exact or policy-capped prerequisite intents bound to one target operation.
- Prepared provider snapshots, contract targets, ABI inputs, prices, deadlines, and payload hashes are immutable at send time.

- Awaken 提供 typed quote、pair、position，以及 exact-input swap prepare/send。
- TomorrowDAO 提供 typed proposal read，以及 proposal-create 和 vote prepare/send。
- eForest 提供 typed NFT read，以及 collection create、item create、list、buy 和 transfer prepare/send。
- 每个 write 都按 owner 隔离，并遵循 `prepare -> approval -> send`。
- 每个 send request body 只能是 `{ "prepareId": "..." }`。
- Allowance change 必须是与单一目标操作绑定的 exact 或 policy-capped prerequisite intent。
- Prepare 时绑定的 provider snapshot、contract target、ABI input、price、deadline 与 payload hash 在 send 时不可变。

## Safety Contract / 安全契约

- Gateway routes never call provider helpers that combine signing and broadcasting.
- All supported writes reuse the durable dispatch claim, encrypted worker journal, and deterministic transaction ID path.
- Missing or degraded worker readiness can never report a domain send as ready.
- AELF mainnet writes are disabled by default and require explicit per-domain configuration.
- Private keys, mnemonics, wallet passwords, keystores, bearer credentials, provider credentials, and raw signed transactions remain outside public API, Gateway storage, logs, audit exports, and evidence.
- Live evidence uses only `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN`; unavailable DAO/NFT rights or fixtures are never fabricated.

- Gateway route 不调用同时完成 sign 与 broadcast 的 provider helper。
- 所有支持的 write 复用 durable dispatch claim、encrypted worker journal 与 deterministic transaction ID 流程。
- Worker 缺失或 degraded 时，任何 domain send 都不能报告 ready。
- AELF mainnet write 默认关闭，必须逐 domain 显式配置。
- Private key、mnemonic、wallet password、keystore、bearer credential、provider credential 与 raw signed transaction 不进入 public API、Gateway storage、log、audit export 或 evidence。
- Live evidence 只使用 `PASS`、`BLOCKED_EXTERNAL` 与 `NOT_RUN`；不得伪造不可用的 DAO/NFT 权限或 fixture。

## Acceptance Evidence / 验收证据

The authoritative evidence is `docs/v0.3.0-agent-capabilities-live-evidence.md`. The reviewed release gate completed all 18 gates with real PostgreSQL, exact 65-operation documentation, dependency audit, secret scan, coverage, provider contracts, and deterministic migration concurrency checks. No live write was performed without an approved bounded fixture.

权威证据为 `docs/v0.3.0-agent-capabilities-live-evidence.md`。已审查的 release gate 在真实 PostgreSQL 环境下完成全部 18 个 gate，包括 exact 65-operation 文档、dependency audit、secret scan、coverage、provider contract 与 deterministic migration concurrency check。未在缺少获批 bounded fixture 时执行 live write。
