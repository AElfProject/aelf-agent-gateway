---
affected_files: []
cycle_number: 17
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-17T14:28:53Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

# WP05 Cycle 17 Review - Changes Requested

## Finding 1 - P1: NFT-BUY can prepare against a stale or replaced listing

`readProductionSuccessorReadiness()` verifies the durable `NFT-BUY-APPROVE`
predecessor, but then unconditionally returns `listingMatches: true`
(`src/adapters/production-fixture-readers.ts:319-327`). For `NFT-BUY`,
`readProductionSuccessorPrepareFacts()` only returns the constant
`maxPayment: "0.001"` (`src/adapters/production-fixture-readers.ts:501-503`)
and does not call `GetListedNFTInfoList`. The step's direct predecessor is only
`NFT-BUY-APPROVE` (`src/domain/fixture-closure.ts:210-216`), so a listing that is
removed, repriced, resized, expired, or moved to a different seller after the
approval is still reported READY and may reach prepare/sign/send.

This violates fixture-runner contract Step Protocol 3 (refresh
quote/listing before every prepare), FR-014, and FR-017. The existing successor
test only proves all 17 reads resolve and address drift fails closed
(`tests/integration/fixture-runtime-composition.test.ts:1026-1095`); it never
mutates the listing between approval and `NFT-BUY` readiness.

### Required correction

At the `NFT-BUY` prepare frontier, query the deployed Market contract with
`GetListedNFTInfoList` using the transaction-compatible `{symbol, owner}`
composite. Require exactly one current listing and compare seller, symbol,
quantity=`1`, payment symbol=`ELF`, payment amount=`100000` (`0.001 ELF`), and
active duration/window to the reviewed plan. Derive `listingMatches` and fresh
prepare facts from that observation, or return a typed blocker. The runner's
existing first and final frontier reads must both perform this validation so a
race before prepare also stops.

Add a shipped runner/frontier regression that keeps the buyer allowance exact
while independently testing missing listing, changed seller, price, quantity,
and expiry/window drift. Each case must stop before prepare and assert
`prepare=0`, `sign=0`, `send=0`, and `broadcast=0`. A suitable focused command is:

```bash
pnpm vitest run tests/integration/fixture-runtime-composition.test.ts \
  --testNamePattern 'NFT-BUY.*listing.*drift'
```

The test must turn RED if the listing read/comparison is deleted or if
`listingMatches` is forced back to `true`.

## Review gates

- Exact deployed FDS verification: PASS. Seven contract descriptors were read
  with GET-only public-node calls; their SHA-256 hashes, event names, and field
  ordinals match the Cycle 17 decoder. `Sold` is the authoritative buy event;
  the Market query has no `listingId`, so the symbol-owner composite is correct.
- Deletion sensitivity: PASS. Temporarily removing the unproven raw protobuf
  schema rejection produced 5 expected alias-test failures; restoration produced
  6/6 passes and an empty tracked diff.
- Exact-revision handoff evidence: VERIFIED from the `d76e99f` activity record:
  focused 192/192, full 2613 passed / 19 skipped, coverage 87.09% lines /
  81.41% branches, and isolated PostgreSQL release 22/22 with cleanup counts 0.
- Governance warning (non-blocking): `section:code-review-checklist` is absent;
  the prompt-inline checklist was applied.

## Anti-pattern checklist

1. Dead code: PASS.
2. Synthetic-fixture test: PASS; the tests invoke production readers/projector,
   but the missing listing-drift behavior remains uncovered as Finding 1.
3. Silent empty return: PASS.
4. FR coverage: FAIL; FR-014/FR-017 are not satisfied for the NFT-BUY listing
   freshness boundary. This independently blocks approval.
5. Frozen surface: PASS.
6. Locked decision: FAIL; unconditional `listingMatches: true` contradicts the
   contract's MUST refresh listing before prepare. This independently blocks
   approval.
7. Shared-file ownership: PASS; commit `d76e99f` records the required out-of-map
   integration rationale.
8. Production fragility: PASS; new fail-loud paths are bounded confirmation and
   readiness guards, not transient request-handler crashes.

Verdict: REQUEST CHANGES.
