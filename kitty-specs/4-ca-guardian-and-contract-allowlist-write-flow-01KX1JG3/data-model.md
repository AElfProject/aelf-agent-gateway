# Data Model: CA Guardian and Contract Allowlist Write Flow

## Existing Tables Reused

### `wallet_profiles`

Existing columns already support CA public metadata:

- `wallet_type`: `EOA | CA`
- `base_address`
- `aelf_address`
- `tdvv_address`
- `ca_hash`
- `ca_address`
- `storage_ref`
- `active`

Mission 4 uses these fields for CA public profiles. `storage_ref` remains non-sensitive and must never contain raw keystore, manager key, private key, mnemonic, wallet password, guardian secret or verification code.

### `tx_intents`

Existing `operation` enum already includes:

- `TRANSFER`
- `CONTRACT_WRITE`
- `APPROVE`

Mission 4 uses `CONTRACT_WRITE` for allowlisted write intents. `payload_hash` binds the approved contract target, method and params. `human_amount` and `raw_amount` may be null for generic contract writes unless an approve-like cap or token amount is represented.

### `approval_events`

Existing approval rows remain the write gate. Contract write sends must pass the same checks as transfers:

- status is `APPROVED`
- `expires_at` is in the future
- approver/owner matches
- tx intent is not terminal
- payload hash matches stored intent

### `audit_events`

Mission 4 records CA and contract operations through the same audit service:

- `operation_id`
- `wallet_id`
- `chain_id`
- `tx_id`
- `risk_level`
- `status`
- `error_code`
- `trace_id`

No new audit table is required in this mission.

## Domain Models

### `CaWalletPublicMetadata`

```ts
interface CaWalletPublicMetadata {
  walletType: "CA";
  baseAddress: string;
  addresses: {
    AELF?: string;
    tDVV?: string;
  };
  caHash: string;
  caAddress: string;
  storageRef: string;
  secretExported: false;
}
```

Validation:

- `caHash`, `caAddress`, `baseAddress` and `storageRef` are required.
- Any provider field named or shaped like `privateKey`, `mnemonic`, `managerKey`, `guardianSecret`, `walletPassword`, `rawKeystore`, `keystore`, `Authorization` or `delegationToken` fails closed.

### `ContractAllowlistEntry`

```ts
type ContractMethodType = "view" | "write" | "approve";

interface ContractAllowlistEntry {
  chainId: "AELF" | "tDVV";
  contractAddress: string;
  methodName: string;
  methodType: ContractMethodType;
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  paramsSchema?: Record<string, unknown>;
  approveCapHuman?: string;
  approveCapRaw?: string;
  description?: string;
}
```

Validation:

- No wildcard chain, contract or method.
- `methodType="approve"` requires `approveCapHuman` or `approveCapRaw`.
- View entries cannot be used for write prepare.
- Write/approve entries cannot be used for read-only view.
- Contract address and method are exact matches after canonical normalization.

### `ContractViewRequest`

```ts
interface ContractViewRequest {
  chainId: "AELF" | "tDVV";
  contractAddress: string;
  methodName: string;
  params?: Record<string, unknown>;
}
```

Result:

```ts
interface ContractViewResult {
  chainId: "AELF" | "tDVV";
  contractAddress: string;
  methodName: string;
  result: unknown;
}
```

No tx intent or approval is created.

### `ContractWritePrepareRequest`

```ts
interface ContractWritePrepareRequest {
  fromWalletId: string;
  chainId: "AELF" | "tDVV";
  contractAddress: string;
  methodName: string;
  params: Record<string, unknown>;
  idempotencyKey?: string;
}
```

Result reuses the transfer intent shape where practical:

```ts
interface ContractWriteIntentSummary {
  prepareId: string;
  operation: "CONTRACT_WRITE";
  status: "PENDING_APPROVAL";
  walletId: string;
  chainId: "AELF" | "tDVV";
  contractAddress: string;
  methodName: string;
  paramsHash: string;
  payloadHash: string;
  riskLevel: "HIGH" | "CRITICAL";
  approvalRequired: true;
  expiresAt: string;
}
```

### `ContractWriteSendRequest`

```ts
interface ContractWriteSendRequest {
  prepareId: string;
}
```

OpenAPI must set `additionalProperties: false`.

## Config Model

Mission 4 starts with env/config-backed JSON:

```json
[
  {
    "chainId": "AELF",
    "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
    "methodName": "Transfer",
    "methodType": "write",
    "riskLevel": "HIGH"
  },
  {
    "chainId": "AELF",
    "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
    "methodName": "Approve",
    "methodType": "approve",
    "riskLevel": "CRITICAL",
    "approveCapHuman": "10"
  }
]
```

Mission 5 may replace this with admin policy persistence/UI. Mission 4 must not require Postgres.

