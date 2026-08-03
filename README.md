# aelf Agent Gateway

[中文](README.md) | [English](README_EN.md)

本项目是运行在本地或私有网络中的 aelf agent 查询与执行网关。AI agent 通过 NyxID 暴露的 OpenAPI/MCP tools 查询链、资产和交易，或提交钱包与合约操作意图；Gateway 负责 provider routing、身份边界、参数校验、风控、人工审批、审计以及本地 signer 调用。

核心安全原则：private key、mnemonic、wallet password、raw keystore、raw signed transaction 和 signer internals 不进入 NyxID，不出现在 agent-facing API、日志或审计导出中。

> 当前交付状态：0.2.0 已在仓库内提供隔离 provider worker、EOA/CA provisioning、CA guardian auth、durable exactly-once dispatch，并通过真实 PostgreSQL 16.14 的 repository 与双实例 single-dispatch 测试。hosted NyxID + tDVV EOA prepare/approve/send/duplicate-send 已完成 live proof；dedicated `wallet:write` scope、CA live、受控 AELF 小额资金和连续 48 小时观察仍为 release blocker，详见 [发布证据](docs/v0.2.0-release-evidence.md)。

## 架构

```text
AI Agent
  -> NyxID OpenAPI/MCP tool
  -> NyxID Credential Node (localhost/private routing)
  -> aelf-agent-gateway
       -> 0600 Unix socket -> isolated Portkey EOA/CA worker
       -> aelf node / AelfScan provider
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
| NyxID operation catalog | 已实现 | 38 个 operationId exact allowlist；未知工具 fail closed |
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
| Durable dispatch | 已实现 | 原子 claim；加密 signed transaction journal；并发/restart 不重复签名 |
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
pnpm dev
```

默认监听 `http://127.0.0.1:8787`。启动脚本不会自动加载 `.env`；需要由 shell、process manager、container runtime 或 secret manager 注入环境变量。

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

## EOA 转账流程

以下示例仅用于已按 [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md#real-eoa-mode) 配置 real EOA worker、独立 AELF/tDVV RPC、余额 provider 和 `GATEWAY_WRITE_MODE=enabled` 的环境。生产环境由 NyxID 注入已验签 JWT；示例中的 `X-NyxID-User-Id` 只允许 non-production loopback 开发。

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

## OpenAPI / MCP 接口

下表由 `scripts/generate-api-docs.ts` 从运行时 OpenAPI 与 exact catalog contract 生成。NyxID 使用 `operationId` 生成 typed MCP tool，CI 会拒绝文档漂移。

<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->
### NyxID Exact Catalog (38)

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
<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->

所有四个 `send` operation 的 agent-facing request body 都只允许 `prepareId`，并设置 `additionalProperties: false`。Provider 运行条件、admin identity 和 live 验证边界见 Operator Guide。

`POST /wallets` 和四类 `*/prepare` 都要求 `idempotencyKey`。同步 EOA 创建返回 `201`；异步或 CA 注册返回 `202 provisioning`，随后查询 `getAelfWalletProvisioning`。并发调用同一 `prepareId` 的 `*/send` 返回 `202 SEND_IN_PROGRESS`，不会再次签名。CA write 还要求绑定该 `prepareId` 的 `READY` authorization session；`verificationCode` 和 guardian proof 为 `writeOnly` 单次输入，不进入 Gateway DB、日志、审计或 worker response。

38 个 operationId 均装配 concrete provider。固定 provider 版本为 `@portkey/eoa-agent-skills@1.2.6`、`@portkey/ca-agent-skills@2.3.0`、`@blockchain-forever/aelf-node-skill@0.1.3` 和 `@aelfscan/agent-skills@0.2.2`。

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

完整配置、Postgres、NyxID Credential Node 和 rollback 说明见 [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)。

## 明确不支持或尚未完成

- Agent-facing private key/mnemonic/keystore export、wallet backup/import/delete。
- Raw arbitrary contract send、raw CA forward call、unlimited approve。
- Cross-chain/eBridge、Awaken DEX、DAO/governance writes。
- Mobile push approval、public/operator SaaS dashboard。
- Hardware wallet、MPC、external signer daemon。
- Hosted NyxID live proof 仍是人工 evidence；live CA mutation 和 real mainnet tiny-amount write 尚未完成。
- CA/API live registration、guardian provider SLA 与主网 write 仍需要受控环境 release evidence。
- Mainnet CA/contract write 不属于 0.2.0 pilot gate。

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
GATEWAY_POSTGRES_TEST_DSN=postgresql://... pnpm verify:release
```

截至 2026-07-13，release gate 在 revision `273cd35` 和真实 PostgreSQL 16.14 下 17/17 通过：83 个 test files、709 tests；coverage 为 statements 86.84%、branches 80.43%、functions 93.33%、lines 86.92%，dispatch/auth/redaction 高风险模块门槛也通过。Dependency audit 对 `elliptic` transitive low finding 和仅影响未使用 Windows static-file path 的 `@hono/node-server` moderate finding 使用有理由、可过期的精确 allowlist，不会静默忽略新增 finding。

当前自动化已覆盖 schema、JWT negative cases、owner isolation、redaction、provider contract、双链 strict routing、100 并发 send、五阶段 crash recovery、双实例 Postgres single dispatch、coverage threshold 和 exact catalog。hosted NyxID + tDVV EOA 已完成人工 live proof；尚缺 CA、AELF 受控 live 操作与连续 48 小时观察，不能以本地测试替代。

## 相关文档

- [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md)
- [Security Review](docs/security-review.md)
- [Original Plan Completion Audit](docs/completion-audit.md)
- [NyxID Credential Node Live Checklist](docs/nyxid-credential-node-live-checklist.md)
- [NyxID Remote Machine Acceptance](docs/nyxid-remote-acceptance.md)
- [v0.2.0 Live Pilot Checklist](docs/v0.2.0-live-pilot-checklist.md)
- [v0.2.0 Release Evidence](docs/v0.2.0-release-evidence.md)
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
