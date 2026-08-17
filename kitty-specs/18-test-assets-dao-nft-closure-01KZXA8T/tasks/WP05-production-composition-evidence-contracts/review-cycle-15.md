---
affected_files: []
cycle_number: 15
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-17T10:42:58Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

# WP05 review feedback: production composition remains non-runnable

## Verdict: changes requested

### P1 - The shipped CLI has no production readiness, forecast, or confirmed-readback source

The real `pnpm fixture:closure` entry point constructs
`createProductionFixtureClosureComposition()` with no dependencies
(`scripts/fixture-closure.ts:603-608`). Its default preflight then hard-wires
`createUnavailableProductionReadiness()` and
`createUnavailableProductionExposureForecast()`
(`scripts/fixture-closure.ts:160-172`), while its execution composition forwards
the three readers only when an injected dependency exists
(`scripts/fixture-closure.ts:211-230`). No non-test caller in the repository
injects those dependencies.

The session silently substitutes unavailable readers for readiness and exposure
(`src/adapters/production-fixture-gateway.ts:104-109`) and does the same for the
confirmed public readback only when a confirmed transaction is observed
(`src/adapters/production-fixture-gateway.ts:319-327,378-393`). Therefore the
shipped preflight deterministically reports `ENDPOINT`, the shipped execute path
cannot reach its first prepare, and a partially injected consumer can discover a
missing confirmed reader only after prepare/sign/send/broadcast. This does not
satisfy T022/T023 or the WP05 Definition of Done that the production-like
candidate is composed and available for the explicitly selected live path.

Required remediation:

1. Add concrete bounded production readers for readiness, independent exposure
   forecast, and confirmed public state/effect readback using the existing
   configured Gateway/provider/public-node boundaries.
2. Wire those readers into the actual CLI main composition. Validate all three
   dependencies before execution can create an intent; a missing source must
   produce a typed `ENDPOINT` with zero prepare/sign/send/broadcast.
3. Add a process-level or equivalent shipped-entry regression. It must run the
   default production composition with inert public providers, prove the root
   readiness read plus all 18 independent forecasts, and prove the confirmed
   observer is reachable without a test-only dependency injection seam.

### P1 - The CLI preflight adapter converts valid future-step deferral into a blocker

The accepted WP04 phase contract returns `DEFERRED/PREDECESSOR_UNCONFIRMED` for
future predecessor-dependent steps and intentionally avoids reading facts that
cannot exist yet. `FixtureRunnerService.preflight()` accepts that result and
separately forecasts all 18 exposures. The production app's CLI seam, however,
exposes only `READY | BLOCKED` and rewrites every `DEFERRED` result to
`BLOCKED/PREDECESSOR_DRIFT` (`src/app.ts:251-263,466-481`).
`runFixtureCandidatePreflight()` then invokes that seam for all 18 steps and
turns any such result into overall `BLOCKED`
(`scripts/fixture-plan-builder.ts:125-180`).

Once a real reader is wired, a healthy root frontier still cannot produce
`READY_FOR_OPERATOR_REVIEW`: each future step is rejected solely because its
predecessor has not yet been created. Current tests cover the runner's correct
`DEFERRED` behavior and the CLI's all-literal-READY behavior separately, so they
do not detect this production adapter regression.

Required remediation:

1. Preserve `DEFERRED` across the app/CLI preflight contract and treat a valid
   future-step deferral as expected, not as `PREDECESSOR_DRIFT`.
2. Include the independent exposure forecast in the CLI preflight result so all
   18 cap projections remain proven without pretending future prepare facts are
   currently readable.
3. Add a production-composition regression where only the predecessor-free
   frontier is `READY`, all future steps are validly `DEFERRED`, all 18 forecasts
   succeed, the report is `READY_FOR_OPERATOR_REVIEW`, and write counters remain
   zero. A fabricated `DEFERRED` for the root step must still block.

### P1 - The claimed authoritative confirmed-effect test is synthetic

`FixtureConfirmedPublicReadbackReader` receives the complete reviewed `plan`,
`step`, and `prepareId` in addition to transaction details
(`src/adapters/fixture-observation-projector.ts:25-36`). The only end-to-end
confirmed/restart test implements that reader by echoing identity from
`context.step` and returning a fixed `"9".repeat(64)` state digest plus fixed
exposure (`tests/integration/fixture-runtime-composition.test.ts:483-495`). It
does not calculate any state digest or exposure from a public transaction or
public state read.

Consequently the test would remain green if the observer derived its evidence
from the plan or prepare data rather than authoritative chain state. It proves
that the Gateway validates an injected object, not FR-016/NFR-004 public-node
effect truth.

Required remediation:

1. Narrow the observer input to public transaction identity/details and the
   minimum public read coordinates; do not make plan/prepare facts available as
   an evidence source.
2. Implement each confirmed effect projection from transaction events plus
   bounded public state readback, including observed digest and confirmed
   exposure.
3. Replace the fixed-digest fixture with a production-path test whose output is
   computed from transaction/readback data. Mutation or deletion of either
   public source must fail the test before any successor prepare.

## Verification

- Exact implementation revision reviewed: `6e494a4d432baf34e0d1df83e161ee5c37350b5f`.
- Focused suites: 4 files, 96 tests passed.
- `pnpm typecheck`, `pnpm secret:scan`, and `git diff --check 6e494a4^..6e494a4` passed.
- The reported full-suite and `verify:release` 22/22 evidence is revision-bound in the WP status event; it does not close the production caller gaps above.
- No implementation code, wallet, network, Keychain, port 8787, live prepare, approval, sign, send, broadcast, merge, or push was touched by review.

## Anti-pattern checklist

1. Dead code: **FAIL** - all working readers are test-injected; the shipped CLI has no production reader caller.
2. Synthetic fixture: **FAIL** - the confirmed-effect test returns a fixed digest/exposure derived from test context rather than public readback.
3. Silent empty return: **PASS** - unavailable sources fail closed, but too late for a partially injected confirmed-observer path.
4. FR coverage: **FAIL** - T022/T023, FR-014/015/016/017, and NFR-004 are not proven through the shipped composition.
5. Frozen surface: **PASS** - canonical exact-14 rows were not changed by revision `6e494a4`.
6. Locked decision: **FAIL** - the accepted phase-aware deferral and authoritative same-transaction observer decisions are lost at the production composition boundary.
7. Shared ownership: **PASS with coordination** - `src/app.ts` is the required WP04/WP05 integration surface; the defect is in that integration.
8. Production fragility: **FAIL** - the released CLI cannot become ready, and its observer dependency is discovered only at confirmation when partially injected.
