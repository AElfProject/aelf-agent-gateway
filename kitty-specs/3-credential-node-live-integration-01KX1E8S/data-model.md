# Data Model: Credential Node Live Integration

This mission primarily adds contracts, validation helpers, tests, and operator evidence. It does not add persistent application tables.

## NyxidCredentialNodeProfile

Describes the operator-controlled Credential Node route for the Gateway.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `serviceSlug` | string | yes | Stable NyxID custom service slug, expected `aelf-wallet-gateway` by default |
| `gatewayBaseUrl` | URL string | yes | Must be localhost or private network unless explicit operator override is present |
| `openApiUrl` | URL string | yes | Usually `${gatewayBaseUrl}/openapi.json` |
| `nodeId` | string | live only | Sanitized node identifier; never a node token or signing secret |
| `credentialName` | string | yes | Name of the Gateway bearer credential stored locally for node injection |
| `nyxHost` | URL string | live only | Hosted/self-hosted NyxID base URL |
| `mcpClient` | enum/string | optional | Codex, Claude Code, Cursor, VS Code, or generic MCP client |

Validation:

- `gatewayBaseUrl` should be `127.0.0.1`, `localhost`, loopback IPv6, or RFC1918/private network by default.
- `credentialName` must describe a Gateway bearer credential only.
- No field may contain a credential value.

## NyxidCatalogContract

Defines operationIds visible to NyxID/MCP clients.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `requiredOperationIds` | string[] | yes | Existing approved Gateway operations |
| `forbiddenOperationIds` | string[] | yes | Backup/import/delete/raw signer/raw contract/CA recover/guardian mutation operations |
| `generatedOperationIds` | string[] | runtime | Extracted from generated OpenAPI |
| `missingOperationIds` | string[] | runtime | Non-empty means catalog drift failure |
| `unexpectedForbiddenOperationIds` | string[] | runtime | Non-empty means unsafe exposure failure |

Validation:

- All required operationIds must exist exactly once.
- No forbidden operationId may appear.
- `sendAelfTransfer` request body remains limited to `prepareId`.

## NodeRoutedRequestEvidence

Sanitized automated evidence produced by the local routing harness.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `routeMode` | string | yes | Expected `credential-node-harness` or `node-routed` |
| `serviceSlug` | string | yes | No secret value |
| `nodeId` | string | optional | Sanitized test/live node id only |
| `requestPath` | string | yes | Example `/health` or `/openapi.json` |
| `statusCode` | number | yes | HTTP response status |
| `traceId` | string | yes | Gateway trace id or safe test trace |
| `credentialInjected` | boolean | yes | Whether Gateway bearer credential was injected by harness |
| `containsWalletSigningCredential` | boolean | yes | Must always be false |

Validation:

- Evidence must redact authorization, delegation, identity token, provider, wallet, signer, and keystore values.
- Missing Gateway bearer credential must produce a safe auth error.

## LiveVerificationEvidence

Manual operator evidence for hosted NyxID validation.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `verificationDate` | date string | yes | Local date of operator run |
| `operator` | string | optional | Human/team label, no account tokens |
| `nyxDeployment` | string | yes | Hosted/self-hosted descriptor, no secret-bearing URLs if private |
| `serviceSlug` | string | yes | Custom service slug |
| `nodeIdRedacted` | string | yes | Redacted or partial node id |
| `gatewayBinding` | string | yes | Local/private binding category, not a secret |
| `catalogOperationIds` | string[] | yes | Safe operationIds observed in catalog |
| `routedEvidence` | object | yes | `routed_via`/node route proof in deployment-specific wording |
| `mcpClientEvidence` | string | optional | Client config result or screenshot reference outside repo |
| `secretReview` | object | yes | Checklist confirming no committed secrets |

Validation:

- Evidence committed to repo must contain placeholders or redacted identifiers only.
- Raw screenshots/logs with tokens should be stored outside the repository or sanitized first.

## CredentialInjectionBoundary

Describes the allowed and forbidden credential movement.

Allowed:

- Credential Node injects Gateway bearer credential into the local Gateway request.
- NyxID identity headers may reach Gateway when configured.
- Gateway writes redacted audit events with traceId and user metadata.

Forbidden:

- NyxID service credentials contain wallet password source value, private key material, mnemonic material, raw keystore data, signer env values, or Portkey runtime internals.
- Agent supplies backup/import/export/delete/raw signer parameters.
- Docs, tests, or evidence record real registration tokens, node auth tokens, Gateway bearer values, delegation tokens, or signing credentials.
