# Quickstart: NyxID aelf Wallet Gateway

**Mission**: `1-nyxid-aelf-wallet-gateway-01KX0Q5W`  
**Audience**: Admin/operator validating local Gateway + NyxID routing.

## 1. Install Runtime Dependencies

Use Node.js 20+ and pnpm. In Codex desktop, a bundled pnpm is available at:

```bash
/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/bin/pnpm
```

After implementation:

```bash
pnpm install
pnpm test
pnpm build
```

## 2. Configure Gateway

Create `.env` from `.env.example` after implementation:

```bash
NODE_ENV=development
PORT=8787
HOST=127.0.0.1

GATEWAY_BEARER_TOKEN=local-dev-token

PORTKEY_NETWORK=mainnet
PORTKEY_WALLET_DIR=~/.portkey/eoa/wallets
PORTKEY_SKILL_WALLET_CONTEXT_PATH=~/.portkey/skill-wallet/context.v1.json

AELF_NODE_AELF_RPC_URL=https://aelf-public-node.aelf.io
AELF_NODE_TDVV_RPC_URL=https://tdvv-public-node.aelf.io
AELFSCAN_API_BASE_URL=https://aelfscan.io

DB_URL=file:./data/gateway.sqlite
APPROVAL_TTL_SECONDS=300
MAX_SINGLE_TRANSFER_HUMAN=5
MAX_DAILY_TRANSFER_HUMAN=20
```

Do not put private keys, mnemonics, wallet passwords, raw keystores, or NyxID delegation tokens in `.env.example`.

## 3. Start Gateway Locally

```bash
pnpm dev
```

Expected:

```text
Gateway listening on http://127.0.0.1:8787
OpenAPI available at http://127.0.0.1:8787/openapi.json
```

## 4. Verify Local Contract

```bash
curl -fsS http://127.0.0.1:8787/health \
  -H "Authorization: Bearer local-dev-token"

curl -fsS http://127.0.0.1:8787/chains \
  -H "Authorization: Bearer local-dev-token"

curl -fsS http://127.0.0.1:8787/openapi.json \
  -H "Authorization: Bearer local-dev-token"
```

All responses must include or map to a `traceId`.

## 5. Register NyxID Custom Service

When NyxID can directly reach the Gateway in local development:

```bash
GATEWAY_TOKEN="$(cat ~/.aelf-wallet-gateway-token)" \
nyxid service add --custom \
  --slug aelf-wallet-gateway \
  --label "aelf Wallet Gateway" \
  --endpoint-url "http://127.0.0.1:8787" \
  --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
  --auth-method bearer \
  --auth-key-name "Authorization" \
  --credential-env GATEWAY_TOKEN
```

Verify typed tools:

```bash
nyxid catalog endpoints aelf-wallet-gateway
```

Expected operation IDs include:

```text
getAelfGatewayHealth
getAelfChains
createAelfWallet
listAelfWallets
getAelfWallet
getAelfBalance
prepareAelfTransfer
sendAelfTransfer
getAelfTransactionResult
searchAelfscan
getAelfscanAddressDetail
getAelfscanTransactionDetail
```

## 6. Route Through Credential Node

For localhost/private routing, register and start the node:

```bash
nyxid node register \
  --token nyx_nreg_... \
  --url wss://YOUR_NYXID_HOST/api/v1/nodes/ws

nyxid node list

nyxid service add --custom \
  --slug aelf-wallet-gateway \
  --label "aelf Wallet Gateway" \
  --endpoint-url "http://127.0.0.1:8787" \
  --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
  --auth-method bearer \
  --auth-key-name "Authorization" \
  --via-node NODE_ID

nyxid node credentials add \
  --service aelf-wallet-gateway \
  --url "http://127.0.0.1:8787" \
  --header "Authorization" \
  --secret-format bearer

nyxid node daemon install
nyxid node daemon start
```

Expected:

- NyxID audit log shows node-routed calls.
- Gateway remains bound to localhost/private network.
- Gateway token and wallet signing credentials remain local/private.

## 7. Validate Safe Wallet Flow

Create EOA wallet:

```bash
curl -fsS http://127.0.0.1:8787/wallets \
  -H "Authorization: Bearer local-dev-token" \
  -H "Content-Type: application/json" \
  -d '{"walletType":"EOA","label":"default","chainIds":["AELF","tDVV"]}'
```

Required checks:

- Response contains `walletId`, `baseAddress`, `addresses`, `secretExported:false`.
- Response does not contain `privateKey`, `mnemonic`, `walletPassword`, `rawKeystore`, or `Authorization`.

Query balance:

```bash
curl -fsS "http://127.0.0.1:8787/balances?walletId=wlt_x&symbol=ELF&chainId=AELF" \
  -H "Authorization: Bearer local-dev-token"
```

## 8. Validate Transfer Approval

Prepare transfer:

```bash
curl -fsS http://127.0.0.1:8787/transfers/prepare \
  -H "Authorization: Bearer local-dev-token" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"wlt_x","to":"ELF_xxx_AELF","symbol":"ELF","amount":"1","chainId":"AELF","idempotencyKey":"demo-1"}'
```

Expected:

- Response status is `PENDING_APPROVAL`.
- Response includes `prepareId`, risk summary, expiration and approval URL.

Attempt send before approval:

```bash
curl -fsS http://127.0.0.1:8787/transfers/send \
  -H "Authorization: Bearer local-dev-token" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"prep_x"}'
```

Expected:

- Fails with `APPROVAL_REQUIRED`.
- No signing or broadcast occurs.

Approve locally, then send:

```bash
curl -fsS http://127.0.0.1:8787/approvals/appr_x \
  -H "Authorization: Bearer local-dev-token" \
  -H "Content-Type: application/json" \
  -d '{"decision":"APPROVE"}'

curl -fsS http://127.0.0.1:8787/transfers/send \
  -H "Authorization: Bearer local-dev-token" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"prep_x"}'
```

Required checks:

- `send` request has no mutable transfer parameters.
- Duplicate send returns the same txId/status without rebroadcasting.
- Audit contains traceId, user/agent, wallet, chain, risk, approval and tx status.

## 9. Security Gate

Before accepting any implementation:

```bash
pnpm test:security
pnpm test:contract
pnpm test:integration
```

Security assertions:

- 0 secret findings in API response fixtures.
- 0 secret findings in logs/audit fixtures.
- Forbidden tools absent from OpenAPI and NyxID tool list.
- All write operations require prepare + approval + send.
