# Contract: 0.2.0 Production Closure

## Compatibility Rules

- Preserve all 33 existing operationIds and paths.
- Add exactly five operationIds listed below; runtime catalog total is exactly 38.
- Unknown, duplicate and explicitly forbidden operationIds fail catalog verification.
- Existing 200/201 public success DTOs remain compatible.
- `POST /wallets` and all four prepare routes require `idempotencyKey` in 0.2.0.
- All four send bodies remain exactly `{ prepareId }` with `additionalProperties: false`.
- A send may additionally return HTTP 202 when the unique dispatch is in progress.
- Protected operations declare bearer security plus documented NyxID assertion headers; public health/OpenAPI/docs remain public.

## New Operation Catalog

| Method | Path | operationId |
| --- | --- | --- |
| GET | `/wallet-provisions/{provisioningId}` | `getAelfWalletProvisioning` |
| POST | `/ca/auth/sessions` | `startAelfCaAuthorization` |
| POST | `/ca/auth/sessions/{sessionId}/challenges` | `sendAelfCaChallenge` |
| POST | `/ca/auth/sessions/{sessionId}/proofs` | `submitAelfCaGuardianProof` |
| GET | `/ca/auth/sessions/{sessionId}` | `getAelfCaAuthorizationStatus` |

## Wallet Create

### Request

`POST /wallets`

EOA shape:

```json
{
  "walletType": "EOA",
  "label": "optional public label",
  "idempotencyKey": "owner-generated-request-key"
}
```

CA shape:

```json
{
  "walletType": "CA",
  "label": "optional public label",
  "chainId": "tDVV",
  "loginIdentifier": {
    "type": "EMAIL",
    "value": "owner@example.invalid"
  },
  "idempotencyKey": "owner-generated-request-key"
}
```

Rules:

- `idempotencyKey`: 8-128 visible ASCII characters; owner-scoped.
- Same key/different normalized payload returns 409 `IDEMPOTENCY_PAYLOAD_MISMATCH`.
- CA login identifier is sent to worker; Gateway stores only hash/masked representation.
- Request does not accept wallet password, private key, mnemonic, raw keystore or provider token.

### Responses

- `201`: existing `AelfWalletPublic` for synchronously active EOA/CA profile.
- `202`: `WalletProvisionPublic` with `provisioningId`, status, expiry and optional `authSessionId`; no provider/storage refs.

### Provision Poll

`GET /wallet-provisions/{provisioningId}` returns owner-scoped `WalletProvisionPublic` or 404 without disclosing another owner's record.

## CA Authorization

### Start

`POST /ca/auth/sessions`

```json
{
  "purpose": "INTENT_SEND",
  "targetId": "prep_public_id",
  "chainId": "tDVV",
  "idempotencyKey": "owner-generated-session-key"
}
```

For WALLET_CREATE, `targetId` is a CA provisioning ID. INTENT_SEND targets a CA-wallet prepareId. Gateway derives wallet/payload hash and rejects a client-supplied payload hash.

Response is `CaAuthSessionPublic` with masked guardians and verifier options.

### Challenge

`POST /ca/auth/sessions/{sessionId}/challenges`

```json
{
  "guardianRef": "opaque-public-guardian-reference",
  "verifierId": "public-verifier-id",
  "idempotencyKey": "owner-generated-challenge-key"
}
```

Response is HTTP 202 with session ID, guardian ref, status `CODE_SENT` and expiry. No code or raw provider response is returned. Resend uses a new idempotency key and is subject to configured cooldown/rate limit.

### Proof Submission

`POST /ca/auth/sessions/{sessionId}/proofs`

Logical body fields:

```text
guardianRef: string
verifierId: string
verificationCode: string (writeOnly, never echoed or exemplified with a real value)
idempotencyKey: string
```

Rules:

- Request schema marks the code `writeOnly: true`, bounded length and `additionalProperties: false`.
- Fastify/Pino/audit redaction is installed before route hooks can observe the body.
- Gateway passes the value directly to worker RPC and does not store it.
- Response is current masked `CaAuthSessionPublic`.

### Status

`GET /ca/auth/sessions/{sessionId}` returns masked owner-scoped status. It never returns login identifier, code, verification document, proof, manager address secret or provider payload.

## Prepare Contracts

The following existing requests require `idempotencyKey`:

- `POST /transfers/prepare`
- `POST /contracts/write/prepare`
- `POST /ca/recover/prepare`
- `POST /ca/guardians/prepare`

All retain current immutable payload fields and response DTOs. The server stores a canonical payload hash. For CA wallet intents, send additionally requires one READY auth session bound to owner, prepareId, chainId and payload hash.

## Send Contracts

Existing body for all four send routes:

```json
{
  "prepareId": "prep_public_id"
}
```

Responses:

