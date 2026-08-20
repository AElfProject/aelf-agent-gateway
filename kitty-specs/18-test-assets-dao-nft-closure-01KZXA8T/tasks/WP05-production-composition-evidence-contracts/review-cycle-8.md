---
affected_files: []
cycle_number: 8
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-17T15:49:14Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-20T11:18:30Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Review passed: Cycle 20 exact commit 4fdeb133 independently binds fresh NFT SEED issuedQuote priceRaw separately from trade price and owner-only exact-18 fee facts across readiness and exposure before prepare; runId, stepId, chainId, requestDigest, contractSetHash, reserve, validity, proof-kind, ZERO_FEE, int64, live-entry reachability, docs, and zero-side-effect contracts passed. Full 2679 passed and 19 skipped; focused 172 of 172, security 22 of 22, static, provider, docs, catalog, secret, dependency, diff, and three mutation RED-GREEN gates passed. Anti-pattern checklist 1-8 PASS. Historical review-cycle-8 was already superseded by the recorded 895a4ed1 arbiter approval and is not a Cycle 20 rejection. Shared lane and out-of-map adapter, config, and adjacent test surfaces are explicitly coordinated by the implementation rationale and this approval; exact-14, WP06, live scripts, network, wallet, 8787, prepare, sign, send, and broadcast were untouched."
---

# WP05 Cycle 18 Review - Changes Requested

## P1 - The shipped eForest route cannot supply the listing facts assumed by the new reader

The catalog/resolver/runner changes correctly stop treating the `NFT-LIST`
event as if it emitted a `publicId`, and they bind `NFT-BUY` to the durable
listing ID resolved for `NFT-BUY-APPROVE`. The remaining production boundary is
not compatible with that reader, however.

`EforestRuntimeSdk.normalizeListing()` accepts only an integer provider price
and returns it unchanged (`src/adapters/eforest-runtime-sdk.ts:247-253`). For
the reviewed `0.001 ELF` listing that value is atomic `"100000"`. The new
`readNftPurchaseListingFacts()` instead treats `/market.price` as display
`"0.001"`, applies `decimalToRaw(price, 8)`, and also requires the original text
to equal `"0.001"` (`src/adapters/production-fixture-readers.ts:559-602`). The
real `EforestRuntimeSdk -> EforestAdapter -> NftReadService -> /market` path
therefore reports the valid atomic price as drift; only the test's invented
normalized response can become READY.

The same production mapper silently invents missing authority facts:

- `nftDecimals` defaults to `0`;
- `paymentDecimals` defaults to purchase-token decimals or `8`;
- `status` defaults to `ACTIVE`.

Those fallbacks are at `src/adapters/eforest-runtime-sdk.ts:251-253`.
`EforestMarketDetail` still declares start/decimals/expiry optional
(`src/adapters/eforest-adapter.ts:138-150`), and the response schema does not
require start, expiry, or either decimals field
(`src/schemas/nft-read.ts:85-100`). Consequently Cycle 18 can either reject a
valid real listing because of the price-unit mismatch or accept fabricated
`0/8/ACTIVE` values as fresh exact provider evidence. Both violate FR-014,
FR-017, the runner contract's fresh-listing gate, and the explicit no-constant-
fallback requirement.

The new integration and runner tests mock `injectGateway()` with an already
normalized `{ price: "0.001", nftDecimals: 0, paymentDecimals: 8,
status: "ACTIVE" }` object. They never invoke the shipped provider adapter or
Fastify `/market` route, so they cannot detect this contract mismatch.

### Required correction

1. Define one unambiguous price-unit contract at the production adapter
   boundary. Prefer an explicit `priceRaw` field and compare it directly with
   `plan.assets.nft.priceRaw`, or convert raw to display exactly once before the
   reader. Do not interpret atomic `"100000"` as a display decimal and scale it
   a second time.
2. Remove the `0`, `8`, and `ACTIVE` fallbacks for fixture execution. Missing
   decimals/status must fail closed, or the values must come from an independent
   verified on-chain token/listing source. Make the execution-required response
   fields required in the TypeScript contract and route schema.
3. Add a production-route regression that drives a raw eForest listing through
   `EforestRuntimeSdk -> EforestAdapter -> NftReadService/buildApp -> /market ->
   createProductionFixtureReaders`. A real atomic `price="100000"` with explicit
   decimals/status must reach READY with the provider listing ID; missing or
   mismatched decimals/status must stop before prepare with
   `prepare/sign/send/broadcast = 0`. Reader-only `injectGateway` fixtures are
   insufficient. Deleting the adapter unit conversion/required-field guard must
   turn this test RED.

## Verification

- Exact implementation reviewed: `9553f184ac015decc5f5733834c07590d94056c8`;
  later commits are coordination/status merges only.
- Targeted integration/runner/resolver suites: 3 files, 184/184 passed.
- `pnpm typecheck`, `pnpm lint`, `pnpm secret:scan`, and `git diff --check`
  passed.
- Independent deletion mutation removed the provider comparison from
  `listingMatches`: targeted listing suites turned RED with 10 failures / 15
  passes. Restoration returned 25/25 passes and the lane tracked diff is empty.
- A no-network production-adapter diagnostic using an atomic `price="100000"`
  and omitting decimals/status returned
  `price="100000", nftDecimals=0, paymentDecimals=8, status="ACTIVE"`, proving
  both the unit mismatch and fabricated defaults.
- Revision-bound handoff evidence for `9553f18` was verified from the Cycle 18
  activity event: full 2640 passed / 19 skipped, coverage 87.13% lines / 81.48%
  branches, and isolated PostgreSQL `verify:release` 22/22 with cleanup counts
  zero. Release was not rerun because the blocker is deterministic and the
  exact-revision evidence is complete.
- Non-blocking governance warning: `section:code-review-checklist` is absent;
  the prompt-inline checklist was applied.

## Anti-pattern checklist

1. Dead code: PASS. The new listing-composite helper has production callers in
   both readiness and confirmed observation.
2. Synthetic-fixture test: FAIL. Cycle 18 listing tests bypass the shipped
   provider normalization and route that define price units and fallback facts.
3. Silent empty return: PASS.
4. FR coverage: FAIL. FR-014/FR-017 are not proven on the full production
   provider path.
5. Frozen surface: PASS. No canonical exact-14 row or WP06 surface changed.
6. Locked decision: FAIL. Constant `0/8/ACTIVE` provider fallbacks contradict
   the required fresh exact listing facts.
7. Shared-file ownership: PASS. Commit `9553f18` records the out-of-map shared
   production/test rationale.
8. Production fragility: PASS. New fail-loud reader errors map to typed
   `ENDPOINT`; the blocker is the upstream data contract, not an unbounded raise.

Verdict: REQUEST CHANGES.
