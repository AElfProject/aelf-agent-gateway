---
work_package_id: WP05
title: Governed TomorrowDAO Proposal and Vote
dependencies:
- WP02
- WP03
requirement_refs:
- FR-007
- FR-008
- FR-013
- FR-015
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T021
- T022
- T023
- T024
- T025
agent: "codex"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/services/dao-write-service.ts
create_intent:
  - src/schemas/dao-write.ts
  - src/routes/dao-write.ts
  - src/services/dao-write-service.ts
  - tests/unit/dao-operation-policy.test.ts
  - tests/integration/dao-prepare-send.test.ts
execution_mode: code_change
owned_files:
- src/schemas/dao-write.ts
- src/routes/dao-write.ts
- src/services/dao-write-service.ts
- tests/unit/dao-operation-policy.test.ts
- tests/integration/dao-prepare-send.test.ts
role: implementer
tags:
- dao
- proposal
- vote
shell_pid: "80051"
---

## Objective

Add typed TomorrowDAO proposal-create and vote prepare/send without exposing generic args or provider signing.

## Required Work

- Write RED tests for proposal method enum, target allowlist, value, expiry, vote option/amount and owner isolation.
- Proposal prepare binds DAO/proposal contracts, exact proposal type, target/method/typed params digest and expiry.
- Vote prepare binds proposal/voting item, option, integer amount, token context, memo and expiry.
- Use provider read/simulate metadata only as snapshot input; simulation does not bypass policy.
- Both send routes accept only prepareId and enforce exact operation kind.

## Validation

```bash
pnpm test -- tests/unit/dao-operation-policy.test.ts tests/integration/dao-prepare-send.test.ts
pnpm test:contract
pnpm test:security
```

## Definition of Done

No free-form provider args reach OpenAPI; immutable summaries cover all chain effects; invalid/expired/cross-route sends fail before dispatch; one implementation commit exists.

## Activity Log

- 2026-08-03T11:30:10Z – codex – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T11:48:39Z – codex – shell_pid=80051 – Ready for review: typed proposal/vote prepare-send, owner/allowlist/expiry/context policy, provider snapshot validation, strict prepareId-only send; targeted 14 passed, contract 31 passed, security 34 passed, full 764 passed/5 skipped, build/lint/secret scan green; ruff diff-scoped check not applicable (no Python files).
- 2026-08-03T11:49:32Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:59:47Z – user – shell_pid=80051 – Independent review found ABI-incompatible proposal inputs, synthetic unbound vote context, hidden approval effects and unbound expiry
- 2026-08-03T11:59:50Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T12:21:08Z – codex – shell_pid=80051 – ABI redesign commit ff3783f: discriminated proposal entrypoints, owner-bound vote context, int64 limits, typed summaries and expiry binding; targeted 20, full 770, contract/security pass
- 2026-08-03T12:21:12Z – codex-reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T12:32:22Z – user – shell_pid=80051 – Cycle-2 requires trusted protobuf bytes packing, packed digest and chain-derived Treasury, UTF-8 memo bounds and concurrent prepare evidence
- 2026-08-03T12:32:24Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T12:46:27Z – codex – shell_pid=80051 – Implementation commit 9d31169 binds real DAO protobuf bytes, trusted preparation, UTF-8 memo limits, and concurrent idempotency tests.
- 2026-08-03T12:46:33Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T12:58:48Z – codex – shell_pid=80051 – Moved to planned
- 2026-08-03T12:58:51Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T13:03:31Z – codex – shell_pid=80051 – Commit 7e8fcf4 decodes and binds every outer DAO protobuf field and adds formal eight-way full-body idempotency regression.
- 2026-08-03T13:03:32Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T13:14:03Z – user – shell_pid=80051 – Independent cycle-4 review approved decoded outer protobuf binding and deterministic concurrent prepare; targeted 25, build, contract 31, security 34, secret scan and repeated concurrency pass.
