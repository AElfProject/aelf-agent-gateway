# aelf Agent Gateway

[English](README.md) | [旧英文路径](README_EN.md)

`README.zh-CN.md` 是权威中文 README。`README_EN.md` 仅保留为兼容入口；当前英文内容与生成 API catalog 位于 `README.md`。

aelf Agent Gateway 是运行在本地或私有网络中的 AI agent 查询与执行网关。NyxID 暴露 typed OpenAPI/MCP tools，Gateway 负责 provider routing、身份校验、输入验证、风险策略、人工审批、审计与本地 signer 访问。

Private key、mnemonic、wallet password、raw keystore、未签名或已签名 transaction bytes、credential、provider payload 与 signer internals 不得进入公开文档或 agent-facing output。

> 当前 contract：Mission 18 暴露 exact 77-operation curated allowlist，并加入有界 DAO 创建与 NFT SEED fixture capability。原 v0.2 的 38-operation 子集继续兼容，Mission 10/11 的 65-operation 与 Mission 15 的 72-operation snapshot 保持历史证据属性。Catalog 存在和自动化测试只证明可用性与 contract shape，不构成 live-chain `PASS`、外部权限、资金、流动性或花费授权。

## 架构

```text
AI Agent
  -> NyxID OpenAPI/MCP tool
  -> aelf Agent Gateway
       -> immutable prepare
       -> same-owner human approval
       -> send(prepareId only)
       -> isolated provider worker
       -> public-chain reconciliation
```

Gateway 不是 wallet application，也不会暴露 generic provider-native dispatch、arbitrary raw transaction 或 signer material。

## 当前能力

| 能力 | 当前状态 | 安全边界 |
| --- | --- | --- |
| Runtime/OpenAPI catalog | exact 77-operation allowlist | missing、duplicate、unexpected 或 forbidden operation 一律 fail closed |
| Wallet、balance、portfolio、explorer 与 contract read | 已实现 | 默认 read-only |
| EOA 与 curated contract write | 已实现并受 feature flag 约束 | immutable prepare、approval、`prepareId`-only send、reconciliation |
| Awaken | curated read 与 swap prepare/send | exact/capped allowance；一次只启用一个 domain |
| TomorrowDAO | curated read、proposal 与 vote prepare/send | 必须有真实 authority 与 active fixture |
| eForest NFT | curated read 与 create/list/purchase/transfer prepare/send | 必须有真实 creator/owner/market fixture |
| 同质化 Token lifecycle | quote 与 staged purchase/create/issue prepare/send | Token budget 独立且初始为 `UNAPPROVED` |
| Durable dispatch | 已实现 | exactly-once claim、encrypted journal 与 `UNKNOWN` quarantine |
| NyxID approval | 持久默认值 | 最终/default provider 为 `GATEWAY_APPROVAL_PROVIDER=nyxid` |

## 受控 Live Acceptance Contract

Mission 12 记录的是狭窄的受控例外窗口，不是正常 production 行为，也不授权执行交易。权威流程见 [Live Transaction Acceptance Runbook](docs/live-transaction-acceptance.md)。

- 普通 action 共用 `2 ELF`（含手续费）的 aggregate cap，同时必须满足每个更小的单 case cap。
- Token accounting 独立并从 `UNAPPROVED` 开始。Quote、fee estimate、reserve、balance 或旧 approval 都不授权 Token 花费。SEED purchase 必须绑定 current quote，并由 operator 新近、明确批准覆盖最坏 prerequisite 与 fee 的 Token cap。
- 同一时间只能启用一个 domain write family。每个 write 都要由 same-owner 本地人工审批 immutable projection，再以 `prepareId`-only send 并进行公开 reconciliation。
- 本轮 acceptance 不使用 Mobile delivery；这不会移除、绕过或削弱人工审批边界。
- Private run ledger 必须是 repository 外、owner-only、exact mode `0600` 的 regular file。公开输出只允许 strict allowlist projection。
- Public outcome 只允许 `PASS`、`BLOCKED_EXTERNAL`、`NOT_RUN`。Write 只有在 public effect 已确认且存在 confirmed public transaction reference 时才是 `PASS`。Automated、dry-run、mocked、schema、provider-contract、configured-flag 或 OpenAPI evidence 均不能建立 live `PASS`。
- 缺少 endpoint、funding、liquidity、asset、authority、listing、proposal、quote 或 fixture 时保持 `BLOCKED_EXTERNAL`；不得据此替换 account、chain、action 或扩大 value。
- 出现 `UNKNOWN`、degraded readiness、cap/budget drift、quote/contract drift、unexpected allowance、provider drift 或 sanitizer finding 时，立即关闭 write window。
- Closeout 必须恢复 `GATEWAY_WRITE_MODE=disabled`、所有 domain write flags 为 `false`、`GATEWAY_APPROVAL_PROVIDER=nyxid`，然后重跑 read-only doctor 并保留 durable evidence。

