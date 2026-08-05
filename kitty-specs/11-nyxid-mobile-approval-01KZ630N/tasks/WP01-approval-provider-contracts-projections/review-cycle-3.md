---
affected_files:
  - src/domain/approval-provider.ts
  - tests/contract/approval-provider-contract.test.ts
cycle_number: 3
mission_slug: 11-nyxid-mobile-approval-01KZ630N
reproduction_command: pnpm exec vitest run tests/contract/approval-provider-contract.test.ts
reviewed_at: '2026-08-05T11:24:16Z'
reviewer_agent: codex:codex-auto-review:reviewer-renata:reviewer
verdict: rejected
wp_id: WP01
---


# WP01 Review Cycle 3 - Changes Requested

## Verdict

**Rejected.** The immutable payload/projection binding, strict explicit configuration, mutation matrix, exact catalog, summary boundary, full regression, and coverage gates pass. One frozen error-contract mismatch remains and must be corrected before WP02/WP03 consume the provider port.

## Blocking finding

### P1 - Stable error metadata diverges from the frozen adapter contract

`APPROVAL_SUBJECT_UNSUPPORTED` is implemented and contract-tested as HTTP 422, while the frozen Mission 11 adapter contract requires HTTP 409. `APPROVAL_PROVIDER_PROTOCOL_ERROR` is implemented as always non-retriable, while the frozen contract requires the adapter to classify protocol failures as retriable or non-retriable by class.

Required correction:

- Change `APPROVAL_SUBJECT_UNSUPPORTED` to HTTP 409 and lock it in the exact metadata test.
- Represent protocol-error retry behavior as an explicit class-dependent policy. Each `ApprovalProviderError` instance must expose one concrete Boolean `retriable` value; missing classification defaults fail closed to false, and only the protocol-error code may accept a class override.
- Add RED tests for protocol-error instances in both classes, reject an override on any fixed-policy code, and keep all messages free of upstream details.

## Accepted evidence

- Focused WP01 suite: 29/29 passed before this review finding.
- Contract suite: 40/40 passed before the new contract correction.
- Full suite: 983 passed, 8 skipped; no failures.
- Full coverage: 86.31% lines, 80.19% branches; approval projection 100% lines and 97.61% branches.
- Typecheck, lint, build, and secret scan passed.
- Net implementation diff contains exactly the six WP01 owned files.
- The scoped foundational-module exception remains accepted: WP02/WP03 are the first production importers and WP05 must prove complete live-path use before mission acceptance.

## Residual review requirement

After the focused fix, rerun the contract/focused suites, typecheck, lint, build, full regression, coverage, and secret scan. The next reviewer must compare every stable error row against `contracts/nyxid-approval-adapter-contract.md` rather than relying only on the implementation-owned test fixture.
