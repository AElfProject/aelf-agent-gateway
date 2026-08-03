# aelf Agent Gateway Operator Guide

## Goal

This guide operates `aelf-agent-gateway` as the local/private signing boundary behind NyxID. NyxID exposes typed MCP tools from the Gateway OpenAPI document, while the Gateway keeps private keys, mnemonic material, wallet password values, raw keystore data, signer internals, and upstream credentials on the local host or private network.

Mission 9 / v0.2.0 adds production JWT verification, a repository-owned Bun EOA/CA worker over an owner-only Unix socket, wallet provisioning, CA authorization sessions, concrete read providers, strict dual-chain routing, transactional persistence, and durable exactly-once dispatch. Mission 10 / v0.3.0 adds curated Awaken, TomorrowDAO, and eForest reads plus default-off governed writes through the same prepare/approval/send boundary. SQLite remains a development option; the production release gate uses real Postgres. Raw Portkey CA forward calls, raw CA recover/guardian tools, raw contract send, provider-native generic dispatch, bridge, mobile push approval, public dashboards, and unlimited approve remain forbidden or operator-gated capabilities.

## 1. Install And Verify

Requires Node.js 20+, pnpm 11, and Bun 1.x. Production verification also requires a real PostgreSQL service.

```bash
pnpm install --frozen-lockfile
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

Expected result:

- Local-safe tests pass without real wallet material.
- `pnpm test:security` reports no forbidden fields or secret-looking values.
- `pnpm test:contract` proves OpenAPI operation IDs remain stable and safe.

### Naming Migration

Version 0.2.0 publishes the repository, package, health service ID, and default NyxID service slug as `aelf-agent-gateway`. `aelf-wallet-gateway` remains a historical Spec Kitty mission identifier and the compatibility name for existing operator-owned data.

For an existing installation:

1. Set `GATEWAY_WRITE_MODE=disabled`, wait until no dispatch is in progress, and stop the Gateway and provider worker.
2. Keep the existing SQLite database by setting `GATEWAY_DB_PATH=data/aelf-wallet-gateway.sqlite`, or move it under operator control before switching to the new `data/aelf-agent-gateway.sqlite` default.
3. Keep existing `PORTKEY_EOA_WALLET_DIR`, `PORTKEY_EOA_WALLET_CONTEXT_PATH`, `PORTKEY_WORKER_SOCKET_PATH`, and `PORTKEY_WORKER_DATA_DIR` values until the migration is independently verified. Never delete or regenerate the encrypted worker journal during a rename.
4. The existing NyxID service may continue using the old slug temporarily. Run `pnpm run doctor:nyxid-remote --service aelf-wallet-gateway` until a new `aelf-agent-gateway` binding and its exact JWT audience are active.
5. Change `NYXID_AUDIENCE` only after the NyxID issuer is minting tokens for the selected audience. Then re-enable writes and run the duplicate-send acceptance flow.

The provider worker's versioned encryption-domain identifier intentionally retains its legacy value so signed transaction recovery remains compatible across the rename.

## 2. Runtime Modes

### Mock / Local-Safe Mode

Mock mode is the default for development, CI, and read-only verification.

```bash
EOA_PROVIDER_MODE=mock
PORTKEY_EOA_NETWORK=mainnet
```

In mock mode the Gateway does not require a local Portkey wallet directory or wallet context path. It is safe for automated tests and does not broadcast real transactions.

### Real EOA Mode

Real mode must be selected explicitly and must use local absolute paths controlled by the operator.

```bash
EOA_PROVIDER_MODE=real
PORTKEY_EOA_NETWORK=mainnet
PORTKEY_EOA_WALLET_DIR=/srv/aelf-agent-gateway/portkey-eoa
PORTKEY_EOA_WALLET_CONTEXT_PATH=/srv/aelf-agent-gateway/portkey-eoa/context.json
PORTKEY_EOA_WALLET_PASSWORD_SOURCE=env:AELF_EOA_SECRET
PORTKEY_WORKER_MODE=managed
PORTKEY_WORKER_COMMAND=bun
PORTKEY_WORKER_SOCKET_PATH=/run/aelf-agent-gateway/provider-worker.sock
PORTKEY_WORKER_DATA_DIR=/srv/aelf-agent-gateway/worker
PORTKEY_WORKER_JOURNAL_KEY_SOURCE=env:AELF_WORKER_JOURNAL_KEY
```

`PORTKEY_EOA_WALLET_PASSWORD_SOURCE` names the local environment variable that the Gateway process can read. Do not put the secret value itself in `.env`, docs, tickets, prompts, screenshots, logs, NyxID service credentials, or OpenAPI examples.

Real mode uses the repository-owned long-running Bun worker in `provider-worker/index.ts`. In `managed` mode the Gateway starts it; in `external` mode the operator starts `pnpm worker:start`. The Gateway and worker communicate only through `PORTKEY_WORKER_SOCKET_PATH`; production startup fails unless socket/data paths are absolute and the journal key uses an `env:<NAME>` source. The socket must remain owner-only (`0600`), and the containing directories must remain `0700`.

Recommended local permissions:

```bash
mkdir -p /srv/aelf-agent-gateway/portkey-eoa /srv/aelf-agent-gateway/worker /run/aelf-agent-gateway
chmod 700 /srv/aelf-agent-gateway/portkey-eoa /srv/aelf-agent-gateway/worker /run/aelf-agent-gateway
touch /srv/aelf-agent-gateway/portkey-eoa/context.json
chmod 600 /srv/aelf-agent-gateway/portkey-eoa/context.json
```

The worker journal encrypts transient signed transaction bytes and CA challenge/proof state needed for crash recovery. It is not an export API: journal contents never enter Gateway DB, logs, audit, HTTP responses, or worker responses. Production real mode should also set Gateway bearer authentication through the approved local secret store. Keep the Gateway bound to `127.0.0.1` or a private interface.

### Production Identity And Routing

Production must use verified NyxID identity and delegation JWTs:

```bash
NODE_ENV=production
NYXID_IDENTITY_MODE=jwt
NYXID_JWKS_URL=https://nyx.example/.well-known/jwks.json
NYXID_ISSUER=https://nyx.example
NYXID_AUDIENCE=aelf-agent-gateway
NYXID_REQUIRED_DELEGATION_SCOPE=wallet:write
GATEWAY_ADMIN_NYX_USER_IDS=verified-operator-subject
```

Credential Node forwards the identity JWT in `X-NyxID-Identity-Token` and the delegation JWT in `X-NyxID-Delegation-Token`. The Gateway verifies signature, issuer, audience, expiry, subject binding, and required scope. Admin comes only from a verified `sub` in `GATEWAY_ADMIN_NYX_USER_IDS`; roles/scopes headers cannot grant it. `trusted_headers` and the `X-NyxID-User-Id` examples in this guide are development-only and are accepted only in non-production loopback mode.

Strict production chain routing requires two distinct URLs:

```bash
AELF_NODE_ROUTING_MODE=strict
AELF_NODE_AELF_RPC_URL=https://aelf-node.example
AELF_NODE_TDVV_RPC_URL=https://tdvv-node.example
```

`AELF_NODE_BASE_URL` is deprecated for one version and is accepted only with explicit legacy multi-chain proxy mode. Production never silently routes both chain IDs to one URL. Configure `AELFSCAN_API_BASE_URL`, `PORTKEY_ASSET_API_BASE_URL`, provider timeout, and circuit breaker settings independently so one read provider can degrade without changing chain write routing.

## 3. Start Gateway

```bash
pnpm dev
```

Default endpoint:

```text
http://127.0.0.1:8787
```

Health and OpenAPI checks:

```bash
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/openapi.json
```

Health diagnostics may show `providerMode`, `network`, and whether real mode is configured. They must not show wallet paths, password source, password values, private keys, mnemonic material, raw keystore data, Authorization headers, or NyxID delegation tokens.

## 4. NyxID Custom Service

NyxID should wrap the Gateway through its OpenAPI document and inject the Gateway bearer credential plus per-request signed identity/delegation JWTs. NyxID must not store wallet signing credentials.

```bash
nyxid service add --custom \
  --slug aelf-agent-gateway \
  --label "aelf Agent Gateway" \
  --endpoint-url "http://127.0.0.1:8787" \
  --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
  --auth-method bearer \
  --auth-key-name "Authorization" \
  --credential-env GATEWAY_TOKEN
