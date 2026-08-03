# Feature Specification: 10. EOA Agent DeFi, DAO, and NFT Capabilities

**Mission ID**: `01KZ3H1HPTWF7HXCHAE9BAAK2F`  
**Mission Type**: software-dev  
**Status**: Confirmed - ready for research and planning  
**Created**: 2026-08-03  
**Source**: Product-owner request to validate and optimize EOA use of official aelf skills  
**Mission Target Branch**: `codex/10-v0-3-0-agent-defi-dao-nft`  
**PR Merge Target**: `main`  
**Coordination Branch**: `kitty/mission-10-v0-3-0-agent-defi-dao-nft-01KZ3H1H`

## Intent Summary / 意图摘要

本 mission 将现有钱包与通用合约网关扩展为受治理的 aelf agent execution gateway。已通过 NyxID 验证的 EOA owner 可以让 agent 查询 Awaken、TomorrowDAO 和 eForest/NFT 数据，并发起 swap、DAO proposal/vote 以及 NFT create/list/buy/transfer。Gateway 必须保留人工审批、不可变 intent、worker 隔离和 durable dispatch，不得把上游 SDK 的 private-key、generic action 或任意 contract args 接口直接暴露给 agent。

This mission extends the wallet and generic-contract gateway into a governed aelf agent execution gateway. A NyxID-verified EOA owner can query Awaken, TomorrowDAO, and eForest/NFT data and request swaps, DAO proposal/vote operations, and NFT create/list/buy/transfer operations. The Gateway retains human approval, immutable intents, worker isolation, and durable dispatch; upstream private-key, generic-action, and arbitrary-contract-argument surfaces are never exposed to agents.

Primary actor 是由 NyxID `sub` 标识的 EOA owner；trigger 是 agent 调用一个 curated domain operation；desired outcome 是先得到可验证的 quote/simulation/summary，再由 owner 决定是否产生一笔受限链上操作。关键 invariant 是同一 `prepareId` 最多产生一个链上业务副作用，且准备阶段确认的 provider/version、chain、wallet、contract、amount、price bound、deadline 和 payload hash 在 send 时不可变化。

The primary actor is an EOA owner identified by a verified NyxID `sub`. The trigger is a curated domain operation invoked by an agent. The desired outcome is a verifiable quote, simulation, and summary before the owner decides whether one bounded on-chain action may occur. For a given `prepareId`, at most one on-chain business effect may occur, and the provider/version, chain, wallet, contract, amount, price bound, deadline, and payload hash confirmed during prepare are immutable at send time.

## Users and Jobs To Be Done / 用户与任务

| Actor | Job / 任务 | Success Outcome / 成功结果 |
| --- | --- | --- |
| NyxID EOA owner | 委托 agent 参与 DAO、兑换 token、创建或交易 NFT | 每笔 write 都先看到 human-readable summary、成本和边界，再人工审批 |
| NyxID agent | 使用 typed tools 完成查询与受控执行 | 无 private key、raw transaction、任意 method 或 opaque `args` 输入 |
| Operator | 配置 provider、contract allowlist、金额/slippage/期限上限并进行 live 验收 | readiness 能逐项说明 read、prepare、send 是否可用及原因 |
| Reviewer | 证明报价绑定、授权额度、幂等和 secret 边界不会退化 | contract/security/concurrency/failpoint/provider tests 全部通过 |

## Scope / 范围

### Included in the first delivery / 首期纳入

- Awaken read: swap quote、pair 和 EOA liquidity positions。
- Awaken write: exact-input swap；allowance 仅允许作为同一 immutable intent 中的 exact-or-capped prerequisite，不提供独立无限 approve tool。
- TomorrowDAO read: network proposal list/detail、DAO proposal owner context 与 discussion list；只暴露上游已定义的 typed fields。
- TomorrowDAO write: create DAO proposal 和 vote；proposal method 为 exact enum，vote option/amount 有 schema 与 policy bounds。
- eForest/NFT read: collection/item/market detail 与 price quote 的 curated subset。
- eForest/NFT write: create collection、create item、list item、buy now 和 transfer item。
- 所有能力仅针对 EOA；AELF read 可配置，首期 live write gate 使用 tDVV/test fixture。Mainnet write 默认关闭。

### Deferred or excluded / 延后或排除

