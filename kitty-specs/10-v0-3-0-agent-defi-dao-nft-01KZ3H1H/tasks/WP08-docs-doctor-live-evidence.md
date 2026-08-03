---
work_package_id: WP08
title: Documentation Doctor and Live Evidence
dependencies:
- WP07
requirement_refs:
- FR-020
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T036
- T037
- T038
- T039
- T040
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: docs/v0.3.0-agent-capabilities-live-evidence.md
create_intent:
  - scripts/domain-provider-doctor.ts
  - docs/v0.3.0-agent-capabilities-live-evidence.md
  - docs/v0.3.0-agent-capabilities-live-checklist.md
  - tests/ops/domain-provider-doctor.test.ts
execution_mode: code_change
owned_files:
- .env.example
- README.md
- README_EN.md
- SECURITY.md
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/v0.3.0-agent-capabilities-live-evidence.md
- docs/v0.3.0-agent-capabilities-live-checklist.md
- scripts/domain-provider-doctor.ts
- scripts/release-gate.ts
- tests/contract/readme-api-sync.test.ts
- tests/ops/domain-provider-doctor.test.ts
role: reviewer
tags:
- documentation
- doctor
- live-evidence
shell_pid: "80051"
---

## Objective

Publish bilingual setup/usage/acceptance guidance, a read-only doctor, and truthful sanitized live evidence.

## Required Work

- Generate/update the 65-operation API list in both README files.
- Document provider config, readiness, allowance prerequisite, prepare/approval/send, tDVV fixture requirements and rollback.
- Add a read-only doctor that checks dependencies, bundle imports, endpoints, contracts, catalog, worker and per-domain readiness without creating intents or transactions.
- Run all automated gates and record command outcomes.
- Run public reads and only explicitly configured/capped tDVV writes. Mark unavailable DAO/NFT rights/assets as `BLOCKED_EXTERNAL` with exact prerequisites.
- Scan docs/evidence for secrets and personal paths before handoff.

## Validation

```bash
pnpm docs:api:check
pnpm test -- tests/ops/domain-provider-doctor.test.ts tests/contract/readme-api-sync.test.ts
pnpm secret:scan
pnpm verify:release
```

## Definition of Done

Another machine can follow the docs and doctor; runtime/docs/catalog agree; evidence contains only actual PASS/BLOCKED_EXTERNAL results and no secrets/personal paths; one implementation commit exists.

## Activity Log

- 2026-08-03T20:10:36Z – codex:gpt-5.6-sol:curator-carla:implementer – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T20:37:23Z – codex:gpt-5.6-sol:curator-carla:implementer – shell_pid=80051 – Ready for review: read-only domain doctor, bilingual generated 65-operation docs, focused tests, sanitized PostgreSQL/live evidence, and an explicit external dependency-audit blocker
- 2026-08-03T20:39:14Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T20:47:47Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T20:49:31Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Started implementation via action command
- 2026-08-03T21:05:51Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Cross-lane coordination: package.json exposes the WP08 doctor; scripts/generate-api-docs.ts must select the v0.3 65-operation source while preserving the legacy alias; pnpm-workspace.yaml and pnpm-lock.yaml carry exact transitive security fixes required for a clean release audit, with no audit exceptions.
- 2026-08-03T21:06:09Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Ready for review: cycle 2 closes every review finding; fresh auditable public-read evidence and the complete PostgreSQL-backed release gate pass 18/18 on revision 675170d9666a79e31000947c2aaff854b012fbae.
- 2026-08-03T21:07:38Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T21:14:31Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T21:16:44Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Started implementation via action command
- 2026-08-03T21:31:09Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Cycle 3 cross-lane coordination: src/db/client.ts and tests/unit/postgres-config.test.ts add strict generic-tested Unix-socket URI compatibility; tests/integration/repository-contract.test.ts makes failed-bootstrap teardown safe; the exact-environment full suite additionally required src/db/migrate.ts to serialize concurrent schema migrations without skipping work. All connection values remained shell-only.
- 2026-08-03T21:31:35Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Ready for review: cycle 3 strict Unix-socket DSN validation, failed-bootstrap-safe cleanup, structural privacy checks, and serialized concurrent migrations pass focused 4 files/31 tests and exact-environment release 18/18 on reviewed HEAD 3a1b5996f8f22f2c4fc679e02ccbce1ae91e5e50; ruff diff-scoped check: 0 Python files, exit 0.
- 2026-08-03T21:32:34Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T21:38:14Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T21:40:56Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Started implementation via action command
- 2026-08-03T22:00:19Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Cycle 4 cross-lane coordination: src/db/schema.ts and src/db/migrate.ts separate the durable ledger from ordered application migrations and take a current-marker no-DDL path while retaining the production advisory lock; tests/integration/repository-contract.test.ts and tests/integration/postgres-repository-contract.test.ts add pg-mem query recording, real lock contention, and shared-database-safe recovery assertions. Markers are recorded only after successful schema convergence; no retry loop or connection detail was added.
- 2026-08-03T22:00:48Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Ready for review: cycle 4 durable migration ledger and current-marker no-application-DDL path pass focused 6 files/32 tests and exact PostgreSQL-backed release 18/18 on reviewed HEAD afb118f7be7ebaf3b42c5f2640a3da60b5efee6a; public evidence remains sanitized, secret/privacy scans pass, and ruff diff-scoped check reports 0 Python files, exit 0.
- 2026-08-03T22:02:25Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T22:10:01Z – user – shell_pid=80051 – Cycle 4 arbiter override: review-cycle-3.md is retained as the historical rejected verdict; cycle 4 independently verifies the durable migration ledger, current-marker zero application DDL, all 39 missing-marker schema statements before 3 marker writes, zero marker writes on injected failure, real PostgreSQL conflicting-lock concurrency without retry, sanitized evidence, 65-operation docs, legacy 38 compatibility, dependency policy, and complete 18-gate release.
