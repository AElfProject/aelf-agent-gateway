---
work_package_id: WP02
title: Identity, Authorization, Audit, and Redaction
dependencies:
- WP01
requirement_refs:
- FR-011
- FR-012
- FR-013
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T006
- T007
- T008
- T009
- T010
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: src/services/
create_intent:
- src/plugins/auth.ts
- src/services/nyx-identity-service.ts
- src/services/audit-service.ts
- src/domain/secret-redaction.ts
- src/routes/admin.ts
- src/schemas/audit.ts
- tests/security/redaction.test.ts
- tests/unit/nyx-identity-service.test.ts
- tests/integration/admin-audit.test.ts
execution_mode: code_change
owned_files:
- src/plugins/auth.ts
- src/services/nyx-identity-service.ts
- src/services/audit-service.ts
- src/domain/secret-redaction.ts
- src/routes/admin.ts
- src/schemas/audit.ts
- tests/security/redaction.test.ts
- tests/unit/nyx-identity-service.test.ts
- tests/integration/admin-audit.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read the mission spec, plan, data model, and WP01 output.

## Objective

Implement the identity and audit boundary that prevents agent-supplied identity spoofing and secret leakage.

## Context

Gateway must trust NyxID-injected headers, not request body `userId`. Every request must become traceable audit evidence, and logs/audit/response payloads must pass through redaction.

## Subtasks

### T006 — Parse NyxID identity headers

- Implement `NyxIdentityService` that reads `X-NyxID-User-Id`, `X-NyxID-User-Email`, `X-NyxID-User-Name`, `X-NyxID-Identity-Token`, and `X-NyxID-Delegation-Token`.
- Return a typed identity context with user id, optional email/name, optional agent/session metadata, and scopes when available.
- Ignore any user identity fields provided in body/query.

### T007 — Gateway auth and role/scope helpers

- Add bearer-token auth plugin for local Gateway token.
- Provide helper methods for normal user, admin-only, and future scope checks.
- Return clear `UNAUTHORIZED` or `FORBIDDEN` errors with trace IDs.

### T008 — Audit service

- Implement audit event creation with operationId, traceId, user/agent, wallet, chain, risk, tx, status, and error code fields.
- Hash redacted request/response payloads instead of storing full raw data.
- Ensure failures also write audit events.

### T009 — Secret redaction

- Implement denylist-based redaction for `privateKey`, `mnemonic`, `walletPassword`, `Authorization`, `X-NyxID-Delegation-Token`, raw keystore fields, and obvious provider secrets.
- Add fixtures that intentionally contain nested secrets and verify zero leaks after redaction.

### T010 — Admin audit listing route

- Add `listAelfAuditEvents` as admin-only.
- Return redacted, public audit fields only.
- Cover unauthorized and authorized access in integration tests.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. WP02 depends on WP01's app/plugin structure.

## Definition of Done

- Security tests fail if any forbidden secret key/value appears in output fixtures.
- Routes can access typed identity context without reparsing headers.
- Admin audit route is absent from normal user access.

## Activity Log

- 2026-07-08T12:01:06Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T12:12:28Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: commit b5eaa5c adds NyxID identity parsing, bearer auth, audit hooks/service, denylist redaction, and admin audit listing route. Validation passed: pnpm test, pnpm build, pnpm lint, pnpm test:security, pnpm test:contract. Integration touched app/config/openapi/package scripts so WP02 code is live and security tests are part of the project gate.
- 2026-07-08T12:12:37Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T12:17:54Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T12:18:47Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T12:21:10Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review cycle 2: commits b5eaa5c and 7e0697a address feedback. Fixes canonical listAelfAuditEvents contract (admin tag, limit query, array response), fail-closed bearer auth when token is missing, and removes production-only containsForbiddenSecret dead export. Validation passed: pnpm test, pnpm build, pnpm lint, pnpm test:security, pnpm test:contract.
- 2026-07-08T12:21:22Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T12:27:07Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T12:28:19Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T12:34:01Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review cycle 3: fixed canonical audit OpenAPI response/component contract, redacted admin audit event list, and preserved fail-closed auth. Validation passed in lane-b: pnpm test; pnpm build; pnpm lint; pnpm test:security; pnpm test:contract.
- 2026-07-08T12:34:25Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T12:40:03Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T12:41:46Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T12:42:16Z – user – shell_pid=84410 – Moved to planned
- 2026-07-08T12:45:11Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T12:45:32Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review cycle 8: lane-b history was rebased onto feat/1-nyxid-aelf-wallet-gateway and all lane-local kitty-specs commits were dropped. Verification passed after cleanup: target is ancestor, feat..lane has no kitty-specs diff, pnpm test, pnpm build, pnpm lint, pnpm test:security, pnpm test:contract.
- 2026-07-08T12:46:00Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T12:51:07Z – user – shell_pid=84410 – Review passed: lane hygiene blocker resolved; stale review-cycle-7 artifact overridden after verifying no kitty-specs diff and OpenAPI/auth/audit/redaction gates
- 2026-07-08T12:53:07Z – user – shell_pid=84410 – Review passed: lane hygiene blocker resolved; stale review-cycle-7 artifact overridden after verifying no kitty-specs diff and OpenAPI/auth/audit/redaction gates
