---
affected_files:
- src/adapters/tomorrowdao-adapter.ts
- src/schemas/dao-read.ts
- src/services/dao-read-service.ts
- tests/integration/domain-read-routes.test.ts
- tests/provider-contract/tomorrowdao-live-reader-contract.test.ts
cycle_number: 1
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command: rg -n 'getReviewedActiveProposal' src scripts tests
reviewed_at: '2026-08-11T11:38:32Z'
reviewer_agent: codex:gpt-5:reviewer-renata:reviewer
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 1

Verdict: REJECT

## Blocking Findings

### 1. The strict proposal reader is dead code and DAO-02 still uses the permissive production path

`TomorrowDaoAdapter.getReviewedActiveProposal()` implements the intended bounded
list/detail/exact-one checks (`src/adapters/tomorrowdao-adapter.ts:180`), but it has zero
production callers. The only call sites are in
`tests/provider-contract/tomorrowdao-live-reader-contract.test.ts`.

The actual `DAO-02` reader calls only detail and context routes
(`scripts/live-acceptance.ts:886`). It accepts `PENDING` and `OPEN` as active
(`scripts/live-acceptance.ts:907`), checks only that the returned target is globally
allowlisted rather than matching both target and method to the reviewed proposal
(`scripts/live-acceptance.ts:911`), hard-codes the output chain
(`scripts/live-acceptance.ts:922`), and substitutes reviewed/static values when live
expiry, allowance, or voting power are missing (`scripts/live-acceptance.ts:913`,
`scripts/live-acceptance.ts:926`, `scripts/live-acceptance.ts:929`). It never performs
the required bounded proposal-list read.

An independent deletion mutation replaced `getReviewedActiveProposal()` with an
unconditional throw. The production-shaped route/composition selection still passed
22/22 tests. The mutation was restored and the lane diff returned clean. This proves
the focused strict-reader tests are not deletion-sensitive for the production path.

This violates FR-003, FR-007, FR-008, NFR-002, NFR-003, T005, T006, and the plan's
locked rule that live responses independently match proposal identity. Missing or
malformed provider facts can currently become an apparent `BLOCKED_EXTERNAL` outcome
instead of `NOT_RUN/GATE_DEFECT`.

Required remediation:

- Bind `DAO-02` production composition to a bounded list (maximum 20), detail, and
  context flow that selects exactly one current `ACTIVE` proposal and verifies chain,
  proposal ID, target, method, future expiry, DAO ID, and voter address.
- Remove request/reviewed-value and static zero fallbacks for targeted facts. A missing,
  malformed, stale, or identity-drifted response must fail as a gate defect.
- Add a default production-composition test that observes all live calls and fails when
  the list/detail/context call, proposal identity filter, target/method match, or strict
  status check is deleted.

### 2. Strict voter context depends on fields absent from the pinned provider contract

The approved TomorrowDAO fixture guarantees only `data.voteAmount` for
`/proposal/my-info` (`tests/fixtures/provider-contracts/tomorrowdao.json:92`). The
strict adapter nevertheless requires `balance` and `allowance` in that same payload
(`src/adapters/tomorrowdao-adapter.ts:320`).

The pinned official `@tomorrowdao/agent-skills@0.2.0` source returns a generic object
from `daoProposalMyInfo`, while separately exporting curated balance and allowance
reads (`src/domains/dao.ts:405` in that package). Its MCP surface registers
`tomorrowdao_dao_token_balance_view` and
`tomorrowdao_dao_token_allowance_view` as distinct reads. The new synthetic SDK fixtures
add `balance` and `allowance` to proposal context, but that shape has no support in the
versioned provider contract.

As a result, a conforming live `/proposal/my-info` response can be rejected permanently,
and the tests cannot demonstrate current balance/allowance recovery required by FR-003,
FR-007, NFR-002, NFR-003, and T006.

Required remediation:

- Obtain balance and allowance through pinned curated reads that actually establish
  those fields, bound to the same chain, voter, token, and spender identities; or update
  provider provenance only if public immutable evidence proves these fields are part of
  `/proposal/my-info`.
- Add contract-accurate production-boundary tests where proposal context contains only
  its pinned required fields and balance/allowance arrive from their real read
  boundaries. Deleting either read must make DAO-02 fail closed.

### 3. Provider-returned chain and complete-page identity are not required

`assertProviderChain()` accepts a missing provider chain
(`src/adapters/tomorrowdao-adapter.ts:428`), after which list/detail/context projections
emit the requested chain. `listNetworkProposals()` also substitutes `items.length` when
`totalCount` is absent and does not reject a partial page where `totalCount` exceeds the
returned item count (`src/adapters/tomorrowdao-adapter.ts:143`). Exact-one selection is
therefore limited to whichever incomplete page the provider returned.

Independent probes confirmed that strict reads return `chainId: "tDVV"` when provider
list/detail/context payloads omit chain identity, and accept `totalCount: 25` with one
item returned for a maximum-20 request. The implementation cannot prove exact-chain or
exactly-one identity under either response.

