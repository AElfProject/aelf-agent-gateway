# aelf Agent Gateway

[中文](README.md) | [English](README_EN.md)

aelf Agent Gateway is a local or private-network query and execution gateway for AI agents. Agents use typed OpenAPI/MCP tools through NyxID to query chains, assets, and transactions or to submit governed wallet and contract intents. The Gateway owns provider routing, identity verification, validation, risk policy, human approval, auditing, and access to the local signer.

Security boundary: private keys, mnemonics, wallet passwords, raw keystores, raw signed transactions, and signer internals never enter NyxID and are never returned by agent-facing APIs, logs, or audit exports.

> Release status: version 0.2.0 includes an isolated provider worker, EOA/CA provisioning, CA guardian authorization, and durable exactly-once dispatch. Repository and two-instance single-dispatch tests pass against PostgreSQL 16.14. Hosted NyxID plus the tDVV EOA prepare/approve/send/duplicate-send flow has live evidence. A dedicated `wallet:write` scope, live CA validation, a controlled AELF transfer, and a 48-hour observation window remain release blockers. See the [release evidence](docs/v0.2.0-release-evidence.md).

## Architecture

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

The Gateway is not a wallet application and does not expose raw Portkey or aelf tools to agents. Every on-chain write follows this workflow:

```text
prepare -> human approval -> send(prepareId only) -> transaction polling
```

## Capabilities

| Capability | Status | Notes |
| --- | --- | --- |
| Fastify REST API, OpenAPI 3.1, Swagger UI | Implemented | `/openapi.json`, `/docs` |
| NyxID operation catalog | Implemented | Exact allowlist of 38 operationIds; unknown tools fail closed |
| Bearer auth, NyxID JWT/delegation, owner isolation | Implemented | Production verifies signature, issuer, audience, scope, and expiry |
| SQLite persistence | Implemented | Default: `data/aelf-agent-gateway.sqlite` |
| Postgres persistence | Tested with a real database | Repository contract and two-instance single-dispatch tests pass |
| Wallet list/get/active metadata | Implemented | Public metadata only |
| EOA create/balance/fee/transfer | Local worker integration | Uses `@portkey/eoa-agent-skills@1.2.6` |
| Transaction result and poller | Requires aelf nodes | AELF and tDVV use separate, strict RPC routing |
| AelfScan read operations | Concrete provider | Uses `@aelfscan/agent-skills@0.2.2` |
| Portfolio and token list | Concrete provider | Timeout and circuit breaker included |
| Contract view/write allowlist | Concrete provider, default off | Writes require an exact allowlist and approval |
| Portkey CA create/auth/write | Local worker, default off | Uses `@portkey/ca-agent-skills@2.3.0`; live CA validation is pending |
| Durable dispatch | Implemented | Atomic claim and encrypted signed-transaction journal |
| Local approval and admin audit UI/export | Implemented | Protected by bearer auth and owner/admin identity |
| Secret scan, redaction, and CI gates | Implemented | Build, contract, security, provider, coverage, Postgres, dependency, and load gates |

`EOA_PROVIDER_MODE=mock` is a local-safe/provider-disabled mode. It does not create fake wallets or simulate broadcasts. Automated tests inject explicit fake providers.

## Quick Start

Requirements: Node.js 20+, pnpm 11, Bun 1.x, and `jq`. The production release gate also requires a real PostgreSQL instance; SQLite is for local development only.

### 1. Install

```bash
pnpm install --frozen-lockfile
```

### 2. Start In Local-Safe Mode

This setup binds to loopback, uses SQLite, and permits local `trusted_headers` identity. The provider worker is disabled by default, so this mode does not create real wallets or broadcast transactions.

```bash
export NODE_ENV=development
export GATEWAY_HOST=127.0.0.1
export GATEWAY_BEARER_TOKEN=local-dev-token
export NYXID_IDENTITY_MODE=trusted_headers
export EOA_PROVIDER_MODE=mock
pnpm dev
```

The default URL is `http://127.0.0.1:8787`. The startup script does not load `.env` automatically; inject configuration through the shell, process manager, container runtime, or secret manager.

### 3. Check The Service And Read APIs

```bash
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/openapi.json
curl -fsS http://127.0.0.1:8787/chains \
  -H 'Authorization: Bearer local-dev-token'
curl -fsS http://127.0.0.1:8787/wallets \
  -H 'Authorization: Bearer local-dev-token' \
  -H 'X-NyxID-User-Id: local-demo-user'
```

