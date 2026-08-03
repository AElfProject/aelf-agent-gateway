---
affected_files:
  - src/schemas/nft-write.ts
  - src/services/nft-write-service.ts
  - tests/unit/nft-operation-policy.test.ts
  - tests/integration/nft-prepare-send.test.ts
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/nft-operation-policy.test.ts tests/integration/nft-prepare-send.test.ts
reviewed_at: 2026-08-03T11:55:22Z
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP06
---

## Findings

### P1: Collection intent omits the executable seed and cost contract

Add the official `seedSymbol` requirement and immutable typed cost/fee fields with policy checks. Bind `metadataDigest` in the exact create payload so WP07 can construct the contract call without inventing data.

### P1: Approval summaries omit execution contracts

Show and bind the MultiToken contract for create/transfer, marketplace contract for list/buy, and token contract plus spender for allowance prerequisites. A worker contract plan must not introduce a contract absent from the approved summary.

### P1: NFT metadata accepts secret-looking values

Run the established recursive secret-material detector before metadata enters the intent, persistence, audit, or chain payload. Reject bearer-like, credential-like, mnemonic-like, private-key-like, and high-entropy secret values.

### P2: Critical black-box negative paths are incomplete

Add isolated decimal/cap/overflow tests, idempotency mismatch and concurrent prepare, cross-owner send, prerequisite binding mismatches, terminal-state replay, and an expiry test that asserts the exact expired sender is never called.

## Scope Note

Production route registration, exact worker planning, durable dispatch and multi-instance crash/concurrency evidence remain WP07 scope.
