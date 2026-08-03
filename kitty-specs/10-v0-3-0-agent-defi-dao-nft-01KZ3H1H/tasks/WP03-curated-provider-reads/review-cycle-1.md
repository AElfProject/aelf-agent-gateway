---
affected_files:
  - src/adapters/awaken-adapter.ts
  - src/adapters/domain-provider-types.ts
  - tests/provider-contract/domain-read-providers.test.ts
cycle_number: 1
mission_slug: 10-v0-3-0-agent-defi-dao-nft-01KZ3H1H
reproduction_command: pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts
reviewed_at: 2026-08-03T11:18:00Z
reviewer_agent: codex
verdict: rejected
wp_id: WP03
review_artifact_override_at: "2026-08-03T11:19:23Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP03"
review_artifact_override_reason: "Review cycle 2 passed after 50b9f09: request-bound Awaken quote/pair validation, malformed top-level response classification, 750 tests, security, lint, and 80.11% branch coverage all pass"
---

## Findings

### P1: Awaken responses are not bound to the curated request

`AwakenAdapter.getQuote` accepts a provider `amountIn` that differs from the requested exact input, and `getPair` accepts token symbols unrelated to `token0`/`token1`. A stale or faulty provider response can therefore be presented as the answer to another request and later become unsafe input for WP04. Add RED tests for mismatched amount and pair symbols, then fail with `MALFORMED_RESPONSE` before returning the normalized DTO. Also validate basic route distribution consistency needed to identify the requested input/output path.

### P1: Top-level non-JSON provider output is misclassified as availability failure

`JSON.stringify(undefined)` returns `undefined`; `assertSafeProviderPayload` then calls `Buffer.byteLength` with it. The resulting `TypeError` is wrapped as `UNAVAILABLE`, producing retriable HTTP 503 instead of the stable non-retriable 502 invalid-response contract. Explicitly reject a non-string serialization as `MALFORMED_RESPONSE` and cover it with a provider-contract test.

## Anti-Pattern Checklist

1. Dead code: N/A for production registration because WP03 explicitly forbids modifying `app.ts`; WP07 owns composition. Internal route-to-service-to-adapter call paths are live and tested.
2. Synthetic-fixture test: PASS; black-box route and adapter tests invoke production implementation paths.
3. Silent empty return: PASS; optional `undefined` returns are typed absence paths, not swallowed failures.
4. FR coverage: FAIL until the request-binding defects above are covered and fixed.
5. Frozen surface: PASS; only WP03-owned files changed.
6. Locked decision: PASS; no generic provider dispatcher, raw args, signer, or private-key surface is exposed.
7. Shared-file ownership: PASS; no shared mission file is modified by implementation commit `4706027`.
8. Production fragility: FAIL for the accidental `TypeError` classification described above; other fail-loud paths are bounded validation or explicit provider degradation.