WP08 的 publication destination 预留为 [JSON evidence](docs/output/live-transaction-acceptance.json) 与 [双语 Markdown evidence](docs/output/live-transaction-acceptance.md)。在 WP08 生成已确认的公开证据前，这些链接只是目标位置，不是 live result；任何 automated result 都不得被改写成 `PASS`。

## Approval 与 Token Lifecycle

当前 Token lifecycle 使用 staged per-intent approvals。Read-only quote 不需要 approval。Purchase prerequisite、purchase、create prerequisite、create、必要时的 synchronization 与 issue 都是独立 durable prepared effect；每个 effect 都有自己的 same-owner approval 与 send reference。Mission 12 没有交付 composite one-approval Manifest。

Create 失败时不得重复已经 confirmed 的 purchase；synchronization 或 issue 失败时不得重复已经 confirmed 的 create。Exact 或更低 allowance 作为独立 effect 记录；allowance revoke 是另行授权的 operator action。

## Read-Only 快速开始

要求：Node.js 20+、pnpm 11、Bun 1.x 与 `jq`。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Production 配置必须由 environment/configuration 或 secret manager 提供。在另行授权的 operating procedure 显式打开有界窗口前，保持 `GATEWAY_WRITE_MODE=disabled` 且所有 domain write flags 为 false。

Read-only checks：

```bash
pnpm verify:catalog
pnpm docs:api:check
pnpm doctor:domain-providers
pnpm doctor:nyxid-approval
```

Live runner 默认 read-only；只有显式提供 `--execute`、reviewed closed case plan 与 private ledger location 时才进入 write opt-in。本文故意不提供可直接复制执行的 live-write command。

## OpenAPI / MCP Operations

以下 section 由 runtime OpenAPI 与 `nyxIdV030RequiredCatalogOperations` 生成。NyxID 将每个 `operationId` 映射为 typed tool。Generator 会校验 runtime catalog，并且只更新两份权威 locale README。

<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->
### NyxID Exact Catalog (77)

