---
work_package_id: WP05
title: Advanced Approval Policy Controls
dependencies:
- WP01
requirement_refs:
- FR-008
- FR-009
tracker_refs: []
planning_base_branch: feat/5-production-persistence-operator-readiness
merge_target_branch: feat/5-production-persistence-operator-readiness
branch_strategy: Planning artifacts for this mission were generated on feat/5-production-persistence-operator-readiness. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/5-production-persistence-operator-readiness unless the human explicitly redirects the landing branch.
subtasks:
- T018
- T019
- T020
- T021
- T022
shell_pid: "84410"
history: []
authoritative_surface: src/domain/advanced-approval-policy.ts
create_intent:
- src/domain/advanced-approval-policy.ts
- src/services/spend-history-service.ts
- tests/unit/advanced-approval-policy.test.ts
execution_mode: code_change
owned_files:
- src/domain/advanced-approval-policy.ts
- src/config/policy.ts
- src/services/transfer-service.ts
- src/services/contract-write-service.ts
- src/services/spend-history-service.ts
- tests/unit/advanced-approval-policy.test.ts
- tests/integration/transfer-prepare-send.test.ts
- tests/integration/contract-write-prepare-send.test.ts
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
---

## Do This First: Load Agent Profile

```bash
/ad-hoc-profile-load node-norris
```

Read mission spec, plan, data model, and production readiness contract.

## Objective

Add address book and spend/cap controls before transfer and contract write intent creation while preserving human approval as the final write gate.

## Subtasks

### T018 - Policy config and domain evaluator

- Add advanced policy JSON/config parser.
- Validate malformed caps/address rules fail closed.

### T019 - Address book enforcement

- Deny list wins.
- Allow list, if present, rejects unknown targets before intent creation.

### T020 - Spend and operation caps

- Enforce daily/weekly spend caps and per-operation caps.
- Apply to transfer and contract write prepare where relevant.

### T021 - Historical spend helpers

- Add deterministic spend-history service/query helpers for spend windows.
- Use UTC day/week boundaries.

### T022 - Approval boundary tests

- Denied policy creates no tx intent or approval.
- Allowed request still requires normal approval before send.

## Validation

```bash
pnpm test -- tests/unit/advanced-approval-policy.test.ts
pnpm test -- tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts
pnpm lint
pnpm build
```

## Definition of Done

- Advanced policy blocks unsafe prepares before persistence.
- Existing Mission 1-4 approval/send behavior remains intact.
- Policy does not bypass human approval.

## Activity Log

- 2026-07-09T03:43:10Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-09T04:09:05Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review. Implementation commit d0f61fb; lane cleanup commit 491f695 removes planning artifacts from lane. Validations: pnpm exec vitest run tests/unit/advanced-approval-policy.test.ts; pnpm exec vitest run tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts; pnpm exec vitest run tests/integration/repository-contract.test.ts; pnpm lint; pnpm build; pnpm test; pnpm test:security; pnpm test:contract; pnpm exec tsx scripts/verify-nyxid-catalog.ts. Scope note: touched src/app.ts and tx intent repository/Postgres implementations to wire live advanced policy and spend-cap aggregation across storage backends.
- 2026-07-09T04:10:07Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-09T04:13:25Z – user – shell_pid=84410 – Review passed: WP05 adds config-backed advanced approval policy, pre-intent address book enforcement, daily/weekly and operation caps, UTC spend-history queries, and denial tests proving no tx intent/approval/provider side effects while allowed requests still require approval. Validation passed: pnpm exec vitest run tests/unit/advanced-approval-policy.test.ts tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts tests/integration/repository-contract.test.ts; pnpm lint; pnpm build. Anti-pattern checklist PASS: dead code, synthetic-fixture, silent empty return, FR coverage, frozen surface, locked decision, shared-file ownership documented for src/app.ts and tx intent repositories, production fragility.
