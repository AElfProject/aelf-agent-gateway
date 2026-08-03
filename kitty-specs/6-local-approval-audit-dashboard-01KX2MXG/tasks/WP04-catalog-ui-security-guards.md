---
work_package_id: WP04
title: Catalog and UI Security Regression Guards
dependencies:
- WP02
- WP03
requirement_refs:
- FR-006
- FR-007
- FR-009
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T010
- T011
shell_pid: "84410"
history: []
authoritative_surface: src/domain/nyxid-catalog-contract.ts
create_intent:
- src/domain/nyxid-catalog-contract.ts
- scripts/verify-nyxid-catalog.ts
- tests/security/local-ui-boundary.test.ts
execution_mode: code_change
owned_files:
- src/domain/nyxid-catalog-contract.ts
- scripts/verify-nyxid-catalog.ts
- scripts/secret-scan.ts
- tests/contract/nyxid-catalog.test.ts
- tests/contract/openapi.test.ts
- tests/security/local-ui-boundary.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
---

## Objective

Prove local UI routes do not expand the agent-facing tool surface and cannot leak secrets through HTML.

## Subtasks

### T010 - Catalog guard

- Add forbidden UI/admin operation IDs to catalog contract if needed.
- Ensure generated OpenAPI does not expose UI routes as operation IDs.
- Keep existing required operation IDs intact.

### T011 - Security tests

- Add local UI boundary tests for secret-looking values, script-like values, security headers and no external assets.
- Extend secret scan coverage for Mission 6 docs/tests if needed.

## Validation

```bash
pnpm test -- tests/security/local-ui-boundary.test.ts
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm lint
pnpm build
```

## Definition of Done

- UI routes are not NyxID agent tools.
- Secret-bearing or script-like values are escaped or absent from rendered HTML.

## Activity Log

- 2026-07-09T06:16:13Z – user – shell_pid=84410 – Ready for review: local UI operationIds are forbidden, OpenAPI/catalog absence is tested, Mission 6 docs are secret-scanned, and local UI HTML boundary tests pass
- 2026-07-09T06:16:51Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-09T06:18:31Z – user – shell_pid=84410 – Review passed: local UI operationIds are forbidden, OpenAPI/catalog guards pass, secret scan covers Mission 6 artifacts, local UI boundary tests use live HTTP routes, and WP04 validation is green
