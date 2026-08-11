---
affected_files:
  - src/app.ts
  - src/config/domain-providers.ts
  - scripts/provider-skill-entrypoints/awaken.ts
  - tests/provider-contract/awaken-live-reader-contract.test.ts
cycle_number: 2
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm exec vitest run tests/provider-contract/awaken-live-reader-contract.test.ts tests/integration/domain-read-routes.test.ts tests/provider-contract/built-runtime-provider-smoke.test.ts tests/security/domain-provider-boundary.test.ts
reviewed_at: '2026-08-11T12:05:45Z'
reviewer_agent: codex:gpt-5:reviewer-renata
verdict: rejected
wp_id: WP02
---

# WP02 Review Cycle 2

## Verdict

**REQUEST CHANGES**. Cycle 2 closes the mocked-boundary gaps for bounded HTTP
queries, zero/duplicate pair rejection, strict decimals, LP failure propagation,
and mandatory exact token/spender exposure. It does not close the real
application composition or all provider-reader contract guards: a non-empty
production liquidity response cannot be read by `buildApp()`, pair selection is
not exact by response chain identity, and the new liquidity wrapper accepts raw
secret-bearing/oversized payloads before projecting them away.

## Blocking Findings

### 1. [BLOCKER] The real application supplies no Awaken factory contract, so every non-empty liquidity read remains DEFECT

- `src/app.ts:850-878` builds both production `AwakenNetworkConfig` values with
  `factory: {}`. `src/config/domain-providers.ts:24-27,157-160` has no reviewed
  factory field or environment binding from which the application could populate it.
- The cycle-2 runtime requires `config.factory[feeRatePercent]` for every position
  at `scripts/provider-skill-entrypoints/awaken.ts:72-78` and throws when it is
  absent. This means an upstream explicit zero-position response works, but any
  real non-empty position fails before the mandatory validated LP fact is formed.
- An authenticated `buildApp()` route probe captured the production SDK config as
  `factory:{}`. Passing that captured shape to the built bundle with one valid
  tDVV ELF/USDT position reproduced `Awaken liquidity factory is unavailable for
  the requested fee rate`.
- The GREEN test hides this boundary by constructing its own network with
  `factory:{"0.3": factoryContract}` at
  `tests/provider-contract/awaken-live-reader-contract.test.ts:532-553`; it never
  exercises `createAwakenAdapter()`.

This leaves cycle-1 Finding 1, FR-002, FR-007, FR-008, NFR-002 and the contract's
mandatory liquidity observation unresolved at the actual application route.

**Required remediation:** provide a reviewed, exact chain/fee-bound factory
identity through production configuration and `createAwakenAdapter()`, or use an
equally strict curated source that does not depend on an unavailable map. Add a
deletion-sensitive `buildApp()` authenticated positions-route test using the real
built provider bundle and a non-empty liquidity response. It must prove the exact
LP contract invocation, explicit zero success, and LP/config/reader failures as
sanitized DEFECT. Coordinate the application/config surface with downstream WP06.

### 2. [BLOCKER] Pair candidate scanning does not select by exact response chain identity

- `scripts/provider-skill-entrypoints/awaken.ts:108-121` treats a missing
  `item.chainId`/`item.chain` as a match and does not use the chain-qualified pair
  address while filtering. The pinned `TradePairItem` and existing smoke fixture
  omit `chainId`, so this is the normal production-shaped case, not an unreachable
  branch.
- A built-bundle probe proved zero and duplicate exact matches both reject, but a
  response containing one AELF-addressed pair and one tDVV-addressed pair with the
  same unordered tokens and fee, both without `chainId`, also rejects as
  ambiguous. The unique tDVV candidate is not selected.
- The adapter validates only the already-selected address. It cannot recover the
  correct candidate after the wrapper has rejected the collection or selected a
  wrong-chain singleton.

This violates the cycle-1 requirement to scan by chain, unordered exact token pair
and fee, plus the fixture's `exact-chain` / `exactly-one-selected-pair` invariants.

**Required remediation:** include a mandatory, independently validated chain
identity in candidate matching (for example the response chain field or validated
chain-qualified address, consistent with the pinned contract). Add built-route
tests for zero, duplicate, wrong-chain-first/exact-chain-second, and wrong-chain
singleton responses. The exact-chain candidate must be selected only when exactly
one full identity match remains.

### 3. [BLOCKER] The custom liquidity HTTP boundary bypasses raw payload security and size/depth validation

- `scripts/provider-skill-entrypoints/awaken.ts:130-154` parses the complete body
  and checks only that `items` is an array of at most 20. It neither bounds response
  bytes nor applies the repository's secret/depth/node guard to either HTTP
  envelope.
