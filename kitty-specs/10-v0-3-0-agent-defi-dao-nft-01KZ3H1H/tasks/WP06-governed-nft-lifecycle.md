---
work_package_id: WP06
title: Governed NFT Lifecycle
dependencies:
- WP02
- WP03
requirement_refs:
- FR-010
- FR-011
- FR-013
- FR-015
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T026
- T027
- T028
- T029
- T030
agent: "codex:codex-auto-review:reviewer-renata:reviewer"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/services/nft-write-service.ts
create_intent:
  - src/domain/nft-operation.ts
  - src/db/schema.ts
  - src/db/migrate.ts
  - src/db/repositories/tx-intent-repository.ts
  - src/adapters/eforest-adapter.ts
  - src/schemas/nft-write.ts
  - src/routes/nft-write.ts
  - src/services/nft-write-service.ts
  - tests/unit/domain-intent.test.ts
  - tests/unit/nft-operation-policy.test.ts
  - tests/integration/nft-prepare-send.test.ts
  - tests/provider-contract/nft-create-token-codec.test.ts
execution_mode: code_change
owned_files:
- src/domain/nft-operation.ts
- src/db/schema.ts
- src/db/migrate.ts
- src/db/repositories/tx-intent-repository.ts
- src/adapters/eforest-adapter.ts
- src/schemas/nft-write.ts
- src/routes/nft-write.ts
- src/services/nft-write-service.ts
- tests/unit/domain-intent.test.ts
- tests/unit/nft-operation-policy.test.ts
- tests/integration/nft-prepare-send.test.ts
- tests/provider-contract/nft-create-token-codec.test.ts
role: implementer
tags:
- nft
- eforest
- market
shell_pid: "80051"
---

## Objective

Add typed collection/item creation, listing, purchase and transfer prepare/send with bounded metadata, value and recipient semantics.

## Required Work

- Write RED tests for symbol/supply/metadata/royalty, decimal payment, quantity, recipient, listing expiry and owner isolation.
- Create collection intents execute main-chain TokenAdapter `CreateToken` after an exact SEED allowance prerequisite; item intents bind MultiToken `Create` directly.
- Keep execution chain and issue chain separate and bind both with owner/issuer, supply and metadata digest.
- Listing binds ABI-exact atomic quantity, unit price and explicit protobuf timestamps/duration; add an exact `NFT_LIST_APPROVE` prerequisite for market transfer allowance when required.
- Purchase binds seller, listing start timestamp, NFT/payment decimals and an ABI-exact single-element `BatchBuyNow` input. Public buy is restricted to `quantity=1` and NFT `decimals=0`; payment approval uses absolute allowance `GetTotalOfferAmount + purchaseAtomic` for the same-chain market spender.
- Transfer binds exact recipient and quantity. No offer/deal/bid/batch/generic action enters schemas.

## Validation

```bash
pnpm test -- tests/unit/nft-operation-policy.test.ts tests/integration/nft-prepare-send.test.ts
pnpm test:contract
pnpm test:security
```

## Definition of Done

All five NFT write families create immutable typed intents; purchase prerequisite is explicit; no JS-number precision path or generic eForest dispatcher is exposed; one implementation commit exists.

## Activity Log

- 2026-08-03T11:30:44Z – codex – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T11:46:09Z – codex – shell_pid=80051 – Ready for review: governed typed NFT collection/item create, listing, purchase allowance prerequisite, buy and transfer prepare/send; build, lint, contract, security, full 757-test and coverage gates pass; ruff diff-scoped check: no Python files, exit 0
- 2026-08-03T11:47:00Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T11:55:41Z – user – shell_pid=80051 – Independent review found missing seed/cost binding, approval contract visibility, metadata secret rejection and black-box negative-path coverage
- 2026-08-03T11:55:46Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T12:04:49Z – codex – shell_pid=80051 – Review fixes commit 9d18b1d: seed/cost and exact Create input, execution-contract summaries, metadata secret rejection, expiry binding, owner/prerequisite/concurrency/terminal tests; targeted 14, full 764, contract 31, security 34 and coverage pass
- 2026-08-03T12:04:51Z – codex-reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T12:09:20Z – user – shell_pid=80051 – Cycle-2 review requires signed-int64 quantity bounds and ABI-exact MultiToken CreateInput
- 2026-08-03T12:09:22Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T12:17:28Z – codex – shell_pid=80051 – Cycle-2 fixes commit 467bee6: signed-int64 bounds and ABI-exact CreateInput with numeric chain, decimals and map envelope; targeted 17, full 767, contract/security/coverage pass
- 2026-08-03T12:17:29Z – codex-reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T12:27:17Z – user – shell_pid=80051 – Cycle-3 selected main-chain TokenAdapter CreateToken with explicit SEED allowance prerequisite; MultiToken Create remains item-only
- 2026-08-03T12:29:38Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T12:50:16Z – codex – shell_pid=80051 – Implementation commit 26ae524 routes collection creation through exact TokenAdapter CreateToken with bound SEED approval prerequisite.
- 2026-08-03T12:50:18Z – codex – shell_pid=80051 – Started review via action command
- 2026-08-03T12:59:33Z – codex – shell_pid=80051 – Moved to planned
- 2026-08-03T12:59:36Z – codex – shell_pid=80051 – Started implementation via action command
- 2026-08-03T17:53:06Z – codex – shell_pid=80051 – Cycle-4 fixes ac1344f: exact official eForest ABIs, NFT_LIST_APPROVE, atomic single-target workflow recovery; targeted 37, full 783, live descriptors, contract/security/coverage/secret gates pass
- 2026-08-03T17:53:08Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T18:06:17Z – user – shell_pid=80051 – Independent review approved ac1344f: exact official eForest ABI/codec, SEED single-target invariant, migration parity and immutable bindings pass; targeted 26 plus one opt-in skip, diff check clean; production composition deferred to WP07 by contract
