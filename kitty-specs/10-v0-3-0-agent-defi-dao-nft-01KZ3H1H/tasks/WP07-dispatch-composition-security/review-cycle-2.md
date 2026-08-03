---
affected_files:
  - path: provider-worker/providers/domain-contract-planner.ts
  - path: tests/provider-contract/domain-worker-planner.test.ts
cycle_number: 2
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/provider-contract/domain-worker-planner.test.ts tests/integration/dao-prepare-send.test.ts
reviewed_at: '2026-08-03T19:50:04Z'
reviewer_agent: codex-independent-reviewer
verdict: rejected
wp_id: WP07
review_artifact_override_at: "2026-08-03T20:10:05Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP07"
review_artifact_override_reason: "Independent cycle-3 review approved fa2ead4: 11/11 adversarial probes reject, worker binds five trusted DAO digests and canonical UpdateMetadataInput, observedAt window enforced; planner 91, integrated 117, full 933, security/contract/coverage/Postgres evidence green"
---

## Findings

### P1: CreateProposal inner protobuf remains syntactic rather than trusted

The outer arbitrary-params probe is fixed, but `CreateProposal` accepts any canonical `paramsBase64`. A self-consistent probe supplied attacker-controlled bytes, rebuilt the snapshot/metadata/payload hash, and intentionally left trusted inner digests stale; the worker still returned a signable plan.

Mirror the approved WP05 boundary in the worker: independently decode and canonicalize the supported `UpdateMetadataInput`, bind exact typed fields and DAO identity, and verify `innerParamsDigest`, `decodedTypedParamsDigest`, `packedInputDigest`, and `typedRequestDigest`. Canonical base64 syntax alone is not sufficient.

### P1: Active window is not bound to the provider observation

The worker validates only the active-window duration. A self-consistent proposal with snapshot observation in 2029 and `activeStartTime=1` was accepted. Enforce `activeStartTime >= providerSnapshot.observedAt` as WP05 already does, while preserving the existing duration and expiry checks.

### P2: Generic mutation matrix is not deletion-sensitive

The 48 generic mutation cases rebuild metadata and payload hash, but parameter mutations retain the stale simulation. Removing the new DAO validator still leaves an older digest mismatch that makes those tests pass. Update mutation helpers so payload and simulation are mutated coherently, then add committed probes for attacker-controlled inner bytes/stale trusted digests and a past active window. Verify the tests fail when the new worker checks are temporarily deleted.

## Verified Evidence

- Reviewer profile is correctly `reviewer-renata`.
- Original arbitrary outer params regression is closed.
- Focused planner/domain dispatch/DAO tests passed 108 cases; security 39 and secret scan passed.
- The fix commit remains within two WP07-owned files.
