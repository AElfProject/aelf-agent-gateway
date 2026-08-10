# WP01 Review Cycle 1

## Verdict

REJECTED - one P0 fail-open regression blocks approval.

## Finding R1 - DEFECT falls through as READY in execution mode

**Severity**: P0 / CRITICAL  
**Requirements**: FR-002, C-002  
**Location**: `scripts/live-acceptance.ts`, `LiveRuntimeBoundary.readCaseGate()` and the runner gate branch

WP01 expands `LiveRuntimeBoundary.readCaseGate()` to return `DEFECT` and propagates that result from production composition. The runner only handles `gate.status === "BLOCKED_EXTERNAL"`; every other status follows the READY path. For a WRITE case, a reader defect can therefore continue into budget reservation, domain enable, prepare, approval, signing, and send. This is less safe than the pre-WP behavior and directly violates the mission's before-prepare fail-closed invariant.

### Required Fix

1. Keep the service/domain `DEFECT` result and all fourteen stable-entry tests.
2. Make the smallest WP01 integration change that remains fail closed before WP02:
   - preferred: production composition throws a bounded `LiveAcceptanceError` when `evaluation.result.status === "DEFECT"`, before returning a runner gate result; or
   - implement an explicit runner DEFECT stop only if it remains small and is covered by a behavioral zero-write test.
3. Do not convert `DEFECT` back to `BLOCKED_EXTERNAL/ENDPOINT`.
4. Add a stable production composition/runner assertion that an execution request with a readiness defect makes zero reservation/domain-enable/prepare/approval/sign/send/broadcast calls.
5. Re-run focused readiness/ops tests, typecheck, build, security, and deletion sensitivity. Deleting the fail-closed branch must make the zero-write test fail.

WP02 still owns exact-fourteen read-only continuation, `GATE_DEFECT` persistence, and public `NOT_RUN` projection.

## Anti-Pattern Checklist

| Check | Result | Note |
|---|---|---|
| Dead code | PASS | New defect result has live service and production-composition callers. |
| Synthetic fixture | PASS | Fourteen-row tests invoke the real service reader registry. |
| Silent empty return | PASS | No silent empty return added. |
| FR coverage | FAIL | FR-002 zero-write safety is contradicted by runner fallthrough. |
| Frozen surface | PASS | No frozen surface changed. |
| Locked decision | FAIL | Before-prepare fail-closed MUST is violated. |
| Shared-file ownership | PASS | Out-of-map `scripts/live-acceptance.ts` change is explicitly documented for WP02 coordination. |
| Production fragility | PASS | No new bare raise; the problem is missing fail-closed handling. |
