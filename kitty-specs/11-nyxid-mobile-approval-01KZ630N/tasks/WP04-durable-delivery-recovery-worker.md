---
work_package_id: WP04
title: Durable Delivery Recovery and Decision Worker
dependencies:
- WP02
- WP03
requirement_refs:
- FR-006
- FR-008
- FR-011
- FR-012
- FR-013
- FR-014
- FR-021
- FR-022
- NFR-003
- NFR-005
- NFR-006
- NFR-011
- C-007
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T016
- T017
- T018
- T019
- T020
agent: "codex"
history: []
agent_profile: node-norris
authoritative_surface: src/services/
create_intent:
- src/services/approval-coordinator.ts
- src/services/approval-delivery-service.ts
- src/workers/approval-delivery-worker.ts
- tests/integration/nyxid-approval-delivery.test.ts
- tests/integration/nyxid-approval-recovery.test.ts
- tests/integration/postgres-multi-instance-approval.test.ts
- tests/unit/external-approval-state.test.ts
execution_mode: code_change
owned_files:
- src/services/approval-coordinator.ts
- src/services/approval-delivery-service.ts
- src/workers/approval-delivery-worker.ts
- tests/integration/nyxid-approval-delivery.test.ts
- tests/integration/nyxid-approval-recovery.test.ts
- tests/integration/postgres-multi-instance-approval.test.ts
- tests/unit/external-approval-state.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# Work Package Prompt: WP04 – Durable Delivery Recovery and Decision Worker

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Implement the durable NyxID approval delivery, uncertain-create recovery, ambiguity quarantine, terminal decision synchronization, and leased worker lifecycle. Preserve the local approval/intent UoW as the sole authorization gate: unknown, unavailable, expired, mismatched, or ambiguous external evidence must never become approval.

## Context

WP04 starts only after WP02 and WP03 are present on the implementation base. WP02 supplies `external_approval_deliveries`, SQLite/Postgres lease and retry operations, and atomic UoW methods; WP03 supplies the human-session-backed Nyx create/list/request-detail adapter and sanitized error classes.

Use those dependency contracts as read-only inputs. Do not modify dependency-owned files to make this WP pass. If an expected contract is absent or materially incompatible, stop and report the dependency gap instead of creating a duplicate repository, adapter, state model, or HTTP client.

The worker must commit a database lease before external HTTP, perform bounded work outside the transaction, and persist results through WP02 operations. Recovery correlation is exact owner plus persisted `tool_call_id=ApprovalSubject.subjectId`, expected `tool_name`, authorization/projection binding, and compatible creation/expiry evidence. Current `TX_INTENT.subjectId` remains the `prepareId`. One match is adopted, zero matches remain fail-closed and follow durable retry policy, and multiple matches become `AMBIGUOUS`.

Follow ATDD/TDD red-first for every subtask: add the smallest behavior-level test, run it and confirm the expected assertion or missing-entry-point failure, then implement only enough production code to make it green. Do not accept failures caused by malformed fixtures, missing environment setup, or unrelated compilation errors as RED evidence.

Edit only the seven `owned_files` in frontmatter. In particular, do not wire `src/app.ts`, change persistence schemas/UoW implementations, alter Nyx adapters, or add metrics/audit storage here. Expose bounded sanitized outcomes/hooks that WP06 can compose later. Finish with exactly one implementation commit containing only WP04-owned files, and do not push.

### Subtask T016: Specify delivery and decision orchestration with RED tests

**Purpose**: Freeze the fail-closed state behavior at stable WP04 entry points before adding orchestration code.

**Steps**:

1. Create `tests/unit/external-approval-state.test.ts` first and import the intended public entry points from `src/services/approval-delivery-service.ts` and `src/services/approval-coordinator.ts`.
2. Add table-driven RED cases for `QUEUED`, `CLAIMED`, `RETRY_WAIT`, `DELIVERED`, `AMBIGUOUS`, and `FAILED_TERMINAL` delivery records.
3. Prove that only a currently leased eligible row can perform create, recovery, or status work; stale/non-owner lease completion must be rejected or become a no-op through the WP02 repository contract.
4. Add decision cases for `PENDING`, `APPROVED`, `REJECTED`, and `EXPIRED`, including repeated identical terminal evidence and conflicting later evidence.
5. Assert that timeout, malformed/unknown status, owner mismatch, request mismatch, expired evidence, and open circuit retain fail-closed state and never request an approved local transition.
6. Use injected clock, jitter/random source, lease owner, and fake provider dependencies. Tests must not rely on wall-clock sleeps or live NyxID.
7. Run the unit file in RED, record the expected behavioral failure, then add minimal coordinator/service types and pure policy helpers in the two owned service files.
8. Keep state names and mappings identical to `data-model.md` and `contracts/nyxid-approval-adapter-contract.md`; do not add a second domain enum.