| Method | Path | operationId |
| --- | --- | --- |
| GET | `/health` | `getAelfGatewayHealth` |
| GET | `/chains` | `getAelfChains` |
| POST | `/wallets` | `createAelfWallet` |
| GET | `/wallet-provisions/{provisioningId}` | `getAelfWalletProvisioning` |
| GET | `/wallets` | `listAelfWallets` |
| GET | `/wallets/{walletId}` | `getAelfWallet` |
| POST | `/wallets/{walletId}/active` | `setAelfActiveWallet` |
| GET | `/balances` | `getAelfBalance` |
| GET | `/wallets/{walletId}/portfolio` | `getAelfPortfolio` |
| GET | `/wallets/{walletId}/tokens` | `getAelfTokenList` |
| POST | `/transfers/prepare` | `prepareAelfTransfer` |
| POST | `/transfers/send` | `sendAelfTransfer` |
| POST | `/contracts/view` | `viewAelfContract` |
| POST | `/contracts/write/prepare` | `prepareAelfContractWrite` |
| POST | `/contracts/write/send` | `sendAelfContractWrite` |
| POST | `/ca/recover/prepare` | `prepareAelfCaRecover` |
| POST | `/ca/recover/send` | `sendAelfCaRecover` |
| POST | `/ca/guardians/prepare` | `prepareAelfGuardianMutation` |
| POST | `/ca/guardians/send` | `sendAelfGuardianMutation` |
| POST | `/ca/auth/sessions` | `startAelfCaAuthorization` |
| POST | `/ca/auth/sessions/{sessionId}/challenges` | `sendAelfCaChallenge` |
| POST | `/ca/auth/sessions/{sessionId}/proofs` | `submitAelfCaGuardianProof` |
| GET | `/ca/auth/sessions/{sessionId}` | `getAelfCaAuthorizationStatus` |
| GET | `/approvals/{approvalId}` | `getAelfApproval` |
| POST | `/approvals/{approvalId}` | `decideAelfApproval` |
| GET | `/transactions/{txId}` | `getAelfTransactionResult` |
| GET | `/explorer/search` | `searchAelfscan` |
| GET | `/explorer/address/{address}` | `getAelfscanAddressDetail` |
| GET | `/explorer/transactions/{txId}` | `getAelfscanTransactionDetail` |
| GET | `/explorer/blocks/{blockId}` | `getAelfscanBlockDetail` |
| GET | `/explorer/statistics` | `getAelfscanStatistics` |
| GET | `/explorer/tokens/{tokenId}` | `getAelfscanTokenDetail` |
| GET | `/explorer/nfts/{collection}/{tokenId}` | `getAelfscanNftDetail` |
| GET | `/explorer/contracts/{contractAddress}/events` | `listAelfscanContractEvents` |
| GET | `/admin/audit-events` | `listAelfAuditEvents` |
| GET | `/admin/audit-events/export` | `exportAelfAuditEvents` |
| GET | `/admin/metrics` | `listAelfGatewayMetrics` |
| GET | `/admin/operator-readiness` | `getAelfOperatorReadiness` |
| GET | `/defi/awaken/quotes` | `getAelfAwakenSwapQuote` |
| GET | `/defi/awaken/pairs` | `getAelfAwakenPair` |
| GET | `/wallets/{walletId}/defi/awaken/positions` | `getAelfAwakenLiquidityPositions` |
| POST | `/defi/awaken/swaps/prepare` | `prepareAelfAwakenSwap` |
| POST | `/defi/awaken/swaps/send` | `sendAelfAwakenSwap` |
| GET | `/dao/network/proposals` | `listAelfDaoNetworkProposals` |
| GET | `/dao/network/proposals/{proposalId}` | `getAelfDaoNetworkProposal` |
| GET | `/dao/proposals/{proposalId}/context` | `getAelfDaoProposalContext` |
| GET | `/dao/proposals/{proposalId}/discussions` | `listAelfDaoProposalDiscussions` |
| POST | `/dao/organizations/prepare` | `prepareAelfDaoOrganization` |
| POST | `/dao/organizations/send` | `sendAelfDaoOrganization` |
| POST | `/dao/proposals/prepare` | `prepareAelfDaoProposal` |
| POST | `/dao/proposals/send` | `sendAelfDaoProposal` |
| POST | `/dao/votes/prepare` | `prepareAelfDaoVote` |
| POST | `/dao/votes/send` | `sendAelfDaoVote` |
| GET | `/nfts/collections/{symbol}` | `getAelfNftCollection` |
| GET | `/nfts/items/{symbol}` | `getAelfNftItem` |
| GET | `/nfts/items/{symbol}/market` | `getAelfNftMarketDetail` |
| GET | `/nfts/items/{symbol}/quote` | `getAelfNftPriceQuote` |
| GET | `/nfts/collections/seed-quotes/{symbol}` | `getAelfNftCollectionSeedQuote` |
| POST | `/nfts/collections/prepare` | `prepareAelfNftCollectionCreate` |
| POST | `/nfts/collections/seeds/purchase/prepare` | `prepareAelfNftCollectionSeedPurchase` |
| POST | `/nfts/collections/seeds/purchase/send` | `sendAelfNftCollectionSeedPurchase` |
| POST | `/nfts/collections/send` | `sendAelfNftCollectionCreate` |
| POST | `/nfts/items/prepare` | `prepareAelfNftItemCreate` |
| POST | `/nfts/items/send` | `sendAelfNftItemCreate` |
| POST | `/nfts/listings/prepare` | `prepareAelfNftListing` |
| POST | `/nfts/listings/send` | `sendAelfNftListing` |
| POST | `/nfts/purchases/prepare` | `prepareAelfNftPurchase` |
| POST | `/nfts/purchases/send` | `sendAelfNftPurchase` |
| POST | `/nfts/transfers/prepare` | `prepareAelfNftTransfer` |
| POST | `/nfts/transfers/send` | `sendAelfNftTransfer` |
| GET | `/tokens/seeds/quote` | `getAelfTokenSeedQuote` |
| POST | `/tokens/seeds/purchase/prepare` | `prepareAelfTokenSeedPurchase` |
| POST | `/tokens/seeds/purchase/send` | `sendAelfTokenSeedPurchase` |
| POST | `/tokens/create/prepare` | `prepareAelfTokenCreate` |
| POST | `/tokens/create/send` | `sendAelfTokenCreate` |
| POST | `/tokens/issues/prepare` | `prepareAelfTokenIssue` |
| POST | `/tokens/issues/send` | `sendAelfTokenIssue` |
<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->

