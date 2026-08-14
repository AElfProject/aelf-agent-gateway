---
work_package_id: WP01
title: Closed operation and persistence foundation
dependencies: []
requirement_refs:
- C-004
- C-006
- C-007
- C-008
- FR-002
- FR-004
- FR-008
- FR-013
- FR-015
- FR-018
- NFR-002
- NFR-003
- NFR-005
- NFR-007
tracker_refs: []
planning_base_branch: codex/18-test-assets-dao-nft-closure
merge_target_branch: codex/18-test-assets-dao-nft-closure
branch_strategy: Planning artifacts for this mission were generated on codex/18-test-assets-dao-nft-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/18-test-assets-dao-nft-closure unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
assignee: ''
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "92425"
history:
- timestamp: '2026-08-13T00:00:00Z'
  agent: codex
  action: Prompt generated via Spec Kitty tasks workflow
agent_profile: node-norris
authoritative_surface: src/db/schema.ts
create_intent:
- tests/unit/fixture-operation-foundation.test.ts
- tests/integration/fixture-persistence-foundation.test.ts
- tests/provider-contract/fixture-worker-planner.test.ts
- tests/security/fixture-operation-redaction.test.ts
execution_mode: code_change
owned_files:
- src/db/schema.ts
- src/db/migrate.ts
- src/db/postgres-client.ts
- src/db/repositories/tx-intent-repository.ts
- src/domain/approval-provider.ts
- src/domain/approval-projection.ts
- src/domain/domain-intent.ts
- src/domain/token-operation.ts
- src/services/domain-intent-service.ts
- src/adapters/provider-worker-contract.ts
- src/config/domain-providers.ts
- provider-worker/providers/domain-contract-planner.ts
- tests/integration/repositories.test.ts
- tests/unit/fixture-operation-foundation.test.ts
- tests/integration/fixture-persistence-foundation.test.ts
- tests/provider-contract/fixture-worker-planner.test.ts
- tests/security/fixture-operation-redaction.test.ts
role: implementer
tags:
- foundation
- persistence
---

# WP01: Closed Operation And Persistence Foundation

## ⚡ Do This First: Load Agent Profile

Use `/ad-hoc-profile-load` to load `node-norris` as the implementer before parsing the remainder of this prompt. Follow the loaded profile, the Mission 18 spec/plan, and repository governance.

## Objective

Create the closed type, configuration, persistence, projection, and worker-planning foundation required by `DAO_CREATE` and NFT collection SEED acquisition. Preserve every existing intent and migration contract, and keep every new write capability disabled by default.

## Context And Invariants

- The Gateway remains the only write authority. Provider-worker code may pack or simulate reviewed operations but must not create an alternate broadcast path.
- Add only the operation and asset/config vocabulary required by Mission 18. Do not add DAO/NFT HTTP routes in this WP.
- `DAO_CREATE` is a first-class operation. NFT SEED state must retain `assetType=NFT_COLLECTION` and provider `tokenType=NFT`.
- Atomic amounts are canonical. Display amounts are derived with checked decimals; JavaScript floating point is forbidden for chain values.
- Existing rows must remain readable after migration. SQLite and PostgreSQL constraints/indexes must agree.
- New switches are fail-closed and disabled when omitted, malformed, or unsupported.
- WP01-WP05 must not perform any live broadcast.

## T001: Capture RED Closed-Catalog And Migration Tests

Start with observable failing tests that prove:

1. The current operation catalog rejects `DAO_CREATE` and the new NFT SEED operation until explicitly added.
2. Existing persisted operations still deserialize after the migration.
3. The same workflow/idempotency identity cannot be inserted twice.
4. Unknown asset types, provider token types, chains, stages, and unsafe amounts fail before persistence.
5. Omitted write flags resolve to disabled.

Keep fixtures synthetic. A test must fail for the intended missing behavior, not because it tries to reach a network or signer.

## T002: Add Typed Operations And Asset/Config Contracts