**Files**:

- `tests/unit/external-approval-state.test.ts` — new table-driven state/policy tests, approximately 180–260 lines.
- `src/services/approval-delivery-service.ts` — new orchestration service and deterministic policy helpers.
- `src/services/approval-coordinator.ts` — new provider-independent coordination boundary used by later WPs.

**Validation**:

- `pnpm test -- tests/unit/external-approval-state.test.ts`
- Confirm every negative case asserts zero calls to terminal-approval UoW methods.
- Confirm production imports use WP01/WP02/WP03 contracts rather than redeclared persistence or adapter types.

### Subtask T017: Deliver and recover correlation by exact approval subject

**Purpose**: Create one Nyx request for a fresh delivery and recover an uncertain create without guessing or accepting agent-supplied correlation.

**Steps**:

1. Create `tests/integration/nyxid-approval-delivery.test.ts` and `tests/integration/nyxid-approval-recovery.test.ts` with a deterministic fake WP03 client before implementing the happy path.
2. In the delivery test, seed a WP02 `QUEUED` row whose `tool_call_id` is the persisted `subject_id`; claim it, commit the lease, then assert external HTTP starts.
3. Assert create receives the curated stored `tool_name`, exact stored `subject_id`, canonical projection, `is_destructive=true`, and `approval_mode=per_request`; current `TX_INTENT` rows still prove `subject_id=prepareId`, and no request may accept a caller-provided Nyx ID.
4. On accepted create, persist `nyxRequestId`, external expiry, last known status, attempt evidence, timestamps, and cleared lease through WP02 `recordNyxDelivery` semantics.
5. Model timeout/connection loss after Nyx acceptance as uncertain delivery. It must schedule sanitized durable recovery evidence and must not immediately issue a second create.
6. For a reclaimed stale/uncertain row, scan only the configured bounded owner history pages and filter exact `tool_call_id=subject_id`, exact `tool_name`, verified owner/session, matching authorization/projection binding, and compatible creation/expiry evidence.
7. Adopt exactly one compatible candidate through the same durable correlation path; ignore unrelated owners, tool names, prepare IDs, and incompatible timestamps/expiry.
8. When zero candidates remain after the bounded scan, persist `RETRY_WAIT` plus bounded backoff. A later eligible claim may follow the retry policy, but recovery must never scan and recreate in the same uncertain pass.
9. Map adapter errors only to stable sanitized classes. Never persist raw response bodies, URLs, owner IDs, tokens, tool arguments, or arbitrary error text.
10. Run each test in RED before implementing the corresponding branch in `src/services/approval-delivery-service.ts`.

**Files**:

- `tests/integration/nyxid-approval-delivery.test.ts` — new fresh-create, persistence, and retry integration tests.
- `tests/integration/nyxid-approval-recovery.test.ts` — new uncertain-create and exact-correlation tests.
- `src/services/approval-delivery-service.ts` — create/recovery orchestration using WP02/WP03 ports.

**Validation**:

- `pnpm test -- tests/integration/nyxid-approval-delivery.test.ts tests/integration/nyxid-approval-recovery.test.ts`
- Assert one fresh successful delivery produces one create and one durable `nyxRequestId`.
- Assert uncertain recovery with one match produces zero additional create calls.

### Subtask T018: Quarantine ambiguity and atomically map terminal decisions

**Purpose**: Ensure uncertain correlation can never authorize signing and verified Nyx terminal states update delivery, local approval, and intent as one monotonic UoW operation.

**Steps**:

1. Extend `tests/integration/nyxid-approval-recovery.test.ts` with RED cases for two compatible recovery matches, a conflicting persisted request ID, and a mismatched owner/tool/prepare candidate set.
2. For more than one compatible match, call WP02 ambiguity persistence once, clear the lease, retain sanitized evidence, and stop all create/status/terminal-decision work for that row.
3. Assert an `AMBIGUOUS` row is never automatically reset, retried, correlated, or mapped to local `APPROVED`; operator recovery is outside WP04.
4. Add status-poll cases to `tests/integration/nyxid-approval-delivery.test.ts` for `pending`, `approved`, `rejected`, `expired`, malformed, unknown, timeout, and effective local/external expiry.
5. Validate exact persisted owner, `nyxRequestId`, subject type/ID/authorization hash, `tool_name`, projection correlation, and effective expiry before asking the UoW to apply a terminal decision.
6. Route verified `approved`, `rejected`, and `expired` through WP02 `applyExternalDecision`, which atomically maps to local approval/intent `APPROVED`, `DENIED`, or `EXPIRED`.
7. Keep `pending`, malformed, unknown, unavailable, and owner/correlation mismatch out of terminal UoW mapping; record only bounded retry/error evidence.
8. Prove identical terminal replay is idempotent and conflicting terminal replay cannot regress or overwrite the committed outcome.
9. Return sanitized coordinator outcomes suitable for later Trace ID, audit, readiness, and metric composition; IDs and raw upstream text must not become labels/messages.

**Files**:

- `tests/integration/nyxid-approval-recovery.test.ts` — ambiguity quarantine and no-authorization assertions.
- `tests/integration/nyxid-approval-delivery.test.ts` — status mapping and UoW atomicity assertions.
- `src/services/approval-delivery-service.ts` — ambiguity and terminal-decision orchestration.
- `src/services/approval-coordinator.ts` — sanitized result contract for worker and later send-time refresh reuse.

**Validation**:

- `pnpm test -- tests/integration/nyxid-approval-delivery.test.ts tests/integration/nyxid-approval-recovery.test.ts`
- Assert every ambiguous/unknown/mismatched fixture records zero local approval-to-`APPROVED` transitions.
- Assert transaction failpoint rollback leaves delivery, approval, and intent all pre-terminal, while retry commits all three consistently.

### Subtask T019: Implement leased worker, backoff, and circuit lifecycle

**Purpose**: Process delivery, recovery, and decision work in bounded batches without overlapping runs, retry storms, leaked timers, or authorization downgrade.

**Steps**:

1. Add worker-level RED cases to `tests/integration/nyxid-approval-delivery.test.ts` before creating `src/workers/approval-delivery-worker.ts`.
2. Mirror the existing `DispatchReconciler` lifecycle: expose `runOnce()`, prevent overlapping in-process runs, optionally schedule an unref'd interval, and make `stop()` clear the timer and await in-flight work.
3. Generate or inject a distinct worker/lease owner per instance. Claim through WP02 atomically before calling `ApprovalDeliveryService`; never use an in-memory lock as cross-instance ownership.
4. Fetch only a bounded configured batch of eligible create/recovery/poll rows and enforce bounded per-run concurrency. A 1,000-row backlog must not create unbounded promises.
5. Implement capped exponential backoff with injected jitter and clock. Persist `next_attempt_at`; do not busy-loop `RETRY_WAIT`, stale claims, or pending decisions.
6. Reuse the existing bounded circuit-breaker behavior for Nyx operations rather than creating a second generic implementation. Test closed, threshold-open, open rejection, single half-open probe, successful close, and failed reopen.
7. Treat circuit-open and timeout as retriable provider-unavailable outcomes only. They must not trigger local fallback, a terminal decision, or an immediate create.
8. Keep row failures isolated so one poisoned delivery does not abort the rest of the batch; programmer/invariant errors may fail `runOnce()` visibly.
9. Expose only aggregate/sanitized lifecycle state needed by WP06. Do not edit `src/app.ts`, `src/plugins/metrics.ts`, or `src/services/audit-service.ts` in this WP.
10. Verify repeated `stop()` is safe and no timer, listener, lease heartbeat, or pending circuit call survives shutdown.

**Files**:

- `src/workers/approval-delivery-worker.ts` — new bounded worker and lifecycle API.
- `src/services/approval-delivery-service.ts` — backoff/circuit-aware work execution.
- `src/services/approval-coordinator.ts` — shared sanitized orchestration results.
- `tests/integration/nyxid-approval-delivery.test.ts` — worker timing, batching, circuit, and shutdown tests.

