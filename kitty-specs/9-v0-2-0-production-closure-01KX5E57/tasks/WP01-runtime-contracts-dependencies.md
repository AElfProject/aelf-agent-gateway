---
work_package_id: WP01
title: Runtime Contracts and Dependency Baseline
dependencies: []
requirement_refs:
- FR-001
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
agent: "codex:gpt-5:reviewer-renata:reviewer"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/config/
create_intent:
- src/config/identity.ts
- src/config/provider-worker.ts
- src/config/write-mode.ts
- src/adapters/provider-worker-contract.ts
- src/services/production-closure-types.ts
- tests/unit/production-runtime-config.test.ts
- tests/unit/provider-worker-contract.test.ts
execution_mode: code_change
owned_files:
- package.json
- pnpm-lock.yaml
- src/config/identity.ts
- src/config/provider-worker.ts
- src/config/write-mode.ts
- src/adapters/provider-worker-contract.ts
- src/services/production-closure-types.ts
- tests/unit/production-runtime-config.test.ts
- tests/unit/provider-worker-contract.test.ts
role: implementer
tags:
- foundation
- contracts
- configuration
shell_pid: "87608"
---

## ⚡ Do This First: Load Agent Profile

Before reading implementation files or editing anything, load `implementer-ivan` with the `/ad-hoc-profile-load` skill and apply its implementation and self-review gates.

## Objective

Create the compile-time/runtime contract foundation for 0.2.0 without changing current route behavior. Pin maintained provider/security dependencies, define strict environment configuration, and define the worker/public DTO protocol consumed by later WPs.

## Context

Read `spec.md`, `plan.md`, `data-model.md` and `contracts/production-closure-contract.md`. This WP intentionally avoids importing Bun-first Portkey modules in Node Gateway code. Types may describe worker methods, but only the worker WP may execute SDK code.

## Subtasks

### T001 - Dependency and version baseline

- Change package version from 0.1.0 to 0.2.0.
- Pin exact official package versions from the spec; add `jose` and V8 coverage dependency.
- Add future-safe scripts for worker build/start, provider tests, Postgres tests, coverage and aggregate release verification; scripts may call files delivered by dependent WPs but existing default gates must remain runnable in this WP.
- Update lockfile with pnpm only. Do not edit it manually.

### T002 - Runtime configuration

- Add pure loaders for NyxID identity mode, worker mode/socket/data/key source and global write mode.
- Validate numeric bounds and `env:<name>` references without resolving secret values in config objects.
- Production requires complete JWT metadata; trusted headers require non-production loopback.
- Production worker mode validates absolute socket/data paths and disallows key literal values.
- Preserve current local/test defaults so existing tests remain green.

### T003 - RPC and public types

- Define versioned worker request/response envelopes and a closed method union.
- Define public wallet provisioning, CA session and send-in-progress DTO types.
- Add runtime validators/type guards for envelope correlation, unknown methods, IDs, txId/digest formats and additional fields.
- Ensure error response types cannot carry stack, environment, raw provider data or command details.

### T004 - Red-first unit tests

- Start with tests for production-invalid auth, literal journal key, invalid socket/mode and trusted-header misuse.
- Test RPC unknown method/additional field/request ID mismatch and secret-shaped error payload rejection.
- Test valid local-safe defaults and valid production metadata without using real credentials.

## Validation

```bash
pnpm test -- tests/unit/production-runtime-config.test.ts tests/unit/provider-worker-contract.test.ts
pnpm lint
pnpm build
pnpm test:security
```

## Definition of Done

- Dependencies are exact and package version is 0.2.0.
- Node startup does not evaluate Portkey Bun SDK imports.
- Config output contains secret source names only, never values.
- Worker protocol and public state types are closed, validated and used by at least one production-facing exported interface.

## Risks and Reviewer Focus

- Reject dependency ranges for the four official providers.
- Reject default production fallbacks that silently enable trusted headers or writes.
- Verify tests fail if production guards or RPC additional-field checks are removed.

## Implementation Command

```bash
spec-kitty agent action implement WP01 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-10T07:40:27Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=87608 – Assigned agent via action command
- 2026-07-10T08:01:45Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=87608 – Ready for review: exact 0.2.0 dependency baseline, strict runtime config, and closed worker/public contracts; tests, lint, build, and security pass (c5e2a4e)
- 2026-07-10T08:03:37Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T08:17:01Z – user – shell_pid=87608 – Moved to planned
- 2026-07-10T08:21:12Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=87608 – Started implementation via action command
- 2026-07-10T08:59:03Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=87608 – Cycle-2 fixes committed in 5d4b308; 278 tests passed (1 skipped), security/secret scan, lint, build, and high-severity production audit passed. Coordinator-authorized runtime composition/version files close the reviewer findings.
- 2026-07-10T08:59:16Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T09:14:55Z – user – shell_pid=87608 – Moved to planned
- 2026-07-10T09:17:58Z – codex:gpt-5:implementer-ivan:implementer – shell_pid=87608 – Started implementation via action command
- 2026-07-10T09:41:55Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T10:03:42Z – user – shell_pid=87608 – Review passed: exact 0.2.0 dependency baseline; fail-closed production config and live worker/public contract seams; 102 targeted and 318 full tests passed, plus lint, build, security, frozen lockfile, coverage command, high-severity audit, contract round-trip, and red-on-guard-removal mutation checks.
