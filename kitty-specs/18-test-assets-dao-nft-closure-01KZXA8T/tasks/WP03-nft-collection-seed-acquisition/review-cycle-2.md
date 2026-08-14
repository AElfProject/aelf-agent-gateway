---
affected_files: []
cycle_number: 2
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-14T06:12:08Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP03
---

**Issue 1 (P1) - The NFT SEED workflow is not wired into the production application composition.**

`src/app.ts:566` constructs `NftWriteService` without either `fixtureOperationConfig` or `seedReader`. Consequently, `NftWriteService.requireSeedReader()` at `src/services/nft-write-service.ts:2126` always rejects production requests with `NFT_SEED_QUOTE_DISABLED` / `NFT_SEED_WRITE_DISABLED`, even when the reviewed runtime flags and cap enable the workflow. The new public `NftSeedReader` class in `src/adapters/nft-seed-reader.ts:16` has zero production import or construction sites, which fails the mandatory Dead code checklist.

The HTTP coverage in `tests/integration/nft-seed-purchase.test.ts:132` constructs `NftWriteService` directly and injects a literal fake `seedReader`, so it cannot detect this production composition failure. This also fails the Synthetic-fixture checklist for the route/runtime availability behavior and leaves FR-008 through FR-013 unusable through the real Gateway application.

Required fix: compose the production NFT SEED reader from the eForest quote adapter and the public-chain evidence source, pass it together with `fixtureOperationConfig` into the application-owned `NftWriteService`, and add an application-level integration test that builds the real app composition. Prove both cases: enabled flags plus a positive exact cap reach the configured reader, while the default/disabled posture still fails closed. Keep live calls, signing, and broadcast at zero.

Anti-pattern verdict: Dead code **FAIL**; Synthetic-fixture test **FAIL**; Silent empty return **PASS**; FR coverage **FAIL** (production availability is not covered); Frozen surface **PASS**; Locked decision **PASS**; Shared-file ownership **PASS**; Production fragility **PASS**.