```

Expected operation IDs:

```text
getAelfGatewayHealth
getAelfChains
createAelfWallet
getAelfWalletProvisioning
listAelfWallets
getAelfWallet
setAelfActiveWallet
getAelfBalance
getAelfPortfolio
getAelfTokenList
prepareAelfTransfer
sendAelfTransfer
viewAelfContract
prepareAelfContractWrite
sendAelfContractWrite
prepareAelfCaRecover
sendAelfCaRecover
prepareAelfGuardianMutation
sendAelfGuardianMutation
startAelfCaAuthorization
sendAelfCaChallenge
submitAelfCaGuardianProof
getAelfCaAuthorizationStatus
getAelfApproval
decideAelfApproval
getAelfTransactionResult
searchAelfscan
getAelfscanAddressDetail
getAelfscanTransactionDetail
getAelfscanBlockDetail
getAelfscanStatistics
getAelfscanTokenDetail
getAelfscanNftDetail
listAelfscanContractEvents
listAelfAuditEvents
exportAelfAuditEvents
listAelfGatewayMetrics
getAelfOperatorReadiness
```

The list above is the legacy v0.2 38-operation baseline. The current v0.3 contract is the exact generated 65-operation list in `README.md` and `README_EN.md`; validate it with `pnpm verify:catalog` and `pnpm docs:api:check`. Registration must fail on a missing, duplicate, unexpected, or forbidden operationId.

Forbidden operations must remain absent: wallet backup/import/delete through the agent, private key export, mnemonic display, raw arbitrary transfer, raw contract call/send, raw portfolio/write portfolio, raw Portkey CA forward call, raw CA recover/guardian mutation operation IDs, unbounded audit export, unlimited approve, bridge operations, provider-native generic swap/DAO/NFT dispatch, `runAelfTxPoller`, `configureAelfPolicy`, and `configureAelfStorage`. Only the curated v0.3.0 Gateway operation IDs in the generated 65-operation catalog are permitted.

## 5. Credential Node Routing

For hosted NyxID or any non-local agent environment, route through Credential Node so the Gateway and signing material remain private. The Credential Node may inject the Gateway bearer credential and signed NyxID identity/delegation JWTs only. It must never receive wallet passwords, private keys, mnemonic material, raw keystore data, signer environment values, or backup/import material.

Confirm the exact CLI syntax against the installed NyxID CLI before live execution:

```bash
nyxid --help
nyxid node --help
nyxid service --help
nyxid node credentials --help
```

### 5.1 Local Gateway Preflight

Start the Gateway on localhost or a private interface:

```bash
pnpm dev
```

Verify health and OpenAPI before touching NyxID:

```bash
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/openapi.json
pnpm exec tsx scripts/verify-nyxid-catalog.ts
```

Required preflight result:

- Gateway host is `127.0.0.1`, `localhost`, or a private network address.
- Public Gateway binding is not used unless there is a separate human-approved exception.
- OpenAPI includes the expected operation IDs from section 4.
- `sendAelfTransfer` accepts only `prepareId`.
- `sendAelfContractWrite` accepts only `prepareId`.
- `sendAelfCaRecover` accepts only `prepareId`.
- `sendAelfGuardianMutation` accepts only `prepareId`.
- No raw signer, backup, import, delete, arbitrary contract, raw Portkey CA forward call, or raw CA recover/guardian mutation operation appears.

### 5.2 Node Registration

Register or confirm the Credential Node from the operator host. The registration token is obtained from NyxID outside this repository and must not be pasted into docs, tickets, prompts, screenshots, or commits.

```bash
nyxid node register \
  --token NODE_REGISTRATION_TOKEN_FROM_CONSOLE \
  --url wss://NYXID_HOST/api/v1/nodes/ws

nyxid node list
```

Record only a redacted node identifier, for example `node-...-last4`, in live evidence.

### 5.3 Node-Local Gateway Credential

Add the Gateway bearer credential to the Credential Node's local credential store. The credential name is safe to document; the credential value is not.

```bash
nyxid node credentials add \
  --node NODE_ID_REDACTED \
  --service aelf-agent-gateway \
  --name GATEWAY_TOKEN_NAME