每个 agent-facing send request 只接受 `{prepareId}` 且禁止额外字段。Send 阶段不能替换 route、contract、amount、recipient、allowance 或 provider payload。

## 兼容性

- 前 38 个 operation 通过 `nyxIdRequiredCatalogOperations` 保持 v0.2 compatibility subset。
- Mission 10/11 的 65-operation record 是历史 snapshot，不得被改写为 Mission 12 evidence。
- Runtime validation、生成 API 文档、doctor 与当前 release gate 使用 exact 77-operation contract。
- `README_EN.md` 为旧链接保留并指向 `README.md`，不再是第三个 catalog 事实源。

## 关键安全配置

| Setting | 必须保持的 posture |
| --- | --- |
| `GATEWAY_WRITE_MODE` | 默认及 closeout 后均为 `disabled` |
| `GATEWAY_APPROVAL_PROVIDER` | durable default 为 `nyxid`；临时 `local` 仅限 controlled same-owner window |
| Domain write flags | 默认全部 `false`；acceptance 期间最多启用一个 |
| Private live ledger | repository 外的 owner-only regular file，mode `0600` |
| 普通预算 | 最多 `2 ELF` including fees，并满足每个更小的 case cap |
| Token budget | 独立、绑定 quote、初始 `UNAPPROVED` |

完整 production 配置、readiness、incident 与 rollback 指南见 [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)。

## 明确不支持或待完成

- Agent-facing private key、mnemonic、keystore、credential 或 wallet secret export。
- Arbitrary raw transaction、raw contract send/forward、signer bytes 或 generic provider/MCP dispatch。
- Unlimited/recurring approval、unbounded allowance 或无关 mainnet DApp write。
- Generalized multi-transaction/composite Manifest 或 one-approval Token lifecycle。
- 在 Mission 12 acceptance path 中使用 Mobile delivery。
- 外部 prerequisite 缺失时替换 account、chain、asset、fixture 或提高 value。
- 将 automated verification 当作 live-chain `PASS`。

## 验证

```bash
pnpm exec vitest run tests/contract/completion-audit.test.ts tests/contract/readme-api-sync.test.ts
pnpm docs:api:check
pnpm verify:catalog
pnpm secret:scan
pnpm verify:release
```

完整 release gate 可能需要另行提供本地 infrastructure，例如真实 PostgreSQL test DSN。Tests 与 catalog checks 不执行 live write。

## 文档

- [Live Transaction Acceptance Runbook](docs/live-transaction-acceptance.md)
- [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)
- [Mission 12 / v0.3.0 Live Checklist](docs/v0.3.0-agent-capabilities-live-checklist.md)
- [Workflow and Approval Catalog](docs/workflow-approval-catalog.md)
- [Workflow Interaction Guide](docs/workflow-interaction-guide.md)
- [Public Output Boundary](docs/output/README.md)
- [计划中的 JSON Evidence](docs/output/live-transaction-acceptance.json)
- [计划中的双语 Evidence](docs/output/live-transaction-acceptance.md)
- [历史 v0.3.0 Capability Evidence](docs/v0.3.0-agent-capabilities-live-evidence.md)
- [历史 v0.2.0 Release Evidence](docs/v0.2.0-release-evidence.md)
- [Security Review](docs/security-review.md)
- [Security Reporting](SECURITY.md)

## License

[MIT](LICENSE)
