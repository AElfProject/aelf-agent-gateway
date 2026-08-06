# aelf Agent Gateway

[中文](README.md) | [English](README_EN.md)

本项目是运行在本地或私有网络中的 aelf agent 查询与执行网关。AI agent 通过 NyxID 暴露的 OpenAPI/MCP tools 查询链、资产和交易，或提交钱包与合约操作意图；Gateway 负责 provider routing、身份边界、参数校验、风控、人工审批、审计以及本地 signer 调用。

核心安全原则：private key、mnemonic、wallet password、raw keystore、raw signed transaction 和 signer internals 不进入 NyxID，不出现在 agent-facing API、日志或审计导出中。

> 当前交付状态：v0.3.0 runtime/catalog 已扩展到 72 个 curated operation，包含 Awaken、TomorrowDAO、eForest 与 Token lifecycle 的 Gateway-owned read/prepare/send 边界。自动化证据不等于外部权限：缺少受资助 tDVV wallet、DAO proposer/voter 权限或 NFT creator/owner/market asset 时，live evidence 明确标为 `BLOCKED_EXTERNAL` 或 `NOT_RUN`，不会伪造 fixture。v0.2.0 hosted NyxID + tDVV EOA 证据仍见[发布证据](docs/v0.2.0-release-evidence.md)，v0.3.0 状态见[能力证据](docs/v0.3.0-agent-capabilities-live-evidence.md)。

## 架构

```text
AI Agent
  -> NyxID OpenAPI/MCP tool
  -> NyxID Credential Node (localhost/private routing)
  -> aelf-agent-gateway
       -> 0600 Unix socket -> isolated Portkey EOA/CA worker
       -> aelf node / AelfScan / Awaken / TomorrowDAO / eForest providers
       -> SQLite or Postgres
       -> local approval and audit UI
```

Gateway 不是钱包产品本身，也不会向 agent 暴露原始 Portkey/aelf tools。所有链上写操作都采用：

```text
prepare -> human approval -> send(prepareId only) -> transaction polling
```

## 能力状态

| 能力 | 当前状态 | 说明 |
| --- | --- | --- |
| Fastify REST API、OpenAPI 3.1、Swagger UI | 已实现 | `/openapi.json`、`/docs` |
| NyxID operation catalog | 已实现 | 72 个 operationId exact allowlist；保留原 38 个 operationId 兼容性；未知工具 fail closed |
| Bearer auth、NyxID JWT/delegation、owner isolation | 已实现 | production 强制验签 signature、issuer、audience、scope、expiry；伪造 headers 不授予身份或 admin |
| SQLite persistence | 已实现 | 默认 `data/aelf-agent-gateway.sqlite` |
| Postgres persistence | 已实现并通过真实 DB 测试 | PostgreSQL 16.14 repository contract 与两个 Gateway 实例 single-dispatch 通过；release gate 禁止 skip |
| Wallet list/get/active metadata | 已实现 | 只返回 public metadata |
| EOA create/balance/fee/transfer | 已接入本地 worker | 使用 `@portkey/eoa-agent-skills@1.2.6`；worker 通过 owner-only Unix socket 隔离 |
| Transaction result/poller | 需配置 aelf node | AELF/tDVV 使用独立 RPC URL 严格路由 |
| AelfScan read-only queries | concrete provider 已装配 | 使用 `@aelfscan/agent-skills@0.2.2` adapter；需配置 endpoint 并完成 live evidence |
| Portfolio/token list | concrete provider 已装配 | Portkey asset API adapter 带 timeout 与 circuit breaker；外部服务不可用时 fail closed |
| Contract view/write allowlist | concrete provider 已装配，default-off | 使用独立 chain RPC；write 需要 exact allowlist、审批和 durable dispatch |
| Portkey CA create/auth/write | 已接入本地 worker，default-off | 使用 `@portkey/ca-agent-skills@2.3.0`；registration/recovery 仍需 live 环境验收 |
| Awaken read/swap | 已实现，write default-off | `@awaken-finance/agent-kit@1.2.4` curated reads；allowance 不足时先生成 exact/capped approval prerequisite，再重新 prepare swap |
| TomorrowDAO read/proposal/vote | 已实现，write default-off | `@tomorrowdao/agent-skills@0.2.0` curated reads；live write 需要真实 DAO 权限、proposal fixture 与显式 contract/cap 配置 |
| eForest NFT read/create/list/buy/transfer | 已实现，write default-off | `@eforest-finance/agent-skills@0.4.3` curated schema/read boundary；live write 需要 creator/owner 权限和真实 marketplace asset |
| Durable dispatch | 已实现 | 原子 claim；加密 signed transaction journal；并发/restart 不重复签名 |
| NyxID Mobile Approval | 已实现，live write 待受控验收 | 新 approval 默认绑定 `NYXID`；Mobile 只记录同 owner 决定，Gateway 仍使用原始 `prepareId` 本地签名/广播；无自动 `local` fallback |
| Local approval UI、admin audit dashboard/export | 已实现 | 受 Bearer 和 owner/admin scope 保护 |
| Secret scanning、redaction、CI | 已实现 | release gate 包含 build/lint/full/contract/security/provider/coverage/Postgres/dependency/load checks |
| Hosted NyxID/Credential Node live proof | tDVV EOA 已通过 | JWT route、read providers 与 EOA exactly-once live proof 已完成；CA/AELF/48h 仍待验收 |

