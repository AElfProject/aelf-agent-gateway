---
affected_files: []
cycle_number: 1
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command:
reviewed_at: '2026-08-05T19:04:19Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

WP05 independent review rejected commit 532015d.

HIGH dependencies now remediated by WP02 commit 35bd623:
- authorization trusted caller claimedAt instead of transaction database time;
- atomic claim did not fully validate persisted projection evidence.

WP05-owned remediation required:
- Map QUEUED, CLAIMED, RETRY_WAIT and AMBIGUOUS delivery states to stable pending/ambiguous errors before refresh instead of provider protocol 502.
- Sanitize persisted and returned approvalUrl; reject or strip userinfo, query and fragment so credentials cannot be disclosed.
- Replace synthetic DApp send tests with live DispatchService refresh -> atomic claim -> worker coverage, including CA consumption and exactly-once replay.
- Resolve an existing idempotent prepare winner before invoking the currently configured provider, so persisted LOCAL approvals replay after a LOCAL -> NYXID configuration switch without contacting Nyx.

Review evidence: focused 92/92, full 1228 passed / 16 skipped, build/lint/secret scan passed; failures were reproduced with temporary scripts.
