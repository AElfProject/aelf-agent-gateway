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
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "36223"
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

## Activity Log

- 2026-08-11T10:17:18Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-11T10:40:24Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Ready for review at da43b59 (RED contract 295ef7b): reversed tDVV ELF/USDT pair and liquidity normalization; actual 30-bps quote shape with exact amount/route; bounded max-20 positions; configured token/swapHook raw balance and exact allowance exposure; typed empty liquidity/zero allowance; schema/identity/15s fail-closed guards; no raw provider/write/signer surface. RED baseline 5/5 failed; token-direction mutation and removed-quote-call mutation each failed 1/1, then restored. GREEN: focused 117/117; provider-contract 450 pass/1 skip; route/readiness 81/81; security 91/91 plus secret health 2 pass/6 skip; full 2083 pass/19 skip; official built provider runtime, build, lint, typecheck, docs API, dependency policy, secret scan and diff check exit 0. Raw pnpm audit reports the two pre-existing policy-approved transitive advisories; project audit gate passes. ruff diff-scoped: no changed Python files, exit 0. Charter terminology/review selectors are absent; project charter Testing Standards and Quality Gates were applied.
- 2026-08-11T10:53:29Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T11:04:30Z – user – shell_pid=36223 – Moved to planned
