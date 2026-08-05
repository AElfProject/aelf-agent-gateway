---
affected_files:
  - src/adapters/nyxid-approval-client.ts
  - src/adapters/nyxid-approval-session.ts
  - tests/provider-contract/nyxid-approval-client.test.ts
  - tests/security/nyxid-approval-session-boundary.test.ts
  - tests/unit/nyxid-approval-session.test.ts
cycle_number: 1
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/provider-contract/nyxid-approval-client.test.ts tests/security/nyxid-approval-session-boundary.test.ts tests/unit/nyxid-approval-session.test.ts
reviewed_at: '2026-08-05T12:24:00Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 1

- Verdict: **REJECT**
- Reviewer: `reviewer-renata`
- Implementation commit: `a33d121`
- Mission: `11-nyxid-mobile-approval-01KZ630N`

## Release-blocking finding

### BLOCKER - Human session polls a delegated-only status route

Affected code:

- `src/adapters/nyxid-approval-client.ts`
- `tests/provider-contract/nyxid-approval-client.test.ts`
- `contracts/nyxid-approval-adapter-contract.md`

The adapter polls `GET /api/v1/approvals/requests/{request_id}/status` with the
dedicated human CLI session. In the frozen NyxID source at `bf484f3`,
`backend/src/handlers/approvals.rs` explicitly rejects session-authenticated
callers from that handler because it requires delegated or service-account
requester binding. The human-only router exposes
`GET /api/v1/approvals/requests/{request_id}` instead.

The provider-contract fake therefore proves a route that the real hosted NyxID
server rejects with HTTP 403. WP04 cannot observe a Mobile decision, so the
current adapter cannot complete the production approval flow.

Required remediation:

1. Poll the exact human detail route
   `GET /api/v1/approvals/requests/{request_id}` with the human session.
2. Validate that the bounded response `id` exactly matches the requested ID,
   then accept only known status and a valid expiry. Ignore unrelated bounded
   detail fields and never return them across the adapter boundary.
3. Update the mission contract, plan, research evidence, WP03 prompt, and fake
   provider contract so the pinned source and tests agree.
4. Add negative tests for mismatched request ID, unknown status, malformed
   expiry, oversized detail response, and accidental use of `/status`.

## Verification evidence

- PASS - focused WP03 suites: 64 tests.
- PASS - full suite: 1049 passed, 8 skipped.
- PASS - typecheck, lint, build, and secret scan.
- PASS - sensitive adapters aggregate 97.37% lines and 93.23% branches.
- FAIL - upstream compatibility: the production human session route is denied
  by the frozen NyxID handler and router contract.

## WP review anti-pattern checklist

1. Dead code: PASS - exported adapter methods have planned production consumers in WP04/WP05.
2. Synthetic-fixture test: FAIL - the fake accepts a route forbidden to the selected authentication mode.
3. Silent empty return: PASS.
4. FR coverage: FAIL - FR-005 is not covered against the real human-session route.
5. Frozen surface: PASS - implementation commit changes only the five WP03 owned files.
6. Locked decision: FAIL - the implementation contradicts the pinned upstream authentication boundary.
7. Shared-file ownership: PASS - no cross-lane implementation file was changed.
8. Production fragility: PASS - no new unbounded retry or raw upstream error exposure was found.

## Downstream impact

WP04 and WP05 depend on this route. They must consume only the corrected,
sanitized human-detail decision projection and must never fall back to the
delegated-only `/status` endpoint.
