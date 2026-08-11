---
affected_files:
- src/adapters/awaken-adapter.ts
- scripts/provider-skill-entrypoints/awaken.ts
- scripts/build-provider-skills.mjs
- src/adapters/domain-chain-read-adapter.ts
- src/adapters/contract-view-adapter.ts
- tests/provider-contract/awaken-live-reader-contract.test.ts
cycle_number: 3
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/provider-contract/awaken-live-reader-contract.test.ts
reviewed_at: '2026-08-11T13:17:02Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP02
---

# WP02 Review Cycle 3

Verdict: REJECT

## Blocking Finding

### 1. Awaken HTTP and view operations do not receive the provider timeout signal

`AwakenAdapter` executes quote, pair, liquidity, and wallet-exposure reads inside
`DomainProviderExecutor`, but uses the executor signal only for before/after checks
(`src/adapters/awaken-adapter.ts:165`, `src/adapters/awaken-adapter.ts:199`,
`src/adapters/awaken-adapter.ts:217`, `src/adapters/awaken-adapter.ts:254`). The signal
is not an argument to `getAwakenSwapQuote()`, `getAwakenPair()`,
`getAwakenLiquidityPositions()`, or `AwakenViewInvoker`.

This is directly visible in the cycle-3 custom boundary:
`readBoundedItems()` calls `fetch(url, { headers })` with no signal
(`scripts/provider-skill-entrypoints/awaken.ts:152`). The pair and both liquidity HTTP
requests can therefore continue after the outer provider timeout. LP balance, token
metadata, wallet balance, and allowance calls have the same issue because the generated
Awaken view invoker shape has no signal
(`scripts/build-provider-skills.mjs:132`) and the current default
`DomainChainReadAdapter.createAwakenViewInvoker()` does not carry one.

The focused suite verifies only that an adapter configuration above 15,000 ms is
rejected (`tests/provider-contract/awaken-live-reader-contract.test.ts:222`). It has no
test that hangs the real built HTTP/view boundary and observes underlying abort. An
outer `DOMAIN_PROVIDER_TIMEOUT` response is insufficient when the provider I/O remains
active. This violates NFR-001 and NFR-002.

Required remediation:

- Extend the curated Awaken SDK and runtime context so the executor signal reaches
  quote, pair, and liquidity HTTP requests, including both `readBoundedItems()` fetches.
- Carry the same signal through the LP and wallet-exposure view calls into the concrete
  contract-view SDK operation.
- Add production-bound timeout tests using the built bundle: hang a pair/liquidity HTTP
  response and a view response, observe both underlying signals become aborted, and
  confirm the public failures remain sanitized.

WP03 shared commit `9d4fd3d` can supply the generic
`DomainChainReadAdapter`/`ContractViewProvider` view cancellation boundary. It is not
present in this reviewed lane and does not repair WP02's custom HTTP calls. After that
shared commit lands, WP02 must still thread the signal through its Awaken SDK,
`readBoundedItems()` callers, and Awaken view invocations, then prove the complete
production path independently.

## Cycle-2 Finding Closure

1. Production factory composition: PASS. Reviewed per-chain canonical fee-rate maps are
   validated from configuration and wired by `buildApp()` into real Awaken networks.
   Non-empty liquidity reads invoke the exact configured LP factory contract.
2. Exact response-chain pair selection: PASS. Candidate scanning requires exact
   chain-qualified pair address identity and also validates an explicit response chain
   when present; zero, duplicate, wrong-chain-first, and wrong-chain-singleton cases are
   covered.
3. Raw liquidity payload safety: PASS. Both liquidity endpoints enforce a 131,072-byte
   streamed limit, fatal UTF-8 decoding, JSON parsing, and the existing secret/depth/
   node/serialized-size guard before selection or projection.

## Requirement And Contract Round-Trip

- FR-002: PASS - pair, quote, liquidity, wallet balance, and exact allowance facts are
  produced with strict identities.
- FR-007: FAIL - the real curated calls are not fully bounded because underlying HTTP
  and view work can outlive the adapter timeout.
- FR-008: PASS - observed provider and normalization failures map to sanitized defects.
- NFR-001: FAIL - the timeout caps the outer promise, not the provider I/O lifecycle.
- NFR-002: FAIL - production-shaped cancellation tests are absent for all Awaken
  upstream call types.
- NFR-003: PASS - malformed, unsafe, oversized, ambiguous, and identity-drifted
  responses fail closed.
- C-001: PASS - factory, pair-chain, raw-boundary, direction, and quote behavior is
  mutation-sensitive.
- C-002: PASS - no signer, wallet context, write export, generic dispatcher, or raw
  provider projection was introduced.
- `contracts/provider-reader-recovery.md`: FAIL only for uncancelled provider calls; the
  required AWAKEN-01 fact and payload contracts otherwise round-trip.

## Anti-Pattern Checklist

1. Dead code: PASS - curated pair, quote, liquidity, and exposure readers all have live
   production callers.
2. Synthetic-fixture test: FAIL - no production-bound test exercises cancellation at
   the built HTTP or default contract-view boundary.
3. Silent empty return: PASS - only validated upstream zero liquidity/allowance becomes
   a typed zero; transport/schema failures remain defects.
4. FR coverage: FAIL - NFR-001/NFR-002 cancellation behavior has no behavioral
   production coverage.
5. Frozen surface: N/A - no frozen or untouchable surface was modified.
6. Locked decision: FAIL - the contract requires each provider call to remain bounded,
   but underlying Awaken calls can continue after timeout.
7. Shared-file ownership: PASS - cycle-3 commit records the minimum out-of-map factory,
   bundle, smoke, and environment traceability, and this review explicitly coordinates
   the shared view boundary with WP03 without assigning WP06 composition to WP02.
8. Production fragility: PASS - new fail-loud validation is appropriate and sanitized;
   the blocker is cancellation/resource lifetime, not an unsafe validation raise.

## Positive Findings

- Factory configuration rejects non-canonical fee keys and cross-chain contract
  addresses before application construction.
- Pair selection no longer uses `items[0]` and direction normalization respects
  upstream token decimals, amount, route, fee, and chain identity.
- Raw secret-bearing, deeply nested, malformed UTF-8, and oversized liquidity payloads
  are rejected before projection; response errors expose no provider-private values.
- Non-empty LP reads, explicit upstream zero liquidity, token metadata, balance, and
  exact allowance semantics remain distinct and fail closed.

## Gate Results

- WP02 focused built/route/security selection: 38/38 passed.
- Provider-contract suite: 471 passed, 1 skipped.
- Security suite: 91/91 passed; secret health: 2 passed, 6 skipped; secret scan passed.
- Full suite: 2104 passed, 19 skipped.
- Typecheck, lint, build, provider runtime smoke, API docs check, dependency policy, and
  `git diff --check`: PASS.
- Reviewer cycle-2 closure mutation: removing production factory wiring,
  chain-qualified address matching, and raw secret/depth validation produced 7/26
  failures.
- Reviewer task mutation: removing the quote call and direction normalization produced
  5/26 failures. All mutations were restored; the focused contract returned 26/26 and
  the lane implementation diff is clean.
- Charter `section:code-review-checklist`: unavailable in this project; the prompt's
  Testing Standards and Quality Gates were applied.

## Cycle Artifact Note

The generated review prompt incorrectly referenced the existing
`review-cycle-2.md`. This third review intentionally records feedback in
`review-cycle-3.md`; cycle 2 was not overwritten.
