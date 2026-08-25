# WP06 Runtime Blocker 2: T029 Pending Reconciliation

## Outcome

The controlled fixture execution advanced exactly one immutable
`FT-SEED-PAYMENT-APPROVE` intent after the fresh T028 preflight passed, then
stopped before any successor prepare because the submitted transaction did not
reach a public terminal state.

- Public AELF txId:
  `8a5c104f891f5d7317f7e19721ffd59eec4e9e4823f93694fe198d17d0f2afec`.
- Public-node result at `2026-08-25T08:08:26Z`: `PENDING`, block `0`, no error.
- Durable intent and dispatch states: `SENT` and `SUBMITTED`.
- Exactly-once dispatch attempt count: `1`.
- Execution counters: prepare `1`, sign `1`, send `1`, broadcast `1`, confirmed
  effect `0`.
- Mobile delivery count: `0`.
- No second intent, replacement transaction, successor prepare, or replay was
  created.
- The runner restored write-disabled posture and left no active domain.

## Recovery Rule

Keep the same reviewed plan, private ledger, durable intent identity, and
idempotency binding. Reconcile the existing transaction only after the public
node reports an explicit terminal state:

- `CONFIRMED`: converge the existing intent and verify its unique public effect
  before preparing the successor.
- `FAILED`: record the failure and stop without replay or replacement.
- `PENDING` or ambiguous: remain stopped and perform read-only polling only.

Do not re-prepare, re-sign, resend, rebroadcast, rotate the idempotency key, or
release the reservation while the transaction is unresolved.

## Downstream Boundary

T030 exact-14 evidence publication and T031 terminal shutdown verification have
not started. They require the fixture graph's confirmed public effects and must
not infer success from this pending transaction.
