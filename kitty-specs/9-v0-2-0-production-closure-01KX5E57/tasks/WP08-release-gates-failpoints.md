---
work_package_id: WP08
title: Release Gates Coverage and Failure Matrix
dependencies:
- WP07
requirement_refs:
- FR-008
- FR-009
- FR-010
- FR-020
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T036
- T037
- T038
- T039
- T040
agent: "codex"
shell_pid: "5602"
history: []
agent_profile: reviewer-renata
authoritative_surface: tests/failpoint/
create_intent:
- scripts/release-gate.ts
- scripts/dependency-audit.ts
- scripts/generate-api-docs.ts
- tests/failpoint/dispatch-crash-matrix.test.ts
- tests/integration/postgres-multi-instance-dispatch.test.ts
- tests/provider-contract/live-contract-gate.test.ts
- tests/contract/readme-api-sync.test.ts
- tests/ops/release-gate.test.ts
execution_mode: code_change
owned_files:
- vitest.config.ts
- .github/workflows/ci.yml
- scripts/release-gate.ts
- scripts/dependency-audit.ts
- scripts/generate-api-docs.ts
- tests/failpoint/dispatch-crash-matrix.test.ts
- tests/integration/postgres-multi-instance-dispatch.test.ts
- tests/provider-contract/live-contract-gate.test.ts
- tests/contract/readme-api-sync.test.ts
- tests/ops/release-gate.test.ts
role: reviewer
tags:
- ci
- coverage
- postgres
- failpoints
---

## ⚡ Do This First: Load Agent Profile

Load `implementer-ivan` using `/ad-hoc-profile-load` before editing. Treat skipped mandatory gates and tests that pass without exercising production paths as failures.

## Objective

Turn the production claims into non-optional automated gates: coverage, real Postgres/multi-instance dispatch, crash-window matrix, provider/catalog/docs checks, load smoke and dependency policy.

## Context

Existing CI runs build/lint/full/contract/security but the live Postgres contract skips without DSN, coverage has no threshold, and audit/catalog/completion/load are not all independent gates. Live funded-chain tests remain manual and must not be simulated.

## Subtasks

### T036 - Coverage

- Configure V8 provider and global 85/80 thresholds.
- Apply 95 line/90 branch thresholds to dispatch/auth/redaction critical modules using supported per-file patterns.
- Exclude generated mission artifacts and worker build output, not production sources.
- Add a test proving threshold configuration is active.

### T037 - Postgres/multi-instance

- CI provisions PostgreSQL service and exports test DSN.
- Mandatory test fails clearly when the dedicated command lacks DSN; it may not report skipped success.
- Start two Gateway instances/repository bundles against one DB and race the same prepareId.
- Assert one dispatch, one worker prepare/submit and consistent result.

### T038 - Crash matrix

- Exercise failpoints after claim, signed worker journal, txId persistence, node acceptance and before DB finalize.
- Restart app/worker between phases and recover through public send/reconciler behavior.
- Assert same txId/signed digest and one business submission.
- Ensure UNKNOWN blocks automatic action and readiness.

### T039 - Audit and aggregate command

- Add machine-readable allowlist for the known low `elliptic` transitive issue with package/version/rationale/owner/expiry.
- Fail on high/critical and any unapproved finding; surface expired exceptions.
- Implement aggregate `verify:release` command without swallowing child failures.

### T040 - CI complete matrix

- Add Bun and worker build/provider contract gates.
- Run exact catalog, API docs sync, completion audit and load smoke separately.
- Preserve secret scan before uploading any artifacts.
- Keep funded hosted/tDVV/AELF live execution outside PR CI.

## Validation

```bash
pnpm test:coverage
pnpm test:postgres
pnpm test -- tests/failpoint/dispatch-crash-matrix.test.ts tests/integration/postgres-multi-instance-dispatch.test.ts tests/ops/release-gate.test.ts
pnpm verify:release
```

## Definition of Done

- Mandatory Postgres command has no skip path.
- Coverage thresholds fail when lowered behavior is untested.
- Crash/multi-instance matrix proves one signed dispatch.
- Aggregate release command executes every required local gate.

## Risks and Reviewer Focus

- Apply deletion tests to failpoint and release-gate tests.
- Verify test fixtures invoke production coordinator/repositories rather than literal state objects.
- Known vulnerability exception must be narrow and time-bounded.

## Implementation Command

```bash
spec-kitty agent action implement WP08 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-13T10:34:32Z – codex – shell_pid=51568 – Implementation c80119f; local PostgreSQL 16.14 release matrix passed 17/17 gates. No remote is configured, so draft PR workflow evidence is unavailable.
- 2026-07-13T10:34:55Z – codex – shell_pid=5602 – Started review via action command
- 2026-07-13T10:39:07Z – user – shell_pid=5602 – Review passed: T036-T040 verified; 17/17 local gates and PostgreSQL 16.14 multi-instance evidence passed. Anti-pattern checks PASS for dead code, synthetic fixtures, silent returns, FR coverage, frozen surfaces, locked decisions, shared ownership, and production fragility. Shared provider/dispatch/readiness edits are dependency-integrated fixes exposed by the release matrix. Remote Actions evidence remains unavailable because no remote is configured.