- Extend the closed operation union and all exhaustive switches for DAO create and NFT collection SEED prerequisites.
- Introduce a narrow typed asset classification that distinguishes FT from NFT collection SEED use.
- Bind provider token type to the asset type; no implicit FT default is valid for NFT.
- Validate chain placement: create/SEED on AELF, DAO target behavior on tDVV.
- Validate int64 bounds, non-negative quantities, decimals, exact allowance semantics, and per-chain cap inputs.
- Preserve current public schemas unless a new field is required by the mission contract.

## T003: Migrate SQLite/PostgreSQL Persistence

- Update fresh schema creation and forward migration paths.
- Preserve old data and compatibility; never delete or rewrite confirmed intent facts.
- Add workflow uniqueness/index support required for resume-by-reconciliation.
- Make migrations idempotent and transactionally safe in both supported backends.
- Prove rollback means application write shutdown, not destructive database downgrade.

## T004: Extend Projection, Intent Metadata, And Worker Planner

- Project the new operation names, chain, stage, exact amount, asset type, and safe public labels.
- Keep approval ownership tied to the same Nyx user and wallet as immutable prepare.
- Extend provider-worker request/response contracts with exhaustive validation and sanitized errors.
- Permit only reviewed contract/method combinations; arbitrary contract write is not a substitute.
- Never persist or expose keys, credentials, signed bytes, raw provider payloads, or signer inputs.

## T005: Prove Compatibility And Security Gates

Run the focused unit, repository, provider-contract, and security tests. Also run typecheck and any migration compatibility suite touching the owned files. Demonstrate:

- existing operation behavior is unchanged;
- both databases accept the new closed values;
- duplicate workflow insertion is rejected;
- unknown enum/config values fail closed;
- new write switches are disabled by default;
- public approval projection contains no forbidden material.

## Test Strategy

Use acceptance-first RED -> GREEN -> REFACTOR. Prefer contract assertions over implementation snapshots. Exercise SQLite directly and PostgreSQL through the repository contract harness without requiring a live chain. Include negative cases for malformed and legacy rows.

## Definition Of Done

- T001-T005 are complete and traceable to tests.
- All owned files are formatted and type-safe.
- No route, signer, live runtime, or broadcast behavior is introduced.
- Existing migrations and repository tests remain green.
- At least one implementation commit exists for WP01 using the repository commit convention.
- The reviewer can verify default-disabled posture and exact ownership of every new operation.

## Risks And Controls

- Legacy CHECK constraints may reject new values: test fresh and upgraded databases.
- Operation drift may leave an unhandled dispatch switch: use exhaustive `never` checks and contract tests.
- Amount conversion can overflow: parse decimal strings and validate bounds before persistence.
- Schema additions can widen secret exposure: retain positive projection allowlists.

## Reviewer Guidance

Reject broad string operations, implicit NFT-as-FT behavior, default-enabled writes, non-atomic amount storage, SQLite/PostgreSQL mismatch, migration data loss, or any provider path capable of signing/broadcasting outside the established dispatch boundary.

## Activity Log

