---
affected_files: []
cycle_number: 2
mission_slug: 5-production-persistence-operator-readiness-01KX1S4P
reproduction_command:
reviewed_at: '2026-07-08T21:45:27Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

**Issue 1**: `src/config/policy.ts` imports `StorageBackend` from `src/db/client.ts`. This creates an unnecessary config-layer dependency on the DB layer for a two-value union and weakens the layered boundary WP01 is trying to introduce. Fix by keeping the storage backend type local to config or moving the shared type to a neutral config/domain module.

**Issue 2**: `tests/integration/repository-contract.test.ts` exercises wallet/tx/approval/audit semantics for SQLite and only runs the Postgres repository bundle when `GATEWAY_POSTGRES_TEST_DSN` is supplied. WP01 asks for deterministic fake/in-memory Postgres seams unless a live DSN is supplied, so CI currently does not execute the new Postgres SQL repository implementation. Add an in-memory/fake Postgres test client that runs `migratePostgresDatabase()` and `createPostgresRepositoryBundle()` through the same repository contract without external infrastructure.
