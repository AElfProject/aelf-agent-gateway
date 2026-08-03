---
work_package_id: WP05
title: Explorer and Transaction Read Path
dependencies:
- WP02
requirement_refs:
- FR-006
- FR-010
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T022
- T023
- T024
- T025
- T026
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: src/adapters/
create_intent:
- src/adapters/aelfscan-adapter.ts
- src/adapters/aelf-node-adapter.ts
- src/services/explorer-service.ts
- src/services/chain-query-service.ts
- src/routes/explorer.ts
- src/routes/transactions.ts
- src/schemas/explorer.ts
- src/schemas/transaction.ts
- tests/integration/explorer-readonly.test.ts
- tests/integration/transaction-result.test.ts
execution_mode: code_change
owned_files:
- src/adapters/aelfscan-adapter.ts
- src/adapters/aelf-node-adapter.ts
- src/services/explorer-service.ts
- src/services/chain-query-service.ts
- src/routes/explorer.ts
- src/routes/transactions.ts
- src/schemas/explorer.ts
- src/schemas/transaction.ts
- tests/integration/explorer-readonly.test.ts
- tests/integration/transaction-result.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read the OpenAPI contract and WP02 output.

## Objective

Implement AelfScan and aelf-node read-only routes without loading signer context or mutating wallet state.

## Context

Explorer tools are intentionally read-only. They support agent investigation and user explanation, but they must not create approvals, sign transactions, or touch wallet storage.

## Subtasks

### T022 — AelfScan adapter

- Implement search, address detail, and transaction detail adapter methods.
- Normalize provider errors into Gateway error codes such as `EXPLORER_UNAVAILABLE`.
- Keep provider response mapping explicit and redacted.

### T023 — aelf-node adapter

- Implement transaction result and basic node-read seam.
- Return normalized pending/confirmed/failed statuses.
- Do not accept private key or signer inputs.

### T024 — Explorer service/routes

- Implement `searchAelfscan`, `getAelfscanAddressDetail`, and `getAelfscanTransactionDetail`.
- Validate chainId and path/query inputs.
- Audit read operations as LOW risk.

### T025 — Transaction result route

- Implement `getAelfTransactionResult`.
- Return tx status and raw provider details only after redaction.
- Keep polling as service-ready seam, not a blocking long loop.

### T026 — Read-only tests

- Mock adapters and assert no wallet signer method is called.
- Test provider unavailable, invalid tx id, invalid address, and invalid chain.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. WP05 can run in parallel with WP03/part of WP04 after WP02.

## Definition of Done

- Read routes pass integration tests.
- No signer/private key context is reachable from Explorer code.
- Errors are traceable and retriable where appropriate.

## Activity Log

- 2026-07-08T13:00:38Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T13:18:40Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T13:19:36Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: forced because Spec Kitty transition guard reads planned while status.json/tasks board shows WP05 in_progress and T022-T026 done. Commit a760ab4 adds read-only AelfScan search/address/transaction detail and aelf node transaction result routes with explicit provider mapping, redacted raw details, LOW-risk audit metadata, app/OpenAPI registration, and integration coverage for invalid inputs/provider failures/no signer calls. Validation passed: pnpm test; pnpm build; pnpm lint; pnpm test:security; pnpm test:contract; ruff diff-scoped check skipped because no Python files changed, exit 0.
- 2026-07-08T13:20:54Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: force repeated from target checkout because lane-e recorded WP05 for_review but target materialized status still showed in_progress. Implementation commit a760ab4; validations passed: pnpm test; pnpm build; pnpm lint; pnpm test:security; pnpm test:contract.
- 2026-07-08T13:23:17Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T13:30:36Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T13:32:46Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T13:35:57Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – WP05 fixes reviewer feedback: removed the unused getChainStatus public seam so AelfNodeAdapter only exposes production-backed transaction result reads; added an explicit shared read-only route coordination commit for src/app.ts, src/plugins/openapi.ts, src/services/audit-service.ts, and tests/contract/openapi.test.ts. Validation from lane-e: pnpm test, pnpm build, pnpm lint, pnpm test:security, and pnpm test:contract all pass; hygiene clean with target ancestor and no kitty-specs diff.
- 2026-07-08T13:36:46Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T13:44:45Z – user – shell_pid=84410 – Review passed: prior review-cycle-2 findings verified resolved; lane-e rebased onto latest feat target; hygiene clean with target ancestor and no kitty-specs diff; unused chainStatus seam removed; shared read-only route coordination note present; pnpm test/build/lint/security/contract passed.
