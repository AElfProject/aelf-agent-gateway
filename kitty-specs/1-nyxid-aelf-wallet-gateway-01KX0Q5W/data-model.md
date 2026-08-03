# Data Model: 1.NyxID aelf Wallet Gateway

**Mission**: `1-nyxid-aelf-wallet-gateway-01KX0Q5W`  
**Storage Strategy**: SQLite MVP, repository boundary prepared for Postgres.

## Entity: WalletProfile

Represents public wallet metadata owned by a NyxID user. It never stores raw private key, mnemonic, keystore password, or raw keystore.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| id | text | yes | `wlt_` prefixed internal wallet id |
| owner_nyx_user_id | text | yes | Derived from NyxID identity headers, not agent input |
| wallet_type | enum | yes | `EOA` in MVP, `CA` extension |
| label | text | no | User-facing local label |
| base_address | text | yes | aelf base address without chain suffix |
| aelf_address | text | no | `ELF_<base>_AELF` |
| tdvv_address | text | no | `ELF_<base>_tDVV` |
| ca_hash | text | no | CA extension |
| ca_address | text | no | CA extension |
| storage_ref | text | yes | Local wallet/keystore reference only; never raw secret |
| active | boolean | yes | One active wallet per user/workspace when enabled |
| created_at | datetime | yes | Creation timestamp |
| updated_at | datetime | yes | Last update timestamp |

### WalletProfile Invariants

- `owner_nyx_user_id` must come from trusted NyxID headers.
- `storage_ref` must not match private key, mnemonic, password, or raw JSON keystore patterns.
- Agent-facing responses must whitelist public fields only.
- Chain-specific addresses must match supported suffixes: `AELF`, `tDVV`.

## Entity: TxIntent

Represents a prepared write operation. MVP operation is `TRANSFER`.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| id | text | yes | `prep_` prefixed prepare id |
| owner_nyx_user_id | text | yes | Owner authorized for send |
| wallet_id | text | yes | FK to WalletProfile |
| operation | enum | yes | `TRANSFER`; future `CONTRACT_WRITE`, `APPROVE` |
| chain_id | enum | yes | `AELF`, `tDVV` |
| from_address | text | yes | Resolved from wallet profile |
| to_address | text | no | Required for transfer |
| symbol | text | no | MVP `ELF` |
| human_amount | text | no | Original decimal string |
| raw_amount | text | no | Integer minimal-unit string |
| memo | text | no | Gateway may prefix with configured marker |
| payload_hash | text | yes | Hash of immutable send payload |
| idempotency_key | text | no | Optional client-supplied prepare idempotency key |
| status | enum | yes | See state machine |
| risk_level | enum | yes | `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`, `FORBIDDEN` |
| estimated_fee_json | text | no | Serialized fee summary |
| approval_id | text | no | FK to ApprovalEvent |
| expires_at | datetime | yes | Approval/intent expiration |
| tx_id | text | no | Broadcast transaction id |
| error_code | text | no | Last failure code |
| error_message | text | no | Redacted failure message |
| created_at | datetime | yes | Creation timestamp |
| updated_at | datetime | yes | Last update timestamp |

### TxIntent State Machine

```mermaid
stateDiagram-v2
    [*] --> PENDING_APPROVAL
    PENDING_APPROVAL --> APPROVED: approval approved
    PENDING_APPROVAL --> DENIED: approval denied
    PENDING_APPROVAL --> EXPIRED: ttl elapsed
    APPROVED --> SENT: sign + broadcast succeeds
    APPROVED --> FAILED: sign/broadcast fails
    SENT --> TX_PENDING: tx result pending
    TX_PENDING --> CONFIRMED: chain confirms
    TX_PENDING --> FAILED: chain reports failure
    DENIED --> [*]
    EXPIRED --> [*]
    CONFIRMED --> [*]
    FAILED --> [*]
```

### TxIntent Invariants

- `send` only accepts `id`; it must not accept new `to_address`, `symbol`, `human_amount`, `raw_amount`, or `chain_id`.
- `payload_hash` must be recomputed before send and match the stored hash.
- Status `SENT` with `tx_id` is idempotent; repeated send returns the existing tx result and does not broadcast again.
- Status `PENDING_APPROVAL`, `DENIED`, or `EXPIRED` cannot sign or broadcast.
- `expires_at` must be checked at send time even if approval status is `APPROVED`.

