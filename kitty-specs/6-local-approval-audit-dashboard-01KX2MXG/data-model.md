# Data Model: Local Approval and Audit Dashboard

Mission 6 does not require new persisted tables by default. It renders existing public and redacted records.

## Approval View Model

```ts
interface ApprovalPageView {
  approvalId: string;
  prepareId: string;
  ownerNyxUserId: string;
  operation: "TRANSFER" | "CONTRACT_WRITE";
  status: "PENDING" | "APPROVED" | "DENIED" | "EXPIRED";
  riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  expiresAt: string;
  decidedAt?: string;
  approvalUrl: string;
  payloadHash?: string;
  summaryRows: Array<{ label: string; value: string }>;
  canDecide: boolean;
}
```

Rules:

- `summaryRows` contains public, escaped display fields only.
- Transfer rows include from, to, chain, symbol, amount, raw amount, memo, fee when present.
- Contract write rows include chain, contract, method, method type, params hash or sanitized params summary, risk, payload hash.
- No row may include wallet password source, keystore path, private key, mnemonic, manager key, guardian secret, raw signed tx, bearer value, delegation token or provider raw payload.

## Audit Dashboard View Model

```ts
interface AuditDashboardView {
  filters: {
    status?: string;
    operationId?: string;
    walletId?: string;
    limit: number;
    offset: number;
  };
  rows: Array<{
    createdAt: string;
    nyxUserId?: string;
    agentId?: string;
    operationId: string;
    walletId?: string;
    chainId?: string;
    riskLevel?: string;
    approvalId?: string;
    txId?: string;
    status: string;
    traceId: string;
  }>;
  nextOffset?: number;
  previousOffset?: number;
}
```

Rules:

- `limit` defaults to a small value and has a hard maximum.
- `offset` must be non-negative.
- Unknown or invalid filters are rejected with the existing Gateway error envelope for JSON/API or an escaped HTML error page for browser requests.
- `requestHash` and `responseHash` may be hidden by default; raw request/response payloads are never displayed.

## Existing Persistence

- `approval_events` remains the source for approval status.
- `tx_intents` remains the source for immutable prepare/operation summary.
- `audit_events` remains the source for dashboard rows.
- No migration is planned unless implementation finds the existing repositories cannot provide required display fields.
