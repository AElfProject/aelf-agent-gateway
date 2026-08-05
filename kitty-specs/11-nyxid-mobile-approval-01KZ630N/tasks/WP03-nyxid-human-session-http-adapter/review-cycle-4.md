---
affected_files:
  - src/adapters/nyxid-approval-session.ts
  - tests/unit/nyxid-approval-session.test.ts
cycle_number: 4
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/unit/nyxid-approval-session.test.ts tests/provider-contract/nyxid-approval-client.test.ts tests/security/nyxid-approval-session-boundary.test.ts
reviewed_at: '2026-08-05T13:57:06Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 4

- Verdict: **REJECT**
- Reviewer: `reviewer-renata`
- Review-fix commits: `a80345c`, `25a106b`
- Mission: `11-nyxid-mobile-approval-01KZ630N`

## Contract interpretation

- A lock generation is the exact `(dev, ino)` pair of the owner-only lock file.
  Serialization requires the live lock pathname to remain unavailable to every
  contender for the full critical section; moving an active generation aside is
  equivalent to releasing it.
- Recovery `projectionHash` is the lowercase SHA-256 of the exact canonical
  `tool_arguments` UTF-8 bytes. WP04 must compare it exactly with the persisted
  projection binding and must never receive raw arguments.

## Release-blocking findings

### BLOCKER 1 - Stale takeover temporarily removes an active lock and permits concurrent refresh

Affected code:

- `src/adapters/nyxid-approval-session.ts:475-531`
- `tests/unit/nyxid-approval-session.test.ts:312-358`

`removeStaleLock()` now closes the cycle-3 stat-to-path-unlink window by
renaming `lockPath` to a takeover path and checking the isolated inode.
However, the rename itself moves whichever generation is currently at
`lockPath`. If a fresh owner replaces the stale generation after the final
snapshot, its active lock is moved out of the well-known pathname before the
generation mismatch is detected. A third process can then create `lockPath`
and enter the refresh critical section while the displaced owner is still
refreshing.

The restore path does not repair that overlap. If the third contender owns
`lockPath`, `restoreIsolatedLock()` treats `EEXIST` as success and returns
without removing the takeover artifact. The displaced owner and the third
owner have already overlapped, and the displaced generation remains
quarantined after both owners exit.

An independent public-entry-point probe forced this schedule after the final
stale snapshot and before takeover validation. It reproduced identically in
20/20 runs:

```json
{
  "maxConcurrentRefreshCalls": 2,
  "reviewerBErrorCode": "APPROVAL_SESSION_REQUIRED",
  "quarantinePresentDuringOverlap": 1,
  "quarantineContainsDisplacedGeneration": true,
  "livePathOwnedByThirdContender": true,
  "quarantinePresentAfterOwnersRelease": 1
}
```

This still violates FR-004 and T013: refresh is not serialized and an active
lock generation can be displaced even though the takeover caller itself fails
closed.

Required remediation:

1. Redesign stale takeover so no contender can observe an absent/available live
   lock pathname while an inspected replacement generation may be active. The
   takeover and release protocols must both be generation-fenced; moving an
   unverified live inode aside and restoring it later is insufficient.
2. Add a deterministic three-contender regression test: A replaces the stale
   generation after B's final snapshot, B pauses after its destructive step,
   and C attempts acquisition. Assert at most one refresh callback is active,
   A's generation is never displaced from its ownership contract, C cannot
   enter, B remains bounded, and no `.takeover-*` artifact survives.
3. Add restoration/cleanup failure coverage for `EEXIST` and failed cleanup.
   Preserve rejection of symlinked, wrong-owner, weak-mode, non-regular,
   oversized, and multiply-linked lock artifacts.
4. Repeat the expired-generation, concurrent-401, and new three-contender cases
   at least 20 times.

### BLOCKER 2 - The sensitive session module misses its per-file coverage gate

The focused per-file coverage command fails even though aggregate coverage
passes:

