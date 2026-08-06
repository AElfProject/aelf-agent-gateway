# Research: Small-Value Live Transaction Acceptance / 小额链上全场景验收

## Scope / 范围

This research establishes the current provider truth, live funding boundary, cost model, and evidence model for Mission 12. It does not authorize a transaction. All live observations below were read-only and sanitized before being recorded.

本研究用于建立 Mission 12 的 provider 事实、live 资金边界、成本模型与 evidence 模型，不构成任何交易授权。以下 live observation 均为只读，并在记录前完成脱敏。

## Findings / 发现

### R-001: Curated Gateway Coverage

The checked-in Gateway has 65 exact agent-facing operations. Transfer, contract write, Awaken swap, TomorrowDAO proposal/vote, and eForest NFT create/list/buy/transfer already have typed prepare/send boundaries. Fungible-token SEED purchase, token creation, and initial issue are documented as known skill workflows but are not exposed by the Gateway.

当前 Gateway 有 65 个 exact agent-facing operation。Transfer、contract write、Awaken swap、TomorrowDAO proposal/vote 与 eForest NFT create/list/buy/transfer 已具备 typed prepare/send 边界；同质化 Token 的 SEED purchase、Token create 与 initial issue 虽在 workflow catalog 中有记录，但尚未由 Gateway 暴露。

**Decision D-001:** add only seven curated operations: one read-only quote plus prepare/send pairs for SEED purchase, token creation, and initial issue. Generic provider/MCP dispatch remains forbidden. The catalog target becomes exactly 72 operations.

### R-002: Official Token Workflow Boundary

The pinned official catalog identifies `@eforest-finance/agent-skills@0.4.3` as the provider for Symbol Market and token lifecycle operations. Its reviewed source performs:

1. Query symbol availability and SEED price.
2. Approve exact ELF allowance when required.
3. Buy the SEED through the SymbolRegister contract on AELF MainChain.
4. Approve the owned SEED when required.
5. Create the token through TokenAdapter and synchronize the selected issue chain.
6. Issue through the proxy issuer on the target chain.

固定版本的官方 catalog 将 `@eforest-finance/agent-skills@0.4.3` 定义为 Symbol Market 与 Token lifecycle provider。其 reviewed source 依次执行价格查询、必要时 exact ELF approve、在 AELF MainChain 购买 SEED、必要时 SEED approve、通过 TokenAdapter 创建并同步 Token、最后通过 proxy issuer 在目标链 issue。

**Decision D-002:** model purchase, creation, and issue as three independently durable intents. A confirmed purchase is never retried as part of create; a confirmed create is never repeated because synchronization or issue fails.

### R-003: Current Minimum Economic Cost

At `2026-08-06T03:28Z`, read-only production queries for multiple available FT symbols of six or more characters all returned status `available` and a SEED price of exactly `2 ELF`. The provider source states that longer symbols are typically in this cheapest class. The price excludes chain fees and may require up to four effects before initial issue: ELF approve, SEED buy, SEED approve, and token create; issue is an additional target-chain effect.

在 `2026-08-06T03:28Z`，对多个 6 字符及以上可用 FT symbol 的 production 只读查询均返回 `available`，SEED 价格精确为 `2 ELF`。Provider source 也说明较长 symbol 通常属于最低价档。该价格不含链上 fee；initial issue 前最多可能发生 ELF approve、SEED buy、SEED approve、Token create 四个 effect，issue 还会产生一笔目标链 effect。

**Decision D-003:** the Token budget is `observed SEED price + estimated worst-case fees + reserve`, independent from the normal 2 ELF tDVV budget. Quote evidence is invalidated when availability, price, contract set, chain, or expiry changes. No automatic default Token cap is permitted.

### R-004: Current Funding Boundary

At `2026-08-06T03:33Z`, direct public node and AelfScan reads observed `0 ELF` for the test EOA on AELF MainChain and approximately `14.864 ELF` on tDVV. AelfScan returned only ELF for the tDVV address and no funded AELF asset or NFT fixture. The address itself is intentionally omitted from tracked artifacts.

在 `2026-08-06T03:33Z`，public node 与 AelfScan 只读结果显示测试 EOA 在 AELF MainChain 为 `0 ELF`，在 tDVV 约为 `14.864 ELF`。AelfScan 对 tDVV 仅返回 ELF，未发现可用的 AELF asset 或 NFT fixture；tracked artifact 有意省略地址本身。

**Decision D-004:** ordinary tDVV cases may proceed after readiness and per-domain configuration. The Token purchase remains `BLOCKED_EXTERNAL` until MainChain funding and a separately approved cap both exist. Read-only integration and dry-run validation continue without those prerequisites.