```

Credential-name rules:

- Use a name that clearly means Gateway HTTP auth, such as `GATEWAY_TOKEN_NAME`.
- Do not use names containing wallet, password, private, mnemonic, keystore, signer, seed, backup, or export.
- Keep `PORTKEY_EOA_WALLET_PASSWORD_SOURCE` and any signer runtime environment local to the Gateway process only.

### 5.4 Custom Service Binding

Register the Gateway OpenAPI as a NyxID custom service through the Credential Node:

```bash
nyxid service add --custom \
  --slug aelf-agent-gateway \
  --label "aelf Agent Gateway" \
  --endpoint-url "http://127.0.0.1:8787" \
  --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
  --auth-method bearer \
  --auth-key-name "Authorization" \
  --credential-env GATEWAY_TOKEN_NAME \
  --via-node NODE_ID_REDACTED
```

If the installed NyxID CLI uses different flag names, keep the same semantics: service slug, endpoint URL, OpenAPI URL, bearer auth, Gateway credential name, and explicit node route.

### 5.5 Catalog And MCP Client Proof

After registration, verify the NyxID catalog and one read-only MCP call:

```bash
nyxid service inspect aelf-agent-gateway
nyxid service catalog aelf-agent-gateway
```

Expected proof:

- Catalog operation IDs match the expected section 4 list.
- Forbidden operation IDs remain absent.
- Contract write send is listed only as `sendAelfContractWrite({ prepareId })`.
- MCP client configuration points at the NyxID service slug `aelf-agent-gateway`.
- A read-only tool such as `getAelfChains` or `getAelfGatewayHealth` succeeds through the node route.
- Gateway response or audit evidence includes a traceId and no credential value.

Use `docs/nyxid-credential-node-live-checklist.md` for manual live evidence. Hosted live validation remains operator-gated; do not claim hosted success until sanitized evidence exists.

## 6. Wallet And Balance Flow

Create an EOA wallet:

```bash
curl -fsS http://127.0.0.1:8787/wallets \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"walletType":"EOA","label":"default","idempotencyKey":"<run-id>"}'
```

Required checks:

- Response includes `walletId`, `walletType`, `baseAddress`, `addresses`, `active`, and `secretExported:false`.
- Response excludes private key, mnemonic, wallet password, raw keystore, Authorization, and NyxID delegation tokens.
- Persisted `storageRef` is metadata/reference only. It is not a raw keystore and not a secret-bearing path.
- Synchronous EOA creation returns `201`. Asynchronous or CA registration returns `202 provisioning`; poll `GET /wallet-provisions/<provisioning-id>` until terminal.

Query balance:

```bash
curl -fsS "http://127.0.0.1:8787/balances?walletId=<wallet-id>&symbol=ELF&chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"
```

## 7. Transfer Approval Flow

Prepare transfer:

```bash
curl -fsS http://127.0.0.1:8787/transfers/prepare \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"<wallet-id>","to":"<destination-address>","symbol":"ELF","amount":"0.01","chainId":"AELF","idempotencyKey":"<run-id>"}'
```

Expected:

- Response is `PENDING_APPROVAL`.
- Response includes `prepareId`, `approvalId`, `riskLevel`, `expiresAt`, fee estimate, and immutable transfer summary.
- Response includes `preview` with operation, chain, payload hash, risk, expiry, and public summary evidence. The preview is review material only; it is never signable input and must not be copied into send requests.

Approve through the local browser approval page or the existing JSON approval API, then send:

```bash
curl -fsS "http://127.0.0.1:8787/approvals/<approval-id>" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Accept: text/html"
```

The browser page renders only when `Accept: text/html` is explicit; API clients still receive JSON by default. The page shows immutable approval evidence and POST-only approve/deny forms:

```bash
curl -fsS -X POST "http://127.0.0.1:8787/approvals/<approval-id>/decision?decision=approve" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Accept: text/html"
```

Use `decision=deny` for denial. This form endpoint updates approval state only; it does not sign, broadcast, or accept a mutable transaction payload. The local browser UI routes are intentionally absent from NyxID agent-facing operation IDs.

After approval, send:

```bash
curl -fsS http://127.0.0.1:8787/transfers/send \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"<prepare-id>"}'
```

Required checks:

- `sendAelfTransfer` accepts only `prepareId`.
- Transfer, contract write and CA prepare responses include preview evidence; send routes still accept only `prepareId`.
- Pending, denied, expired, wrong-owner, payload-mismatch, and unapproved intents do not reach the signer.
- Duplicate send returns the same `txId/status` without rebroadcasting; a concurrent claimant receives `202 SEND_IN_PROGRESS`.
- The worker signs once, persists encrypted signed bytes/txId, and submits that same payload on retry. An `UNKNOWN` dispatch disables writes and requires reconciliation; it is never signed again.
- Audit includes traceId, operationId, user/agent, wallet, chain, risk, approval, txId when available, and status.

## 8. CA And Contract Allowlist Flow

### CA Public Profile

CA wallet profile creation is default-off and public-metadata-only. Enable it only when an operator-controlled CA provider boundary is configured:

```bash
PORTKEY_CA_ENABLED=true
```

Create a CA wallet through the existing wallet route:

```bash
curl -fsS http://127.0.0.1:8787/wallets \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"walletType":"CA","label":"ca-public-profile"}'
```

Required checks:

- Response includes public `walletType: "CA"`, `baseAddress`, optional `caHash`, optional `caAddress`, chain addresses, and `secretExported:false`.
- Response, DB, audit, logs, and screenshots exclude manager keys, guardian secrets, verification codes, private keys, mnemonic material, wallet passwords, raw keystore data, and raw signed transactions.
- If the CA provider is absent, disabled, or returns secret-bearing data, the Gateway fails closed.

### Governed CA Recover And Guardian Mutation

Before any CA wallet provisioning or CA write, create an owner-scoped authorization session with `startAelfCaAuthorization`. Use purpose `WALLET_CREATE` with a provisioning ID or `INTENT_SEND` with the prepared transaction intent ID. Select only a returned masked guardian/verifier pair, call `sendAelfCaChallenge`, submit the single-use `verificationCode` through `submitAelfCaGuardianProof`, and poll `getAelfCaAuthorizationStatus` until `READY`.

The `verificationCode` field is `writeOnly`. Codes and guardian proofs may exist only in the short-lived worker authorization session and encrypted worker journal; they must never be returned, logged, audited, stored in Gateway DB, or copied into evidence. A CA send consumes only a `READY` session bound to the same owner, chain, purpose, and prepare target. Expired, consumed, mismatched, or concurrent sessions fail closed.

Mission 7 adds Gateway-curated CA recover and guardian mutation routes. They are disabled by default and must not be enabled until an operator-controlled CA provider seam is configured:

```bash
PORTKEY_CA_ENABLED=true
PORTKEY_CA_RECOVERY_ENABLED=true
PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true
```

Prepare CA recover:

```bash
curl -fsS http://127.0.0.1:8787/ca/recover/prepare \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"<ca-wallet-id>","chainId":"AELF","recoverTarget":{"type":"manager","identifier":"ELF_PUBLIC_MANAGER_AELF"},"reason":"operator-approved recovery","idempotencyKey":"<run-id>"}'
```

Prepare guardian mutation:

```bash
curl -fsS http://127.0.0.1:8787/ca/guardians/prepare \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"<ca-wallet-id>","chainId":"AELF","action":"add","guardian":{"type":"email","identifier":"guardian-public@example.com","label":"Owner approved guardian"},"reason":"operator-approved guardian update","idempotencyKey":"<run-id>"}'
```

The prepare response returns `prepareId`, `approvalId`, `approvalUrl`, `payloadHash`, `riskLevel:"CRITICAL"`, CA public metadata, and the public action/target summary. Review the local approval page, approve or deny, then send with only `prepareId`:

```bash
curl -fsS http://127.0.0.1:8787/ca/recover/send \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"<prepare-id>"}'

