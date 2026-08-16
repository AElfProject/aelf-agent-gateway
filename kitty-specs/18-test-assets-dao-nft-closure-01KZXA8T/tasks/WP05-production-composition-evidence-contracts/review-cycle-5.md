---
affected_files: []
cycle_number: 5
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-14T11:42:39Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
review_artifact_override_at: "2026-08-14T12:40:27Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP05"
review_artifact_override_reason: "Cycle 6 arbiter approval supersedes rejected review-cycle-5.md: commits 6519bb2 and 65d0712 restore built AElf contract views and isolate LOCAL approval config; focused 28/28, integrated 2449/19 skipped, coverage and static gates passed; independent mutations proved both fixes; shared build/release files carry explicit coordination notes; no prepare, sign, send, broadcast, or WP06 evidence/status mutation"
---

---
affected_files:
- tests/ops/live-acceptance-production-composition.test.ts
- tests/ops/live-acceptance-runner.test.ts
cycle_number: 5
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts
reviewed_at: '2026-08-14T11:38:04Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 5

Verdict: rejected. The coverage-only implementation in commit
`e50d6572240397d5837a8fbfe1fd47c5efae6c7f` is mutation-sensitive, but new
production-bundle evidence disproves WP05's composition acceptance criteria.

## Blocking Finding

1. **P1 - The shipped aelf-node CJS bundle cannot execute the production
   contract-view operation.**

   After `pnpm build:provider-skills`, invoking `callContractView` from the exact
   production artifact `dist/provider-skills/aelf-node-skill.cjs` fails with
   `TypeError: RequestLibrary is not a constructor`. The same endpoint and
   contract-view input succeed when sent through the bare `aelf-sdk` and the
   package source, isolating the failure to the Gateway build artifact rather
   than the endpoint, input, or upstream package behavior.

   `scripts/build-provider-skills.mjs` bundles the aelf-node entry point with
   esbuild as CJS and currently resolves/inlines the browser/ESM HttpProvider
   dependency shape. The existing
   `tests/provider-contract/built-runtime-provider-smoke.test.ts` builds and
   loads provider artifacts but does not invoke the built aelf-node bundle's
   real `callContractView` boundary, so it cannot detect this production-only
   constructor mismatch.

   Fix the aelf-node bundle resolution/externalization or compatibility config
   in `scripts/build-provider-skills.mjs` using TDD. Add a contract test that
   first builds, then directly loads
   `dist/provider-skills/aelf-node-skill.cjs`, invokes `callContractView` against
   a controlled or live-equivalent RPC response with the exact production input
   shape, and proves the built artifact returns the decoded contract view. The
   test must fail against the current build and must not substitute a mocked SDK
   method, package source import, or bare `aelf-sdk` path for the built artifact.

## Reviewed Change

- The implementation commit changes only
  `tests/ops/live-acceptance-production-composition.test.ts` and
  `tests/ops/live-acceptance-runner.test.ts`.
- No production source, coverage threshold, ignore rule, public API, test-only
  production seam, exact-14 catalog, or WP06 evidence/status artifact changed.
- The added tests execute the real production parser, runtime, readiness, and
  quote-response paths. The shared-file ownership rationale is recorded in the
  implementation commit.

## Verification Evidence

- Focused suite: 2 files and 134 tests passed.
- Clean serial full suite: 154 files passed, 3 skipped; 2447 tests passed,
  19 skipped. An earlier parallel run hit the known
  `aelf-node-adapter.test.ts:501` timeout; its targeted rerun passed and the
  clean serial full rerun passed.
- `pnpm typecheck`, `pnpm lint`, and `pnpm build` passed.
- Current coverage for `scripts/live-acceptance.ts` is 95.05% lines and 90.14%
  branches. The repository coverage command's only remaining threshold failure
  is the unrelated WP01-owned `src/services/dispatch-service.ts` at 94.79%
  lines against 95%; all coverage tests passed.

## Mutation And Deletion Evidence

- Deleting the malformed-plan `targetChain` guard made the targeted test fail
  because the expected throw no longer occurred.
- Forcing sparse readiness to return `READY` made the targeted test fail with
  `CORE-01 READY != BLOCKED_EXTERNAL`.
- Deleting the non-2xx Token quote guard changed the targeted result from a
  rejection to a resolved `BLOCKED_EXTERNAL/CASE_IDENTITY`, and the targeted
  test failed.
- At detached parent `e50d657^`, `scripts/live-acceptance.ts` coverage fell to
  94.70% lines and 85.88% branches. Restoring `e50d657` returned coverage to
  95.05% lines and 90.14% branches, proving the reviewed commit closes the
  intended threshold gap.
- Every mutation ran only in a disposable detached worktree, failed as
  expected, and was removed. Review performed no live chain call, signing,
  prepare, send, broadcast, or implementation mutation.

## Anti-pattern Checklist

- Dead code: N/A - no production code was added.
- Synthetic fixture: PASS - the tests exercise real production parser,
  runtime, readiness, and quote-response behavior.
- Silent empty return: N/A - no production return path changed.
- FR coverage: FAIL - the coverage-only tests do not exercise the built
  aelf-node `callContractView` operation required by production composition.
- Frozen surface: PASS - no production or canonical catalog file changed.
- Locked decision: PASS - zero prepare/send behavior remains asserted and no
  network or chain write occurred.
- Shared-file ownership: PASS - the implementation commit records the
  rationale for the two tests outside the original ownership map.
- Production fragility: FAIL - the produced CJS artifact throws before a valid
  production contract-view request can complete.

## Review Boundary

This review modified no implementation, performed no chain write, and did not
change WP06 evidence or status. The coverage results above remain valid but do
not override the production composition blocker.