Swagger UI: `http://127.0.0.1:8787/docs`

Every route except `/health`, `/openapi.json`, and `/docs` requires the Gateway bearer token. Production additionally requires NyxID identity and delegation JWTs. The Gateway verifies them with `NYXID_JWKS_URL`, `NYXID_ISSUER`, `NYXID_AUDIENCE`, and `NYXID_REQUIRED_DELEGATION_SCOPE`. Admin access comes only from a verified `sub` in `GATEWAY_ADMIN_NYX_USER_IDS`; unverified role and scope headers cannot grant it. `trusted_headers` is restricted to non-production loopback development.

### 0.2.0 Naming Migration

The project, package, health service ID, and default NyxID service slug changed from `aelf-wallet-gateway` to `aelf-agent-gateway`. Existing installations must not discard old SQLite, EOA, or worker directories. Keep the old paths explicitly through environment variables or migrate them only after disabling writes and confirming that no dispatch is in progress. See [Naming Migration](docs/nyxid-aelf-gateway-operator-guide.md#naming-migration). An existing NyxID binding may temporarily keep the old slug and can be checked with `pnpm run doctor:nyxid-remote --service aelf-wallet-gateway`.

## EOA Transfer Workflow

Use this walkthrough only after configuring a real EOA worker, separate AELF/tDVV RPC endpoints, a balance provider, and `GATEWAY_WRITE_MODE=enabled` as described in [Real EOA Mode](docs/nyxid-aelf-gateway-operator-guide.md#real-eoa-mode). Production requests receive verified JWTs from NyxID. The `X-NyxID-User-Id` header below is permitted only in non-production loopback development.

Create an EOA, or set `WALLET_ID` to an existing public wallet ID:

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

Preparing validates the transfer but does not sign or broadcast it. `amount` is a human-readable decimal ELF amount:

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

Inspect the summary, approve it locally as the same owner, and send only the `prepareId`:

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

If the response contains a `txId`, query its chain status:

```bash
export TX_ID=$(jq -r '.txId' <<<"$SENT")
curl -fsS "$API_BASE_URL/transactions/$TX_ID?chainId=tDVV" \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-Id: $NYX_USER_ID" | jq
```

Concurrent or retried requests for the same `prepareId` do not sign again. An in-progress request may return `202 SEND_IN_PROGRESS`. Never put private keys, mnemonics, wallet passwords, keystores, or raw signed transactions in an API request, NyxID credential, log, or document.

## Use From Another Computer Through NyxID

The remote computer does not need the Gateway, aelf skills, Portkey SDKs, worker, or Postgres. It needs only the `nyxid` CLI and `jq`, signed in to a NyxID account authorized for this service.

Run the read-only doctor first:

```bash
bash scripts/nyxid-remote-doctor.sh
# With project dependencies installed:
pnpm run doctor:nyxid-remote
```

The doctor performs redacted checks for login, Credential Node routing, the 38/38 catalog, JWT/JWKS, worker, real EOA, Postgres, AELF/tDVV, AelfScan, dispatch reconciliation, and transaction polling. It does not create wallets, approve requests, sign, or send transactions. See the [NyxID Remote Machine Acceptance Guide](docs/nyxid-remote-acceptance.md) for setup, MCP configuration, read checks, the tDVV write acceptance flow, and troubleshooting.

## OpenAPI / MCP Operations

The section below is generated from the runtime OpenAPI document and the exact catalog contract. NyxID turns each `operationId` into a typed MCP tool. CI rejects drift in either language README.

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

All four agent-facing `send` operations accept only `prepareId` and reject additional properties. `POST /wallets` and all four `*/prepare` operations require `idempotencyKey`. A synchronous EOA create returns `201`; an asynchronous or CA create returns `202 provisioning`. Concurrent sends for one `prepareId` return `202 SEND_IN_PROGRESS` without signing again. CA writes additionally require a `READY` authorization session bound to the same `prepareId`. Verification codes and guardian proofs are write-only, single-request inputs and never enter the Gateway database, logs, audit events, or worker responses.

Pinned provider versions:

- `@portkey/eoa-agent-skills@1.2.6`
- `@portkey/ca-agent-skills@2.3.0`
- `@blockchain-forever/aelf-node-skill@0.1.3`
- `@aelfscan/agent-skills@0.2.2`

### Local-Only Routes

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/openapi.json` | Runtime OpenAPI 3.1 document |
| GET | `/docs` | Swagger UI |
| GET | `/admin/audit-dashboard` | Admin-only server-rendered audit UI |
| POST | `/approvals/{approvalId}/decision?decision=approve\|deny` | Local HTML form decision |

## Key Configuration

| Setting | Default / purpose |
| --- | --- |
| `GATEWAY_HOST` | `127.0.0.1`; do not expose publicly without protection |
| `GATEWAY_PORT` | `8787` |
| `GATEWAY_BEARER_TOKEN` | Required for protected routes |
| `NYXID_IDENTITY_MODE` | Production must use `jwt`; `trusted_headers` is loopback development only |
| `NYXID_JWKS_URL` / `NYXID_ISSUER` / `NYXID_AUDIENCE` | NyxID JWT verification boundary |
| `NYXID_REQUIRED_DELEGATION_SCOPE` | Required write scope in the delegation JWT |
| `GATEWAY_ADMIN_NYX_USER_IDS` | Local allowlist of verified JWT subjects |
| `GATEWAY_WRITE_MODE` | Emergency write kill switch; production and `.env.example` default to `disabled`; writes require explicit enablement |
| `GATEWAY_STORAGE_BACKEND` | `sqlite` or `postgres` |
| `GATEWAY_DB_PATH` | SQLite file path |
| `GATEWAY_POSTGRES_CONNECTION_STRING` | Production Postgres DSN |
| `EOA_PROVIDER_MODE` | `mock` or `real` |
| `PORTKEY_EOA_WALLET_DIR` | Local real-EOA wallet directory |
| `PORTKEY_EOA_WALLET_CONTEXT_PATH` | Local real-EOA context file |
| `PORTKEY_EOA_WALLET_PASSWORD_SOURCE` | `env:ENV_VAR_NAME`, never a secret value |
| `PORTKEY_CA_WALLET_PASSWORD_SOURCE` | CA manager password source |
| `PORTKEY_WORKER_SOCKET_PATH` | Owner-only Gateway-to-worker Unix socket |
| `PORTKEY_WORKER_DATA_DIR` | Encrypted dispatch and CA journal directory |
| `PORTKEY_WORKER_JOURNAL_KEY_SOURCE` | Source for the 32-byte journal key |
| `AELF_NODE_AELF_RPC_URL` | Dedicated AELF RPC URL |
| `AELF_NODE_TDVV_RPC_URL` | Dedicated tDVV RPC URL |
| `AELF_NODE_ROUTING_MODE` | Production must use `strict` |
| `AELFSCAN_API_BASE_URL` | AelfScan-compatible provider base URL |
| `PORTKEY_ASSET_API_BASE_URL` | Portfolio/token provider base URL |
| `PORTKEY_CA_ENABLED` | CA create feature flag; default `false` |
| `PORTKEY_CA_RECOVERY_ENABLED` | CA recovery flag; default `false` |
| `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED` | Guardian mutation flag; default `false` |
| `CONTRACT_WRITE_ENABLED` | Contract write flag; default `false` |
| `CONTRACT_ALLOWLIST_JSON` | Structured contract/method/parameter allowlist |
| `GATEWAY_ADVANCED_APPROVAL_POLICY_JSON` | Daily/weekly limits, address book, and related policy |
| `TX_POLLER_ENABLED` | Transaction reconciliation worker; default `false` |

See the [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md) for complete production configuration, Postgres, Credential Node, startup, readiness, and rollback procedures.

## Explicitly Unsupported Or Pending

- Agent-facing private-key, mnemonic, keystore export, wallet backup/import/delete.
- Arbitrary raw contract sends, raw CA forwarding, or unlimited token approvals.
- Cross-chain/eBridge, Awaken DEX, or DAO/governance writes.
- Mobile push approval or a public/operator SaaS dashboard.
- Hardware wallets, MPC, or an external signer daemon.
- Live CA mutation, a controlled AELF mainnet transfer, and the 48-hour observation gate remain pending.
- Mainnet CA and contract writes are not version 0.2.0 pilot requirements.

## Verification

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

Automated coverage includes schemas, negative JWT cases, owner isolation, redaction, provider contracts, strict dual-chain routing, 100 concurrent sends, five crash points, two-instance Postgres single dispatch, coverage thresholds, and the exact catalog. Hosted NyxID plus tDVV EOA has manual live evidence; local tests do not replace the pending CA, AELF, and 48-hour live gates.

## Documentation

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

## Security

Do not open a public issue containing credentials, wallet material, or signed transactions. Follow [SECURITY.md](SECURITY.md) for private vulnerability reporting and supported-version policy.

## License

[MIT](LICENSE)
