# Data Model: NyxID Mobile Approval Integration

**Mission**: `11-nyxid-mobile-approval-01KZ630N`  
**Migration rule**: Expand-only for SQLite and Postgres

## Relationship Overview

```text
tx_intents 1 --- 1 approval_events 1 --- 0..1 external_approval_deliveries
     |                  |                         |
 immutable payload     provider binding          Nyx correlation + lease + evidence
     |
     + --- 0..1 tx_dispatches (created only after verified approval)
```

## Existing Entity Changes

### `approval_events`

Add one non-null provider discriminator with a compatibility default:

| Field | Type | Rule |
| --- | --- | --- |
| `provider` | `LOCAL | NYXID` | Non-null; default/migration value `LOCAL`; immutable after insert |

`channel` remains the historical/local presentation field during the compatibility window. New code uses `provider` to select authorization behavior. For Nyx decisions, `external_approval_deliveries.decision_channel` records `mobile`, `web`, `telegram`, or `unknown` when available.

### Invariants

- One intent has exactly one approval; current unique `approval_events.tx_intent_id` remains authoritative.
- Existing rows migrate to `provider=LOCAL` without changing status or timestamps.
- A Nyx-bound approval must have exactly one external delivery row before prepare transaction commit.
- Provider cannot change when `GATEWAY_APPROVAL_PROVIDER` changes.

## Value Object: `ApprovalSubject`

```ts
type ApprovalSubject =
  | {
      kind: "TX_INTENT";
      subjectId: string;
      authorizationHash: string;
    }
  | {
      kind: "WORKFLOW_MANIFEST";
      subjectId: string;
      authorizationHash: string;
    };
```

Mission 11 persists and executes only `TX_INTENT`. For that kind, `subjectId` must equal the immutable `prepareId`. `authorizationHash` is the lowercase SHA-256 of canonical JSON containing `subjectType`, `subjectId`, `operation`, immutable `payloadHash`, `projectionVersion`, and `projectionHash`. This binds what the human sees to the transaction authorization; reusing the same subject/hash with changed common or operation-specific evidence must fail. `WORKFLOW_MANIFEST` is a reserved closed-union extension point for the separately governed bounded-workflow mission; Mission 11 repositories and coordinators reject it with a stable unsupported-subject error and never reinterpret it as an intent.

## New Entity: `external_approval_deliveries`

| Field | Type | Null | Rule |
| --- | --- | --- | --- |
| `id` | text/UUID | no | Primary key, internal only |
| `approval_id` | text | no | Unique FK to `approval_events.id`, delete restrict |
| `tx_intent_id` | text | no | Unique FK to `tx_intents.id`, delete restrict |
| `owner_nyx_user_id` | text | no | Must match approval approver and intent owner |
| `provider` | text | no | Must equal `NYXID` |
| `subject_type` | text | no | Mission 11 requires `TX_INTENT`; closed for future `WORKFLOW_MANIFEST` support |
| `subject_id` | text | no | Immutable approval target ID; equals `tx_intent_id` for `TX_INTENT` |
| `authorization_hash` | text | no | Lowercase canonical approval binding over subject, operation, immutable payload hash, projection version, and projection hash |
| `tool_name` | text | no | Curated operation identifier, bounded length |
| `tool_call_id` | text | no | Exact persisted `subject_id`; current value is the `prepareId` |
| `projection_version` | integer | no | Starts at `1`; immutable for a delivery |
| `projection_json` | text/JSONB | no | Canonical allowlisted public projection only |
| `projection_hash` | text | no | Lowercase SHA-256 hex over canonical projection |
| `nyx_request_id` | text | yes | Unique when present; never accepted from an agent request |
| `delivery_state` | text | no | See delivery lifecycle |
| `decision_status` | text | no | See decision lifecycle |
| `external_expires_at` | timestamp | yes | Nyx-reported expiry; effective expiry is min(local, external) |
| `decision_channel` | text | yes | `mobile | web | telegram | unknown`; sanitized |
| `decided_at` | timestamp | yes | Set only for terminal external decisions when known locally |
| `lease_owner` | text | yes | Random process/worker instance identifier |
| `lease_expires_at` | timestamp | yes | Required only while claimed |
| `attempt_count` | integer | no | Non-negative; increment once per external attempt |
| `next_attempt_at` | timestamp | yes | Backoff scheduling time |
| `last_error_code` | text | yes | Stable sanitized class, never raw response/body |
| `last_http_status` | integer | yes | Bounded status code only |
| `last_checked_at` | timestamp | yes | Last human-detail decision/recovery check |
| `created_at` | timestamp | no | Immutable |
| `updated_at` | timestamp | no | Monotonic application timestamp |

### Indexes and constraints

