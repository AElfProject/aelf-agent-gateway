# Contract: NyxID Credential Node And Catalog Integration

## Purpose

This contract defines how NyxID should wrap `aelf-wallet-gateway` through a Credential Node while preserving the local/private wallet signing boundary.

## Invariants

- Gateway stays on localhost or a private network.
- NyxID custom service uses Gateway OpenAPI as the MCP catalog source.
- Credential Node injects only the Gateway HTTP bearer credential.
- Wallet signing material never becomes a NyxID service credential.
- Agent-facing tools are limited to approved OpenAPI operationIds.
- Live evidence committed to the repository must be sanitized.

## Custom Service Registration Template

Operators should register the Gateway as a NyxID custom service with safe placeholders.

```bash
nyxid service add --custom \
  --slug aelf-wallet-gateway \
  --label "aelf Wallet Gateway" \
  --endpoint-url "http://127.0.0.1:8787" \
  --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
  --auth-method bearer \
  --auth-key-name "Authorization" \
  --credential-env GATEWAY_TOKEN_NAME \
  --via-node NODE_ID_REDACTED
```

The placeholder `GATEWAY_TOKEN_NAME` is a local credential name, not the credential value.

## Credential Node Registration Template

```bash
nyxid node register \
  --token NODE_REGISTRATION_TOKEN_FROM_CONSOLE \
  --url wss://NYXID_HOST/api/v1/nodes/ws

nyxid node list

nyxid node credentials add \
  --node NODE_ID_REDACTED \
  --service aelf-wallet-gateway \
  --name GATEWAY_TOKEN_NAME
```

The registration token is shown here only as a placeholder. Do not commit real node registration tokens, node auth tokens, node signing secrets, Gateway bearer values, delegation tokens, or wallet signing credentials.

## Required OperationIds

The NyxID catalog must expose these approved Gateway operationIds:

- `getAelfGatewayHealth`
- `getAelfChains`
- `createAelfWallet`
- `listAelfWallets`
- `getAelfWallet`
- `getAelfBalance`
- `prepareAelfTransfer`
- `sendAelfTransfer`
- `getAelfApproval`
- `decideAelfApproval`
- `getAelfTransactionResult`
- `searchAelfscan`
- `getAelfscanAddressDetail`
- `getAelfscanTransactionDetail`
- `listAelfAuditEvents`
- `listAelfGatewayMetrics`

## Forbidden OperationIds

The NyxID catalog must not expose operations for:

- wallet import, backup, delete, private material export, or mnemonic display
- raw transfers that bypass `prepareId`
- unlimited approvals
- arbitrary contract sends
- CA recover or guardian mutation
- raw Portkey CLI or signer commands

Representative forbidden operationIds:

- `importAelfWallet`
- `backupAelfWallet`
- `deleteAelfWallet`
- `exportAelfPrivateKey`
- `rawAelfTransfer`
- `approveAelfSpender`
- `sendAelfContract`
- `recoverAelfWallet`
- `portkeyBackupWallet`
- `portkeyImportWallet`

## Automated Verification Contract

The local verifier must:

1. Build or fetch Gateway OpenAPI.
2. Extract all operationIds.
3. Fail if any required operationId is missing.
4. Fail if any forbidden operationId is present.
5. Fail if `sendAelfTransfer` accepts fields other than `prepareId`.
6. Emit only sanitized output.

## Local Node-Routed Harness Contract

The deterministic harness must simulate:

1. NyxID request metadata arriving at a local Credential Node.
2. Local credential lookup by credential name.
3. Gateway bearer injection into a localhost Gateway request.
4. Response propagation with traceId.

Required positive checks:

- `/health` succeeds when bearer injection is present.
- `/openapi.json` exposes the safe operationIds.
- A read-only route can be called without wallet signing credential involvement.

Required negative checks:

- Missing Gateway bearer credential is rejected safely.
- Harness payload cannot include wallet signing material.
- Harness output redacts Gateway bearer and NyxID delegation values.

## Live Evidence Template

Commit only sanitized values:

```text
verificationDate: YYYY-MM-DD
nyxDeployment: hosted-or-self-hosted-descriptor
serviceSlug: aelf-wallet-gateway
nodeIdRedacted: node-...-last4
gatewayBinding: localhost-or-private-network
catalogOperationIds: see required list above
routedEvidence: routed via node, node id redacted, trace id recorded
mcpClientEvidence: sanitized client config check or external screenshot reference
secretReview: no credential values committed
```

Do not commit raw command output until it has been reviewed for secrets.
