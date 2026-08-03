---
affected_files:
  - provider-worker/providers/domain-contract-planner.ts
  - tests/provider-contract/domain-worker-planner.test.ts
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/provider-contract/domain-worker-planner.test.ts
reviewed_at: 2026-08-03T19:32:12Z
reviewer_agent: codex-independent-reviewer
verdict: rejected
wp_id: WP07
---

## Findings

### P1: DAO proposal planner accepts arbitrary self-consistent ABI params

`DAO_PROPOSAL_CREATE` treats `params` as an arbitrary public object and forwards it after checking only a digest that is derived from the same object. A review probe changed the proposal params to `{ "arbitrary": "attacker-controlled" }`, rebuilt the provider snapshot and payload hash, and the production planner returned that object for `CreateProposal`.

Implement an exact parameter allowlist for `CreateTransferProposal`, `CreateProposal`, and `CreateVetoProposal`, including the bound inner target/method semantics. The worker planner must independently validate the decoded canonical fields rather than trusting self-consistency alone.

The committed mutation tests currently modify payload or snapshot without rebuilding metadata and `payloadHash`, so the metadata integrity check fires before planner exactness is exercised. Rebuild metadata/hash after each contract, method, params, and snapshot mutation for all 12 operations; retain the DAO arbitrary-params probe as a regression.

### P2: Reviewer profile metadata is stale

Before the next review handoff, set the WP reviewer profile metadata to `reviewer-renata` so the governance surface matches the actual reviewer role.

## Verified Evidence

- The other 11 operation families rejected self-consistent wrong-method or wrong-shape probes.
- Concrete app composition and static route registration are live.
- Worker capability fail-closed, crash matrix, journal, exact catalog 65, security boundary, NFT no-fill decoding, contract tests and secret scan passed.
- Existing full evidence: 902 passed, 7 skipped; real PostgreSQL gate 5 passed; coverage lines 86.20%, branches 80.01%.
