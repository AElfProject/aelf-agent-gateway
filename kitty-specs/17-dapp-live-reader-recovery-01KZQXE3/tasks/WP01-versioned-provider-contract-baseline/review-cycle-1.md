---
affected_files: []
cycle_number: 1
mission_slug: 17-dapp-live-reader-recovery-01KZQXE3
reproduction_command:
reviewed_at: '2026-08-11T08:51:48Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 1

Verdict: REJECT

## Blocking Findings

### 1. Provider provenance is not exact or auditable

`tests/fixtures/provider-contracts/tomorrowdao.json` attributes `networkProposalsList` and `networkProposalGet` to `tests/integration/network-domain.test.ts` at tag `v0.2.0`, but that file only covers organization validation and proposal creation. The two read functions are covered in `tests/unit/network-domain.test.ts` at the pinned tag.

`tests/fixtures/provider-contracts/eforest.json` attributes collection and item reads to `__tests__/unit/01-forest-workflow-p0.test.ts#aelf-forest-get-collection` and `#aelf-forest-get-item`, but neither anchor exists at tag `v0.4.3`. The fixture also does not provide a concrete pinned source reference for the listing read. This contradicts FR-001, C-003, T001 and IC-01, which require exact repo/tag/test-or-tool traceability for the reviewed request/response assumptions.

Required remediation:

- Replace every invalid source reference with a file and anchor that exist at the pinned tag and actually establish the corresponding read contract.
- Give each declared read an unambiguous source test/tool/function reference, including eForest collection, item and listing. If the pinned skill does not establish an endpoint or response field, cite the actual public source of that assumption instead of attributing it to the skill.
- Re-audit the minimal request and response fields against those sources and correct any aspirational fields that are not provider response fields.

Verification commands used by the reviewer:

```bash
git clone --depth 1 --branch v0.2.0 https://github.com/TomorrowDAOProject/tomorrowDAO-skill
git clone --depth 1 --branch v0.4.3 https://github.com/eforest-finance/eforest-agent-skills
rg -F 'networkProposalsList' tests/integration/network-domain.test.ts tests/unit/network-domain.test.ts
rg -F -e 'aelf-forest-get-collection' -e 'aelf-forest-get-item' __tests__/unit/01-forest-workflow-p0.test.ts
```

### 2. The fixture test is not deletion-sensitive for required request fields or provenance

`tests/provider-contract/provider-contract-provenance.test.ts` checks only that `sourceCases` is non-empty and syntactically safe. Its expected table does not pin `sourceCases`, `requiredRequestFields` or `requiredResponseFields`; `assertBoundedReadContract()` checks only non-empty arrays and bounds. Deleting a required field such as Awaken quote `amountIn`, or replacing/removing a specific source reference while leaving one string, still passes. This fails the WP independent test and T002, which explicitly require removal of a required request field to make the provider-contract suite fail.

Required remediation:

- Mirror the exact audited source references and per-read required request/response field sets in the test-side closed contract, then compare them byte-for-byte or structurally without subset semantics.
- Add recorded RED/mutation evidence for at least one required request-field deletion and one source-reference deletion or substitution, in addition to the existing export and invariant mutations.
- Keep the test offline and deterministic; upstream network access may be used for audit but must not become a normal test dependency.

## Contract Round-Trip

- `contracts/provider-reader-recovery.md`: in scope; FAIL because the provider provenance used to establish its read assumptions is inaccurate and not deletion-sensitive.
- `contracts/token-cap-proposal.md`: orthogonal to WP01's fixture/export baseline; Token cap behavior remains owned by WP05.

## Anti-Pattern Checklist

1. Dead code: N/A - no production module or public function was added.
2. Synthetic-fixture test: N/A - WP01 intentionally creates test-contract artifacts; callable exports are exercised through the production bundle build path.
3. Silent empty return: N/A - no production path was added.
4. FR coverage: FAIL - FR-001/C-003 exact provenance and T002 request-field deletion sensitivity are not enforced.
5. Frozen surface: PASS - no frozen or untouchable production surface was modified.
6. Locked decision: PASS - fixtures remain read-only and contain no generic dispatch, signer or write export.
7. Shared-file ownership: PASS - all changed files are owned by WP01 and no shared ownership conflict was found.
8. Production fragility: N/A - no production `raise`/`throw` path was added.

## Passing Gates (Not Sufficient For Approval)

- Focused provenance/bundle tests: 8/8
- Provider-contract suite: 445 passed, 1 skipped
- Security: 91/91 plus secret health checks 2 passed, 6 skipped
- Typecheck, build, provider runtime smoke, dependency audit, secret scan and `git diff --check`: passed
