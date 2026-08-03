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
agent: ''
history: []
agent_profile: implementer-ivan
authoritative_surface: src/services/nft-write-service.ts
create_intent:
  - src/schemas/nft-write.ts
  - src/routes/nft-write.ts
  - src/services/nft-write-service.ts
  - tests/unit/nft-operation-policy.test.ts
  - tests/integration/nft-prepare-send.test.ts
execution_mode: code_change
owned_files:
- src/schemas/nft-write.ts
- src/routes/nft-write.ts
- src/services/nft-write-service.ts
- tests/unit/nft-operation-policy.test.ts
- tests/integration/nft-prepare-send.test.ts
role: implementer
tags:
- nft
- eforest
- market
---

## Objective

Add typed collection/item creation, listing, purchase and transfer prepare/send with bounded metadata, value and recipient semantics.

## Required Work

- Write RED tests for symbol/supply/metadata/royalty, decimal payment, quantity, recipient, listing expiry and owner isolation.
- Create collection/item intents bind multitoken contract, issue chain, owner/issuer, supply and metadata digest.
- Listing binds NFT identity, quantity, payment symbol/amount and duration.
- Purchase checks listing/price/payment and uses an explicit provider-scoped allowance prerequisite when needed.
- Transfer binds exact recipient and quantity. No offer/deal/bid/batch/generic action enters schemas.

## Validation

```bash
pnpm test -- tests/unit/nft-operation-policy.test.ts tests/integration/nft-prepare-send.test.ts
pnpm test:contract
pnpm test:security
```

## Definition of Done

All five NFT write families create immutable typed intents; purchase prerequisite is explicit; no JS-number precision path or generic eForest dispatcher is exposed; one implementation commit exists.
