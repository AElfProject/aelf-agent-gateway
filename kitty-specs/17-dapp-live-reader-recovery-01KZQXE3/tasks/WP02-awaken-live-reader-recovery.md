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
agent_profile: reviewer-renata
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
role: reviewer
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
- 2026-08-11T11:13:54Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T11:42:33Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 implementation feaf0e1 closes review-cycle-1 Findings 1-4. Finding 1: curated built runtime now owns both liquidity HTTP requests with skip=0/max=20 and requires an explicit validated LP GetBalance result, so RPC/reader failure remains DEFECT and only an upstream zero is typed zero. Finding 2: bounded pair results are scanned by chain, unordered exact token pair and fee; zero/multiple matches fail closed. Finding 3: runtime token metadata/balance/allowance shims reject missing/mismatched schema with no implicit 8/0 fallback, and invalid contract responses map to DOMAIN_PROVIDER_INVALID_RESPONSE. Finding 4: requested token0 exposure always invokes the exact token/spender view reader; missing composition fails closed, and built bundle -> adapter/service/route tests cover actual URLs, multi-item selection, metadata and LP failures. Out-of-map traceability: scripts/provider-skill-entrypoints/awaken.ts is required by Findings 1-2; scripts/build-provider-skills.mjs by Finding 3 before conversion; tests/integration/domain-read-routes.test.ts only completes the existing Finding 4 fixture. No WP01 provenance or WP06 composition surface changed; WP03 DAO hunks were not touched. Initial production-boundary RED: 7/13 failed. Mutation RED after implementation: reversed pair 1/1, removed quote call 1/1, page=100 1/1, metadata validator bypass 2/2, LP zero fallback 1/1, exposure omission 1/1; all restored. GREEN: focused 64/64; provider-contract 458 pass/1 skip; readiness 78/78; security 91/91 plus secret health 2 pass/6 skip; full 2091 pass/19 skip. Build, official provider runtime smoke, lint, typecheck, docs API, project dependency policy, secret scan, diff check and ruff diff-scoped no-Python exit 0. Serial coverage tests 2091 pass/19 skip at 87.23% statements, 82.41% branches, 92.19% functions, 87.82% lines; command exits 1 only for unchanged scripts/live-acceptance.ts per-file thresholds (94.69% lines below 95%, 85.9% branches below 90%). Raw pnpm audit reports three Vitest/Vite transitive high advisories (postcss/nanoid) plus existing lower findings while project audit:dependencies is policy-compliant. Charter code-review selector is absent; project Testing Standards and Quality Gates applied.
- 2026-08-11T11:54:09Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T12:06:53Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T12:31:14Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T13:07:35Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – 36a174f closes review-cycle-2 Findings 1-3: reviewed per-chain fee/factory config is wired through buildApp; pair scanning requires exact chain-qualified identity; both liquidity endpoints enforce a 131072-byte raw limit, fatal UTF-8 decoding, and the existing secret/depth/node/serialized-size guard before selection or projection. Current focused suite 38/38; full serial 2104 pass/19 skip; provider contract 471 pass/1 skip; readiness/composition 44/44; security 91/91; secret health 2 pass/6 skip. Build, lint, typecheck, official provider runtime smoke, Docs API 72, NyxID catalog 72, dependency policy, secret scan, and diff check exit 0. Coverage: 87.2% statements, 82.41% branches, 92.2% functions, 87.79% lines; coverage command exits 1 only for unchanged scripts/live-acceptance.ts thresholds (94.69% lines <95%, 85.9% branches <90%). Mutations: app factory binding 1/1 RED; chain-qualified matching 1/1 RED; raw structural guard 4/4 RED; raw byte ceiling 2/2 RED; direction normalization 1/1 RED; quote call 1/1 RED; all restored. ruff diff-scoped: no changed Python files, exit 0.
- 2026-08-11T13:09:02Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T13:18:15Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T13:32:07Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T14:03:28Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Ready for review at 7097ca3: propagated timeout signals through quote, pair, both liquidity HTTP reads, LP view, and wallet views; normalized quote base URL; production cancellation 5/5 GREEN and caller-deletion mutation 5/5 RED; WP02 31/31, provider 476 pass/1 skip, security 91/91, full serial 2110 pass/19 skip; build/runtime/lint/typecheck/docs/catalog/dependency/secret/diff gates pass; ruff no changed Python.
- 2026-08-11T14:10:51Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T14:26:22Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T14:39:42Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 5 ready at 0c495df, cherry-picked from WP04 test-only commit b0f2e56. Hardened the shared official contract-view caller cancellation proof with a 5s provider timeout and 100ms caller deadline; production code remains unchanged. Independent deletion mutation replaced AbortSignal.any([signal, input.signal]) with provider-only signal and made the shared test RED 1/1 with caller cancellation deadline exceeded; exact signal merge restored. GREEN: shared caller test 1/1, Awaken production caller cancellation 5/5, combined focused 33/33, provider-contract 476 pass/1 skip, full suite 2110 pass/19 skip, security 91/91 plus secret integration 2 pass/6 skip. Typecheck, lint, build, provider runtime, API docs, catalog, completion, dependency policy, secret scan and diff checks pass. Ruff planning-base diff-scoped: no changed Python files, exit 0. Charter code-review selector unavailable; project Testing Standards and Quality Gates applied.
- 2026-08-11T15:03:17Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
