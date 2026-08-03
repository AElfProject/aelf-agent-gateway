---
work_package_id: WP03
title: Persistence and Repositories
dependencies:
- WP01
requirement_refs:
- FR-003
- FR-004
- FR-007
- FR-009
- FR-010
- FR-011
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T011
- T012
- T013
- T014
- T015
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: src/db/
create_intent:
- src/db/schema.ts
- src/db/migrate.ts
- src/db/client.ts
- src/db/repositories/wallet-profile-repository.ts
- src/db/repositories/tx-intent-repository.ts
- src/db/repositories/approval-event-repository.ts
- src/db/repositories/audit-event-repository.ts
- tests/integration/repositories.test.ts
execution_mode: code_change
owned_files:
- src/db/schema.ts
- src/db/migrate.ts
- src/db/client.ts
- src/db/repositories/wallet-profile-repository.ts
- src/db/repositories/tx-intent-repository.ts
- src/db/repositories/approval-event-repository.ts
- src/db/repositories/audit-event-repository.ts
- tests/integration/repositories.test.ts
- tests/fixtures/db/**
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `data-model.md` and WP01 output.

## Objective

Implement the SQLite-backed persistence layer and repository interfaces for wallets, transfer intents, approvals, and audit events.

## Context

The database stores metadata and business state only. It must never store raw wallet secrets. Repositories should hide SQLite details so production can move to Postgres later.

## Subtasks

### T011 — Create schema

- Define tables from `data-model.md`: `wallet_profiles`, `tx_intents`, `approval_events`, `audit_events`.
- Add enum/check constraints where practical for wallet type, chain id, status, risk level, approval status.
- Keep `storage_ref` as a reference string only.

### T012 — Database bootstrap and interfaces

- Implement DB client creation from config.
- Add migration/bootstrap command used by tests and local dev.
- Define repository interfaces consumed by services.

### T013 — Wallet repository

- Create/list/get wallet profiles by owner.
- Support active wallet flag without allowing cross-owner access.
- Add tests for owner isolation.

### T014 — Intent and approval repositories

- Create transfer intents with payload hash and expiration.
- Support idempotency lookup by owner + idempotency key.
- Store and update approval events with immutable terminal states.

### T015 — Audit repository

- Persist audit events and query redacted admin listing.
- Integration tests must prove no raw secret fixture is persisted.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. WP03 depends on WP01 test tooling.

## Definition of Done

- Repository tests pass against a temporary SQLite database.
- No raw secret columns exist.
- Interfaces are narrow enough for services and future Postgres replacement.

## Activity Log

- 2026-07-08T12:01:15Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T12:16:26Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review. Force used because status.json/list-tasks report WP03 in_progress while move-task transition guard read planned.
- 2026-07-08T12:21:24Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: commit 0fed8d2 adds Drizzle-backed SQLite schema, bootstrap/migration, narrow repository interfaces, owner isolation, idempotency, terminal approval protections, and audit repository secret persistence checks. Validation passed: pnpm test, pnpm build, pnpm lint, repository integration tests. Lane planning artifacts were cleaned in follow-up commits.
- 2026-07-08T12:21:33Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T12:26:12Z – user – shell_pid=84410 – Review passed: WP03 schema/bootstrap/repositories satisfy T011-T015; test/build/lint/db:migrate passed with bundled PATH; shared dependency files reviewed; no kitty-specs diff in lane.
