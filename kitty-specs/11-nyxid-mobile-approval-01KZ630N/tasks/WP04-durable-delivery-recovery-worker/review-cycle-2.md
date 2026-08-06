---
affected_files: []
cycle_number: 2
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command:
reviewed_at: '2026-08-05T17:23:40Z'
reviewer_agent: codex
verdict: rejected
wp_id: WP04
---

## Findings

1. **P1 — non-retriable provider failures are converted to durable retries.** [approval-delivery-service.ts:151](<mission-lane-worktree>/src/services/approval-delivery-service.ts:151), [approval-delivery-service.ts:205](<mission-lane-worktree>/src/services/approval-delivery-service.ts:205), [approval-delivery-service.ts:347](<mission-lane-worktree>/src/services/approval-delivery-service.ts:347). `executeProvider` deliberately preserves non-retriable `ApprovalProviderError`, but both callers catch it without inspection and call `markRetry`/`markDecisionRetry` with an unavailable/uncertain code. Thus `APPROVAL_SESSION_REQUIRED`, `APPROVAL_PUSH_NOT_READY`, and `APPROVAL_OWNER_MISMATCH` repeatedly retry instead of retaining their stable sanitized error and transitioning to the terminal/remediation path. This violates FR-021 and NFR-011. Distinguish `ApprovalProviderError.retriable`; persist non-retriable errors via the terminal path, retain retriable ones as bounded retry, and add create/poll tests proving no subsequent HTTP call after the terminal transition.

2. **P1 — exact-recovery correlation guards lack regression coverage.** [nyxid-approval-recovery.test.ts:38](<mission-lane-worktree>/tests/integration/nyxid-approval-recovery.test.ts:38), [approval-delivery-service.ts:386](<mission-lane-worktree>/src/services/approval-delivery-service.ts:386). The only incompatible-candidate case changes `toolCallId`. There is no negative assertion for a wrong `toolName`, projection/authorization binding, stale/future `createdAt`, or incompatible `expiresAt`, despite T017/T018 requiring those candidates to be ignored. The suite would remain green if several of the guards in `isRecoveryMatch` were removed. Add a table-driven candidate matrix that asserts `RETRY_WAIT`, zero `markDelivered`, zero terminal UoW calls, and zero fresh create in the same recovery pass for each mismatch.

## Evidence

- Inspected commit `48195ae` only: one implementation commit, exactly the seven WP04-owned files; `src/app.ts` is untouched. WP06-owned runtime wiring remains intentionally staged.
- Re-ran the focused command: `pnpm test -- tests/unit/external-approval-state.test.ts tests/integration/nyxid-approval-delivery.test.ts tests/integration/nyxid-approval-recovery.test.ts` → 1199 passed, 16 explicit skips.
- Reviewed lease-before-HTTP, uncertain-create restart recovery, ambiguity quarantine, effective-expiry terminal UoW, bounded worker/circuit/shutdown, crash failpoints, and the two-client live-Postgres test. The supplied live-Postgres evidence was accepted; it was not rerun.

## Anti-pattern checklist

| Item | Verdict | Evidence |
| --- | --- | --- |
| 1. Dead code | N/A | WP06 explicitly owns runtime wiring; the staged worker entry point has no app caller by design. Intra-WP service/worker imports are present. |
| 2. Synthetic-fixture test | PASS | Critical crash/restart paths exercise real SQLite repositories/UoW; the live suite uses two independent Postgres bundles. |
| 3. Silent empty return | PASS | No exception path silently returns an empty value; the stopped-worker `[]` and detached-finally catch have defined lifecycle purposes. |
| 4. FR coverage | FAIL | FR-008/FR-012 exact-correlation mismatch matrix is incomplete (Finding 2). |
| 5. Frozen surface | PASS | `48195ae` changes only the seven owned files; no frozen/runtime files changed. |
| 6. Locked decision | PASS | No local fallback or approval mapping from malformed/unknown provider status was introduced. |
| 7. Shared-file ownership | PASS | No WP04 implementation file overlaps another WP's owned surface; WP06 wiring was left untouched. |
| 8. Production fragility | PASS | New throws are fail-loud configuration/timestamp validation; transient provider failures are caught (but require the classification correction in Finding 1). |

## Verdict

**CHANGES_REQUESTED**
