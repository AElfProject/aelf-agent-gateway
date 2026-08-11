---
affected_files:
- src/adapters/domain-chain-read-adapter.ts
- src/domain/live-case-readiness.ts
- src/routes/token-lifecycle.ts
- src/schemas/token-lifecycle.ts
- src/services/token-lifecycle-service.ts
- tests/provider-contract/token-chain-prerequisite-provider.test.ts
- tests/unit/live-case-readiness-service.test.ts
cycle_number: 1
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: pnpm vitest run tests/provider-contract/token-chain-prerequisite-provider.test.ts tests/unit/live-case-readiness-service.test.ts
reviewed_at: '2026-08-11T11:54:51Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 1

Verdict: REJECT

## Blocking Findings

### 1. Confirmed SEED evidence is not bound to the requested Token identity

`DomainChainReadAdapter.resolveConfirmedSeed()` verifies the transaction chain, tx ID,
owner, and SymbolRegister target, then extracts any `SEED-*` text from a
`SeedCreated`/`TokenCreated` log (`src/adapters/domain-chain-read-adapter.ts:203`,
`src/adapters/domain-chain-read-adapter.ts:952`). It never verifies the purchase
transaction method or decodes its immutable input to establish which Token symbol the
SEED belongs to. The returned `tokenSymbol` is copied directly from the request
(`src/adapters/domain-chain-read-adapter.ts:249`).

An independent reviewer test reused the same confirmed purchase transaction and changed
only `tokenSymbol` from `AGENT` to `OTHER`. The call resolved successfully as:

```text
{ seedSymbol: "SEED-321", tokenSymbol: "OTHER", ... }
```

It should have rejected identity drift. The reviewer test was removed after the probe,
the original focused test returned green, and the lane implementation diff is clean.
This leaves an arbitrary SEED purchase transaction capable of satisfying a different
Token identity after persisted/provider drift. It violates FR-005, NFR-003, T010, and
the exact SEED identity requirement.

Required remediation:

- Verify the confirmed purchase method and immutable transaction input/event contract,
  and bind the resulting SEED symbol to the requested Token symbol rather than copying
  request identity into provider evidence.
- Add the reviewer mutation as permanent coverage, together with wrong purchase method,
  wrong purchased Token identity, and ambiguous/multiple SEED event cases.

### 2. Current authority, configuration, SEED absence, fee, and reserve facts are request-derived or static

The readiness route accepts `purchaseFeeCapRaw`, `createFeeCapRaw`, `reserveRaw`, and
`allowanceCapRaw` from the HTTP query (`src/schemas/token-lifecycle.ts:224`). The service
passes those request values directly into the cap (`src/services/token-lifecycle-service.ts:293`);
no chain/provider read establishes current purchase fee, create fee, reserve, or the
independent exact allowance cap.

The same service hard-codes `creatorAuthority: true` and
`configurationCurrent: true` (`src/services/token-lifecycle-service.ts:360`). When no
purchase reference is supplied it emits `purchaseConfirmed: false`, empty SEED
identities, and `balanceRaw: "0"` without a SEED ownership read
(`src/services/token-lifecycle-service.ts:317`). `createSyncedOnTdvv` likewise starts as
static false and only changes when an optional create prepare reference is supplied.

The current-state adapter does perform useful exact AELF ELF balance/allowance and AELF/
tDVV `GetTokenInfo` reads, but it has no authority/configuration/fee/reserve observation.
Configured addresses and an EOA wallet do not independently prove current creator
authority or on-chain configuration.

This violates FR-005, FR-008, T009, T010, and the provider-reader contract requiring
current funding/reserve, complete cap, confirmed SEED ownership, creator authority, and
symbol/config/fee state. It can turn a missing reader into a plausible typed prerequisite
instead of `NOT_RUN/GATE_DEFECT`.

Required remediation:

- Source fee caps, reserve, exact allowance cap, creator authority, and configuration
  from reviewed current read boundaries, or explicitly bind immutable operator policy
  inputs to an independently versioned/current policy contract if they are intentionally
  caps rather than provider facts.
- Do not emit false/zero SEED or sync facts merely because optional prepare references
  are absent. Represent missing evidence through the gate-defect/input boundary, then
  emit false only after a successful identity-bound read proves absence.
- Add application-level tests that mutate/delete each current read and show the route
  fails closed instead of returning the same static facts.

### 3. Identity and schema failures are reclassified as external prerequisites

Both confirmed SEED and confirmed create reads catch every resolver error and replace it
with retriable `TOKEN_EXTERNAL_PREREQUISITE_BLOCKED`
(`src/services/token-lifecycle-service.ts:1615`,
`src/services/token-lifecycle-service.ts:1689`). The caught errors include malformed
provider payloads, wrong chain/tx/owner/target, decoded create-input drift, wrong Token
owner, proxy drift, and SEED identity failures. Those are schema/composition defects or
integrity failures, not successful typed external-prerequisite evaluations.

This violates FR-008 and NFR-003. It also defeats diagnostics by erasing the distinction
between unavailable external state and fail-closed identity/schema rejection.

Required remediation:

- Preserve validated integrity/schema/provider failures as the private gate-defect path.
  Map only a narrowly typed, explicitly recognized absence/unavailability result to an
  external prerequisite.
- Add service/route tests for wrong transaction identity, malformed resolver output, and
  transport unavailability and assert their distinct sanitized classifications.

### 4. Green tests lock synthetic facts and miss the failing production relationships

