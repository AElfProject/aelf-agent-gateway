---
work_package_id: WP03
title: Exactly-once Dispatch Coordinator
dependencies:
- WP02
requirement_refs:
- FR-008
- FR-009
- FR-010
- FR-011
tracker_refs: []
planning_base_branch: codex/9-v0-2-0-production-closure
merge_target_branch: codex/9-v0-2-0-production-closure
branch_strategy: Planning artifacts for this mission were generated on codex/9-v0-2-0-production-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/9-v0-2-0-production-closure unless the human explicitly redirects the landing branch.
subtasks:
- T010
- T011
- T012
- T013
- T014
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
shell_pid: "87608"
history: []
agent_profile: implementer-ivan
authoritative_surface: src/services/
create_intent:
- src/domain/tx-dispatch.ts
- src/services/dispatch-service.ts
- src/workers/dispatch-reconciler.ts
- tests/integration/dispatch-exactly-once.test.ts
- tests/integration/approval-atomicity.test.ts
execution_mode: code_change
owned_files:
- src/domain/tx-dispatch.ts
- src/services/dispatch-service.ts
- src/services/approval-service.ts
- src/services/transfer-service.ts
- src/services/contract-write-service.ts
- src/services/ca-operation-service.ts
- src/workers/dispatch-reconciler.ts
- tests/integration/dispatch-exactly-once.test.ts
- tests/integration/approval-atomicity.test.ts
- tests/integration/transfer-prepare-send.test.ts
- tests/integration/contract-write-prepare-send.test.ts
- tests/integration/ca-operation-prepare-send.test.ts
role: implementer
tags:
- funds-safety
- dispatch
- concurrency
---

## ⚡ Do This First: Load Agent Profile

Before reading implementation files or editing anything, load `implementer-ivan` with `/ad-hoc-profile-load`. Treat duplicate signing as a release-blocking correctness failure.

## Objective

Route every governed send through a single durable dispatch coordinator so concurrent requests, timeouts and process restarts can never create a second signed transaction for one prepareId.

## Context

The coordinator depends on WP02 unit-of-work and on an abstract worker client matching WP01. WP04 supplies the concrete client. Tests in this WP use a deterministic fake that separately records prepare and submit counts/digests.

## Subtasks

### T010 - State machine/public result

- Implement closed dispatch state transitions and invariant validation.
- Add public 202 `SEND_IN_PROGRESS` result without changing existing successful tx result.
- Treat payload/tx/digest mismatch as non-retriable integrity failure.

### T011 - Coordinator/reconciler

- Claim before external call.
- On new claim call worker `prepareDispatch`, persist txId/digest, then call `submitDispatch` and finalize intent/dispatch.
- On existing CLAIMED/SIGNED, query worker and resume only the same dispatch.
- On SUBMITTED, return existing result without provider call.
- Reconciler processes bounded rows and never resets claim to permit re-signing.

### T012 - Four send integrations

- Transfer, contract write, CA recover and guardian mutation use one coordinator.
- Pass immutable payload hash and wallet type/ref; do not pass request fields beyond prepareId.
- Existing terminal retry behavior remains idempotent.
- Signer/provider unavailable after claim leaves recoverable state.

### T013 - Atomic prepare/approval consumption

- Replace separate intent/approval creates with unit-of-work calls.
- Replace approval transition/update with atomic decision operation.
- Remove silent ignored errors and map conflicts to stable public errors.

### T014 - Concurrency/failpoint tests

- 2-way and 100-way black-box send concurrency asserts one worker prepare/submit.
- Add failpoints after claim, worker prepare, signed persistence, submit and before final DB update.
- Restart/retry returns one txId/digest and never a second prepare.
- Repeat for representative EOA transfer plus contract and CA route call-count checks.

## Validation

```bash
pnpm test -- tests/integration/dispatch-exactly-once.test.ts tests/integration/approval-atomicity.test.ts tests/integration/transfer-prepare-send.test.ts tests/integration/contract-write-prepare-send.test.ts tests/integration/ca-operation-prepare-send.test.ts
pnpm lint
pnpm build
pnpm test:contract
```

