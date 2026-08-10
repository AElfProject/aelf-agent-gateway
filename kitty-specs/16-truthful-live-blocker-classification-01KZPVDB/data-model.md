# Data Model: Truthful Live Blocker Classification

## LiveCaseReadinessOutcome

Internal discriminated outcome returned by the case readiness boundary.

| Variant | Required fields | Rules |
|---|---|---|
| `READY` | `status` | Only a complete typed fact set may produce it |
| `BLOCKED_EXTERNAL` | `status`, `prerequisiteCode`, `nextAction` | Selected only by typed fact evaluation |
| `DEFECT` | `status`, `defectCode`, `traceId` | No raw error, provider payload, URL, stack, or prerequisite |

`defectCode` is a closed bounded enum. Initial scope contains one safe category,
`READ_FACT_UNAVAILABLE`, because public evidence must not infer whether the unavailable fact was
caused by endpoint, payload drift, normalization, timeout, or internal composition.

## PrivateLiveCase

Existing durable case record gains a defect observation code without changing public status values.

| Field | Defect rule |
|---|---|
| `status` | exactly `NOT_RUN` |
| `dispatchState` | exactly `NOT_STARTED` |
| `observationCode` | exactly `GATE_DEFECT` |
| `traceId` | optional bounded safe identity; no raw cause |
| `prerequisiteCode` | absent |
| `prepareId` / `transactionReference` / `confirmedEffects` | absent |

## PublicEvidenceRow

| Private outcome | Public status | Public fields |
|---|---|---|
| `READY` read confirmation | `PASS` | allowlisted `verifiedRead`, effect count 0 |
| Confirmed write | `PASS` | bounded value, one effect, public transaction reference |
| Typed external prerequisite | `BLOCKED_EXTERNAL` | exact bounded prerequisite action |
| `GATE_DEFECT` | `NOT_RUN` | bounded defect observation; no prerequisite |
| Operator stop / pending / failed | `NOT_RUN` | existing bounded observation |

## Invariants

1. `BLOCKED_EXTERNAL` and `GATE_DEFECT` are mutually exclusive.
2. `GATE_DEFECT` never contains a prerequisite code or any write/dispatch identity.
3. Publisher projection cannot change the private outcome class.
4. Case identity cannot select or broaden a prerequisite.
5. Every completed read-only preflight contains exactly one case record for each canonical case ID.
6. Defect handling does not enable a domain or mutate approval, signer, dispatch, or chain state.

## State Transitions

```text
READ_CASE_GATE
  -> typed facts complete
       -> READY
       -> BLOCKED_EXTERNAL(exact prerequisite)
  -> typed facts unavailable
       -> DEFECT(READ_FACT_UNAVAILABLE)
       -> private NOT_RUN/GATE_DEFECT/NOT_STARTED
       -> public NOT_RUN without prerequisite
```

In execution mode, `DEFECT` at initial gate or any revalidation exits the case/run through the
existing safe-close path before prepare or send.
