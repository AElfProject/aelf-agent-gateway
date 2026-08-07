# aelf Agent Gateway

[中文](README.md) | [English](README_EN.md)

aelf Agent Gateway is a local or private-network query and execution gateway for AI agents. Agents use typed OpenAPI/MCP tools through NyxID to query chains, assets, and transactions or to submit governed wallet and contract intents. The Gateway owns provider routing, identity verification, validation, risk policy, human approval, auditing, and access to the local signer.

Security boundary: private keys, mnemonics, wallet passwords, raw keystores, raw signed transactions, and signer internals never enter NyxID and are never returned by agent-facing APIs, logs, or audit exports.

> Release status: the v0.3.0 runtime/catalog now has 65 curated operations, including Gateway-owned read/prepare/send boundaries for Awaken, TomorrowDAO, and eForest. Automated evidence does not grant external rights. Without a funded tDVV wallet, DAO proposer/voter authority, or NFT creator/owner/market assets, live evidence is explicitly `BLOCKED_EXTERNAL` or `NOT_RUN`; fixtures are never invented. See the [v0.2.0 release evidence](docs/v0.2.0-release-evidence.md) and [v0.3.0 capability evidence](docs/v0.3.0-agent-capabilities-live-evidence.md).

## Architecture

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

The Gateway is not a wallet application and does not expose raw Portkey or aelf tools to agents. Every on-chain write follows this workflow:

```text
prepare -> human approval -> send(prepareId only) -> transaction polling
```

## Capabilities

| Capability | Status | Notes |
| --- | --- | --- |
| Fastify REST API, OpenAPI 3.1, Swagger UI | Implemented | `/openapi.json`, `/docs` |
| NyxID operation catalog | Implemented | Exact allowlist of 65 operationIds; the original 38 operationIds remain compatible; unknown tools fail closed |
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
| Awaken reads and swaps | Implemented, writes default off | Curated reads from `@awaken-finance/agent-kit@1.2.4`; insufficient allowance creates an exact/capped approval prerequisite before the swap is prepared again |
| TomorrowDAO reads, proposals, and votes | Implemented, writes default off | Curated reads from `@tomorrowdao/agent-skills@0.2.0`; live writes require real DAO authority, a proposal fixture, and explicit contracts/caps |
| eForest NFT read/create/list/buy/transfer | Implemented, writes default off | Curated schemas/read boundary from `@eforest-finance/agent-skills@0.4.3`; live writes require creator/owner rights and real marketplace assets |
| Durable dispatch | Implemented | Atomic claim and encrypted signed-transaction journal |
| NyxID Mobile Approval | Implemented; controlled live write pending | New approvals bind to `NYXID` by default; Mobile records the same owner's decision only, while the Gateway still signs/sends the original `prepareId` locally; no automatic `local` fallback |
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
export GATEWAY_APPROVAL_PROVIDER=local
pnpm dev
```

The default URL is `http://127.0.0.1:8787`. This setup selects `local` explicitly because an absent `GATEWAY_APPROVAL_PROVIDER` now defaults to `nyxid`. The startup script does not load `.env` automatically; inject configuration through the shell, process manager, container runtime, or secret manager.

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

## NyxID Mobile Approval (Mission 11)

New approvals use NyxID Tool Approval plus Mobile Push as the human decision channel by default. Sign in a dedicated human CLI profile for the same owner that calls the Gateway. The default profile label is `aelf-gateway-approval`; an absolute placeholder may be selected explicitly:

```bash
export GATEWAY_APPROVAL_PROVIDER=nyxid
export NYXID_APPROVAL_PROFILE_DIR=/srv/aelf-gateway/nyxid-approval-profile
pnpm doctor:nyxid-approval
```

The profile directory must be owner-only and must not be a symlink. `access_token`, `refresh_token`, `user_id`, and `base_url` must be same-owner regular files with mode `0600` or stricter. Never copy token values, profile contents, or a real local path into examples, logs, or evidence. Before enabling writes, the read-only doctor must confirm provider/profile/session/owner/Push, the delivery worker, poller, exact 65-operation catalog, and zero ambiguity. A `degraded` report or exit `2` permits read-only routes only, not writes.

