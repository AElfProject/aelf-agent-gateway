---
affected_files:
- src/adapters/eforest-runtime-sdk.ts
- src/adapters/domain-chain-read-adapter.ts
- src/adapters/contract-view-adapter.ts
- src/app.ts
- tests/provider-contract/eforest-nft-live-reader-contract.test.ts
cycle_number: 3
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/provider-contract/eforest-nft-live-reader-contract.test.ts
reviewed_at: '2026-08-11T13:05:05Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP04
---

# WP04 Review Cycle 3

Verdict: REJECT

## Blocking Finding

### 1. The new global-symbol contract view does not receive the eForest timeout signal

Cycle 3 correctly moves global collection-symbol availability to tDVV MultiToken
`GetTokenInfo`, but the new `EforestReadonlyViewInput` contains no `AbortSignal`
(`src/adapters/eforest-runtime-sdk.ts:21`). `getCollectionAvailability()` checks the
executor signal before and after awaiting the view, then calls the view without that
signal (`src/adapters/eforest-runtime-sdk.ts:125`).

The default app wires this caller to
`DomainChainReadAdapter.createAwakenViewInvoker()` (`src/app.ts:430`). That invoker
forwards only RPC URL, contract, method, and arguments
(`src/adapters/domain-chain-read-adapter.ts:76`); its private `view()` method and
`ContractViewProviderInput` also have no signal field
(`src/adapters/domain-chain-read-adapter.ts:531`,
`src/adapters/contract-view-adapter.ts:20`). Therefore an eForest timeout can reject the
outer request while the underlying `GetTokenInfo` contract view continues running.

Existing cancellation coverage exercises only the HTTP collection fetch
(`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:396`). The cycle-3
default-app test injects a fake `createAwakenViewInvoker()` that resolves immediately
(`tests/provider-contract/eforest-nft-live-reader-contract.test.ts:503`), so it cannot
detect cancellation loss at the real production boundary. This violates NFR-001 and
NFR-002.

Required remediation:

- Carry the eForest executor signal into the shared readonly-view input and through
  `DomainChainReadAdapter`, `ContractViewProviderInput`, and the concrete contract-view
  SDK operation.
- Add a production-bound eForest availability timeout test that hangs `GetTokenInfo`,
  observes the underlying signal becoming aborted, and confirms the public response is
  the sanitized timeout failure.

WP03 cycle 3 is independently repairing the same generic
`DomainChainReadAdapter`/`ContractViewProvider` cancellation boundary. That work is not
present in this reviewed lane and is not assumed complete. After the shared fix lands,
WP04 must still pass the signal from its `getCollectionAvailability()` caller and prove
the eForest-specific default-app path with the test above; the arbiter may coordinate
the shared-file landing order.

## Cycle-2 Closure

- Global disposable-symbol semantics: PASS. Availability now comes from exact tDVV
  MultiToken `GetTokenInfo`, not an owner-scoped eForest collection page.
- Occupied, explicit-empty, missing, mismatched, non-empty-empty, chain-drift, and
  transport evidence: PASS and fail closed as appropriate.
- Default app contract/RPC identity binding: PASS for the configured immediate-response
  path; cancellation remains the blocker above.
- Collection/item/listing/quote identity, allowance/exposure, bounded pages, strict
  payload normalization, and maximum 15-second adapter timeout: PASS.
- WP06 retains ownership of exact-14 production composition; its two known test failures
  are not assigned as WP04 remediation.

## Requirement And Contract Round-Trip

- FR-004: PASS - distinct typed NFT facts and global symbol availability are exposed.
- FR-007: FAIL - the new production chain read is not fully bound to the configured
  provider timeout because its underlying I/O is not cancellable.
- FR-008: PASS - provider and normalization failures remain sanitized gate defects.
- NFR-001: FAIL - the outer timeout is bounded, but the new contract view can outlive it.
- NFR-002: FAIL - no deletion-sensitive default-bound chain-view cancellation test
  exists.
- NFR-003: PASS - reviewed malformed and identity-drift cases fail closed.
- C-001: PASS - global-symbol, quote, and allowance behavior is mutation-sensitive.
- C-002: PASS - no generic dispatch, signer, write export, or raw provider projection
  was introduced.
- `contracts/provider-reader-recovery.md`: FAIL only for the uncancelled global-symbol
  provider call; the required NFT facts otherwise round-trip.

## Anti-Pattern Checklist

1. Dead code: PASS - the global availability reader has a live route/service/default-app
   caller.
2. Synthetic-fixture test: FAIL - the app test replaces the real chain-view boundary
   with an immediate fake and cannot detect the missing signal.
3. Silent empty return: PASS - explicit empty TokenInfo is validated; no undocumented
   silent empty return was found.
4. FR coverage: FAIL - NFR-001/NFR-002 lack production-bound cancellation coverage for
   the newly added view call.
5. Frozen surface: N/A - no frozen or untouchable surface was modified.
6. Locked decision: FAIL - the mission requires every provider call to remain bounded,
   but the underlying chain view can continue after timeout.
7. Shared-file ownership: PASS - `src/app.ts` has a documented scope exception, and the
   remediation explicitly coordinates the generic shared-boundary fix with WP03 while
   retaining WP04-specific caller/test responsibility.
8. Production fragility: PASS - new fail-loud validation is appropriate and sanitized;
   the blocker is resource cancellation, not an unsafe validation raise.

## Positive Findings

- Cycle 3 removes the owner-scoped/global-availability semantic error from cycle 2.
- Contract address and RPC identity must match the configured tDVV Token contract set
  before the default reader is wired.
- The availability query uses the literal string discriminator required by the app's
  `coerceTypes=false` configuration and rejects other values.
- Exact owner, item, listing, seller, quantity, quote freshness, balance, allowance, and
  exposure behavior remains fail-closed and projected into Gateway-owned types.
- No raw provider payload, signing material, generic provider dispatcher, or
  write-capable surface was added.

## Gate Results

- WP04 focused route/provider/security selection: 97/97 passed.
- Provider-contract suite: 489 passed, 1 skipped.
- Security suite: 91/91 passed; secret health: 2 passed, 6 skipped; secret scan passed.
- Full suite: 2120 passed, 19 skipped, 2 failed. Both failures are the declared WP06
  exact-14 production-composition expectations and are not WP04 blockers.
- Typecheck, lint, build, provider runtime smoke, API docs check, dependency policy, and
  `git diff --check`: PASS.
- Reviewer global-symbol deletion mutation: replacing `GetTokenInfo` evidence with a
  static available fact produced 7/44 failures.
- Reviewer quote/allowance deletion mutation: removing the quote and listing-allowance
  reads produced 4/48 failures. Provider owner/listing identity-drift cases also pass.
  All mutations were restored; the focused tests returned 48/48 and the lane
  implementation diff is clean.
- Charter `section:code-review-checklist`: unavailable in this project; the prompt's
  Testing Standards and Quality Gates were applied.
