# WP06 Runtime Blocker 1: T028 Safe Stop

## Outcome

T028 completed a fresh isolated read-only preflight at the approved WP05/WP07
revision. The candidate remained `write-disabled`, all domain write flags were
false, approval provider was `LOCAL`, and Mobile delivery count was `0`.

- 18 of 18 step forecasts were obtained.
- The first step was `READY`; the remaining 17 steps were valid
  `PREDECESSOR_UNCONFIRMED` deferrals because no predecessor writes were
  confirmed.
- `prepare`, `sign`, `send`, `broadcast`, and confirmed-effect counters were
  all `0`.
- Deduplicated exposure audit: AELF `412000000 / 475000000` raw, tDVV
  `10600000 / 25000000` raw. Including the already confirmed setup transfer,
  tDVV remaining exposure was `11400000` raw.

## Owning defect

The WP04 `FixtureRunnerService.preflight()` path already projects exposure
across the graph, consumes an adjacent exact allowance once, and enforces the
per-chain cap. The WP05/T023 `runFixtureCandidatePreflight()` CLI composition
only validates per-step readiness and forecast status; it does not aggregate
those forecasts or expose projected/cap/remaining values. As a result, the CLI
can report `READY_FOR_OPERATOR_REVIEW` without independently proving the cap
constraint.

This is a WP05/T023 composition defect, not a WP06 evidence workaround. WP06
therefore stops before T029 and does not create a prepare, approval, send, or
broadcast effect. A fresh T028 must be run after the owning fix is reviewed.

## Required follow-up

Reopen WP05 and add a production-used CLI preflight cap projection that:

1. aggregates each chain's projected value, new allowance, and fee reserve;
2. deduplicates adjacent allowance/consumer payment pairs exactly once;
3. returns typed `CAP_EXCEEDED` before any write-side call; and
4. reports projected, cap, and remaining raw values in its sanitized report.

Add focused TDD/mutation coverage for under-cap, exact-cap, allowance
deduplication, and over-cap cases. Once independently approved, repeat a fresh
T028 and only then consider T029.