For a hosted authenticated edge, use the exact `NYXID_APPROVAL_DOCTOR_OPERATOR_READINESS_URL`; its path must end in `/admin/operator-readiness`, with target-edge bearer `NYXID_APPROVAL_DOCTOR_ADMIN_TOKEN` injected from secret management. A hosted Nyx proxy uses its short-lived caller token. Legacy `NYXID_APPROVAL_DOCTOR_GATEWAY_BASE_URL` is only for an authenticated reverse proxy or direct loopback development; never configure both URL variables. A direct JWT/trusted-header Gateway cannot establish admin identity from the doctor bearer alone, so production uses an edge that injects verified identity/delegation. The doctor rejects credentials, query, fragment, redirect, and template/braces, and never reads or emits identity/delegation JWTs.

Current sanitized evidence confirms that the read-only doctor reached a private Mission 11 candidate through the hosted proxy/Credential Node and returned `ready`, exit `0`, with 9/9 checks passing (catalog `65`, ambiguity `0`). Do not blindly use a service-list `proxy_url` UUID template; construct or copy the verified exact readiness URL from the approved hosted service slug route. The controlled expiry fail-closed scenario is `PASS`: after a Nyx-bound prepare received no Mobile decision and expired, sending its original identifier returned `APPROVAL_EXPIRED` with no dispatch, signer, or broadcaster effect. Mobile approve/send, deny, duplicate, and restart remain `BLOCKED_EXTERNAL`.

The Nyx-bound write sequence is fixed:

1. The agent calls the matching `*/prepare`; the Gateway persists the immutable intent, local approval, and external delivery, then returns `prepareId`/`approvalId`.
2. The same owner checks operation, chain, bounded amount/target evidence, fee/risk, expiry, and payload hash in NyxID Mobile, then approves or denies. A Mobile decision does not sign, broadcast, or invoke send automatically.
3. The agent sends only the original `{prepareId}` to the original `*/send`. The Gateway refreshes the decision before the dispatch claim, then its local signer signs and the Gateway broadcasts.
4. Retrying the same `prepareId` causes no second signing/broadcast effect; an in-progress request may return `202 SEND_IN_PROGRESS`.

Nyx status propagation may briefly report `expired` near the external expiry before converging on a decision the user already made. `NYXID_APPROVAL_EXPIRY_GRACE_MS` (default `120000`, range `0..300000`) delays committing that external expiry: the approval remains unsendable and polling continues during the grace window. The Gateway accepts `approved` or `rejected` only with a valid `decided_at` strictly before the local/external effective expiry. Grace never extends authority or crosses the local expiry; set it to `0` to restore immediate expiry.

`GET /approvals/{approvalId}` preserves all existing required fields and may add optional `provider`, `deliveryStatus`, `externalExpiresAt`, and a safe `approvalUrl` with no credentials, query, or fragment. `approvalUrl` appears only when a safe Web Console URL is configured and validated; otherwise it is omitted and clients must not guess or construct it. `deliveryStatus` is one of `QUEUED`, `CLAIMED`, `RETRY_WAIT`, `DELIVERED`, `AMBIGUOUS`, or `FAILED_TERMINAL`. The response never includes an external request ID, owner/session ID, token metadata, raw projection arguments, or provider payload.

Live-candidate acceptance found that production composition omitted this external-delivery projection. The approved remediation closes it through a black-box `buildApp` regression and independent deletion testing. That closure is automated evidence, not a post-remediation live GET, and there is no live evidence of a configured Nyx Web Console URL.

| Stable error | HTTP / retriable | Operational meaning |
| --- | --- | --- |
| `APPROVAL_EXTERNALLY_MANAGED` | 409 / false | A Nyx-bound approval cannot be decided through local HTML/JSON routes |
| `APPROVAL_DELIVERY_PENDING` | 409 / true | The external request is not durably correlated or remains pending; do not guess or recreate it |
| `APPROVAL_REJECTED` / `APPROVAL_EXPIRED` | 409 / false | Terminal denial/expiry; the signer is not reached |
| `APPROVAL_PROVIDER_UNAVAILABLE` | 503 / true | Timeout, open circuit, or temporary 5xx; writes only are blocked |
| `APPROVAL_SESSION_REQUIRED` / `APPROVAL_PUSH_NOT_READY` | 503 / false | The human session or required Push is not ready |
| `APPROVAL_OWNER_MISMATCH` | 403 / false | The profile owner differs from the verified caller owner |
| `APPROVAL_DELIVERY_AMBIGUOUS` | 409 / false | Multiple correlation candidates require quarantine/operator action |
| `APPROVAL_PROVIDER_PROTOCOL_ERROR` | 502 / by class | The upstream response violates the pinned schema; retryability is classified |
| `APPROVAL_SUBJECT_UNSUPPORTED` | 409 / false | The subject lacks an installed end-to-end execution contract |