### R-005: Approval Mode

Mission 11 made NyxID approval the default and deliberately forbids an automatic local fallback. Mission 12 is an operator-controlled exception window: the provider is explicitly set to local, the same verified owner reviews the immutable projection, and the system returns to NyxID plus write-disabled state after the run.

Mission 11 将 NyxID approval 设为默认并禁止自动 local fallback。Mission 12 使用 operator-controlled exception window：显式切换为 local，由相同 verified owner 复核 immutable projection，结束后恢复 NyxID 且 writes disabled。

**Decision D-005:** local approval changes only the decision channel. It does not bypass approval persistence, owner binding, expiry, dispatch claiming, signed-journal reuse, or reconciliation.

### R-006: Public Evidence And Private Ledger

Public reviewers need verifiable outcomes, while a live runner needs more operational context than can be committed safely. Combining them would risk leaking owner identity, local paths, credentials, provider payloads, or signed bytes.

外部 reviewer 需要可核验结果，而 live runner 需要更多不可公开的运维上下文；合并两者会增加 owner identity、本地路径、credential、provider payload 或 signed bytes 泄露风险。

**Decision D-006:** keep an owner-only local run ledger outside the repository and generate a separately reviewed bilingual public evidence artifact. The public artifact records case ID, revision, UTC, chain, bounded value, status, confirmed public transaction reference, and minimal observation only.

### R-007: Execution Order And Stop Conditions

Market, permission, and allowance state can change quickly. Enabling multiple providers at once would make incident isolation and budget accounting ambiguous.

市场、权限与 allowance 状态可能快速变化；同时开启多个 provider 会使 incident isolation 与预算核算产生歧义。

**Decision D-007:** execute in ascending risk order: read preflight, EOA transfer, curated contract write, Awaken, DAO, NFT, then Token. Enable one domain at a time. Stop on degraded readiness, budget mismatch, unexpected allowance, unknown dispatch, provider/contract drift, or secret-scan finding.

## Options Considered / 方案对比

| Option | Advantages / 优点 | Risks / 风险 | Decision |
|---|---|---|---|
| Call provider MCP tools directly | Fastest path to a transaction | Bypasses Gateway catalog, approval, budget, audit, and exactly-once guarantees | Rejected |
| Add one generic eForest transaction route | Small implementation surface | Unbounded payload and signer capability; cannot produce trustworthy typed approval | Rejected |
| Add seven curated Token operations | Typed, reviewable, compatible with existing prepare/send state machine | More contracts and tests; staged owner decisions | Selected |
| One composite Token Manifest | Best eventual owner interaction | Parent/child durability and cross-chain recovery are not yet shipped | Deferred |
| Publish raw runner output | Maximum detail | Leaks identity, paths, credentials, and provider payloads | Rejected |
| Publish sanitized evidence generated from private ledger | Reviewable without exposing operator state | Requires an explicit redaction/review gate | Selected |

## Risks And Mitigations / 风险与缓解

| Risk | Mitigation |
|---|---|
| Quote becomes stale | Bind quote identity, price, symbol, chain, contract set, and expiry into prepare; re-quote on drift |
| MainChain spend exceeds expectation | Require separately approved Token cap; exact allowance; stop before purchase when funding/cap is absent |
| Confirmed prerequisite is repeated | Persist each stage as its own exactly-once intent and reference prior confirmed effect |
| Provider reports success before chain confirmation | Reconcile through public node; evidence stays pending until confirmed |
| DAO/NFT rights are inferred | Require live read fixture and independently observed authority; otherwise `BLOCKED_EXTERNAL` |
| Test runner exposes secrets | Owner-only ledger outside repo; bounded structured sanitizer; full secret scan and manual privacy review |
| Allowance remains after rollback | Use exact amounts; record allowance as an effect; revoke only through a separately authorized operator action |

## Open External Prerequisites / 外部前置条件

- MainChain ELF funding and a separate Token cap are required before SEED purchase.
- DAO proposal/vote require proposer/voter authority and an active eligible fixture.
- NFT create/list/buy/transfer require disposable creator/owner/buyer assets and an active listing.
- Awaken requires current tDVV liquidity, verified contracts, a stable tiny quote, and fee reserve.

These are run-time evidence outcomes, not unresolved implementation decisions.

## Sources / 来源

See `research/source-register.csv` and `research/evidence-log.csv`. All web/provider claims use primary project repositories, pinned package source, public provider APIs, or direct public-chain reads.
