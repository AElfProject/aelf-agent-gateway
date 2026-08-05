---
work_package_id: WP08
title: Emergency Write Guard Baseline
dependencies: []
requirement_refs:
- FR-026
- NFR-001
- NFR-008
- C-011
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T038
- T039
- T040
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/plugins/
create_intent:
- tests/integration/write-mode-completeness.test.ts
execution_mode: code_change
owned_files:
- src/plugins/write-mode.ts
- tests/integration/write-mode-completeness.test.ts
role: implementer
tags:
- security
- m0
shell_pid: "82955"
---

# WP08: Emergency Write Guard Baseline

## Objective

Close the production blocker where `GATEWAY_WRITE_MODE=disabled` does not cover Awaken, DAO and NFT mutations. The centralized guard must fail closed for every current mutation while preserving health, docs, catalog and read-only POST operations.

## Context

- This WP precedes every approval-provider change and has no code dependency.
- Current agent-facing catalog has 65 operations; the guard covers mutation routes, not only catalog writes.
- Per-domain flags remain defense in depth and cannot replace the emergency global switch.
- Only the two owned files may change. Do not alter route schemas, operationIds, feature defaults or error envelopes.
- Follow RED -> GREEN -> REFACTOR and create exactly one implementation commit. Do not push.

## T038 - Freeze the exact mutation inventory in RED tests

1. Create `tests/integration/write-mode-completeness.test.ts` and build the application with global writes disabled.
2. Assert all existing wallet, CA auth, approval, transfer, contract write and CA operation mutations return HTTP `423`, code `WRITES_DISABLED`, and `retriable:false`.
3. Add all 16 DApp mutation paths: Awaken swap prepare/send; DAO proposal/vote prepare/send; NFT collection/item/listing/purchase/transfer prepare/send.
4. Assert the exact current guarded inventory has 31 unique route keys with no duplicate or malformed entry.
5. Run the focused test and record the expected RED result on the missing DApp paths before production edits.

## T039 - Close the centralized guard

1. Add the 16 missing DApp route keys to `src/plugins/write-mode.ts`.
2. Export a readonly inventory only if needed for the exact test; callers must not be able to mutate it.
3. Keep one central `onRequest` decision and the existing stable `WRITES_DISABLED` response.
4. Do not add domain-specific conditionals or consult per-domain feature flags in this plugin.
5. Rerun the focused test to GREEN.

## T040 - Prove read availability and enabled-mode compatibility

1. Assert `GET /health`, `GET /chains`, `GET /openapi.json`, representative DApp reads, and `POST /contracts/view` are not blocked by disabled mode.
2. Assert enabled mode lets representative core and DApp mutations reach their normal validation or feature-policy response and never returns `WRITES_DISABLED`.
3. Run `pnpm exec vitest run tests/integration/write-mode-completeness.test.ts tests/integration/runtime-composition.test.ts`, then `pnpm test:contract`, `pnpm lint`, and `pnpm build`.
4. Run `git diff --check` and confirm only the two owned files changed.
5. Commit once using an English git-cz message with Emoji, mark T038-T040 done, and move WP08 to `for_review`.

## Definition of Done

- [ ] DApp routes are first observed RED and then GREEN under disabled mode.
- [ ] Exactly 31 unique current mutation route keys are centrally guarded.
- [ ] Every disabled response uses the stable 423 `WRITES_DISABLED` envelope.
- [ ] Read-only GET and POST operations remain available.
- [ ] Enabled mode preserves normal route validation and feature-policy behavior.
- [ ] Domain flags, schemas, operationIds and provider behavior are unchanged.
- [ ] Focused, runtime composition, contract, lint and build gates pass.
- [ ] Only the two owned files changed; one implementation commit exists; no push occurred.

## Reviewer Guidance

- Compare the exact route inventory against all registered mutation routes, especially every DApp prepare/send pair.
- Look for false positives that block `contracts/view` or DApp reads.
- Confirm callers cannot mutate the exported inventory and no alternate bypass path was introduced.
- Reject any implementation that relies only on domain feature flags or changes the stable error contract.

## Activity Log

- 2026-08-05T09:53:13Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-05T10:04:27Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review: centralized 31-route write guard with exact OpenAPI-backed completeness coverage; forced past unrelated dirty planning artifacts without modifying them
- 2026-08-05T10:05:24Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-05T10:22:08Z – user – shell_pid=82955 – Independent review passed: exact 31-route inventory, disabled/enabled/read-only behavior, deletion test, lint and build all verified
