---
affected_files:
  - src/domain/external-approval.ts
  - src/db/schema.ts
  - src/db/client.ts
  - src/db/postgres-client.ts
  - src/db/unit-of-work.ts
  - src/db/repositories/external-approval-delivery-repository.ts
  - tests/integration/approval-atomicity.test.ts
  - tests/integration/external-approval-repository.test.ts
  - tests/integration/postgres-approval-delivery.test.ts
cycle_number: 1
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/integration/approval-atomicity.test.ts tests/integration/external-approval-repository.test.ts tests/integration/postgres-approval-delivery.test.ts
reviewed_at: '2026-08-05T12:17:38Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP02
---

# WP02 Review Cycle 1

- Verdict: **REJECT**
- Reviewer: `reviewer-renata`
- Implementation commit: `dc974f2`
- Mission: `11-nyxid-mobile-approval-01KZ630N`

## Release-blocking finding

### BLOCKER — Delivered-pending decisions have no leased, cross-instance-safe polling path

Affected code:

- `src/db/repositories/external-approval-delivery-repository.ts:87-111`
- `src/db/repositories/external-approval-delivery-repository.ts:126-151`
- `src/db/postgres-client.ts:567-579`
- `src/db/postgres-client.ts:583-597`
- `src/domain/external-approval.ts:136-145`

`listWork` and `claim` select only `QUEUED`, due `RETRY_WAIT`, or stale `CLAIMED` rows. `markDelivered` changes the row to `DELIVERED` and clears its lease. The domain transition table makes `DELIVERED` terminal, while both backends allow a `DELIVERED` decision update without a current lease. Therefore a delivery with `externalDecision=PENDING` is neither discoverable nor claimable after correlation persistence, and any surviving caller that already knows the delivery ID can update it without cross-instance ownership or fencing.

This contradicts FR-011, FR-014, NFR-011 and `data-model.md:93,106,157-168`: decision polling must continue after `DELIVERED`, work must be bounded and leased across SQLite/Postgres instances, and `listApprovalDeliveryWork` must include delivery/recovery/polling work. A crash after `markDelivered` leaves no restart-recoverable polling path. WP04 must not bypass repository ownership to compensate.

Required remediation:

1. Add one backend-neutral repository contract for bounded `DELIVERED + PENDING` polling work and an atomic CAS claim/reclaim operation on both SQLite and Postgres.
2. Return and require a fencing generation/token for every poll completion or retry mutation; `leaseOwner` alone is insufficient after stale reclaim.
3. Require owner, durable `nyxRequestId`, subject/tool correlation, recomputed persisted authorization binding, expected pending decision, current lease, and fencing token in the terminal-decision mutation.
4. Keep unknown/network/malformed evidence pending and release/reschedule the poll lease without changing local approval or intent state.
5. Add SQLite and live-Postgres two-instance tests proving exactly one poll claimant, stale reclaim, crash recovery after `markDelivered`, stale-worker rejection, and atomic delivery/approval/intent terminal transition.

Reviewer reproduction on a temporary SQLite database confirmed:

- a `DELIVERED + PENDING` row is absent from `listWork`;
- a claim against that row returns `CONTENDED`;
- a stale execution using the same `leaseOwner` can complete after a newer reclaim because no fencing generation is checked.

## Additional validated blockers

- **BLOCKER — NYXID atomic/idempotent aggregate is incomplete** (`src/db/unit-of-work.ts:248-273`, `src/db/unit-of-work.ts:769-839`): a `provider=NYXID` approval can commit without a delivery; a supplied delivery silently forces the provider instead of rejecting a mismatch; idempotent reuse returns only intent/approval and does not reload, verify, or return the persisted delivery. Temporary SQLite reproduction confirmed all three behaviors.
- **BLOCKER — Postgres does not enforce persisted authorization binding parity** (`src/db/postgres-client.ts:543-555` versus `src/db/repositories/external-approval-delivery-repository.ts:53-56,169-175`): SQLite recomputes from persisted intent/approval data before insert, while Postgres validates only the input shape and inserts it directly.
- **BLOCKER — result mutations are not fenced** (`src/db/repositories/external-approval-delivery-repository.ts:155-163`, `src/db/postgres-client.ts:528-537`): completion predicates include status and `leaseOwner` but no claim generation/attempt token or lease-expiry condition.
- **HIGH — schema and mutation parity is incomplete** (`src/db/schema.ts:858-900`, `src/db/postgres-client.ts:579-582`): Postgres lacks the SQLite-equivalent provider/hash constraints and accepts unvalidated error codes/HTTP statuses; the work/owner indexes also omit the decision-status fields required by `data-model.md:93-94`.

## Verification evidence

- PASS — focused SQLite: 2 files, 19 tests.
- PASS — integration: 32 files passed, 2 skipped; 220 tests passed, 7 skipped.
- PASS — `pnpm typecheck`.
- PASS — `pnpm lint`.
- PASS — `pnpm build`.
- PASS — `pnpm secret:scan`; no committed secret-looking value found.
- FAIL — mandatory live Postgres test genuinely executed with `GATEWAY_REQUIRE_POSTGRES_TESTS=true` and a process-only DSN dynamically built from `/Users/richardhuang/.aelf-wallet-gateway/config/local-safe.env`; it did not skip, but could not authenticate because that file exposes no usable Postgres password. No DSN was printed or written.

## WP review anti-pattern checklist

1. Dead code: PASS.
2. Synthetic-fixture test: FAIL — `tests/integration/approval-atomicity.test.ts:219-266` uses raw independent inserts rather than the NYXID UoW path, and `tests/integration/postgres-approval-delivery.test.ts:43-45` is tautological.
3. Silent empty return: PASS.
4. FR coverage: FAIL — delivered polling, fencing, idempotent delivery reuse, external terminal atomicity, migration parity, and stale-worker rejection are not exercised.
5. Frozen surface: PASS — implementation commit changes only WP02 owned files.
6. Locked decision: FAIL — durable leased polling and persisted-binding parity are contradicted.
7. Shared-file ownership: PASS — WP02 owns lane-b alone.
8. Production fragility: PASS — no new bare-raise equivalent was identified in the owned diff.

## Downstream impact

WP04 depends on WP02. After remediation, the WP04 lane must rebase/update against the revised polling and fencing contract; WP04 must not introduce a repository-ownership bypass.
