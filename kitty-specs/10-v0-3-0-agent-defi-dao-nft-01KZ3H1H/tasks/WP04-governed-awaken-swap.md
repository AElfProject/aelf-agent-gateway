---
work_package_id: WP04
title: Governed Awaken Swap
dependencies:
- WP02
- WP03
requirement_refs:
- FR-004
- FR-005
- FR-013
- FR-015
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T016
- T017
- T018
- T019
- T020
agent: "codex-reviewer"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/services/awaken-write-service.ts
create_intent:
  - src/schemas/awaken-write.ts
  - src/routes/awaken-write.ts
  - src/services/awaken-write-service.ts
  - tests/unit/awaken-swap-policy.test.ts
  - tests/integration/awaken-prepare-send.test.ts
execution_mode: code_change
owned_files:
- src/schemas/awaken-write.ts
- src/routes/awaken-write.ts
- src/services/awaken-write-service.ts
- tests/unit/awaken-swap-policy.test.ts
- tests/integration/awaken-prepare-send.test.ts
role: implementer
tags:
- awaken
- swap
- write
shell_pid: "80051"
---

## Objective

Add exact-input Awaken swap prepare/send with quote binding and explicit bounded allowance prerequisite.

## Required Work

- Begin with black-box RED tests through stable Fastify injection and unit RED tests for decimal/slippage/expiry boundaries.
- Prepare validates EOA owner, quote, route, contracts, allowance and configured caps.
- If allowance is insufficient, create one exact/capped prerequisite intent and expose `stage: PREREQUISITE`; no swap intent exists yet.
- After prerequisite confirmation, a new idempotency key prepares the target swap with `stage: TARGET`.
- Send schema is exact `{prepareId}` and dispatches only Awaken operation kinds; it never re-quotes.

## Validation

```bash
pnpm test -- tests/unit/awaken-swap-policy.test.ts tests/integration/awaken-prepare-send.test.ts
pnpm test:contract
pnpm lint
```

## Definition of Done

No upstream trade/approve helper is called; approval summary shows route/min output/deadline/allowance; expiry and cross-route sends fail before dispatch; one implementation commit exists.

## Activity Log

- 2026-08-03T11:19:35Z – codex – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T11:29:30Z – codex – shell_pid=80051 – Ready for review: governed exact-input Awaken prepare/prerequisite/send with 756 full tests passing
- 2026-08-03T11:29:39Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:38:30Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T11:38:36Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T11:46:27Z – codex – shell_pid=80051 – Ready for re-review: official fee normalization, quote-origin TTL, expiry binding, concurrent prepare and exact sender assertions; 758 full tests pass
- 2026-08-03T11:46:29Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:54:12Z – user – shell_pid=80051 – Independent cycle-2 reviewer approved commit 407c1ba after fee-unit, quote-TTL, expiry binding, concurrency and terminal retry fixes; targeted 16, full 758, contract 31 and security 34 pass
- 2026-08-03T12:13:53Z – user – shell_pid=80051 – WP07 preflight found persisted Awaken payload lacks ABI-exact atomic contract input and cannot be safely planned
- 2026-08-03T12:13:57Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T12:27:03Z – codex – shell_pid=80051 – ABI exact-input fix 17dbeb9: atomic BigInt amounts, signed-int64 bounds, exact approve/swap input, recipient/fees/deadline/contracts summary and send integrity; full/security/coverage pass
- 2026-08-03T12:27:05Z – codex-reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T12:34:27Z – user – shell_pid=80051 – Independent cycle-3 review approved 17dbeb9; exact ABI, atomic precision, tDVV descriptor packInput, targeted 18, full 760, contract 31 and security 34 pass
