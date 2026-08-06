---
affected_files: []
cycle_number: 2
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command:
reviewed_at: '2026-08-05T10:46:55Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP01
---

# WP01 Review Cycle 1 — Changes Requested

## Verdict

**Rejected.** The implementation has useful closed inventories and focused tests, but it does not enforce the immutable authorization binding required before an outbound NyxID delivery is created. It also leaves all new production modules without production callers.

## Blocking findings

### P0 — Allowed projection evidence is not bound to `authorizationHash`

`createApprovalDeliveryProjection()` accepts any allowlisted `projectionEvidence` so long as `subject.authorizationHash` merely has the lowercase SHA-256 *shape*. It copies that supplied hash into `payloadHash` and derives a separate `projectionHash`; it never verifies that either hash binds the operation/common fields/details to the persisted immutable payload.

Evidence: with one unchanged `TX_INTENT` subject and authorization hash, changing `TRANSFER.projectionEvidence.to` from `ELF_TO_AELF` to `ATTACKER_ADDRESS` succeeds and yields a different projection hash. The delivery therefore represents a different transaction while retaining the authorization hash claimed for the original payload. This violates WP01 T004 step 8, FR-008, FR-009, and the mission invariant that the public projection digest is bound to the immutable intent.

Required correction: derive and verify the operation-specific canonical binding against the persisted authorization/payload hash before delivery, and reject every mismatch. Add mutation tests for all allowed evidence fields and common fields (`operation`, `chainId`, `riskLevel`, `expiresAt`) proving a reused subject hash cannot authorize altered delivery content.

### P1 — New production modules are dead code

No production source imports or calls `src/config/approval-provider.ts`, `src/domain/approval-provider.ts`, or `src/domain/approval-projection.ts`; all references are within the new files or tests. The new provider contract and projector therefore cannot protect any current governed write, and the required registry is not yet on a live prepare/delivery path. This fails the reviewer dead-code gate and does not substantiate FR-001/FR-019/FR-027.

Required correction: integrate the approved public boundary into a production path within the WP ownership/mission sequencing rules, or provide the required explicit coordination and a scoped, reviewed exception if the dependency graph intentionally defers all callers. Add an integration/contract assertion that a production governed write reaches the registry and fails closed for an unsupported subject/projector.

### P1 — Explicit empty configuration values silently fall back

Configured blank/whitespace values are treated as absent defaults: `GATEWAY_APPROVAL_PROVIDER=" "` selects `NYXID`; `NYXID_APPROVAL_REQUIRE_PUSH=""` selects `true`; and blank numeric settings select their defaults. The WP requires `GATEWAY_APPROVAL_PROVIDER` to accept only trimmed `nyxid`/`local`, Boolean to accept only exact `true|false`, and invalid configuration to fail startup rather than silently change authorization behavior.

Required correction: distinguish an unset environment variable from a present-but-empty/whitespace value, reject the latter for explicitly supplied provider/Boolean/numeric settings, and add matrix tests for each case.

## Non-blocking / follow-up quality gaps

- The coverage test does not lock the generated-summary boundary, and its catalog assertion checks only `length === 65`; a replacement 65-item catalog or a summary-limit regression would pass. Add exact catalog/operation-ID comparison and `maxSummaryLength` at/over-boundary tests.
- The single implementation commit contains tests and production code together. No committed or recorded RED evidence was found for the mandated T001 RED-first sequence. Preserve the requested RED evidence in the next cycle.
- WP frontmatter still names the implementer profile `node-norris` while the task is being reviewed by `reviewer-renata`; correct the workflow metadata in the normal task transition.

## Verification performed

- Focused WP01: **23/23 passed**.
- `pnpm typecheck`, `pnpm lint`, `pnpm test:contract` (**40/40**), and `pnpm build`: passed.
- Focused module coverage: config **95.74% lines / 93.75% branches**; projection **99.06% lines / 96.15% branches**; provider **100% statements/branches**. The focused global coverage command is expected to miss global thresholds because it exercises only WP01 tests.
- Deletion check in an isolated disposable worktree: removing each new implementation module (`config`, `approval-provider`, `approval-projection`) made its corresponding focused test exit 1; the reviewed worktree was restored unchanged.
- Full `pnpm test` and `pnpm test:coverage`: **3 failing security boundary tests**; all report the same five personal-path scanner findings in `kitty-specs/11.../analysis-report.md` and `kitty-specs/12.../status.events.jsonl`. Both paths exist in the mission base and are absent from the WP01 six-file diff, so these are baseline failures, not introduced by WP01.
- `pnpm secret:scan` reports the same five baseline findings.

## Anti-pattern checklist

| Gate | Result |
| --- | --- |
| Dead code | FAIL |
| Synthetic-fixture test | FAIL (binding test is missing; fixtures do not exercise immutable payload binding) |
| Silent empty return | PASS |
| FR coverage | FAIL (FR-001/019/027 have no live production path) |
| Frozen surface | PASS |
| Locked decision | FAIL (digest binding invariant is not enforced) |
| Shared-file ownership | PASS |
| Production fragility | PASS |
