---
affected_files:
- src/adapters/eforest-runtime-sdk.ts
- src/schemas/nft-read.ts
- src/services/nft-read-service.ts
- scripts/live-acceptance.ts
- tests/provider-contract/eforest-nft-live-reader-contract.test.ts
- tests/ops/live-acceptance-production-composition.test.ts
cycle_number: 1
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm exec vitest run tests/provider-contract/eforest-nft-live-reader-contract.test.ts tests/ops/live-acceptance-production-composition.test.ts
reviewed_at: '2026-08-11T11:09:11Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP04
---

# WP04 Review Cycle 1

Verdict: REJECT

## Blocking Findings

### 1. The default live NFT readers do not send the strict identity scopes required by the recovered runtime

The new public schemas still require only `chainId` for collection, item, market, and
quote requests (`src/schemas/nft-read.ts:34`, `src/schemas/nft-read.ts:45`,
`src/schemas/nft-read.ts:56`, `src/schemas/nft-read.ts:67`). The default production
composition likewise calls all five NFT readers with `chainId` only, except for quote
quantity/payment (`scripts/live-acceptance.ts:940`, `scripts/live-acceptance.ts:963`,
`scripts/live-acceptance.ts:989`, `scripts/live-acceptance.ts:1022`,
`scripts/live-acceptance.ts:1074`). It never forwards the reviewed collection/item IDs,
owner, listing ID, or seller.

This is incompatible with the production runtime added by this WP. Collection rejects
without `collectionId` or owner, and item rejects without both `itemId` and owner
(`src/adapters/eforest-runtime-sdk.ts:48`, `src/adapters/eforest-runtime-sdk.ts:84`). An
independent invocation using the same inputs as the live composition produced:

```text
eForest collection fixture requires collectionId or owner
eForest item fixture requires itemId and owner/address
```

Consequently `NFT-01`, `NFT-02`, `NFT-03`, and `NFT-05` cannot form typed facts through
the default runtime; `NFT-04` still discovers by symbol without binding the request to
the reviewed listing/seller. These failures remain provider defects rather than truthful
typed prerequisites. FR-004, FR-007, FR-008, NFR-002, NFR-003, T007, and T008 are not
satisfied.

The green tests do not catch the break. The new route test installs a mocked service
(`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:323`), while the
production-composition test injects `catalogEforestSdk()`, whose collection/item methods
accept symbol-only input (`tests/ops/live-acceptance-production-composition.test.ts:1292`).
Neither exercises the real `EforestRuntimeSdk` through the authenticated application.

Required remediation:

- Bind every `NFT-01..05` production request to the reviewed collection/item/listing,
  owner/seller, recipient, and quantity identity. Make identity requirements explicit at
  the route/service boundary; do not leave them as optional query hints.
- Model disposable-symbol lookup separately from an exact existing-collection read. A
  provider/schema failure must not be interpreted as symbol availability.
- Add an application-level production-shaped test using the default
  `EforestRuntimeSdk`, observe the exact outgoing provider requests, and prove owner,
  seller, item ID, and listing ID mutations fail RED.

### 2. T008 rights, allowance, and exposure facts are tested in isolation but are not bound to NFT readiness

The implementation commit makes no production change to
`getActiveListingAllowance()` or `getTotalOfferAmount()`; both methods already existed
before `ebaaaaf`. The only new coverage calls them directly. No NFT read route/service
exposes these facts, and none of the `NFT-01..05` live readers calls them. In particular,
the listing and purchase readers call `readWallet(reviewed)` without an allowance view
and derive marketplace readiness from configured contract presence
(`scripts/live-acceptance.ts:988`, `scripts/live-acceptance.ts:1005`,
`scripts/live-acceptance.ts:1021`). `NFT-01` still emits static `seedAvailable: false`
(`scripts/live-acceptance.ts:954`).

Thus current owner/seller/recipient, listing allowance, offer exposure, balance, and
current contract-set facts do not form the distinct chain-backed projections required by
FR-004 and T008. The direct delegation test at
`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:279` proves the old
helpers can call the chain reader, but not that a production NFT case consumes the
result. This also leaves the locked prohibition on targeted static false/zero facts
unmet.

Required remediation:

- Wire current chain-backed listing allowance/total listed amount and buyer allowance/
  offer exposure into the exact NFT case readers that need them, together with wallet
  balance and the reviewed market/token contract set.
- Preserve each case's distinct fact shape. Do not convert absence, transport failure,
  or malformed contract-view output to false/zero.
- Add deletion-sensitive production-boundary assertions showing that removal of either
  allowance/exposure read makes `NFT-03`/`NFT-04` fail as `GATE_DEFECT`, not as a guessed
  `BLOCKED_EXTERNAL` prerequisite.

### 3. The collection test and runtime use an endpoint outside the pinned collection contract