curl -fsS http://127.0.0.1:8787/ca/guardians/send \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"<prepare-id>"}'
```

Required checks:

- `prepareAelfCaRecover` and `prepareAelfGuardianMutation` fail closed unless their explicit policy gates are enabled.
- Both send routes accept only `prepareId`; the agent cannot resubmit manager, guardian, CA, raw signed transaction, or provider payload fields after approval.
- Approval UI renders operation, chain, CA public metadata, action/target summary, risk, expiry, `prepareId`, `approvalId`, and `payloadHash`.
- Audit dashboard rows can show operation, wallet, chain, CRITICAL risk, approvalId, txId/status, and traceId, but never raw request/response payload.
- Raw `recoverAelfWallet`, `mutateAelfGuardian`, `portkeyCaRecover`, `portkeyCaForwardCall`, import/export/backup/delete, and raw manager operation IDs must remain absent from NyxID.

Live hosted/mainnet CA recover or guardian mutation evidence remains operator-gated. The automated Gateway evidence proves the default-off policy, local approval, provider seam, redaction, persistence, audit, and catalog contract; it does not claim a live CA mutation until an operator records sanitized public evidence.

### Contract View

Enable read-only contract view only with a structured allowlist:

```bash
CONTRACT_VIEW_ENABLED=true
CONTRACT_ALLOWLIST_JSON='[{"chainId":"AELF","contractAddress":"ELF_CONTRACT_ALLOWED_AELF","methodName":"GetBalance","methodType":"view","riskLevel":"LOW"}]'
```

Call the read-only route:

```bash
curl -fsS http://127.0.0.1:8787/contracts/view \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"chainId":"AELF","contractAddress":"ELF_CONTRACT_ALLOWED_AELF","methodName":"GetBalance","params":{"owner":"ELF_PUBLIC_AELF"}}'
```

Required checks:

- The method must match exact chain, contract, method, method type, and params policy.
- View calls never create approval events or tx intents.
- View calls never invoke signer or broadcast providers.

### Contract Write

Enable write only with a structured allowlist and explicit caps for approve-like methods:

```bash
CONTRACT_WRITE_ENABLED=true
CONTRACT_ALLOWLIST_JSON='[
  {"chainId":"AELF","contractAddress":"ELF_CONTRACT_ALLOWED_AELF","methodName":"Transfer","methodType":"write","riskLevel":"HIGH","paramsSchema":{"type":"object","required":["amount","to"],"properties":{"amount":{"type":"string"},"to":{"type":"string"}},"additionalProperties":false}},
  {"chainId":"AELF","contractAddress":"ELF_CONTRACT_ALLOWED_AELF","methodName":"Approve","methodType":"approve","riskLevel":"CRITICAL","approveCapRaw":"100"}
]'
```

Prepare a write:

```bash
curl -fsS http://127.0.0.1:8787/contracts/write/prepare \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"<wallet-id>","chainId":"AELF","contractAddress":"ELF_CONTRACT_ALLOWED_AELF","methodName":"Transfer","params":{"amount":"1","to":"ELF_RECEIVER_AELF"},"idempotencyKey":"<run-id>"}'
```

Approve through the same local browser approval page or existing JSON approval API, then send:

```bash
curl -fsS http://127.0.0.1:8787/contracts/write/send \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"<prepare-id>"}'
```

Required checks:

- `prepareAelfContractWrite` fails closed unless chain, contract, method type, params schema, risk, and approve cap all match.
- `sendAelfContractWrite` accepts only `prepareId`; the agent cannot resubmit contract address, method, params, amount, spender, or raw payload after approval.
- Pending, denied, expired, wrong-owner, payload-mismatch, cross-operation prepare IDs, and unapproved intents do not reach the contract write provider.
- Duplicate send returns the same txId/status without rebroadcasting; a concurrent claimant receives `202 SEND_IN_PROGRESS`.
- Dispatch atomically claims the prepare ID, persists encrypted signed bytes/txId in the worker journal, and only then submits. A retry can submit only the same signed bytes. `UNKNOWN` is a write-disable/reconciliation incident, never permission to sign again.

Manual live contract writes are operator-gated. Use tiny values only, keep external evidence sanitized, and record only public identifiers such as redacted walletId, allowlist entry, approvalId, txId, traceId, status, and AelfScan link.

## 9. Mission 5 Production Readiness Operations

### Storage Backend And Postgres

SQLite remains the default local/private mode:

```bash
GATEWAY_STORAGE_BACKEND=sqlite
GATEWAY_DB_PATH=data/aelf-agent-gateway.sqlite
```

Postgres mode is required for production and fails closed when required connection config is missing:

```bash
GATEWAY_STORAGE_BACKEND=postgres
GATEWAY_POSTGRES_CONNECTION_STRING=postgres://USER@HOST:5432/DB
GATEWAY_POSTGRES_SSL_MODE=require
GATEWAY_POSTGRES_MAX_POOL_SIZE=10
GATEWAY_POSTGRES_STATEMENT_TIMEOUT_MS=15000
```

If a password is required, inject it from the local secret store or process environment outside committed artifacts. Operator readiness may report `backend: postgres`, configured booleans, SSL mode, pool size, and statement timeout; it must not return DSN, host value, database value, user value, password, bearer token, wallet path, signer internals, or provider credentials.

Run migrations before application rollout and require the real database contract in CI:

```bash
pnpm db:migrate
GATEWAY_POSTGRES_TEST_DSN=postgresql://... pnpm test:postgres
```

The live test starts two Gateway repositories against one Postgres database and proves one dispatch claim. `pg-mem` and skipped tests are not release evidence.

Rollback from Postgres never physically deletes expanded schema. First disable writes, drain and reconcile dispatches, then stop the worker and application. Changing back to SQLite is a separate data-migration decision and must not happen while any Postgres dispatch is in flight.

### Tx Poller

The tx poller is default-off and reconciliation-only:

```bash
TX_POLLER_ENABLED=true
TX_POLLER_INTERVAL_MS=30000
TX_POLLER_BATCH_SIZE=25
TX_POLLER_MAX_ATTEMPTS_PER_RUN=25
```

Poller rules:

- Reads only existing `SENT` / `TX_PENDING` intents with `txId`.
- Updates status to `TX_PENDING`, `CONFIRMED`, or `FAILED`.
- Does not sign, broadcast, create intents, create approvals, approve requests, or mutate payload hashes.
- Disable by setting `TX_POLLER_ENABLED=false` if status churn or node instability appears.

### Operator Readiness

Admin-only readiness:

```bash
curl -fsS http://127.0.0.1:8787/admin/operator-readiness \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <admin-user-id>" \
  -H "X-NyxID-Scopes: audit:read gateway:admin"
