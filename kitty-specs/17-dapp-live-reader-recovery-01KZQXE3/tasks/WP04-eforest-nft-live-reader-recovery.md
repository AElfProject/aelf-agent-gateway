---
work_package_id: WP04
title: eForest NFT live reader recovery
dependencies:
- WP01
requirement_refs:
- FR-004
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
- T007
- T008
history: []
agent_profile: reviewer-renata
execution_mode: code_change
authoritative_surface: src/adapters/eforest-runtime-sdk.ts
create_intent:
- tests/provider-contract/eforest-nft-live-reader-contract.test.ts
owned_files:
- src/adapters/eforest-adapter.ts
- src/adapters/eforest-runtime-sdk.ts
- src/services/nft-read-service.ts
- src/routes/nft-read.ts
- src/schemas/nft-read.ts
- tests/provider-contract/eforest-nft-live-reader-contract.test.ts
role: reviewer
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "36223"
---

# WP04: eForest NFT live reader recovery

## Objective

Return strict typed eForest collection, item, listing and quote projections plus chain-backed ownership/allowance facts needed by `NFT-01..05`.

## Tasks

### T007: Repair provider reads

Cover actual collection/item/detail/list wrappers, IDs/symbols, chain, listing status, seller, quantity, price decimals and expiry. Enforce exactly-one matches and bounded responses.

### T008: Bind rights and exposure

Expose enough safe facts for disposable symbol, owned collection/item, active listing, recipient, balance, allowance and current contract set. Keep each case distinct and never replace failed reads with static zeros.

## Verification

Run eForest/NFT provider-contract, route/service, readiness and security tests. Mutate owner/listing ID and delete quote/allowance reads to prove RED.

## Reviewer Guidance

Reject ambiguous fixtures, unchecked owner/seller identity, stale quote acceptance, generic false/zero objects or provider raw payloads.

## Activity Log

- 2026-08-11T10:17:33Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-11T10:52:25Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Implementation ebaaaaf. Focused 19/19; full 2097 pass, 19 skip; provider 460 pass, 1 skip; security 91/91. Typecheck, build, provider smoke, dependency policy, API docs, secret scan, diff check, and diff-scoped ruff passed. Quote and allowance deletion mutations each proved RED before restoration.
- 2026-08-11T10:58:26Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T11:10:34Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T11:14:16Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T11:18:36Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 started from review-cycle-1 rejection: enforce strict NFT identities and production-bound rights facts; use pinned plural collection contract; bound timeout to 15000ms and propagate AbortSignal. Scope remains the six WP04-owned files; WP06 live-acceptance composition is a downstream dependency.
- 2026-08-11T11:51:01Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 implementation 15cda24. Gates: focused plus route 42/42; provider 483 passed, 1 skipped; security 91/91; secret health 2 passed, 6 skipped; typecheck, lint, build, provider runtime smoke, API docs (72 operations), dependency policy, and git diff --check passed; diff-scoped ruff N/A (no Python files, exit 0). Full suite: 2114 passed, 19 skipped, 2 WP06-owned failures in tests/ops/live-acceptance-production-composition.test.ts because live-acceptance remains on the symbol-only/static readiness contract. Authorized living-contract scope exceptions: NFT hunks in tests/integration/domain-read-routes.test.ts, eForest hunks in tests/provider-contract/domain-read-providers.test.ts, and two eForest hunks in tests/security/domain-provider-boundary.test.ts; merge the integration overlap with WP02 by taking the union.
- 2026-08-11T11:52:30Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 implementation 15cda24 ready for review; WP06 owns the two remaining full-suite production-composition contract failures.
- 2026-08-11T11:58:10Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T12:07:57Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T12:11:19Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T12:37:09Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 3 acknowledges review-cycle-2: owner-scoped collection pages cannot prove global disposable-symbol availability. Implementation 2ea9b03 now reads exact tDVV MultiToken GetTokenInfo through the existing read-only invoker and configured RPC/contract identity; exact symbol is unavailable, explicit empty TokenInfo is available, and missing/mismatched/non-empty-empty/chain-drift/transport evidence fails closed. The availability query discriminator is string true so the real coerceTypes=false app reaches the chain read; other values return 400. RED: chain-backed focused 3 failed, 41 passed before implementation. GREEN: WP04 focused 44/44; related route/provider/security 97/97; provider 489 passed, 1 skipped; security 91/91; secret health 2 passed, 6 skipped; typecheck, lint, build, provider runtime smoke, API docs and catalog (72 operations), dependency policy, secret scan, and git diff --check passed; diff-scoped ruff N/A (no Python files, exit 0). Serial full suite: 2120 passed, 19 skipped, 2 WP06-owned failures in tests/ops/live-acceptance-production-composition.test.ts. Scope exception: src/app.ts only wires the existing read-only invoker and exact configured tDVV MultiToken/RPC contract without changing the WP05-owned chain adapter.
- 2026-08-11T12:37:33Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 3 implementation 2ea9b03 closes global NFT symbol availability with exact tDVV GetTokenInfo evidence; two remaining full-suite failures are WP06-owned.
- 2026-08-11T12:56:35Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T13:06:13Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T13:14:07Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T13:29:18Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – WP04 Cycle 4 commits ac1f7a1 (authorized cherry-pick of WP03 shared cancellation boundary 9d4fd3d only) and 52a9d11 (eForest caller plus default-app proof). EforestReadonlyViewInput/getCollectionAvailability now carries the executor AbortSignal through exact tDVV MultiToken GetTokenInfo; a hanging real ContractViewProvider observes abort while the public route returns sanitized 504 DOMAIN_PROVIDER_TIMEOUT. TDD: new production-bound test was 1/1 RED with signal undefined, then GREEN. Caller deletion mutation made both default-app signal/abort tests 2/2 RED; restored to 47/47 focused shared selection and 100/100 related route/provider/security selection. Gates: provider contract 490 pass/1 skip; security 91/91; secret health 2 pass/6 skip; official provider runtime/build, lint, typecheck, Docs API 72, NyxID catalog 72, dependency policy, secret scan, git diff check and ruff diff-scoped no-Python all exit 0. Serial full: 2122 pass/19 skip/2 known WP06-owned failures only in live-acceptance-production-composition (closed default outcomes and exact-14 path-only CLI); no WP04 failures. Charter code-review selector unavailable as in prior cycles.
- 2026-08-11T14:01:20Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T14:13:28Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T14:24:00Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 5 ready for review at b0f2e56: test-only hardening sets official provider timeout to 5000ms and enforces caller cancellation settle within 100ms; exact AbortSignal.any deletion mutation is RED at 162ms, restored GREEN; shared/eForest 47/47, related 53/53, provider 490 pass/1 skip, security 91/91, lint/typecheck/diff/ruff pass; full serial 2122 pass/19 skip with only the two previously recorded WP06 live-acceptance composition failures. Production behavior unchanged.
- 2026-08-11T14:49:40Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
