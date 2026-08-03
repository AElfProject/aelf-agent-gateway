# Contract: Production Persistence and Operator Readiness

## Agent-Facing Operation IDs

Allowed new agent-facing operation IDs may include only read-only portfolio:

| Operation ID | Risk | Contract |
| --- | --- | --- |
| `getAelfPortfolio` | LOW/MEDIUM | Read-only holdings summary; no signer, approval, tx intent, swap, bridge or transfer |

Admin/operator operation IDs are not agent-facing by default and must remain forbidden from the NyxID catalog:

```text
getAelfOperatorReadiness
listAelfOperatorApprovals
runAelfTxPoller
configureAelfPolicy
configureAelfStorage
```

Forbidden raw/high-risk operation IDs remain forbidden:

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
rawAelfContractSend
rawAelfManagerForwardCall
rawPortkeyCaRecover
rawPortkeyGuardianMutation
swapAelfDex
bridgeAelfCrossChain
```

## Storage Backend Contract

### SQLite default

No env override should preserve the current SQLite behavior.

### Postgres mode

Required env:

```text
GATEWAY_STORAGE_BACKEND=postgres
GATEWAY_POSTGRES_CONNECTION_STRING=postgres://...
```

or equivalent host/database/user tuple.

Rules:

- Missing Postgres connection config fails startup/config loading.
- Error messages must not echo password or full DSN.
- Health/operator readiness may report backend `postgres` and readiness boolean, not DSN.
- Schema guard rejects forbidden secret-looking columns.

## Poller Contract

Core API:

```ts
await txPollerService.runOnce({ traceId: "..." });
```

Rules:

- Poller reads only existing tx intents with status `SENT` or `TX_PENDING` and non-null txId.
- Poller can update status to `TX_PENDING`, `CONFIRMED`, or `FAILED`.
- Poller cannot call signer, broadcast, create tx intents, create approvals, approve requests, or mutate payloadHash.
- Poller failures are retriable unless the chain result is terminal failure.

## Operator Readiness Contract

Route:

```http
GET /admin/operator-readiness
Authorization: Bearer <admin gateway token>
```

Response:

```json
{
  "ok": true,
  "storage": {
    "backend": "sqlite",
    "ready": true,
    "migrationStatus": "current"
  },
  "poller": {
    "enabled": false
  },
  "audit": {
    "recentSuccess": 12,
    "recentFailure": 1
  },
  "approvals": {
    "pending": 2,
    "expired": 0
  },
  "catalog": {
    "requiredOperationIds": 20,
    "forbiddenOperationIdsPresent": 0
  }
}
```

Rules:

- Non-admin request is denied.
- Response must not include DSN, bearer token, delegation token, wallet password source raw value, wallet private path, private key, mnemonic, raw keystore, manager key or guardian secret.

## Portfolio Contract

Route:

```http
GET /wallets/{walletId}/portfolio?chainId=AELF
```

OperationId: `getAelfPortfolio`

Rules:

- Requires the wallet to belong to the NyxID owner.
- Calls only a read-only provider seam.
- Does not create tx intent or approval.
- Does not call signer or broadcast.
- Unsafe provider payload fails closed.

## Advanced Approval Policy Contract

Policy denial codes or equivalents:

- `ADDRESS_BOOK_DENIED`
- `ADDRESS_BOOK_NOT_ALLOWED`
- `DAILY_SPEND_CAP_EXCEEDED`
- `WEEKLY_SPEND_CAP_EXCEEDED`
- `OPERATION_CAP_EXCEEDED`
- `ADVANCED_POLICY_INVALID`

Rules:

- Deny list wins.
- Allow list, if configured, is enforced.
- Spend caps are evaluated before intent creation.
- Passing policy does not bypass approval.

## Failure Contract

All failures use existing Gateway error envelope:

```json
{
  "ok": false,
  "traceId": "tr_...",
  "error": {
    "code": "POLICY_DENIED",
    "message": "Advanced approval policy denied this request.",
    "retriable": false,
    "details": {}
  }
}
```

