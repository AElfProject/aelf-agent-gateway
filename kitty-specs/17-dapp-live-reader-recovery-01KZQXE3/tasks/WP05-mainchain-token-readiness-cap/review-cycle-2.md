---
affected_files:
- src/adapters/domain-chain-read-adapter.ts
- src/domain/live-case-readiness.ts
- src/schemas/token-lifecycle.ts
- src/services/token-lifecycle-service.ts
- tests/integration/runtime-composition.test.ts
- tests/provider-contract/token-chain-prerequisite-provider.test.ts
- tests/unit/live-case-readiness-service.test.ts
cycle_number: 2
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/provider-contract/token-chain-prerequisite-provider.test.ts tests/unit/live-case-readiness-service.test.ts
reviewed_at: '2026-08-11T13:35:35Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 2

Verdict: REJECT

## Blocking Findings

### 1. The cap still derives policy components from current wallet exposure

`DomainChainReadAdapter.readCurrentTokenState()` copies the current ELF allowance into
both `paymentAllowanceRaw` and `allowanceCapRaw`
(`src/adapters/domain-chain-read-adapter.ts:223`,
`src/adapters/domain-chain-read-adapter.ts:227`). The service then requires those two
values to be identical (`src/services/token-lifecycle-service.ts:2369`) while the cap
domain requires `allowanceCapRaw` to equal the SEED price
(`src/domain/live-case-readiness.ts:504`). A normal pre-approval wallet with current
allowance `0` therefore cannot receive the exact allowance cap it would need: an
authenticated default-route reviewer probe returned `502
TOKEN_PROVIDER_INVALID_RESPONSE` instead of an `UNAPPROVED` proposal.

The reserve is also not a current required post-operation reserve. It is calculated as
the wallet balance minus SEED price, both fees, and allowance cap
(`src/services/token-lifecycle-service.ts:2535`). Because `maximumExposureRaw` adds
those same components back (`src/domain/live-case-readiness.ts:512`), the emitted
maximum exposure is algebraically equal to the wallet's entire current ELF balance.
Increasing only unused balance from `406000000` to `506000000` increased
`reserveRaw` from `3000000` to `103000000` and widened the cap by exactly
`100000000` in an independent production-shaped probe.

This is neither an exact required allowance cap nor the required post-operation
reserve defined by the data model. It makes a cap unavailable in the usual zero-
allowance state and otherwise offers the operator the wallet balance as the maximum
exposure. It violates FR-005, FR-012, T009, and the Token cap contract.

Required remediation:

- Keep current allowance as a funding observation and derive the exact required
  allowance cap independently from the immutable purchase requirement.
- Source a bounded required reserve from reviewed current policy/state; do not infer
  it as all unused wallet funds.
- Add default-route metamorphic coverage for zero/below/excess current allowance and
  for balances above the minimum, proving unused funds cannot widen the proposal.

### 2. Missing purchase evidence still becomes fabricated false/empty SEED facts

When `purchasePrepareId` is absent, the service still constructs
`purchaseConfirmed: false`, empty SEED identities, and `balanceRaw: "0"` without a
SEED ownership read (`src/services/token-lifecycle-service.ts:330`). The public schema
explicitly permits the empty SEED identity (`src/schemas/token-lifecycle.ts:410`), and
the new authenticated default-route test locks that synthetic output
(`tests/provider-contract/token-chain-prerequisite-provider.test.ts:245`).

No successful identity-bound chain observation proved SEED absence, so
`creatorAuthority` is also derived from missing input rather than current authority.
This is the exact cycle-1 Finding 2 behavior that the required remediation prohibited.
It violates FR-005, FR-008, T010, and the provider-reader rule against fabricated
false/zero facts after missing evidence.

Required remediation:

- Represent absent purchase evidence as unavailable/not-run evidence, or require the
  exact confirmed purchase reference before emitting TOKEN-03 ownership/authority
  facts.
- Emit false only after a successful identity-bound read proves the relevant fact is
  false; do not make an empty SEED identity a valid production observation.
- Add application-level deletion coverage proving the SEED ownership reader cannot be
  removed while the route continues to return the same typed facts.

### 3. Production AELF node transport errors do not reach the new taxonomy

`readConfirmedTransaction()` catches every `aelfNode.getTransactionResult()` failure
and replaces it with the same generic integrity `Error`
(`src/adapters/domain-chain-read-adapter.ts:727`). The service's new branch for
`AelfNodeProviderUnavailableError` (`src/services/token-lifecycle-service.ts:2916`)
is therefore unreachable through the default `DomainChainReadAdapter`.

An independent probe injected a real `AelfNodeProviderUnavailableError` into the
production adapter; `resolveConfirmedSeed()` returned the generic confirmed-evidence
error instead. The green taxonomy test mocks `resolveConfirmedSeed()` directly with a
`GatewayHttpError` (`tests/unit/live-case-readiness-service.test.ts:537`), so it does
not exercise this production relationship. It also expects transport unavailability
to become `TOKEN_EXTERNAL_PREREQUISITE_BLOCKED`, while the locked plan requires
transport/timeout read failures to remain the gate-defect path rather than a typed
current-world prerequisite.

This leaves transport and integrity/schema failures indistinguishable in production
and violates FR-008, NFR-003, and cycle-1 Finding 3's diagnostic requirement.

Required remediation:

- Preserve a narrowly typed node-unavailable error across the adapter boundary and
  map transport/timeout to the mission's sanitized read-defect taxonomy.
