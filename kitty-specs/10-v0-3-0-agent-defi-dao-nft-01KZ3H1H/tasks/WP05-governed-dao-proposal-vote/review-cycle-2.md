---
affected_files:
  - src/schemas/dao-write.ts
  - src/services/dao-write-service.ts
  - tests/unit/dao-operation-policy.test.ts
  - tests/integration/dao-prepare-send.test.ts
cycle_number: 2
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/dao-operation-policy.test.ts tests/integration/dao-prepare-send.test.ts
reviewed_at: 2026-08-03T12:31:56Z
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP05
---

## Findings

### P0: CreateProposal persists an object where the ABI requires bytes

`ExecuteTransaction.params` is protobuf `bytes`; the current nested object encodes to empty bytes. Keep the public request typed, but require a narrow trusted ABI codec dependency to pack the exact `UpdateMetadata` input and return a non-empty canonical base64 value plus digest. Persist that exact bytes value in the proposal contract input; clients must never submit arbitrary bytes.

### P1: Simulation still accepts an echo instead of proving packed ABI and Treasury

The trusted preparation seam must return the packed outer-input digest and a chain-derived execution target. Validate the result against chain, proposal contract, entrypoint, typed request digest, method and owner. `CreateTransferProposal` must not accept a client-declared Treasury as fact.

### P1: Transfer memo limit counts characters instead of UTF-8 bytes

Apply the contract 64-byte limit with `Buffer.byteLength`, including multibyte boundary tests.

### P2: Missing codec and concurrent-prepare evidence

Use an actual protobuf codec fixture for inner bytes and outer proposal input, verify decode round trips to the approved typed metadata, and add concurrent idempotent prepare plus mismatch coverage.

## Verified Prior Fixes

Discriminated entrypoints, proposal enum, signed-int64 amounts, approval-visible effects, owner-bound vote context/mechanism/token/window/allowance, expiry integrity, terminal replay and cross-owner isolation remain required and green.