- Liquidity items are projected at `scripts/provider-skill-entrypoints/awaken.ts:57-103`
  before `AwakenAdapter` calls `assertSafeProviderPayload()` at
  `src/adapters/awaken-adapter.ts:235`. Provider-only secret, deeply nested, or
  oversized fields have already disappeared by then. The second
  `user-positions` collection is read and discarded entirely.
- A built-bundle probe supplied a valid liquidity item containing a `privateKey`
  field and more than 140 KB of unused data. The reader returned success with one
  position. No secret was exported, but the required fail-closed raw boundary did
  not run.

This contradicts `contracts/provider-reader-recovery.md` Required Behavior 3,
NFR-003 and NFR-008. Positive projection is necessary but does not replace the
specified rejection of unsafe raw payloads.

**Required remediation:** enforce bounded body bytes plus the existing
secret/depth/node/schema guard on both raw Awaken HTTP envelopes before selection
or projection. Add built-boundary tests showing oversized, deeply nested and
secret-bearing payloads fail with sanitized provider errors and no raw content in
the response.

## Cycle-1 Remediation Status

- Finding 1: **PARTIAL** - both liquidity URLs use `skipCount=0` and
  `maxResultCount=20`, and LP failure is no longer converted to zero; real app
  factory composition still makes all non-empty liquidity reads fail.
- Finding 2: **PARTIAL** - zero/multiple token+fee matches reject and wrong-first
  token selection is fixed; response-chain identity is not part of the exact scan.
- Finding 3: **PASS** - missing/mismatched symbol or decimals fail before atomic
  conversion, and the route maps the contract error to
  `DOMAIN_PROVIDER_INVALID_RESPONSE`.
- Finding 4: **PASS for exposure semantics, PARTIAL for production coverage** - a
  requested `token0` always invokes configured token balance and exact
  swap-hook allowance, and missing view composition fails closed; tests still
  bypass the real `buildApp()` Awaken network composition described in Finding 1.

## Anti-Pattern Checklist

1. **Dead code - PASS**: all three curated exports have production adapter callers;
   adapter, service, route and application callers exist.
2. **Synthetic-fixture test - FAIL**: the built-route test creates a factory map
   that production `buildApp()` cannot create, so it does not cover the real FR-002
   liquidity path.
3. **Silent empty return - PASS**: requested exposure no longer returns optional
   partial facts; explicit upstream empty liquidity remains a typed zero only after
   successful responses.
4. **FR coverage - FAIL**: FR-002/007/008 and NFR-002/003 remain blocked by
   Findings 1-3.
5. **Frozen surface - N/A**: no WP02 frozen/untouchable file was declared.
6. **Locked decision - FAIL**: unsafe raw payload acceptance and non-exact chain
   selection contradict mission/contract MUST clauses.
7. **Shared-file ownership - PASS WITH COORDINATION NOTE**:
   `scripts/build-provider-skills.mjs` belongs to WP01's map but its strict Awaken
   metadata shim is narrowly necessary for cycle-1 Finding 3;
   `scripts/provider-skill-entrypoints/awaken.ts` is necessary for Findings 1-2;
   `tests/integration/domain-read-routes.test.ts` only completes the mandatory
   exposure fixture. The unresolved `src/app.ts`/config composition touches the
   downstream WP06 boundary and must be coordinated before another review.
8. **Production fragility - FAIL**: the unconditional factory lookup creates a
   deterministic production failure for every non-empty position because the only
   application caller always supplies an empty map.

## Contract Round-Trip

- `contracts/provider-reader-recovery.md`: **FAIL** for AWAKEN-01 due to Findings
  1-3; page size, strict decimals, mandatory exposure and failure classification
  otherwise round-trip.
- `contracts/token-cap-proposal.md`: orthogonal to WP02.

## Verification Performed

- Focused built/route suite: 20/20 passed.
- `tests/security/domain-provider-boundary.test.ts`: 5/5 passed.
- Built probes: both liquidity requests use `skipCount=0` and
  `maxResultCount=20`; zero/duplicate pair matches reject; metadata and LP failure
  behavior match cycle-2 claims.
- Authenticated `buildApp()` config probe: status 200 pair route, exact configured
  token/spender present, but `factory:{}` and `router:{}`.
- Built non-empty liquidity probe using that application config: failed with
  factory unavailable before the LP read.
- Built cross-chain candidate probe: zero and duplicate reject; AELF+tDVV exact
  token/fee candidates without response `chainId` also reject instead of selecting
  the unique tDVV address.
- Built raw-payload probe: secret-bearing payload larger than 140 KB succeeded and
  projected one position.
- `git diff --check <mission-base>..HEAD`: passed. No production write, signer,
  wallet-context or raw-provider export was added.

## Dependency Coordination

WP06 depends on WP02. After fixes, WP06 must rebase/refresh to the new WP02 head.
Because the required production factory binding reaches application/config
composition, record explicit WP02/WP06 ownership coordination rather than allowing
WP06 to inherit the current broken reader contract.