The approved fixture pins collection reads to `/api/app/nft/nft-collections` with
`addressList`, `skipCount`, and `maxResultCount` and requires bounded exactly-one matching
(`tests/fixtures/provider-contracts/eforest.json:209`). When `collectionId` is present,
the runtime instead calls the singular `/app/nft/nft-collection/{id}` detail route
(`src/adapters/eforest-runtime-sdk.ts:54`). The new test explicitly expects that unpinned
route (`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:63`) and never
exercises the fixture's collection request fields or bounded page.

This means the collection DTO projection is correct, but its live request contract is
not established by the public pinned source. It also leaves collection `<=20`, complete
page, and exactly-one behavior outside deletion-sensitive coverage. C-002 and NFR-002
are not satisfied.

Required remediation:

- Use the pinned plural collection contract, or first add independently reviewed public
  provenance for a singular detail endpoint before using it in production.
- Assert the pinned collection path and every required request field, including
  `maxResultCount=20`, plus zero/multiple/incomplete-page and owner/chain drift cases.

### 4. The eForest timeout is not bounded to 15 seconds and its fetch does not receive the abort signal

Production passes `config.eforest.timeoutMs` directly to `EforestAdapter`
(`src/app.ts:895`). `loadCircuitConfig()` accepts any positive integer
(`src/config/domain-providers.ts:432`), so `EFOREST_PROVIDER_TIMEOUT_MS=60000` resolves
successfully to `60000`. That violates NFR-001's maximum of 15 seconds.

In addition, the executor creates an abort signal, but `EforestAdapter.call()` does not
pass it into `EforestRuntimeSdk`; the runtime fetch is invoked without `signal`
(`src/adapters/eforest-runtime-sdk.ts:267`). The caller receives a timeout, but the
underlying HTTP request can continue consuming resources.

Required remediation:

- Reject or cap eForest provider timeout configuration at 15,000 ms and test the upper
  boundary.
- Propagate the executor abort signal to the runtime HTTP request and add a timeout test
  that proves the underlying fetch is aborted and the public failure remains sanitized.

## Acceptance Review

- Official DTO projection (`itemTotal`, `nftSymbol`, `owner.address`, nested
  `nftCollection`, provider numeric decimals/times): PASS for covered payloads.
- Strict collection/item/listing/quote identity: FAIL at route/default-live boundaries;
  adapter owner/seller drift checks pass only when optional scopes are supplied.
- Bounded `<=20` and exactly-one: PARTIAL; listing coverage passes, pinned collection
  bounded-page coverage is absent.
- Seller/owner facts: PARTIAL; DTO guards pass, default case requests omit expected
  owner/seller identities.
- Rights/allowance/current contract facts: FAIL; no live readiness consumer.
- Route/service live wiring: FAIL; layer mocks hide incompatibility with the default SDK.
- No raw payload/static fallback: PARTIAL; DTO projection does not leak raw fields, but
  targeted readiness still contains static/missing NFT facts.
- Timeout/freshness: FAIL overall; stale quote rejection passes, timeout maximum and
  cancellation fail.
- Mutation sensitivity: PARTIAL. Independent mutations removing the market listing read
  and replacing both chain exposure reads with static zeros made the two focused tests
  RED; restoration returned them GREEN. Missing default-live identity/allowance bindings
  remain untested.
- Security/regression scope: security and existing suites pass, but those suites rely on
  synthetic SDKs for the failing production path.

## Anti-Pattern Checklist

1. Dead code: PASS - no new module is wholly uncalled; however existing chain exposure
   helpers are not connected to the WP's readiness objective.
2. Synthetic-fixture test: FAIL - route/service and production-composition coverage uses
   layer mocks or a symbol-only synthetic SDK and remains green when the default runtime
   inputs are invalid.
3. Silent empty return: PASS - no new silent empty return was found.
4. FR coverage: FAIL - FR-004/FR-007/FR-008 and NFR-001/NFR-002/NFR-003 lack behavioral
   coverage and are not satisfied end to end.
5. Frozen surface: N/A - no frozen or untouchable file was modified.
6. Locked decision: FAIL - targeted static/missing rights facts remain and the collection
   implementation bypasses the locked pinned provider contract.
7. Shared-file ownership: PASS - `ebaaaaf` changes exactly the six WP04-owned files and
   lane-d is exclusive; additional base-diff files are the WP01 dependency.
8. Production fragility: PASS - new fail-loud validation raises are appropriate and
   sanitized by the provider boundary; the issue is missing live binding, not the raises.

## Gate Results

- Focused WP04 provider contract: 19/19 passed.
- Relevant route/production-composition tests: 20/20 passed, with the synthetic-boundary
  limitation described above.
- Provider-contract suite: 464 passed, 1 skipped.
- Full suite: 2097 passed, 19 skipped.
- Security suite: 91/91 passed.
- Typecheck, build, provider runtime smoke, API docs, dependency policy, secret scan, and
  `git diff --check`: PASS.
- Reviewer mutations: expected RED (2/2 selected tests failed); restored selected tests
  passed 2/2 and the lane implementation diff returned clean.