**Validation**:

- `pnpm test -- tests/integration/nyxid-approval-delivery.test.ts`
- Use fake timers/clock to prove no call occurs before `next_attempt_at` and only one half-open probe executes.
- Assert `stop()` resolves after in-flight work and subsequent `runOnce()` returns no work.

### Subtask T020: Prove crash recovery and two-instance Postgres ownership

**Purpose**: Demonstrate that every material crash window is restart-safe and two Gateway worker instances share one durable correlation without duplicate normal delivery.

**Steps**:

1. Add explicit injected failpoints in the owned service/worker options; do not use process termination, random timing, or production environment flags.
2. Extend `tests/integration/nyxid-approval-recovery.test.ts` with failpoints after lease claim, after Nyx create acceptance but before correlation persistence, after correlation persistence, after external terminal status read, and before/after terminal UoW commit.
3. Restart with a new service/worker identity after each crash and assert leases are reclaimed only after expiry, committed correlation is reused, and rolled-back terminal state is safely replayed.
4. Assert the critical post-accept/pre-persist crash performs owner-plus-persisted-subject recovery and does not create a second active Nyx approval when one unique candidate exists.
5. Create `tests/integration/postgres-multi-instance-approval.test.ts` following the repository's live Postgres gate: read `GATEWAY_POSTGRES_TEST_DSN`, require it when `GATEWAY_REQUIRE_POSTGRES_TESTS=true`, and otherwise skip explicitly.
6. Use two independent Postgres clients/repository bundles and two workers with distinct lease owners against one deterministic shared fake Nyx service.
7. Race both workers against one queued delivery and assert one claim, one normal create, one durable correlation, and no duplicate terminal local transition.
8. Add the uncertain-create recovery race and a multiple-match fixture; assert unique recovery causes no second create and ambiguity leaves approval/intent non-approved on both instances.
9. Clean test rows by owner in FK-safe order and close both workers, bundles, clients, and fake provider in `afterEach`, including failed-test paths.
10. Run targeted SQLite/fake tests first, then the mandatory real-Postgres command. Do not weaken or silently skip the required gate.

**Files**:

- `tests/integration/nyxid-approval-recovery.test.ts` — deterministic crash matrix and restart assertions.
- `tests/integration/postgres-multi-instance-approval.test.ts` — new live two-instance Postgres suite.
- `src/services/approval-delivery-service.ts` — injectable failpoint boundaries with no secret payload.
- `src/workers/approval-delivery-worker.ts` — restart-safe lease-owner lifecycle.

**Validation**:

- `pnpm test -- tests/unit/external-approval-state.test.ts tests/integration/nyxid-approval-delivery.test.ts tests/integration/nyxid-approval-recovery.test.ts`
- `GATEWAY_REQUIRE_POSTGRES_TESTS=true pnpm test -- tests/integration/postgres-multi-instance-approval.test.ts`
- Confirm every crash/ambiguity path leaves signer and broadcaster outside the dependency graph and local approval non-approved unless the terminal UoW commit succeeded.

## Definition of Done

- [ ] T016–T020 each have captured RED-first evidence followed by focused GREEN implementation.
- [ ] Fresh delivery, uncertain recovery, unique adoption, zero-match retry, and multiple-match quarantine are deterministic and bounded.
- [ ] Exact owner, persisted subject type/ID/authorization hash, `tool_name`, correlation, and effective expiry checks precede every terminal transition.
- [ ] `AMBIGUOUS`, timeout, malformed, unknown, circuit-open, mismatch, and unavailable paths never invoke an approved local UoW transition.
- [ ] Verified terminal decisions update delivery, approval, and intent through one monotonic WP02 UoW operation.
- [ ] Worker claims are durable, batches/concurrency are bounded, backoff has jitter, circuit behavior is fail-closed, and shutdown releases resources.
- [ ] Crash failpoints cover all specified windows and restart behavior is idempotent.
- [ ] Two live Postgres instances prove one normal create/correlation and fail-closed ambiguous recovery.
- [ ] Only the seven owned files changed; dependency and later-WP surfaces remain untouched.
- [ ] `pnpm build`, `pnpm lint`, targeted tests, and the real-Postgres WP04 suite pass.
- [ ] Exactly one implementation commit exists for WP04, with a git-cz/Emoji English message such as `✨ feat(approval): add durable Nyx delivery recovery worker`.
- [ ] No `git push` was run.

