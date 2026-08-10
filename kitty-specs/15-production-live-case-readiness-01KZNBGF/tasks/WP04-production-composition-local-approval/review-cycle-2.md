---
affected_files:
  - path: scripts/live-acceptance.ts
  - path: tests/ops/live-acceptance-production-composition.test.ts
  - path: tests/ops/live-acceptance-runner.test.ts
cycle_number: 2
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command: pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts
reviewed_at: '2026-08-10T17:09:25Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP04
review_artifact_override_at: "2026-08-10T17:55:42Z"
review_artifact_override_actor: "operator"
review_artifact_override_wp_id: "WP04"
review_artifact_override_reason: "Cycle-3 independent review PASS for bd55e04. Exact path-only CLI loads the canonical reviewed plan, creates/loads an outside-repository 0600 private ledger, composes the real buildApp runtime, persists canonical 14-case typed outcomes, preserves CORE-01 BLOCKED_EXTERNAL/ALREADY_CONFIRMED and TOKEN-01 PASS/READ_ONLY_CONFIRMED with Token budget UNAPPROVED, and makes zero domain-enable/prepare/approval/send/worker-write/Mobile/effect calls. Execute acknowledgement fail-closed and acknowledged execution paths remain covered. Focused: 4 files/176 passed. Independent detached deletion mutation restoring the old !parsed.execute guard made the path-only production test RED; restoring bd55e04 made it GREEN. Full: 130 files passed/3 skipped, 2052 tests passed/19 skipped; typecheck, lint, build, contract 62/62, architecture 2/2, security 84/84 plus secret health 2/2, docs API 72 operations, dependency audit, secret scan, and diff-check all passed. Contract round-trip and canonical closed-set mirror passed. Anti-patterns: dead code PASS; synthetic-fixture PASS; silent-empty-return PASS; FR coverage PASS; frozen surface PASS; locked decision PASS; shared-file ownership PASS; production fragility PASS. Only owned files changed; no live endpoints, chain writes, Mobile approval, push, or merge. Historical review artifacts are superseded by this evidence-backed cycle-3 override."
---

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
