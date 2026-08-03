---
work_package_id: WP01
title: Provider Dependency and Contract Foundation
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-014
- FR-016
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
agent: "codex"
history: []
agent_profile: reviewer-renata
authoritative_surface: scripts/provider-skill-entrypoints/
create_intent:
  - scripts/provider-skill-entrypoints/awaken.ts
  - scripts/provider-skill-entrypoints/tomorrowdao.ts
  - scripts/provider-skill-entrypoints/eforest.ts
  - src/config/domain-providers.ts
  - tests/provider-contract/domain-provider-bundles.test.ts
  - tests/unit/domain-provider-config.test.ts
execution_mode: code_change
owned_files:
- package.json
- pnpm-lock.yaml
- scripts/build-provider-skills.mjs
- scripts/provider-skill-entrypoints/awaken.ts
- scripts/provider-skill-entrypoints/tomorrowdao.ts
- scripts/provider-skill-entrypoints/eforest.ts
- src/config/domain-providers.ts
- src/config/env.ts
- tests/provider-contract/domain-provider-bundles.test.ts
- tests/integration/runtime-composition.test.ts
- tests/unit/domain-provider-config.test.ts
role: reviewer
tags:
- foundation
- provider
- configuration
shell_pid: "80051"
---

## Objective

Pin the official packages and create a read-only, Node-safe provider runtime boundary plus strict per-domain/per-chain configuration. Do not change route behavior yet.

## Required Work

- Write RED tests for exact versions, bundle exports, forbidden signer/generic exports and production-invalid configuration.
- Add exact dependencies and update the lockfile with pnpm.
- Bundle only selected read/schema functions. The Gateway process must not load provider MCP, CLI, wallet-context, signer-context, private-key helpers, `executeSwap`, `callSend`, `dispatchForestSkill` or `defaultContractInvoker`.
- Add pure config loaders for API URLs, exact contracts, TTL, value/slippage limits and per-chain write flags. All writes default disabled.
- Preserve current startup defaults when all three domains are disabled.

## Validation

```bash
pnpm test -- tests/provider-contract/domain-provider-bundles.test.ts tests/unit/domain-provider-config.test.ts
pnpm build
pnpm lint
pnpm audit:dependencies
```

## Definition of Done

Pinned bundles import under Node 20; forbidden exports/call sites are absent; invalid or ambiguous write config fails closed; one implementation commit exists.

## Activity Log

- 2026-08-03T10:12:21Z – codex – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T10:24:22Z – codex – shell_pid=80051 – Ready for review: exact provider pins, read-only bundles, strict per-chain config, full gates green
- 2026-08-03T10:24:30Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T10:26:04Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T10:26:56Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T10:30:10Z – codex – shell_pid=80051 – Ready for review cycle 2: production composition wired; bounded policies required; 733 tests green
- 2026-08-03T10:30:28Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T10:31:21Z – user – shell_pid=80051 – Arbiter override after review cycle 2: both cycle-1 P1 findings are fixed and independently reverified; production composition and bounded write policy pass; 733 tests, build, lint, audit and secret scan green
