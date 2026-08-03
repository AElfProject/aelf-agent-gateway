# NyxID 远程机器验收手册

本文用于在另一台电脑上，通过 hosted NyxID 验收运行在 Gateway 主机上的 `aelf-wallet-gateway`。所有示例均为脱敏模板，不包含 Gateway bearer token、NyxID token、JWT、钱包密码、private key、mnemonic、keystore 或真实地址。

## 1. 验收边界

远程电脑只需要：

- `nyxid` CLI
- `jq`
- 能访问 hosted NyxID 的网络
- 已获得 `aelf-wallet-gateway` 服务权限的 NyxID 账号

远程电脑不需要安装 Gateway、Postgres、Bun worker、aelf skills、Portkey SDK，也不需要开放 Gateway 的 `8787` 端口。Gateway、worker、钱包材料和 provider 依赖继续只运行在 Gateway 主机；NyxID Credential Node 通过 outbound route 转发请求。

当前个人服务默认只对同一个 NyxID 账号可见。若其他验收人使用不同账号，需要先将服务迁入 NyxID organization/shared service，并在 Gateway 主机的 `GATEWAY_ADMIN_NYX_USER_IDS` 中按需加入已验签的 `sub`。不要通过伪造 `X-NyxID-*` headers 授权。

## 2. 安装并登录 NyxID

NyxID 官方 CLI 安装命令：

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/ChronoAIProject/NyxID/main/skills/nyxid/scripts/install.sh)"
```

确认 CLI 与 JSON 工具可用：

```bash
nyxid --version
jq --version
```

登录 hosted NyxID，并在浏览器中完成授权：

```bash
nyxid login
nyxid whoami
```

不要把 `nyxid whoami --output json`、MCP config、access token 或登录缓存粘贴到 issue、聊天记录或验收证据中。

## 3. 运行只读 Doctor

进入本仓库目录后运行：

```bash
bash scripts/nyxid-remote-doctor.sh
```

已经安装项目依赖时，也可以使用：

```bash
pnpm doctor:nyxid-remote
```

doctor 仅调用 read-only API，不会创建钱包、审批、签名或发送交易。默认检查：

1. `nyxid` 与 `jq` 可用。
2. NyxID 登录有效，但不打印身份。
3. `aelf-wallet-gateway` 可发现且 Credential Node route 在线。
4. Gateway health 成功。
5. OpenAPI exact catalog 为 38/38。
6. AELF 与 tDVV 均启用。
7. JWT/JWKS、managed worker、real EOA、Postgres、strict node routing、AelfScan、dispatch reconciler、poller 全部 ready，`unknownCount=0`。
8. tDVV AelfScan statistics 可读。
9. wallet metadata 可读且不含禁止的 secret fields。

预期结果为 `0 failed`，并以 exit code `0` 退出。非 admin 验收账号可运行：

```bash
bash scripts/nyxid-remote-doctor.sh --skip-admin
```

此模式会把无权读取 operator readiness 记为 `WARN`。它只能证明普通用户读取链路，不能替代 admin/production readiness 验收。

可选地检查某个归属于当前 NyxID identity 的钱包余额；doctor 不打印余额或 wallet metadata：

```bash
bash scripts/nyxid-remote-doctor.sh \
  --wallet-id 'wlt_REDACTED' \
  --chain-id tDVV
```

## 4. 手工只读验收

以下命令应全部成功：

```bash
nyxid proxy discover --output json
nyxid proxy request aelf-wallet-gateway health --output json
nyxid proxy request aelf-wallet-gateway chains --output json
nyxid proxy request aelf-wallet-gateway wallets --output json
nyxid proxy request aelf-wallet-gateway \
  'explorer/statistics?chainId=tDVV' \
  --output json
