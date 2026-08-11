---
affected_files:
- src/adapters/tomorrowdao-adapter.ts
- src/adapters/domain-chain-read-adapter.ts
- src/adapters/contract-view-adapter.ts
- src/app.ts
- scripts/build-provider-skills.mjs
- scripts/provider-skill-entrypoints/tomorrowdao.ts
- tests/fixtures/provider-contracts/tomorrowdao.json
- tests/provider-contract/provider-contract-provenance.test.ts
cycle_number: 2
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/provider-contract/tomorrowdao-live-reader-contract.test.ts
reviewed_at: '2026-08-11T12:51:43Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 2

Verdict: REJECT

## Blocking Findings

### 1. The default production app cannot execute the authenticated proposal-context read

`TomorrowDaoAdapter.readProposalContext()` rejects before calling
`getTomorrowDaoProposalContext()` when `context.authToken` is absent
(`src/adapters/tomorrowdao-adapter.ts:339`). The default production factory does not
provide `authToken` (`src/app.ts:889`), and there is no production
`TOMORROWDAO_AUTH_TOKEN` configuration source. The only tokens found in the repository
are manually injected test and smoke fixtures.

Consequently, the production strict proposal/context flow always fails before
`/api/app/proposal/my-info`, even though the focused test passes by constructing the
adapter with `authToken: "provider-token"`
(`tests/provider-contract/tomorrowdao-live-reader-contract.test.ts:197`). This leaves
FR-003, FR-007, T006, and the cycle-1 production-wiring remediation incomplete.

Required remediation:

- Add an explicit, secret-safe TomorrowDAO authenticated-read configuration boundary,
  pass it through the default production factory, and define disabled/missing-token
  behavior without exposing the token.
- Add a default-app production-boundary test that reaches the strict context read and
  observes the authenticated upstream call. A manually constructed adapter is not
  sufficient evidence.

### 2. AbortSignal is dropped by the default contract-view path

The adapter adds the executor signal to `TomorrowDaoReadContext`
(`src/adapters/tomorrowdao-adapter.ts:441`), and the generated HTTP wrapper consumes it.
However, the default `DomainChainReadAdapter.createAwakenViewInvoker()` ignores the
invoker signal (`src/adapters/domain-chain-read-adapter.ts:76`). Its private `view()`
method and `ContractViewProviderInput` have no signal field
(`src/adapters/domain-chain-read-adapter.ts:531`,
`src/adapters/contract-view-adapter.ts:20`).

The timeout therefore rejects the outer operation while the underlying balance or
allowance contract view can continue. The cancellation test only hangs
`listTomorrowDaoNetworkProposals`; it does not exercise the default view invoker. This
violates NFR-001 and the explicit requirement that cancellation reaches HTTP and view
calls.

Required remediation:

- Carry `AbortSignal` through `AwakenViewInvoker`, `DomainChainReadAdapter.view()`,
  `ContractViewProviderInput`, and the concrete contract-view SDK call.
- Add a default-production-view cancellation test that hangs a balance or allowance
  read, observes the same signal being aborted, and confirms no work continues after
  timeout.

### 3. The runtime export surface has drifted from the authoritative provider contract

Cycle 2 exports `getTomorrowDaoTokenBalance` and
`getTomorrowDaoTokenAllowance` from the generated bundle
(`scripts/provider-skill-entrypoints/tomorrowdao.ts:37`) and admits them through the
runtime export allowlist (`src/adapters/tomorrowdao-adapter.ts:604`). The authoritative
versioned fixture still declares only four runtime exports and has no balance/allowance
source cases or read contracts
(`tests/fixtures/provider-contracts/tomorrowdao.json:8`,
`tests/fixtures/provider-contracts/tomorrowdao.json:66`). The provenance test preserves
the same four-export expectation
(`tests/provider-contract/provider-contract-provenance.test.ts:162`).

The provider-bundle test and provenance test now validate two incompatible definitions
of the TomorrowDAO runtime. This violates C-002 and the mission's living-contract rule;
the passing provider suite does not cross-check the built export surface against its
authoritative fixture.

Required remediation:

- Reconcile the pinned fixture, immutable upstream source evidence, runtime allowlist,
  and generated exports as one reviewed contract, or remove exports that are outside
  the approved contract.
- Add an exact cross-check between authoritative `runtimeExports` and the built bundle
  so future export drift becomes RED.

