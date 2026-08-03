---
work_package_id: WP03
title: CA Approval UI Audit and Catalog Boundary
dependencies:
- WP02
requirement_refs:
- FR-006
- FR-007
- FR-009
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T009
- T010
- T011
- T012
history: []
authoritative_surface: src/domain/nyxid-catalog-contract.ts
create_intent:
- src/ui/approval-page.ts
- src/domain/nyxid-catalog-contract.ts
- tests/security/ca-operation-redaction.test.ts
execution_mode: code_change
owned_files:
- src/services/approval-service.ts
- src/ui/approval-page.ts
- src/services/audit-service.ts
- src/domain/nyxid-catalog-contract.ts
- scripts/verify-nyxid-catalog.ts
- tests/integration/approval-ui.test.ts
- tests/security/ca-operation-redaction.test.ts
- tests/contract/nyxid-catalog.test.ts
- tests/contract/openapi.test.ts
tags: []
agent: "codex"
shell_pid: "84410"
assignee: "codex"
---

## Objective

Make CA operation approvals reviewable in local HTML, auditable in admin views, and safe in the NyxID catalog contract.

## Subtasks

### T009 - Approval summary and UI

- Extend approval summary typing for CA recover and guardian mutation.
- Render operation, chain, CA public metadata, action/target summary, risk, expiry, prepareId, approvalId and payloadHash.
- Escape and redact all dynamic fields.

### T010 - Audit metadata

- Add wallet, chain, CRITICAL risk, approval and tx metadata for CA prepare/send lifecycle.
- Keep dashboard rows public-only; no raw request/response payload.

### T011 - Catalog contract

- Add curated CA operation IDs to required catalog operations.
- Keep raw CA recover/guardian/forward-call/import/export operation IDs forbidden.
- Extend prepareId-only body validation to CA send routes.

### T012 - Regression tests

- Cover CA approval HTML rendering and no secret leakage.
- Cover raw CA operation IDs absent from OpenAPI.
- Cover CA send schemas reject extra fields.
- Cover secret scan/redaction fixtures for CA provider and UI paths.

## Validation

```bash
pnpm test -- tests/integration/approval-ui.test.ts
pnpm test -- tests/security/ca-operation-redaction.test.ts
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm lint
pnpm build
```

## Definition of Done

- CA approvals render safely in the local approval page.
- Audit and dashboard surfaces remain public-only.
- Catalog verifier proves curated CA tools are present and raw CA tools are absent.

## Activity Log

- 2026-07-09T08:16:37Z – codex – shell_pid=63251 – Started WP03 implementation in lane-c
- 2026-07-09T08:33:42Z – codex – shell_pid=72228 – Implementation commit 5993ec9 is ready for review; validation passed: approval UI, CA redaction security, contract tests, test:security, lint, build and NyxID catalog verifier.
- 2026-07-09T08:35:44Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-09T08:37:56Z – user – shell_pid=84410 – Review passed: anti-pattern checklist PASS for dead code, synthetic fixtures, silent empty returns, FR coverage, frozen/protected files, locked decisions, shared ownership and production fragility. WP03 commit 5993ec9 keeps CA approval HTML escaped/redacted, records public-only approval audit metadata for dashboard, extends NyxID catalog required/forbidden/prepareId-only CA boundaries, and validation passed: approval UI, CA redaction security, test:contract, test:security, lint, build and catalog verifier.
