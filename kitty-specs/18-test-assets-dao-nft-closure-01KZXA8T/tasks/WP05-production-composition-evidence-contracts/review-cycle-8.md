---
affected_files: []
cycle_number: 8
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T17:22:57Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-17T16:58:31Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Review passed: Cycle 19 cf6fc7b supersedes the rejected Cycle 18 artifact by closing the atomic-price production-route mismatch and binding readiness to a unique on-chain listing plus independent NFT/payment TokenInfo decimals; write execution remains fail-closed. Reviewer gates passed 243/243 tests, typecheck, lint, secret scan, and diff check; exact-revision evidence records full 2651 passed/19 skipped, coverage 87.15% lines/81.49% branches, release 22/22, cleanup zero, and mutation RED/GREEN. Anti-pattern checklist 1-8 PASS; no 8787, WP06, wallet, prepare, sign, send, or broadcast activity. Non-blocking: section:code-review-checklist is absent, so the prompt-inline checklist was applied."
---

# WP05 live preflight rejection

The exact-revision production candidate fails the approved T028 read-only preflight against the reviewed production Awaken endpoint.

1. `readEndpoint()` canonicalizes `AWAKEN_API_BASE_URL` with a trailing slash, while the pinned Awaken bundle appends `/api/...`. The effective request contains `//api/...`; the provider redirects or returns no pair, and the Gateway reports `DOMAIN_PROVIDER_UNAVAILABLE`. The same exact ELF/USDT query against the single-slash URL returns one current tDVV pair with bounded liquidity.
2. Add a mutation-sensitive production-composition test that passes the normalized configured endpoint through the real pinned bundle boundary. The test must fail before the fix and prove pair/quote requests use a canonical single path separator after the fix.
3. Preserve endpoint credential/query/fragment rejection and do not loosen provider payload or route identity validation.

WP06 must remain write-disabled until this owning-WP correction is implemented, reviewed, and approved.
