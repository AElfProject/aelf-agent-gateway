---
cycle_number: 1
mission_slug: 16-truthful-live-blocker-classification-01KZPVDB
reviewed_at: '2026-08-11T03:42:22Z'
reviewer_agent: codex:gpt-5.6-sol:reviewer-renata:reviewer
verdict: rejected
wp_id: WP02
---

# WP02 Review Cycle 1

**Verdict: REQUEST CHANGES**

## Blockers

### Issue 1 - HIGH: TOKEN-02/03 blockers are synthesized rather than observed

`scripts/live-acceptance.ts:1155` and `scripts/live-acceptance.ts:1165` implement the
production TOKEN-02 and TOKEN-03 readers without any provider/current-state read. They
return hard-coded `false` facts for funding, cap, SEED purchase, authority, and create
configuration. The readiness evaluator then deterministically publishes
`MAINCHAIN_FUNDING` and `TOKEN_CREATE_SYNC`, and the refreshed evidence reports those
as typed external prerequisites (`docs/live-transaction-acceptance-report.md:47`).

This violates C-005 and the truthful-blocker invariant: the run did not observe that
funding, purchase, or create state was absent. Replace these synthetic facts with trusted
typed observations, or keep the cases as bounded `NOT_RUN` until such facts can be
formed. Regenerate JSON/Markdown/report evidence after the correction and add a
production-boundary test proving the prerequisite comes from an invoked reader.

### Issue 2 - HIGH: read-only preflight can finish with an APPROVED Token budget

`runTypedReadOnlyPreflight()` validates the Token budget only at
`scripts/live-acceptance.ts:2871`, after the TOKEN-01 gate and quote branches. A
`GATE_DEFECT` at `scripts/live-acceptance.ts:2826` continues before this validation.
An independent reviewer regression started with an `APPROVED` Token budget, returned a
TOKEN-01 defect, and expected rejection; the runner instead resolved successfully:

```text
Received: { mode: "PREFLIGHT", exitCode: 0, rollbackVerified: false }
```

This breaks the exact-fourteen contract's hard precondition/final posture and NFR-006.
Enforce `UNAPPROVED` before any case evaluation and again before successful completion,
including defect and blocked TOKEN-01 paths. Add a regression for an approved ledger plus
a TOKEN-01 defect.

### Issue 3 - MEDIUM: the production exact-14 test is not deletion-sensitive

Temporarily changing the defect branch at `scripts/live-acceptance.ts:2834` from
`continue` to `break` left the named production black-box test at
`tests/ops/live-acceptance-production-composition.test.ts:731` green. Its exact-14
assertions at line 779 count the fourteen rows pre-created by the initial ledger, so they
do not prove that post-defect readers ran. The lower-level runner test correctly failed
because NFT-04 was never evaluated, but T010/C-003 explicitly require deletion-sensitive
production-composition coverage.

Make the black-box test prove at least one reader after the injected defect was invoked
and that all rows represent the current run, rather than untouched initial rows.

## Anti-Pattern Checklist

| # | Result | Review evidence |
|---|---|---|
| 1. Dead code | PASS | New defect branches and projection are reached from production runner/publisher paths. |
| 2. Synthetic-fixture test | FAIL | The black-box exact-14 assertion is satisfied by pre-created ledger rows after continuation is deleted. |
| 3. Silent empty return | PASS | New defect handling is explicit; no undocumented empty return was added. |
| 4. FR coverage | FAIL | FR-005/NFR-006 coverage misses the approved-budget defect path and production continuation proof. |
| 5. Frozen surface | N/A | No frozen/untouchable file was identified for WP02. |
| 6. Locked decision | FAIL | Synthetic TOKEN-02/03 blockers and accepted APPROVED budget contradict C-005 and the read-only contract. |
| 7. Shared-file ownership | PASS | Lane metadata assigns the changed WP02 surfaces to lane-b; WP01 changes are dependency commits. |
| 8. Production fragility | PASS | The new 5xx fail-loud branch is intentionally converted to a bounded readiness defect. |

## Verification

- Focused WP gates: 8 files, 277 tests passed.
- Full suite: 130 files passed, 3 skipped; 2098 tests passed, 19 skipped.
- Typecheck, build, contract (67), architecture (2), security (91 plus 2 secret-focused),
  docs, dependency audit, secret scan, lint, and diff checks passed.
- Restoring one old NFT-03 `caseId + ENDPOINT` rewrite failed the sanitizer test as
  required; restoration returned 30/30 passing.
- Deleting defect continuation failed the runner-focused test but did not fail the
  production black-box test, which is blocker 3.
- All temporary mutations/regressions were removed. Lane HEAD remains `7d0284e`;
  source/test diff is empty, with only the pre-existing untracked
  `.spec-kitty/review-lock.json`.

Governance tooling notes (not implementation blockers): the requested
`section:code-review-checklist` and `tactic:bdd-scenario-lifecycle` contexts were not
available from the current charter/doctrine registry.
