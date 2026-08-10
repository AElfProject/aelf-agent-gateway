# Truthful Blocker Classification Contract

## Internal Readiness Outcome

The readiness boundary returns exactly one discriminated outcome:

```text
READY
BLOCKED_EXTERNAL(prerequisiteCode, nextAction)
DEFECT(defectCode=READ_FACT_UNAVAILABLE, traceId)
```

Contract rules:

1. `READY` and `BLOCKED_EXTERNAL` require a successfully returned, fully validated typed fact set.
2. Only `evaluateLiveCaseReadiness()` may select an external prerequisite code.
3. Reader rejection, abort timeout, payload normalization failure, or composition failure yields `DEFECT`; it never yields `ENDPOINT` or another external prerequisite.
4. A successfully formed typed fact with `endpointReady=false` may still yield `BLOCKED_EXTERNAL/ENDPOINT`; this is distinct from a thrown or unreadable result.
5. `DEFECT.traceId` is bounded safe identity. It never contains error text, payload, URL, credential, stack, signed data, or filesystem path.

## Private Ledger Transition

| Readiness outcome | Private status | Dispatch | Observation | Prerequisite | Write fields |
|---|---|---|---|---|---|
| `READY` | determined by existing read/write flow | existing flow | existing flow | absent | existing guarded flow |
| `BLOCKED_EXTERNAL` | `BLOCKED_EXTERNAL` | `NOT_STARTED` | `BLOCKED_BY_PREREQUISITE` | exact typed code | absent |
| `DEFECT` | `NOT_RUN` | `NOT_STARTED` | `GATE_DEFECT` | absent | absent |

A `GATE_DEFECT` row must reject any `prerequisiteCode`, `prepareId`, transaction reference, confirmed effect, or verified read. In read-only mode the runner continues with the next canonical case. In execution mode it stops before reservation, domain enable, prepare, approval, signing, send, or broadcast.

## Public Projection

The public status enum remains exactly:

```text
PASS | BLOCKED_EXTERNAL | NOT_RUN
```

Projection rules:

1. `BLOCKED_EXTERNAL` exposes only the bounded action associated with its exact typed prerequisite code.
2. `GATE_DEFECT` exposes `NOT_RUN` and a generic action to repair or retry the Gateway/provider read.
3. A defect row has no public `prerequisite` field and no raw cause or private trace identity.
4. JSON and Markdown preserve identical case order, status, observation, prerequisite presence/absence, transaction reference, verified read, and effect count.
5. Case identity cannot specialize `ENDPOINT` into liquidity, authority, asset, fixture, balance, allowance, or any other conclusion.

## Exact-Fourteen Read-Only Contract

1. The run begins with `GATEWAY_WRITE_MODE=disabled`, every domain flag false, no `--execute`, no Mobile delivery, and Token budget `UNAPPROVED`.
2. Every catalog case appears exactly once in canonical order, including after any one reader fails.
3. The run creates zero prepare, approval, signing, send, broadcast, replacement, or confirmed chain effect.
4. `CORE-01` and `TOKEN-01` may be re-read but no existing effect is replayed and no quote grants spend authorization.
5. `TOKEN-02` and `TOKEN-03` remain outside execution scope; no MainChain funding, purchase, create, or Token approval is inferred.

## Verification Matrix

| Input observation | Required internal result | Required public result |
|---|---|---|
| Complete facts, all gates satisfied | `READY` | Existing PASS/read or guarded execution behavior |
| Complete facts, exact prerequisite absent | `BLOCKED_EXTERNAL(code)` | `BLOCKED_EXTERNAL` with matching bounded action |
| Reader throws | `DEFECT(READ_FACT_UNAVAILABLE)` | `NOT_RUN`, no prerequisite |
| Reader exceeds 15 second bound | `DEFECT(READ_FACT_UNAVAILABLE)` | `NOT_RUN`, no prerequisite |
| Payload cannot normalize to typed facts | `DEFECT(READ_FACT_UNAVAILABLE)` | `NOT_RUN`, no prerequisite |
| Typed identity/freshness/contract guard fails | `BLOCKED_EXTERNAL(exact code)` | Matching `BLOCKED_EXTERNAL`, no case rewrite |

All fourteen reader bindings must participate in deletion-sensitive exception coverage. The production black-box test must also prove exact-14 completion and zero write/Mobile calls when one provider read fails.