## Entity: ApprovalEvent

Represents human approval or denial for a TxIntent.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| id | text | yes | `appr_` prefixed approval id |
| tx_intent_id | text | yes | FK to TxIntent |
| approver_nyx_user_id | text | yes | Must equal intent owner unless admin override is explicitly designed |
| channel | enum | yes | MVP `LOCAL`; future `NYXID`, `MOBILE` |
| status | enum | yes | `PENDING`, `APPROVED`, `DENIED`, `EXPIRED` |
| approved_at | datetime | no | Set once |
| denied_at | datetime | no | Set once |
| expires_at | datetime | yes | TTL boundary |
| created_at | datetime | yes | Creation timestamp |

### ApprovalEvent Invariants

- Approval is single-use for one immutable TxIntent payload.
- Approval channel must display from/to/chain/symbol/amount/fee/risk/expiresAt.
- Approval cannot be changed after `APPROVED`, `DENIED`, or `EXPIRED`.

## Entity: AuditEvent

Records business-level activity for request tracing and chain-write accountability.

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| id | text | yes | `aud_` prefixed audit id |
| trace_id | text | yes | Present in request/response/log |
| nyx_user_id | text | no | From NyxID headers |
| agent_id | text | no | From NyxID/token context when available |
| operation_id | text | yes | Stable OpenAPI/NyxID tool operation id |
| request_hash | text | no | Hash of redacted request |
| response_hash | text | no | Hash of redacted response |
| wallet_id | text | no | Related wallet |
| chain_id | text | no | Related chain |
| tx_id | text | no | Related transaction |
| risk_level | text | no | Risk classification |
| status | text | yes | Success/failure/state |
| error_code | text | no | Redacted error code |
| created_at | datetime | yes | Creation timestamp |

### AuditEvent Invariants

- Request and response snapshots must be redacted before hashing or storage.
- Forbidden fields include `privateKey`, `mnemonic`, `walletPassword`, `Authorization`, `X-NyxID-Delegation-Token`, raw keystore, and provider secrets.
- Every external Gateway response must include `traceId` that maps to an AuditEvent.

## Value Object: AelfAmount

| Field | Type | Notes |
| --- | --- | --- |
| symbol | text | MVP `ELF` |
| human | decimal string | User-facing amount, e.g. `"1.25"` |
| raw | integer string | Minimal unit, e.g. `"125000000"` for 8 decimals |
| decimals | integer | Token precision |

### AelfAmount Rules

- Human amount must be finite, greater than zero, and not more precise than token decimals.
- Conversion must use decimal arithmetic, not JS floating point.
- Policy checks use raw amount for exact comparisons and human amount for approval display.

## Value Object: RiskPolicy

MVP default:

```json
{
  "allowedChains": ["AELF", "tDVV"],
  "allowedSymbols": ["ELF"],
  "maxSingleTransferHuman": "5",
  "maxDailyTransferHuman": "20",
  "requireAddressBookForTransfers": false,
  "denyExchangeTransferFromDappChain": true,
  "approvalTtlSeconds": 300,
  "memoPrefix": "nyxid:"
}
```

### RiskPolicy Rules

- Unknown chain or symbol is denied.
- Transfer above single or daily limit is denied.
- `tDVV` to known exchange address is denied or requires stronger policy once address book exists.
- CRITICAL and FORBIDDEN operations are not agent-facing in MVP.

## Relationships

- `WalletProfile 1 -> many TxIntent`
- `TxIntent 1 -> 0..1 ApprovalEvent`
- `TxIntent 1 -> many AuditEvent`
- `WalletProfile 1 -> many AuditEvent`

## Migration Notes

- SQLite table names mirror source方案: `wallet_profiles`, `tx_intents`, `approval_events`, `audit_events`.
- Future Postgres migration must preserve IDs, owner mapping, payload hashes, and audit traceability.
- No migration may introduce raw secret columns.
