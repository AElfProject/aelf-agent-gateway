---
affected_files:
- src/services/dispatch-service.ts
- src/app.ts
- tests/integration/runtime-composition.test.ts
cycle_number: 1
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reviewed_at: '2026-08-14T13:31:00+08:00'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP03
review_artifact_override_at: "2026-08-14T06:47:17Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP03"
review_artifact_override_reason: "Cycle 3 review passed: production NftSeedReader and fixtureOperationConfig composition are wired; enabled/disabled runtime behavior, explicit NFT provider calls, pre-claim dispatch gating, exact LOCAL approval, and reconcile-only recovery are verified. Anti-pattern checklist: dead code PASS; synthetic-fixture PASS; silent empty return PASS; FR coverage PASS; frozen surface PASS; locked decision PASS; shared ownership PASS; production fragility PASS."
---

# WP03 Review Cycle 1

**Verdict**: Changes requested

## Blocker 1: NFT SEED target send ignores the fixture write-disable gate

The NFT collection SEED target reuses `TOKEN_SEED_PURCHASE`, but the send-time
fixture policy only gates `DAO_CREATE` and `NFT_SEED_PAYMENT_APPROVE` in
`src/domain/tx-dispatch.ts`. `NftWriteService.sendCollectionSeedPurchase()`
does not re-check `fixtureOperationConfig.nftSeedWriteEnabled` before handing
the target to `DispatchService`.

A production `DispatchService` probe constructed an approved, immutable NFT
`TOKEN_SEED_PURCHASE`, then supplied `nftSeedWriteEnabled=false`. The observed
result was `claimCalls=1` and `workerMethods=["prepareDispatch"]`; execution
stopped only because the probe worker returned a failure. Therefore a prepared
NFT target can cross the claim/signing boundary after the NFT SEED write flag
has been disabled or after restart with the flag disabled. This violates the
WP03 dispatch gate and fail-closed requirements.

Required remediation:

1. Apply the NFT SEED quote/write/exact-cap policy to an immutable
   `TOKEN_SEED_PURCHASE` whose payload is bound to
   `assetType=NFT_COLLECTION` and `providerTokenType=NFT`.
2. Reject while `nftSeedWriteEnabled` (or the required NFT quote gate) is
   disabled before `claimDispatch`, worker prepare/signing, submit, or
   broadcast. Preserve the existing FT `TOKEN_SEED_PURCHASE` behavior.
3. Add a deletion-sensitive production-path test using a prepared and LOCAL-
   approved NFT target. With the NFT SEED flag disabled, assert a deterministic
   disabled-policy error and zero claim/worker/sign/submit/broadcast calls.

Ownership remains WP03 target-send policy wiring even if the narrow fix must
cross into the shared dispatch policy surface with a documented rationale.

## Verification And Dependencies

- WP03 focused suites: 72 passed.
- Adjacent catalog/readiness suites: 99 passed.
- Adjacent FT/dispatch/crash suites: 240 passed.
- Typecheck, lint, build, worker build, secret scan, dependency policy audit,
  catalog verification, and diff check passed.
- Full suite: 2,287 passed, 19 skipped, 5 failed. All five failures are the
  expected 72-to-75 README/docs/catalog parity work explicitly owned by WP05
  T025; they are an in-mission downstream dependency, not this blocker.
- `NftSeedReader` production composition is explicitly owned by WP05 T022 and
  remains a downstream integration dependency.
- The prompt-requested charter section fetches for Terminology Canon and Code
  Review Checklist returned `section not found`; this is a governance tooling
  residual, not a substitute for the blocker above.
