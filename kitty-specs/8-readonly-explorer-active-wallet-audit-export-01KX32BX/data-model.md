# Data Model: Mission 8 Read-only Explorer, Active Wallet and Audit Export

## Existing Entities Reused

### `wallet_profiles`

Existing persisted wallet profile.

Relevant fields:

| Field | Role in Mission 8 |
| --- | --- |
| `id` | Target wallet id for active switch and token list |
| `owner_nyx_user_id` | Owner isolation for active switch and owned token list |
| `wallet_type` | Public wallet type returned in active switch response |
| `base_address`, `aelf_address`, `tdvv_address` | Address resolution for token list/explorer |
| `active` | Owner-scoped active wallet flag |
| `ca_hash`, `ca_address` | Public CA metadata, not secret |

Invariant: setting one wallet active must only update rows where `owner_nyx_user_id` matches the caller.

### `audit_events`

Existing audit event source for admin export.

Export projection fields:

| Export field | Source | Notes |
| --- | --- | --- |
| `createdAt` | `created_at` | ISO string in JSONL/CSV |
| `traceId` | `trace_id` | Required |
| `nyxUserId` | `nyx_user_id` | Public identity metadata |
| `agentId` | `agent_id` | Optional |
| `operationId` | `operation_id` | Required |
| `walletId` | `wallet_id` | Optional |
| `chainId` | `chain_id` | Optional |
| `riskLevel` | `risk_level` | Optional |
| `approvalId` | `approval_id` | Optional if repository supports it |
| `txId` | `tx_id` | Public chain tx id |
| `status` | `status` | Required |
| `errorCode` | `error_code` | Optional |

Forbidden export fields:

- Authorization headers
- NyxID delegation tokens
- wallet password/source/path
- raw request body
- raw response body
- raw provider payload
- raw signed transaction
- private key / mnemonic / keystore
- DSN/password/provider token

## New DTOs

### `SetActiveWalletRequest`

If path parameter is used, body may be empty.

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `walletId` | string | path or body | Existing wallet id, owner scoped |

Response: existing `WalletPublic`.

### `AelfTokenList`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `ok` | boolean | yes | Standard success flag |
| `traceId` | string | yes | Request trace |
| `chainId` | `AELF` or `tDVV` | yes | Query chain |
| `walletId` | string | optional | Present for owned wallet query |
| `address` | string | yes | Public address queried |
| `tokens` | `AelfTokenPublic[]` | yes | Normalized public token rows |

### `AelfTokenPublic`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `symbol` | string | yes | Public token symbol |
| `decimals` | number | optional | Integer decimals |
| `contractAddress` | string | optional | Public contract address |
| `amount` | string | optional | Human amount if provider returns balance |
| `rawAmount` | string | optional | Raw amount string |
| `metadata` | object | optional | Redacted provider metadata |

### `AelfScanBlockDetail`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `chainId` | chain id | yes | Query chain |
| `blockHeight` | number | optional | Public block height |
| `blockHash` | string | optional | Public block hash |
| `transactionCount` | number | optional | Public count |
| `timestamp` | string | optional | Public timestamp |
| `rawDetails` | object | yes | Redacted extra fields |

### `AelfScanStatistics`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `chainId` | chain id | optional | Present when scoped |
| `range` | object | optional | Bounded range summary |
| `metrics` | object | yes | Redacted public metrics |

### `AelfScanTokenDetail`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `chainId` | chain id | yes | Query chain |
| `symbol` | string | optional | Public symbol |
| `contractAddress` | string | optional | Public contract |
| `decimals` | number | optional | Public decimals |
| `holders` | number | optional | Public holder count |
| `rawDetails` | object | yes | Redacted extra fields |

### `AelfScanNftDetail`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `chainId` | chain id | yes | Query chain |
| `collection` | string | optional | Public collection/name |
| `tokenId` | string | optional | Public token id |
| `owner` | string | optional | Public owner if provider exposes it |
| `rawDetails` | object | yes | Redacted extra fields |

### `AelfScanContractEventRow`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `chainId` | chain id | yes | Query chain |
| `contractAddress` | string | yes | Public contract |
| `eventName` | string | optional | Public event name |
| `blockHeight` | number | optional | Public block |
| `txId` | string | optional | Public tx id |
| `index` | number | optional | Event index |
| `data` | object | optional | Redacted public event data |

### `AuditExportRequest`

| Field | Type | Required | Validation |
| --- | --- | --- | --- |
| `format` | `jsonl` or `csv` | yes | Determines response content |
| `limit` | number | optional | Bounded, default from existing audit list limit |
| `offset` | number | optional | Bounded non-negative |
| `status` | string | optional | Existing audit status filter |
| `operationId` | string | optional | Existing audit operation filter |
| `walletId` | string | optional | Existing audit wallet filter |

### `PublicTransactionPreview`

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `kind` | string | yes | transfer, contractWrite, caRecover, caGuardianMutation |
| `chainId` | chain id | yes | Public chain |
| `operation` | string | yes | Human-readable operation |
| `summary` | object | yes | Public redacted summary |
| `payloadHash` | string | yes | Immutable evidence |
| `riskLevel` | LOW/MEDIUM/HIGH/CRITICAL | yes | Existing risk value |
| `expiresAt` | ISO string | yes | Approval expiry |

Forbidden preview fields:

- `rawTransaction`
- `rawSignedTransaction`
- `signature`
- `privateKey`
- `mnemonic`
- `managerKey`
- `guardianSecret`
- `verificationCode`
- `providerToken`

## Relationships

```text
NyxID owner
  -> wallet_profiles(active owner-scoped)
  -> token list read-only query

Admin identity
  -> audit export request
  -> audit_events projected export rows

Prepared intent
  -> public transaction preview
  -> approval UI summary
  -> send remains prepareId-only

AelfScan adapter
  -> explorer DTOs
  -> route responses
```

## Storage Impact

No new table is expected. Implementation should avoid migrations unless preview persistence proves necessary. If persistence is needed, the plan must be revisited before implementation because it expands repository and migration scope.

## Validation Impact

- Active wallet: repository and route integration tests.
- Token/explorer: read-only integration tests and unsafe payload fixtures.
- Audit export: admin auth, CSV/JSONL parse, bounds and redaction tests.
- Preview: prepare response/UI/security tests and catalog send-schema tests.