- Awaken add/remove liquidity、independent approve、exact-output swap、cross-chain swap 和 bridge。
- TomorrowDAO withdraw/execute、network governance、block producer 和 resource trading。
- eForest offer/deal/bid/drop/whitelist/AI/mini-app 和公开 batch buy。Curated buy 内部固定使用单元素 `BatchBuyNow`，仅允许 `quantity=1` 且 NFT `decimals=0`；mined-but-no-fill 必须记录为 `NO_FILL`，不回报为成交成功。
- Generic provider dispatcher、generic `inputJson`、arbitrary contract/method/args、raw transaction、raw signed transaction。
- CA wallet routing、autonomous mainnet execution、mobile approval、hardware wallet 和 MPC。

## Canonical Workflows / 标准流程

### Read and quote / 查询与报价

1. Agent 提交 typed query，Gateway 验证 chain、address、symbol、pagination 和 provider capability。
2. Adapter 使用 pinned provider，并把 provider response 映射为 Gateway-owned schema。
3. Timeout、rate limit、unsupported chain 或 maintenance 返回带 Trace ID 的稳定错误；不得回退到另一条链或未配置 endpoint。

1. The agent submits a typed query; the Gateway validates chain, address, symbols, pagination, and capability readiness.
2. The adapter calls the pinned provider and maps its response into a Gateway-owned schema.
3. Timeout, rate-limit, unsupported-chain, and maintenance failures return stable Trace-ID-bearing errors without falling back to a different chain or unconfigured endpoint.

### Governed domain write / 受治理领域写入

1. `*/prepare` 要求 owner-scoped `idempotencyKey`、EOA wallet、chain 和 typed business fields。
2. Gateway 获取 quote/view/simulation，解析 exact contract method 与 parameters，并应用 amount、slippage、deadline、recipient、collection/DAO allowlist policy。
3. Gateway 在一个 transaction 中持久化 immutable intent、provider snapshot、payload hash 与 approval；响应只返回 human-readable summary 和 public simulation metadata。
4. Owner 决策 approval；过期 quote、deadline 或 provider snapshot 不允许 send，需要重新 prepare。
5. `*/send` 只接受 `prepareId`。Durable dispatch claim 在调用 worker 前完成。
6. Worker 使用本地 EOA wallet 构造、签名并 journal；Gateway 永远不接收 private key 或 raw signed bytes。
7. 重试、并发和进程重启只能恢复或提交同一 dispatch；不能重新解析 route、价格或目标合约。

## Domain Language / 领域语言

| Term | Canonical Meaning / 规范含义 |
| --- | --- |
| Provider snapshot | Prepare 时固定的 provider name/version、endpoint class、contract addresses、quote/simulation digest 和 observed-at/expiry |
| Price bound | Swap 的 `minAmountOut` 或 NFT purchase 的 exact/max payment，send 时不得放宽 |
| Prerequisite approval | 与目标 write 绑定、exact-or-capped 的 token allowance transaction；不是独立 agent tool |
| Domain intent | Gateway-owned typed immutable payload；不是上游 SDK 的 generic args object |
| Capability readiness | read/prepare/send 逐级证明配置和运行条件；不是进程健康即全部 ready |
| Live fixture | 可公开脱敏记录、可重复、明确资金/权限上限的 tDVV DAO/token/NFT 测试资源 |

## Functional Requirements / 功能需求

