---
work_package_id: WP02
title: Awaken live reader recovery
dependencies:
- WP01
requirement_refs:
- FR-002
- FR-007
- FR-008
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
- T003
- T004
history: []
agent_profile: node-norris
execution_mode: code_change
authoritative_surface: src/adapters/awaken-adapter.ts
create_intent:
- tests/provider-contract/awaken-live-reader-contract.test.ts
owned_files:
- src/adapters/awaken-adapter.ts
- src/services/awaken-read-service.ts
- src/routes/awaken-read.ts
- src/schemas/awaken-read.ts
- tests/provider-contract/awaken-live-reader-contract.test.ts
role: implementer
tags: []
---

# WP02: Awaken live reader recovery

## Objective

Make the curated Awaken read boundary return a direction-normalized tDVV ELF/USDT pair and quote plus liquidity, token balance and exact allowance facts needed by `AWAKEN-01`.

## Tasks

### T003: Repair pair and quote normalization

Write RED production-shaped tests for actual upstream wrapper/field shape, reversed token order, decimals, requested amount and route identity. Implement strict normalization without exporting raw objects.

### T004: Bind liquidity and wallet exposure

Read current liquidity, wallet ELF balance and allowance for the exact configured token/spender. Preserve <=15s timeout, safe errors and contract identity. Missing liquidity/allowance is a typed fact; transport/schema failure throws to DEFECT.

## Verification

Run Awaken provider-contract, route/service, readiness and security tests. Mutate token direction and remove the quote call to prove RED.

## Reviewer Guidance

Reject first-item pair selection, implicit 8-decimal assumptions where upstream provides decimals, static router readiness, or any write/signer import.
