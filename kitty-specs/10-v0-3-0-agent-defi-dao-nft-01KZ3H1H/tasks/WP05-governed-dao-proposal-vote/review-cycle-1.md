---
affected_files:
  - src/schemas/dao-write.ts
  - src/routes/dao-write.ts
  - src/services/dao-write-service.ts
  - tests/unit/dao-operation-policy.test.ts
  - tests/integration/dao-prepare-send.test.ts
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/dao-operation-policy.test.ts tests/integration/dao-prepare-send.test.ts
reviewed_at: 2026-08-03T11:59:22Z
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP05
---

## Findings

### P0: Proposal model is incompatible with the TomorrowDAO ABI

Model `CreateTransferProposal`, `CreateProposal`, and `CreateVetoProposal` as separate contract entrypoints with discriminated exact inputs. Distinguish the on-chain proposal type from the entrypoint, include the complete `ProposalBasicInfo` and `ExecuteTransaction` data where required, derive or policy-check each target according to its entrypoint, remove the unsupported generic `value`, and enforce signed `int64` upper bounds.

### P0: Vote context is synthetic and not owner-bound

Replace the `/proposal/my-info` shaped fixture contract with chain/provider-verifiable voting item, scheme, accepted token, decimal, voting window, `withoutLockToken`, owner balance, and exact allowance context. Bind every result to the Nyx-owned wallet address and requested chain/proposal/DAO; never treat the client-provided token as fact. Apply vote-mechanism-specific amount and allowance policy with `int64` bounds.

### P1: Approval summary hides chain effects

Return a typed approval summary containing every recipient, symbol, amount, memo/digest, target contract, method, proposal/vote field and expiry that can affect chain execution. Keep the digest for integrity, but do not use it as a substitute for human-readable approval content.

### P1: Send expiry is not bound to the hashed snapshot

Treat snapshot expiry as authoritative before first dispatch and require row, snapshot, payload, and summary expiry values to match exactly. Add tampered-expiry, boundary-time, terminal replay, cross-owner, accepted-token mismatch and non-echo provider contract tests.

## Scope Note

Production app registration, concrete provider composition, exact worker ABI planning and durable multi-instance dispatch evidence remain WP07 scope. WP05 must nevertheless expose a production-capable, owner-bound reader contract that WP07 can compose without synthetic values.
