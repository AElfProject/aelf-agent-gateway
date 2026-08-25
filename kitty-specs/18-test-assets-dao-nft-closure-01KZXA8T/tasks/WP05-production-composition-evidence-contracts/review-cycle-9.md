---
affected_files:
  - scripts/fixture-plan-builder.ts
  - src/app.ts
  - scripts/fixture-closure.ts
  - tests/ops/fixture-candidate-preflight.test.ts
cycle_number: 9
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reviewed_at: '2026-08-20T22:25:00Z'
reviewer_agent: codex:reviewer-renata
reproduction_command: 'pnpm exec vitest run tests/ops/fixture-candidate-preflight.test.ts'
verdict: approved
wp_id: WP05
---

# WP05 corrective review: candidate CLI cap aggregation

## Finding

The production candidate CLI path invokes `runFixtureCandidatePreflight()` and
receives one readiness/forecast result per step. It validates status and
predecessor deferrals, but it does not aggregate `valueRaw`, `newAllowanceRaw`,
and `feeReserveRaw` by chain. The adjacent allowance/consumer payment pair is
therefore not deduplicated at this boundary, and the CLI report has no
projected/cap/remaining budget values or typed over-cap outcome.

The `FixtureRunnerService.preflight()` path already contains the required
deduplicated projection and cap reservation. The fix must make the production
CLI preflight consume the same invariant, or move the invariant into a shared
production-used helper. Do not weaken the runner guard or add a WP06-only
workaround.

## Required TDD and acceptance

- under-cap projection returns `READY_FOR_OPERATOR_REVIEW` with per-chain
  projected/cap/remaining raw values;
- exact-cap projection remains ready;
- an adjacent exact allowance and its consumer payment are counted once;
- over-cap projection returns typed `CAP_EXCEEDED` before any write-side call;
- the CLI output includes sanitized budget evidence and remains LOCAL,
  no-Mobile, write-disabled, with all prepare/sign/send/broadcast counters at
  zero;
- focused, full, release, security, docs/catalog, and mutation/deletion gates
  pass at the exact implementation revision.

WP06 remains stopped at T028 until this correction is independently approved
and a fresh live read-only preflight is run.

## Resolution

`ceb5d648` now forwards the real forecast raw fields through the production
app seam, validates canonical non-negative int64 raw values, projects AELF and
tDVV independently with the shared adjacent exact allowance/consumer helper,
reports projected/cap/remaining values, and emits `CAP_EXCEEDED` before any
write-side call. Focused preflight tests passed 10/10; adjacent runner and
runtime tests passed 152/152; typecheck, secret scan, and diff checks passed.
The exact handoff records full `2683 passed / 19 skipped` and release `22/22`
with prepare/sign/send/broadcast counters at zero and no live side effects.
