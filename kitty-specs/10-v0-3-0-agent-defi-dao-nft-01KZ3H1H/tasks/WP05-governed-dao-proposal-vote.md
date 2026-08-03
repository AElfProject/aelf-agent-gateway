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
agent: ''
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