## Risks

- **Duplicate mobile prompts after a network partition**: recover by exact owner plus persisted subject ID before any recreate; quarantine multiple matches.
- **Lease races across backends**: rely only on WP02 atomic compare-and-claim semantics and prove behavior with two real Postgres connections.
- **State regression**: route terminal decisions through the monotonic UoW and test replay/conflict matrices.
- **Retry storms**: use durable `next_attempt_at`, capped exponential backoff with jitter, bounded batches, and a process-local circuit breaker.
- **Hidden authorization downgrade**: provider outage, open circuit, malformed status, or ambiguity must remain pending/blocked and never select local approval.
- **Secret or identifier leakage**: persist and emit stable error classes/aggregate outcomes only; never include token, owner, approval, prepare, request, URL, or raw response values in logs/metric labels.
- **Ownership overlap**: runtime composition, metrics, audit persistence, readiness, schemas, repositories, and adapters belong to other WPs and must not be edited here.

## Reviewer Guidance

Review the RED commits/evidence and final implementation in behavior order: claim-before-HTTP, uncertain-create recovery, exact correlation, ambiguity quarantine, terminal UoW atomicity, then worker lifecycle. Reject any path that recreates immediately after uncertain create, trusts `nyxRequestId` alone, maps unknown evidence to approval, or relies on an in-memory lock for cross-instance safety.

Inspect tests for meaningful concurrency: the Postgres suite must use two independent clients and distinct lease owners, and assertions must prove provider call count plus durable row state—not merely successful promises. Confirm crash failpoints sit on both sides of the external-create and terminal-UoW persistence boundaries.

Verify the production dependency graph keeps signer/broadcaster and Nyx session secrets out of WP04, error text is sanitized, timers/circuit calls are disposed, and no owned-file exception was used. Re-run the targeted commands plus `pnpm build` and `pnpm lint` before approval.

## Implementation Command

```bash
spec-kitty agent action implement WP04 --agent codex
```

After implementation and validation, create exactly one implementation commit on the WP branch. Do not push; completed changes must merge into `codex/11-nyxid-mobile-approval` through the Spec Kitty workflow.

## Activity Log

- 2026-08-05T16:40:20Z – codex – shell_pid=82955 – Assigned agent via action command
- 2026-08-05T17:06:02Z – codex – shell_pid=59559 – Implementation 48195ae; build/lint/1199 tests/coverage/secret scan passed; live Postgres two-instance gate passed; ruff diff-scoped check N/A (no Python files).
- 2026-08-05T17:06:19Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T17:23:41Z – codex – shell_pid=82955 – Cycle 1 changes requested: terminalize non-retriable delivery errors, park non-retriable decision remediation until effective expiry, and add exact-correlation mismatch matrix.
- 2026-08-05T17:25:33Z – codex – shell_pid=82955 – Started implementation via action command
- 2026-08-05T17:31:50Z – codex – shell_pid=63070 – Cycle 2 remediation 2fcf550: non-retriable delivery failures terminalized; delivered decisions parked to effective expiry with zero repeat HTTP; seven-case correlation mismatch matrix and deletion test; focused 58, full coverage 1209, build/lint/secret and live Postgres pass.
- 2026-08-05T17:31:58Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T17:36:43Z – user – shell_pid=82955 – Independent cycle-3 review approved: both P1 findings closed; remediation-focused 10 tests, focused 58, full coverage 1209, live Postgres 1/1, build/lint/secret all pass.
- 2026-08-05T18:13:01Z – user – shell_pid=82955 – Reopened for WP05 dependency remediation: add exact send-time decision refresh that bypasses poll schedule and revalidates terminal decisions.
- 2026-08-05T19:13:05Z – codex – shell_pid=82955 – Timing remediation b5ae50f plus trusted-clock dependency 0fdd52e passed focused tests.
- 2026-08-05T19:13:14Z – user – shell_pid=82955 – Independent review approved completion-time expiry, refresh lease, and atomic dispatch fence; trusted-clock dependency synchronized.