```

验收证据只记录：日期、doctor 汇总、operation count、status、HTTP/error code 和脱敏 Trace ID。不要保存完整 `wallets`、`whoami`、JWT、MCP config 或 shell history。

## 5. 配置 MCP Client

生成目标 client 的配置：

```bash
nyxid mcp config --tool generic
```

也可以将 `generic` 替换为当前 CLI 支持的 `cursor`、`claude-code` 或 `vscode`。该命令的输出可能包含本机认证配置，只放入目标 client 的本地配置，不进入仓库、工单或聊天。

在 MCP client 中依次调用：

1. `getAelfGatewayHealth`
2. `getAelfChains`
3. `listAelfWallets`
4. `getAelfBalance`，参数使用当前 identity 已拥有的钱包和 `chainId=tDVV`
5. `getAelfscanStatistics`，参数使用 `chainId=tDVV`

完整的 38 个 tool 名称与 HTTP 路径见 [README 接口清单](../README.md#nyxid-exact-catalog-38)。

## 6. tDVV EOA 写入验收

此步骤会产生真实 tDVV 链上交易，只能使用已授权的测试钱包、目标地址和极小金额。doctor 不执行本节。

### 6.1 设置本机临时变量

从 `listAelfWallets` 选择当前 identity 拥有、已有 tDVV ELF 的 EOA。不要使用文档中的示例值：

```bash
export SOURCE_WALLET_ID='wlt_REDACTED'
export DESTINATION_ADDRESS='ELF_REDACTED_tDVV'
export TEST_AMOUNT='0.001'
export IDEMPOTENCY_KEY="remote-accept-$(date +%s)"
```

确认 operator readiness 的 `writeMode.status` 是 `ready`，并读取发送前余额：

```bash
nyxid proxy request aelf-wallet-gateway \
  admin/operator-readiness \
  --output json

nyxid proxy request aelf-wallet-gateway \
  "balances?walletId=${SOURCE_WALLET_ID}&chainId=tDVV&symbol=ELF" \
  --output json
```

### 6.2 Prepare

```bash
PREPARED=$(nyxid proxy request aelf-wallet-gateway \
  transfers/prepare \
  --method POST \
  --data "$(jq -nc \
    --arg walletId "$SOURCE_WALLET_ID" \
    --arg to "$DESTINATION_ADDRESS" \
    --arg amount "$TEST_AMOUNT" \
    --arg key "$IDEMPOTENCY_KEY" \
    '{fromWalletId:$walletId,to:$to,symbol:"ELF",amount:$amount,chainId:"tDVV",idempotencyKey:$key}')" \
  --output json)

PREPARE_ID=$(jq -r '.prepareId' <<<"$PREPARED")
APPROVAL_ID=$(jq -r '.approvalId' <<<"$PREPARED")
```

`PREPARE_ID` 或 `APPROVAL_ID` 为 `null` 时立即停止，不要重新生成不同的 intent；先根据 response 的 operator-safe error 与 Trace ID 排障。

### 6.3 人工复核与批准

```bash
nyxid proxy request aelf-wallet-gateway \
  "approvals/${APPROVAL_ID}" \
  --output json
```

人工确认 source wallet、destination、symbol、amount、chainId 和 fee estimate 后再批准：

```bash
nyxid proxy request aelf-wallet-gateway \
  "approvals/${APPROVAL_ID}" \
  --method POST \
  --data '{"decision":"APPROVE"}' \
  --output json
```

### 6.4 Send、轮询与 exactly-once

首次发送只提交 `prepareId`：

```bash
SEND_RESULT=$(nyxid proxy request aelf-wallet-gateway \
  transfers/send \
  --method POST \
  --data "$(jq -nc --arg prepareId "$PREPARE_ID" '{prepareId:$prepareId}')" \
  --output json)

TX_ID=$(jq -r '.txId' <<<"$SEND_RESULT")
```

若返回 `SEND_IN_PROGRESS`，等待后只重试同一个 `prepareId`，绝不能重新 prepare。取得 `TX_ID` 后查询链上结果：

```bash
nyxid proxy request aelf-wallet-gateway \
  "transactions/${TX_ID}" \
  --output json
```

再发送一次完全相同的 `prepareId`，验证返回同一个 `txId`：

```bash
DUPLICATE_RESULT=$(nyxid proxy request aelf-wallet-gateway \
  transfers/send \
  --method POST \
  --data "$(jq -nc --arg prepareId "$PREPARE_ID" '{prepareId:$prepareId}')" \
  --output json)

