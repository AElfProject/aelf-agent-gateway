---
work_package_id: WP07
title: Deterministic Dispatch Composition and Security Gates
dependencies:
- WP04
- WP05
- WP06
requirement_refs:
- FR-014
- FR-016
- FR-017
- FR-018
- FR-019
tracker_refs: []
planning_base_branch: codex/10-v0-3-0-agent-defi-dao-nft
merge_target_branch: codex/10-v0-3-0-agent-defi-dao-nft
branch_strategy: Planning artifacts for this mission were generated on codex/10-v0-3-0-agent-defi-dao-nft. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/10-v0-3-0-agent-defi-dao-nft unless the human explicitly redirects the landing branch.
subtasks:
- T031
- T032
- T033
- T034
- T035
agent: "codex:codex-auto-review:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: provider-worker/providers/domain-contract-planner.ts
create_intent:
  - provider-worker/providers/domain-contract-planner.ts
  - src/adapters/domain-chain-read-adapter.ts
  - src/adapters/eforest-runtime-sdk.ts
  - tests/provider-contract/domain-worker-planner.test.ts
  - tests/integration/domain-dispatch-exactly-once.test.ts
  - tests/security/domain-provider-boundary.test.ts
execution_mode: code_change
owned_files:
- provider-worker/providers/domain-contract-planner.ts
- provider-worker/providers/eoa.ts
- provider-worker/journal.ts
- provider-worker/rpc.ts
- src/adapters/provider-worker-contract.ts
- src/adapters/aelf-node-adapter.ts
- src/adapters/domain-chain-read-adapter.ts
- src/adapters/eforest-runtime-sdk.ts
- src/config/domain-providers.ts
- src/db/schema.ts
- src/db/migrate.ts
- src/domain/tx-dispatch.ts
- src/services/dispatch-service.ts
- src/services/operator-readiness-service.ts
- src/services/tx-poller-service.ts
- src/domain/nyxid-catalog-contract.ts
- src/schemas/admin.ts
- src/workers/provider-worker-supervisor.ts
- src/app.ts
- src/server.ts
- scripts/verify-nyxid-catalog.ts
- scripts/generate-api-docs.ts
- tests/provider-contract/domain-worker-planner.test.ts
- tests/provider-contract/provider-worker-rpc.test.ts
- tests/provider-contract/eoa-worker.test.ts
- tests/integration/domain-dispatch-exactly-once.test.ts
- tests/integration/postgres-multi-instance-dispatch.test.ts
- tests/integration/operator-readiness.test.ts
- tests/integration/tx-poller.test.ts
- tests/failpoint/dispatch-crash-matrix.test.ts
- tests/contract/openapi.test.ts
- tests/contract/nyxid-catalog.test.ts
- tests/contract/operator-readiness-openapi.test.ts
- tests/security/domain-provider-boundary.test.ts
- tests/security/production-readiness-boundary.test.ts
- tests/unit/domain-provider-config.test.ts
- tests/unit/provider-worker-contract.test.ts
- tests/unit/worker-journal.test.ts
- tests/unit/aelf-node-adapter.test.ts
- tests/unit/tx-poller-service-edge.test.ts
- tests/unit/schema.test.ts
role: implementer
tags:
- dispatch
- composition
- security
- catalog
shell_pid: "80051"
---

## Objective

Integrate all approved domain operations into the worker, app and exact catalog while proving no regression to dispatch or secret invariants.

## Required Work

- Add RED planner tests for each of the 12 operations and tampered contract/method/params/snapshot.
- Extend closed operation unions and worker parsers; map each kind to one exact contract call.
- Version or capability-gate the worker protocol across RPC and supervisor so an old worker cannot report ready for domain dispatch.
- Reuse existing journal, claim, submit and reconciler. Do not add sign-and-send fallback.
- Register all read/write routes/providers, narrow chain-read dependencies and readiness states in `app.ts`; keep provider-disabled routes statically present.
- Freeze exact catalog at 65 and add architecture tests forbidding provider write/generic/signer imports outside approved integration files.
- Add representative 100-way, crash-matrix and real-Postgres two-instance tests for domain operations, including the collection SEED prerequisite.
- Decode the curated one-element `BatchBuyNowResult` during polling. Only `all_success_flag=true` confirms `NFT_BUY`; mined no-fill is persisted as failed with `NFT_BUY_NO_FILL`, never reported as a successful purchase.

## Validation

```bash
pnpm test -- tests/provider-contract/domain-worker-planner.test.ts tests/integration/domain-dispatch-exactly-once.test.ts
pnpm test:contract
pnpm test:security
pnpm test:postgres
pnpm verify:catalog
pnpm test:coverage
```

## Definition of Done

All enabled writes use deterministic journaled dispatch; exact catalog is 65; generic/signer boundaries are mechanically enforced; concurrency/crash/Postgres evidence is green; one implementation commit exists.

## Activity Log

- 2026-08-03T18:07:28Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Assigned agent via action command
- 2026-08-03T19:21:58Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Implementation commit 5ec1140: exact domain planner, capability-gated worker, journaled exactly-once, 65 catalog, static routes, NFT no-fill settlement; 902 passed/7 skipped, Postgres 5, contract 33, security 39, coverage 86.20/80.01, secret zero
- 2026-08-03T19:22:00Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T19:32:33Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T19:32:43Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Started implementation via action command
- 2026-08-03T19:45:16Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Cycle-1 fix 02c3403: exact ABI validators for all DAO proposal entrypoints; 48 self-consistent mutation cases rebuild hash; targeted 98, full 924, contract/security/build/coverage gates pass
- 2026-08-03T19:45:18Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T19:50:28Z – user – shell_pid=80051 – Moved to planned
- 2026-08-03T19:50:39Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Started implementation via action command
- 2026-08-03T20:04:31Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=80051 – Cycle-2 fix fa2ead4: worker independently decodes/re-encodes UpdateMetadataInput, binds five trusted digests and observedAt window; 9 deletion probes; targeted 107, full 933, coverage/build/contract/security pass
- 2026-08-03T20:04:33Z – codex:codex-auto-review:reviewer-renata:reviewer – shell_pid=80051 – Started review via action command
- 2026-08-03T20:10:06Z – user – shell_pid=80051 – Independent cycle-3 review approved fa2ead4: 11/11 adversarial probes reject, worker binds five trusted DAO digests and canonical UpdateMetadataInput, observedAt window enforced; planner 91, integrated 117, full 933, security/contract/coverage/Postgres evidence green
