---
affected_files:
  - src/adapters/nyxid-approval-client.ts
  - src/adapters/nyxid-approval-session.ts
  - tests/provider-contract/nyxid-approval-client.test.ts
  - tests/unit/nyxid-approval-session.test.ts
cycle_number: 2
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/unit/nyxid-approval-session.test.ts tests/provider-contract/nyxid-approval-client.test.ts tests/security/nyxid-approval-session-boundary.test.ts
reviewed_at: '2026-08-05T12:43:00Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 2

- Verdict: **REJECT**
- Reviewer: `reviewer-renata`
- Implementation commit: `a33d121`
- Review-fix commit: `1c82a6a`
- Mission: `11-nyxid-mobile-approval-01KZ630N`

## Release-blocking findings

### BLOCKER 1 - Concurrent 401 refresh can fail on a transient lock-release race

The required focused command failed with 64 passing tests and one failure:

```text
tests/unit/nyxid-approval-session.test.ts > Nyx approval human session >
serializes concurrent 401 refresh and lets the waiter adopt the committed pair

ApprovalProviderError: APPROVAL_SESSION_REQUIRED
  at assertSafeFile (src/adapters/nyxid-approval-session.ts:637)
  at removeStaleLock (src/adapters/nyxid-approval-session.ts:468)
  at withProfileLock (src/adapters/nyxid-approval-session.ts:434)
```

The waiter treats a lock artifact that changes while the current owner releases
it as an unsafe profile instead of retrying acquisition. Twenty isolated repeats
and twenty subsequent focused-bundle repeats passed, which confirms the gate is
non-deterministic rather than disproving the observed race. This violates FR-004
and the WP03 requirement that concurrent refresh waiters re-read the committed
pair without failing or bypassing the lock.

Required remediation:

1. Make lock inspection tolerate only the safe transient disappearance/inode
   replacement caused by lock release, then retry bounded acquisition.
2. Continue to reject a stable symlink, wrong-owner, weak-mode, non-regular, or
   oversized lock artifact; do not weaken the unsafe-lock checks globally.
3. Add a deterministic barrier/failpoint test for release-versus-stale-inspection
   and run the concurrent 401 and expired-generation cases at least 20 times.

### BLOCKER 2 - Frozen status set has no runtime-to-contract mirror assertion

The frozen contract defines the complete accepted Nyx decision set as
`pending`, `approved`, `rejected`, and `expired`
(`contracts/nyxid-approval-adapter-contract.md:46-64`). Runtime duplicates that
closed set in `src/adapters/nyxid-approval-client.ts:4,71`, while
`tests/provider-contract/nyxid-approval-client.test.ts:163-184` only iterates a
second hand-written copy. The test would remain green if runtime added another
accepted status, so it is not the byte-for-byte SSOT mirror assertion required
by the generated review prompt's Contract Round-Trip Check step 4.

Required remediation:

1. Expose one readonly runtime status constant and derive the runtime type/check
   from it.
2. Add an exact provider-contract assertion comparing that constant with the
   frozen contract-side copy, so additions, removals, and ordering drift fail.
3. Retain negative coverage proving every value outside the closed set fails
   with `APPROVAL_PROVIDER_PROTOCOL_ERROR` and never becomes approval.

### BLOCKER 3 - A secret stage handle leaks if the second stage open fails

`src/adapters/nyxid-approval-session.ts:489-499` opens `accessStage`, then awaits
creation of `refreshStage`, and only enters the `try/finally` after both opens
succeed. If the second open/write/stat fails (for example `EMFILE`, `ENOSPC`, or
an I/O fault), the first handle is never closed. This contradicts T012 and the
Definition of Done requirement that every secret file descriptor closes on all
paths; repeated failures can also exhaust process descriptors.

Required remediation:

1. Put both stage acquisitions inside a `try/finally` with independently
   optional handles so the first handle closes when the second acquisition
   fails.
2. Add deterministic filesystem-failure coverage at the second stage
   open/write/stat boundary and assert no descriptor, lock, weak-mode artifact,
   or mixed token pair survives.

## Review-fix verification

- PASS - `1c82a6a` now calls human `GET /api/v1/approvals/requests/{id}`.
- PASS - exact response ID, known status, valid expiry, oversized detail, and
  accidental `/status` route checks exercise production adapter code.
- PASS - net diff contains only the five WP03-owned files.
- PASS - focused coverage: client 99.18% lines/95.34% branches; session 96.93%
  lines/92.74% branches.
- PASS - `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
- FAIL - the first focused 65-test gate had the concurrent lock failure above.

## WP review anti-pattern checklist

1. Dead code: N/A - WP03 is the declared adapter boundary consumed by dependent
   WP04/WP05; no unrelated public module was introduced.
2. Synthetic-fixture test: PASS - provider and session tests invoke production
   adapter entry points.
3. Silent empty return: PASS - no silent empty production return was found;
   cleanup-only catches do not drive approval state.
4. FR coverage: FAIL - FR-004's concurrent refresh assertion is non-deterministic.
5. Frozen surface: PASS - only the five owned files are present in the net diff.
6. Locked decision: PASS - the review fix removes delegated `/status` use and
   matches the frozen human detail route.
7. Shared-file ownership: PASS - lane-c owns the five changed files.
8. Production fragility: FAIL - transient lock release can trigger a fail-loud
   session error, and the second-stage failure path leaks a secret handle.

## Downstream impact

WP04 depends on WP03. Do not consume or merge the current adapter until these
findings are fixed; any WP04 work based on the current lane must rebase after
the WP03 correction.
