---
affected_files:
  - src/adapters/nyxid-approval-session.ts
  - tests/unit/nyxid-approval-session.test.ts
cycle_number: 3
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/unit/nyxid-approval-session.test.ts tests/provider-contract/nyxid-approval-client.test.ts tests/security/nyxid-approval-session-boundary.test.ts
reviewed_at: '2026-08-05T13:22:21Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 3

- Verdict: **REJECT**
- Reviewer: `reviewer-renata`
- Review-fix commit: `4ca0f78`
- Mission: `11-nyxid-mobile-approval-01KZ630N`

## Release-blocking finding

### BLOCKER - Stale-lock replacement is still unfenced after the second inode check

Affected code:

- `src/adapters/nyxid-approval-session.ts:474-485`
- `tests/unit/nyxid-approval-session.test.ts:281-309`

`removeStaleLock()` compares the first and second `stat` snapshots, then calls
`rm(lockPath)` by pathname. A competing process can replace the stale inode
after the second `stat` has returned but before `rm()` resolves. The remover
then deletes the competitor's fresh lock, retries acquisition, and enters the
refresh critical section concurrently. The new regression test replaces the
lock during the first `lockStat` call, so the second inode check detects it;
it does not exercise the remaining second-stat-to-unlink window.

An independent runtime probe injected replacement after obtaining the second
snapshot and before returning it. The current implementation produced:

```text
{"outcome":"resolved","calls":1,"statCalls":2,"replacedAfterSecondStat":true,"finalLock":"<missing>"}
```

The fresh lock was removed and refresh executed. This violates FR-004 and
T013's requirement that refresh remain serialized and never proceed unlocked.

Required remediation:

1. Replace the check-then-path-unlink sequence with a stale-lock takeover
   protocol whose destructive step is fenced to the exact inspected lock
   generation; a pathname-only `rm()` after `stat` is insufficient.
2. Add a deterministic regression test that replaces the lock after the final
   validation snapshot but before stale-lock removal. Assert the fresh lock is
   preserved, refresh is not called, and acquisition remains bounded.
3. Retain rejection of stable symlink, wrong-owner, weak-mode, non-regular,
   oversized, and multiply-linked lock artifacts. Re-run both concurrent
   refresh scenarios at least 20 times.

## Cycle-2 finding disposition

- FAIL - nondeterministic lock race / stale-lock replacement fencing: the
  original release race is improved, but the final replacement window remains
  reproducible.
- PASS - second-stage-open handle cleanup: both optional stage handles are now
  acquired inside one `try/finally`, and the deterministic failure test proves
  the first handle closes when the second open fails.
- PASS - exact canonical status set: one exported tuple defines the runtime
  type/check, and the provider-contract test asserts the exact frozen sequence
  `pending`, `approved`, `rejected`, `expired` while unknown status remains
  fail-closed.

## Verification evidence

- PASS - focused WP03 suites: 69 tests.
- PASS - 20/20 repeated runs of expired-generation, concurrent-401, unlink,
  and replacement lock cases.
- PASS - serial full suite: 1054 passed, 8 skipped.
- PASS - `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
- PASS - sensitive adapter coverage: 97.64% lines and 93.47% branches.
- PASS - net diff contains only the five WP03-owned files; `git diff --check`
  is clean.
- FAIL - independent second-stat replacement probe removes a fresh lock and
  performs one refresh.

The first full-suite attempt ran concurrently with `pnpm build` and had one
`ENOTEMPTY` failure in the built-runtime smoke test because both commands
rebuilt `dist/provider-skills`. The required serial rerun passed completely;
this harness contention is not attributed to WP03.

## Subtask verdicts

- T011: PASS
- T012: PASS
- T013: FAIL - stale-lock takeover can delete a replacement lock and bypass
  serialization.
- T014: PASS
- T015: PASS

## WP review anti-pattern checklist

1. Dead code: N/A - WP03 is the declared adapter boundary for dependent
   WP04/WP05; no unrelated public module was introduced.
2. Synthetic-fixture test: PASS - owned tests invoke public production adapter
   entry points; the blocker is a missing final-window race case, not a literal
   fixture assertion.
3. Silent empty return: PASS - no silent empty production return was found;
   cleanup-only catches do not infer approval.
4. FR coverage: FAIL - FR-004 is not covered for replacement after the final
   inode snapshot, and the production behavior violates serialization.
5. Frozen surface: PASS - the WP03 net implementation diff changes only its
   five owned files and no frozen WP01 contract file.
6. Locked decision: PASS - the human detail route and exact closed status set
   match the frozen contract.
7. Shared-file ownership: PASS - WP03 owns lane-c alone and no cross-lane
   implementation file is in the net diff.
8. Production fragility: FAIL - a transient stale-lock replacement can remove
   an active peer's lock and permit concurrent refresh-token use.

## Downstream impact

WP04 depends on WP03. Do not consume or merge this adapter until stale-lock
takeover is generation-fenced; any dependent lane based on WP03 must rebase
after the correction.
