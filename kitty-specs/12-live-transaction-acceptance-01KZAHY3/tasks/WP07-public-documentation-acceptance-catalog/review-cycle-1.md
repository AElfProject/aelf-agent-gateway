---
affected_files:
- docs/nyxid-aelf-gateway-operator-guide.md
- scripts/generate-api-docs.ts
- tests/contract/completion-audit.test.ts
- tests/contract/readme-api-sync.test.ts
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: "pnpm exec vitest run tests/contract/completion-audit.test.ts tests/contract/readme-api-sync.test.ts"
reviewed_at: '2026-08-06T19:28:51Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP07
---

# WP07 Review Cycle 1 — Changes Requested

**Verdict:** REJECT
**Reviewer:** reviewer-renata
**Reviewed implementation:** `8a1de1002c98602e50a3a2526d91b588213cac43`

## Blocking findings

### 1. Current operator preflight still validates the legacy 38-operation list

`docs/nyxid-aelf-gateway-operator-guide.md:200` correctly labels section 4 as the legacy v0.2 38-operation baseline and points current truth to the generated exact-72 READMEs. However, the active preflight and catalog-proof checks at lines 237 and 304 still require operation IDs to match “section 4”. An operator can therefore satisfy the documented procedure with only the legacy subset, contradicting T039, FR-006, and the exact-72 release contract.

**Required remediation:** update those active checks to require the canonical generated exact-72 catalog and runtime validator (`pnpm verify:catalog` / `pnpm docs:api:check`). Keep section 4 explicitly historical; do not hand-copy another 72-operation list into the guide.

**Verification:** a reviewer must be able to follow every current preflight statement without being directed back to the 38-operation baseline.

### 2. The new false-PASS/privacy test is a synthetic fixture, not a production-boundary test

`tests/contract/completion-audit.test.ts:184-251` defines `findForbiddenPublicFields` and `validateSyntheticPublicWrite` inside the test file, then tests those local copies. The test never imports or invokes `sanitizeLiveEvidence` or `assertPublicEvidenceBoundary`. Deleting or regressing the production sanitizer would leave this test green, so it fails the review prompt’s deletion test and anti-pattern item 2.

**Required remediation:** drive the adversarial forbidden-field, `TBD`, closed-status, missing transaction-reference, and zero-effect PASS cases through the production sanitizer/publication boundary. Reuse production-shaped ledger fixtures or the existing production fixture seam; do not duplicate validation rules in the contract test.

**Verification:** demonstrate that deleting the corresponding production validation makes the focused test fail.

### 3. The completion audit does not detect stale local links

`tests/contract/completion-audit.test.ts:82-114` checks only whether Markdown contains expected link strings. It never resolves the relative destinations or asserts that non-planned targets exist. A renamed or deleted operator guide/runbook/catalog would leave the test green, contrary to T042 and the Definition of Done requirement that stale links be rejected.

**Required remediation:** resolve every required relative documentation target from its source document and assert existence. Explicitly model the two intentionally absent WP08 planned destinations as the only allowed missing targets; do not weaken the check with a broad missing-link exception.

**Verification:** mutate one required destination to a nonexistent path and show the focused test fails, while the two named planned WP08 destinations remain accepted.

### 4. Generated catalog marker validation accepts a duplicate end marker

`scripts/generate-api-docs.ts:63-75` rejects duplicate begin markers but does not count end markers. Appending a second `<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->` is accepted by `extractGeneratedApiSection`; the current marker test at `tests/contract/readme-api-sync.test.ts:62-75` also misses this case. This violates T037’s one-begin/one-end invariant and marker-drift gate.

**Required remediation:** require exactly one begin marker and exactly one end marker, in valid order, and add focused mutations for duplicate begin, duplicate end, missing begin, missing end, and reversed order.

**Verification:** both authoritative READMEs remain in-memory idempotent and every malformed marker mutation fails closed.

## Independent verification results

- PASS — exact catalog and strict send schemas: `pnpm verify:catalog`; 72 operation IDs, exact method/path rows, all governed send bodies `prepareId`-only.
- PASS — focused contracts: 2 files, 15 tests.
- PASS — complete contract suite: 7 files, 57 tests.
- PASS — security suite: 13 files / 80 tests plus health secret checks 2 passed / 6 skipped.
- PASS — `pnpm docs:api:check`, `pnpm secret:scan`, and `pnpm typecheck`.
- PASS — both README generated sections have 72 rows and are in-memory idempotent; `README_EN.md` is a compatibility-only shim.
- PASS — 58 non-planned local links currently resolve; the two intentionally absent WP08 evidence destinations were treated as planned outputs.
- PASS — historical v0.2/v0.3 evidence files are unchanged by `8a1de10`; no Mission 12 live `PASS` was fabricated.
- PASS — no live provider, node, wallet, private ledger, or write path was invoked.

## WP anti-pattern checklist

1. Dead code — N/A (documentation/test package; no new production module).
2. Synthetic-fixture test — **FAIL** (finding 2; approval blocker).
3. Silent empty return — PASS/N/A.
4. FR coverage — **FAIL** for production-coupled FR-011/NFR-003 adversarial proof until finding 2 is fixed.
5. Frozen surface — PASS under the explicit compatibility interpretation: `README_EN.md` is now a nine-line shim and no historical evidence/source dependency was changed.
6. Locked decision — PASS: no composite approval, Mobile acceptance path, generic dispatcher, substitute action, or false-PASS path is documented as shipped behavior.
7. Shared-file ownership — N/A; WP07 owns lane-g alone.
8. Production fragility — N/A; no production raise path was added by WP07.

## Downstream impact

WP08 depends on WP07. After the fixes are implemented and WP07 is resubmitted, WP08 must rebase or refresh its documentation/evidence assumptions before execution or publication.
