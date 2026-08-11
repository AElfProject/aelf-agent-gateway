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
- 2026-08-11T12:11:05Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T12:46:09Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 ready: addressed review Findings 1-4 with immutable Buy/SeedCreated identity binding, current fee/allowance/proxy facts, fail-closed error taxonomy, and default composition coverage. RED 327a968 (117 pass/15 fail); GREEN focused 144/144, Token integration 259/259, provider 471 pass/1 skip, security-readiness-policy 137/137, full 2126 pass/19 skip. Typecheck, lint, build/provider runtime, docs, catalog, completion, dependency, secret and diff gates pass; ruff planning-base diff has no Python files (exit 0). Coverage tests all pass; only pre-existing WP06 live-acceptance per-file lines/branches thresholds remain. Approved out-of-map runtime-composition fixture now supplies official BuyInput and complete SeedCreated identity for review Finding 1; no WP06 production composition change.
- 2026-08-11T12:47:29Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 ready at 416f4db; RED 327a968; review Findings 1-4 closed. Full 2126 pass/19 skip; typecheck/lint and all WP05 gates pass. Approved runtime fixture evidence syncs Finding 1 without changing WP06 production composition. Coverage tests pass with only pre-existing WP06 live-acceptance per-file thresholds below gate.
- 2026-08-11T13:19:33Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T13:36:52Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T13:38:46Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T14:03:31Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 3 ready at bfd0b45 with test commit 83c57d1. Closed review-cycle-2 Findings 1-4: exact immutable quote-derived allowance cap; reserve derived from checked purchase/create fee caps; unused wallet balance excluded from maximum exposure; missing purchase reference returns 409 TOKEN_PURCHASE_REFERENCE_REQUIRED without fabricated SEED facts; confirmed SEED reader is mandatory; provider transport identity preserved and mapped to retriable 503 TOKEN_PROVIDER_UNAVAILABLE. State remains UNAPPROVED and read-only. Mutation RED: allowance substitution 3/3, balance-as-reserve 3/3, fabricated reference 1/1, blanket adapter catch 2/2; all restored. GREEN: focused 150/150; Token lifecycle/readiness/policy/security 370 pass/1 skip; provider-contract serial 477 pass/1 skip; full and coverage suites 2132 pass/19 skip. Typecheck, lint, build, provider runtime, security, API docs, catalog, completion, dependency policy, secret scan and diff gates pass. Coverage command exits 1 only for pre-existing scripts/live-acceptance.ts per-file lines 94.69% below 95% and branches 85.9% below 90%; overall 87.2% statements, 82.44% branches, 92.23% functions, 87.81% lines. Ruff planning-base diff has no Python files. Charter code-review selector unavailable; project Testing Standards and Quality Gates applied.
- 2026-08-11T14:21:29Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T14:35:42Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T15:03:51Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 4 implementation 6a2ee16 closes review-cycle-3 Finding 1: fresh TOKEN-02 now returns the immutable UNAPPROVED cap and live funding observations without requiring a purchase reference or emitting SEED/create facts; TOKEN-03 still requires and verifies exact confirmed purchase evidence, and createPrepareId without purchasePrepareId fails closed before reads. TDD: old behavior was RED with 409, then focused 151/151 GREEN. Mutation RED: fabricated purchase reference 1/1 and static SEED facts 1/1; both restored. Gates: Token selection 211/211; provider-contract 478 pass/1 skip; security 91/91 plus secret health 2 pass/6 skip; full serial and coverage suites 2133 pass/19 skip. Typecheck, lint, build, provider runtime, API docs/catalog 72, completion audit, dependency policy, secret scan and git diff check pass. Coverage command exits 1 only for pre-existing scripts/live-acceptance.ts per-file lines 94.69% below 95% and branches 85.9% below 90%; overall statements 87.2%, branches 82.46%, functions 92.23%, lines 87.82%. Ruff planning-base diff command git diff --name-only --diff-filter=AMR 56cebe274339ab5ac4417084068c162294ab28e3 -- *.py returned no Python files, exit 0. No out-of-map implementation files changed.
- 2026-08-11T15:27:30Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
