---
work_package_id: WP03
title: Transaction Poller Worker
dependencies:
- WP01
requirement_refs:
- FR-004
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T010
- T011
- T012
- T013
shell_pid: "84410"
history: []
authoritative_surface: src/services/tx-poller-service.ts
create_intent:
- src/config/poller.ts
- src/services/tx-poller-service.ts
- src/workers/tx-poller.ts
- tests/integration/tx-poller.test.ts
execution_mode: code_change
owned_files:
- src/config/poller.ts
- src/services/tx-poller-service.ts
- src/workers/tx-poller.ts
- src/db/repositories/tx-intent-repository.ts
- tests/integration/tx-poller.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read mission spec, plan, data model, and production readiness contract.

## Objective

Add an optional tx poller that reconciles existing txIds with chain status while never signing, broadcasting, approving, or mutating immutable payloads.

## Subtasks

### T010 - Poller config and one-shot service

- Add bounded poller config with default disabled.
- Implement `TxPollerService.runOnce()`.

### T011 - Repository helpers

- Add `listPollable` and terminal status update helpers as needed.
- Keep queries bounded by batch size.

### T012 - Status reconciliation tests

- Cover confirmed, failed, still pending, provider unavailable, and repeated cycles.

### T013 - No-write guarantees

- Prove no signer/broadcast/provider write method is called.
- Prove poller does not create intents or approvals.

## Validation

```bash
pnpm test -- tests/integration/tx-poller.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Poller is default disabled.
- `runOnce()` is deterministic and idempotent.
- Poller cannot rebroadcast or approve.

## Activity Log

- 2026-07-08T22:24:37Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T22:34:07Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review. Implementation commit d713ae7. Validations: pnpm test -- tests/integration/tx-poller.test.ts; pnpm test; pnpm test:security; pnpm lint; pnpm build; pnpm test:contract; pnpm exec tsx scripts/verify-nyxid-catalog.ts; diff-scoped pnpm lint exit 0. Scope note: touched src/app.ts to start optional worker from live app bootstrap; worker remains disabled by default.
- 2026-07-08T22:34:32Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T23:19:21Z – user – shell_pid=84410 – Review passed: WP03 reconciles only existing SENT/TX_PENDING txIds via AelfNodeAdapter, remains disabled by default, and has no signer/broadcast/approval/create-intent dependency. Validation passed: pnpm test -- tests/integration/tx-poller.test.ts, pnpm lint, pnpm build. Anti-pattern checklist PASS: dead code, synthetic-fixture, silent empty return, FR coverage, frozen surface, locked decision, shared-file ownership, production fragility.