jq -en \
  --arg first "$TX_ID" \
  --arg duplicate "$(jq -r '.txId' <<<"$DUPLICATE_RESULT")" \
  '$first != "null" and $first == $duplicate'
```

写入验收通过条件：

- transaction 最终为 confirmed/mined success。
- 相同 `prepareId` 的两次 send 返回同一个 `txId`。
- operator readiness 仍为 `ready`，`dispatch.unknownCount=0`。
- 链上只有一笔副作用。
- response、日志和证据中没有 private key、mnemonic、keystore、wallet password 或 raw signed transaction。

## 7. 验收 Checklist

| 项目 | 通过标准 |
| --- | --- |
| NyxID login | `whoami` 成功，证据不包含身份详情 |
| Service discovery | 找到 `aelf-wallet-gateway` |
| Credential Node route | health 通过 NyxID 返回成功 |
| Exact catalog | 38/38，无额外 operationId |
| Identity | JWT + JWKS ready |
| Admin | 已验签 `sub` 才能读取 operator endpoints |
| Write mode | 试点时为 `enabled/ready` |
| Worker | managed、configured、healthy |
| EOA | real provider ready |
| Storage | Postgres ready，migration current |
| Node routing | AELF/tDVV strict routing ready |
| AelfScan | official SDK ready，tDVV read 成功 |
| Dispatch | reconciler enabled，unknown count 0 |
| Poller | enabled/ready |
| Secret boundary | doctor 与 API response 零 secret fields |
| Read MCP | 5 个基础 read tools 成功 |
| Write MCP/API | prepare -> approve -> send -> confirmed |
| Exactly-once | duplicate send 得到同一 txId，单一链上副作用 |

## 8. 常见故障

| 现象 | 含义与处理 |
| --- | --- |
| Service not discovered | 当前 NyxID 账号没有该个人/组织服务权限，或服务 binding 未生效 |
| Node route unavailable / 502 | Gateway 主机、Credential Node daemon 或本地 Gateway 不在线 |
| `Gateway bearer token is required` / 401 | Node-local `Authorization: Bearer ...` credential 未注入；只在 Gateway 主机修复 credential store |
| JWT issuer/audience/scope error / 401 | hosted NyxID delegation 与 Gateway JWT 配置不一致；不要改用 trusted headers |
| FORBIDDEN / 403 | 当前已验签 `sub` 不在 admin allowlist，或 wallet owner 不匹配 |
| WRITE_DISABLED / 423 | Gateway emergency write switch 已关闭；只由 operator 在主机侧评估后开启 |
| Catalog mismatch | Gateway/OpenAPI/NyxID service cache 版本漂移；先验证本地 catalog，再刷新 binding |
| `SEND_IN_PROGRESS` / 202 | dispatch 已被 claim；等待并重试同一个 `prepareId` |
| `DISPATCH_UNKNOWN` | 立即停止写入验收，保持 worker/journal/DB，不要重新 prepare 或清库 |

当前 hosted NyxID v0.8 的兼容试点使用 `proxy:*` delegation scope；它能完成 EOA 全流程，但不等于 dedicated `wallet:write` least-privilege release gate。该限制必须继续记录为 production blocker，不能仅凭 doctor 通过而关闭。

## 9. 紧急停止与回滚

远程验收机不执行回滚。发生未知 dispatch、scope 异常、secret finding 或重复链上副作用时，由 Gateway operator：

1. 设置 `GATEWAY_WRITE_MODE=disabled` 并重启/滚动 Gateway。
2. 等待或人工核对所有 in-flight `tx_dispatches`。
3. 保留 Postgres、worker journal、audit 和 Trace ID 证据，不删除钱包材料或 dispatch 数据。
4. 写入恢复前重新运行 security、catalog、doctor 和单笔受控验收。

NyxID CLI 的安装与 MCP 能力以[官方 NyxID 仓库](https://github.com/ChronoAIProject/NyxID)为准。
