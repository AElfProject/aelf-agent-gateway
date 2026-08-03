---
work_package_id: WP03
title: Curated Provider Read APIs
dependencies:
- WP01
- WP02
requirement_refs:
- FR-003
- FR-006
- FR-009
- FR-018
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T011
- T012
- T013
- T014
- T015
agent: "codex"
history: []
agent_profile: reviewer-renata
authoritative_surface: src/adapters/domain-provider-types.ts
create_intent:
  - src/adapters/awaken-adapter.ts
  - src/adapters/tomorrowdao-adapter.ts
  - src/adapters/eforest-adapter.ts
  - src/adapters/domain-provider-types.ts
  - src/services/awaken-read-service.ts
  - src/services/dao-read-service.ts
  - src/services/nft-read-service.ts
  - src/schemas/awaken-read.ts
  - src/schemas/dao-read.ts
  - src/schemas/nft-read.ts
  - src/routes/awaken-read.ts
  - src/routes/dao-read.ts
  - src/routes/nft-read.ts
  - tests/provider-contract/domain-read-providers.test.ts
  - tests/integration/domain-read-routes.test.ts
execution_mode: code_change
owned_files:
- src/adapters/domain-provider-types.ts
- src/adapters/awaken-adapter.ts
- src/adapters/tomorrowdao-adapter.ts
- src/adapters/eforest-adapter.ts
- src/services/awaken-read-service.ts
- src/services/dao-read-service.ts
- src/services/nft-read-service.ts
- src/schemas/awaken-read.ts
- src/schemas/dao-read.ts
- src/schemas/nft-read.ts
- src/routes/awaken-read.ts
- src/routes/dao-read.ts
- src/routes/nft-read.ts
- tests/provider-contract/domain-read-providers.test.ts
- tests/integration/domain-read-routes.test.ts
role: reviewer
tags:
- provider
- read-api
- degradation
shell_pid: "80051"
---

## Objective

Implement the 13 curated read operations using normalized Gateway-owned schemas and independent failure handling.

## Required Work

- Add provider fixtures and RED tests for valid, malformed, secret-bearing, oversized, timeout and circuit-open responses.
- Implement Awaken quote/pair/positions, TomorrowDAO network proposal/context/discussion, and eForest collection/item/market/quote adapters.
- Use decimal strings, bounded arrays/pagination and strict chain/address validation.
- Add services and black-box Fastify route tests; owner-scope wallet positions.
- Do not register routes in production composition yet; WP07 owns shared `app.ts`.

## Validation

```bash
pnpm test -- tests/provider-contract/domain-read-providers.test.ts tests/integration/domain-read-routes.test.ts
pnpm test:security
pnpm lint
```

## Definition of Done

All reads have typed stable outputs, Trace-ID errors and independent degradation; no raw provider response is returned; one implementation commit exists.

## Activity Log

- 2026-08-03T10:54:36Z – codex – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T11:13:50Z – codex – shell_pid=80051 – Implementation commit 4706027; 749 tests pass; coverage branches 80.12%; security and build pass
- 2026-08-03T11:13:55Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:16:13Z – codex – shell_pid=80051 – Moved to planned
- 2026-08-03T11:16:36Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T11:19:03Z – codex – shell_pid=80051 – Review fixes in 50b9f09; 750 tests pass; request binding and malformed classification covered; coverage branches 80.11%
- 2026-08-03T11:19:08Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:19:24Z – user – shell_pid=80051 – Review cycle 2 passed after 50b9f09: request-bound Awaken quote/pair validation, malformed top-level response classification, 750 tests, security, lint, and 80.11% branch coverage all pass
- 2026-08-03T11:38:55Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T11:38:57Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T11:40:16Z – codex – shell_pid=80051 – Ready for review: official fractional Awaken fee rates normalize to integer bps; 148 provider tests pass
- 2026-08-03T11:40:18Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:45:33Z – user – shell_pid=80051 – Independent review approved commits 46b74bc and 3f0031d after exact 0.003 to 30 bps normalization; 148 provider tests, 750 full tests, security and lint pass
