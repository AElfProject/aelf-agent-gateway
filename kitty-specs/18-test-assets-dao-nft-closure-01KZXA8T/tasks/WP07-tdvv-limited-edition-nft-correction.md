---
work_package_id: WP07
title: tDVV limited-edition NFT correction
dependencies:
- WP05
requirement_refs:
- C-002
- C-003
- C-004
- C-006
- C-007
- C-009
- FR-008
- FR-009
- FR-010
- FR-011
- FR-012
- FR-014
- FR-017
- NFR-002
- NFR-003
- NFR-006
tracker_refs: []
planning_base_branch: codex/18-test-assets-dao-nft-closure
merge_target_branch: codex/18-test-assets-dao-nft-closure
branch_strategy: Planning artifacts for this mission were generated on codex/18-test-assets-dao-nft-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/18-test-assets-dao-nft-closure unless the human explicitly redirects the landing branch.
subtasks:
- T032
- T033
- T034
- T035
- T036
assignee: ''
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "92425"
review_status: acknowledged
history:
- timestamp: '2026-08-18T00:00:00Z'
  agent: codex
  action: Corrective prompt added after operator approved a tDVV collection and one 10,000-supply NFT item
agent_profile: reviewer-renata
authoritative_surface: src/domain/fixture-closure.ts
create_intent:
- src/domain/fixture-closure.ts
- src/schemas/nft-write.ts
- src/services/fixture-prepare-resolver.ts
- src/services/nft-write-service.ts
- src/adapters/production-fixture-readers.ts
- src/adapters/production-fixture-observer.ts
- scripts/fixture-plan-builder.ts
- tests/unit/fixture-closure-state.test.ts
- tests/unit/fixture-prepare-resolver.test.ts
- tests/unit/nft-seed-policy.test.ts
- tests/integration/nft-prepare-send.test.ts
- tests/integration/nft-seed-purchase.test.ts
- tests/integration/fixture-runtime-composition.test.ts
- tests/ops/fixture-readiness-runner.test.ts
- tests/ops/fixture-candidate-preflight.test.ts
- tests/failpoint/fixture-runner-crash-matrix.test.ts
execution_mode: code_change
owned_files:
- src/domain/fixture-closure.ts
- src/schemas/nft-write.ts
- src/services/fixture-prepare-resolver.ts
- src/services/nft-write-service.ts
- src/adapters/production-fixture-readers.ts
- src/adapters/production-fixture-observer.ts
- scripts/fixture-plan-builder.ts
- tests/unit/fixture-closure-state.test.ts
- tests/unit/fixture-prepare-resolver.test.ts
- tests/unit/nft-seed-policy.test.ts
- tests/integration/nft-prepare-send.test.ts
- tests/integration/nft-seed-purchase.test.ts
- tests/integration/fixture-runtime-composition.test.ts
- tests/ops/fixture-readiness-runner.test.ts
- tests/ops/fixture-candidate-preflight.test.ts
- tests/failpoint/fixture-runner-crash-matrix.test.ts
role: reviewer
tags:
- nft
- tdvv
- corrective
- live-readiness
---

# WP07: tDVV Limited-Edition NFT Correction

## Do This First: Load Agent Profile

Load `node-norris` for implementation. Read the approved WP03-WP05 review records and the WP06 T028 blocker before changing code. Start from the approved lane-e revision containing `cf6fc7b`; do not reuse stale lane-f.

## Objective

Correct the blocked Mission 18 NFT plan without rewriting approved WP history. Preserve the AELF Symbol Market NFT SEED quote/purchase prerequisite, execute NFT collection approval/create against the configured tDVV path, create one `NYXART-1` item with total supply `10000`, and keep listing, purchase, and return quantity independently fixed at `1`.

## Locked Decisions

- Collection symbol: `NYXART-0`, with existing `NYXARTA-0` fallback only if the first symbol is unavailable before prepare.
- Item symbol: same selected prefix with suffix `-1`.
- Collection supply: `1`; item total supply: `10000`; decimals: `0`.
- Listing, buy, and return quantity: `1` each.
- Listing price: `0.001 ELF`.
- NFT SEED quote/payment/purchase: AELF Symbol Market prerequisite.
- NFT collection approval/create, item, listing, buy, and return: tDVV.
- Seller and buyer addresses, owner binding, caps, LOCAL/no-Mobile policy, and exactly-once stop rules remain unchanged.

## T032: RED Acceptance Tests

Add failing tests before production changes that prove:

1. `NFT-COLLECTION-APPROVE` and `NFT-COLLECTION-CREATE` are tDVV steps while both NFT SEED steps remain AELF.
2. The reviewed plan contains separate `collectionSupply=1`, `itemSupply=10000`, and `tradeQuantity=1` fields; unknown or swapped values fail closed.
3. Item prepare uses `totalSupply=10000`; listing/buy/return payloads each use `quantity=1`.
4. Production confirmed-readback readiness succeeds with the used tDVV NFT contract set even when AELF eForest NFT contracts/endpoints are unavailable.
5. Collection prepare still requires matching confirmed AELF NFT SEED evidence and never accepts arbitrary/direct creation.

