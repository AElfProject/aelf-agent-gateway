---
affected_files: []
cycle_number: 8
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T17:22:57Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

# WP05 live preflight rejection

The exact-revision production candidate fails the approved T028 read-only preflight against the reviewed production Awaken endpoint.

1. `readEndpoint()` canonicalizes `AWAKEN_API_BASE_URL` with a trailing slash, while the pinned Awaken bundle appends `/api/...`. The effective request contains `//api/...`; the provider redirects or returns no pair, and the Gateway reports `DOMAIN_PROVIDER_UNAVAILABLE`. The same exact ELF/USDT query against the single-slash URL returns one current tDVV pair with bounded liquidity.
2. Add a mutation-sensitive production-composition test that passes the normalized configured endpoint through the real pinned bundle boundary. The test must fail before the fix and prove pair/quote requests use a canonical single path separator after the fix.
3. Preserve endpoint credential/query/fragment rejection and do not loosen provider payload or route identity validation.

WP06 must remain write-disabled until this owning-WP correction is implemented, reviewed, and approved.