| ID | Requirement / 需求 | Acceptance Criteria / 验收标准 |
| --- | --- | --- |
| FR-001 | Pin `@awaken-finance/agent-kit@1.2.4`, `@tomorrowdao/agent-skills@0.2.0`, and `@eforest-finance/agent-skills@0.4.3`, including integrity-compatible lockfile entries. | Build and dependency audit resolve the exact versions; provider runtime smoke imports every selected read entrypoint. |
| FR-002 | Add narrow anti-corruption adapters for Awaken, TomorrowDAO, and eForest. | Routes and services do not import provider MCP servers, CLIs, wallet-context helpers, generic dispatchers, or private-key APIs. |
| FR-003 | Expose typed Awaken quote, pair, and liquidity-position reads. | Contract tests reject unknown fields and provider responses are normalized without leaking upstream internals. |
| FR-004 | Expose an exact-input Awaken swap prepare/send pair. | Prepare binds route distributions, swap hook, input amount, `minAmountOut`, slippage, deadline, allowance cap, provider version, and digest. |
| FR-005 | Any swap allowance change must be bounded and explicitly linked to the requested swap. | Prepare may return a provider-scoped prerequisite intent; after confirmation the swap is re-prepared. Independent/unlimited approve operationId is absent and allowance cannot exceed the exact/configured cap. |
| FR-006 | Expose typed TomorrowDAO proposal reads needed to inspect a proposal before voting. | List/detail/context errors fail closed when provider API or contract configuration is unavailable. |
| FR-007 | Expose TomorrowDAO proposal-create prepare/send with exact proposal type. | Method is one of the approved enum values; target method/value/expiry and DAO identifiers are visible and immutable. |
| FR-008 | Expose TomorrowDAO vote prepare/send. | Proposal ID, DAO ID, vote option, vote amount, token balance/allowance context and expiry are validated and bound. |
| FR-009 | Expose curated eForest collection/item/market reads and price quote. | Generic method/API dispatch tools are absent; read schemas cap pagination and collection size. |
| FR-010 | Expose NFT create-collection and create-item prepare/send flows. | Symbol, supply, issuer/owner, metadata digest, issue chain, royalties and costs are typed, policy-checked and immutable. |
| FR-011 | Expose NFT list, buy-now and transfer prepare/send flows. | Token identity and decimals, atomic quantity/unit price, seller/buyer/recipient, listing start timestamp/expiry, payment symbol, market contract and exact ABI input are shown and bound. |
| FR-012 | All new prepare routes require owner-scoped idempotency and atomically create intent plus approval. | Duplicate/concurrent requests return one intent; payload mismatch for the same key returns conflict. |
| FR-013 | All new send routes accept only `prepareId` and reuse durable dispatch. | 100 concurrent sends produce one signer preparation, one signed digest, one txId, and at most one business effect. |
| FR-014 | Provider writes that combine signing and broadcasting must not be invoked directly from agent-facing request handling. | Architecture test detects forbidden write imports/calls outside the isolated worker adapter. |
| FR-015 | Quote/simulation expiry must fail closed. | Send after expiry returns a stable re-prepare error before signing; it never silently refreshes route or price. |
| FR-016 | Add per-domain feature flags, contract allowlists, value caps, slippage caps, deadlines, timeout and circuit-breaker configuration. | Production startup rejects enabled writes with incomplete or ambiguous chain/provider configuration. |
| FR-017 | Extend exact NyxID catalog and generated bilingual API documentation only with approved curated operations. | Catalog has an exact generated count and mutation tests reject generic/provider-native operationIds. |
| FR-018 | Readiness and doctor output report each new provider's read, prepare, and send state separately. | A missing signer fixture cannot mark send ready; healthy read-only configuration remains usable. |
| FR-019 | Existing 38 operationIds and 0.2.0 behavior remain compatible. | Baseline compatibility tests pass; existing write policies and secret boundaries are unchanged. |
| FR-020 | Record sanitized local and tDVV acceptance evidence without fabricating unavailable DAO/NFT fixtures. | Evidence distinguishes PASS, BLOCKED_EXTERNAL, and NOT_RUN with exact prerequisites. |

## Non-Functional Requirements / 非功能需求

| ID | Requirement / 需求 | Measurement / 度量 |
| --- | --- | --- |
| NFR-001 | `duplicate_onchain_effect_total` remains zero for every new write type. | Concurrency, two-instance Postgres, failpoint and duplicate-send suites pass. |
| NFR-002 | Private key, mnemonic, password, keystore, auth token and raw signed transaction findings remain zero. | API/DB/log/audit/OpenAPI/docs scans and runtime redaction tests pass. |
| NFR-003 | Quote-to-send integrity is cryptographically verifiable. | Canonical payload and provider snapshot hashes are persisted and checked at worker dispatch. |
| NFR-004 | External provider failure is bounded and isolated. | Configurable timeout/circuit-breaker tests show unrelated providers and existing wallet reads remain available. |
| NFR-005 | New core policy, dispatch, adapter and redaction code meets the existing strict coverage gate. | Global and sensitive-module coverage thresholds remain green. |
| NFR-006 | Public schemas use decimal strings for token values and do not lose precision. | Boundary tests cover minimum, maximum, decimals, scientific notation rejection and overflow. |
| NFR-007 | New routes preserve owner isolation and verified NyxID scope enforcement. | Cross-owner prepare/read/send and forged-header matrices fail before provider access. |
| NFR-008 | Mainnet writes are disabled by default and require explicit per-domain policy plus operator configuration. | Default/public example configuration cannot broadcast Awaken, DAO or NFT writes on AELF. |

