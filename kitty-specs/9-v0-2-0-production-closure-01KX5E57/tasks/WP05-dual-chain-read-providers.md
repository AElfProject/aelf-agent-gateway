---
work_package_id: WP05
title: Dual-chain and Official Read Providers
dependencies:
- WP01
requirement_refs:
- FR-017
- FR-018
- FR-019
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T020
- T021
- T022
- T023
- T024
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "87608"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/adapters/
create_intent:
- src/adapters/provider-circuit-breaker.ts
- src/config/provider-endpoints.ts
- tests/provider-contract/read-providers.test.ts
- tests/integration/contract-view.test.ts
- tests/unit/aelf-node-adapter.test.ts
execution_mode: code_change
owned_files:
- src/adapters/aelf-node-adapter.ts
- src/adapters/aelfscan-adapter.ts
- src/adapters/portfolio-adapter.ts
- src/adapters/contract-view-adapter.ts
- src/adapters/provider-circuit-breaker.ts
- src/config/provider-endpoints.ts
- src/services/explorer-service.ts
- src/services/portfolio-service.ts
- src/services/contract-view-service.ts
- tests/provider-contract/read-providers.test.ts
- tests/integration/explorer-readonly.test.ts
- tests/integration/portfolio-readonly.test.ts
- tests/integration/contract-view.test.ts
- tests/unit/aelf-node-adapter.test.ts
role: implementer
tags:
- read-only
- routing
- providers
---

## ⚡ Do This First: Load Agent Profile

Load `implementer-ivan` through `/ad-hoc-profile-load` before reading or editing. Preserve stable Gateway DTOs even when official provider models differ.

## Objective

Close the read-provider seams and guarantee AELF/tDVV requests route to distinct configured nodes. Provider failures must degrade independently and never trigger signer/write paths.

## Context

The current node adapter uses one URL and query chainId; portfolio defaults unavailable; AelfScan uses a custom assumed HTTP contract. Implement maintained official SDK boundaries behind existing adapter/service interfaces.

## Subtasks

### T020 - Strict chain routing

- Load separate chain URLs and select after validated chainId.
- Keep deprecated single URL only for an explicit legacy multi-chain proxy mode.
- Use node transaction/status/view interfaces without adding a chain query parameter to ordinary nodes.
- Provide sanitized chain-specific readiness.

### T021 - AelfScan adapter

- Integrate pinned official AelfScan SDK.
- Map all existing search/address/tx/block/statistics/token/NFT/event responses to existing bounded DTOs.
- Enforce pagination/result bounds and secret/redaction scanning.
- Do not return arbitrary raw provider objects.

### T022 - Portfolio/token/contract view

- Implement concrete portfolio and token-list query provider using official public asset APIs.
- Implement allowlisted contract view through official node provider.
- Resolve wallet public address by chain and preserve owner isolation.
- No worker/signer/intent/approval call may occur for reads.

### T023 - Failure isolation

- Add reusable bounded timeout/circuit breaker with CLOSED/OPEN/HALF_OPEN behavior.
- Scope circuits per provider/capability/chain; one outage cannot block unrelated adapters.
- Map provider failures to stable retriable errors with Trace ID at HTTP layer.

### T024 - Provider tests

- Assert exact URL routing for both chains.
- Exercise official-SDK-shaped fixtures and malformed/secret-bearing payloads.
- Test circuit transitions and unrelated capability availability.
- Keep existing read integration response contracts green.

## Validation

```bash
pnpm test -- tests/provider-contract/read-providers.test.ts tests/integration/explorer-readonly.test.ts tests/integration/portfolio-readonly.test.ts tests/integration/contract-view.test.ts tests/unit/aelf-node-adapter.test.ts
pnpm lint
pnpm build
pnpm test:security
```

## Definition of Done

- AELF and tDVV never use the other's ordinary RPC URL.
- Configured server has concrete Explorer/portfolio/token/contract-view providers.
- Read providers are bounded, sanitized and independently degradable.
- No read route creates write-side effects.

## Risks and Reviewer Focus

- Check that official provider payloads are projected, not forwarded.
- Verify test would fail if URL selection used the same URL.
- Verify circuit state is disposed/does not leak timers.

## Implementation Command

```bash
spec-kitty agent action implement WP05 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-10T10:38:38Z – codex – shell_pid=87608 – Ready for review: strict dual-chain routing, official read-provider DTO projection, and isolated timeout/circuit behavior validated
- 2026-07-10T10:39:47Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T10:47:56Z – user – shell_pid=87608 – Moved to planned
- 2026-07-10T10:48:46Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=87608 – Started implementation via action command
- 2026-07-10T11:14:44Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=73475 – Fix cycle 2 complete: 337 tests passed (1 skipped); built official SDK smoke, lifecycle cancellation, canonical routing, terminal status, lint/build/security/audit passed
- 2026-07-10T11:32:39Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T15:21:56Z – user – shell_pid=87608 – Review passed: exact legacy routing key and canonical distinct URLs verified; pinned AelfScan 0.2.2, Portkey EOA 1.2.6, and aelf-node 0.1.3 bundles executed in built runtime; app-close cancellation cleared provider timers; NODEVALIDATIONFAILED mapped to FAILED; 337 tests passed with lint, build, security, secret scan, and anti-pattern gates clean
