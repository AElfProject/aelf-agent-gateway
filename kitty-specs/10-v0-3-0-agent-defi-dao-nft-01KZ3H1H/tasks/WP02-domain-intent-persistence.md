---
work_package_id: WP02
title: Domain Intent Policy and Persistence
dependencies:
- WP01
requirement_refs:
- FR-012
- FR-013
- FR-015
- FR-019
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T006
- T007
- T008
- T009
- T010
agent: "codex"
history: []
agent_profile: reviewer-renata
authoritative_surface: src/domain/domain-intent.ts
create_intent:
  - src/domain/domain-intent.ts
  - src/domain/awaken-swap.ts
  - src/domain/dao-operation.ts
  - src/domain/nft-operation.ts
  - src/services/domain-intent-service.ts
  - tests/unit/domain-intent.test.ts
execution_mode: code_change
owned_files:
- src/domain/domain-intent.ts
- src/domain/awaken-swap.ts
- src/domain/dao-operation.ts
- src/domain/nft-operation.ts
- src/db/schema.ts
- src/db/migrate.ts
- src/db/repositories/tx-intent-repository.ts
- src/db/postgres-client.ts
- src/db/unit-of-work.ts
- src/services/domain-intent-service.ts
- tests/unit/domain-intent.test.ts
- tests/integration/repository-contract.test.ts
- tests/integration/postgres-repository-contract.test.ts
role: reviewer
tags:
- domain
- persistence
- policy
shell_pid: "80051"
---

## Objective

Create one reusable typed domain-intent model and expand existing persistence without introducing a parallel approval/dispatch path.

## Required Work

- Start with RED canonicalization, precision, tamper, idempotency and backend-parity tests.
- Define exact operation kinds, typed public payloads, provider snapshots, workflow stage and SHA-256 canonical hashes.
- Add expand-only columns and matching SQLite/Postgres checks/migrations.
- Extend repositories and atomic intent+approval UoW to persist domain data.
- Ensure legacy 0.2.0 rows and spend aggregation still behave identically.
- Reject secret-shaped or over-sized JSON at the domain boundary.

## Validation

```bash
pnpm test -- tests/unit/domain-intent.test.ts tests/integration/repository-contract.test.ts
pnpm test:postgres
pnpm lint
```

## Definition of Done

One canonical model powers all three domains; SQLite/Postgres observable behavior matches; legacy tests remain green; one implementation commit exists.

## Activity Log

- 2026-08-03T10:31:43Z – codex – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T10:49:32Z – codex – shell_pid=80051 – Moved to for_review
- 2026-08-03T10:49:38Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T10:51:22Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T10:51:41Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T10:53:13Z – codex – shell_pid=80051 – Prototype-key rejection and lowercase digest fixes verified
- 2026-08-03T10:53:17Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T10:54:02Z – user – shell_pid=80051 – Arbiter override after review cycle 2: both cycle-1 findings are fixed and independently reverified; prototype keys fail closed, lowercase digest canonicalization passes, 739 tests and live Postgres gates are green
