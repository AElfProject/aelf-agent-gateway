---
work_package_id: WP03
title: Audit Export and Preview Evidence
agent: codex
dependencies: []
requirement_refs:
- FR-007
- FR-008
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
authoritative_surface: src/services/audit-service.ts
create_intent:
- src/routes/admin.ts
- src/services/audit-service.ts
- src/schemas/admin.ts
- src/services/transfer-service.ts
- src/services/contract-write-service.ts
- src/services/ca-operation-service.ts
- src/ui/approval-page.ts
- tests/integration/admin-audit.test.ts
- tests/security/local-ui-boundary.test.ts
execution_mode: code_change
owned_files:
- src/routes/admin.ts
- src/services/audit-service.ts
- src/schemas/admin.ts
- src/services/transfer-service.ts
- src/schemas/transfer.ts
- src/services/contract-write-service.ts
- src/schemas/contract-write.ts
- src/services/ca-operation-service.ts
- src/schemas/ca-operations.ts
- src/ui/approval-page.ts
- tests/integration/admin-audit.test.ts
- tests/integration/approval-ui.test.ts
- tests/integration/transfer-prepare-send.test.ts
- tests/integration/contract-write-prepare-send.test.ts
- tests/integration/ca-operation-prepare-send.test.ts
- tests/security/local-ui-boundary.test.ts
tags: []
---

## Objective

Add enterprise audit export and public-only preview evidence for prepared write intents without exposing raw signed transactions or widening send contracts.

## Subtasks

### T009 - Audit export route/service

- Add admin-only `exportAelfAuditEvents`.
- Support bounded JSONL and CSV export.
- Project only curated public fields.

### T010 - Audit export tests

- Cover admin authorization, non-admin denial, bounds and empty result export.
- Parse JSONL/CSV in tests and assert secret-looking values are absent.

### T011 - Public preview evidence

- Add public `preview` objects to transfer, contract write and CA prepare responses.
- Render preview in local approval UI using existing escaping/redaction.
- Keep send routes `prepareId` only.

### T012 - Preview tests

- Cover response schema and approval HTML rendering.
- Assert raw signed transaction, signature, private key, manager key and guardian secret are absent.

## Validation

```bash
pnpm test -- tests/integration/admin-audit.test.ts tests/integration/approval-ui.test.ts
pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts tests/integration/ca-operation-prepare-send.test.ts
pnpm test:security
pnpm lint
pnpm build
```

## Definition of Done

- Audit export is admin-only, bounded and redacted.
- Preview is human-readable evidence only, never signable material.
- Existing prepare/send contracts remain backward compatible.
