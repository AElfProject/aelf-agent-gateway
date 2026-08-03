---
work_package_id: WP02
title: Atomic Persistence and Unit of Work
dependencies:
- WP01
requirement_refs:
- FR-004
- FR-005
- FR-006
- FR-007
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T005
- T006
- T007
- T008
- T009
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "87608"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/db/
create_intent:
- src/db/unit-of-work.ts
- src/db/repositories/wallet-provision-repository.ts
- src/db/repositories/ca-auth-session-repository.ts
- src/db/repositories/tx-dispatch-repository.ts
- tests/integration/postgres-repository-contract.test.ts
- tests/unit/unit-of-work.test.ts
execution_mode: code_change
owned_files:
- src/db/schema.ts
- src/db/migrate.ts
- src/db/client.ts
- src/db/unit-of-work.ts
- src/db/repositories/wallet-provision-repository.ts
- src/db/repositories/ca-auth-session-repository.ts
- src/db/repositories/tx-dispatch-repository.ts
- src/db/repositories/tx-intent-repository.ts
- src/db/repositories/approval-event-repository.ts
- src/db/repositories/wallet-profile-repository.ts
- tests/integration/repository-contract.test.ts
- tests/integration/postgres-repository-contract.test.ts
- tests/unit/unit-of-work.test.ts
role: implementer
tags:
- database
- transactions
- idempotency
---

## ⚡ Do This First: Load Agent Profile

Before reading implementation files or editing anything, load `implementer-ivan` with `/ad-hoc-profile-load` and apply its database/TDD review gates.

## Objective

Make every multi-row business transition atomic and add backend-parity persistence for wallet provisioning, CA authorization and transaction dispatch. This WP closes orphan intent/approval/profile states but does not call providers.

## Context

The current services perform create intent, create approval and attach approval separately; approval decision is also split. SQLite and Postgres repository bundles already share contracts. Extend that boundary rather than branching in services by backend.

## Subtasks

### T005 - Additive schema and migrations

- Add `wallet_provisions`, `ca_auth_sessions` and `tx_dispatches` exactly as designed in `data-model.md`.
- Add required unique/index/check/foreign-key constraints and migration ledger entries for both backends.
- Keep existing tables/status checks intact; no destructive migration.
- Extend secret-column guards to reject prohibited names/material.

### T006 - Repository parity

- Implement typed repositories for create/get/transition/list-recoverable operations.
- Owner-scope every externally addressed row.
- Use conditional updates that expose whether a transition won or lost.
- Keep bounded reconciliation queries indexed and limit-controlled.

### T007 - Intent/approval unit of work

- Implement `createIntentWithApproval` with one transaction and return both committed rows.
- Implement `decideApprovalAndIntent`, including deny/approve/expiry idempotency and valid-state checks.
- Eliminate silent catch-based partial expiry transitions at repository boundary.

### T008 - Provision/dispatch unit of work

- Implement create-or-get provision with payload-hash conflict detection.
- Implement finalize provision: insert wallet profile and mark provision ACTIVE atomically.
- Implement dispatch claim with prepareId primary-key uniqueness and existing outcome.
- Implement signed/submitted/unknown transitions and CA session consume+claim atomically.

### T009 - Transaction tests

- Red-first failure injection at each insert/update boundary.
- Concurrent SQLite/Postgres claim and idempotent provision tests.
- Backend contract tests must assert identical errors/outcomes, not SQL details.
- Retain the live Postgres test hook; WP08 will make CI provisioning mandatory.

## Validation

```bash
pnpm test -- tests/unit/unit-of-work.test.ts tests/integration/repository-contract.test.ts tests/integration/postgres-repository-contract.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- No partial intent/approval or approval/intent state is observable after injected failure.
- One owner/key/payload yields one provision; one prepareId yields one dispatch.
- SQLite/Postgres behavior is contract-equivalent.
- Migration is expand-only and old data remains readable.

## Risks and Reviewer Focus

- Verify real transaction boundaries, not sequential calls hidden behind one method.
- Verify Postgres conflict handling cannot return another owner's row.
- Apply deletion test to rollback/failure tests.

## Implementation Command

```bash
spec-kitty agent action implement WP02 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-10T11:01:51Z – codex – shell_pid=87608 – Ready for review: additive SQLite/Postgres schema, repository parity, atomic UoW, rollback and concurrency contracts
- 2026-07-10T11:16:24Z – codex – shell_pid=87608 – Started review via action command
- 2026-07-10T11:25:08Z – user – shell_pid=87608 – Moved to planned
- 2026-07-10T11:25:43Z – codex – shell_pid=87608 – Started implementation via action command
- 2026-07-10T11:31:51Z – codex – shell_pid=87608 – Cycle 2 fixes cross-owner wallet activation and masked/opaque reference bypasses; 327 tests, lint, build, and security gates pass.
- 2026-07-10T11:32:31Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T15:22:44Z – user – shell_pid=87608 – Moved to planned
- 2026-07-10T15:24:26Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Started implementation via action command
- 2026-07-10T15:30:17Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Cycle 4 fix rejects compact JWT and common credential prefixes, requires in-number phone masking, and proves rejected rows remain absent; 327 tests, lint, build, and security gates pass.
- 2026-07-10T15:30:32Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T15:38:34Z – user – shell_pid=87608 – Review passed: cycle-4 closes JWT/credential-prefix and decorative-phone persistence gaps across shared SQLite/Postgres repository contracts; rejected provision/CA/dispatch rows remain absent; masked identifiers, opaque dot handles, owner/type activation, and transaction invariants pass targeted/full/security/lint/build gates
