---
affected_files:
  - src/adapters/awaken-adapter.ts
  - src/services/awaken-write-service.ts
  - tests/provider-contract/domain-read-providers.test.ts
  - tests/integration/awaken-prepare-send.test.ts
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts tests/unit/awaken-swap-policy.test.ts tests/integration/awaken-prepare-send.test.ts
reviewed_at: 2026-08-03T11:38:00Z
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-03T11:53:52Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Independent cycle-2 review approved the exact fee normalization, quote TTL binding, expiry integrity checks, concurrent prepare idempotency, exact expired sender assertion and terminal retry behavior; targeted, full, contract and security gates pass"
---

## Findings

### P1: Official Awaken fee-rate units are not normalized

The pinned provider returns fractional fee rates such as `0.003`, while the adapter currently expects integer basis points such as `30`. Normalize the provider value to integer bps at the WP03 anti-corruption boundary and add provider-contract coverage using the official shape.

### P2: Quote lifetime is extended by later provider reads

Capture `observedAt` immediately after quote retrieval and derive expiry from that timestamp. Pair and allowance reads must consume the quote TTL rather than extend it. Reject a quote that expires before persistence.

### P2: Send does not explicitly bind all persisted expiry values

Before first dispatch, verify `intent.expiresAt`, provider snapshot `expiresAt`, and target payload `deadline` are identical and unexpired. Keep terminal retry behavior idempotent after expiry.

### P2: Missing concurrency and expiry-dispatch assertions

Add concurrent prepare coverage and assert against the exact sender used by the expired-send test. The 100-send and real durable-dispatch matrix remains WP07 scope.

## Scope Notes

Runtime registration, domain contract planning, worker signing and durable dispatch are intentionally owned by WP07. As with the approved WP03 boundary, their absence from this lane is not a WP04 defect; WP07 cannot be accepted until these paths are production-reachable.

## Verification Snapshot

- Targeted WP04 tests: 7/7 passed.
- Contract tests: 31/31 passed.
- Main-thread full suite: 757/757 passed, 5 skipped.
- Security tests: 34/34 passed; secret scan found no forbidden material.
- Coverage: lines 86.28%, branches 80.11%, functions 92.87%, statements 86.24%.