### 4. TomorrowDAO voter reads are implicitly coupled to Awaken configuration

The default TomorrowDAO network config obtains `tokenContract` from
`config.awaken.chains[chainId].contracts?.token` and otherwise installs
`UNCONFIGURED_TOKEN_CONTRACT` (`src/app.ts:895`). A valid TomorrowDAO read deployment
therefore cannot execute balance/allowance reads unless the unrelated Awaken provider
is also configured.

This undocumented cross-provider prerequisite conflicts with the service-decoupling
rule and can make FR-003/FR-007 permanently unavailable in a TomorrowDAO-only
deployment.

Required remediation:

- Give TomorrowDAO voter reads an explicit provider-neutral or TomorrowDAO-owned token
  contract configuration source, with validation and readiness reporting.
- Add a production configuration test proving TomorrowDAO strict reads do not require
  Awaken enablement or Awaken-owned settings.

## Requirement And Contract Round-Trip

- FR-003: FAIL - default production cannot establish authenticated current voter facts,
  and its balance/allowance dependency is not independently configurable.
- FR-007: FAIL - strict normalization is implemented, but the default production path
  cannot complete it.
- FR-008: PASS - route/service strict mode and fail-closed propagation are present.
- FR-013: PASS - no DAO-01 regression was found in the reviewed diff.
- NFR-001: FAIL - the 15-second maximum is enforced, but cancellation does not reach
  default contract-view I/O.
- NFR-002: FAIL - focused fixtures bypass the missing production auth/config wiring.
- NFR-003: FAIL - default deployment configuration cannot produce the required strict
  voter facts.
- C-001: PASS - focused behavior tests are deletion-sensitive for detail and context
  calls.
- C-002: FAIL - generated runtime exports exceed the authoritative pinned contract.
- `contracts/provider-reader-recovery.md`: FAIL - production-bound authenticated voter
  context and cancellable view reads remain incomplete.
- `contracts/token-cap-proposal.md`: N/A - Token cap behavior is outside WP03.

## Anti-Pattern Checklist

1. Dead code: PASS - strict proposal/context methods now have production route/service
   callers, although default production wiring prevents successful context execution.
2. Synthetic-fixture test: FAIL - focused tests inject a token and mock SDK/view
   directly, so they do not cover default production construction or view cancellation.
3. Silent empty return: PASS - no new undocumented silent empty return was found.
4. FR coverage: FAIL - FR-003/FR-007 and NFR-001/NFR-002/NFR-003 lack passing default
   production-bound evidence.
5. Frozen surface: N/A - no frozen or untouchable file was modified.
6. Locked decision: FAIL - the runtime export surface contradicts the authoritative
   pinned contract and cancellation does not reach all required I/O boundaries.
7. Shared-file ownership: PASS - cycle-2 activity records the production-boundary and
   bundle changes; no uncoordinated modification of another WP's owned behavior was
   found. WP06's exact-14 consumption remains outside this remediation.
8. Production fragility: FAIL - a missing token deterministically triggers a fail-loud
   exception in the default production path because the factory never supplies it.

## Positive Findings

- Strict proposal reads now enforce offset 0, maximum 20, complete-page evidence,
  exact-one proposal identity, `ACTIVE` status, target/method equality, and future
  matching expiry.
- Strict context reads validate proposal, DAO, voter, and chain identity, and obtain
  voting power, balance, and allowance through distinct upstream package functions.
- TomorrowDAO timeout configuration now rejects values above 15,000 ms, and HTTP SDK
  calls receive the executor signal.
- Raw provider payloads remain projected, and no signer, private-key, generic dispatch,
  or write-capable TomorrowDAO export was added.

## Gate Results

- Focused TomorrowDAO/provider route/bundle tests: 51/51 passed.
- Provider-contract suite: 473 passed, 1 skipped.
- Security: 91/91 passed; secret health: 2 passed, 6 skipped; secret scan passed.
- Full suite: 2122 passed, 19 skipped.
- Typecheck, lint, build, provider runtime smoke, API docs check, dependency policy,
  and `git diff --check`: PASS.
- Reviewer deletion mutation: removing the strict detail call produced 9/28 failures;
  removing the proposal-context call produced 7/28 failures. Both mutations were
  restored and the lane implementation diff returned clean.
