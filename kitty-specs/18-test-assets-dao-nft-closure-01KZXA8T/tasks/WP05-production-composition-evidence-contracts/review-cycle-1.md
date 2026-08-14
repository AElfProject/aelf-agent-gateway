---
affected_files:
- package.json
- scripts/fixture-closure.ts
- scripts/fixture-plan-builder.ts
- scripts/publish-fixture-evidence.ts
- tests/ops/fixture-candidate-preflight.test.ts
- tests/security/fixture-evidence-boundary.test.ts
- tests/contract/fixture-evidence-contract.test.ts
cycle_number: 1
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  pnpm fixture:closure -- --preflight-only --plan /tmp/nonexistent-reviewed-plan.json --ledger /tmp/nonexistent-private-ledger.json
reviewed_at: '2026-08-14T08:31:42Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 1

Verdict: reject and return to planned.

## Blockers

1. **The shipped candidate CLI cannot run the required default preflight.**

   `package.json` maps `fixture:closure` to `scripts/fixture-closure.ts`, but the
   production entrypoint at `scripts/fixture-closure.ts:397-402` still calls
   `runFixtureClosureCli()` without a `FixtureClosureCliComposition`.
   `runFixtureClosureCli()` therefore exits through the fixed
   "production composition unavailable" branch at lines 202-204 before it
   parses the plan or calls any readiness boundary. The documented command
   exits 1 and never performs the required read-only readiness preflight.

   The test at `tests/ops/fixture-candidate-preflight.test.ts:11-37` calls the
   standalone `runFixtureCandidatePreflight()` function directly with literal
   fake callbacks. It does not execute `pnpm fixture:closure`, the production
   main module, `buildApp`, or `extensionSeams.fixtureCandidate`. Consequently
   it cannot detect the missing CLI composition. Wire the production candidate
   CLI to the isolated disabled/LOCAL/no-Mobile composition and prove the real
   default command calls readiness while prepare/sign/send/broadcast remain
   zero. Execution must continue to require a matching run acknowledgement.

2. **The exact-14 bridge accepts missing or mismatched predecessor evidence.**

   `bridgeConfirmedFixturesToExact14()` at
   `scripts/publish-fixture-evidence.ts:318-414` validates the new fixture and
   the 14-row base catalog, but never parses or validates `previousEvidence`.
   Line 411 returns that value unchanged. An empty `cases` array, a missing
   `CORE-01`, a non-PASS/non-confirmed CORE fact, or a mismatched predecessor
   revision is accepted.

   A diagnostic negative test with `previousEvidence.cases=[]` failed because
   the function did not throw. Validate the predecessor evidence and its
   immutable confirmed facts before producing a fresh plan. Add missing,
   mismatched, non-confirmed, and preserved `CORE-01` cases. Readiness or a
   provider response must never be promoted to PASS.

3. **The evidence security tests are not deletion-sensitive.**

   Temporarily deleting the production
   `assertNoForbiddenFixtureContent(value)` call from
   `parsePublicFixtureEvidence()` left both
   `tests/security/fixture-evidence-boundary.test.ts` and
   `tests/contract/fixture-evidence-contract.test.ts` green: 2 files, 9 tests
   passed. The tests add forbidden values as unknown root keys, so the generic
   `exactKeys()` check rejects them even when the dedicated private-path,
   credential, signed/raw-provider, internal-ID, and stack scanner is absent.

   Add allowed-field adversarial values and serialized JSON/Markdown cases
   that fail only because the dedicated scanner is active. Load and round-trip
   `contracts/fixture-evidence.schema.json` so schema drift or deletion also
   fails the contract suite.

## Verification

- Baseline focused suite: 8 files, 44 tests passed.
- Production CLI reproduction: exited 1 with "production composition
  unavailable" before plan/readiness access.
- Predecessor diagnostic: 1 expected rejection failed, 7 existing tests passed.
- Forbidden-scan deletion test: 2 files, 9 tests still passed, confirming the
  deletion-sensitive coverage gap.
- All temporary diagnostic edits were restored; lane-e has no tracked diff.
- Independent full/static/release reruns were not started after the blockers
  became conclusive and the coordinator requested immediate state transition.
  The implementation handoff records `verify:release` as externally blocked by
  absent `GATEWAY_POSTGRES_TEST_DSN`; this review does not recast that residual
  as an implementation failure.

## Anti-pattern Checklist

1. Dead code: **FAIL** - `runFixtureCandidatePreflight()` has no production
   caller; only the focused test invokes it.
2. Synthetic-fixture test: **FAIL** - fake callbacks bypass the shipped CLI,
   and forbidden-key fixtures do not depend on the dedicated scanner.
3. Silent empty return: **PASS** - no unexplained empty-return failure path was
   found in the WP05 production additions.
4. FR coverage: **FAIL** - T023/FR-014 preflight and T026 predecessor rejection
   are not exercised through their required behavior.
5. Frozen surface: **PASS** - the canonical exact-14 catalog source was not
   modified by the WP05 implementation commit.
6. Locked decision: **FAIL** - missing predecessor evidence is accepted despite
   the fail-closed bridge requirement.
7. Shared-file ownership: **PASS** - small catalog/docs/assertion crossings are
   named and justified in implementation commit `4654be2` and this feedback.
8. Production fragility: **PASS** - new fail-loud validation paths have bounded,
   sanitized error behavior; no transient bare rethrow was introduced.