```

Expected response includes redacted storage, audit, approvals, poller, worker, dispatch, and catalog status. `getAelfOperatorReadiness` is one of the exact 65 OpenAPI operations and remains admin-only.

### Local Admin Audit Dashboard

Use the local/private admin dashboard for human audit review:

```bash
curl -fsS "http://127.0.0.1:8787/admin/audit-dashboard?limit=25&offset=0" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <admin-user-id>" \
  -H "X-NyxID-Scopes: audit:read gateway:admin" \
  -H "Accept: text/html"
```

Allowed query filters are `limit`, `offset`, `status`, `operationId`, and `walletId`. The dashboard is read-only and shows time, user, agent/session, operation, wallet, chain, amount, risk, approval, tx ID, status, and trace ID. Current audit event records do not carry amount or approvalId columns, so those cells render safe placeholders until the schema is expanded.

Required checks:

- Non-admin identities are denied.
- Query limits are bounded and malformed/unknown query keys fail closed.
- Request/response hashes, delegation tokens, bearer values, wallet signing credentials, provider internals, DSNs, and raw signed transactions never render.
- `/admin/audit-dashboard` has no OpenAPI operationId and must not be registered as a NyxID agent tool.

### Admin Audit Export

Use `exportAelfAuditEvents` only for bounded admin evidence capture:

```bash
curl -fsS "http://127.0.0.1:8787/admin/audit-events/export?format=jsonl&limit=100&status=SUCCESS" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <admin-user-id>" \
  -H "X-NyxID-Scopes: audit:read gateway:admin"

curl -fsS "http://127.0.0.1:8787/admin/audit-events/export?format=csv&limit=100&operationId=sendAelfTransfer" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <admin-user-id>" \
  -H "X-NyxID-Scopes: audit:read gateway:admin"
```

Export filters are the same bounded public filters as audit listing: `limit`, `offset`, `status`, `operationId`, and `walletId`, plus required `format=jsonl|csv`. Export rows contain curated public fields only: id, traceId, operationId, walletId, chainId, txId, riskLevel, status, errorCode, and createdAt. They must not contain request/response hashes, NyxID delegation tokens, bearer values, provider internals, DSNs, wallet signing credentials, or raw signed transactions.

### Portfolio Read-Only

Portfolio is the only Mission 5 agent-facing read-only operation:

```bash
curl -fsS "http://127.0.0.1:8787/wallets/<wallet-id>/portfolio?chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"
```

`getAelfPortfolio` returns public token/NFT holdings for an owned wallet. It must not create tx intents, create approvals, call signer/broadcast providers, swap, bridge, or transfer NFTs. Provider unavailable or unsafe provider payload fails closed.

### Active Wallet And Token List

Set a local active wallet pointer for the NyxID owner:

```bash
curl -fsS -X POST "http://127.0.0.1:8787/wallets/<wallet-id>/active" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"
```

`setAelfActiveWallet` mutates only Gateway wallet profile metadata for the authenticated owner. It does not sign, broadcast, create tx intents, create approvals, or change on-chain state.

Read fungible token holdings without NFT detail:

```bash
curl -fsS "http://127.0.0.1:8787/wallets/<wallet-id>/tokens?chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"
```

`getAelfTokenList` is read-only, owner-scoped, and uses the same provider sanitization boundary as portfolio. It must not expose raw provider internals or trigger write paths.

### Extended AelfScan Read-Only

Mission 8 extends read-only explorer coverage:

```bash
curl -fsS "http://127.0.0.1:8787/explorer/blocks/<block-id>?chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"

curl -fsS "http://127.0.0.1:8787/explorer/statistics?chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"

curl -fsS "http://127.0.0.1:8787/explorer/tokens/ELF?chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"

curl -fsS "http://127.0.0.1:8787/explorer/nfts/<collection>/<token-id>?chainId=AELF" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"

curl -fsS "http://127.0.0.1:8787/explorer/contracts/<contract-address>/events?chainId=AELF&limit=50" \
  -H "Authorization: Bearer <gateway-token>" \
  -H "X-NyxID-User-Id: <nyx-user-id>"
