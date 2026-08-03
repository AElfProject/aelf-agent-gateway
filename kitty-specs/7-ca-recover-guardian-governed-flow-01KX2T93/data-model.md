# Data Model: 7.CA Recover and Guardian Governed Flow

**Date**: 2026-07-09  
**Mission**: `7-ca-recover-guardian-governed-flow-01KX2T93`

## Existing Entities Reused

### WalletProfile

Already stores wallet ownership and CA public metadata.

| Field | Use In Mission 7 |
| --- | --- |
| `id` | `fromWalletId` / `walletId` for CA operation prepare. |
| `ownerNyxUserId` | Ownership check for prepare/send. |
| `walletType` | Must be `CA` for recover/guardian operations. |
| `baseAddress`, `aelfAddress`, `tdvvAddress` | Chain-specific public address source. |
| `caHash`, `caAddress` | Required public CA metadata for operation payload. |
| `storageRef` | Provider reference only; never returned in CA operation response. |

### ApprovalEvent

Existing human approval state machine remains the source of truth for approve/deny/expiry.

| Field | Use In Mission 7 |
| --- | --- |
| `id` | Returned as `approvalId` and used by local approval UI. |
| `txIntentId` or CA intent reference | Links approval to prepared CA operation. |
| `approverNyxUserId` | Must match owner. |
| `channel` | `LOCAL` for this mission. |
| `status` | `PENDING`, `APPROVED`, `DENIED`, `EXPIRED`. |
| `expiresAt` | Blocks late send. |

## CA Operation Intent

Implementation may extend `TxIntent` or create `CaOperationIntent`. The required logical model is the same either way.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `id` | string | yes | Prefix `prep_`; externally returned as `prepareId`. |
| `ownerNyxUserId` | string | yes | NyxID owner; never optional. |
| `walletId` | string | yes | References a CA `WalletProfile`. |
| `operation` | enum | yes | `CA_RECOVER` or `CA_GUARDIAN_MUTATION`. |
| `chainId` | enum | yes | `AELF` or `tDVV`. |
| `caHash` | string | yes | Public CA hash copied from wallet metadata. |
| `caAddress` | string | yes | Public CA address copied from wallet metadata. |
| `fromAddress` | string | yes | Chain-specific public wallet address. |
| `guardianAction` | enum/null | conditional | `add`, `update`, `remove`; only for guardian mutation. |
| `guardianIdentifierHash` | string/null | conditional | Hash or public identifier safe for UI; no guardian secret. |
| `recoverTargetHash` | string/null | conditional | Public recover target hash/identifier; no verification code. |
| `reason` | string/null | no | Human-readable safe reason; length bounded and redacted on render. |
| `publicSummaryJson` | JSON string | yes | Canonical public fields only, used by approval UI/audit. |
| `payloadHash` | SHA-256 hex | yes | Hash of canonical public payload. |
| `idempotencyKey` | string/null | no | Same owner + same key must map to same payload hash. |
| `status` | enum | yes | `PENDING_APPROVAL`, `SENT`, `TX_PENDING`, `CONFIRMED`, `FAILED`, `DENIED`, `EXPIRED` depending existing enum support. |
| `riskLevel` | enum | yes | `CRITICAL` by default. |
| `approvalId` | string/null | yes after prepare | Links approval event. |
| `expiresAt` | ISO timestamp | yes | Same TTL approach as transfer/contract write. |
| `txId` | string/null | no | Public chain tx id if provider returns one. |
| `errorCode` | string/null | no | Sanitized code. |
| `errorMessage` | string/null | no | Sanitized, no provider raw secret. |
| `createdAt`, `updatedAt` | ISO timestamp | yes | Repository-owned. |

## Public API Shapes

### PrepareAelfCaRecoverInput

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `fromWalletId` | string | yes | Existing CA wallet owned by NyxID user. |
| `chainId` | `AELF`/`tDVV` | yes | Existing chain enum. |
| `recoverTarget` | object | yes | Public target metadata only; no private key, code or raw signed tx. |
| `reason` | string | no | 1..240 chars; rendered escaped/redacted. |
| `idempotencyKey` | string | no | Existing idempotency style. |

