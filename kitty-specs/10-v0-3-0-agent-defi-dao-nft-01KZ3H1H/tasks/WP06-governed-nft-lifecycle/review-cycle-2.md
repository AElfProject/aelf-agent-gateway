---
affected_files:
  - src/schemas/nft-write.ts
  - src/services/nft-write-service.ts
  - tests/unit/nft-operation-policy.test.ts
  - tests/integration/nft-prepare-send.test.ts
cycle_number: 2
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/nft-operation-policy.test.ts tests/integration/nft-prepare-send.test.ts
reviewed_at: 2026-08-03T12:08:52Z
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP06
---

## Findings

### P1: NFT amounts exceed the contract signed int64 domain

Reject `totalSupply` and every listing, purchase, and transfer quantity above `9223372036854775807` using `BigInt`. Preserve exact acceptance of the upper boundary and add isolated overflow tests.

### P1: Persisted MultiToken CreateInput is not ABI exact

Keep the Gateway workflow payload separate from an immutable exact `CreateInput`. The execution input must include numeric chain ids (`AELF = 9992731`, `tDVV = 1866392`), NFT `decimals`, and the protobuf map envelope for external info, together with the already approved seed, owner, issuer, supply and burnability fields. Bind every exact field into the human approval summary and integrity tests so WP07 does not invent ABI data.

## Verified Cycle-1 Fixes

Seed/cost/fee policy, visible execution contracts, recursive metadata secret rejection, concurrency/idempotency/owner/prerequisite/terminal tests, and expiry binding all pass.
