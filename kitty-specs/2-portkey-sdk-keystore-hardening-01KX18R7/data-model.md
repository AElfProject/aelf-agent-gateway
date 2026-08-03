# Data Model: 2.Portkey SDK Keystore Hardening

## Existing Entities Retained

### WalletProfile

The existing `wallet_profiles` record remains the Gateway-owned public metadata record.

Relevant fields:

- `id`: Gateway wallet id.
- `owner_nyx_user_id`: NyxID owner boundary.
- `wallet_type`: `EOA` for this mission.
- `base_address`, `aelf_address`, `tdvv_address`: public address data.
- `storage_ref`: non-sensitive pointer to provider/local wallet metadata.
- `active`, `created_at`, `updated_at`: existing wallet lifecycle fields.

Invariants:

- `storage_ref` must not contain private key, mnemonic, wallet password, raw keystore, Authorization, delegation token, or 64-byte secret-looking values.
- `wallet_profiles` must not store raw keystore content.
- User ownership remains enforced through `owner_nyx_user_id`.

### TxIntent

Existing transfer intent records remain the authoritative approval/send payload.

Relevant fields:

- `id`: `prepareId`.
- `owner_nyx_user_id`, `wallet_id`: ownership boundary.
- `operation`: `TRANSFER` for this mission.
- `payload_hash`: immutable payload guard.
- `status`: `PENDING_APPROVAL`, `APPROVED`, `EXPIRED`, `SENT`, `TX_PENDING`, `CONFIRMED`, `FAILED`.
- `tx_id`: set only after a valid broadcast result is known.

Invariants:

- Real signer can be reached only from a sendable intent.
- Repeated send with existing `tx_id` returns the prior result and must not call signer again.
- Ambiguous signer failure without txId must not mark the intent as `SENT`.

### AuditEvent

Existing audit events remain the traceability surface.

Invariants:

- Audit may record provider mode, operation, status, wallet id, trace id, risk level, and tx id.
- Audit must never record signer secret, raw keystore, Authorization, delegation token, or provider error payload containing secrets.

## New Value Objects

### EoaRuntimeMode

Values:

- `mock`: current deterministic local/test mode.
- `real`: explicitly configured real EOA provider mode.

Rules:

- Production may not silently use mock signer when real signer is expected.
- Mode must be exposed only as non-sensitive diagnostic metadata.

### EoaKeystoreConfig

Fields:

- `network`: supported Portkey/aelf network.
- `walletDir`: local directory for encrypted EOA wallet material.
- `walletContextPath`: shared active wallet context path.
- `passwordSource`: local source of wallet password, never request body.
- `providerMode`: `mock` or `real`.

Validation:

- Required in real mode.
- Empty password source is invalid.
- Directory paths must be local operator-controlled paths.
- Config objects must redact password values when serialized.

### ProviderWalletPublicMetadata

Fields accepted into the Gateway:

- `providerWalletId` optional.
- `baseAddress`.
- `aelfAddress`.
- `tdvvAddress`.
- `storageRef`.

Validation:

- Addresses must parse and match the same base address.
- `storageRef` must pass secret-pattern checks.
- Unknown provider fields are ignored unless they look like secrets, in which case the operation fails.

## State Transitions

Real signer integration does not add a new transfer lifecycle. It must preserve:

```text
PENDING_APPROVAL -> APPROVED -> SENT/TX_PENDING/CONFIRMED/FAILED
PENDING_APPROVAL -> DENIED
PENDING_APPROVAL/APPROVED -> EXPIRED
SENT/TX_PENDING/CONFIRMED/FAILED -> same result on duplicate send
```

Forbidden transitions:

- Any non-approved state -> signer call.
- Any owner mismatch -> signer call.
- Any payload hash mismatch -> signer call.
- Any signer response without valid txId -> SENT.

## Persistence Safety Rules

- DB safety tests must inspect raw persisted wallet/audit/intent content.
- No docs, fixtures, or OpenAPI examples may include realistic private keys or mnemonic strings.
- Test-only dummy values must be clearly fake and should still avoid secret-scanner patterns where possible.
