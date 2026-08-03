---
affected_files:
- src/db/migrate.ts
- docs/v0.3.0-agent-capabilities-live-evidence.md
cycle_number: 3
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm verify:release
reviewed_at: '2026-08-03T21:38:44Z'
reviewer_agent: codex
verdict: rejected
wp_id: WP08
review_artifact_override_at: "2026-08-03T22:10:00Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP08"
review_artifact_override_reason: "Cycle 4 arbiter override: review-cycle-3.md is retained as the historical rejected verdict; cycle 4 independently verifies the durable migration ledger, current-marker zero application DDL, all 39 missing-marker schema statements before 3 marker writes, zero marker writes on injected failure, real PostgreSQL conflicting-lock concurrency without retry, sanitized evidence, 65-operation docs, legacy 38 compatibility, dependency policy, and complete 18-gate release."
---

# WP08 Review Cycle 3

Verdict: **CHANGES REQUESTED**. The mandatory release gate is still nondeterministic under the operator-supplied shell-only PostgreSQL environment: the independent cycle-3 run stopped at gate 7/18 with a real PostgreSQL deadlock. The recorded complete-release `PASS` is therefore not a reproducible release result.

## 1. BLOCKER — The migration lock does not prevent full-suite DDL/DML deadlocks

- `src/db/migrate.ts:300-308` correctly acquires a transaction-scoped PostgreSQL advisory lock before applying the schema statements. However, every repository bootstrap still replays every statement in `postgresSchemaMigrationStatements`; there is no migration ledger or already-applied guard.
- The advisory lock serializes migration transactions only. After one bootstrap commits and releases the lock, that worker can begin repository DML while another worker acquires the lock and replays DDL against the same schema. This leaves a DDL/DML lock cycle possible even though two migration transactions cannot overlap.
- Independent `pnpm verify:release`, with both PostgreSQL connection values supplied shell-only, passed gates 1-6 and failed at mandatory gate 7/18 (`full-test`). PostgreSQL reported `deadlock detected` while `src/db/migrate.ts:304` was executing a schema statement. The run ended with 1 failed / 99 passed test files and 1 failed / 952 passed / 1 skipped tests; the release command exited nonzero and did not reach the remaining gates.
- The isolated PostgreSQL sub-gate still passes 2 files / 5 tests. That narrower result does not exercise the broader full-suite overlap and cannot substitute for the failed complete release.
- `docs/v0.3.0-agent-capabilities-live-evidence.md:24` records all 18 release gates as `PASS` on `1f20dff`, with 100 files / 953 passed / 1 skipped in both full and coverage runs. A single successful observation does not establish a reliable release gate when the same reviewed implementation independently deadlocks. The current claim must not be treated as reproducible release evidence.
- The pg-mem `pg_advisory_xact_lock` registration in `tests/integration/repository-contract.test.ts:1498-1511` is test-only and does not bypass the production query. The independently observed failure came from real PostgreSQL, so the remaining defect is the production migration lifecycle rather than the pg-mem compatibility stub.

Acceptance for the next cycle:

1. Make migration application safe when multiple full-suite workers bootstrap and perform DML against the same real PostgreSQL database. Use a durable migration-version/ledger mechanism or another design that prevents already-applied DDL from being replayed into active repository traffic; do not treat retries or a lucky rerun as the fix.
2. Add a deterministic regression that exercises the relevant concurrent real-PostgreSQL bootstrap/use sequence and fails on the current race. Keep the pg-mem stub limited to test compatibility; production must continue to execute the real transaction-scoped advisory-lock path.
3. Rerun the complete `pnpm verify:release` with the exact operator-provided values injected shell-only. It must reach `release-gate: completed 18 gates` without deadlock, skip, gate weakening, or audit exception. Record the exact revision, UTC time, and actual counts.
4. Until the race is fixed and a fresh complete run succeeds, mark the unsupported complete-release evidence as a truthful non-`PASS` state. Do not preserve or restore `PASS` based solely on an isolated PostgreSQL sub-gate or one nondeterministic successful run.

## Verified cycle-3 corrections and retained passing surfaces

- The empty-authority Unix-socket parser accepts only the two PostgreSQL schemes with a database path and exactly one decoded absolute `host` query value. Missing, empty, duplicate, relative, malformed, wrong-scheme, and missing-database cases fail closed with static messages that do not echo the supplied value. Focused production-path parser checks passed 9 / 9 cases.
- Failed repository setup no longer causes a secondary teardown exception: the integration fixture clears the bundle before setup and skips close when setup did not complete. An independent failing-setup probe produced the primary configuration error once and zero undefined-close/`TypeError` errors.
- The privacy assertion now uses generic structural patterns. The cycle-3 added-line scan found no personal/local identifier, path, DSN, token, key, wallet secret, mnemonic, raw signed transaction, or identity value.
- The cycle-3 shared-file/cross-lane rationale is present in both implementation commit messages, the WP activity log, and the operator checklist.
- Prior cycle-1 findings remain closed: the patched dependency graph passes policy without a new exception; missing/degraded workers and missing/malformed catalogs block domain send readiness; FR-020 provenance assertions exist; rollback states that standalone revoke is out-of-band rather than a Gateway route; both READMEs contain exactly 65 generated runtime operations; and the legacy 38-operation completion audit remains compatible.
- Focused WP08 verification passed 4 files / 31 tests. `pnpm docs:api:check`, `pnpm verify:completion`, `pnpm secret:scan`, and `pnpm audit:dependencies` passed. The legacy completion audit passed 1 file / 5 tests. The dependency audit reports only the 2 existing policy-approved findings and no WP08 allowlist change.