This violates FR-003, FR-007, NFR-002, NFR-003, T005, and the provider contract's
`exact-chain`, `bounded-page`, and `no-first-item-selection` invariants.

Required remediation:

- Require independently returned chain identity at every strict list/detail/context
  boundary rather than projecting request identity as evidence.
- Require valid provider page metadata and reject incomplete pages that cannot establish
  exactly-one reviewed proposal. Add missing-chain, missing-total, and partial-page RED
  cases through the same production-bound path.

### 4. TomorrowDAO timeout configuration exceeds the 15-second maximum and does not cancel the SDK request

`loadCircuitConfig()` accepts any positive timeout
(`src/config/domain-providers.ts:432`), and production passes that value directly to the
TomorrowDAO adapter (`src/app.ts:882`). A reviewer probe confirmed
`TOMORROWDAO_PROVIDER_TIMEOUT_MS=60000` resolves successfully to 60 seconds, violating
NFR-001's maximum of 15 seconds.

The executor's abort signal is checked only before and after the SDK operation
(`src/adapters/tomorrowdao-adapter.ts:340`); it is not propagated into the SDK request
context. The caller can time out while the underlying HTTP request continues consuming
resources.

Required remediation:

- Reject or cap TomorrowDAO provider timeouts above 15,000 ms and test both the boundary
  and an over-limit configuration.
- Propagate cancellation to the underlying provider request and prove with a timeout
  test that the request is aborted while the public error remains sanitized.

## Requirement And Contract Round-Trip

- FR-003: FAIL - DAO-02 does not execute bounded list/detail/context reads end to end or
  establish current balance/allowance from the pinned provider contract.
- FR-007: FAIL - production still emits request/static fallbacks and bypasses strict
  normalization.
- FR-008: FAIL - schema/composition omissions can be evaluated as external blockers
  instead of gate defects.
- FR-013: PASS - no regression was found in the existing DAO-01 revalidation path.
- NFR-001: FAIL - timeout configuration can exceed 15 seconds and provider I/O is not
  cancelled.
- NFR-002: FAIL - deletion of the strict reader leaves production-shaped coverage green.
- NFR-003: FAIL - missing chain, partial-page, and unsupported context shapes do not all
  fail closed at the correct boundary.
- C-001: FAIL - adapter-level RED/GREEN evidence exists, but the required production
  boundary remains untested and disconnected.
- C-002: PASS - no generic dispatch, signer, wallet context, write export, or raw provider
  object exposure was introduced.
- `contracts/provider-reader-recovery.md`: FAIL - DAO-02 does not satisfy mandatory
  bounded list/detail, exact active eligibility, target/method, voter context, and
  balance/allowance observations within the 15-second contract.
- `contracts/token-cap-proposal.md`: N/A - Token cap behavior is outside WP03.

## Anti-Pattern Checklist

1. Dead code: FAIL - `getReviewedActiveProposal()` has no production caller.
2. Synthetic-fixture test: FAIL - focused tests call the strict adapter directly, while
   production composition uses a permissive detail/context path; deletion mutation stays
   green.
3. Silent empty return: PASS - no new undocumented silent empty return was found.
4. FR coverage: FAIL - FR-003/FR-007/FR-008 and NFR-001/NFR-002/NFR-003 are not covered
   or satisfied end to end.
5. Frozen surface: N/A - no frozen or untouchable file was modified.
6. Locked decision: FAIL - request/static fallbacks contradict the prohibition on
   targeted static false/zero facts and independent live identity matching.
7. Shared-file ownership: PASS - the out-of-map integration test has an explicit commit
   rationale, and no uncoordinated shared implementation file was found in WP03.
8. Production fragility: PASS - new strict validation throws have an appropriate
   fail-loud rationale and are sanitized at the provider boundary; the blockers are
   missing wiring, unsupported assumptions, and incomplete cancellation.

## Positive Findings

- Adapter-level focused coverage correctly rejects zero/multiple proposal matches,
  non-ACTIVE status, detail identity/target/method/expiry drift, context proposal/DAO/
  voter drift, and missing strict numeric facts for its synthetic SDK shape.
- Route/service page bounds enforce `1..20`, raw provider payloads are projected rather
  than returned, and no write-capable TomorrowDAO import was added.
- The out-of-map integration fixture/test edit is documented in commit `c6d9f16`.

## Gate Results

- Focused TomorrowDAO provider plus route tests: 24/24 passed.
- Readiness plus production-composition selection: 66/66 passed, subject to the dead-path
  limitation above.
- Provider-contract suite: 463 passed, 1 skipped.
- Security suite: 91/91 passed; typecheck passed.
- Build, provider runtime smoke, API docs check, dependency policy audit, secret scan,
  and `git diff --check`: PASS.
- Full suite concurrent run: 2095 passed, 19 skipped, 3 timeout failures. The three files
  were rerun serially and passed 120/120; the failures were resource-contention timeouts,
  not stable regressions.
- Reviewer deletion mutation: strict proposal reader forced to throw; relevant
  route/production-composition tests remained 22/22 green. Mutation restored and lane
  implementation diff clean.