- Reserve external-prerequisite results for successful typed reads that establish a
  current-world prerequisite is absent.
- Add a default service plus `DomainChainReadAdapter` test for real node transport
  unavailability, alongside the existing identity/schema cases.

## Cycle 1 Closure

- Finding 1: PASS. Buy method/input, `issueTo`, `SeedCreated` Token/owner identity,
  exact-one event, current SEED Token info and balance are now bound and mutation-
  sensitive.
- Finding 2: FAIL. Fee/proxy/current allowance reads were added, but cap component
  semantics are incorrect and missing purchase evidence still fabricates SEED facts.
- Finding 3: FAIL. Integrity/schema resolver outputs are no longer broadly converted
  to external blockers, but production AELF node transport identity is swallowed and
  the selected external classification contradicts the locked defect rule.
- Finding 4: PARTIAL. A default service plus adapter route test now exists, but it
  codifies the cap and missing-SEED defects, and the resolver taxonomy test remains a
  private-method mock rather than a production relationship.

## Requirement And Contract Round-Trip

- FR-005: FAIL - exact cap/reserve semantics and current SEED ownership/authority are
  not established.
- FR-006: PASS - create/sync confirmation remains transaction and current-state bound;
  quote availability does not confirm creation.
- FR-008: FAIL - missing evidence becomes fabricated facts and node transport taxonomy
  is not preserved through production composition.
- FR-012: FAIL - authorization stays `UNAPPROVED`, but the supposedly complete current
  cap is derived from current allowance and the entire wallet balance.
- FR-013: PASS - no TOKEN-01/TOKEN-04 replay or truthful-outcome regression was found.
- NFR-003: FAIL - the independent cap and production transport probes fail closed for
  the wrong reason or lose required diagnostic identity.
- NFR-005: PASS - Token exposure remains independent of the ordinary budget and
  defaults to `UNAPPROVED`.
- NFR-008: PASS - no secret, raw provider payload, signed data, or private path leak was
  found.
- C-004: PASS - public prepare/send/status behavior remains backward compatible.
- C-007: PASS - the readiness route remains read-only and grants no MainChain write.
- `contracts/token-cap-proposal.md`: FAIL - the structural checked sum and
  `UNAPPROVED` boundary pass, but required allowance/reserve inputs are not exact cap
  components.
- `contracts/provider-reader-recovery.md`: FAIL for TOKEN-03 ownership/authority and
  transport-defect semantics.

## Route, Security, And Scope Review

- Authenticated wallet scoping, closed query DTO, hidden catalog posture, raw payload
  projection, and zero prepare/approval/sign/send/write calls: PASS.
- Immutable Buy/SeedCreated/create input, chain, owner, contract, Token and proxy
  identity validation: PASS and mutation-sensitive.
- Runtime-composition test fixture is outside the nominal WP05 file map, but the WP
  activity log explicitly records the approved fixture-only coordination and no WP06
  production composition was changed: PASS.
- Lane implementation diff was restored after every reviewer mutation; only Spec
  Kitty's untracked `.spec-kitty/` runtime directory remains.

## Anti-Pattern Checklist

1. Dead code: PASS - new read methods have production callers through the registered
   Token lifecycle service and authenticated route.
2. Synthetic-fixture test: FAIL - the resolver taxonomy coverage bypasses the default
   adapter, and the production-shaped route test codifies synthetic missing-SEED facts.
3. Silent empty return: PASS - no undocumented catch-and-return-empty branch was added.
4. FR coverage: FAIL - FR-005/FR-008/FR-012 and NFR-003 are not established by the
   green suite.
5. Frozen surface: N/A - no frozen or untouchable file was modified.
6. Locked decision: FAIL - missing evidence becomes false/zero facts and transport is
   treated as an external prerequisite instead of the locked defect path.
7. Shared-file ownership: PASS - the out-of-map runtime fixture has an explicit WP06
   boundary/coordination note.
8. Production fragility: PASS - new fail-loud checks are appropriate; the blocker is
   catch-and-reclassification and incorrect derivation, not an unsafe bare raise.

## Positive Findings

- Buy/SeedCreated immutable identity binding closes the arbitrary Token relabeling
  vulnerability from cycle 1.
- Current ELF balance/allowance, AELF/tDVV Token info, method fees and proxy configuration
  are read through the default adapter, with deletion-sensitive route coverage.
- Confirmed create validation remains exact across method/input, Token metadata/owner,
  proxy issuer and proxy hash.
- Cap output is immutable, checked for bounded integer overflow, never unlimited, and
  always `UNAPPROVED`; the route crosses no write-capable boundary.

## Gate Results

- Focused provider/readiness tests: 144/144 passed.
- Provider-contract suite: 471 passed, 1 skipped.
- Security: 91/91 passed; secret health: 2 passed, 6 skipped.
- Full suite: 2126 passed, 19 skipped.
- Typecheck, lint, build, provider runtime smoke, API docs, 72-operation catalog,
  completion audit, dependency policy, secret scan and `git diff --check`: PASS.
- Reviewer cap-component deletion: RED as required; restored.
- Reviewer chain/contract/SEED identity mutations: all RED as required; restored.
- Reviewer boundary probes: zero allowance, unused-balance widening and real AELF node
  transport identity all RED; all temporary test changes were removed.
- Charter `section:code-review-checklist`: unavailable in this project; command returned
  no matching section.