Migration is a persisted provider binding, not runtime reinterpretation: historical database rows remain `LOCAL`, and each existing approval keeps the provider stored when it was created. Configuration changes affect only later approvals. An absent `GATEWAY_APPROVAL_PROVIDER` selects `nyxid`; local approval requires explicit `local`; any other value fails startup. A Nyx outage, invalid session, owner mismatch, missing Push, unknown status, expiry, or ambiguity fails closed for writes/readiness, leaves health/docs/other read-only routes available, and never triggers automatic local fallback.

See the [NyxID Mobile Approval Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md#14-nyxid-mobile-approval-operations--nyxid-mobile-approval-运维), [Live Checklist](docs/nyxid-mobile-approval-live-checklist.md), and current [Live Evidence](docs/nyxid-mobile-approval-live-evidence.md).

## EOA Transfer Workflow

The local decision route shown below applies only when `GATEWAY_APPROVAL_PROVIDER=local` was selected explicitly. With the default `nyxid` provider, use the Mobile decision flow above and do not call the local decision route. This walkthrough also requires a real EOA worker, separate AELF/tDVV RPC endpoints, a balance provider, and `GATEWAY_WRITE_MODE=enabled` as described in [Real EOA Mode](docs/nyxid-aelf-gateway-operator-guide.md#real-eoa-mode). Production requests receive verified JWTs from NyxID. The `X-NyxID-User-Id` header below is permitted only in non-production loopback development.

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

The v0.3.0 domain-provider doctor is a separate, strictly read-only check. It reads dependency pins, imports already-built read-only bundles, and validates endpoint/configuration plus the 65-operation contract. Only when `DOMAIN_PROVIDER_DOCTOR_BASE_URL` is explicitly set does it issue `GET /health`, `GET /openapi.json`, and `GET /admin/operator-readiness`. It never starts the Gateway, migrates a database, creates a wallet/intent/approval/transaction, or invokes prepare/send. The admin token is used only as a request header and is never printed.

```bash
pnpm build:provider-skills
pnpm doctor:domain-providers

# Optional GET-only readiness against a running private Gateway; inject the token locally.
DOMAIN_PROVIDER_DOCTOR_BASE_URL=http://127.0.0.1:8787 \
DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN="$LOCAL_ADMIN_TOKEN" \
pnpm doctor:domain-providers
```

Every domain reports `read`, `prepare`, and `send` separately. `NOT_RUN` means the feature or live target was not explicitly enabled; `BLOCKED_EXTERNAL` means the printed prerequisite must be satisfied first. See the [v0.3.0 live checklist](docs/v0.3.0-agent-capabilities-live-checklist.md) for fixtures and rollback.

## OpenAPI / MCP Operations

The section below is generated from the runtime OpenAPI document and the exact catalog contract. NyxID turns each `operationId` into a typed MCP tool. CI rejects drift in either language README.

<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->
### NyxID Exact Catalog (65)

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
<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->

Every agent-facing `send` operation accepts only `prepareId` and rejects additional properties. Every write passes through immutable prepare, same-owner human approval, and durable send; an agent cannot replace route, contract, amount, recipient, or provider payload at send time. Concurrent sends for one `prepareId` return `202 SEND_IN_PROGRESS` without signing again. CA writes additionally require a `READY` authorization session bound to the same prepare target. Verification codes and guardian proofs are write-only, single-request inputs and never enter the Gateway database, logs, audit events, or worker responses.

Pinned provider versions:

- `@portkey/eoa-agent-skills@1.2.6`
- `@portkey/ca-agent-skills@2.3.0`
- `@blockchain-forever/aelf-node-skill@0.1.3`
- `@aelfscan/agent-skills@0.2.2`
- `@awaken-finance/agent-kit@1.2.4`
- `@tomorrowdao/agent-skills@0.2.0`
- `@eforest-finance/agent-skills@0.4.3`

The legacy `nyxIdRequiredCatalogOperations` alias intentionally retains the first 38 v0.2 operations. Runtime validation and the generated list above use the v0.3 65-operation contract.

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
| `AWAKEN_PROVIDER_ENABLED` / `AWAKEN_API_BASE_URL` | Awaken read flag and reviewed API endpoint |
| `AWAKEN_WRITE_ENABLED_AELF` / `AWAKEN_WRITE_ENABLED_TDVV` | Per-chain swap write flags; default `false` |
| `AWAKEN_*_TOKEN_CONTRACT` / `AWAKEN_*_SWAP_HOOK_CONTRACT` | Exact per-chain contracts, required when writes are enabled |
| `AWAKEN_ALLOWANCE_MODE` / `AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON` / `AWAKEN_MAX_SLIPPAGE_BPS` | Exact-only allowance and bounded amount/slippage policy |
| `TOMORROWDAO_PROVIDER_ENABLED` / `TOMORROWDAO_API_BASE_URL` / `TOMORROWDAO_AUTH_BASE_URL` | DAO read/write endpoints; auth endpoint is required for writes |
| `TOMORROWDAO_WRITE_ENABLED_*` / `TOMORROWDAO_*_DAO_CONTRACT` / `*_PROPOSAL_CONTRACT` / `*_VOTE_CONTRACT` | Per-chain DAO writes and exact contracts |
| `TOMORROWDAO_PROPOSAL_TARGET_ALLOWLIST` / `TOMORROWDAO_MAX_VOTE_AMOUNT` | Proposal target allowlist and vote cap |
| `EFOREST_PROVIDER_ENABLED` / `EFOREST_API_BASE_URL` / `EFOREST_CMS_BASE_URL` | NFT read/API/CMS endpoints; CMS is required for writes |
| `EFOREST_WRITE_ENABLED_*` / `EFOREST_*_COLLECTION_CONTRACT` / `*_MULTITOKEN_CONTRACT` / `*_MARKET_CONTRACT` | Per-chain NFT writes and exact contracts |
| `EFOREST_MAX_SUPPLY` / `EFOREST_MAX_PAYMENT_BY_SYMBOL_JSON` / `EFOREST_ALLOWED_SYMBOL_PREFIXES` | Collection supply, purchase cap, and permitted symbol prefixes |
| `DOMAIN_PROVIDER_DOCTOR_BASE_URL` / `DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN` | Optional GET-only live target/token; the doctor never prints the token |

See the [Operator Guide](docs/nyxid-aelf-gateway-operator-guide.md) for complete production configuration, Postgres, Credential Node, startup, readiness, and rollback procedures.

## Explicitly Unsupported Or Pending

- Agent-facing private-key, mnemonic, keystore export, wallet backup/import/delete.
- Arbitrary raw contract sends, raw CA forwarding, or unlimited token approvals.
- Generic provider-native/MCP dispatch, unbounded allowance, or DEX/DAO/NFT writes outside Gateway prepare/approval/send.
- A public/operator SaaS dashboard beyond the private Gateway scope.
- Hardware wallets, MPC, or an external signer daemon.
- Live CA mutation, a controlled AELF mainnet transfer, and the 48-hour observation gate remain pending.
- Mainnet CA and contract writes are not version 0.2.0 pilot requirements.
- DAO/NFT live writes remain `BLOCKED_EXTERNAL` without real proposer/voter/creator/owner rights and disposable test assets; a mainnet action is not a substitute.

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
pnpm doctor:domain-providers
GATEWAY_POSTGRES_TEST_DSN=postgresql://... pnpm verify:release
```

Automated coverage includes schemas, negative JWT cases, owner isolation, redaction, provider contracts, strict dual-chain routing, 100 concurrent sends, five crash points, two-instance Postgres single dispatch, coverage thresholds, and the exact catalog. Hosted NyxID plus tDVV EOA has manual live evidence; local tests do not replace the pending CA, AELF, and 48-hour live gates.

## Documentation

- [Workflow and Approval Catalog](docs/workflow-approval-catalog.md): current capability and approval counts for wallet, Awaken, NFT, Token, DAO, CA, and cross-chain scenarios
- [Workflow Approval Model](docs/workflow-approval-model.md): bounded approval, multi-transaction execution, recovery, and reapproval rules
- [Workflow Interaction Guide](docs/workflow-interaction-guide.md): current steps and optimized owner interaction for each workflow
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

## Security

Do not open a public issue containing credentials, wallet material, or signed transactions. Follow [SECURITY.md](SECURITY.md) for private vulnerability reporting and supported-version policy.

## License

[MIT](LICENSE)
