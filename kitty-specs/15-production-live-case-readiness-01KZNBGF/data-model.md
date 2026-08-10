# Data Model: Production Live Case Readiness

## LiveCaseGateDefinition

Closed definition for exactly one member of `LIVE_CASE_CATALOG`.

| Field | Type | Rules |
|---|---|---|
| `caseId` | fixed catalog ID | Unique; all 14 IDs must have one definition |
| `chainId` | `AELF` / `tDVV` | Must match catalog and reviewed case plan |
| `classification` | `READ` / `WRITE` | `TOKEN-01` is the only read case |
| `requiredFacts` | bounded fact-kind list | No dynamic provider method or raw payload |
| `evaluate` | typed function | Returns only `READY` or one concrete prerequisite |
| `revalidateBeforePrepare` | boolean | Required for every write case |

**Invariant**: registry cardinality and identity exactly equal the 14-case catalog. Missing, duplicate, or unknown definitions fail startup/tests rather than using a fallback.

## ProviderReadFact

Discriminated, immutable projections produced by provider anti-corruption layers.

| Kind | Identity fields | Readiness fields |
|---|---|---|
| `AWAKEN_PAIR` | chain, pair ID, token symbols, exact contracts | liquidity/TVL, fee rate, observation |
| `AWAKEN_QUOTE` | chain, input/output symbols, atomic input | atomic output, route/splits, expiry |
| `DAO_PROPOSAL_PAGE` | chain, offset, limit | total and at most 20 summaries |
| `DAO_PROPOSAL_DETAIL` | chain, requested proposal ID | status, proposer, organization, target, method, expiry |
| `EFOREST_COLLECTION` | chain, collection ID/symbol, owner | issuer, supply, item count |
| `EFOREST_ITEM` | chain, item ID/symbol, owner | collection, supply, burnability |
| `EFOREST_LISTING` | chain, listing ID, symbol, seller | quantity, price/payment, status, expiry |
| `TOKEN_SEED_QUOTE` | symbol, `FT`, quote ID, contract-set hash | status, ELF price, quoted-at, expiry |

**Invariants**:

1. Raw provider response is never stored in the fact or public evidence.
2. Requested identity equals normalized identity.
3. Page limit is at most 20 and provider payload guards remain bounded.
4. Quote/listing facts are usable only before expiry and only with the exact configured contract set.

## StableFixture

| Field | Type | Rules |
|---|---|---|
| `caseId` | catalog ID | Fixture is not shared across unrelated cases |
| `chainId` | exact chain | Ordinary write fixtures are tDVV only |
| `owner` | public test wallet address/owner subject | Must match current intent owner where rights are required |
| `resourceType` | contract/proposal/collection/item/listing/recipient | Exact per case |
| `resourceId` | bounded public identity | Re-read immediately before prepare |
| `rights` | typed public booleans/amounts | proposer, voter, issuer, owner, allowance, balance as applicable |
| `observedAt` / `expiresAt` | timestamps | Stale fixture is blocked |
| `digest` | SHA-256 | Binds identity, chain, rights, and relevant provider facts |

## CaseGateSnapshot

| Field | Type | Rules |
|---|---|---|
| `caseId` | catalog ID | Exactly one terminal result per completed preflight |
| `evaluatedAt` | ISO timestamp | Fresh bounded clock |
| `status` | `READY` / `BLOCKED_EXTERNAL` | No third readiness state |
| `factDigests` | bounded hash list | Typed facts only; no raw payload |
| `prerequisiteCode` | closed internal enum, optional | Required only for blocked result |
| `nextAction` | bounded safe text | Specific funding/rights/fixture/config action |

Example specific prerequisites include `HARMLESS_CONTRACT`, `PROPOSER_AUTHORITY`, `ACTIVE_PROPOSAL`, `VOTER_AUTHORITY`, `DISPOSABLE_SYMBOL`, `OWNED_COLLECTION`, `OWNED_ITEM`, `ACTIVE_LISTING`, `RECIPIENT`, `MAINCHAIN_FUNDING`, `TOKEN_APPROVAL`, and `TOKEN_CREATE_SYNC`. Existing broad public evidence remains compatible through bounded human-readable projection.

## TokenQuoteBinding

| Field | Type | Rules |
|---|---|---|
| `caseId` | `TOKEN-01` | No other case can consume the read PASS as authorization |
| `symbol` | uppercase FT symbol | 1-10 letters |
| `status` | `AVAILABLE` / `AUCTION` / `REGISTERED` / `UNKNOWN` | Only `AVAILABLE` satisfies TOKEN-01 |
| `priceSymbol` | `ELF` | Required for available quote |
| `priceAmount` | positive decimal | Informational only |
| `quoteId` / `contractSetHash` | SHA-256 | Exact typed binding |
| `quotedAt` / `expiresAt` | ISO timestamps | Must be fresh |
| `authorization` | `UNAPPROVED` | Immutable in this mission |

## LocalApprovalDecision

This mission reuses the existing approval aggregate; it does not add storage.

| Field | Rule |
|---|---|
| `approvalId` / `prepareId` | Created by the immutable prepare transaction |
| `provider` | Exactly `LOCAL`; Mobile/NYXID delivery is not used |
| `decisionOwner` | Equals reviewed plan owner and intent owner |
| `decision` | `APPROVE` only after current gate + budget checks |
| `decisionSource` | Explicit acknowledged CLI execution request |
| `status` | Persisted `APPROVED` before send |
| `summaryDigest` | Matches immutable preview/payload hash |

## State Transitions

```text
PREFLIGHT
  -> BLOCKED_EXTERNAL(prerequisite) => zero prepare/approval/sign/broadcast
  -> READY
       -> REVALIDATE
            -> BLOCKED_EXTERNAL(prerequisite) => zero prepare/approval/sign/broadcast
            -> RESERVE_BUDGET
                 -> PREPARED
                      -> LOCAL_APPROVED
                           -> SENT
                                -> CONFIRMED => PASS + public tx reference
                                -> PENDING/UNKNOWN => STOP + reconcile same transaction
                                -> FAILED => NOT_RUN/failed observation, no replacement
```

`TOKEN-01` transitions directly from `READY` to `READ_ONLY_CONFIRMED`; `TOKEN-02` and `TOKEN-03` remain blocked before prepare in Mission 15.

## PublicLiveEvidence

| Field | Rule |
|---|---|
| `caseId`, `chainId`, `executedAt` | Required public identity |
| `status` | `PASS`, `BLOCKED_EXTERNAL`, or `NOT_RUN` |
| `boundedValue`, `effectCount` | Required for confirmed writes; effect count exactly 1 |
| `transactionReference` | Confirmed txId or AelfScan URL only |
| `verifiedRead` | Allowlisted TOKEN-01 projection only |
| `prerequisite` | Specific bounded next action for blocked case |

Public evidence never includes private ledger location, provider raw payload, Authorization/JWT, wallet secret, signed transaction, repository internals, or stack traces.
