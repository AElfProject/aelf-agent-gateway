---
affected_files: []
cycle_number: 1
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command:
reviewed_at: '2026-08-10T15:30:13Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

# WP05 Review Cycle 1

Verdict: **Changes requested**

## Blocking findings

### 1. Public output paths are not confined to the repository

T024 explicitly requires the publisher to preserve the repository-root output restriction and path safety. `publishLiveEvidence()` currently resolves the two output paths and checks only overlap/target type before replacing them; it never proves either canonical target is inside `repositoryRoot`. The focused boundary test demonstrates the gap by passing `repositoryRoot: process.cwd()` while successfully writing both public artifacts under an unrelated temporary directory.

Required remediation:

- Canonicalize both output parents/targets and reject either output outside `repositoryRoot`, including `..` and symlink escapes.
- Keep the private ledger outside the repository, but make the public output test fixture use a separate temporary repository root with outputs inside it.
- Add negative black-box cases for an outside target and a canonical/symlink escape; assert old targets are not replaced.

Affected evidence: `scripts/publish-live-evidence.ts:155`, `tests/security/live-evidence-boundary.test.ts:99`, WP05 T024 step 2.

### 2. Current Mission 15 documentation publishes to the wrong artifacts

The Mission 15 lane/WP06 contract owns and updates `docs/live-transaction-evidence.json` and `docs/live-transaction-evidence.md`, but the new Mission 15 README, runbook, and operator command still point to the older `docs/output/live-transaction-acceptance.{json,md}` destinations. Those linked files do not exist, and WP06 is not contracted to create them. Following the reviewed operator command would therefore publish a second pair while leaving the revision-bound WP06 evidence stale.

Required remediation:

- Change current Mission 15 publication links, destination text, and the Section 16 publisher command to `docs/live-transaction-evidence.json` and `docs/live-transaction-evidence.md`.
- Preserve explicitly historical Mission 12/WP08 text only where it is clearly marked historical.
- Add contract assertions that mirror the WP06 destination pair exactly and fail on the obsolete `docs/output/live-transaction-acceptance.*` pair in current Mission 15 sections.

Affected evidence: `README.md:59`, `README.md:225`, `docs/live-transaction-acceptance.md:350`, `docs/nyxid-aelf-gateway-operator-guide.md:1235`, `kitty-specs/15-production-live-case-readiness-01KZNBGF/tasks/WP06-controlled-production-preflight-evidence.md:225`.

### 3. JSON/Markdown semantic parity is not deletion-sensitive

T023 requires JSON/Markdown semantic parity. The current test checks canonical IDs plus selected TOKEN-01/write/prerequisite fragments, but does not round-trip every Markdown column against every JSON row. An independent mutation deleting `entry.observation` from the Markdown renderer still passed all `tests/security/live-evidence-boundary.test.ts` tests (`14/14`). The rendered table then had a missing semantic field and a header/row column mismatch without a failing gate.

Required remediation:

- Parse all 14 Markdown rows and compare revision, UTC, chain, bounded value, status, effect count, transaction reference, verified read, observation, and prerequisite against the JSON projection.
- Assert the exact 11-column row shape and preserve canonical order.
- Repeat a deletion mutation for at least `observation` (or another non-selected field) and prove the focused boundary test fails for the missing parity field.

Affected evidence: `scripts/publish-live-evidence.ts:124`, `scripts/publish-live-evidence.ts:136`, `tests/security/live-evidence-boundary.test.ts:99`.

## Independent gate evidence

- Focused publisher/contracts: 35 passed.
- Contract suite: 65 passed.
- Security suite: 86 passed; secret health 2 passed / 6 skipped.
- Full suite: 2056 passed / 19 skipped.
- Architectural: 2 passed.
- Typecheck, build, docs API check (72 operations), dependency audit, secret scan, and `git diff --check`: passed.
- MainChain exclusion deletion mutation: failed precisely (1 of 14 completion-audit tests), restored, focused returned to 35 passed.
- Markdown observation deletion mutation: unexpectedly passed 14/14, restored, boundary returned to 14 passed.
- WP05 commit `9d7afe8` changes exactly the 9 owned files; WP06 evidence/report files are untouched.

## Anti-pattern checklist

1. Dead code: PASS - no new module; publisher remains reachable from its CLI entry point.
2. Synthetic-fixture test: PASS - security tests call the production `publishLiveEvidence()` boundary.
3. Silent empty return: PASS - no new silent empty-return path in the WP05 production diff.
4. FR coverage: FAIL - the required cross-format parity behavior is not fully asserted, as proven by mutation.
5. Frozen surface: PASS - WP06-owned evidence/report files were not modified.
6. Locked decision: FAIL - output destinations and unconstrained output paths contradict committed WP05/WP06 contracts.
7. Shared-file ownership: N/A - the nine WP05 files match the lane ownership manifest.
8. Production fragility: PASS - no new production `raise`/throw was introduced by WP05.

## Downstream impact

WP06 depends on WP05. Keep WP06 planned until these fixes are reviewed; if WP06 work starts from the rejected lane, rebase it after the WP05 correction commit.
