---
work_package_id: WP01
title: NyxID Catalog Contract and Verifier
dependencies: []
requirement_refs:
- FR-004
- FR-009
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
base_branch: kitty/mission-3-credential-node-live-integration-01KX1E8S
base_commit: 08b9d6fe40d5db9e4b63998ad56ed7c4b3b026ee
created_at: '2026-07-08T18:16:48.268628+00:00'
subtasks:
- T001
- T002
- T003
agent: "codex"
shell_pid: "84410"
history:
- at: '2026-07-09T02:10:20+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: src/domain/
create_intent:
- src/domain/nyxid-catalog-contract.ts
- scripts/verify-nyxid-catalog.ts
- tests/contract/nyxid-catalog.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- src/domain/nyxid-catalog-contract.ts
- scripts/verify-nyxid-catalog.ts
- tests/contract/nyxid-catalog.test.ts
- tests/contract/openapi.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, and `contracts/nyxid-credential-node-contract.md`.

## Objective

Create a reusable NyxID catalog contract and scriptable verifier so Gateway OpenAPI drift fails loudly before NyxID can expose unsafe MCP tools.

## Context

The existing `tests/contract/openapi.test.ts` has an inline list of approved operationIds. This mission needs a shared source of truth used by tests, scripts, docs, and later harness work. Do not add Gateway routes or new agent-facing tools.

## Subtasks

### T001 - Create shared NyxID-safe catalog operation contract

- Add `src/domain/nyxid-catalog-contract.ts`.
- Export the approved operation map with method, path, and operationId for all current safe Gateway routes.
- Export the forbidden operationId list for wallet backup/import/delete, private material export, raw transfer, arbitrary contract send, CA recover, guardian mutation, and raw Portkey operations.
- Add a validation function that accepts an OpenAPI-like document and returns missing required operationIds, unexpected forbidden operationIds, duplicate operationIds if detected, and unsafe `sendAelfTransfer` request-body details.

Validation:

- Unit-level logic can be covered from contract tests; no production route behavior changes.
- The module must not contain token values or sample secrets.

### T002 - Add scriptable OpenAPI catalog verifier with safe failure output

- Add `scripts/verify-nyxid-catalog.ts`.
- Build the app in-process, call `/openapi.json` through Fastify injection, and validate with the shared contract.
- Print a concise success message when valid.
- On failure, print missing/forbidden/unsafe field names only, without headers, auth values, request payloads, or environment values.
- Exit non-zero on validation failure.

Validation commands:

```bash
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm lint
```

### T003 - Update contract tests to consume the shared catalog contract

- Refactor `tests/contract/openapi.test.ts` to import the shared approved operation list instead of duplicating it inline.
- Add `tests/contract/nyxid-catalog.test.ts` for success and failure cases around missing required operationIds, forbidden operationIds, duplicate operationIds, and unsafe `sendAelfTransfer` body.
- Preserve existing canonical YAML contract comparisons.
- Keep `pnpm test:contract` green.

Validation commands:

```bash
pnpm test:contract
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm lint
```

## Branch Strategy

Use the Spec Kitty lane worktree assigned for WP01. Planning/base branch and final merge target are both `feat/3-credential-node-live-integration`.

## Definition of Done

- A shared catalog contract module exists.
- Contract tests and CLI verifier consume the same source of truth.
- Forbidden operationIds and unsafe `sendAelfTransfer` shapes fail loudly.
- No new Gateway operationIds are introduced.

## Reviewer Guidance

Check that this WP improves drift detection without broadening the agent-facing API. Re-run `pnpm test:contract` and the verifier script.

## Activity Log

- 2026-07-08T18:22:36Z – codex – shell_pid=84410 – Ready for review: added shared NyxID catalog contract, verifier script, contract tests, and OpenAPI registration fix for metrics catalog exposure. Validation: pnpm test:contract; pnpm exec tsx scripts/verify-nyxid-catalog.ts; pnpm lint; pnpm build; pnpm test -- tests/ops/metrics-logging.test.ts.
- 2026-07-08T18:23:11Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-08T18:24:45Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T18:25:36Z – codex – shell_pid=84410 – Started implementation via action command
- 2026-07-08T18:27:43Z – codex – shell_pid=84410 – Ready for review after fix: verifier now builds a local-safe test/mock app and no longer creates data/aelf-wallet-gateway.sqlite. Validation: rm -rf data && pnpm exec tsx scripts/verify-nyxid-catalog.ts produced no data files; pnpm test:contract; pnpm lint; pnpm build.
- 2026-07-08T18:28:02Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-08T18:28:49Z – user – shell_pid=84410 – Review passed: catalog contract/verifier covers 16 required operations, forbidden operations, duplicate operationIds, and sendAelfTransfer body safety. Re-ran verifier after rm -rf data and confirmed no data files generated; pnpm test:contract, pnpm lint, and pnpm build pass. Anti-pattern checklist PASS; app.ts out-of-map order change is justified to expose existing metrics route in OpenAPI.
