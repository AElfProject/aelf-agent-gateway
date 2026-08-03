---
work_package_id: WP03
title: Allowlisted Contract View
dependencies:
- WP02
requirement_refs:
- FR-004
- FR-009
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
base_commit: 94720c04edf22ea4eff7422efdd4f3f070c785f9
created_at: '2026-07-08T19:22:00+00:00'
subtasks:
- T009
- T010
- T011
agent: "reviewer:default:reviewer-renata:reviewer"
shell_pid: "84410"
history: []
agent_profile: node-norris
authoritative_surface: src/services/
create_intent:
- src/services/contract-view-service.ts
- src/routes/contract-view.ts
- src/schemas/contract-view.ts
- src/adapters/contract-view-adapter.ts
- tests/integration/contract-allowlist-flow.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- src/services/contract-view-service.ts
- src/routes/contract-view.ts
- src/schemas/contract-view.ts
- src/adapters/contract-view-adapter.ts
- tests/integration/contract-allowlist-flow.test.ts
role: implementer
tags: []
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read `spec.md`, `plan.md`, `data-model.md`, and WP02 output.

## Objective

Add a Gateway-curated contract view path that executes only allowlisted read-only methods and cannot call signer/write/approval code.

## Subtasks

### T009 - Add allowlisted contract view schema, route, service, and provider interface

- Add request/response schema for contract view in a view-specific schema module.
- Add route with stable operationId if approved by WP05.
- Add service/provider interface using WP02 allowlist.

### T010 - Prove contract view is read-only

- Tests must assert no tx intent is created.
- Tests must assert no approval is created.
- Tests must assert no signer/broadcast method is called.

### T011 - Redact and safely map provider failures

- Provider errors should map to traceable Gateway errors.
- Provider output must be redacted before response/audit.

## Validation

```bash
pnpm test -- tests/integration/contract-allowlist-flow.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Allowlisted view succeeds.
- Non-allowlisted view fails closed.
- View path has no write side effects.

## Activity Log

- 2026-07-08T20:04:30Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T20:17:41Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: allowlisted contract view route/service/adapter added in lane-c commit e2b657c; tests/lint/build passed; view path has no tx intent, approval, signer, broadcast, or write provider side effects.
- 2026-07-08T20:18:56Z – reviewer:default:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T20:23:22Z – user – shell_pid=84410 – Review passed: allowlisted contract view enforces structured methodType=view allowlist before provider access, stays read-only, redacts provider output/errors, and targeted test/lint/build passed