## Public Interface Shape / 公共接口形态

The exact path names and operation IDs are finalized in planning, but the catalog may only add the following capability families. 路径和 operationId 在 plan 阶段冻结，但 catalog 只能增加以下能力族：

| Domain | Read operations | Governed write pairs |
| --- | --- | --- |
| Awaken | quote, pair, liquidity positions | swap prepare/send |
| TomorrowDAO | proposal list/detail/context, discussion list | proposal prepare/send, vote prepare/send |
| eForest/NFT | collection/item/market detail, price quote | collection create, item create, list, buy, transfer prepare/send |

## Dependencies and Constraints / 依赖与约束

- Official packages are source TypeScript packages and must be bundled through the existing provider-skill build pipeline. 官方包以 TypeScript 源码发布，必须通过现有 provider-skill bundle pipeline 使用。
- Gateway DB and API never store or return signed bytes; encrypted signed material remains in the worker journal. Gateway DB/API 不保存或返回 signed bytes，加密签名材料只在 worker journal。
- Provider contract addresses and APIs are explicit per chain. A single URL or mainnet address cannot silently serve AELF, tDVV, and tDVW. 每条链的 endpoint/contract 必须显式配置。
- Upstream `simulate` or `dryRun` output is treated as input to Gateway validation, not proof that the chain will accept the transaction. 上游模拟结果不是链上成功保证。
- Live write acceptance requires controlled tDVV assets, DAO proposal rights/voting balance, and NFT creation/listing fixtures. 缺少 fixture 时实现可完成，但 live gate 必须明确标记 external blocker。

## Risks and Mitigations / 风险与缓解

| Risk / 风险 | Impact | Mitigation / 缓解 |
| --- | --- | --- |
| Upstream write API signs and broadcasts in one call | Critical duplicate risk | Reuse read/schema logic; implement deterministic transaction construction and persisted worker dispatch, or keep that write capability not-ready until this is possible. |
| Awaken automatically approves 10x required amount | High token-loss exposure | Do not call that helper; use exact/config-capped prerequisite approval bound to the swap intent. |
| Quote changes between prepare and send | High price-loss exposure | Persist route and minimum output; reject expired quote instead of re-quoting during send. |
| TomorrowDAO testnet contract overrides are incomplete | High wrong-chain risk | Explicit per-chain config and readiness fail closed; no default address fallback for writes. |
| NFT creation or market operations require external rights/assets | Medium acceptance risk | Fixture checklist and BLOCKED_EXTERNAL evidence; never substitute mainnet execution without approval. |
| Generic Forest dispatcher exposes broad action surface | Critical policy bypass | Curated adapter methods and architecture tests forbid generic dispatch imports from routes/services. |
| TS-source dependencies break Bun/Node bundling | Medium release risk | Pinned build-time bundles, import smoke and provider contract fixtures in CI. |

## Success Criteria / 成功标准

1. Agent 可以在不接触 wallet secrets 的情况下查询三类 provider，并获得稳定、typed、可追踪的结果。
2. DAO proposal/vote、Awaken swap、NFT create/list/buy/transfer 均有 prepare/approval/send contract；未满足安全或环境条件的能力明确 not-ready，而不是伪实现。
3. 同一 `prepareId` 的 100 次并发或 crash/restart 不产生第二份签名或第二笔链上业务副作用。
4. 无 generic provider tool、raw args、private-key field 或 unlimited-approve operation 进入 OpenAPI/NyxID catalog。
5. Existing build, typecheck, contract, security, exact-catalog, coverage, Postgres and load gates remain green.
6. tDVV live smoke produces sanitized evidence for every available fixture and an exact blocker list for the rest; AELF writes remain operator-gated.

## Definition of Done / 完成定义

- Spec Kitty specify -> research -> plan -> tasks -> implement/review -> accept 流程完成，每个 WP 至少一个 implementation commit。
- Architecture decision records explain provider anti-corruption boundary, allowance policy, quote binding and split-sign strategy.
- New behavior begins with black-box acceptance tests and follows red-green-refactor for policy/adapter logic.
- OpenAPI, exact catalog, README/README_EN, operator guide, security review and doctor remain synchronized。
- Automated release gates pass, secret findings are zero, and any unavailable live fixture is recorded as an explicit external blocker。
