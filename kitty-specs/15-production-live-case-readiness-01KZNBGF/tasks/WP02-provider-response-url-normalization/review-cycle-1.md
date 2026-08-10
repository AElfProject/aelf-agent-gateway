---
affected_files:
  - path: src/adapters/eforest-runtime-sdk.ts
  - path: src/adapters/tomorrowdao-adapter.ts
  - path: tests/provider-contract/domain-read-providers.test.ts
cycle_number: 1
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command: pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts
reviewed_at: '2026-08-10T09:50:21Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP02
review_artifact_override_at: "2026-08-10T10:28:57Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP02"
review_artifact_override_reason: "Cycle-2 reviewer override of historical review-cycle-1 rejection: f3cfefa closes all four blockers. Independent probes verified raw secret/oversize/depth/node rejection before projection, sparse adapter success, totalCount uniqueness rejection at bounded limit 20, and deep TomorrowDAO ambiguity rejection. Focused 48/48, provider 438 passed/1 skipped, TOKEN-01 35/35, full 1982 passed/19 skipped, architecture/security 7/7, typecheck, build, dependency audit, secret scan, diff check passed; reverse-f3cfefa deletion produced the exact 9 expected failures."
---

# WP02 Review Cycle 1

Verdict: REJECTED

## Blocking Findings

### 1. eForest raw HTTP payload bypasses the provider safety guard

`EforestRuntimeSdk.get()` parses and returns the provider body, then collection/item/listing methods project only selected fields. `EforestAdapter.call()` applies `assertSafeProviderPayload()` after that projection, so ignored raw fields are never checked. An HTTP response containing a valid collection plus a 140 KB ignored field and a `privateKey` field still resolves to a typed collection when all projected optional fields are populated. This violates NFR-004 and T009: oversized and secret-bearing raw responses must fail closed before any typed fact is returned.

Remediation:

- Apply the shared byte/depth/node/secret guard to the raw HTTP payload before unwrapping or projection, without duplicating a weaker validator.
- Add black-box tests through `EforestAdapter -> EforestRuntimeSdk -> fetchFn` for oversized, deep, array-heavy, and secret-bearing raw bodies; assert no partial typed fact.

### 2. Valid sparse eForest projections fail through the real Gateway path

`getCollection()` and `getItem()` always include optional properties with `undefined` values. The outer `assertSafeProviderPayload()` rejects those values as unsupported provider data. A production-shaped collection with the required fields but no description, image, or metadata resolves when the runtime is tested directly, yet fails with `MALFORMED_RESPONSE` through `EforestAdapter`. The new happy-path test exercises only the runtime and therefore misses the production call path.

Remediation:

- Omit absent optional properties from runtime projections, or otherwise ensure the shared safety boundary accepts the documented optional shape without weakening raw-payload checks.
- Move/add production-shaped URL and identity assertions through the real adapter path and cover sparse collection and item responses.

### 3. Owner discovery and listing lookup cannot prove exactly one match

Both collection discovery and listing lookup send `maxResultCount=1`, while `exactlyOne()` checks only the returned `items.length` and ignores `totalCount`. A response with `items=[one matching record]` and `totalCount=2` is accepted. This is a first-record fallback in production pagination form and violates FR-004/T007/T008/T009.

Remediation:

- Make uniqueness observable within the bounded `<=20` contract and reject when the provider reports or returns more than one identity-matching candidate.
- Add realistic regressions with `items.length === 1` plus `totalCount > 1` for owner discovery and listings, not only synthetic arrays containing two records despite a page size of one.

### 4. TomorrowDAO ambiguity detection stops before the provider structural limit

`countProposalCandidates()` returns zero below depth 4. A response with the requested top-level `proposal` and a second nested `proposal` below that depth is accepted and projected. T006/T009 require multiple nested proposal candidates and extra/deep wrappers to fail closed; the shared provider guard permits structures to depth 20.

Remediation:

- Detect ambiguity across the entire already-bounded provider structure, or validate an explicit allowlist of reviewed sibling shapes so a hidden second proposal cannot be ignored.
- Add a deep nested second-candidate regression through `TomorrowDaoAdapter.getNetworkProposal()`.

## Verification Notes

- Focused provider/read routes: 40/40 passed.
- Provider contracts: 430 passed, 1 skipped.
- TOKEN-01 quote contract: 35/35 passed; no observed quote/base/expiry/contract-set regression.
- Full suite: 1974 passed, 19 skipped across 128 passed and 3 skipped files.
- Architecture/security boundary: 7/7 passed.
- Typecheck, build, dependency audit, secret scan, and diff check passed.
- Independent deletion checks were non-vacuous: reverting TomorrowDAO normalization made its production-shaped focused test fail; reverting eForest URL/runtime normalization made its canonical URL focused test fail.
- The authorized `tests/security/domain-provider-boundary.test.ts` fixture exception only synchronizes endpoint shapes and required IDs/owner inputs; it does not weaken import, signer, generic-dispatch, or fail-closed assertions.

WP03 depends on WP02 and must not consume this lane until the corrected WP02 implementation is approved and merged/rebased through the Kitty flow.
