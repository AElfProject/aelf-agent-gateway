# NyxID Credential Node Live Checklist

This checklist is for a manual hosted or self-hosted NyxID run. It is operator-gated and must not run in CI. Commit only sanitized evidence.

Use exactly one result status: `not_run`, `blocked`, `failed`, or `passed`. File existence, an empty template, or a local routing harness is not hosted evidence.

## 1. Preflight

- Confirm the installed NyxID CLI syntax with `nyxid --help`, `nyxid node --help`, `nyxid service --help`, and `nyxid node credentials --help`.
- Confirm Gateway runs on `127.0.0.1`, `localhost`, or a private network address.
- Confirm real wallet signing material stays local to the Gateway host.
- Confirm the Credential Node credential name is for Gateway HTTP auth only, for example `GATEWAY_TOKEN_NAME`.
- Confirm no wallet password, private key, mnemonic, raw keystore, signer environment value, backup, or export material is configured as a NyxID service credential.
- Confirm production uses `NYXID_IDENTITY_MODE=jwt` with HTTPS JWKS, exact issuer/audience, required delegation scope, and a verified-sub admin allowlist.
- Confirm the hosted NyxID deployment can mint the Gateway's dedicated delegation scope. Do not silently replace `wallet:write` with the broader `proxy:*`; a compatibility probe may use `proxy:*` only with writes disabled and must remain a release blocker.

## 2. Local Gateway Checks

Run from the Gateway host:

```bash
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/openapi.json
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm test:security
```

Pass criteria:

- Health response is successful and does not include wallet paths or secret sources.
- OpenAPI exposes exactly 38 approved operation IDs only.
- Catalog verifier passes.
- Secret scan and security tests pass.

## 3. Credential Node Registration

Run from the operator host. Replace placeholders at execution time only.

```bash
nyxid node register-token --name aelf-wallet-gateway-local

nyxid node register \
  --token NODE_REGISTRATION_TOKEN_FROM_CONSOLE \
  --url wss://NYXID_HOST/api/v1/nodes/ws \
  --keychain

nyxid node daemon install
nyxid node daemon start
nyxid node agent-status
nyxid node list
```

Evidence to keep:

- NyxID deployment descriptor, such as hosted production, hosted staging, or self-hosted environment name.
- Redacted node id, such as `node-...-last4`.
- Node status without auth token, registration token, or daemon credential values.

## 4. Node-Local Gateway Credential

Store the Gateway bearer credential in the Credential Node local credential store, not in this repository.

With NyxID CLI v0.8.0, create the node-local target mapping, then accept it on the node host. Load `GATEWAY_AUTHORIZATION` from the local secret store and include the `Bearer ` prefix; never paste the value into shell history.

```bash
nyxid node-credential push NODE_ID_REDACTED \
  --slug aelf-wallet-gateway \
  --injection-method header \
  --field-name Authorization \
  --target-url http://127.0.0.1:8787 \
  --label "Gateway bearer"

nyxid node credentials pending
nyxid node credentials accept aelf-wallet-gateway \
  --value-env GATEWAY_AUTHORIZATION
nyxid node credentials list
```

Pass criteria:

- Credential name does not imply wallet signing material.
- Credential value is not printed into evidence.
- Wallet signing environment stays attached only to the Gateway process.

## 5. Custom Service Binding

Register or update the NyxID custom service through the Credential Node:

```bash
nyxid service add --custom \
  --slug aelf-wallet-gateway \
  --label "aelf Wallet Gateway" \
  --endpoint-url "http://127.0.0.1:8787" \
  --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
  --auth-method bearer \
  --auth-key-name "Authorization" \
  --via-node NODE_ID_REDACTED
```

Pass criteria:

- Service slug is `aelf-wallet-gateway`.
- Endpoint URL and OpenAPI URL are localhost/private unless a human-approved public binding exception exists.
- Binding includes explicit node routing.
- Installed CLI help confirms any local flag-name differences.

## 6. Catalog OperationId Proof

Inspect the NyxID service catalog:

```bash
nyxid service show USER_SERVICE_ID
nyxid proxy discover --output json
nyxid proxy request aelf-wallet-gateway openapi.json \
  --via-service USER_SERVICE_ID \
  --output json
```

Required operation IDs:

