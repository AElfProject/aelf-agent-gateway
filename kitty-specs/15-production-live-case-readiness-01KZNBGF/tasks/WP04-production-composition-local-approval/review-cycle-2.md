# WP04 Review Cycle 2

Verdict: **Changes requested after production preflight validation**

## Blocking Finding

The public live CLI does not implement the read-only operator path required by
WP04 T020, WP05's current runbook, and WP06 T028. A complete invocation with
`--ledger` and `--case-plan` but without `--execute` returns before plan load,
ledger open, or runtime composition. The tests currently assert this no-op.

## Required Remediation

- Drive RED through the real CLI boundary for a complete path-only request.
- Load and validate the reviewed plan and owner-only ledger in read-only mode.
- Compose the same production Gateway runtime used by execution.
- Evaluate all fourteen typed case gates and persist only readiness/read
  observations; perform zero enable, prepare, approval, signer, send,
  broadcast, Mobile, or chain-effect calls.
- Keep incomplete execution acknowledgement combinations fail-closed and
  preserve the existing acknowledged execution path.
- Prove safe-close, exact case ordering, TOKEN-01 zero-effect read semantics,
  TOKEN-02/TOKEN-03 zero prepare, and deletion-sensitive production callers.

Evidence and gate counts are recorded in WP06 `runtime-blocker-1.md`.