`EOA_PROVIDER_MODE=mock` 是 local-safe/provider-disabled 模式，不会创建模拟钱包或模拟广播。自动化测试通过依赖注入提供 fake providers。

## 快速开始

要求 Node.js 20+、pnpm 11、Bun 1.x 和 `jq`。production release gate 还要求真实 PostgreSQL；SQLite 仅用于本地开发。

### 1. 安装依赖

```bash
pnpm install --frozen-lockfile
```

### 2. 启动本地安全模式

下面的模式绑定 loopback、使用 SQLite、允许本地 `trusted_headers` identity，但 provider worker 默认关闭，不会创建真实钱包或广播交易。

```bash
export NODE_ENV=development
export GATEWAY_HOST=127.0.0.1
export GATEWAY_BEARER_TOKEN=local-dev-token
export NYXID_IDENTITY_MODE=trusted_headers
export EOA_PROVIDER_MODE=mock
export GATEWAY_APPROVAL_PROVIDER=local
pnpm dev
```

默认监听 `http://127.0.0.1:8787`。这里显式选择 `local`，因为缺少 `GATEWAY_APPROVAL_PROVIDER` 时默认值已是 `nyxid`；启动脚本不会自动加载 `.env`，需要由 shell、process manager、container runtime 或 secret manager 注入环境变量。

### 3. 检查服务和只读接口

```bash
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/openapi.json
curl -fsS http://127.0.0.1:8787/chains \
  -H 'Authorization: Bearer local-dev-token'
curl -fsS http://127.0.0.1:8787/wallets \
  -H 'Authorization: Bearer local-dev-token' \
  -H 'X-NyxID-User-Id: local-demo-user'
```

浏览器文档：`http://127.0.0.1:8787/docs`

除 `/health`、`/openapi.json` 和 `/docs` 外，所有路由都需要 Gateway bearer token。production 还需要 NyxID identity/delegation JWT；Gateway 使用 `NYXID_JWKS_URL`、`NYXID_ISSUER`、`NYXID_AUDIENCE` 和 `NYXID_REQUIRED_DELEGATION_SCOPE` 验证 JWT。Admin 权限只由已验签 `sub` 是否命中 `GATEWAY_ADMIN_NYX_USER_IDS` 决定，不信任 `X-NyxID-*` roles/scopes headers。`trusted_headers` 只允许非 production loopback 开发。

### 0.2.0 命名迁移

