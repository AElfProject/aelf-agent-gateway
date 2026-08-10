---
affected_files: []
cycle_number: 1
mission_slug: 13-aelf-public-node-reconciliation-01KZMSBZ
reproduction_command:
reviewed_at: '2026-08-10T03:42:20Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 1

## Verdict

Changes requested. The focused decoder contract is correct, but WP01 introduces new repository-level regressions and therefore does not meet the review quality gate.

## Issue 1 (Blocker): confirmed-fixture compatibility is incomplete

`pnpm test` fails three tests on the WP01 lane:

- `tests/integration/transaction-result.test.ts` - `returns a confirmed transaction result with redacted raw provider details`
- `tests/integration/transaction-result.test.ts` - `records transaction result reads as LOW-risk audit events`
- `tests/provider-contract/built-runtime-provider-smoke.test.ts` - `executes all pinned read-skill boundaries through compiled default adapters`

The updated projector correctly applies FR-005 by rejecting `CONFIRMED` payloads that lack `Transaction.Params`, transfer evidence, and fee evidence. The failing integration fixture and `scripts/provider-sdk-smoke.mjs` still return `MINED` payloads without that closed evidence, so the adapter now returns `AelfNodeProviderUnavailableError` (HTTP 503 at the route boundary).

This is a WP regression, not a pre-existing failure. At the required base ref `kitty/mission-13-aelf-public-node-reconciliation-01KZMSBZ`, the integration suite passes 6/6 and the compiled provider smoke passes 1/1. On the WP01 lane, the complete suite reports 3 failed, 1879 passed, and 19 skipped.

### Required remediation

1. Preserve the new fail-closed projector behavior; do not restore acceptance of incomplete confirmed evidence.
2. Reconcile mission ownership before editing: `tests/integration/transaction-result.test.ts` belongs to WP02, while `scripts/provider-sdk-smoke.mjs` is not assigned to WP01 or WP02. Update the WP/lane ownership plan so every affected fixture has one explicit owner and the dependency sequence can reach a green full suite without an out-of-scope edit.
3. Update confirmed fixtures to include valid closed transaction input, transfer, and fee evidence (or use a non-confirmed status only where the test does not assert confirmed behavior).
4. Re-run `pnpm test` and require zero failures before re-review, in addition to the already-green focused unit, typecheck, and secret-scan gates.

## Passing evidence

- `pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts`: 58/58 passed.
- `pnpm typecheck`: passed.
- `pnpm secret:scan`: passed.
- JSON/protobuf same-value round-trip: identical closed effect.
- Deletion test: the production-shaped CORE-01 regression fails against the base projector, proving it exercises the production decoder path.

## Anti-pattern checklist

1. Dead code: PASS
2. Synthetic-fixture test: PASS
3. Silent empty return: PASS
4. FR coverage: PASS
5. Frozen surface: PASS
6. Locked decision: PASS
7. Shared-file ownership: FAIL - the regression crosses WP ownership and leaves the provider smoke fixture unassigned.
8. Production fragility: PASS - new projector throws are intentionally fail-loud and are wrapped by the established adapter boundary.
