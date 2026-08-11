# Data Model: DApp Live Reader Recovery

## ProviderContractFixture

| Field | Rule |
|---|---|
| `provider` | Closed value: `awaken`, `tomorrowdao`, `eforest`, or `aelf-node` |
| `packageVersion` | Exact pinned semantic version |
| `sourceRepo` | Public repository identifier, not a local path |
| `sourceCase` | Upstream test/tool/function identifier |
| `request` | Minimal non-secret reviewed shape |
| `response` | Minimal non-secret production-shaped shape |
| `invariants` | Required chain, contract, identity, amount, bound and freshness checks |

Fixtures never hold authentication, wallet secrets, signed data or captured raw responses.

## Recovered Case Observation

Each case produces exactly one `LiveCaseFactsByCaseId` value with:

- a common `LiveCaseBinding` for case, chain, observation time, expiry, reviewed/observed identity and contract-set hashes;
- wallet exposure facts where the case can spend or requires authority;
- one case-specific fact group such as pair+quote, proposal+vote context, collection/item/listing+quote, or Token prerequisite state;
- no provider-native keys.

The evaluator output remains closed:

| Read result | Private outcome | Public result |
|---|---|---|
| Complete facts, all gates true | `READY` then case-specific execution/non-replay handling | `PASS` only after verified read/effect |
| Complete facts, one prerequisite false | `BLOCKED_EXTERNAL` + exact code | `BLOCKED_EXTERNAL` + bounded next action |
| Read/normalization/composition failure | `DEFECT/READ_FACT_UNAVAILABLE` | `NOT_RUN/GATE_DEFECT`, no prerequisite |

## TokenCapProposal

| Field | Rule |
|---|---|
| `runId` | Current live run binding |
| `caseIds` | Exactly `TOKEN-02` and `TOKEN-03` |
| `chainId` | `AELF` |
| `quoteId` / `contractSetHash` | Current typed quote/config binding |
| `quotedAt` / `expiresAt` | Valid bounded window |
| `seedPriceRaw` | Current SEED value in ELF raw units |
| `purchaseFeeCapRaw` | Conservative purchase fee cap |
| `createFeeCapRaw` | Conservative Token create fee cap |
| `reserveRaw` | Required post-operation reserve |
| `allowanceCapRaw` | Exact/capped maximum allowance, never unlimited |
| `maximumExposureRaw` | Sum of all authorized value/fee/reserve components |
| `authorization` | Always `UNAPPROVED` when emitted by readers |

Invariant: `maximumExposureRaw` is complete, immutable, current and independent of the ordinary 2 ELF budget. Reading or publishing it cannot create approval or prepare state.

## State Transitions

```text
GATE_DEFECT
  -> successful typed read
  -> READY | BLOCKED_EXTERNAL

READY ordinary case
  -> fresh revalidation
  -> PREPARED
  -> LOCAL APPROVED
  -> DISPATCHED
  -> CONFIRMED exactly-one effect | FAILED/PENDING reconciliation
  -> all write flags disabled

TokenCapProposal(UNAPPROVED)
  -> explicit operator cap confirmation (outside automatic reader flow)
  -> future prepare eligibility
```
