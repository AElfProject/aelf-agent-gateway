---
work_package_id: WP03
title: TomorrowDAO live reader recovery
dependencies:
- WP01
requirement_refs:
- FR-003
- FR-007
- FR-008
- FR-013
- NFR-001
- NFR-002
- NFR-003
- C-001
- C-002
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T005
- T006
history: []
agent_profile: node-norris
execution_mode: code_change
authoritative_surface: src/adapters/tomorrowdao-adapter.ts
create_intent:
- tests/provider-contract/tomorrowdao-live-reader-contract.test.ts
owned_files:
- src/adapters/tomorrowdao-adapter.ts
- src/services/dao-read-service.ts
- src/routes/dao-read.ts
- src/schemas/dao-read.ts
- tests/provider-contract/tomorrowdao-live-reader-contract.test.ts
role: implementer
tags: []
---

# WP03: TomorrowDAO live reader recovery

## Objective

Use bounded TomorrowDAO list/detail/context reads to form exact active proposal and voter facts for `DAO-02`, while keeping `DAO-01` target/authority evaluation truthful.

## Tasks

### T005: Repair list and detail normalization

Cover actual wrapper/nesting, page <=20, proposal ID, chain, status, target/method and expiry. Select exactly one reviewed match; ambiguity or identity drift fails closed.

### T006: Bind voter context

Read current wallet/DAO proposal context, voting power, balance and allowance. Require context address and proposal/DAO identity to match the reviewed request.

## Verification

Run DAO provider-contract, route/service, readiness and security tests. Delete detail/context calls and mutate proposal identity to prove RED.

## Reviewer Guidance

Reject arbitrary proposal selection, treating any pending historical proposal as eligible, raw response exposure or inferred voter authority.
