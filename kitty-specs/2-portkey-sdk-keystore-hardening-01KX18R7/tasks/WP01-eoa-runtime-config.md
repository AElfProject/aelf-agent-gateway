---
work_package_id: WP01
title: EOA Runtime Config and Fail-Closed Guard
dependencies: []
requirement_refs:
- C-006
- FR-001
- FR-002
- NFR-006
- NFR-007
tracker_refs: []
planning_base_branch: feat/2-portkey-sdk-keystore-hardening
merge_target_branch: feat/2-portkey-sdk-keystore-hardening
branch_strategy: Planning artifacts for this mission were generated on feat/2-portkey-sdk-keystore-hardening. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/2-portkey-sdk-keystore-hardening unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
agent: "codex:gpt-5:node-norris:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-09T00:33:16+08:00'
  event: created
agent_profile: node-norris
authoritative_surface: src/config/
create_intent:
- src/config/eoa-runtime.ts
- tests/unit/eoa-runtime-config.test.ts
execution_mode: code_change
owned_files:
- package.json
- pnpm-lock.yaml
- .env.example
- src/config/env.ts
- src/config/policy.ts
- src/config/eoa-runtime.ts
- src/routes/health.ts
- tests/unit/eoa-runtime-config.test.ts
- tests/ops/graceful-degradation.test.ts
- tests/integration/health-chains.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `spec.md`, `plan.md`, `research.md`, `data-model.md`, and `contracts/eoa-runtime-contract.md`.

## Objective

Create the real/mock EOA runtime configuration boundary and fail-closed checks that later WPs will use before any real wallet creation or signing can happen.

## Context

The first mission has provider seams but no real EOA runtime mode. This WP owns configuration only: dependency declaration, environment parsing, validation rules, and non-sensitive health diagnostics. It must not implement wallet creation or signing.

## Subtasks

### T001 — Add real/mock EOA runtime mode dependency and configuration surface

- Add the official EOA package dependency selected in `research.md`.
- Add config fields for provider mode, network, wallet directory, wallet context path, and password source.
- Use explicit mode naming such as `mock` and `real`.
- Keep defaults safe for tests and local development.

Validation:

- `pnpm install --frozen-lockfile` succeeds after dependency update.
- Config parsing exposes a typed runtime object without password values.

### T002 — Validate real-mode keystore paths, password source, network, and production fail-closed rules

- Add `src/config/eoa-runtime.ts` as the single validation boundary.
- Reject real mode when wallet directory, context path, or password source is missing.
- Reject empty password source.
- In production, reject unsafe combinations such as mock signer with real provider mode.
- Redact all password values from errors and serialized config.

Validation:

- Unit tests cover missing password, missing paths, invalid mode, and production fail-closed behavior.
- Error messages name the missing setting without echoing secrets.

### T003 — Expose non-sensitive EOA provider diagnostics through health/config surfaces

- Add only safe diagnostics such as provider mode, network, and whether real mode is configured.
- Do not expose wallet directory, context path, password source, or actual provider secrets.
- Preserve existing health response shape unless an additive field is needed.

Validation:

- Health integration tests assert diagnostics are present and secret-free.
- Existing health/chains tests remain green.

### T004 — Cover runtime config with red-first unit and ops tests

- Write failing tests before implementation for each safety rule.
- Include at least one test proving a fake password value is not present in thrown errors or diagnostic JSON.
- Update graceful-degradation tests if production config validation changes startup behavior.

Validation commands:

```bash
pnpm test -- tests/unit/eoa-runtime-config.test.ts
pnpm test -- tests/ops/graceful-degradation.test.ts tests/integration/health-chains.test.ts
pnpm lint
```

## Branch Strategy

Run implementation through the lane worktree assigned by Spec Kitty. The planning/base branch and final merge target are both `feat/2-portkey-sdk-keystore-hardening`.

## Definition of Done

- Runtime config is typed, tested, and secret-redacted.
- Production real mode fails closed when required local signer settings are missing.
- Health diagnostics remain non-sensitive.
- Dependency updates are isolated to this WP.

## Activity Log

- 2026-07-08T16:42:09Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Assigned agent via action command
- 2026-07-08T16:54:40Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Ready for review: added @portkey/eoa-agent-skills@1.2.6 dependency, EOA mock/real runtime config guard, production real-mode fail-closed validation, safe health diagnostics, and tests. Validation: pnpm install --frozen-lockfile exit 0; pnpm test -- tests/unit/eoa-runtime-config.test.ts tests/ops/graceful-degradation.test.ts tests/integration/health-chains.test.ts exit 0; pnpm lint exit 0; pnpm build exit 0; pnpm test:contract exit 0; pnpm secret:scan exit 0; pnpm audit --audit-level high exit 0 with one low vulnerability reported. pnpm-workspace allowBuilds was updated to false for new transitive @aelfqueen/protobufjs and keccak build scripts so install remains noninteractive and does not execute unapproved scripts.
- 2026-07-08T16:55:17Z – codex:gpt-5:node-norris:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T16:57:08Z – user – shell_pid=84410 – Review passed: WP01 satisfies FR-001/FR-002/NFR-006/NFR-007/C-006. Anti-pattern checklist: dead code PASS (loadEoaRuntimeConfig called by runtime config and health route); synthetic-fixture PASS; silent empty return PASS; FR coverage PASS; frozen surface PASS; locked decision PASS; shared-file ownership PASS with pnpm-workspace allowBuilds note; production fragility PASS because config throws are fail-closed startup/registration guards. Verification rerun: pnpm install --frozen-lockfile exit 0; pnpm test -- tests/unit/eoa-runtime-config.test.ts tests/ops/graceful-degradation.test.ts tests/integration/health-chains.test.ts exit 0; pnpm lint exit 0; pnpm build exit 0; pnpm test:contract exit 0; pnpm secret:scan exit 0; pnpm audit --audit-level high exit 0 with one low vulnerability.