- 2026-08-13T11:09:09Z – codex:gpt-5:node-norris:implementer – shell_pid=92425 – Assigned agent via action command
- 2026-08-13T15:28:19Z – codex:gpt-5:node-norris:implementer – shell_pid=92425 – Implementation complete: closed DAO/NFT SEED foundation, persistence isolation, 89 mission tests, 231 adjacent regressions, 111 security tests, typecheck and lint passed; remote audit unavailable due registry fetch failure.
- 2026-08-13T15:28:52Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-13T15:54:42Z – user – shell_pid=92425 – Moved to planned
- 2026-08-13T15:56:07Z – codex:gpt-5:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-13T16:48:50Z – codex:gpt-5:node-norris:implementer – shell_pid=59281 – Cycle 2 implementation complete at 000b68cdb89a7785c774e36235b299f530886f02. Reviewer blockers closed: production runtime config and DispatchService wiring, immutable DAO_CREATE/NFT_SEED_PAYMENT_APPROVE send and worker catalogs, scanner-safe synthetic secret tests, and migration ledger 0009 expectations. Focused: 14 files, 307 passed, 11 skipped. Full cycle-2 suite after production changes: 134 files, 2166 passed, 19 skipped. lint, typecheck, secret:scan, git diff --check, worker build, and doctor/build smoke passed. GATEWAY_POSTGRES_TEST_DSN is unavailable; SQLite and memory PostgreSQL contract suites passed. Existing Vitest/Vite postcss/nanoid audit advisories remain outside WP01 dependency scope. No broadcast, push, or merge.
- 2026-08-13T16:51:02Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-13T17:01:52Z – user – shell_pid=92425 – Moved to planned
- 2026-08-13T17:06:22Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-13T17:33:40Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=63055 – Cycle 3 implementation 93d6516 isolates disabled fixture reconciliation from fresh-send admission. RED reproduced 14 expected PAYLOAD_MISMATCH failures; GREEN focused 121/121 and adjacent dispatch/crash 58/58. Full suite: 134 files passed, 3 skipped; 2201 tests passed, 19 skipped. pnpm lint, pnpm typecheck, pnpm secret:scan, and git diff --check passed. GATEWAY_POSTGRES_TEST_DSN is absent, so no live PostgreSQL suite; SQLite and memory PostgreSQL coverage passed in full suite. No claim, prepare, signing, submit, replacement, live chain call, or broadcast was performed by this cycle.
- 2026-08-13T17:34:22Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-13T17:45:46Z – user – shell_pid=92425 – Moved to planned
- 2026-08-13T17:47:35Z – user – shell_pid=92425 – Arbiter escalation after 3 review rejections: worker journal SUBMITTED with DB CLAIMED/SIGNED is not converged into a pollable state. Implementation is not safe to approve. Human authorization is required for one bounded cycle-4 fix and independent review; WP02-WP06 remain blocked by dependency. No live broadcast occurred.
- 2026-08-14T03:00:39Z – user – shell_pid=92425 – Operator authorized one bounded cycle-4 exception after arbiter escalation. Scope remains review-cycle-3 only; independent review mandatory.
- 2026-08-14T03:00:55Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-14T03:33:13Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Operator-authorized cycle 4 exception completed at b0e164ed5c1766c112df3293ace78c51a0048b16. RED: 2 operations x DB CLAIMED/SIGNED produced 4 expected SEND_IN_PROGRESS failures. GREEN: matching immutable worker SUBMITTED journals now converge atomically to pollable SENT state with zero claim/prepare/sign/submit/broadcast/replacement; repeated reconciliation is idempotent; missing or drifted journal identity quarantines fail closed. Focused UoW/repository/worker tests passed, adjacent exactly-once/crash 103 passed and 2 skipped, full pnpm test 2220 passed and 19 skipped across 134 passed files and 3 skipped files. lint, typecheck, secret:scan, git diff --check, build, worker:build, and dependency policy audit passed. GATEWAY_POSTGRES_TEST_DSN was absent; SQLite and in-memory PostgreSQL repository contracts passed. Existing transitive Vitest/Vite PostCSS/nanoid audit advisories remain outside this cycle. No live chain call or broadcast, push, or merge occurred. Independent review required.
- 2026-08-14T03:35:08Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T03:47:53Z – user – shell_pid=92425 – Arbiter override for superseded cycle-3 artifact: operator-authorized cycle 4 at b0e164ed5c independently reviewed and passed. Atomic CLAIMED/SIGNED worker-SUBMITTED convergence, journal operation/chain identity, idempotency/rollback, poller visibility, no-replay boundaries, full/static/build gates verified; live PostgreSQL DSN unavailable.
- 2026-08-14T11:25:32Z – user – shell_pid=92425 – Post-approval coverage implementation e39d83d requires independent re-review; production unchanged and dispatch-service thresholds now pass.
- 2026-08-14T11:46:01Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=92425 – Started review via action command
- 2026-08-14T12:01:57Z – user – shell_pid=92425 – Review passed: e39d83d adds mutation-sensitive coverage in the shared dispatch-service harness for WP01 approval-persistence fail-closed behavior; dispatch-service reaches 95.05% lines and 92.04% branches; focused, full noncoverage, typecheck and lint passed
