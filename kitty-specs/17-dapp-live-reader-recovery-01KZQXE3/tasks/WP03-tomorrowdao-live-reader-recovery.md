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
agent_profile: reviewer-renata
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
role: reviewer
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "36223"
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

## Activity Log

- 2026-08-11T10:17:25Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-11T10:56:32Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Implementation c6d9f16 (lane metadata cleanup f5c48cf). Recovered bounded max-20 TomorrowDAO list/detail reads with exact-one proposal selection, ACTIVE status, chain/target/method/future-expiry checks, duplicate and identity-drift rejection, plus strict proposal/DAO/voter identity and required voting-power/balance/allowance context. TDD RED baseline: 18/18 failed before strict methods; GREEN focused 68/68. Deletion/identity mutations proved sensitivity: removed detail call failed 2/18, removed context call failed 9/18, removed proposal identity filter failed 3/18; all restored. Final focused contract/route 24/24. Provider-contract 463 pass/1 skip; readiness 77/77; security 91/91; secret health 2 pass/6 skip; full suite 2098 pass/19 skip. Typecheck, lint, build, docs API, provider runtime smoke, dependency policy, secret scan and diff check pass. Ruff diff-scoped: no changed Python files, exit 0. Full coverage suite passed at 87.23% statements, 82.44% branches, 92.18% functions, 87.82% lines; coverage command exits 1 only on pre-existing scripts/live-acceptance.ts per-file thresholds (94.69% lines below 95%, 85.9% branches below 90%). Raw pnpm audit retains pre-existing Vitest/Vite transitive advisories while project audit:dependencies passes. Small out-of-map route fixture/test change is required to preserve strict context and max-20 boundary regression coverage. Charter terminology/review selectors are absent; project charter Testing Standards and Quality Gates applied.
- 2026-08-11T11:27:10Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T11:40:32Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T11:44:18Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T12:30:10Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Ready for review: cycle-2 strict production proposal/context boundaries, pinned independent voter reads, complete-page identity, <=15000ms cancellation; implementation b9d234f; focused 48/48; provider 473 pass/1 skip; full 2122 pass/19 skip.
- 2026-08-11T12:38:56Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T12:53:23Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T12:56:20Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T13:31:19Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle-3 ready for review. Commits: 72a6065 locks default TomorrowDAO boundaries, 9d4fd3 propagates shared contract-view cancellation, 22b916f configures authenticated voter reads, b4563ad syncs the shared provider-contract signal assertion. Mutation evidence: removing auth wiring made authenticated default context return 503; dropping caller signal left the SDK signal un-aborted; sourcing the voter token from disabled Awaken produced UNCONFIGURED_TOKEN_CONTRACT; deleting balance/allowance fixture exports failed exact built-export cross-check. All mutations restored. Focused: 173/173 pass. Provider-contract: 476 pass/1 skip. Full non-WP06 suite: 2112 pass/19 skip. Typecheck, lint, build, provider runtime smoke, API docs, catalog, completion audit, dependency policy, secret scan, diff check and git connectivity pass. Ruff planning-base diff-scoped: no changed Python files, exit 0. Review checklist selector is absent; project Testing Standards and Quality Gates applied. Full suite has only 3 WP06-owned production-composition dependency failures: its TomorrowDAO harness lacks the newly required read auth token and tDVV voter token contract, so DAO-01 correctly fail-closes as ENDPOINT; no WP06 files were modified.
- 2026-08-11T13:39:30Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T14:05:56Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T14:14:12Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 4 ready at 2cc4b01. Corrected the no-exact-match TomorrowDAO fixture with strict top-level chainId tDVV so all unrelated list and item identity evidence reaches the exact proposalId guard; production logic remains unchanged. Independent mutation replacing exact proposalId selection with arbitrary ACTIVE selection made the targeted test RED 1/1 by resolving the wrong proposal and invoking detail; restored exact filter returns focused 31/31 GREEN. Provider-contract 476 pass/1 skip; scoped full suite excluding the WP06-owned production-composition harness 2112 pass/19 skip; security 91/91 plus secret integration 2 pass/6 skip. Full suite 2125 pass/19 skip with only the same 3 review-cycle-3 WP06 harness failures: missing TomorrowDAO auth/token config yields fail-closed ENDPOINT for DAO-01; no WP06 file changed. Typecheck, lint, build, provider runtime, API docs, catalog, completion, dependency policy, secret scan and diff checks pass. Ruff planning-base diff-scoped: no changed Python files, exit 0. Charter code-review selector unavailable; project Testing Standards and Quality Gates applied.
- 2026-08-11T14:37:21Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
