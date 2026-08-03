---
work_package_id: WP01
title: CA Policy Domain and Persistence
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-005
- FR-008
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-7-ca-recover-guardian-governed-flow-01KX2T93
base_commit: 5b6a4b14958fc7f6c7764a5691f901c25b69df6f
created_at: '2026-07-09T07:15:03.743751+00:00'
subtasks:
- T001
- T002
- T003
- T004
agent: "codex"
shell_pid: "84410"
history: []
authoritative_surface: src/domain/ca-operation.ts
create_intent:
- src/domain/ca-operation.ts
- tests/unit/ca-operation-policy.test.ts
execution_mode: code_change
owned_files:
- src/config/policy.ts
- src/domain/ca-operation.ts
- src/db/schema.ts
- src/db/repositories/tx-intent-repository.ts
- src/db/postgres-client.ts
- tests/unit/ca-operation-policy.test.ts
- tests/integration/repository-contract.test.ts
tags: []
---

## Objective

Add the default-off policy, public-only CA operation domain model, canonical payload hashing and persistence foundation for CA recover and guardian mutation.

## Subtasks

### T001 - Policy gates

- Add `PORTKEY_CA_RECOVERY_ENABLED` and `PORTKEY_CA_GUARDIAN_MUTATION_ENABLED` parsing in `src/config/policy.ts`.
- Defaults must be `false`.
- Disabled recover must map to `CA_RECOVERY_DISABLED`; disabled guardian mutation must map to `CA_GUARDIAN_MUTATION_DISABLED`.

### T002 - Domain model and validation

- Add CA operation enums for `CA_RECOVER` and `CA_GUARDIAN_MUTATION`.
- Add guardian actions `add`, `update`, `remove`.
- Add canonical public payload hashing.
- Reject secret-bearing fields/values before persistence, including manager key, guardian secret, verification code, private key, mnemonic, raw keystore, wallet password, provider token and raw signed tx material.

### T003 - Persistence

- Safely extend existing tx intent persistence or add a narrow CA operation intent repository.
- Preserve SQLite and Postgres parity.
- Persist only public summary, payload hash, status, risk, approval id, tx id and sanitized error fields.

### T004 - Tests

- Cover default-disabled config.
- Cover invalid policy env values.
- Cover CA wallet metadata requirements.
- Cover public-only payload hashing.
- Cover secret input rejection and repository persistence shape.

## Validation

```bash
pnpm test -- tests/unit/ca-operation-policy.test.ts
pnpm test -- tests/integration/repository-contract.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- CA operation policy gates are present and disabled by default.
- Domain validators prevent secret-bearing inputs from being persisted.
- Persistence can store and retrieve CA operation intent state without raw provider payloads.

## Activity Log

- 2026-07-09T07:30:04Z – codex – shell_pid=84410 – Implementation commit 4d868b1 is ready for review; validation passed: targeted tests, lint, build, test:security.
- 2026-07-09T07:31:19Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-09T07:44:44Z – user – shell_pid=84410 – Review passed: CA gates are default-off, SQLite/Postgres tx intent persistence now enforces public CA memo, canonical payload hash, CA wallet metadata and secret rejection. Validation passed: targeted policy/repository tests, lint, build, test:security and test:contract. Coordination note: WP01 touched scripts/verify-nyxid-catalog.ts only to add required policy fields; WP03 should retain/rebase that fixture. scripts/load-smoke.ts and secret-redaction.ts were support changes for required config and CA secret terms.