```

`getAelfscanBlockDetail`, `getAelfscanStatistics`, `getAelfscanTokenDetail`, `getAelfscanNftDetail`, and `listAelfscanContractEvents` are read-only. Contract event ranges are bounded; the Gateway rejects inverted or oversized ranges instead of falling back to unbounded scans. Provider unavailable or unsafe payloads fail closed.

### Advanced Approval Policy

Enable address book and cap rules with `GATEWAY_ADVANCED_APPROVAL_POLICY_JSON`:

```bash
GATEWAY_ADVANCED_APPROVAL_POLICY_JSON='{"addressBook":{"deny":["ELF_DENIEDLOADTARGET_AELF"]},"spendCaps":{"dailyRaw":"1000000000","weeklyRaw":"5000000000","symbol":"ELF"},"operationCaps":[{"operation":"TRANSFER","chainId":"AELF","symbol":"ELF","maxRaw":"1000000000"}]}'
```

Policy rules:

- Deny list wins.
- Allow list, if configured, rejects unknown targets.
- Daily/weekly spend caps use persisted tx intent evidence and UTC windows.
- Per-operation caps apply before intent creation.
- Passing advanced policy does not bypass human approval.
- Invalid policy config fails closed at config load.

### Deterministic Load Smoke

Run the credential-free smoke loop:

```bash
pnpm exec tsx scripts/load-smoke.ts
```

It covers health/catalog, concurrent `getAelfPortfolio`, advanced policy denial without intent/approval creation, and tx poller idempotency. It does not connect to real funds, hosted NyxID, or a live signer. The separate release gate requires real Postgres.

## 10. Backup And Rollback

Backup:

- Back up the wallet directory and wallet context path with encrypted local backup tooling.
- Keep backup access limited to the operator. Do not upload wallet material to NyxID, prompts, issue trackers, or shared docs.
- Verify restore on an isolated host with tiny amount or read-only checks before production use.

Rollback to local-safe mode:

1. Set `GATEWAY_WRITE_MODE=disabled` and verify new prepare/send writes are rejected.
2. Wait until `tx_dispatches` has no `CLAIMED` or `SIGNED` row. Resolve every `UNKNOWN` dispatch against the node before continuing.
3. Stop the provider worker, then stop the Gateway.
4. Set `EOA_PROVIDER_MODE=mock`, disable CA/contract writes and reconcilers, and keep wallet/journal material intact.
5. Roll back the application. Database migrations remain expand-only; do not physically delete v0.2.0 columns/tables.
6. Restart only after security, contract, exact catalog, completion audit, and read-only smoke pass.
7. Do not delete wallet material as part of rollback. Deletion or rotation is a separate human-approved recovery task.

## 11. Troubleshooting

| Symptom | Likely Cause | Operator Action |
| --- | --- | --- |
| Startup/config error for EOA runtime | Missing real-mode paths or invalid password source | Check absolute path values and `env:<NAME>` password source format |
| Wallet create/balance returns provider unavailable | Bun worker/socket or Portkey runtime unavailable | Verify Bun, worker mode, socket ownership/mode, worker process, and Trace ID; never expose journal contents |
| Fee estimate unavailable | Provider/node failure before prepare can be made sendable | Do not approve; retry after provider recovery |
| Transfer dispatch is `UNKNOWN` | Node acceptance could not be reconciled after durable submission | Set `GATEWAY_WRITE_MODE=disabled`, preserve DB/journal, reconcile txId/signed bytes against node, and never sign a replacement |
| Approval page returns JSON | Request did not ask for browser HTML | Add `Accept: text/html` or open the `approvalUrl` in a browser session with Gateway auth |
| Approval form denied | Wrong owner, expired approval, terminal approval, or malformed form decision | Re-check `approvalId`, owner identity, expiration, and use only `decision=approve` or `decision=deny` |
| Secret response rejected | Provider returned unsafe fields | Treat as security failure; do not bypass sanitizer |
| CA wallet creation disabled | `PORTKEY_CA_ENABLED` is false or provider is missing | Keep disabled unless a CA provider boundary is ready; do not expose raw Portkey CA tools |
| CA recover disabled | `PORTKEY_CA_RECOVERY_ENABLED` is false | Keep disabled unless a CA recover provider seam and operator approval workflow are ready |
| CA guardian mutation disabled | `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED` is false | Keep disabled unless a guardian mutation provider seam and operator approval workflow are ready |
| CA operation provider unavailable | Recover/guardian provider seam is not configured or failed before public txId | Do not retry blindly; inspect traceId, provider health, node/AelfScan state, and keep raw provider payload out of evidence |
| Contract view/write not allowlisted | Missing exact structured allowlist entry or invalid params schema | Fix `CONTRACT_ALLOWLIST_JSON`; do not use wildcards or string contains matching |
| Approve-like method denied | Missing approve cap or cap exceeded | Add a bounded `approveCapRaw`/`approveCapHuman` or lower the requested amount |
| Credential Node offline | Node WebSocket unavailable or node daemon stopped | Check `nyxid node list`, daemon logs, and NyxID console route health. Keep Gateway local/private, restart the node daemon, and do not delete wallet material. Evidence should record node id redacted, traceId when available, and route status only. |
| Gateway unavailable through node | Gateway process down, wrong endpoint URL, or private network route mismatch | Run local `/health`, verify endpoint URL in the service binding, and use the WP02 harness failure model (`GATEWAY_UNAVAILABLE`) as the expected safe error. Roll back by disabling the NyxID service binding or stopping the node route; keep wallet files intact. |
| Auth missing through node | Gateway bearer credential not configured in node-local store or wrong credential name | Confirm the credential name matches the service binding, re-add the Gateway bearer credential locally, and rerun a read-only MCP call. The expected failure is `UNAUTHORIZED` with traceId and no credential echo. |
| Catalog drift | OpenAPI changed after service registration or NyxID catalog cache is stale | Run `pnpm exec tsx scripts/verify-nyxid-catalog.ts`, refresh/re-register the custom service, and compare operation IDs. Do not expose new operation IDs until contract tests pass. |
| Public bind risk | Gateway endpoint or OpenAPI URL points at a public host | Move Gateway back to localhost/private network or document a human-approved exception before using `allowPublicGateway`. Rollback is service binding removal, not wallet deletion. |
| Postgres config rejected | Missing connection string or host/database/user tuple | Fix env/config and confirm errors do not echo the DSN or password. Roll back to SQLite if needed. |
| Tx poller churn | Node instability or unexpected pending status | Set `TX_POLLER_ENABLED=false`, inspect trace IDs, and verify tx status manually before re-enabling. |
| Portfolio unavailable | Provider seam unavailable or unsafe provider payload | Keep read-only failure; do not enable write/swap/bridge fallback. |
| Advanced policy denial | Address book or cap rule matched | Check `details.reasons`; do not bypass human approval or edit policy without operator approval. |
| Audit dashboard denied | Verified JWT subject is not in local admin allowlist or bearer auth is missing | Use an operator JWT whose verified `sub` is allowlisted; headers cannot grant admin. |

## 12. Operator Gates

Run before deployment, mission acceptance, or manual write:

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

Manual tiny-amount write verification is documented in `tests/e2e-write-small-amount/manual-checklist.md`; the complete status/evidence contract is in `docs/v0.2.0-live-pilot-checklist.md` and `docs/v0.2.0-release-evidence.md`. Live writes must not run in automated CI without a separately approved controlled environment.

## 13. v0.3.0 Domain Providers / v0.3.0 Domain Provider 运维

### 13.1 Safe Enablement Order / 安全启用顺序

Configure and validate one domain at a time. Keep `GATEWAY_WRITE_MODE=disabled`, every `*_WRITE_ENABLED_*` flag false, and the provider worker disabled while establishing read readiness. Provider URLs must be absolute HTTP(S) endpoints without embedded credentials, query strings, or fragments. Use exact package pins and build the curated bundles before startup.

每次只配置和验证一个 domain。建立 read readiness 时保持 `GATEWAY_WRITE_MODE=disabled`、所有 `*_WRITE_ENABLED_*` 为 false，并关闭 provider worker。Provider URL 必须是绝对 HTTP(S) endpoint，不能嵌入 credential、query string 或 fragment。启动前必须使用 exact package pin 并构建 curated bundle。

```bash
pnpm install --frozen-lockfile
pnpm build:provider-skills