```text
nyxid-approval-client.ts  lines 99.27%  branches 95.87%
nyxid-approval-session.ts lines 94.47%  branches 89.40%

ERROR: Coverage for lines (94.47%) does not meet threshold (95%)
ERROR: Coverage for branches (89.4%) does not meet threshold (90%)
```

The aggregate result is 95.89% lines and 91.40% branches, but it masks the
session shortfall with client coverage. Reviewer Guidance requires the 95% line
and 90% branch threshold for the two sensitive adapter modules. The uncovered
takeover/restoration branches correspond directly to BLOCKER 1.

Required remediation:

1. Add behavior-level coverage for the three-contender takeover and every
   restoration/cleanup outcome; do not add implementation-only assertions.
2. Run coverage with `--coverage.thresholds.perFile=true` and require both
   sensitive adapter files to meet lines >=95% and branches >=90%.

## Cycle-4 projection contract disposition

- PASS - `NyxApprovalRequestSnapshot.projectionHash` is computed from the exact
  canonical UTF-8 bytes and is lowercase 64-character SHA-256 evidence suitable
  for WP04's persisted projection comparison.
- PASS - the client returns only the digest; canonical raw arguments and a
  runtime sentinel were absent from serialized results.
- PASS - noncanonical and oversized `tool_arguments` fail with sanitized
  `APPROVAL_PROVIDER_PROTOCOL_ERROR`; serialized failures contain no raw body or
  argument bytes.
- PASS with dependency invariant - a bounded canonical but schema-incomplete
  object is hashed rather than returned. This is safe only because WP04 must
  compare the digest exactly to the persisted canonical `projectionHash` and
  discard every mismatch; it must not treat digest presence as compatibility.

## Verification evidence

- PASS - focused WP03 suites: 83 tests.
- PASS - existing lock/concurrency selection: 20/20 repeated runs.
- PASS - serial full suite: 1068 passed, 8 skipped.
- PASS - `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
- PASS - `pnpm secret:scan`.
- PASS - net diff contains only the five WP03-owned files; frozen WP01 config,
  provider, and projection files have no WP03 commit.
- PASS - `git diff --check`.
- FAIL - independent three-contender takeover probe: concurrent refresh and
  leaked quarantine artifact reproduced 20/20.
- FAIL - per-file sensitive coverage: session lines 94.47%, branches 89.40%.

## Subtask verdicts

- T011: PASS
- T012: PASS
- T013: FAIL - active replacement generation can be quarantined while another
  contender enters the refresh critical section.
- T014: PASS
- T015: PASS - including bounded recovery projection digest and redaction.

## WP review anti-pattern checklist

1. Dead code: N/A - WP03 is the declared adapter boundary for dependent
   WP04/WP05; no unrelated public module was introduced.
2. Synthetic-fixture test: FAIL - the cycle-4 final-snapshot test remains green
   while the observable single-owner contract is violated by a third contender.
3. Silent empty return: PASS - cleanup-only catches do not infer approval or
   expose secrets; the takeover cleanup behavior is reported separately above.
4. FR coverage: FAIL - FR-004 lacks the three-contender quarantine-window case,
   and the sensitive session module misses both per-file thresholds.
5. Frozen surface: PASS - the net implementation diff changes only the five
   WP03-owned files and no frozen WP01 contract file.
6. Locked decision: PASS - human detail routing, the canonical status tuple,
   and fail-closed recovery digest behavior remain aligned with mission intent.
7. Shared-file ownership: PASS - lane-c owns the five changed files and no WP02
   implementation/status edit is part of this review artifact.
8. Production fragility: FAIL - takeover can create two concurrent token-pair
   refresh owners and leave an owner-only quarantine artifact indefinitely.

## Downstream impact

WP04 depends on WP03. Do not consume or merge the adapter until the takeover
protocol is corrected and the per-file gate passes. After remediation, WP04
must rebase and consume `projectionHash` only as an exact comparison against the
persisted projection binding; raw `tool_arguments` must remain outside its
service, persistence, logs, and result contracts.
