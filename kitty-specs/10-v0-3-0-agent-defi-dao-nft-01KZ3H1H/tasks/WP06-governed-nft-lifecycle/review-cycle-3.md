---
affected_files:
  - src/domain/nft-operation.ts
  - src/db/schema.ts
  - src/db/migrate.ts
  - src/schemas/nft-write.ts
  - src/services/nft-write-service.ts
  - tests/unit/domain-intent.test.ts
  - tests/unit/nft-operation-policy.test.ts
  - tests/integration/nft-prepare-send.test.ts
cycle_number: 3
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/domain-intent.test.ts tests/unit/nft-operation-policy.test.ts tests/integration/nft-prepare-send.test.ts
reviewed_at: 2026-08-03T12:26:00Z
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP06
---

## Finding

### P1: Collection creation mixes MultiToken Create with TokenAdapter CreateToken

The deployed MultiToken `CreateInput` silently discards `seedSymbol`. Collection creation must instead use the configured main-chain TokenAdapter `CreateToken` ABI. Add an exact `NFT_COLLECTION_CREATE_APPROVE` prerequisite for SEED allowance on the main-chain MultiToken contract, then create through TokenAdapter only after the prerequisite is confirmed or exact allowance already exists.

Make execution chain and issue chain explicit: the TokenAdapter transaction executes on `AELF`, while `issueChainId` may be `AELF` or `tDVV`. Bind the numeric target chain id, exact SEED spender/amount, owner, issuer, total supply, decimals, external info, fee policy and workflow relationship. Collection and item creation must use different exact ABIs and contracts.

Add codec/provider-contract evidence against the deployed or official descriptor so unknown fields cannot be silently accepted by fixtures.

## Verified Prior Fixes

Signed-int64 amount bounds, numeric chain ids, item MultiToken CreateInput, metadata envelope/digest/secret rejection, visible execution contracts, expiry integrity, idempotency, owner/prerequisite binding, and terminal replay remain green.