AWAKEN_PROVIDER_ENABLED=true
AWAKEN_API_BASE_URL=https://reviewed-awaken-endpoint.example

TOMORROWDAO_PROVIDER_ENABLED=true
TOMORROWDAO_API_BASE_URL=https://reviewed-dao-endpoint.example

EFOREST_PROVIDER_ENABLED=true
EFOREST_API_BASE_URL=https://reviewed-nft-endpoint.example
```

Do not copy example hostnames into production. Obtain the current endpoints and exact AELF/tDVV contract addresses from the provider operator, verify them out-of-band, and record only sanitized identifiers in evidence.

不要把示例 hostname 复制到 production。当前 endpoint 与 exact AELF/tDVV contract address 必须由 provider operator 提供并通过带外方式核验；evidence 只能记录脱敏 identifier。

### 13.2 Per-Domain Configuration / 各 Domain 配置

| Domain | Read requirements | Prepare requirements | Send requirements |
| --- | --- | --- | --- |
| Awaken | `AWAKEN_PROVIDER_ENABLED`, `AWAKEN_API_BASE_URL`, dedicated chain RPC | per-chain token/swap-hook contracts, `AWAKEN_ALLOWANCE_MODE=exact`, positive `AWAKEN_MAX_AMOUNT_BY_SYMBOL_JSON`, bounded slippage/TTL | global write mode, per-chain write flag, healthy isolated worker, approved funded fixture |
| TomorrowDAO | provider API; some owner-scoped context may additionally require provider-side authentication | API/auth endpoints, per-chain DAO/proposal/vote contracts, proposal target allowlist, positive vote cap | global write mode, per-chain write flag, healthy worker, real proposer/voter authority and active proposal fixture |
| eForest | API endpoint and an existing public collection/item symbol | CMS endpoint, per-chain collection/multi-token/market contracts, positive supply/payment caps, allowed symbol prefixes | global write mode, per-chain write flag, healthy worker, real creator/owner rights and disposable market assets |

| Domain | Read 前提 | Prepare 前提 | Send 前提 |
| --- | --- | --- | --- |
| Awaken | `AWAKEN_PROVIDER_ENABLED`、`AWAKEN_API_BASE_URL`、独立 chain RPC | per-chain token/swap-hook contract、`AWAKEN_ALLOWANCE_MODE=exact`、正数 amount cap、受限 slippage/TTL | 全局/per-chain write flag、健康的隔离 worker、经批准的受资助 fixture |
| TomorrowDAO | provider API；部分 owner-scoped context 还需要 provider-side authentication | API/auth endpoint、per-chain DAO/proposal/vote contract、proposal target allowlist、正数 vote cap | 全局/per-chain write flag、健康 worker、真实 proposer/voter 权限和 active proposal fixture |
| eForest | API endpoint 与已存在的 public collection/item symbol | CMS endpoint、per-chain collection/multi-token/market contract、正数 supply/payment cap、允许的 symbol prefix | 全局/per-chain write flag、健康 worker、真实 creator/owner 权限和可承受损失的 market asset |

Every domain also supports explicit timeout, circuit-failure threshold, and circuit-open duration settings with the `AWAKEN_PROVIDER_*`, `TOMORROWDAO_PROVIDER_*`, and `EFOREST_PROVIDER_*` prefixes. Never enable a write merely because a read is healthy. The admin readiness response and doctor report `read`, `prepare`, and `send` independently.

每个 domain 还通过 `AWAKEN_PROVIDER_*`、`TOMORROWDAO_PROVIDER_*` 与 `EFOREST_PROVIDER_*` 配置 timeout、circuit failure threshold 和 circuit open duration。Read 健康不代表可以启用 write；admin readiness 与 doctor 会分别报告 `read`、`prepare`、`send`。

### 13.3 Read-Only Doctor / 只读 Doctor

The doctor never builds bundles, starts the Gateway, migrates storage, or invokes a business write. Build first, then run the local static check. An optional live check issues exactly three GET requests; it does not query a transaction route or create an intent.

Doctor 不会构建 bundle、启动 Gateway、迁移 storage 或调用业务 write。先构建，再运行本地 static check。可选 live check 恰好发出三个 GET；不会查询 transaction route，也不会创建 intent。

```bash
pnpm build:provider-skills
pnpm doctor:domain-providers

