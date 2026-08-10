# Alias And Evidence Closure Contract

## Runtime Input Contract

For each semantic field below, a provider record may contain at most one supported key:

| Semantic field | Supported aliases |
|---|---|
| Result wrapper | `Data`, `data`, `Result`, `result` |
| Transaction id | `txId`, `transactionId`, `TransactionId` |
| Status | `status`, `Status` |
| Block height | `blockHeight`, `BlockHeight`, `blockNumber`, `BlockNumber` |
| Transaction | `Transaction`, `transaction` |
| Method | `MethodName`, `methodName` |
| Params | `Params`, `params` |
| Logs | `Logs`, `logs` |
| Event name | `Name`, `name` |
| Indexed fragments | `Indexed`, `indexed` |
| Non-indexed fragment | `NonIndexed`, `nonIndexed` |

Two or more members of any group are invalid regardless of value equality. A present provider transaction id must exactly match the query txId.

## Public Failure Contract

Ambiguous alias or identity mismatch returns the existing public boundary:

```json
{
  "ok": false,
  "error": {
    "code": "AELF_NODE_UNAVAILABLE",
    "message": "aelf node provider unavailable",
    "retriable": true
  }
}
```

The response contains no `transactionEffect`, provider alias value, params, fragments, stack, wallet identity, credential, or raw provider payload.

## Compatibility Contract

- A single uppercase or lowercase alias remains supported.
- Exact CORE-01 and legacy protobuf projections remain unchanged.
- Pending and failed results remain effect-free.
- No route, operationId, schema, auth scope, status code, or error code is added.

## Mission 13 Evidence Contract

- Issue verdicts are limited to `fixed`, `verified-already-fixed`, or `deferred-with-followup` with a precise follow-up reference.
- The original FAIL mission review and review-cycle history remain unchanged.
- Current acceptance criteria may reference Mission 14 post-remediation evidence but may not claim that the first post-merge review passed.
- Completed WP02 task markers match the authoritative `done` status.
