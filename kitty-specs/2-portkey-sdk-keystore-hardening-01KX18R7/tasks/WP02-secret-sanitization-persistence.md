---
work_package_id: WP02
title: Secret Sanitization and Persistence Boundary
dependencies:
- WP01
requirement_refs:
- C-003
- FR-003
- FR-004
- FR-009
- NFR-001
- NFR-003
tracker_refs: []
planning_base_branch: feat/2-portkey-sdk-keystore-hardening
merge_target_branch: feat/2-portkey-sdk-keystore-hardening
branch_strategy: Planning artifacts for this mission were generated on feat/2-portkey-sdk-keystore-hardening. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/2-portkey-sdk-keystore-hardening unless the human explicitly redirects the landing branch.
subtasks:
- T005
- T006
- T007
- T008
agent: "codex:gpt-5:node-norris:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-09T00:33:16+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: src/domain/
create_intent:
- tests/unit/portkey-eoa-adapter.test.ts
- tests/security/eoa-keystore-boundary.test.ts
execution_mode: code_change
owned_files:
- src/domain/secret-redaction.ts
- src/adapters/portkey-eoa-adapter.ts
- tests/unit/portkey-eoa-adapter.test.ts
- tests/security/eoa-keystore-boundary.test.ts
- tests/security/wallet-response-redaction.test.ts
- tests/integration/repositories.test.ts
- tests/fixtures/db/raw-secret-payload.json
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `plan.md`, `data-model.md`, and `contracts/eoa-runtime-contract.md`.

## Objective

Harden the boundary that turns provider wallet output into Gateway public metadata, and prove that wallet secrets cannot enter responses, DB rows, audit fixtures, or OpenAPI examples.

## Context

The Portkey EOA README warns that compatible wallet actions can return mnemonic/privateKey fields. Gateway must not forward or persist such payloads. This WP owns rejection/sanitization, not real provider invocation.

## Subtasks

### T005 — Extend secret detection to nested provider payloads and secret-looking values

- Extend the existing secret redaction/detection helpers to inspect nested objects and arrays.
- Detect known field names: private key, mnemonic, wallet password, raw keystore, Authorization, delegation token.
- Detect 64-byte hex secret-looking values even when the field name is innocuous.
- Keep test fixtures fake and safe.

Validation:

- Unit/security tests fail on nested sensitive payloads before implementation and pass after.

### T006 — Harden Portkey EOA wallet response sanitizer against secret-bearing success/error payloads

- Update `PortkeyEoaAdapter` to reject provider responses containing sensitive material before returning public metadata.
- Ensure malformed public metadata and secret-bearing metadata produce distinct safe error codes/messages.
- Do not include raw provider payload in thrown errors.

Validation:

- Adapter unit tests cover success, malformed address, missing storageRef, nested secret, and secret-looking values.

### T007 — Prove wallet profile, audit, and fixture persistence never store wallet secrets

- Add tests that inspect raw repository records after wallet creation or fixture insert.
- Confirm `storageRef` remains a reference only.
- Confirm audit test fixtures and DB fixture files cannot include secret fields.

Validation:

- Repository/security tests scan persisted rows and fixture JSON.

### T008 — Add security tests for DB/API/audit/OpenAPI secret exposure boundaries

- Extend existing `test:security` coverage where needed.
- Include OpenAPI examples or generated schema scan if examples exist.
- Keep forbidden operationIds absent from contract tests if this WP touches sanitizer-visible schemas.

Validation commands:

```bash
pnpm test -- tests/unit/portkey-eoa-adapter.test.ts tests/security/eoa-keystore-boundary.test.ts
pnpm test:security
pnpm lint
```

## Branch Strategy

WP02 depends on WP01 so it can reuse config terminology, but it should not wire real provider mode. Final merge target remains `feat/2-portkey-sdk-keystore-hardening`.

## Definition of Done

- Provider outputs containing secrets are rejected, not redacted-and-continued.
- Public wallet metadata remains stable.
- DB/audit/security tests prove no persisted wallet secrets.

## Activity Log

- 2026-07-08T16:58:20Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T17:04:58Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: added nested provider secret detection, secret-looking 64-byte hex detection, fail-fast Portkey EOA wallet/balance sanitizer, and DB/API/audit/security tests proving secret-bearing provider output is rejected before persistence or response. Updated old readonly/metrics fixtures to use public provider metadata under the new fail-closed contract. Validation: pnpm test -- tests/unit/portkey-eoa-adapter.test.ts tests/security/eoa-keystore-boundary.test.ts tests/security/wallet-response-redaction.test.ts tests/security/redaction.test.ts tests/integration/wallet-balance.test.ts tests/e2e-readonly/smoke.test.ts tests/ops/metrics-logging.test.ts exit 0; pnpm test:security exit 0; pnpm lint exit 0; pnpm build exit 0; pnpm test exit 0; pnpm test:contract exit 0; pnpm audit --audit-level high exit 0 with one low vulnerability.
- 2026-07-08T17:05:17Z – codex:gpt-5:node-norris:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T17:06:38Z – user – shell_pid=84410 – Review passed: WP02 satisfies C-003/FR-003/FR-004/FR-009/NFR-001/NFR-003. Anti-pattern checklist PASS: detection APIs have production call-site through PortkeyEoaAdapter; tests invoke HTTP/adapter/repository production paths; no silent failure path added; secret-bearing and malformed provider responses are distinct; old smoke/metrics fixtures were coordinated to public provider data under the new fail-closed contract. Verification rerun: pnpm test:security exit 0; pnpm test exit 0; pnpm lint exit 0; pnpm build exit 0; pnpm test:contract exit 0; pnpm audit --audit-level high exit 0 with one low vulnerability.
