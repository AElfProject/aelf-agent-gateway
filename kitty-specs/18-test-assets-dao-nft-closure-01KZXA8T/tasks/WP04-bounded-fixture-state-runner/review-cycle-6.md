---
affected_files: []
cycle_number: 6
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-16T20:05:56Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
---

# WP04 review feedback, cycle 5

## Verdict: changes requested

### 1. Exact-allowance preflight netting is not bounded by deletion-sensitive safety tests

`preflightExposure()` correctly leaves `executeStep()` unchanged and currently preserves the consumer fee, chain, wallet role, and operation checks (`src/services/fixture-runner-service.ts:684-720`). However, it treats the last declared predecessor as the allowance source without explicitly proving that the predecessor is the immediately preceding plan entry (`:697-709`). More importantly, the only new regression test (`tests/ops/fixture-readiness-runner.test.ts:330-379`) is a passing full-graph example. It still passes if fee reserves are silently removed from the projection, and it does not prove that an unrelated/non-adjacent approval, a different chain/role/operation, or the same approval reused by another spend cannot reduce exposure. This leaves the T021 "correct reservation state" and C-004/FR-015 cap boundary under-specified for the exact defect found during live T028.

Required remediation:

1. Make eligibility explicit: net only the overlap between one reviewed exact ELF approval and its immediately adjacent mapped consumer, with the same chain and wallet role. An unrelated or already-consumed approval must never be selected.
2. Add black-box, deletion-sensitive tests through `FixtureRunnerService.run({ execute: false })` that prove:
   - one exact approval/consumer pair is counted once at the cap boundary;
   - fee reserves remain fully counted, with a case where fees alone move the projection from within cap to `CAP_EXCEEDED`;
   - a non-adjacent or second consumer cannot reuse an earlier allowance;
   - a mismatched operation, chain, or wallet role does not net (use a small pure accounting seam if the closed catalog makes a black-box variant impossible);
   - every preflight case keeps prepare, LOCAL approval/sign, send/broadcast, and domain-enable counters at zero.
3. Add one execute-path regression that stops after durable reservation but before prepare and asserts the persisted `valueRaw`, `newAllowanceRaw`, and `feeReserveRaw` are byte-for-byte the fresh readiness values. Preflight netting must never leak into `executeStep()` reservation semantics.

## Verification performed

- WP04 focused suites: 5 files, 76 tests passed.
- Live/exact-14 and fixture-adjacent suites: 15 files, 352 tests passed.
- `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm secret:scan`, `pnpm audit:dependencies`, `pnpm verify:catalog`, and `git diff --check` passed.
- Exact diff is confined to WP04-owned `src/services/fixture-runner-service.ts` and `tests/ops/fixture-readiness-runner.test.ts`; canonical exact-14 files are unchanged.
- No wallet, Keychain, network, port 8787, live prepare/approve/sign/send/broadcast, or live candidate operation was used.

## Anti-pattern checklist

1. Dead code: **PASS** - the new helper is called by production preflight.
2. Synthetic-fixture test: **PASS** - the new test drives `FixtureRunnerService.run()`.
3. Silent empty return: **PASS** - no new silent-empty error path.
4. FR coverage: **FAIL** - the cap-netting boundary matrix above is not deletion-sensitive for fee preservation or pairing exclusivity.
5. Frozen surface: **PASS** - no canonical exact-14 file changed.
6. Locked decision: **FAIL** - non-adjacent exclusivity is not explicit/proven, so the requested exact one-pair accounting invariant is not yet closed.
7. Shared-file ownership: **N/A** - WP04 owns both changed files and lane-d is not shared.
8. Production fragility: **PASS** - no new production `raise`/throw path was introduced.

WP05 depends on WP04. If WP05 consumes the revised accounting behavior before WP04 is approved, rebase it after the WP04 correction lands.