The service test mocks `readCurrentTokenState()` with a complete literal, supplies all
fee/reserve/cap values from the request, and explicitly expects the hard-coded
authority/configuration and false SEED/sync facts
(`tests/unit/live-case-readiness-service.test.ts:386`). The route test replaces the
entire service with a mock (`tests/unit/live-case-readiness-service.test.ts:542`). The
provider tests exercise adapter methods directly but omit the purchase Token identity
mutation above and do not exercise service error classification.

The tests are useful at their individual layers, but they do not establish the
production relationship from authenticated route through default service and
`DomainChainReadAdapter`. This fails deletion-sensitive FR coverage for FR-005 and
NFR-003.

Required remediation:

- Add a production-shaped authenticated application test using the default service and
  adapter, observe each exact current read, and prove deletion or identity mutation of
  any required read fails closed.
- Keep route schema tests, but do not use a mocked service response as evidence that the
  cap and readiness facts are live-derived.

## Requirement And Contract Round-Trip

- FR-005: FAIL - several mandatory current facts are static/request-derived, and SEED
  evidence is not bound to exact Token identity.
- FR-006: PASS - the new confirmed-create resolver requires an exact AELF transaction
  plus tDVV Token/proxy reads; quote availability alone does not confirm creation.
- FR-008: FAIL - resolver identity/schema failures are collapsed into a retriable
  external prerequisite.
- FR-012: PASS - cap output and current fact types remain `UNAPPROVED`; no ordinary
  2-ELF budget or prior approval is reused.
- FR-013: PASS - no WP05 regression was found in TOKEN-01 or TOKEN-04 behavior.
- NFR-003: FAIL - the reviewer Token-symbol mutation succeeds and malformed resolver
  failures are classified incorrectly.
- NFR-005: PASS - Token exposure remains independent and unapproved.
- NFR-008: PASS - security/secret scans found no private material or raw response leak.
- C-004: PASS - existing prepare/send/status behavior remains backward compatible in
  integration and full-suite coverage.
- C-007: PASS - the new route is read-only and does not imply approval or execute a
  MainChain write.
- `contracts/token-cap-proposal.md`: FAIL overall. Structural immutability, checked
  bounded sum, exact non-unlimited allowance, run/quote/contract/expiry binding, and
  `UNAPPROVED` output pass, but fee/reserve/cap inputs are not established as current
  reviewed facts.
- `contracts/provider-reader-recovery.md`: FAIL for TOKEN-02/03 current reserve,
  confirmed SEED identity, authority, configuration, and fee observations.

## Route, Security, And Scope Review

- The hidden readiness route is registered in the production app, requires bearer
  identity, scopes wallet lookup to the authenticated owner, rejects additional query
  properties, and stays out of the public 72-operation catalog: PASS.
- No read path calls prepare, approval, signing, dispatch, send, broadcast, sync, issue,
  or a skill write export: PASS.
- Public DTOs are closed and raw provider/transaction payloads are not returned: PASS.
- WP05's three commits modify only its seven declared code/test surfaces. Mission-base
  fixture/provenance additions are the WP01 dependency, not WP05 scope: PASS.
- The legacy TOKEN-02/03 fact unions add compatibility complexity, but no standalone
  blocker was found beyond the correctness issues above.

## Anti-Pattern Checklist

1. Dead code: PASS - every new public method has a production call chain through the
   registered authenticated readiness route.
2. Synthetic-fixture test: FAIL - service/route tests lock mocked/static facts and miss
   the exact SEED transaction-to-Token relationship and default error mapping.
3. Silent empty return: PASS - no undocumented catch-and-return-empty branch was added.
4. FR coverage: FAIL - FR-005/FR-008 and NFR-003 are not satisfied or deletion-sensitive
   end to end.
5. Frozen surface: N/A - no frozen or untouchable file was modified.
6. Locked decision: FAIL - static authority/configuration/absence facts and request-only
   cap components contradict the locked current-read/fail-defect decisions.
7. Shared-file ownership: PASS - lane-e is WP05-exclusive and its changes remain within
   declared ownership; dependency fixture changes are attributable to WP01.
8. Production fragility: PASS - new fail-loud validation throws are appropriate; the
   blocker is overly broad catch-and-reclassification rather than an unsafe bare raise.

## Positive Findings

- `TokenCapProposal` is frozen, bound to run/quote/contract/expiry, sums all five bounded
  components with `bigint`, rejects signed-int64 overflow and unlimited allowance, and
  always emits `UNAPPROVED`.
- Current funding reads bind exact AELF ELF balance/allowance and both AELF/tDVV Token
  info to configured contracts and wallet identity.
- Confirmed create validation checks the AELF transaction method/input and current tDVV
  Token/proxy state; quote availability is not used as create confirmation.
- Public API compatibility, secret hygiene, raw-payload projection, and read-side
  zero-write boundaries are preserved.

## Gate Results

- Focused provider/readiness/lifecycle tests: 222/222 passed.
- Provider-contract suite: 452 passed, 1 skipped.
- Security: 91/91 passed; secret health: 2 passed, 6 skipped.
- Full suite: 2102 passed, 19 skipped.
- Typecheck, lint, build, provider runtime smoke, catalog verification, API docs,
  dependency policy, secret scan, completion audit, and `git diff --check`: PASS.
- Coverage execution ran all 2102 tests successfully. Command exit 1 is solely the
  pre-existing `scripts/live-acceptance.ts` per-file threshold (94.69% lines versus 95%,
  85.9% branches versus 90%); WP05 does not modify that WP06-owned file, so it is not
  counted as a WP05 regression.
- Reviewer mutation: same confirmed purchase tx plus `tokenSymbol: "OTHER"` incorrectly
  resolved; restored original selected test passed and the lane implementation diff is
  clean.
