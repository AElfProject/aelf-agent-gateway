---
affected_files: []
cycle_number: 4
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-14T14:29:01Z'
reviewer_agent: codex:gpt-5.6-sol:implementer-ivan:orchestrator
verdict: rejected
wp_id: WP03
---

# WP03 post-approval production NFT quote feedback

Mission 18's read-only production preflight disproved the request/response assumptions in the NFT SEED quote adapter. Fix this in WP03; do not work around it in WP05 or WP06.

## P1 - NFT search requires a base symbol, not the collection identity

The production eForest Symbol Market frontend navigates an NFT search with the base query and sends `{ symbol: query, tokenType: "NFT" }`. For the fixed Mission 18 fallbacks:

- request `NYXART` + `NFT` returns the full collection symbol `NYXART-0`;
- request `NYXARTA` + `NFT` returns the full collection symbol `NYXARTA-0`.

Sending `NYXART-0` or `NYXARTA-0` to `GET /api/app/seed/search-symbol-info` returns an HTTP 200 business envelope with `code=50000` and `data=null`. The current adapter therefore binds the collection identity to the wrong provider request field.

Remediation:

- For the fixed, reviewed NFT fallback set only, derive the provider search symbol by removing exactly the terminal `-0`; do not introduce general suffix stripping or expand the fallback set.
- Keep the immutable requested collection identity as `NYXART-0`/`NYXARTA-0` and require the returned provider symbol to match it exactly.
- Require the returned `tokenType` to be `NFT`; never fall back to FT and never reuse an FT quote.
- Add real-shape provider contract tests proving the request base symbol and response full-symbol binding. Deleting normalization or returned-symbol validation must fail independently.

## P1 - Production `expireTime` is not a quote expiry

The production response contains numeric `expireTime` and does not contain `expiresAt`. The official frontend treats `expireTime` as the created SEED lifetime (approximately one year), not as a quote validity deadline. The current adapter requires provider `expiresAt`, so it rejects an otherwise valid production NFT quote; mapping `expireTime` directly to quote expiry would create a false freshness guarantee.

Remediation:

- Preserve `expireTime` only as sanitized provider metadata if the public contract needs it; do not label it quote `expiresAt`.
- Bind quote freshness to the existing configured short local quote TTL and require an execution-time re-quote with exact symbol/type/price/contract-set equality before prepare.
- Keep the immutable quote digest bound to the normalized NFT quote and the local `quotedAt`/`expiresAt` window.
- Add deterministic-clock tests for fresh/stale local TTL, re-quote drift, numeric production fields, malformed envelopes, and no raw provider response leakage.

## Required verification

- Focused provider/route/workflow tests and deletion/mutation evidence for both defects.
- Full repository tests, coverage, typecheck, lint, build, worker build, docs/catalog/security/secret/dependency/exact-14/exact-77 gates, and the 22-gate release contract where applicable.
- No prepare, approval, sign, send, broadcast, or WP06 evidence mutation.