### PrepareAelfGuardianMutationInput

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `fromWalletId` | string | yes | Existing CA wallet owned by NyxID user. |
| `chainId` | `AELF`/`tDVV` | yes | Existing chain enum. |
| `action` | enum | yes | `add`, `update`, `remove`. |
| `guardian` | object | yes | Public guardian identifier/label/type only; no secret/code/private data. |
| `reason` | string | no | 1..240 chars. |
| `idempotencyKey` | string | no | Same owner + same key requires same payload. |

### Send Inputs

Both send routes use the same strict shape:

```json
{
  "prepareId": "prep_..."
}
```

`additionalProperties` must be `false`.

### Public Prepare Response

| Field | Type | Notes |
| --- | --- | --- |
| `prepareId` | string | Intent id. |
| `approvalId` | string | Approval event id. |
| `approvalUrl` | string | Local approval page. |
| `operation` | enum | `CA_RECOVER` or `CA_GUARDIAN_MUTATION`. |
| `status` | enum | Usually `PENDING_APPROVAL`. |
| `walletId` | string | Public wallet id. |
| `chainId` | enum | Chain id. |
| `caHash` | string | Public CA hash. |
| `caAddress` | string | Public CA address. |
| `payloadHash` | string | Immutable public payload hash. |
| `riskLevel` | string | `CRITICAL`. |
| `approvalRequired` | boolean | True while pending. |
| `expiresAt` | string | ISO timestamp. |
| `summary` | object | Safe public summary only. |

### Public Send Result

| Field | Type | Notes |
| --- | --- | --- |
| `prepareId` | string | Intent id. |
| `operation` | enum | CA operation type. |
| `txId` | string | Optional until provider returns public tx id. |
| `status` | enum | `SENT`, `TX_PENDING`, `CONFIRMED` or `FAILED`. |
| `chainId` | enum | Chain id. |

## Provider Seam

### PortkeyCaProvider

The existing provider interface is extended with optional execution methods:

```ts
interface PortkeyCaProvider {
  createWallet(input: PortkeyCaCreateWalletInput): Promise<unknown>;
  recoverWallet?(input: PortkeyCaRecoverExecutionInput): Promise<unknown>;
  mutateGuardian?(input: PortkeyCaGuardianMutationExecutionInput): Promise<unknown>;
}
```

Execution input contains public intent data plus `storageRef` and `prepareId` so an operator-controlled provider can locate local wallet material. It must not include manager key, guardian secret, verification code, private key, mnemonic, wallet password, raw keystore, raw signed tx or provider token.

Provider output is normalized into:

```ts
{
  txId: string;
  status?: "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED";
}
```

Any secret-bearing field causes `CA_PROVIDER_SECRET_EXPOSURE` or `CA_PROVIDER_INVALID_RESPONSE`.

## State Transitions

| From | Event | To | Guard |
| --- | --- | --- | --- |
| none | prepare | `PENDING_APPROVAL` | Policy enabled, CA wallet valid, input public-only. |
| `PENDING_APPROVAL` | approval deny | `DENIED` | Existing approval state machine. |
| `PENDING_APPROVAL` | approval expiry | `EXPIRED` | Existing expiry check before send. |
| `PENDING_APPROVAL` | approval approve + send | `SENT`/`TX_PENDING` | Approval approved, payload hash matches, provider returns public txId. |
| `SENT`/`TX_PENDING` | poll/result update | `CONFIRMED`/`FAILED` | Existing tx result semantics if tx poller supports operation. |
| terminal | send retry | unchanged | No provider replay. |

## Indexing / Repository Notes

- Lookup by `(ownerNyxUserId, id)` must be efficient.
- Lookup by `(ownerNyxUserId, idempotencyKey)` must preserve existing idempotency behavior.
- Poller inclusion is optional. If CA operation tx results are pollable, list queries must remain bounded.
- SQLite and Postgres schemas must use matching enum/check constraints.

## Redaction Rules

The following strings or field names are forbidden in CA operation inputs, outputs, persistence, UI and docs examples:

- `privateKey`, `mnemonic`, `rawKeystore`, `walletPassword`, `keystorePassword`
- `managerKey`, `managerPrivate`, `manager_key`
- `guardianSecret`, `guardianRecoverySecret`, `verificationCode`
- `authorization`, `bearer`, `delegationToken`, `providerSecret`, `apiKey`
- raw signed transaction material or provider raw request/response JSON
