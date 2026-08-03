# Contract: CA Guardian and Contract Allowlist Write Flow

## Agent-Facing Operation IDs

The exact route paths may be finalized in implementation, but the catalog rules are fixed:

Allowed new operation IDs may include:

| Operation ID | Risk | Contract |
| --- | --- | --- |
| `viewAelfContract` | LOW/MEDIUM | Read-only; allowlisted view only; no signer or approval |
| `prepareAelfContractWrite` | HIGH/CRITICAL | Creates immutable `CONTRACT_WRITE` intent and approval |
| `sendAelfContractWrite` | HIGH/CRITICAL | Body is only `prepareId`; provider called only after approval |
| `createAelfCaWallet` or existing `createAelfWallet(walletType=CA)` | MEDIUM/HIGH | Returns public CA metadata only when CA provider enabled |

Forbidden operation IDs remain forbidden:

```text
importAelfWallet
backupAelfWallet
deleteAelfWallet
exportAelfPrivateKey
rawAelfTransfer
approveAelfSpender
sendAelfContract
recoverAelfWallet
mutateAelfGuardian
portkeyBackupWallet
portkeyImportWallet
portkeyExportPrivateKey
rawAelfContractSend
rawAelfManagerForwardCall
rawPortkeyCaRecover
rawPortkeyGuardianMutation
```

## Contract View Request

```json
{
  "chainId": "AELF",
  "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
  "methodName": "GetBalance",
  "params": {
    "symbol": "ELF",
    "owner": "ELF_xxx_AELF"
  }
}
```

Rules:

- Must match a `methodType=view` allowlist entry.
- Must not create tx intent or approval.
- Must not call signer/broadcast provider.
- Provider result must be redacted before response/audit.

## Contract Write Prepare Request

```json
{
  "fromWalletId": "wlt_01J...",
  "chainId": "AELF",
  "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
  "methodName": "Transfer",
  "params": {
    "to": "ELF_xxx_AELF",
    "symbol": "ELF",
    "amount": "100000000"
  },
  "idempotencyKey": "optional-client-key"
}
```

Rules:

- Must match a write or approve allowlist entry.
- Approve-like methods must define and pass an approve cap.
- Must create `CONTRACT_WRITE` tx intent with payloadHash and approval event.
- Must return a human-readable risk summary.

## Contract Write Send Request

```json
{
  "prepareId": "prep_01J..."
}
```

OpenAPI body schema must have:

- required: `["prepareId"]`
- properties: only `prepareId`
- `additionalProperties: false`

Rules:

- Must reject missing approval, denial, expiry, wrong owner, terminal intent and payload mismatch.
- Must call provider once for approved non-terminal intent.
- Duplicate send after txId returns the existing txId/status without rebroadcast.

## CA Public Metadata Response

```json
{
  "walletId": "wlt_01J...",
  "walletType": "CA",
  "baseAddress": "2Ue31YTuB5Szy7cnr3SCEGU2gtGi5uMQBYarYUR5oGin1sys6H",
  "addresses": {
    "AELF": "ELF_2Ue31YTuB5Szy7cnr3SCEGU2gtGi5uMQBYarYUR5oGin1sys6H_AELF",
    "tDVV": "ELF_2Ue31YTuB5Szy7cnr3SCEGU2gtGi5uMQBYarYUR5oGin1sys6H_tDVV"
  },
  "caHash": "ca_hash_public_reference",
  "caAddress": "ELF_ca_public_address_AELF",
  "secretExported": false
}
```

Forbidden response fields:

```text
privateKey
mnemonic
managerKey
guardianSecret
walletPassword
keystorePassword
rawKeystore
Authorization
X-NyxID-Delegation-Token
signedTransaction
```

## Failure Contract

All failures use the existing error envelope:

```json
{
  "ok": false,
  "traceId": "tr_...",
  "error": {
    "code": "CONTRACT_NOT_ALLOWED",
    "message": "Contract method is not allowlisted.",
    "retriable": false,
    "details": {}
  }
}
```

Required codes or equivalents:

- `CA_WALLET_DISABLED`
- `CA_WALLET_PROVIDER_UNAVAILABLE`
- `CA_PROVIDER_SECRET_EXPOSURE`
- `CONTRACT_VIEW_DISABLED`
- `CONTRACT_WRITE_DISABLED`
- `CONTRACT_NOT_ALLOWED`
- `CONTRACT_PARAMS_INVALID`
- `APPROVE_CAP_REQUIRED`
- `APPROVE_CAP_EXCEEDED`
- `APPROVAL_REQUIRED`
- `APPROVAL_DENIED`
- `APPROVAL_EXPIRED`
- `INTENT_EXPIRED`
- `IDEMPOTENCY_CONFLICT`
- `CONTRACT_PROVIDER_UNAVAILABLE`
- `BROADCAST_FAILED`

