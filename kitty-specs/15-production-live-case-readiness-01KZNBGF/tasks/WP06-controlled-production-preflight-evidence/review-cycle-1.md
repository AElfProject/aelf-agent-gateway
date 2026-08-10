---
affected_files: []
cycle_number: 1
mission_slug: 15-production-live-case-readiness-01KZNBGF
reproduction_command:
reviewed_at: '2026-08-10T17:09:12Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP06
---

# WP06 Runtime Blocker 1

Verdict: **Upstream correction required before production preflight**

## Blocker

The reviewed CLI cannot execute T028's typed read-only fourteen-case preflight.
`runLiveAcceptanceCli()` returns before loading the reviewed case plan, opening
the private ledger, or composing the production runtime whenever `--execute`
is absent. Existing runner tests explicitly require `composed === 0` for the
path-only read-only invocation.

This is a Gateway CLI composition defect, not an external wallet, asset, or
provider prerequisite. Using the library entry point directly would bypass the
reviewed operator interface and cannot establish WP06 acceptance evidence.

## Evidence

- Candidate: `2137d7b7119dc7d082012462c9dfdd8b32b52f17`
- Production code: `scripts/live-acceptance.ts:2049-2080`
- Locked no-op tests: `tests/ops/live-acceptance-runner.test.ts:421-445` and
  `tests/ops/live-acceptance-runner.test.ts:598-603`
- Serial release gates: full 2058 passed / 19 skipped; contract 66; security
  87 plus secret health 2; architecture 2; typecheck, lint, build, docs 72,
  dependency audit, secret scan, and diff check passed.
- Effects: zero prepare, approval, signing, send, broadcast, Mobile delivery,
  configuration write, or chain effect.

## Required Remediation

1. Reopen WP04, which owns the live CLI and runner tests.
2. Make a complete `--ledger` + `--case-plan` invocation without `--execute`
   load the plan, open the owner-only ledger, compose the production runtime,
   and execute the real typed fourteen-case preflight with zero write-capable
   calls.
3. Preserve fail-closed behavior for incomplete execution acknowledgements.
4. Add deletion-sensitive production-composition tests and independently
   review the correction.
5. Integrate the corrected WP04 dependency into the frozen WP01-WP05 candidate
   before restarting WP06.

## Safe Stop

No private plan or ledger was created. All domain flags observed false. The
ambient development shell defaulted global write mode to enabled, so the next
acceptance attempt must establish and observe an explicit write-disabled
production acceptance environment before plan or ledger creation.
