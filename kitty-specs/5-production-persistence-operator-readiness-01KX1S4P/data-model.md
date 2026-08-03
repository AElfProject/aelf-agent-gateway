# Data Model: Production Persistence and Operator Readiness

## Config Models

### `StorageBackendConfig`

```ts
type StorageBackend = "sqlite" | "postgres";

interface StorageBackendConfig {
  backend: StorageBackend;
  sqlite?: {
    filename: string;
    busyTimeoutMs: number;
    readonly: boolean;
  };
  postgres?: {
    connectionString?: string;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    sslMode?: "disable" | "prefer" | "require";
    maxPoolSize: number;
    statementTimeoutMs: number;
  };
}
```

Rules:

- SQLite is default.
- Postgres mode requires either a connection string or host/database/user tuple.
- Password/connection string values are redacted from errors, health, admin responses, audit and logs.
- Backend value outside `sqlite | postgres` fails configuration.

### `TxPollerConfig`

```ts
interface TxPollerConfig {
  enabled: boolean;
  intervalMs: number;
  batchSize: number;
  maxAttemptsPerRun: number;
}
```

Rules:

- Default disabled.
- `batchSize` must be bounded.
- Poller does not run in tests unless explicitly constructed.

### `AdvancedApprovalPolicyConfig`

```ts
interface AdvancedApprovalPolicyConfig {
  addressBook?: {
    allow?: string[];
    deny?: string[];
  };
  spendCaps?: {
    dailyRaw?: string;
    weeklyRaw?: string;
    symbol?: string;
  };
  operationCaps?: Array<{
    operation: "TRANSFER" | "CONTRACT_WRITE";
    chainId: "AELF" | "tDVV";
    symbol?: string;
    contractAddress?: string;
    methodName?: string;
    maxRaw: string;
  }>;
}
```

Rules:

- Deny list wins over allow list.
- If allow list is present, targets outside it are denied.
- Cap windows use UTC time boundaries.
- Policy denial happens before tx intent and approval creation.

## Repository Contracts

### `RepositoryBundle`

```ts
interface RepositoryBundle {
  walletRepository: WalletProfileRepository;
  txIntentRepository: TxIntentRepository;
  approvalEventRepository: ApprovalEventRepository;
  auditEventRepository: AuditEventRepository;
  close(): Promise<void>;
}
```

The selected backend creates one bundle. Services and routes must not branch on concrete DB driver.

### `TxIntentRepository` additions

```ts
interface TxIntentRepository {
  listPollable(input: {
    statuses: Array<"SENT" | "TX_PENDING">;
    limit: number;
  }): Promise<TxIntent[]>;

  sumRawAmountByOwner(input: {
    ownerNyxUserId: string;
    operation?: "TRANSFER" | "CONTRACT_WRITE";
    symbol?: string;
    contractAddress?: string;
    methodName?: string;
    since: Date;
    until: Date;
  }): Promise<bigint>;
}
```

Rules:

- `listPollable` returns only rows with non-null txId.
- Terminal rows are not returned.
- Sum queries ignore denied/expired/failed intents unless explicitly required by policy.

### `AuditEventRepository` additions

```ts
interface AuditEventAdminListOptions {
  limit?: number;
  offset?: number;
  status?: "SUCCESS" | "FAILURE";
  operationId?: string;
  walletId?: string;
}
```

Rules:

- All limits are bounded.
- Public/admin projections do not include raw request/response payloads, bearer values or provider internals.

## Service Models

### `TxPollerRunSummary`

```ts
interface TxPollerRunSummary {
  scanned: number;
  updated: number;
  confirmed: number;
  failed: number;
  stillPending: number;
  retriableErrors: number;
}
```

### `OperatorReadiness`

```ts
interface OperatorReadiness {
  storage: {
    backend: "sqlite" | "postgres";
    ready: boolean;
    migrationStatus: "current" | "failed" | "unknown";
  };
  poller: {
    enabled: boolean;
    lastRunAt?: string;
    lastRunSummary?: TxPollerRunSummary;
  };
  audit: {
    recentSuccess: number;
    recentFailure: number;
  };
  approvals: {
    pending: number;
    expired: number;
  };
  catalog: {
    requiredOperationIds: number;
    forbiddenOperationIdsPresent: number;
  };
}
```

No field may expose DSN, bearer token, file paths containing usernames when avoidable, wallet password source raw value, or signer internals.

### `PortfolioSummary`

```ts
interface PortfolioSummary {
  walletId: string;
  chainId: "AELF" | "tDVV";
  address: string;
  tokens: Array<{
    symbol: string;
    balanceRaw: string;
    balance: string;
    decimals: number;
  }>;
  nfts: Array<{
    collection: string;
    tokenId: string;
    amountRaw: string;
  }>;
  updatedAt: string;
}
```

Portfolio provider payloads must be normalized and scanned for forbidden secret-shaped fields before returning.

## Existing Tables

Mission 5 reuses:

- `wallet_profiles`
- `tx_intents`
- `approval_events`
- `audit_events`
- `schema_migrations`

Potential additive metadata columns are allowed only if they pass secret-column guard and do not require destructive migration. Prefer derived query behavior over schema churn.

