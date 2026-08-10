# Transaction Reconciliation Contract

## Input Envelope

- Canonical transaction id: 64 hexadecimal characters.
- Confirmed status: existing `MINED`/`CONFIRMED`/`SUCCESS` variants.
- Transaction method: exact `Transfer`.
- Transaction params: either bounded JSON object text or canonical base64/protobuf.
- Logs: at most 64 records; relevant names are `Transferred`, `TransactionFeeCharged`, and `Approved`.

## Required Evidence

| Evidence | Required fields |
|---|---|
| Transfer input | symbol `ELF`; integral amount |
| `Transferred` | merged field 3 `ELF`; merged field 4 equal to input amount |
| `TransactionFeeCharged` | merged field 1 `ELF`; merged field 2 non-negative amount |
| `Approved` when present | merged field 3 `ELF`; merged field 4 non-negative amount |

`Indexed[]` 与 `NonIndexed` 都是 field evidence source。Required field 必须唯一；missing、duplicate、conflicting 或 unsupported wire evidence 令整个 confirmed effect 无效。

## Public Output

成功时，既有 `GET /transactions/:txId?chainId=<AELF|tDVV>` response 包含：

```json
{
  "ok": true,
  "status": "CONFIRMED",
  "transactionEffect": {
    "schemaVersion": 1,
    "confirmationId": "<canonical-tx-id>",
    "operation": "TRANSFER",
    "valueRaw": "100000",
    "allowanceRaw": "0",
    "feeRaw": "317500",
    "effectCount": 1,
    "symbol": "ELF",
    "decimals": 8
  }
}
```

失败时沿用既有 `AELF_NODE_UNAVAILABLE` error envelope，不返回 partial `transactionEffect` 或 parser detail。

## Compatibility

- No new route, operationId, query field, auth scope, response schema, or error code.
- Legacy protobuf response remains supported.
- Pending/failed status semantics remain unchanged.
- Validation and tests perform no chain write.