项目、package、health service ID 和新建 NyxID service slug 已从 `aelf-wallet-gateway` 调整为 `aelf-agent-gateway`。已有安装升级时不要直接丢弃旧 SQLite、EOA 或 worker 目录：可以继续通过环境变量显式使用旧路径，也可以在关闭写入并确认无在途 dispatch 后按 [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md#naming-migration) 迁移。现有 NyxID binding 可暂时保留旧 slug，并使用 `pnpm run doctor:nyxid-remote --service aelf-wallet-gateway` 验收；新部署使用 `aelf-agent-gateway`。

## NyxID Mobile Approval（Mission 11）

新建 approval 默认使用 NyxID Tool Approval + Mobile Push 作为人工决定通道。为 Gateway 单独登录一个与调用 owner 相同的 human CLI profile；默认 profile label 为 `aelf-gateway-approval`，也可通过绝对路径占位值显式选择：

```bash
export GATEWAY_APPROVAL_PROVIDER=nyxid
export NYXID_APPROVAL_PROFILE_DIR=/srv/aelf-gateway/nyxid-approval-profile
pnpm doctor:nyxid-approval
```

Profile 目录必须仅 owner 可访问、不能是 symlink；`access_token`、`refresh_token`、`user_id`、`base_url` 必须是同 owner 的 regular file，权限为 `0600` 或更严格。不要把 token 值、profile 内容或真实路径复制进配置示例、日志或 evidence。启用 write 前，read-only doctor 必须同时确认 provider/profile/session/owner/Push、delivery worker、poller、exact 72-operation catalog 和零 ambiguity；`degraded` 或 exit `2` 只允许 read-only 路由继续，不允许 write。

Hosted authenticated edge 使用 exact `NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL`，path 必须以 `/admin/operator-readiness` 结尾，并配套从 secret management 注入 target-edge bearer `NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN`；hosted Nyx proxy 使用其短期 caller token。Legacy `NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL` 只适用于 authenticated reverse proxy 或 direct loopback development，两个 URL 变量不能同时设置。Direct JWT/trusted-header Gateway 不能只凭 doctor bearer 建立 admin identity；生产环境应由 edge 注入 verified identity/delegation。Doctor 拒绝 credential、query、fragment、redirect 与 template/braces，且不会读取或输出 identity/delegation JWT。

历史 Mission 11 sanitized evidence 曾确认 private candidate 在当时的 65-operation contract 下由 read-only doctor 返回 `ready`、exit `0`、9/9 checks PASS；该历史结果不能替代 Mission 12 的 exact 72-operation OpenAPI attestation。Service-list `proxy_url` UUID template 不应盲用；应从已批准的 hosted service slug route 构造或复制已经验证的 exact readiness URL。受控 expiry fail-closed 场景已验证为 `PASS`：未收到 Mobile 决定的 Nyx-bound prepare 过期后，原始 send 返回 `APPROVAL_EXPIRED`，无 dispatch/signer/broadcast effect。Mobile approve/send、deny、duplicate 与 restart 尚未完成，继续为 `BLOCKED_EXTERNAL`。

Nyx-bound write 的顺序固定为：

1. Agent 调用对应 `*/prepare`，Gateway 持久化 immutable intent、local approval 与 external delivery，并返回 `prepareId`/`approvalId`。
2. 同一 owner 在 NyxID Mobile 核对 operation、chain、amount/target 的 bounded evidence、fee/risk、expiry 与 payload hash，然后 Approve 或 Deny。Mobile 决定不会签名、不会广播，也不会自动调用 send。
3. Agent 只能把最初的 `{prepareId}` 发送到原 `*/send`。Gateway 在 dispatch claim 前刷新决定，随后仍由本地 signer 签名并由 Gateway 广播。
4. 对同一 `prepareId` 重试不会产生第二次签名/广播；在途请求可返回 `202 SEND_IN_PROGRESS`。

`GET /approvals/{approvalId}` 保留原 required fields，并可选返回 `provider`、`deliveryStatus`、`externalExpiresAt` 与不含 credential/query/fragment 的安全 `approvalUrl`。`approvalUrl` 只有在安全 Web Console URL 已配置并通过校验时才出现；未配置时必须省略，不能由 client 猜测或拼接。`deliveryStatus` 只可能是 `QUEUED`、`CLAIMED`、`RETRY_WAIT`、`DELIVERED`、`AMBIGUOUS` 或 `FAILED_TERMINAL`；不会返回 external request ID、owner/session ID、token metadata、raw projection arguments 或 provider payload。

Live candidate 验收曾发现 production composition 遗漏上述 external-delivery projection；approved remediation 已通过 black-box `buildApp` regression 与独立 deletion test 修复。该 closure 是 automated evidence，不代表 remediation revision 已完成 live GET；当前也没有配置 Nyx Web Console URL 的 live 证据。

| 稳定错误 | HTTP / retriable | 操作含义 |
| --- | --- | --- |
| `APPROVAL_EXTERNALLY_MANAGED` | 409 / false | Nyx-bound approval 不能通过本地 HTML/JSON route 决定 |
| `APPROVAL_DELIVERY_PENDING` | 409 / true | External request 尚未可靠关联或仍 pending；不得猜测或重建 |
| `APPROVAL_REJECTED` / `APPROVAL_EXPIRED` | 409 / false | Terminal deny/expiry；不得到达 signer |
| `APPROVAL_PROVIDER_UNAVAILABLE` | 503 / true | Timeout、open circuit 或临时 5xx，只阻断 write |
| `APPROVAL_SESSION_REQUIRED` / `APPROVAL_PUSH_NOT_READY` | 503 / false | Human session 或 required Push 未就绪 |
| `APPROVAL_OWNER_MISMATCH` | 403 / false | Profile owner 与已验证调用 owner 不一致 |
| `APPROVAL_DELIVERY_AMBIGUOUS` | 409 / false | 多个 correlation candidate，必须 quarantine/人工处置 |
| `APPROVAL_PROVIDER_PROTOCOL_ERROR` | 502 / by class | Upstream response 不符合 pinned schema，按分类决定是否可重试 |
| `APPROVAL_SUBJECT_UNSUPPORTED` | 409 / false | 当前未安装该 approval subject 的完整执行契约 |

迁移规则是 provider binding 持久化而不是运行时重解释：历史数据库行保持 `LOCAL`，已有 approval 继续使用创建时保存的 provider；配置变化只影响之后创建的 approval。缺少 `GATEWAY_APPROVAL_PROVIDER` 选择 `nyxid`；选择本地审批必须显式设置 `local`；其他值会启动失败。Nyx outage、invalid session、owner mismatch、missing Push、unknown status、expiry 或 ambiguity 都 fail closed，只阻断 write/readiness，不影响 health/docs/其他 read-only routes，也绝不触发自动 `local` fallback。

完整配置、incident 与 rollback 见 [NyxID Mobile Approval Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md#14-nyxid-mobile-approval-operations--nyxid-mobile-approval-运维)，受控验收步骤见 [Live Checklist](docs/nyxid-mobile-approval-live-checklist.md)，当前真实状态见 [Live Evidence](docs/nyxid-mobile-approval-live-evidence.md)。

## EOA 转账流程

以下命令中的本地决定 route 仅适用于已显式设置 `GATEWAY_APPROVAL_PROVIDER=local` 的环境；默认 `nyxid` 流程必须改由上节 Mobile 决定，不能调用本地决定 route。示例还要求已按 [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md#real-eoa-mode) 配置 real EOA worker、独立 AELF/tDVV RPC、余额 provider 和 `GATEWAY_WRITE_MODE=enabled`。生产环境由 NyxID 注入已验签 JWT；示例中的 `X-NyxID-User-Id` 只允许 non-production loopback 开发。

先创建 EOA，或把已有公开 wallet ID 填入 `WALLET_ID`：

```bash
export API_BASE_URL=http://127.0.0.1:8787
export GATEWAY_BEARER_TOKEN=local-dev-token
export NYX_USER_ID=local-demo-user

WALLET=$(curl -fsS -X POST "$API_BASE_URL/wallets" \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-Id: $NYX_USER_ID" \
  -H 'Content-Type: application/json' \
  -d "{\"walletType\":\"EOA\",\"label\":\"pilot-eoa\",\"idempotencyKey\":\"wallet-$(date +%s)\"}")
export WALLET_ID=$(jq -r '.walletId' <<<"$WALLET")
```

准备交易不会签名或广播。`amount` 是人类可读十进制 ELF 数量：

```bash
export TO_ADDRESS='ELF_RECIPIENT_ADDRESS_tDVV'
PREPARED=$(jq -n \
  --arg walletId "$WALLET_ID" \
  --arg to "$TO_ADDRESS" \
  --arg key "transfer-$(date +%s)" \
  '{fromWalletId:$walletId,to:$to,symbol:"ELF",amount:"0.01",chainId:"tDVV",idempotencyKey:$key}' \
  | curl -fsS -X POST "$API_BASE_URL/transfers/prepare" \
      -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
      -H "X-NyxID-User-Id: $NYX_USER_ID" \
      -H 'Content-Type: application/json' \
      --data-binary @-)

export PREPARE_ID=$(jq -r '.prepareId' <<<"$PREPARED")
export APPROVAL_ID=$(jq -r '.approvalId' <<<"$PREPARED")
```

检查摘要并由同一 owner 在本地审批，然后仅使用 `prepareId` 发送：

```bash
curl -fsS "$API_BASE_URL/approvals/$APPROVAL_ID" \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-Id: $NYX_USER_ID" | jq

curl -fsS -X POST "$API_BASE_URL/approvals/$APPROVAL_ID" \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-Id: $NYX_USER_ID" \
  -H 'Content-Type: application/json' \
  -d '{"decision":"APPROVE"}' | jq

SENT=$(curl -fsS -X POST "$API_BASE_URL/transfers/send" \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-Id: $NYX_USER_ID" \
  -H 'Content-Type: application/json' \
  -d "{\"prepareId\":\"$PREPARE_ID\"}")
echo "$SENT" | jq
```

如果响应包含 `txId`，查询链上状态：

```bash
export TX_ID=$(jq -r '.txId' <<<"$SENT")
curl -fsS "$API_BASE_URL/transactions/$TX_ID?chainId=tDVV" \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-Id: $NYX_USER_ID" | jq
```

同一 `prepareId` 的并发或重试请求不会重新签名；在途请求可能返回 `202 SEND_IN_PROGRESS`。不要把 private key、mnemonic、wallet password、keystore 或 raw signed transaction 放入请求、NyxID credential、日志或文档。

## 其他电脑验收

其他电脑不需要安装 Gateway、aelf skills、Portkey SDK、worker 或 Postgres；只需安装 `nyxid` CLI 与 `jq`，登录拥有该服务权限的 NyxID 账号。先运行只读 doctor：

```bash
bash scripts/nyxid-remote-doctor.sh
# 已安装项目依赖时也可运行：pnpm doctor:nyxid-remote
```

doctor 会脱敏检查登录、Credential Node route、38/38 catalog、JWT/JWKS、worker、real EOA、Postgres、AELF/tDVV、AelfScan、dispatch reconciler 与 poller，不会创建钱包、审批、签名或发送交易。安装、MCP 配置、read checks、tDVV EOA prepare -> approve -> send -> duplicate-send 验收和故障处理见 [NyxID 远程机器验收手册](docs/nyxid-remote-acceptance.md)。

v0.3.0 domain provider doctor 是另一个严格只读检查：它读取 dependency pins、import 已构建的 read-only bundles，并校验 endpoint/config 与 exact 72-operation contract。只有显式设置 `DOMAIN_PROVIDER_DOCTOR_BASE_URL` 时，它才向 Gateway 发出 `GET /health`、`GET /openapi.json` 和 `GET /admin/operator-readiness`。它不启动 Gateway、不迁移数据库、不创建 wallet/intent/approval/transaction，也不调用 prepare/send；admin token 仅进入 request header，永不输出。

```bash
pnpm build:provider-skills
pnpm doctor:domain-providers

# 可选：对已运行的私有 Gateway 做 GET-only readiness；token 从本地 secret store 注入。
DOMAIN_PROVIDER_DOCTOR_BASE_URL=http://127.0.0.1:8787 \
DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN="$LOCAL_ADMIN_TOKEN" \
pnpm doctor:domain-providers
```

每个 domain 分别报告 `read`、`prepare`、`send`。`NOT_RUN` 表示功能关闭或没有显式 live target；`BLOCKED_EXTERNAL` 表示必须先满足输出中的 prerequisite。完整 fixture 和回滚步骤见 [v0.3.0 live checklist](docs/v0.3.0-agent-capabilities-live-checklist.md)。

## OpenAPI / MCP 接口

下表由 `scripts/generate-api-docs.ts` 从运行时 OpenAPI 与 exact catalog contract 生成。NyxID 使用 `operationId` 生成 typed MCP tool，CI 会拒绝文档漂移。

<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->
### NyxID Exact Catalog (72)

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
| POST | `/dao/proposals/prepare` | `prepareAelfDaoProposal` |
| POST | `/dao/proposals/send` | `sendAelfDaoProposal` |
| POST | `/dao/votes/prepare` | `prepareAelfDaoVote` |
| POST | `/dao/votes/send` | `sendAelfDaoVote` |
| GET | `/nfts/collections/{symbol}` | `getAelfNftCollection` |
| GET | `/nfts/items/{symbol}` | `getAelfNftItem` |
| GET | `/nfts/items/{symbol}/market` | `getAelfNftMarketDetail` |
| GET | `/nfts/items/{symbol}/quote` | `getAelfNftPriceQuote` |
| POST | `/nfts/collections/prepare` | `prepareAelfNftCollectionCreate` |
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

所有 agent-facing `send` operation 的 request body 都只允许 `prepareId`，并设置 `additionalProperties: false`。每个 write 都必须经过 immutable prepare、同 owner 人工审批和 durable send；agent 不能在 send 时替换 route、contract、amount、recipient 或 provider payload。Provider 运行条件、admin identity 和 live 验证边界见 Operator Guide。

`POST /wallets` 和所有 write `*/prepare` 都要求 `idempotencyKey`。同步 EOA 创建返回 `201`；异步或 CA 注册返回 `202 provisioning`，随后查询 `getAelfWalletProvisioning`。并发调用同一 `prepareId` 的 `*/send` 返回 `202 SEND_IN_PROGRESS`，不会再次签名。CA write 还要求绑定该 prepare target 的 `READY` authorization session；`verificationCode` 和 guardian proof 为 `writeOnly` 单次输入，不进入 Gateway DB、日志、审计或 worker response。

72 个 operationId 均由 Gateway exact catalog 管理。固定 provider 版本包括 `@portkey/eoa-agent-skills@1.2.6`、`@portkey/ca-agent-skills@2.3.0`、`@blockchain-forever/aelf-node-skill@0.1.3`、`@aelfscan/agent-skills@0.2.2`、`@awaken-finance/agent-kit@1.2.4`、`@tomorrowdao/agent-skills@0.2.0` 和 `@eforest-finance/agent-skills@0.4.3`。Legacy `nyxIdRequiredCatalogOperations` 只保留 v0.2 的前 38 项兼容语义；runtime 与本文生成表使用 v0.3 的 72 项 contract。

### 仅本地路由

这些路由没有独立的 agent-facing operationId：

| Method | Path | 用途 |
| --- | --- | --- |
| GET | `/openapi.json` | Runtime OpenAPI 3.1 document |
| GET | `/docs` | Swagger UI |
| GET | `/admin/audit-dashboard` | Admin-only server-rendered audit UI |
| POST | `/approvals/{approvalId}/decision?decision=approve\|deny` | Local HTML form decision |

## 关键配置

| 配置 | 默认值/作用 |
| --- | --- |
| `GATEWAY_HOST` | `127.0.0.1`；不要无保护地暴露公网 |
| `GATEWAY_PORT` | `8787` |
| `GATEWAY_BEARER_TOKEN` | 所有 protected routes 必需 |
| `NYXID_IDENTITY_MODE` | production 必须为 `jwt`；`trusted_headers` 仅限非 production loopback |
| `NYXID_JWKS_URL` / `NYXID_ISSUER` / `NYXID_AUDIENCE` | NyxID JWT 验签边界 |
| `NYXID_REQUIRED_DELEGATION_SCOPE` | 写入 delegation JWT 必须包含的 scope |
| `GATEWAY_ADMIN_NYX_USER_IDS` | 已验签 JWT `sub` 的本地 admin allowlist |
| `GATEWAY_WRITE_MODE` | emergency write kill switch；production 和 `.env.example` 默认 `disabled`，写入需显式启用 |
| `GATEWAY_STORAGE_BACKEND` | `sqlite` 或 `postgres` |
| `GATEWAY_DB_PATH` | SQLite 文件路径 |
| `GATEWAY_POSTGRES_CONNECTION_STRING` | production Postgres DSN；release test 不允许 skip |
| `EOA_PROVIDER_MODE` | `mock` 或 `real` |
| `PORTKEY_EOA_WALLET_DIR` | Real EOA local wallet directory |
| `PORTKEY_EOA_WALLET_CONTEXT_PATH` | Real EOA local context path |
| `PORTKEY_EOA_WALLET_PASSWORD_SOURCE` | `env:ENV_VAR_NAME`，不能填写 secret value |
| `PORTKEY_CA_WALLET_PASSWORD_SOURCE` | CA manager keystore password 的 `env:ENV_VAR_NAME` source |
| `PORTKEY_WORKER_SOCKET_PATH` | Gateway 与 worker 的 owner-only Unix socket |
| `PORTKEY_WORKER_DATA_DIR` | 加密 dispatch/CA state journal 目录 |
| `PORTKEY_WORKER_JOURNAL_KEY_SOURCE` | 32-byte journal key 的 `env:ENV_VAR_NAME` source |
| `AELF_NODE_AELF_RPC_URL` | AELF chain RPC；不得静默复用 tDVV URL |
| `AELF_NODE_TDVV_RPC_URL` | tDVV chain RPC；不得静默复用 AELF URL |
| `AELF_NODE_ROUTING_MODE` | production 必须为 `strict`；旧单 URL 仅保留一个版本显式兼容 |
| `AELFSCAN_API_BASE_URL` | AelfScan-compatible HTTP provider base URL |
| `PORTKEY_ASSET_API_BASE_URL` | Portfolio/token provider base URL |
| `READ_PROVIDER_TIMEOUT_MS` | read provider timeout；配合 circuit breaker 配置 |
| `PORTKEY_CA_ENABLED` | CA wallet create，默认 `false` |
| `PORTKEY_CA_RECOVERY_ENABLED` | CA recover，默认 `false` |
| `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED` | Guardian mutation，默认 `false` |
| `CONTRACT_WRITE_ENABLED` | Contract write，默认 `false` |
| `CONTRACT_ALLOWLIST_JSON` | Structured contract/method/params allowlist |
| `GATEWAY_ADVANCED_APPROVAL_POLICY_JSON` | Daily/weekly limit、address book 等策略 |
| `TX_POLLER_ENABLED` | Transaction reconciliation worker，默认 `false` |
| `AWAKEN_PROVIDER_ENABLED` / `AWAKEN_API_BASE_URL` | Awaken read flag 与 reviewed API endpoint |
| `AWAKEN_WRITE_ENABLED_AELF` / `AWAKEN_WRITE_ENABLED_TDVV` | Per-chain swap write flag；默认 `false` |
| `AWAKEN_*_TOKEN_CONTRACT` / `AWAKEN_*_SWAP_HOOK_CONTRACT` | Per-chain exact contracts；write-enabled 时必填 |
| `AWAKEN_ALLOWANCE_MODE` / `AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON` / `AWAKEN_MAX_SLIPPAGE_BPS` | 只允许 `exact` allowance，并限制 token amount 与 slippage |
| `TOMORROWDAO_PROVIDER_ENABLED` / `TOMORROWDAO_API_BASE_URL` / `TOMORROWDAO_AUTH_BASE_URL` | DAO read/write endpoints；write-enabled 时 auth endpoint 必填 |
| `TOMORROWDAO_WRITE_ENABLED_*` / `TOMORROWDAO_*_DAO_CONTRACT` / `*_PROPOSAL_CONTRACT` / `*_VOTE_CONTRACT` | Per-chain DAO write 与 exact contracts |
| `TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST` / `TOMORROWDAO_MAX_VOTE_AMOUNT` | Proposal target allowlist 与 vote cap |
| `EFOREST_PROVIDER_ENABLED` / `EFOREST_API_BASE_URL` / `EFOREST_CMS_BASE_URL` | NFT read/API/CMS endpoints；write-enabled 时 CMS 必填 |
| `EFOREST_WRITE_ENABLED_*` / `EFOREST_*_COLLECTION_CONTRACT` / `*_MULTITOKEN_CONTRACT` / `*_MARKET_CONTRACT` | Per-chain NFT write 与 exact contracts |
| `EFOREST_MAX_SUPPLY` / `EFOREST_MAX_PAYMENT_BY_SYMBOL_JSON` / `EFOREST_ALLOWED_SYMBOL_PREFIXES` | Collection supply、purchase cap 与允许创建的 symbol prefix |
| `DOMAIN_PROVIDER_DOCTOR_BASE_URL` / `DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN` | 可选 GET-only live readiness target/token；doctor 永不输出 token |

完整配置、Postgres、NyxID Credential Node 和 rollback 说明见 [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)。

## 明确不支持或尚未完成

- Agent-facing private key/mnemonic/keystore export、wallet backup/import/delete。
- Raw arbitrary contract send、raw CA forward call、unlimited approve。
- Generic provider-native/MCP dispatcher、unbounded allowance、未经 Gateway prepare/approval/send 的 DEX/DAO/NFT write。
- 超出 private Gateway 范围的 public/operator SaaS dashboard。
- Hardware wallet、MPC、external signer daemon。
- Hosted NyxID live proof 仍是人工 evidence；live CA mutation 和 real mainnet tiny-amount write 尚未完成。
- CA/API live registration、guardian provider SLA 与主网 write 仍需要受控环境 release evidence。
- Mainnet CA/contract write 不属于 0.2.0 pilot gate。
- DAO/NFT live writes 在没有真实 proposer/voter/creator/owner 权限和可丢失测试资产时为 `BLOCKED_EXTERNAL`；不得用 mainnet action 代替。

## 验证

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm test:provider
pnpm test:coverage
pnpm verify:catalog
pnpm verify:completion
pnpm smoke:load
pnpm audit:dependencies
pnpm doctor:domain-providers
GATEWAY_POSTGRES_TEST_DSN=postgresql://... pnpm verify:release
```

2026-07-13 的 v0.2 release baseline 曾在 revision `273cd35` 和真实 PostgreSQL 16.14 下通过当时的 17 个 gate。v0.3 的逐项结果、当前 dependency-audit blocker 与外部 live prerequisites 以[能力证据](docs/v0.3.0-agent-capabilities-live-evidence.md)为准；历史数字不得替代当前验证，也不会静默忽略新增 finding。

当前自动化已覆盖 schema、JWT negative cases、owner isolation、redaction、provider contract、双链 strict routing、100 并发 send、五阶段 crash recovery、双实例 Postgres single dispatch、coverage threshold 和 exact catalog。hosted NyxID + tDVV EOA 已完成人工 live proof；尚缺 CA、AELF 受控 live 操作与连续 48 小时观察，不能以本地测试替代。

## 相关文档

- [工作流与审批目录](docs/workflow-approval-catalog.md)：钱包、Awaken、NFT、Token、DAO、CA 与跨链场景的当前能力和审批次数
- [工作流审批模型](docs/workflow-approval-model.md)：一次有界审批、多子交易执行、恢复与重新审批规则
- [工作流交互指南](docs/workflow-interaction-guide.md)：各场景当前步骤与优化后的用户交互
- [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)
- [Security Review](docs/security-review.md)
- [Original Plan Completion Audit](docs/completion-audit.md)
- [NyxID Credential Node Live Checklist](docs/nyxid-credential-node-live-checklist.md)
- [NyxID Remote Machine Acceptance](docs/nyxid-remote-acceptance.md)
- [v0.2.0 Live Pilot Checklist](docs/v0.2.0-live-pilot-checklist.md)
- [v0.2.0 Release Evidence](docs/v0.2.0-release-evidence.md)
- [v0.3.0 Agent Capabilities Live Checklist](docs/v0.3.0-agent-capabilities-live-checklist.md)
- [v0.3.0 Agent Capabilities Live Evidence](docs/v0.3.0-agent-capabilities-live-evidence.md)
- [Project Review 2026-07-10](docs/project-review-2026-07-10.md)
- [Open-Source Readiness Review 2026-08-03](docs/open-source-readiness-review-2026-08-03.md)
- [NyxID](https://github.com/ChronoAIProject/NyxID)
- [aelf Skills Hub](https://github.com/AElfProject/aelf-skills)
- [Portkey EOA Agent Skills](https://github.com/Portkey-Wallet/eoa-agent-skills)
- [AelfScan Skill](https://github.com/AelfScanProject/aelfscan-skill)
- [aelf Node Skill](https://github.com/AElfProject/aelf-node-skill)

## 安全报告

不要在公开 issue 中提交 credential、wallet material 或 signed transaction。私密漏洞报告方式和支持版本见 [SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE)
