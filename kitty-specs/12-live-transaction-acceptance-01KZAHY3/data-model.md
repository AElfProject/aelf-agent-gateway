# Data Model: Live Transaction Acceptance / Live 交易验收数据模型

## Existing Durable Entities / 既有持久实体

### Transaction Intent

Existing immutable write authorization unit. Mission 12 adds three domain operations:

- `TOKEN_SEED_PURCHASE`
- `TOKEN_CREATE`
- `TOKEN_ISSUE`

Each intent retains owner, wallet, chain, operation, payload hash, projection, expiry, status, idempotency key, and optional prerequisite reference. No signer secret or raw signed transaction is stored in the Gateway database.

### Approval Event

Existing owner decision bound to one intent. During this mission the provider is explicitly `LOCAL`; after the live window new approvals return to `NYXID`. Provider choice does not alter owner, hash, expiry, or state-transition invariants.

### Transaction Dispatch

Existing exactly-once claim and reconciliation record. Each Token stage has its own dispatch. A stage may reference an earlier confirmed stage but may never recreate or rebroadcast it.

## New Domain Value Objects / 新领域值对象

### Token Seed Quote

| Field | Rule |
|---|---|
| `symbol` | Uppercase bounded FT symbol; availability checked at quote time |
| `tokenType` | Fixed to `FT` |
| `status` | `AVAILABLE`, `AUCTION`, `REGISTERED`, or `UNKNOWN` |
| `priceSymbol` | Must be the configured payment token, initially ELF |
| `priceAmount` | Positive decimal represented canonically |
| `quoteId` | Non-secret stable digest/reference |
| `contractSetHash` | Digest of reviewed chain contracts and provider config |
| `quotedAt` / `expiresAt` | Short bounded validity window |

The quote is read-only and not a reservation. Prepare must revalidate or fail when it is stale.

### Seed Purchase Payload

| Field | Rule |
|---|---|
| `walletId` | Same-owner EOA only for this release |
| `chainId` | Fixed to AELF |
| `symbol` | Must match an unexpired available quote |
| `issueTo` | Bound public recipient address |
| `quoteId` / `maxPayment` | Exact quote reference and approved cap |
| `paymentAllowance` | Exact or less than approved payment cap |

### Token Create Payload

| Field | Rule |
|---|---|
| `walletId` | Owner of the confirmed SEED prerequisite |
| `seedPurchasePrepareId` | Must identify a confirmed same-owner purchase |
| `seedSymbol` | Derived from confirmed chain evidence, never agent-invented |
| `symbol` / `tokenName` | Must match the purchased symbol and bounded display name |
| `totalSupply` / `decimals` | Positive canonical integer supply and bounded decimals |
| `issuer` | Bound public issuer/proxy target |
| `issueChain` | AELF or reviewed side chain; this acceptance targets tDVV |
| `isBurnable` / `externalInfo` | Typed bounded metadata only |

### Token Issue Payload

| Field | Rule |
|---|---|
| `tokenCreatePrepareId` | Confirmed same-owner token create prerequisite |
| `symbol` / `chainId` | Must match confirmed created token |
| `amount` | Positive integer no greater than remaining supply and configured cap |
| `to` | Operator-confirmed recipient |
| `proxyIssuer` | Derived from confirmed create/token info, not client-selected when discoverable |
| `memo` | Bounded text |

## Operator-Side Entities / Operator 侧实体

### Live Acceptance Run

Owner-only local record, never committed verbatim.

| Field | Rule |
|---|---|
| `runId` | Random non-secret identifier |
| `revision` | Exact source revision |
| `startedAt` / `closedAt` | UTC timestamps |
| `mode` | `PREFLIGHT`, `EXECUTING`, `STOPPED`, `COMPLETE` |
| `activeDomain` | At most one write family |
| `normalBudget` | Approved cap, confirmed spend, reserved exposure, remaining amount |
| `tokenBudget` | Separate quote-first ledger; initially `UNAPPROVED` |
| `rollbackSnapshot` | Prior non-secret flag values and recovery state |

### Live Case Result

| Field | Rule |
|---|---|
| `caseId` | Stable catalog ID |
| `status` | `PASS`, `BLOCKED_EXTERNAL`, or `NOT_RUN` |
| `prepareId` / `txId` / `traceId` | Private ledger may retain full public IDs; public projection follows redaction rules |
| `chainId` | Exact chain |
| `valueBound` / `confirmedSpend` | Canonical amount without credential-bearing context |
| `prerequisite` | Bounded reason when blocked |
| `observation` | Structured minimal result, never raw provider response |

### Public Evidence Row

Sanitized projection of one case result:

| Field | Public rule |
|---|---|
| `caseId`, `revision`, `executedAt`, `chainId`, `status` | Required |
| `boundedValue`, `effectCount`, `transactionReference` | Required for applicable PASS writes |
| `observation` / `prerequisite` | Bounded and manually reviewed |
| Account identity, wallet ID, address, auth, local path, provider payload, signed bytes | Forbidden |

## State Transitions / 状态转换

```text
Token quote:        AVAILABLE -> EXPIRED | INVALIDATED | PREPARED
Seed purchase:      PREPARED -> APPROVED -> DISPATCHING -> CONFIRMED | FAILED | UNKNOWN
Token creation:     BLOCKED_PREREQUISITE -> PREPARED -> APPROVED -> DISPATCHING -> CONFIRMED | FAILED | UNKNOWN
Initial issue:      BLOCKED_PREREQUISITE -> PREPARED -> APPROVED -> DISPATCHING -> CONFIRMED | FAILED | UNKNOWN
Live case:          NOT_RUN -> PASS | BLOCKED_EXTERNAL
Live window:        PREFLIGHT -> EXECUTING -> COMPLETE
                                      \-> STOPPED
```

`UNKNOWN` is terminal for automated continuation and closes the live window. A new prepare may not be used to guess or replace its outcome.

## Relationships / 关系

- One Live Acceptance Run has many Live Case Results.
- One budget class has many reservations/effects but one aggregate approved cap.
- One Token Seed Quote may authorize at most one prepared purchase for one owner and symbol.
- One confirmed Seed Purchase may be the prerequisite of one Token Create.
- One confirmed Token Create may be the prerequisite of one or more bounded issues, though this mission executes one initial issue only.
- One Live Case Result produces exactly one Public Evidence Row.
