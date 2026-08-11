---
work_package_id: WP05
title: MainChain Token readiness and cap
dependencies:
- WP01
requirement_refs:
- FR-005
- FR-006
- FR-008
- FR-012
- FR-013
- NFR-003
- NFR-005
- NFR-008
- C-004
- C-007
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T009
- T010
history: []
agent_profile: reviewer-renata
execution_mode: code_change
authoritative_surface: src/domain/live-case-readiness.ts
create_intent: []
owned_files:
- src/domain/live-case-readiness.ts
- src/adapters/domain-chain-read-adapter.ts
- src/services/token-lifecycle-service.ts
- src/routes/token-lifecycle.ts
- src/schemas/token-lifecycle.ts
- tests/provider-contract/token-chain-prerequisite-provider.test.ts
- tests/unit/live-case-readiness-service.test.ts
role: reviewer
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "36223"
---

# WP05: MainChain Token readiness and cap

## Objective

Replace static `TOKEN-02/03` facts with current AELF funding, exact SEED ownership, create authority/configuration and cross-chain sync observations. Emit a complete immutable Token cap proposal that remains `UNAPPROVED`.

## Tasks

### T009: Define the cap and typed facts

Add a closed read-only cap value bound to run, quote, contract set and expiry. Include SEED price, purchase/create fee caps, reserve, exact allowance cap and checked total maximum exposure. Reading it cannot authorize or prepare.

### T010: Read current prerequisite state

Use existing contract views and confirmed transaction resolvers to read AELF wallet funding, allowance, SEED balance/ownership, symbol availability, creator authority and tDVV GetTokenInfo/sync state. Never infer create confirmation from quote availability.

## Verification

Run Token provider-contract, lifecycle, readiness, policy and security tests. Remove a cap component and mutate chain/contract/SEED identity to prove RED.

## Reviewer Guidance

Reject any `APPROVED` default, ordinary-budget reuse, unlimited allowance, quote-only create readiness or side effect in a read method.

## Activity Log

- 2026-08-11T10:17:40Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-11T11:24:50Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Ready for review at 5daaa16; RED bf18250/490b189; focused 120/120; full 2102 pass/19 skip; provider 452 pass/1 skip; typecheck, lint, build, provider runtime, security, docs, catalog, dependency, secret, completion and diff gates pass; coverage tests pass with only pre-existing WP06 live-acceptance per-file thresholds below gate.
- 2026-08-11T11:45:06Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T11:56:27Z – user – shell_pid=36223 – Moved to planned
