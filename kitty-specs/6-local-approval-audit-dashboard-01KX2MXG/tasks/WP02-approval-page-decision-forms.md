---
work_package_id: WP02
title: Approval Detail Page and Decision Forms
dependencies:
- WP01
requirement_refs:
- FR-001
- FR-002
- FR-003
- FR-009
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T003
- T004
- T005
- T006
shell_pid: "84410"
history: []
authoritative_surface: src/routes/approvals.ts
create_intent:
- src/routes/approvals.ts
- src/ui/approval-page.ts
- tests/integration/approval-ui.test.ts
execution_mode: code_change
owned_files:
- src/routes/approvals.ts
- src/ui/approval-page.ts
- src/services/approval-service.ts
- src/schemas/approval.ts
- tests/integration/approval-ui.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
---

## Objective

Make the existing `approvalUrl` useful as a local browser approval page while preserving JSON/API compatibility.

## Subtasks

### T003 - Transfer approval page

- Render pending transfer approval summary as escaped HTML.
- Show from, to, chain, symbol, amount, raw amount, memo, estimated fee when present, risk, expiry, prepareId and approvalId.

### T004 - Contract write approval page

- Render contract write summary with chain, contract, method, method type, params hash/sanitized params summary, payloadHash, risk, expiry, prepareId and approvalId.
- Avoid misleading transfer labels for contract writes.

### T005 - Browser approve/deny forms

- Add POST-only form decision path.
- Accept only `approve` or `deny`.
- Reuse `ApprovalService` state machine.

### T006 - Compatibility and guards

- Preserve JSON behavior for API clients.
- Block wrong owner, expired approvals and terminal repeat decisions.
- Ensure forms never sign or broadcast.

## Validation

```bash
pnpm test -- tests/integration/approval-ui.test.ts
pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts
pnpm test:contract
pnpm lint
pnpm build
```

## Definition of Done

- Browser approval page supports transfer and contract write approvals.
- Approve/deny form transitions match existing approval API semantics.
- Existing JSON approval tests remain green.

## Activity Log

- 2026-07-09T05:57:08Z – user – shell_pid=84410 – Ready for review: local approval HTML page, transfer and contract write evidence, POST-only approve/deny forms, and JSON compatibility validation are complete
- 2026-07-09T05:58:23Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-09T06:03:30Z – user – shell_pid=84410 – Review passed: approval HTML page, POST-only form decisions, transfer/contract evidence, JSON compatibility, contract tests, lint, and build satisfy WP02
