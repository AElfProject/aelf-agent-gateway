---
work_package_id: WP02
title: Extended AelfScan Read-only Surface
agent: codex
dependencies: []
requirement_refs:
- FR-003
- FR-004
- FR-005
- FR-006
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T005
- T006
- T007
- T008
history: []
authoritative_surface: src/services/explorer-service.ts
create_intent:
- src/adapters/aelfscan-adapter.ts
- src/services/explorer-service.ts
- src/routes/explorer.ts
- src/schemas/explorer.ts
- tests/integration/explorer-readonly.test.ts
execution_mode: code_change
owned_files:
- src/adapters/aelfscan-adapter.ts
- src/services/explorer-service.ts
- src/routes/explorer.ts
- src/schemas/explorer.ts
- tests/integration/explorer-readonly.test.ts
tags: []
---

## Objective

Complete the original-plan AelfScan read-only surface for block detail, statistics, token detail, NFT detail and contract events.

## Subtasks

### T005 - Block and statistics queries

- Extend adapter/service/schema for block detail.
- Add bounded statistics query validation.

### T006 - Token and NFT detail queries

- Add token detail and NFT detail read-only operations.
- Normalize public fields and redact provider raw details.

### T007 - Contract events query

- Add bounded contract events query by chain, contract, optional event name and bounded block/page range.
- Reject invalid ranges before provider call.

### T008 - Explorer tests

- Cover redaction, bounds, provider unavailable and no signer/tx side effects.
- Ensure audit metadata remains LOW risk.

## Validation

```bash
pnpm test -- tests/integration/explorer-readonly.test.ts
pnpm test:contract
pnpm lint
pnpm build
```

## Definition of Done

- New explorer routes are read-only, bounded and redacted.
- OpenAPI operation IDs are stable.
- Raw provider payload is never returned unredacted.

## Activity Log

- 2026-07-09T09:54:08Z – user – Ready for review
- 2026-07-09T10:31:20Z – user – Review passed. Anti-pattern checklist PASS: no dead code, no synthetic-only behavior, no silent provider failure, no write/sign/broadcast path, no frozen API drift, and no shared-scope regression. Validation passed: pnpm test -- tests/integration/explorer-readonly.test.ts; pnpm lint; pnpm test:contract; pnpm build; git diff --check.
