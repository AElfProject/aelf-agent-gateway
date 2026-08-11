---
affected_files:
- src/adapters/eforest-runtime-sdk.ts
- src/schemas/nft-read.ts
- tests/provider-contract/eforest-nft-live-reader-contract.test.ts
cycle_number: 2
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm exec vitest run tests/provider-contract/eforest-nft-live-reader-contract.test.ts
reviewed_at: '2026-08-11T12:08:00Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP04
---

# WP04 Review Cycle 2

Verdict: REJECT

## Blocking Finding

### 1. Disposable-symbol availability is inferred from an owner-scoped collection query

`EforestRuntimeSdk.getCollectionAvailability()` sends the prospective creator as
`addressList` to the pinned collection endpoint
(`src/adapters/eforest-runtime-sdk.ts:95`, `src/adapters/eforest-runtime-sdk.ts:105`).
That endpoint is explicitly owner-scoped; the audited contract requires `addressList`
(`tests/fixtures/provider-contracts/eforest.json:213`), and the prior provider research
records that the collection list is owner-scoped
(`kitty-specs/15-production-live-case-readiness-01KZNBGF/research.md:36`).

The runtime nevertheless maps a complete zero-result page directly to
`available: true` (`src/adapters/eforest-runtime-sdk.ts:113`). If the requested symbol
already exists under another owner, the owner filter can legitimately return an empty
page, so the Gateway will report a globally occupied AElf token symbol as disposable.
This violates the `NFT-01` symbol-availability observation, FR-004, FR-008, NFR-002 and
NFR-003. It also leaves cycle-1 Finding 1's requirement to model disposable-symbol
lookup separately from exact owned-collection reads semantically unresolved.

The added tests exercise an empty owner-scoped page and a collection owned by the same
requested owner (`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:63`),
but never the decisive collision where the same symbol belongs to a different owner.
The application test repeats the empty-page assumption
(`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:460`).

Required remediation:

- Establish disposable-symbol state through an audited global symbol/Token contract
  read that is not filtered by the prospective owner. If no reviewed global read is
  available, return a provider defect rather than `available: true`.
- Add a default-runtime application test where the symbol is occupied by another owner;
  the result must be unavailable or fail closed, never available.
- Keep exact existing-collection lookup owner-scoped and distinct from global symbol
  availability.

## Cycle-1 Closure

- Exact collection/item/listing/seller route scopes: PASS for the WP04 Gateway boundary.
- Listing allowance and buyer offer exposure projections: PASS; deletion-sensitive
  route tests fail closed.
- Pinned plural collection endpoint, `addressList`, `skipCount=0`,
  `maxResultCount=20`, complete page and exactly-one behavior: PASS for exact owned
  collection reads.
- Maximum 15-second adapter timeout and HTTP fetch cancellation: PASS.
- Disposable-symbol semantics: FAIL for the owner-scope collision described above.

## Downstream Boundary

The two failures in
`tests/ops/live-acceptance-production-composition.test.ts` remain WP06-owned composition
work: `scripts/live-acceptance.ts` has not yet migrated to the strict WP04 routes. They
are recorded here as the expected downstream integration state and are not assigned as
WP04 remediation.

## Gate Results

- Focused WP04 plus route/provider/security selection: 91/91 passed.
- Focused WP04 contract after mutation restoration: 38/38 passed.
- Typecheck, build, lint and `git diff --check`: PASS.
- Full suite: 2113 passed, 19 skipped, 3 failed. Two failures are the WP06 downstream
  composition tests above. The third was a concurrent AElf Node test timeout; its exact
  test passed 1/1 when rerun alone.
- Reviewer mutation: removing collection/item identity guards and replacing both
  allowance/exposure reads with static zeros made five selected assertions RED. After
  restoration the focused contract passed and the lane implementation diff was clean.
- Charter `section:code-review-checklist`: unavailable in this project; existing Testing
  Standards and Quality Gates were applied.

## Anti-Pattern Checklist

1. Dead code: PASS - the new availability and readiness paths are invoked.
2. Synthetic-fixture test: FAIL - availability tests encode an owner-scoped empty page
   as global availability and omit the different-owner collision.
3. Silent empty return: FAIL - a valid empty owner-scoped page is silently promoted to a
   global `available: true` fact.
4. FR coverage: FAIL - `NFT-01` global symbol availability is not established.
5. Frozen surface: N/A - no frozen or untouchable surface was changed.
6. Locked decision: FAIL - provider/schema uncertainty may still become a positive
   availability prerequisite.
7. Shared-file ownership: PASS - commit `15cda24` stays within the six owned files plus
   the three declared living-contract test exceptions.
8. Production fragility: FAIL - a symbol collision outside the owner filter can authorize
   the wrong disposable-symbol conclusion.