DOMAIN_PROVIDER_DOCTOR_BASE_URL=http://127.0.0.1:8787 \
DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN="$LOCAL_ADMIN_TOKEN" \
pnpm doctor:domain-providers
```

- `PASS`: the named static contract or configured live readiness check actually passed.
- `BLOCKED_EXTERNAL`: the check cannot pass until the printed external/configuration prerequisite is supplied.
- `NOT_RUN`: the capability or live target was not explicitly enabled; this is not evidence of readiness.

- `PASS`：对应 static contract 或已配置 live readiness check 实际通过。
- `BLOCKED_EXTERNAL`：必须先满足输出中的 external/configuration prerequisite。
- `NOT_RUN`：capability 或 live target 未显式启用；不能作为 readiness 证据。

The doctor consumes `DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN` only in an HTTP header. Never paste its value, a DSN, local filesystem path, provider credential, wallet material, or raw response into evidence.

Doctor 只在 HTTP header 中使用 `DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN`。不得把其值、DSN、本地 filesystem path、provider credential、wallet material 或 raw response 粘贴到 evidence。

### 13.4 Awaken Exact Allowance Workflow / Awaken Exact Allowance 流程

1. Run quote/pair reads and verify chain, token symbols, amount, route, fee, slippage, expiry, and configured contracts.
2. Call swap prepare with a unique owner-scoped `idempotencyKey`. If current allowance is insufficient, the response is `operation=AWAKEN_SWAP_APPROVE`, `stage=PREREQUISITE`. The approved amount is exact and cannot exceed the configured symbol cap.
3. A human compares the immutable preview and payload hash, approves the prerequisite, and sends only its `prepareId`.
4. Wait for confirmed on-chain allowance. Re-run swap prepare with a new idempotency key plus `prerequisitePrepareId`. The Gateway rejects missing, unconfirmed, mismatched, or expired prerequisites and does not silently increase allowance.
5. Review and approve the `operation=AWAKEN_SWAP`, `stage=TARGET` preview. Send only that target `prepareId`. Expired quotes require a new prepare; send never re-quotes.

1. 先运行 quote/pair read，核对 chain、token symbol、amount、route、fee、slippage、expiry 与已配置 contract。
2. 使用 owner-scoped 唯一 `idempotencyKey` 调用 swap prepare。Allowance 不足时返回 `operation=AWAKEN_SWAP_APPROVE`、`stage=PREREQUISITE`；approval amount 必须 exact 且不超过配置 cap。
3. 人工核对 immutable preview 与 payload hash，审批 prerequisite，并只发送其 `prepareId`。
4. 等待 allowance 链上确认，再使用新的 idempotency key 与 `prerequisitePrepareId` 重新 prepare swap。缺失、未确认、不匹配或过期的 prerequisite 都会 fail closed，Gateway 不会静默扩大 allowance。
5. 核对并审批 `operation=AWAKEN_SWAP`、`stage=TARGET` preview，只发送 target `prepareId`。Quote 过期必须重新 prepare；send 不会重新 quote。

### 13.5 tDVV Fixtures And Evidence / tDVV Fixture 与证据

Use the bilingual checklist in `docs/v0.3.0-agent-capabilities-live-checklist.md`. A write is permitted only when an operator explicitly configures the target, validates ownership/authority, sets a positive cap, and confirms the maximum loss. The repository does not grant DAO/NFT permissions and does not ship funded fixtures.

使用 `docs/v0.3.0-agent-capabilities-live-checklist.md` 双语 checklist。只有 operator 显式配置 target、验证 ownership/authority、设置正数 cap 并确认最大损失后才允许 write。仓库不会授予 DAO/NFT 权限，也不提供受资助 fixture。

- Awaken requires a funded tDVV EOA, fee balance, supported input/output pair, verified contracts, and a deliberately tiny amount below the configured cap.
- DAO proposal requires real proposer authority and an allowlisted harmless target; vote requires an active proposal, eligible voter, known voting power/balance, and a bounded amount.
- NFT create requires a valid seed/creator right; list/transfer requires actual ownership; buy requires an active listing, payment balance/allowance, and an explicit loss cap.

- Awaken 需要受资助 tDVV EOA、fee balance、支持的 pair、已核验 contract 与低于配置 cap 的极小 amount。
- DAO proposal 需要真实 proposer 权限与 harmless allowlisted target；vote 需要 active proposal、eligible voter、已知 voting power/balance 与 bounded amount。
- NFT create 需要有效 seed/creator right；list/transfer 需要真实 ownership；buy 需要 active listing、payment balance/allowance 与显式 loss cap。

If any item is unavailable, record `BLOCKED_EXTERNAL` and the exact prerequisite. Use `NOT_RUN` when an authorized check was intentionally not attempted. Never turn missing rights into `PASS`, invent an ID/symbol, or run mainnet to fill a tDVV evidence gap.

任何一项缺失都必须记录 `BLOCKED_EXTERNAL` 与 exact prerequisite。已授权但有意未尝试的 check 使用 `NOT_RUN`。不得把缺失权限写成 `PASS`、伪造 ID/symbol，或用 mainnet action 填补 tDVV evidence 空缺。

### 13.6 Rollback / 回滚

1. Set `GATEWAY_WRITE_MODE=disabled` and every domain per-chain write flag false. Verify new prepare/send calls fail closed.
2. Stop accepting approvals. Drain confirmed dispatches; treat `UNKNOWN` as an incident and never create a replacement prepare to guess the outcome.
3. Stop the isolated worker, then stop the Gateway. Preserve the database, encrypted journal, audit records, and Trace IDs.
4. Restore the last reviewed provider endpoints/contracts/caps, or leave the provider disabled. Restart in read-only mode and rerun the doctor plus operator readiness.
5. Deny or let outstanding unapproved preparations expire. Do not delete wallet, intent, dispatch, or evidence records.
6. On-chain approvals already confirmed survive service rollback. v0.3 has no standalone allowance-revoke operation in the 65-operation Gateway catalog. If revocation is required, an operator must perform it out of band with a separately approved wallet/tool and monitor that external transaction; do not represent it as a Gateway prepare/send action.

1. 设置 `GATEWAY_WRITE_MODE=disabled`，并关闭所有 domain per-chain write flag；确认新的 prepare/send fail closed。
2. 停止接受 approval。完成已确认 dispatch；`UNKNOWN` 必须按 incident 处理，不能创建替代 prepare 猜测结果。
3. 先停止隔离 worker，再停止 Gateway；保留 database、encrypted journal、audit record 与 Trace ID。
4. 恢复最近一次 reviewed endpoint/contract/cap，或保持 provider disabled；以 read-only mode 重启并重新运行 doctor 与 operator readiness。
5. Deny 未审批 preparation 或等待其过期；不得删除 wallet、intent、dispatch 或 evidence record。
6. 已在链上确认的 approval 不会因 service rollback 消失。v0.3 的 65-operation Gateway catalog 不提供 standalone allowance-revoke operation。需要撤销时，operator 必须使用另行批准的 wallet/tool 在带外完成并监控该 external transaction；不得将其表述为 Gateway prepare/send action。
