# Contract: CA Recover and Guardian Governed Flow

**Mission**: `7-ca-recover-guardian-governed-flow-01KX2T93`  
**Date**: 2026-07-09

## Policy Contract

| Env Var | Default | Meaning |
| --- | --- | --- |
| `PORTKEY_CA_ENABLED` | `false` | Existing CA public wallet profile gate. |
| `PORTKEY_CA_RECOVERY_ENABLED` | `false` | Enables Gateway-curated CA recover prepare/send. |
| `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED` | `false` | Enables Gateway-curated guardian mutation prepare/send. |

Disabled errors:

| Operation | Error Code | HTTP |
| --- | --- | --- |
| Recover prepare/send while disabled | `CA_RECOVERY_DISABLED` | 403 |
| Guardian prepare/send while disabled | `CA_GUARDIAN_MUTATION_DISABLED` | 403 |
| Provider seam absent | `CA_OPERATION_PROVIDER_UNAVAILABLE` | 503 |

## API Operation IDs

Allowed curated operation IDs:

| Method | Path | Operation ID |
| --- | --- | --- |
| `POST` | `/ca/recover/prepare` | `prepareAelfCaRecover` |
| `POST` | `/ca/recover/send` | `sendAelfCaRecover` |
| `POST` | `/ca/guardians/prepare` | `prepareAelfGuardianMutation` |
| `POST` | `/ca/guardians/send` | `sendAelfGuardianMutation` |

Forbidden raw operation IDs remain forbidden:

- `recoverAelfWallet`
- `mutateAelfGuardian`
- `registerAelfGuardian`
- `updateAelfGuardian`
- `removeAelfGuardian`
- `portkeyCaForwardCall`
- `portkeyCaRecover`
- `recoverPortkeyCaWallet`
- `mutatePortkeyGuardian`
- `portkeyBackupWallet`
- `portkeyImportWallet`
- `portkeyExportPrivateKey`

## Request Schemas

### `prepareAelfCaRecover`

```json
{
  "type": "object",
  "required": ["fromWalletId", "chainId", "recoverTarget"],
  "properties": {
    "fromWalletId": { "type": "string", "minLength": 1 },
    "chainId": { "enum": ["AELF", "tDVV"] },
    "recoverTarget": {
      "type": "object",
      "required": ["type", "identifier"],
      "properties": {
        "type": { "type": "string", "minLength": 1, "maxLength": 64 },
        "identifier": { "type": "string", "minLength": 1, "maxLength": 240 }
      },
      "additionalProperties": false
    },
    "reason": { "type": "string", "minLength": 1, "maxLength": 240 },
    "idempotencyKey": { "type": "string", "minLength": 1, "maxLength": 120 }
  },
  "additionalProperties": false
}
```

### `prepareAelfGuardianMutation`

```json
{
  "type": "object",
  "required": ["fromWalletId", "chainId", "action", "guardian"],
  "properties": {
    "fromWalletId": { "type": "string", "minLength": 1 },
    "chainId": { "enum": ["AELF", "tDVV"] },
    "action": { "enum": ["add", "update", "remove"] },
    "guardian": {
      "type": "object",
      "required": ["type", "identifier"],
      "properties": {
        "type": { "type": "string", "minLength": 1, "maxLength": 64 },
        "identifier": { "type": "string", "minLength": 1, "maxLength": 240 },
        "label": { "type": "string", "minLength": 1, "maxLength": 120 }
      },
      "additionalProperties": false
    },
    "reason": { "type": "string", "minLength": 1, "maxLength": 240 },
    "idempotencyKey": { "type": "string", "minLength": 1, "maxLength": 120 }
  },
  "additionalProperties": false
}
```

### Send Schemas

Both `sendAelfCaRecover` and `sendAelfGuardianMutation`:

```json
{
  "type": "object",
  "required": ["prepareId"],
  "properties": {
    "prepareId": { "type": "string", "minLength": 1 }
  },
  "additionalProperties": false
}
```

## Response Contract

Prepare response:

```json
{
  "prepareId": "prep_...",
  "approvalId": "appr_...",
  "approvalUrl": "/approvals/appr_...",
  "operation": "CA_RECOVER",
  "status": "PENDING_APPROVAL",
  "walletId": "wlt_...",
  "chainId": "AELF",
  "caHash": "public-ca-hash",
  "caAddress": "ELF_PUBLIC_CA_AELF",
  "payloadHash": "sha256hex",
  "riskLevel": "CRITICAL",
  "approvalRequired": true,
  "expiresAt": "2026-07-09T00:00:00.000Z",
  "summary": {}
}
```

Send response:

```json
{
  "prepareId": "prep_...",
  "operation": "CA_RECOVER",
  "txId": "64_HEX_CHARS",
  "status": "SENT",
  "chainId": "AELF"
}
```

## Provider Seam Contract

The provider receives sanitized execution inputs only after approval.

```ts
export interface PortkeyCaRecoverExecutionInput {
  prepareId: string;
  ownerNyxUserId: string;
  walletId: string;
  chainId: "AELF" | "tDVV";
  storageRef: string;
  caHash: string;
  caAddress: string;
  payloadHash: string;
  recoverTarget: { type: string; identifier: string };
  reason?: string;
}

export interface PortkeyCaGuardianMutationExecutionInput {
  prepareId: string;
  ownerNyxUserId: string;
  walletId: string;
  chainId: "AELF" | "tDVV";
  storageRef: string;
  caHash: string;
  caAddress: string;
  payloadHash: string;
  action: "add" | "update" | "remove";
  guardian: { type: string; identifier: string; label?: string };
  reason?: string;
}
```

Provider output must normalize to:

```ts
export interface PortkeyCaExecutionPublicResult {
  txId: string;
  status?: "SENT" | "TX_PENDING" | "CONFIRMED" | "FAILED";
}
```

## Catalog Guard

`validateNyxIdCatalogContract` must additionally verify:

- all four curated CA operation IDs exist;
- all forbidden raw CA operation IDs are absent;
- `sendAelfCaRecover` and `sendAelfGuardianMutation` request schemas contain only `prepareId`;
- no UI-only route receives a NyxID agent operation ID.

## Audit Contract

Audit metadata for CA operations:

| Field | Value |
| --- | --- |
| `walletId` | CA wallet id |
| `chainId` | request chain |
| `riskLevel` | `CRITICAL` |
| `approvalId` | approval event id when available |
| `txId` | public tx id when available |
| `operationId` | curated API operation ID |
| `traceId` | existing trace plugin value |

Audit metadata must not contain raw provider request/response or secret material.
