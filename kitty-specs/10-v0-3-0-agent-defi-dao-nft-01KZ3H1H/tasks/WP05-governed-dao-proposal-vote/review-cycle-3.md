---
affected_files:
  - path: src/services/dao-write-service.ts
  - path: tests/integration/dao-prepare-send.test.ts
cycle_number: 3
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/dao-operation-policy.test.ts tests/integration/dao-prepare-send.test.ts
reviewed_at: '2026-08-03T12:57:37Z'
reviewer_agent: codex-reviewer
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-03T13:14:02Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Independent cycle-4 review approved decoded outer protobuf binding and deterministic concurrent prepare; targeted 25, build, contract 31, security 34, secret scan and repeated concurrency pass."
---

## Findings

### P1: Packed outer protobuf is not bound to the approved typed contract input

`validatePreparedProposal` proves only that `packedInputBase64` and
`packedInputDigest` are mutually consistent. It validates `contractInput`
separately, but never decodes the outer protobuf and proves that its
`proposalBasicInfo`, `proposalType`, transaction target/method/params and token
equal the approved typed input.

A review probe changed packed `CreateProposalInput.proposalType` from `1` to
`2`, re-encoded the message and recomputed `packedInputDigest`. Prepare still
returned 200 while the approval summary continued to show GOVERNANCE/type 1.

Extend the trusted codec with outer decoding/verification and compare every
decoded outer field with the approved contract input. Add a negative test that
mutates an outer field and recomputes both base64 and digest; prepare must fail
with `DOMAIN_PROVIDER_INVALID_RESPONSE`.

### P2: The eight-way idempotency regression does not assert identical responses

The concurrent prepare test checks 200 responses and one `prepareId`, but does
not compare the complete eight response bodies. A temporary equality probe
passes on the current implementation. Add that assertion to the committed test
so provider digest, summary, approval ID/URL and expiry cannot drift while the
prepare ID remains the same.

## Verified Evidence

- Targeted tests: 24 passed.
- Reverting commit 9d31169 production changes caused 15 targeted failures.
- Build, lint, contract, security and full tests passed.
- Full suite: 774 passed, 5 skipped.
- UTF-8 memo bounds, client-echo Treasury removal, expiry integrity and
  prepareId-only send remain green.
