---
affected_files:
- path: tests/integration/fixture-runtime-composition.test.ts
  line_range: 265-309
cycle_number: 1
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: pnpm exec vitest run tests/integration/fixture-runtime-composition.test.ts
reviewed_at: '2026-08-18T04:44:51Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP07
---

Verdict: reject and return to planned.

**Issue 1 (Blocking - synthetic zero-side-effect assertion)**: `tests/integration/fixture-runtime-composition.test.ts:276` creates `sideEffects = { prepare: 0, sign: 0, send: 0, broadcast: 0 }`, but that object is never passed to `createProductionFixtureReaders`, `injectGateway`, a `FixtureGatewayBoundary`, or any provider/worker mock. The assertion at line 308 therefore proves only that an untouched local literal remains unchanged; it would still pass if the exercised production composition introduced a prepare, sign, send, or broadcast call. This fails WP07 T032 ("Tests must use inert providers and assert prepare/sign/send/broadcast counters stay zero") and the review prompt's Synthetic-fixture anti-pattern gate.

Replace the self-referential literal with counters connected to the actual exercised Gateway/provider/worker call paths. The test must fail when a write call is deliberately introduced into that path (or when the read-only guard is removed), then pass after restoration. It is acceptable to split confirmed-readback behavior and zero-write composition into separate tests, provided the zero-write test uses the real production composition with inert dependencies and observes all four counters.

All other reviewed WP07 behavior and checks passed: AELF NFT SEED steps remain on AELF; collection/item/list/buy/return are on tDVV; collection/item/trade quantities are separated as `1`/`10000`/`1`; legacy `itemQuantity` fails closed; confirmed readback no longer requires unused AELF general NFT contracts; authoritative `ManagerTokenCreated`, `FixedPriceNFTListed`, and `Sold` event handling is present. Focused tests passed 324/324, and typecheck, lint, secret scan, and diff checks passed.
