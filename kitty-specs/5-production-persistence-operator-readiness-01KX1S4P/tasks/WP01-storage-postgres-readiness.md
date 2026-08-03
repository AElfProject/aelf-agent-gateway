---
work_package_id: WP01
title: Storage Backend and Postgres Readiness
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-003
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
history: []
authoritative_surface: src/db/
create_intent:
- src/db/postgres-client.ts
- tests/unit/postgres-config.test.ts
- tests/integration/repository-contract.test.ts
execution_mode: code_change
owned_files:
- package.json
- pnpm-lock.yaml
- src/db/client.ts
- src/db/postgres-client.ts
- src/db/migrate.ts
- src/db/schema.ts
- tests/unit/postgres-config.test.ts
- tests/integration/repository-contract.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read `spec.md`, `plan.md`, `research.md`, `data-model.md`, and `contracts/production-readiness-contract.md`.

## Objective

Add the storage backend seam needed for production persistence while preserving SQLite as the default and keeping Postgres config/secrets redacted and fail-closed.

## Subtasks

### T001 - Storage backend config

- Extend storage config to accept `sqlite` or `postgres`.
- Keep SQLite default behavior unchanged.
- Reject missing/invalid Postgres connection config without echoing secret values.

### T002 - Postgres client/repository bundle seam

- Add a narrow Postgres client seam and repository bundle factory.
- Do not import concrete SQLite/Postgres drivers from services or routes.

### T003 - Migration and schema guard

- Add Postgres-compatible migration/schema contract.
- Keep forbidden secret-column detection for every backend.

### T004 - Repository contract tests

- Cover wallet, tx intent, approval, and audit repository semantics.
- Use deterministic fake/in-memory Postgres seams unless an operator supplies a live test DSN.

### T005 - SQLite rollback preservation

- Prove existing SQLite tests and migration path still pass.
- Add docs hooks for rollback handled by WP06 if needed.

## Validation

```bash
pnpm test -- tests/unit/postgres-config.test.ts tests/integration/repository-contract.test.ts
pnpm test -- tests/integration/repositories.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- SQLite remains default and green.
- Postgres mode is config-gated and fail-closed.
- Services depend on repository interfaces only.
- Secret-like schema columns are rejected.

## Activity Log

- 2026-07-08T21:27:21Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T21:42:57Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: added sqlite/postgres storage backend config, pg-backed Postgres client/repository bundle seam, backend-safe migration/schema guard, app bootstrap repository bundle wiring, and repository/config contract tests. Scope note: src/app.ts wires the new bundle into the live app; src/config/policy.ts only relaxes GATEWAY_STORAGE_BACKEND to sqlite|postgres and adds DSN/password redaction so runtime config does not block FR-001 before DB validation. Validation passed: pnpm test -- tests/unit/postgres-config.test.ts tests/integration/repository-contract.test.ts; pnpm test -- tests/integration/repositories.test.ts; pnpm lint; pnpm build; pnpm test:contract; pnpm test:security; pnpm exec tsx scripts/verify-nyxid-catalog.ts; diff-scoped typecheck exit 0.
- 2026-07-08T21:43:54Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T21:45:28Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T21:46:25Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T21:51:30Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review cycle 2: addressed review feedback by removing config-to-db type dependency and adding pg-mem in-memory Postgres contract coverage that runs migratePostgresDatabase plus createPostgresRepositoryBundle through wallet/tx/approval/audit semantics. Validation passed: pnpm test -- tests/integration/repository-contract.test.ts tests/unit/postgres-config.test.ts; pnpm test -- tests/integration/repositories.test.ts; pnpm lint; pnpm build; pnpm test:contract; pnpm test:security; pnpm exec tsx scripts/verify-nyxid-catalog.ts; diff-scoped typecheck exit 0.
- 2026-07-08T21:51:58Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T21:53:09Z – user – shell_pid=84410 – Review passed: WP01 satisfies FR-001/FR-002/FR-003. SQLite default remains green; Postgres config fails closed/redacts DSN/password; app uses repository bundle seam; pg driver is isolated to src/db/postgres-client.ts; pg-mem contract now executes migratePostgresDatabase plus createPostgresRepositoryBundle for wallet/tx/approval/audit semantics; secret-column guard covers SQLite/Postgres schema. Reviewer validation: pnpm test -- tests/integration/repository-contract.test.ts tests/unit/postgres-config.test.ts; pnpm lint.
- 2026-07-09T04:56:56Z – user – shell_pid=84410 – Merge gate remediation: latest review artifact was rejected; reopening WP01 for consistency review artifact only.
- 2026-07-09T04:57:04Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