Record the exact RED failures. Tests must use inert providers and assert prepare/sign/send/broadcast counters stay zero.

## T033: tDVV Collection Execution

- Change only the closed Mission 18 collection step descriptors and prepare resolution to `chainId=tDVV` and `issueChainId=tDVV`.
- Update collection request normalization/policy to accept the mission collection on tDVV while preserving strict SEED evidence, symbol, supply, decimals, fee, owner, and idempotency validation.
- Select the configured tDVV eForest/MultiToken contracts for collection prerequisite and postcondition reads.
- Do not add a generic chain override, direct MultiToken shortcut, or fallback to AELF.

## T034: Supply And Trade Quantity Separation

- Replace the overloaded `itemQuantity` contract with `itemSupply` and `tradeQuantity` in the reviewed plan schema, parser, digest, builder, observers, readiness readers, and evidence projections.
- Bind item creation/postcondition to `itemSupply=10000`.
- Bind listing, listing readback, purchase, transfer, and ownership-delta checks to `tradeQuantity=1`.
- Preserve collection supply `1` and decimals `0`.
- Reject legacy or ambiguous shapes rather than silently defaulting.

## T035: Actual-Contract Readiness

- Make confirmed public readback require Token/DAO contracts and the NFT contract set used by the plan.
- The tDVV NFT lifecycle must not be blocked by missing/forbidden AELF eForest NFT contracts or descriptor endpoints.
- AELF Symbol Market Token lifecycle contracts remain required for NFT SEED quote/purchase.
- Preserve typed degraded errors, timeouts, traceability, and default-disabled write posture.

## T036: Verification

Run focused unit/integration/ops/failpoint/provider/security tests, typecheck, lint, build, provider runtime smoke, docs/catalog checks, dependency audit, secret scan, and the complete 22-gate release suite against an isolated temporary PostgreSQL instance. Delete or mutate each critical branch independently and prove the intended tests turn RED, then restore GREEN.

No test or command in WP07 may contact the normal Gateway on `127.0.0.1:8787`, alter its DB/worker/config, read wallet secrets, prepare an intent, create an approval, sign, send, or broadcast.

## Definition Of Done

- T032-T036 are complete with at least one implementation commit.
- Corrective behavior is independently reviewed and WP07 is approved.
- Full release gates pass with isolated PostgreSQL cleanup remaining zero.
- Fresh fixture planning reports AELF NFT SEED steps and tDVV collection/item/market steps exactly as locked.
- Preflight can proceed past the old AELF NFT endpoint blocker without weakening other readiness gates.
- Public/tracked artifacts contain no secret or private ledger material.

## Reviewer Guidance

Reject any change that moves NFT SEED purchase away from the reviewed AELF Symbol Market without a new operator decision; bases from stale lane-f; permits arbitrary collection chains; makes AELF NFT endpoints mandatory for tDVV execution; uses `10000` as listing/buy/return quantity; defaults legacy plan shapes; weakens confirmed SEED evidence; touches normal `8787`; or creates any live side effect.

## Activity Log

- 2026-08-18T00:00:00Z - codex - Corrective WP created after the operator confirmed a dedicated tDVV NFT collection and one item limited to 10,000 units.
- 2026-08-18T03:20:48Z – codex – shell_pid=92425 – Started implementation via action command
- 2026-08-18T04:20:33Z – codex – shell_pid=92425 – Implementation a0682d7; lane hygiene cleanup 456be9c; focused 324/324; full integration 664 passed/18 skipped; release verify 22/22 with GATEWAY_APPROVAL_PROVIDER=local on isolated PostgreSQL; post-cleanup mutable rows 0; secret scan and diff check passed; no 8787 or live write side effects.
- 2026-08-18T04:22:10Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-18T04:44:51Z – user – shell_pid=92425 – Moved to planned
- 2026-08-18T04:46:06Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-18T04:58:33Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Cycle 2 fix de2066f4 replaces the synthetic literal with real ProductionFixtureRuntimeSession counters on the observeConfirmedEffect path. Mutation RED: deliberate prepare counter increment failed with received=1 (exit 1); restored targeted 1/1 and focused 324/324 GREEN. Typecheck, lint, secret scan, and diff check passed. Production unchanged; exact a0682d7 release 22/22 evidence remains applicable.
- 2026-08-18T05:01:35Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-18T05:05:50Z – user – shell_pid=92425 – Review passed Cycle 2: de2066f4 replaces the synthetic literal with ProductionFixtureRuntimeSession counters exercised through FixtureGatewayBoundary.observeConfirmedEffect; mutation of the prepare counter turns the targeted test RED. Targeted 1/1 and focused 324/324 passed; typecheck, lint, secret scan, and diff checks passed. Shared lane-e ownership remains coordinated with WP05.
