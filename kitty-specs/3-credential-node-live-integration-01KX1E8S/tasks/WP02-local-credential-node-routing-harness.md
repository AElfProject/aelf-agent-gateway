---
work_package_id: WP02
title: Local Credential Node Routing Harness
dependencies:
- WP01
requirement_refs:
- FR-003
- FR-005
- FR-007
- FR-010
tracker_refs: []
planning_base_branch: feat/3-credential-node-live-integration
merge_target_branch: feat/3-credential-node-live-integration
branch_strategy: Planning artifacts for this mission were generated on feat/3-credential-node-live-integration. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/3-credential-node-live-integration unless the human explicitly redirects the landing branch.
subtasks:
- T004
- T005
- T006
- T007
agent: "codex"
shell_pid: "84410"
history:
- at: '2026-07-09T02:10:20+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: tests/support/
create_intent:
- src/config/nyxid-credential-node.ts
- tests/support/credential-node-harness.ts
- tests/integration/credential-node-routing.test.ts
execution_mode: code_change
model: gpt-5
owned_files:
- src/config/nyxid-credential-node.ts
- tests/support/credential-node-harness.ts
- tests/integration/credential-node-routing.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/nyxid-credential-node-contract.md`, and WP01 output.

## Objective

Build deterministic local coverage for the Credential Node routing model without real NyxID hosted credentials or WebSocket node state.

## Context

NyxID Credential Node reaches localhost/private services by receiving request metadata and injecting credentials locally. The Gateway must prove that model for localhost calls while keeping wallet signer secrets out of the path. The harness is a test-support utility, not production NyxID code.

## Subtasks

### T004 - Add Credential Node profile validation for local/private routing

- Add `src/config/nyxid-credential-node.ts` if a reusable production-safe validator is useful.
- Validate service slug, Gateway base URL, OpenAPI URL, node id shape, and credential name.
- Treat loopback and private network addresses as safe by default.
- Reject or warn on public/ambiguous Gateway bindings unless an explicit override flag is supplied.
- Ensure validation errors name the bad field without echoing credential values.

Validation:

- Cover profile validation from integration tests or local unit-style cases in the new integration file.
- Keep behavior deterministic and independent of real NyxID CLI.

### T005 - Build deterministic Credential Node routing harness

- Add `tests/support/credential-node-harness.ts`.
- Model a node-routed request with service slug, route metadata, credential name, target path, method, headers, and optional body.
- Inject only the Gateway bearer credential into the local Fastify request.
- Support identity headers such as user id/email/name only when provided as non-secret metadata.
- Return sanitized evidence with traceId, status code, route mode, credential-injected boolean, and a false `containsWalletSigningCredential` marker.

Validation:

- Harness internals should never store wallet password values, private material, mnemonic material, raw keystore data, or signer env values.
- Evidence should be JSON-serializable and safe for tests.

### T006 - Add integration coverage for positive node-routed Gateway calls

- Add `tests/integration/credential-node-routing.test.ts`.
- Build the app with Gateway bearer auth enabled.
- Use the harness to call `/health`, `/openapi.json`, and one read-only route such as `/chains`.
- Assert successful status codes, traceId presence where applicable, safe catalog operationIds, and no wallet signing credential involvement.

Validation command:

```bash
pnpm test -- tests/integration/credential-node-routing.test.ts
```

### T007 - Add integration coverage for missing auth, unavailable Gateway, and unsafe bind checks

- Test missing Gateway bearer injection returns a safe auth error.
- Test a simulated unavailable Gateway or bad target path returns a safe retriable/operator-readable failure where applicable.
- Test public bind validation fails or requires explicit override.
- Confirm error output does not include credential values.

Validation commands:

```bash
pnpm test -- tests/integration/credential-node-routing.test.ts
pnpm test:integration
pnpm lint
```

## Branch Strategy

Use the Spec Kitty lane worktree assigned for WP02. Planning/base branch and final merge target are both `feat/3-credential-node-live-integration`.

## Definition of Done

- Local harness proves node-routed localhost access with bearer injection.
- Missing auth and unsafe bind cases fail safely.
- No real NyxID account, registration token, node token, or wallet signing credential is required.

## Reviewer Guidance

Inspect the harness carefully: it should simulate only request routing and local credential injection, not wallet signing. Re-run the integration test and confirm no new broad public helper leaks into production routes.

## Activity Log

- 2026-07-08T18:29:25Z – codex – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T18:34:19Z – codex – shell_pid=84410 – Ready for review: added Credential Node profile validation, deterministic local routing harness, bearer injection tests, missing auth/public bind/unavailable/bad path coverage. Validation: pnpm test -- tests/integration/credential-node-routing.test.ts; pnpm test:integration; pnpm lint; pnpm build.
- 2026-07-08T18:34:39Z – codex – shell_pid=84410 – Started review via action command
- 2026-07-08T18:36:05Z – user – shell_pid=84410 – Review passed: Credential Node profile validation covers local/private/public override and forbidden credential names without echoing values; harness injects only Gateway bearer into Fastify requests and returns sanitized body/evidence without raw response. Validation rerun: pnpm test -- tests/integration/credential-node-routing.test.ts; pnpm test:integration; pnpm lint; pnpm build. Anti-pattern checklist PASS with config validator intentionally exercised through integration contract.
