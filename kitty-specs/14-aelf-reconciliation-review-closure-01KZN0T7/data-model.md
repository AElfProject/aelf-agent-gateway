# Data Model: AELF Reconciliation Review Closure

## Alias Group

| Field | Description |
|---|---|
| semanticName | Stable meaning such as transaction identity, status, params, or logs |
| supportedKeys | Closed list of compatible provider field names |
| observedKeys | Keys actually present on the current provider record |
| selectedValue | Value available only when exactly one key is present |

**Invariant**: `observedKeys.length <= 1`. More than one observed key invalidates the entire transaction result before projection.

## Query Identity

| Field | Rule |
|---|---|
| requestedTxId | Canonical 64-hex value supplied to Gateway |
| providerTxId | Optional single canonical provider value |

**Invariant**: if `providerTxId` exists, it equals `requestedTxId` exactly.

## Transaction Result Evidence

The evidence graph contains a bounded wrapper, identity, status, optional block metadata, transaction input, and logs. Wrapper, identity, status, transaction, method, params, logs, event name, indexed, and non-indexed fields each obey Alias Group uniqueness before existing representation decoding begins.

### State projection

```text
UNVALIDATED
  -> AMBIGUOUS        => safe provider-unavailable error
  -> IDENTITY_MISMATCH => safe provider-unavailable error
  -> UNAMBIGUOUS
       -> PENDING/FAILED => existing status projection, no confirmed effect
       -> CONFIRMED      => existing strict input/event effect projection
```

## Mission Closure Evidence

| Artifact | Current-state invariant |
|---|---|
| Mission 13 acceptance matrix | Eight concrete FR criteria, current verified verdict, no TODO/pending placeholders |
| Mission 13 metadata | Original acceptance identity retained alongside mission number 13 |
| Mission 13 tasks | T006-T010 checked because authoritative status is `done` |
| Mission 13 issue matrix | Every post-merge finding has a terminal verdict and precise evidence reference |
| Mission 13 review report | Original FAIL content remains unchanged |
| Mission 13 status events | Original transitions remain unchanged apart from append-only lifecycle events owned by Kitty |
