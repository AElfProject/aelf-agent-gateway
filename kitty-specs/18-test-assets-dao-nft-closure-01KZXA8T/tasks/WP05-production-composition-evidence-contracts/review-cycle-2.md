---
affected_files: []
cycle_number: 2
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-14T09:21:41Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

---
affected_files:
- scripts/publish-fixture-evidence.ts
- tests/contract/fixture-evidence-contract.test.ts
cycle_number: 2
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command: >-
  delete the assertNoForbiddenFixtureContent(rendered) calls from both renderFixtureEvidenceJson and renderFixtureEvidenceMarkdown, then run pnpm exec vitest run tests/contract/fixture-evidence-contract.test.ts
reviewed_at: '2026-08-14T09:19:43Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 2

## Blocking Finding

1. **P1 - Serialized JSON and Markdown output scanners remain deletion-insensitive.**

   `renderFixtureEvidenceJson()` and `renderFixtureEvidenceMarkdown()` scan the
   rendered artifacts in `scripts/publish-fixture-evidence.ts`, but deleting
   both `assertNoForbiddenFixtureContent(rendered)` calls left
   `tests/contract/fixture-evidence-contract.test.ts` green: 1 file, 4 tests
   passed.

   The test at `tests/contract/fixture-evidence-contract.test.ts:85-90` uses one
   `runId: "credential-secret"` source for normalized, JSON, and Markdown
   assertions. Both renderer calls first invoke `parsePublicFixtureEvidence()`,
   whose source scanner rejects the value before either serialized-output scan
   is reached. The test therefore proves the source scanner, not the two output
   scanners. This does not satisfy T024's scan-output contract, T027's
   deletion-sensitive gate, or the Cycle 1 request for serialized JSON and
   Markdown cases that fail only because the dedicated output scanner is
   active.

   Make the JSON and Markdown output scanner paths independently reachable in
   tests. After the fix, deleting either production output-scanner call must
   make its corresponding test fail while the normalized source-scanner test
   remains green. Keep the three checks in separate tests so an earlier throw
   cannot mask the later projection assertions.

## Subtask Results

- T022: PASS - the shipped CLI composes the isolated production app candidate.
- T023: PASS - real preflight checks 18 steps, remains read-only, and execution
  requires a matching run acknowledgement.
- T024: REJECT - JSON/Markdown output scan deletion is not detected.
- T025: PASS - exact-77 docs, OpenAPI, catalog, and completion checks pass.
- T026: PASS - canonical exact-14 predecessor validation fails closed and its
  validation-call deletion makes the negative suite fail.
- T027: REJECT - one required deletion-sensitive security gate remains green
  after deleting the protected production calls.

## Verification Evidence

- Focused baseline: 5 files, 26 tests passed.
- Production CLI: `checkedStepCount=18`, `status=BLOCKED`, ENDPOINT blockers,
  `prepare=0 sign=0 send=0 broadcast=0`, exit 1, and private-ledger digest
  unchanged. Unacknowledged, wrong-acknowledgement, and matching-acknowledgement
  execution paths all remained fail-closed with no runner composition.
- Parse scanner deletion: 2 files, 6 failed and 11 passed, proving the allowed
  field adversarial cases now protect the source scanner.
- JSON/Markdown output scanner deletion: 1 file, 4 tests passed, confirming the
  remaining blocker.
- Schema `maxItems` drift from 18 to 17: 1 test failed. Removing the checked-in
  schema also failed on `readFile`, proving Ajv2020 loads the real schema.
- Predecessor validation-call deletion: 1 test failed and 12 passed; restored
  validation rejects missing inventory, revision/case mapping drift,
  non-confirmed CORE-01, and readiness-only evidence.
- Full suite: 154 files passed, 3 skipped; 2444 tests passed, 19 skipped.
- Typecheck, lint, build, worker build, security, secret scan, dependency audit,
  OpenAPI docs, exact-77 catalog, completion audit, and exact-14/exact-77 focused
  checks passed. The targeted catalog suite passed 4 files and 33 tests.
- Coverage executed all tests successfully but retained the repository's known
  thresholds: dispatch-service lines 94.79%, live-acceptance lines 94.70%, and
  live-acceptance branches 85.88%. These are not introduced by WP05 Cycle 2.
- `verify:release` remained environment-blocked because
  `GATEWAY_POSTGRES_TEST_DSN` is unset; this is not recast as a WP05 code issue.
- All temporary mutations were restored. Lane-e has no tracked review diff.

## Anti-pattern Checklist

1. Dead code: **PASS** - the production CLI main calls the new composition, and
   the predecessor validator has a live bridge caller.
2. Synthetic-fixture test: **FAIL** - the renderer assertions short-circuit in
   the parser and do not depend on the output scanner calls they claim to cover.
3. Silent empty return: **PASS** - no unexplained silent empty-return path was
   introduced by Cycle 2.
4. FR coverage: **FAIL** - T024/T027 serialized-output deletion behavior remains
   unprotected.
5. Frozen surface: **PASS** - the canonical exact-14 catalog source is unchanged.
6. Locked decision: **FAIL** - the required deletion-sensitive serialized-output
   gate is not enforced.
7. Shared-file ownership: **PASS** - WP05 owns lane-e alone; the production CLI
   crossing is task-required and documented in implementation commit `b3898ef`.
8. Production fragility: **PASS** - fail-loud validation remains bounded and
   sanitized; no transient bare rethrow was added.
