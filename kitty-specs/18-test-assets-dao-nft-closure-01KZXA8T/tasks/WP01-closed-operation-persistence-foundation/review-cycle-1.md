---
affected_files: []
cycle_number: 1
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-13T15:54:41Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 review feedback, cycle 1

Verdict: reject and return to planned.

## Blockers

1. Production integration is incomplete. `assertFixtureOperationFoundation` and `loadFixtureOperationFoundationConfig` are only exercised by tests and are not wired into `loadRuntimeConfig`, application composition, or the live prepare/dispatch boundary. Integrate the default-disabled configuration and validation into the production path, then add tests proving it is called from that path.

2. The immutable dispatch closed set is incomplete. `DAO_CREATE` and `NFT_SEED_PAYMENT_APPROVE` exist in schema and worker planning, but `src/domain/tx-dispatch.ts` still uses the previous operation catalog. Extend the actual dispatch/send contract and its exhaustive checks so both operations can traverse the established immutable dispatch path without adding any signer or broadcast path.

3. `pnpm secret:scan` fails on test literals at `tests/provider-contract/fixture-worker-planner.test.ts:418` and `tests/security/fixture-operation-redaction.test.ts:172`. Preserve the scanner rules and rewrite these as scanner-safe constructed synthetic values while retaining the same negative redaction behavior.

4. Migration ledger expectations are stale. Add `0009_m18_fixture_operation_inventory` to the expected ledgers at `tests/integration/repository-contract.test.ts:424`, `tests/integration/postgres-approval-delivery.test.ts:905`, and `tests/integration/postgres-approval-delivery.test.ts:1180`.

## Verification required for cycle 2

- Focused WP01 tests pass.
- Full `pnpm test`, `pnpm typecheck`, `pnpm lint`, and `pnpm secret:scan` pass.
- `git diff --check` passes.
- Demonstrate production callers for new configuration and dispatch symbols with repository search or integration tests.
- Run PostgreSQL tests when `GATEWAY_POSTGRES_TEST_DSN` is available; otherwise record the environment gap without weakening the database contract tests.

Cycle 1 observed result: 129 test files passed, 5 failed, 3 skipped; 2156 tests passed, 6 failed, 19 skipped. Focused WP01 tests and typecheck passed.
