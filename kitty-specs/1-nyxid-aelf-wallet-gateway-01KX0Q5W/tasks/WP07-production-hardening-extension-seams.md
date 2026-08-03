---
work_package_id: WP07
title: Production Hardening and Extension Seams
dependencies:
- WP01
- WP02
- WP03
- WP06
requirement_refs:
- FR-012
- FR-014
tracker_refs: []
planning_base_branch: feat/1-nyxid-aelf-wallet-gateway
merge_target_branch: feat/1-nyxid-aelf-wallet-gateway
branch_strategy: Planning artifacts for this mission were generated on feat/1-nyxid-aelf-wallet-gateway. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into feat/1-nyxid-aelf-wallet-gateway unless the human explicitly redirects the landing branch.
subtasks:
- T033
- T034
- T035
- T036
- T037
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "84410"
history:
- at: '2026-07-08T11:27:14Z'
  event: created
agent_profile: node-norris
authoritative_surface: src/config/
create_intent:
- src/config/env.ts
- src/config/policy.ts
- src/plugins/metrics.ts
- src/adapters/portkey-ca-adapter.ts
- src/adapters/contract-write-adapter.ts
- scripts/secret-scan.ts
- .github/workflows/ci.yml
- tests/ops/graceful-degradation.test.ts
- tests/ops/metrics-logging.test.ts
execution_mode: code_change
owned_files:
- src/config/env.ts
- src/config/policy.ts
- src/plugins/metrics.ts
- src/adapters/portkey-ca-adapter.ts
- src/adapters/contract-write-adapter.ts
- scripts/secret-scan.ts
- .github/workflows/ci.yml
- tests/ops/graceful-degradation.test.ts
- tests/ops/metrics-logging.test.ts
role: implementer
tags: []
---

## ⚡ Do This First: Load Agent Profile

Load the assigned profile before reading or editing files:

```bash
/ad-hoc-profile-load node-norris
```

Then read `research.md`, `quickstart.md`, and prior WP outputs.

## Objective

Harden the Gateway for real operation and create default-off seams for CA, contract allowlist, and production storage.

## Context

Hardening must reduce risk without prematurely enabling high-risk features. CA and arbitrary contract write remain disabled unless future WPs add allowlist and approval policy.

## Subtasks

### T033 — Environment and policy config

- Centralize config parsing with validation and safe defaults.
- Fail fast for missing required local Gateway token.
- Keep wallet secrets out of `.env.example`.

### T034 — Graceful degradation

- Normalize node, Explorer, wallet provider, and DB unavailable errors.
- Include retriable metadata.
- Ensure provider failures do not crash the app.

### T035 — Metrics and structured logging

- Add request count, duration, wallet create, balance query, transfer prepare/send, approval, tx status, policy denied, and provider unavailable metrics.
- Ensure Pino logging uses redaction from WP02.

### T036 — CI and security scan

- Add CI workflow for install, typecheck, tests, contract tests, security tests, and build.
- Add `scripts/secret-scan.ts` to scan fixtures/log samples/OpenAPI examples for forbidden fields.

### T037 — Extension seams

- Add CA adapter placeholder/seam with default-off policy.
- Add contract write adapter placeholder/seam with allowlist requirement.
- Document Postgres-ready repository boundary in code comments or docs without implementing production migration prematurely.

## Branch Strategy

Planning/base branch and merge target are both `feat/1-nyxid-aelf-wallet-gateway`. WP07 depends on core write path but can prepare config/CI pieces earlier if lane dependency allows.

## Definition of Done

- CI configuration exists and passes locally where possible.
- High-risk extension seams are default-off.
- Logs/metrics do not leak secrets.

## Activity Log

- 2026-07-08T14:28:34Z – user – shell_pid=84410 – Recover WP07 workspace after manual dependency merge into lane-g
- 2026-07-08T14:29:01Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – Started implementation via action command
- 2026-07-08T14:39:32Z – codex:gpt-5:node-norris:implementer – shell_pid=84410 – WP07 ready for review: commit 2b052f9 adds runtime env/policy config with production token fail-fast, admin-only metrics, graceful DB/provider degradation, default-off CA and contract-write seams, CI workflow, and secret scan. Commit 9c016f8 records shared surface coordination for app/server/error-handler/package/env. Validation passed in lane-g: pnpm test (17 files/61 tests), pnpm build, pnpm lint, pnpm test:security, pnpm test:contract, and diff-scoped tsc sweep exit 0. Hygiene before submission: target merged into lane-g and no kitty-specs drift expected.
- 2026-07-08T14:40:38Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=84410 – Started review via action command
- 2026-07-08T14:42:28Z – user – shell_pid=84410 – Arbiter override for stale rejected artifact: review-cycle-1 is a workspace allocation recovery note, not a code review rejection. Actual review passed for commits 2b052f9 and 9c016f8. WP07 satisfies T033-T037: runtime env/policy fail-fast token config, graceful provider/DB degradation, admin-only metrics, default-off CA and contract-write seams, CI workflow, and secret scan are live and tested. Anti-pattern checklist: dead code PASS, synthetic-fixture tests PASS, silent empty return PASS, FR coverage PASS, frozen surface N/A, locked decisions PASS, shared-file ownership PASS via 9c016f8 coordination note, production fragility PASS. Gates passed in lane-g: pnpm test (17 files/61 tests), pnpm build, pnpm lint, pnpm test:security, pnpm test:contract.