- `200`: existing tx result containing `prepareId`, `txId`, status and chainId.
- `202`: `{ prepareId, chainId, status: "SEND_IN_PROGRESS", retryAfterSeconds }`.
- `409 CA_AUTH_REQUIRED`: CA wallet intent lacks READY matching session.
- `409 DISPATCH_INTEGRITY_ERROR`: existing dispatch payload/tx digest mismatch.
- `423 WRITES_DISABLED`: emergency write mode blocks new mutation.
- `503 PROVIDER_*_UNAVAILABLE`: no new signature is attempted when a dispatch already exists.

## Identity Contract

Production protected request requirements:

```text
Authorization: Bearer <gateway credential injected by trusted NyxID path>
X-NyxID-Identity-Token: <short-lived signed identity assertion>
X-NyxID-Delegation-Token: <short-lived signed delegated access token>
```

Verification:

- Algorithm allowlist: RS256.
- Signature key: configured JWKS URL.
- Exact issuer/audience validation.
- Current time validates expiry/not-before; bounded clock tolerance only.
- Identity `sub` is owner ID.
- Delegation token must be delegated, refer to the same subject and contain configured scope.
- Unverified user/roles/scopes/agent headers are never authorization inputs.
- Admin route additionally requires `sub` in `GATEWAY_ADMIN_NYX_USER_IDS`.

Development `trusted_headers` mode is valid only when `NODE_ENV != production` and Gateway host is loopback.

## Provider Worker RPC

Transport is newline-delimited JSON request/response over configured Unix socket. Every request includes a generated `requestId` and Trace ID. Unknown methods and additional fields fail closed.

### Request Envelope

```ts
interface WorkerRequest<T> {
  version: 1;
  requestId: string;
  traceId: string;
  method: WorkerMethod;
  payload: T;
}
```

### Response Envelope

```ts
type WorkerResponse<T> =
  | { version: 1; requestId: string; ok: true; result: T }
  | {
      version: 1;
      requestId: string;
      ok: false;
      error: { code: string; message: string; retriable: boolean };
    };
```

Worker public error messages are sanitized. Stack, command, environment, filesystem path, SDK raw response and secret value never cross RPC.

### Allowed Methods

```text
health
provisionWallet
getProvision
getBalance
getPortfolio
getTokenList
estimateTransferFee
viewContract
startCaAuthorization
sendCaChallenge
submitCaProof
getCaAuthorization
prepareDispatch
submitDispatch
getDispatch
```

### Dispatch Preparation

```ts
interface PrepareDispatchRequest {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletType: "EOA" | "CA";
  walletRef: string;
  operation: string;
  chainId: "AELF" | "tDVV";
  immutablePayload: Record<string, unknown>;
  caSessionRef?: string;
}

interface PreparedDispatchResult {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  txId: string;
  signedDigest: string;
  state: "SIGNED" | "SUBMITTED";
}
```

Rules:

- First call builds/signs and journals encrypted bytes before returning.
- Repeated call returns existing result only when prepareId and payloadHash match.
- RPC never returns signed bytes.

### Dispatch Submission

```ts
interface SubmitDispatchRequest {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  txId: string;
  signedDigest: string;
}

interface SubmittedDispatchResult {
  dispatchRef: string;
  txId: string;
  signedDigest: string;
  state: "SUBMITTED";
}
```

The worker decrypts and submits existing bytes. It rejects mismatches and never signs from this method.

## Configuration Contract

New keys:

```text
AELF_NODE_AELF_RPC_URL
AELF_NODE_TDVV_RPC_URL
AELF_NODE_LEGACY_MULTI_CHAIN_PROXY
AELFSCAN_API_BASE_URL
NYXID_IDENTITY_MODE
NYXID_JWKS_URL
NYXID_ISSUER
NYXID_AUDIENCE
NYXID_REQUIRED_DELEGATION_SCOPE
GATEWAY_ADMIN_NYX_USER_IDS
GATEWAY_WRITE_MODE
PORTKEY_WORKER_MODE
PORTKEY_WORKER_COMMAND
PORTKEY_WORKER_SOCKET_PATH
PORTKEY_WORKER_DATA_DIR
PORTKEY_WORKER_JOURNAL_KEY_SOURCE
PORTKEY_CA_WALLET_PASSWORD_SOURCE
```

`AELF_NODE_BASE_URL` and `AELFSCAN_BASE_URL` remain deprecated aliases for one release. Production cannot silently use one ordinary node for both chains.

## Catalog Forbidden Surface

The exact validator continues to reject raw/private/destructive IDs, including private-key/mnemonic/keystore export/import/backup/delete, raw signer/send, arbitrary CA forward call, arbitrary contract send, unlimited approve, bridge/DEX/DAO and operator mutation/config operations. The five CA/provisioning additions above are the only catalog expansion in 0.2.0.