## Definition of Done

- The demonstrated two-signature repro now yields one prepare and one submit.
- Every send path shares the structural coordinator; no check->sign->update path remains.
- In-flight recovery cannot invoke a signing method twice.
- Atomic prepare/approval and decision behavior is exercised through HTTP boundaries.

## Risks and Reviewer Focus

- Reject locks or maps as the primary uniqueness mechanism.
- Search all signer/send call sites and prove they route through coordinator.
- Verify error tests fail if the claim is moved after the provider call.

## Implementation Command

```bash
spec-kitty agent action implement WP03 --agent codex --mission 01KX5E5700XAN7XHTNVJCR8H8P
```

## Activity Log
- 2026-07-10T15:39:54Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Assigned agent via action command
- 2026-07-10T16:23:41Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Implemented in 94e33096c96f595c70fc104c1a13ed75eb29fdd3. One durable DispatchService now owns transfer, contract-write, CA recover, and guardian mutation send paths. Atomic UoW outcomes distinguish CLAIMED from EXISTING without racy pre-reads; public EXISTING returns 202 with no worker call. The bounded live DispatchReconciler is wired into app startup, interval execution, no-overlap protection, and onClose disposal; CLAIMED plus journal NOT_FOUND performs first prepare with the same dispatchRef, while SIGNED plus missing journal fails closed to UNKNOWN. Prepare/approval creation and approval decisions are atomic. Coverage includes 2-way, 100-way, two-coordinator/two-bundle concurrency, five crash failpoints, restart recovery, integrity mismatch, fresh EXISTING versus reconciler recovery, app lifecycle, and rollback injection. Gates passed: 342 tests passed and 3 skipped across 49 passed and 1 skipped files, lint/typecheck, build, contract 18 tests, security 21 tests, explicit secret scan, audit with no high findings, git diff check, and live-path grep showing app production callers with no legacy signer invocation.
- 2026-07-10T16:26:33Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T16:47:34Z – user – shell_pid=87608 – Moved to planned
- 2026-07-10T16:49:48Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Started implementation via action command
- 2026-07-10T17:04:10Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=87608 – Fix cycle 2 implemented in d0de25e. Blocker 1: createIntentWithApproval now uses conflict-safe repository insertion and resolves the persisted intent plus attached approval atomically; identical same-key requests return the winner pair and conflicting immutable hashes return 409 IDEMPOTENCY_PAYLOAD_MISMATCH. Transfer, contract-write, and CA responses use the returned persisted approval ID. Six simultaneous black-box HTTP race cases cover identical and conflicting requests with one attached pair and zero orphan rows; SQLite and Postgres parity coverage proves losing generated IDs are absent. Blocker 2: DispatchReconcilerWorker.stop is async, prevents new runs, and drains the current promise. One app shutdown hook stops the poller, drains reconciliation, then closes an app-owned repository even when drain reports an error. The app-owned blocked-getDispatch test proves reconciliation finishes before close and later runs perform no worker or DB activity. Blocker 3: removed the zero-caller assertDispatchTransition export and duplicate transition table; repository conditional transitions remain the live closed authority. Validation: targeted 54 passed and 3 skipped; full 349 passed and 3 skipped across 49 passed and 1 skipped files; contract 18 passed; security 21 passed plus secret-focused health 2 passed and 6 skipped; typecheck, lint, build, secret scan, git diff check all exit 0; audit has no high findings and one low. Ruff diff-scoped check not applicable because no Python files changed, exit 0. Code commit contains no kitty planning artifacts.
- 2026-07-10T17:05:39Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=87608 – Started review via action command
- 2026-07-10T17:13:35Z – user – shell_pid=87608 – Review passed: d0de25e closes concurrent prepare winner races, drains reconciliation before repository close, and removes the dead transition API; SQLite/Postgres shared contracts align. Shared src/app.ts, src/db/unit-of-work.ts, src/db/postgres-client.ts, tx-intent repository, and repository-contract crossings are intentional; WP04/WP06/WP07 should rebase.
