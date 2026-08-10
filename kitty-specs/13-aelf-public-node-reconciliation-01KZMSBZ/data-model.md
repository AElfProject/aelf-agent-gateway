# Data Model: AELF Public-Node Reconciliation

## Transfer Input Evidence

| Field | Type | Rule |
|---|---|---|
| sourceFormat | `JSON` or `PROTOBUF` | 由 bounded detector 唯一选择 |
| symbol | string | 必须精确为 `ELF` |
| amountRaw | bigint-equivalent decimal | 非负、canonical、不得超过 signed int64 max |

Invariant: 不同 source format 只影响 decoding，不影响后续 effect validation。

## Event Fragment Set

| Field | Type | Rule |
|---|---|---|
| indexed | bounded list of encoded fragments | 每个 fragment 必须是 canonical protobuf |
| nonIndexed | optional encoded fragment | 存在时必须是 canonical protobuf |
| mergedFields | field-number map | required field 必须唯一；重复或冲突拒绝 |

Invariant: fragment 不能通过顺序或 last-write-wins 覆盖已有 field。

## Confirmed Transaction Effect

| Field | Value / Rule |
|---|---|
| schemaVersion | `1` |
| confirmationId | canonical 64-hex txId |
| operation | `TRANSFER` |
| valueRaw | 必须等于 verified transaction input amount |
| allowanceRaw | checked sum；CORE transfer 为 `0` |
| feeRaw | 所有 verified ELF fee logs 的 checked sum |
| effectCount | 1–16 个 verified `Transferred` logs |
| symbol | `ELF` |
| decimals | `8` |

## State And Error Transitions

```text
CONFIRMED node status
  -> decode input
     -> decode/merge logs
        -> agreement PASS -> typed effect -> HTTP 200 CONFIRMED
        -> agreement FAIL -> provider error -> HTTP 503 AELF_NODE_UNAVAILABLE

PENDING/FAILED node status
  -> existing status mapping; no confirmed effect projection
```

本 Mission 不新增 persistent entity、migration 或 write state transition。
