---
affected_files: []
cycle_number: 1
mission_slug: 14-aelf-reconciliation-review-closure-01KZN0T7
reproduction_command:
reviewed_at: '2026-08-10T06:08:20Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 1

**Verdict: changes requested**

## BLOCKER-1: The closed alias contract is not protected by a deletion-sensitive mirror assertion

The contract declares the exact block-height alias set as `blockHeight`, `BlockHeight`, `blockNumber`, and `BlockNumber` in `contracts/alias-and-evidence-closure.md:12`, and the runtime constant contains that set in `src/domain/transaction-effect.ts:7`. However, the committed tests only exercise `BlockNumber` paired with `blockHeight` or `BlockHeight` at `tests/unit/aelf-node-adapter.test.ts:877` and `tests/unit/aelf-node-adapter.test.ts:881`; `blockNumber` never appears in the focused test surface.

Independent deletion evidence confirms the gap: temporarily removing only `blockNumber` from `blockHeightAliases` and running

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts tests/integration/public-transaction-effect-route.test.ts tests/integration/transaction-result.test.ts
```

still passed all 3 files and all 98 tests. The mutation was restored, and `src/domain/transaction-effect.ts` returned to the pre-mutation short hash `c0a30ca5d90c` with no tracked diff.

This violates the runtime review contract round-trip gate: a newly introduced closed set must have a byte-for-byte runtime-versus-test/docs mirror assertion. As written, a future removal or spelling drift of a contracted alias can pass every focused regression.

### Required remediation

1. Add one explicit test-side expected alias registry covering all 11 contract groups and assert it mirrors the runtime registry byte-for-byte, without parsing production source text.
2. Add deletion-sensitive behavioral coverage for every supported member, including the single `blockNumber` path and a duplicate involving `blockNumber`, so removing any member makes the focused suite fail.
3. Re-run the 98-test focused command and repeat the `blockNumber` deletion check; the deletion run must fail for the missing contract member.

## Verified non-blocking evidence

- Commit `92b26b3b108c943512b454adbad59b50a2c1c2ba` is confined to the four owned files.
- All 11 groups and all 27 individual aliases work in the current implementation; 16 representative duplicate pairs and provider/query identity mismatch rejected in an independent runtime round-trip.
- Focused GREEN passed 98/98; full suite passed 1916 with 19 skipped; typecheck, lint, build, contract 61/61, architectural 2/2, security 84/84 plus secret-health 2 passed/6 skipped, docs, dependency audit, and secret scan passed.
- Adapter and projector guard deletion checks failed at the intended public/direct assertions, proving both guard placements are non-vacuous.
- Mission 13 closure fields, commit provenance, status 2/2 done, and all seven historical SHA-256 values match the handoff packet. Mission 13 artifact reconciliation remains an orchestrator prerequisite after WP approval.
