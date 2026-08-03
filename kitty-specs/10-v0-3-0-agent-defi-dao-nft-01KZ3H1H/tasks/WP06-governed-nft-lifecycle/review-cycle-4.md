---
affected_files:
  - path: src/domain/nft-operation.ts
  - path: src/services/nft-write-service.ts
  - path: tests/provider-contract/nft-create-token-codec.test.ts
  - path: tests/integration/nft-prepare-send.test.ts
cycle_number: 4
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/domain-intent.test.ts tests/unit/nft-operation-policy.test.ts tests/integration/nft-prepare-send.test.ts tests/provider-contract/nft-create-token-codec.test.ts
reviewed_at: '2026-08-03T13:01:00Z'
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP06
review_artifact_override_at: "2026-08-03T18:06:16Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP06"
review_artifact_override_reason: "Independent review approved ac1344f: exact official eForest ABI/codec, SEED single-target invariant, migration parity and immutable bindings pass; targeted 26 plus one opt-in skip, diff check clean; production composition deferred to WP07 by contract"
---

## Findings

### P1: The real TokenAdapter ABI and codec gate is still missing

The pinned `@eforest-finance/agent-skills@0.4.3` implementation sends
`CreateToken` with an exact field set and constructs
`externalInfo.value.__ft_image_uri`. Current tests exercise the Gateway's own
exact-key validator and a mock sender, but do not call the pinned dry-run,
official descriptor or a real protobuf codec. They therefore cannot prove that
the approved payload is the payload the worker will encode and sign.

Add provider-contract or codec round-trip evidence that verifies the method,
all fields, field types and encoded output against the pinned source or official
descriptor. Align `externalInfo` with the authoritative source, or record
official ABI evidence for any intentional extension.

### P1: One confirmed SEED prerequisite can create multiple live targets

Prerequisite resolution checks status and field bindings but does not atomically
claim or consume the workflow. Different idempotency keys can reuse one
confirmed prerequisite and persist multiple live target intents before the
allowance is consumed.

Enforce an atomic, recoverable single-live-target rule for each prerequisite
workflow. Add concurrent different-key replay, expired confirmed prerequisite,
and safe re-prepare-after-target-expiry tests.

### P2: Production reachability remains assigned to WP07

The NFT routes and worker codec are not yet composed in production. This is an
explicit WP07 responsibility and must be verified there with real planner,
100-way exactly-once and production route reachability tests before mission
acceptance.

## Verified Evidence

- AELF execution chain and independent numeric `issueChainId`: passed.
- Exact SEED owner/spender/symbol/MultiToken contract bindings: passed.
- SQLite/Postgres constraints and migration path: passed.
- Collection send operation boundary and unchanged item flow: passed.
- Build, lint, worker build, contract, security and provider-contract gates passed.
- Full suite: 774 passed, 5 skipped.
- Coverage: statements 86.58%, branches 80.22%.