- Unique `approval_id`.
- Unique `tx_intent_id`.
- Unique `(owner_nyx_user_id, provider, subject_type, subject_id)`.
- `tool_call_id = subject_id`; for Mission 11, `subject_type=TX_INTENT` and `subject_id=tx_intent_id`. Repository/UoW recomputes the canonical approval binding from the persisted intent payload hash and projection fields before accepting the row or a decision.
- Partial unique `nyx_request_id WHERE nyx_request_id IS NOT NULL`.
- Poll index `(delivery_state, decision_status, next_attempt_at, lease_expires_at)`.
- Owner/status index `(owner_nyx_user_id, decision_status, updated_at)`.
- Check projection version/size, SHA-256 format, non-negative attempt count, and lease field pairing.
- `DELIVERED` requires `nyx_request_id` and `external_expires_at`.
- `AMBIGUOUS` forbids terminal local approval and dispatch creation.

## Delivery Lifecycle

| State | Meaning | Allowed next states |
| --- | --- | --- |
| `QUEUED` | Local transaction committed; no external attempt owned | `CLAIMED` |
| `CLAIMED` | One worker owns create/recovery until lease expiry | `DELIVERED`, `RETRY_WAIT`, `AMBIGUOUS`, `FAILED_TERMINAL` |
| `RETRY_WAIT` | Retryable error or zero-match uncertain recovery | `CLAIMED` |
| `DELIVERED` | Exact Nyx request ID persisted | Terminal for delivery; decision polling continues |
| `AMBIGUOUS` | More than one compatible Nyx request or correlation conflict | Operator resolution outside initial API; signing blocked |
| `FAILED_TERMINAL` | Invalid credentials/config/schema/owner that requires remediation | May be reset only by explicit operator recovery tooling |

A stale `CLAIMED` row is reclaimable after `lease_expires_at`. Reclaim first enters recovery mode; it must not immediately create a new request.

## Decision Lifecycle

| State | Meaning | Allowed next states |
| --- | --- | --- |
| `PENDING` | No verified terminal Nyx decision | `APPROVED`, `REJECTED`, `EXPIRED` |
| `APPROVED` | Exact owner-bound Nyx status verified before effective expiry | Terminal |
| `REJECTED` | Exact owner-bound Nyx rejection verified | Terminal |
| `EXPIRED` | Nyx or Gateway deadline elapsed | Terminal |

Timeout, malformed status, open circuit, and unreachable Nyx do not create a new decision state; they retain `PENDING` plus sanitized retry evidence. Local `approval_events` and `tx_intents` transition atomically with a terminal decision:

| External | Local approval | Intent |
| --- | --- | --- |
| `APPROVED` | `APPROVED` | `APPROVED` |
| `REJECTED` | `DENIED` | `DENIED` |
| `EXPIRED` | `EXPIRED` | `EXPIRED` |

## Non-Persisted Entity: `NyxApprovalSession`

| Attribute | Source | Persistence rule |
| --- | --- | --- |
| `baseUrl` | Profile or explicit override | Config only; sanitized in readiness |
| `accessToken` | `access_token` file or refresh response | Memory only; never log/store |
| `refreshToken` | `refresh_token` file or refresh response | Memory during refresh only |
| `verifiedSubject` | Cryptographically verified access token/server response | Memory/readiness subject match only; do not expose raw claims |
| `expiresAt` | Verified JWT claim | Memory only |
| `profileDir` | Config | May report redacted/normalized path, never file contents |

Refresh replaces access and refresh files atomically under an exclusive lock. A partial pair is not accepted as a valid session.

## Value Object: `ApprovalProjectionV1`

Required for every operation:

| Field | Rule |
| --- | --- |
| `operation` | Curated Gateway operation enum |
| `chainId` | `AELF | tDVV` |
| `riskLevel` | Existing risk enum |
| `expiresAt` | Local approval expiry |
| `payloadHash` | Existing immutable intent digest |
| `summary` | Bounded human-readable text derived from allowlisted fields |

Operation-specific allowlists add only recognizable public evidence such as token symbol/amount/recipient, contract/method/params hash, swap route/min receive, DAO/proposal/choice, or NFT collection/token/price/recipient. Arrays, nesting depth, string lengths, and total serialized bytes are bounded. Unknown fields cause projection failure; they are not copied through.

## Repository and UoW Operations

| Operation | Atomic behavior |
| --- | --- |
| `createIntentApprovalAndDelivery` | Insert/reuse intent, approval with provider, and Nyx queued delivery carrying the exact `TX_INTENT` subject as one transaction |
| `claimApprovalDelivery` | Compare state/lease time and assign one owner atomically |
| `recordNyxDelivery` | Persist request ID, expiry, delivered state, and clear lease |
| `scheduleApprovalRetry` | Persist bounded error class/backoff and clear lease |
| `markApprovalAmbiguous` | Persist terminal delivery quarantine and clear lease |
| `applyExternalDecision` | Validate correlation and atomically update delivery, approval, and intent |
| `listApprovalDeliveryWork` | Bounded rows eligible for delivery/recovery/polling |
| `getApprovalDeliveryForOwner` | Owner-scoped read used by approval API and send guard |

## Rollback Compatibility

- Migrations add the provider column and delivery table only; no existing column/table is removed.
- Old binaries can read existing approvals but must not run concurrently after Nyx-bound rows exist because they do not enforce provider binding.
- Operational rollback first disables writes, drains delivery and dispatch claims, then starts the prior binary with local mode. Existing Nyx rows remain preserved and unsendable until the new binary returns.