```text
getAelfGatewayHealth
getAelfChains
createAelfWallet
listAelfWallets
getAelfWallet
getAelfWalletProvisioning
getAelfBalance
getAelfPortfolio
getAelfTokenList
setAelfActiveWallet
prepareAelfTransfer
sendAelfTransfer
viewAelfContract
prepareAelfContractWrite
sendAelfContractWrite
startAelfCaAuthorization
sendAelfCaChallenge
submitAelfCaGuardianProof
getAelfCaAuthorizationStatus
prepareAelfCaRecover
sendAelfCaRecover
prepareAelfGuardianMutation
sendAelfGuardianMutation
getAelfApproval
decideAelfApproval
getAelfTransactionResult
searchAelfscan
getAelfscanAddressDetail
getAelfscanTransactionDetail
getAelfscanBlockDetail
getAelfscanTokenDetail
getAelfscanNftDetail
getAelfscanStatistics
listAelfscanContractEvents
listAelfAuditEvents
exportAelfAuditEvents
listAelfGatewayMetrics
getAelfOperatorReadiness
```

Forbidden proof:

- No wallet import, backup, delete, private material export, raw transfer, arbitrary contract send, CA recover, or guardian mutation operation appears.
- `sendAelfTransfer` is still a `prepareId`-only send tool.
- `sendAelfContractWrite` is also a `prepareId`-only send tool.

## 7. Read-Only MCP Tool Proof

From the configured MCP client, call one read-only Gateway tool through NyxID:

- `getAelfGatewayHealth`
- `getAelfChains`
- `getAelfBalance` against a known safe wallet, if available

Pass criteria:

- Request routes through the Credential Node.
- Gateway returns a traceId or operator-safe error.
- Response and evidence do not include Gateway bearer values, delegation values, wallet password values, private key material, mnemonic material, raw keystore data, or signer internals.

## 8. Routed Audit And Node Evidence

Collect sanitized evidence from Gateway audit, NyxID service view, node logs, or external screenshots. Store external screenshots outside the repository unless they have been reviewed for secrets.

Evidence should show:

- route mode is Credential Node or node-routed
- node id is redacted
- service slug is `aelf-wallet-gateway`
- traceId is recorded
- request path or operationId is recorded
- status code or operator-safe error is recorded
- credential injection succeeded for positive reads
- no wallet signing credential was present

Production positive proof must include both a signed identity JWT and delegation JWT routed to the Gateway. Negative proof must show wrong signature, expiry, issuer, audience, required scope, and forged user/role/scope headers all fail closed. Evidence records status/Trace ID only; JWT values must never be captured.

## 9. Failure Drills

Run or simulate these before declaring live readiness:

| Drill | Expected Result | Safe Rollback |
| --- | --- | --- |
| Node offline | NyxID or client reports node route unavailable; Gateway remains local/private | Restart node daemon or disable service binding |
| Gateway unavailable | Routed request returns retriable unavailable error with traceId | Fix endpoint URL or restart Gateway |
| Auth missing | Gateway returns unauthorized error without echoing credential values | Re-add Gateway bearer credential to node-local store |
| Catalog drift | Catalog verifier or NyxID catalog comparison fails | Refresh OpenAPI registration after tests pass |
| Public bind risk | Profile validation or operator review rejects public endpoint | Rebind Gateway to localhost/private network |

Rollback must not delete wallet material. Wallet deletion, rotation, or restore is a separate human-approved recovery process.

## 10. Sanitized Evidence Template

```text
verificationDate: YYYY-MM-DD
operator: redacted-person-or-team
nyxDeployment: hosted-or-self-hosted-descriptor
gatewayBinding: localhost-or-private-network
serviceSlug: aelf-wallet-gateway
nodeIdRedacted: node-...-last4
credentialName: GATEWAY_TOKEN_NAME
catalogVerifier: pass
catalogOperationIds: approved-list-matched
forbiddenOperationIds: absent
mcpReadOnlyTool: getAelfChains-or-getAelfGatewayHealth
routedEvidence: node-routed, traceId recorded, node id redacted
positiveStatus: success-or-operator-safe-error
failureDrills: node-offline, gateway-unavailable, auth-missing, catalog-drift, public-bind-risk
identityJwtNegativeChecks: wrong-signature, expired, issuer, audience, scope, forged-headers
secretReview: no credential values committed
externalEvidenceRef: sanitized-ticket-or-screenshot-reference
liveVerdict: not_run|blocked|failed|passed
blockerOrFailure: required unless passed
```

Before committing evidence, run:

```bash
pnpm test:security
pnpm secret:scan
```
