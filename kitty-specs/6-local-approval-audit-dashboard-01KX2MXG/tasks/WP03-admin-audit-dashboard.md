---
work_package_id: WP03
title: Admin Audit Dashboard
dependencies:
- WP01
requirement_refs:
- FR-004
- FR-005
- FR-007
- FR-008
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T007
- T008
- T009
shell_pid: "84410"
history: []
authoritative_surface: src/routes/admin.ts
create_intent:
- src/routes/admin.ts
- src/ui/audit-dashboard.ts
- tests/integration/audit-dashboard.test.ts
execution_mode: code_change
owned_files:
- src/routes/admin.ts
- src/ui/audit-dashboard.ts
- src/schemas/audit.ts
- src/services/audit-service.ts
- tests/integration/audit-dashboard.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
---

## Objective

Add an admin-only read-only audit dashboard that displays the original-plan minimum audit fields with bounded filters.

## Subtasks

### T007 - Dashboard route and renderer

- Add `GET /admin/audit-dashboard` or equivalent.
- Require admin identity.
- Render time, user, agent/session, operation, wallet, chain, risk, approval, txId, status, traceId.

### T008 - Filters and pagination

- Support bounded `limit` and non-negative `offset`.
- Support safe filters for status, operationId and walletId.
- Reject malformed or over-limit queries safely.

### T009 - Tests

- Cover admin success and non-admin denial.
- Cover escaping and missing optional fields.
- Cover invalid query handling and pagination links.

## Validation

```bash
pnpm test -- tests/integration/audit-dashboard.test.ts tests/integration/admin-audit.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Dashboard is admin-only, read-only and bounded.
- No raw request/response payload or secret-bearing value is rendered.

## Activity Log

- 2026-07-09T06:02:44Z – user – shell_pid=84410 – Ready for review
- 2026-07-09T06:04:43Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-09T06:09:43Z – user – shell_pid=84410 – Review passed: admin audit dashboard auth, bounded filters, escaping/redaction, local headers, catalog absence, lint, and build satisfy WP03; amount/approval render safe placeholders until audit schema carries those fields
