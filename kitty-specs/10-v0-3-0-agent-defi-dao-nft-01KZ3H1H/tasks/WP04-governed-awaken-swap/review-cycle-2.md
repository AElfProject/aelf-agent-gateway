---
affected_files:
  - src/domain/awaken-swap.ts
  - src/services/awaken-write-service.ts
  - tests/unit/awaken-swap-policy.test.ts
  - tests/integration/awaken-prepare-send.test.ts
cycle_number: 2
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/unit/awaken-swap-policy.test.ts tests/integration/awaken-prepare-send.test.ts
reviewed_at: 2026-08-03T12:13:33Z
reviewer_agent: codex-wp07-preflight
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-03T12:34:07Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Independent cycle-3 review approved 17dbeb9 after exact ABI inputs, atomic precision/int64 bounds and send integrity; tDVV descriptor packInput plus targeted 18, full 760, contract and security gates pass"
---

## Finding

### P0: Approved Awaken payload cannot deterministically produce the real swap ABI

The current intent persists human decimal amounts and a flattened route only. The pinned SDK executes `SwapExactTokensForTokens` with raw atomic per-distribution amounts, exact output minimum, recipient, protobuf deadline, channel, fee rates, and `labsFeeRate`; its allowance call also needs an atomic amount. WP07 must not infer unapproved ABI data.

Persist an immutable exact `Approve` or `SwapExactTokensForTokens` contract input at prepare time. Derive raw amounts exactly from pair token decimals with `BigInt`, enforce signed `int64` bounds, bind path/recipient/deadline/channel/fee rates/labs fee and both contracts, and expose the economically relevant fields in the approval summary. Add tamper and decimal-boundary tests that prove WP07 can only forward the approved exact input.

## Previously Verified

Official fee-rate normalization, quote TTL consumption, idempotent concurrent prepare, expiry binding, expired zero-dispatch, terminal replay, and exact allowance prerequisite behavior remain required.
