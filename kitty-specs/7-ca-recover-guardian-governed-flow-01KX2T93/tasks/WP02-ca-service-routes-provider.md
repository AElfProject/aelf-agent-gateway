---
work_package_id: WP02
title: CA Service Routes and Provider Seam
dependencies:
- WP01
requirement_refs:
- FR-003
- FR-004
- FR-008
- FR-009
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T005
- T006
- T007
- T008
agent: "codex"
shell_pid: "84410"
history: []
authoritative_surface: src/services/ca-operation-service.ts
create_intent:
- src/services/ca-operation-service.ts
- src/routes/ca-operations.ts
- src/schemas/ca-operations.ts
- tests/integration/ca-operation-prepare-send.test.ts
execution_mode: code_change
owned_files:
- src/adapters/portkey-ca-adapter.ts
- src/services/ca-operation-service.ts
- src/routes/ca-operations.ts
- src/schemas/ca-operations.ts
- src/app.ts
- tests/integration/ca-operation-prepare-send.test.ts
tags: []
---

## Objective

Implement Gateway-curated CA recover and guardian mutation prepare/send routes backed by a sanitized Portkey CA provider seam.

## Subtasks

### T005 - Provider seam

- Extend `PortkeyCaProvider` with optional recover and guardian mutation execution methods.
- Normalize provider tx result to public `txId` and status.
- Reject provider responses containing secret material.

### T006 - Service lifecycle

- Add `CaOperationService`.
- Validate owner, CA wallet metadata, policy gates and public payload.
- Create CRITICAL approval event and immutable payload hash during prepare.
- Send only after approval and only with `prepareId`.
- Avoid provider replay for terminal intents.

### T007 - Routes and schemas

- Add `POST /ca/recover/prepare` with `prepareAelfCaRecover`.
- Add `POST /ca/recover/send` with `sendAelfCaRecover`.
- Add `POST /ca/guardians/prepare` with `prepareAelfGuardianMutation`.
- Add `POST /ca/guardians/send` with `sendAelfGuardianMutation`.
- All schemas must use `additionalProperties:false`; send schemas contain only `prepareId`.

### T008 - Integration tests

- Cover disabled policy errors.
- Cover provider missing errors.
- Cover recover prepare -> approve -> send.
- Cover guardian prepare -> approve -> send.
- Cover denied/expired/terminal replay behavior.
- Cover provider failure before tx id without secret leakage.

## Validation

```bash
pnpm test -- tests/integration/ca-operation-prepare-send.test.ts
pnpm test -- tests/integration/approval-ui.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Recover and guardian operations are usable through prepare/approval/send under explicit policy.
- Provider seam is optional, sanitized and never raw-agent-facing.
- Existing wallet, transfer and contract write integration tests remain green.

## Activity Log

- 2026-07-09T08:08:49Z – codex – shell_pid=84410 – Implementation commit 521f7b4 is ready for review; validation passed: CA operation integration, approval UI, lint, build, test:security, test:contract and transfer/contract-write/repository regressions.
- 2026-07-09T08:09:54Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-09T08:12:19Z – user – shell_pid=84410 – Review passed: CA recover and guardian prepare/send routes are Gateway-curated, policy-gated, approval-gated, provider-sanitized and send schemas are prepareId-only. Tests exercise real HTTP/service/repository/provider paths, provider missing/throw/secret responses, denied/expired/no-approval and terminal replay. Validation passed: CA operation integration, approval UI, lint, build, test:security, test:contract and transfer/contract-write/repository regressions.
