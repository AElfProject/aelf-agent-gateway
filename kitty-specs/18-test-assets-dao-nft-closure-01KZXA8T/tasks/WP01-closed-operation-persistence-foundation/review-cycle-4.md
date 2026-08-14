---
affected_files:
- provider-worker/journal.ts
- provider-worker/providers/ca.ts
- provider-worker/providers/eoa.ts
- src/adapters/provider-worker-contract.ts
- src/db/unit-of-work.ts
- src/domain/tx-dispatch.ts
- src/services/dispatch-service.ts
- tests/failpoint/dispatch-service-coverage.test.ts
- tests/integration/dispatch-exactly-once.test.ts
- tests/integration/repository-contract.test.ts
- tests/unit/provider-worker-contract.test.ts
- tests/unit/unit-of-work.test.ts
cycle_number: 4
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  pnpm exec vitest run tests/unit/unit-of-work.test.ts tests/unit/provider-worker-contract.test.ts tests/integration/repository-contract.test.ts tests/integration/dispatch-exactly-once.test.ts tests/failpoint/dispatch-service-coverage.test.ts --pool=threads --maxWorkers=1
reviewed_at: '2026-08-14T03:47:52.602842+00:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: approved
wp_id: WP01
---

# WP01 Review Cycle 4

Verdict: approved. This canonical artifact records the independently reviewed,
operator-authorized Cycle 4 that superseded, but did not alter, the Cycle 3
rejection.

## Reviewed Change

- Implementation commit: `b0e164ed5c1766c112df3293ace78c51a0048b16`.
- The fix atomically converges matching immutable worker `SUBMITTED` journals
  from persisted `CLAIMED` or `SIGNED` state without a replacement claim,
  prepare, sign, submit, or broadcast.
- Missing or drifted journal identity remains fail-closed, and repeated
  reconciliation is idempotent.

## Evidence

- RED evidence: both fixture operations across database `CLAIMED` and `SIGNED`
  produced four expected `SEND_IN_PROGRESS` failures before the fix.
- GREEN evidence: focused unit-of-work, repository, worker-contract,
  exactly-once, and crash-path tests passed; adjacent exactly-once/crash suites
  recorded 103 passed and 2 skipped.
- Full suite recorded 134 passed files, 3 skipped files, 2220 passed tests, and
  19 skipped tests.
- `pnpm lint`, `pnpm typecheck`, `pnpm secret:scan`, `pnpm build`,
  `pnpm worker:build`, dependency policy audit, and `git diff --check` passed.
- Live PostgreSQL was not run because `GATEWAY_POSTGRES_TEST_DSN` was absent;
  SQLite and in-memory PostgreSQL repository contracts passed.

## Approval Record

- Review claim event: `01KZZ5CY9G92RE0KZ1HPV9WX50`.
- Approval event: `01KZZ6494TENN1BXVAWBQZYFC4`.
- Coordination status commit: `d228a6cc4bd93d08f2a7e3ad49c92c8cdc9955c5`.
