---
work_package_id: WP02
title: Atomic Approval Delivery Persistence
dependencies:
- WP01
requirement_refs:
- FR-006
- FR-011
- FR-012
- FR-013
- FR-014
- FR-017
- NFR-002
- NFR-003
- NFR-007
- NFR-011
- C-008
- C-009
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T006
- T007
- T008
- T009
- T010
agent: "codex"
history: []
agent_profile: node-norris
authoritative_surface: src/db/
create_intent:
- src/domain/external-approval.ts
- src/db/repositories/external-approval-delivery-repository.ts
- tests/integration/external-approval-repository.test.ts
- tests/integration/postgres-approval-delivery.test.ts
execution_mode: code_change
owned_files:
- src/domain/external-approval.ts
- src/db/schema.ts
- src/db/migrate.ts
- src/db/client.ts
- src/db/postgres-client.ts
- src/db/unit-of-work.ts
- src/db/repositories/approval-event-repository.ts
- src/db/repositories/external-approval-delivery-repository.ts
- tests/integration/approval-atomicity.test.ts
- tests/integration/external-approval-repository.test.ts
- tests/integration/postgres-approval-delivery.test.ts
role: implementer
tags: []
shell_pid: "82955"
assignee: "codex"
---

# Work Package Prompt: WP02 – Atomic Approval Delivery Persistence

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Build the expand-only SQLite/Postgres persistence foundation for one immutable approval provider/subject binding and one durable NyxID external-delivery correlation per governed intent. Prove, red-first, that intent + approval + exact `TX_INTENT` subject + optional delivery creation and verified external terminal decisions are atomic, leased work is single-claim and reclaimable, and ambiguous or stale evidence can never authorize a local approval.

## Context

WP02 depends on WP01. Before implementation, confirm WP01 is available on the working branch and reuse its `ApprovalProviderKind`/projection contracts; do not duplicate or weaken those types. All completed changes merge into `codex/11-nyxid-mobile-approval`.

The existing persistence seam is `GatewayUnitOfWork.createIntentWithApproval` in `src/db/unit-of-work.ts`. SQLite repositories are composed in `src/db/client.ts`; Postgres repositories and SQL mappings live in `src/db/postgres-client.ts`. Schema definitions, fresh-database SQL, migration column inventory, and secret-column checks are centralized in `src/db/schema.ts`; migration ledgers and upgrade logic live in `src/db/migrate.ts`.

Preserve these invariants:

- Existing approval rows migrate to immutable `provider=LOCAL`; global configuration changes never reinterpret them.
- A `NYXID` approval has exactly one delivery row committed with its intent and approval; `LOCAL` has none.
- HTTP is outside every database transaction. This WP persists claims and evidence only; WP04 performs delivery/recovery/poll HTTP.
- Delivery persists `subject_type`, `subject_id`, and `authorization_hash`; Mission 11 requires `TX_INTENT` and `subject_id=prepareId=tx_intent_id`. Before any authorization transition, `authorization_hash` must recompute from the persisted subject type/id, operation, immutable intent `payload_hash`, projection version, and projection hash.
- `tool_call_id` is the exact persisted `subject_id`; owner, approval, subject, intent, operation, projection hash, request ID, and effective expiry remain correlated.
- The effective expiry is the earlier of local intent/approval expiry and Nyx expiry.
- Only `PENDING` may transition to `APPROVED`, `REJECTED`, or `EXPIRED`; unknown/network/malformed evidence stays pending.
- `AMBIGUOUS` is quarantined and can never produce local `APPROVED` or a dispatch.
- Persist only canonical public projection JSON/hash and sanitized error metadata—never tokens, auth headers, raw Nyx bodies, device tokens, provider payloads, or signed bytes.

Use strict ATDD/TDD throughout: add all assigned failing tests first, run them and verify they fail for the intended missing persistence behavior, then implement the minimum production changes, and refactor only while green. Stay within the exact `owned_files` list. Produce exactly one implementation commit for WP02 and do not push.

### Subtask T006: Write Migration and Persistence Acceptance Tests RED-First

**Purpose**: Freeze backend-independent acceptance behavior before adding schema, repository, or UoW production code.

**Steps**:

1. Extend `tests/integration/approval-atomicity.test.ts` before touching production files:
   - Add a legacy SQLite migration fixture whose existing `approval_events` row has no `provider` column.
   - Assert migration preserves IDs, status, timestamps, and sets `provider=LOCAL`.
   - Assert a Nyx create commits intent, provider-bound approval, and queued delivery together or rolls all three back at every injected UoW boundary.
   - Assert idempotent/concurrent identical create returns the same intent, approval, and delivery; conflicting provider/projection identity fails closed.
   - Assert external terminal decision failpoints leave delivery + approval + intent either all pending or all consistently terminal.
2. Create `tests/integration/external-approval-repository.test.ts` for SQLite:
   - Cover schema constraints, canonical row mapping, owner-scoped reads, bounded work ordering, and sanitized error storage.
   - Cover first claim, competing claim, lease expiry, stale reclaim, attempt increments, retry scheduling, unique correlation, and ambiguity quarantine.
   - Cover crash-shaped states: claimed before external call, uncertain create without `nyxRequestId`, persisted correlation, and terminal-decision replay.
3. Create `tests/integration/postgres-approval-delivery.test.ts` using the existing live-Postgres gate style:
   - Require `GATEWAY_REQUIRE_POSTGRES_TESTS=true` and `GATEWAY_POSTGRES_TEST_DSN` when the mandatory gate runs.
   - Use two independent clients/repository bundles to prove exactly one claim winner and safe stale-lease reclaim.
   - Mirror SQLite atomicity, constraints, transition, idempotency, and migration assertions.
4. Include explicit negative assertions in the three tests:
   - Duplicate `approval_id`, `tx_intent_id`, owner/provider/subject tuple, or non-null `nyx_request_id` is rejected.
   - Mismatched `tool_call_id!=subject_id`, `subject_id!=tx_intent_id`, unsupported subject kind, or an `authorization_hash` that does not recompute from the persisted intent payload hash plus persisted projection version/hash is rejected before authorization state changes.
   - Unknown status, malformed SHA-256, negative attempts, half-populated lease, invalid delivered row, cross-owner lookup, and terminal regression are rejected.
   - Ambiguous, expired, mismatched, or uncorrelated evidence never changes local approval/intent to approved.
5. Run the focused tests and record the expected RED reason in the implementation notes. Failures must be caused by missing WP02 behavior, not syntax errors, incorrect fixtures, missing environment setup, or unrelated regressions.

**Files**:

- `tests/integration/approval-atomicity.test.ts` (modify; migration/UoW acceptance and failpoints)
- `tests/integration/external-approval-repository.test.ts` (new; SQLite contract and crash/lease cases)
- `tests/integration/postgres-approval-delivery.test.ts` (new; real Postgres parity and multi-instance cases)

**Validation**:

- `pnpm exec vitest run tests/integration/approval-atomicity.test.ts tests/integration/external-approval-repository.test.ts`
- With a disposable database: `GATEWAY_REQUIRE_POSTGRES_TESTS=true GATEWAY_POSTGRES_TEST_DSN='<dsn>' pnpm exec vitest run tests/integration/postgres-approval-delivery.test.ts`
- Confirm tests are RED before T007–T010 and identify the absent type/table/repository/UoW behavior each failure demands.

### Subtask T007: Define the External Approval Delivery Aggregate

**Purpose**: Provide one infrastructure-free domain model that both persistence backends use for state, correlation, and transition validation.

**Steps**:

1. Create `src/domain/external-approval.ts`; import WP01 provider/projection types where appropriate and do not import HTTP, Fastify, filesystem, SQLite, Postgres, or Drizzle modules.
2. Define closed literal sets and exported types for:
   - Delivery: `QUEUED | CLAIMED | RETRY_WAIT | DELIVERED | AMBIGUOUS | FAILED_TERMINAL`.
   - Decision: `PENDING | APPROVED | REJECTED | EXPIRED`.
   - Decision channel: `mobile | web | telegram | unknown`.
3. Define the delivery aggregate and create/claim/result/decision inputs for every field frozen in `data-model.md`: IDs, owner, provider, typed subject (`subjectType`, `subjectId`, `authorizationHash`), tool identity, projection version/JSON/hash, optional Nyx correlation/expiry/decision evidence, lease pair, attempts/backoff, sanitized error/status/check timestamps, and creation/update timestamps.
4. Add pure validation/transition helpers:
   - Enforce `provider=NYXID`, Mission 11 `subjectType=TX_INTENT`, exact non-empty identities, `subjectId=txIntentId=toolCallId`, lowercase SHA-256 subject/projection hashes, bounded canonical projection, non-negative attempts, ISO timestamps, and paired lease fields.
   - Enforce `DELIVERED` requires `nyxRequestId` plus external expiry; `AMBIGUOUS` cannot carry approved evidence.
   - Compute effective expiry with `min(local, external)` and treat approval at/after that boundary as expired.
   - Permit only monotonic lifecycle transitions and idempotent replay of the same terminal decision; reject conflicting terminal replay.
5. Keep aggregate errors stable and non-secret. Error messages may name invariant classes/field names but must not interpolate projection JSON, owner IDs, request IDs, URLs, or upstream error bodies.

**Files**:

- `src/domain/external-approval.ts` (new; aggregate, value types, pure invariants and transition helpers)
- `tests/integration/external-approval-repository.test.ts` (exercise aggregate behavior through public exports and repository inputs)

**Validation**:

- Run `pnpm exec vitest run tests/integration/external-approval-repository.test.ts`.
- Verify unknown states do not type-check, invalid records fail before SQL, and terminal state regression remains impossible.

### Subtask T008: Implement SQLite Repository and Expand-Only Migration

**Purpose**: Add durable SQLite storage and atomic compare-and-set operations without deleting or rewriting existing business records.

**Steps**:

1. Update `src/db/schema.ts`:
   - Add `approval_events.provider` as non-null `LOCAL | NYXID`, with compatibility default `LOCAL`.
   - Add `external_approval_deliveries` with every field, subject-binding check, FK, unique/index/check constraint in `data-model.md`.
   - Use delete-restrict FKs to both `approval_events.id` and `tx_intents.id`; add partial uniqueness for non-null `nyx_request_id`.
   - Register the table, inferred row types, table/column inventories, fresh SQLite/Postgres schema SQL, and secret-column scanning surface.
2. Update `src/db/migrate.ts` with a new explicit Mission 11 migration ID:
   - Add the provider column only when absent, backfilling existing rows to `LOCAL` without changing decisions/timestamps.
   - Create the delivery table and indexes idempotently; rerunning migration must be a no-op.
   - Keep the migration expand-only: no drop/rename/rebuild of approval, intent, audit, or dispatch data for this feature.
3. Create `src/db/repositories/external-approval-delivery-repository.ts` using existing normalization/date/hash conventions. Expose create/create-or-resolve, owner/approval lookup, bounded work listing, claim/reclaim, delivery success, retry, ambiguity, terminal failure, and conditional decision operations required by `data-model.md`.
4. Make `claimApprovalDelivery` one compare-and-set statement:
   - Claim only eligible `QUEUED`/due `RETRY_WAIT`, or stale `CLAIMED` rows whose lease expired.
   - Set both lease fields, increment `attempt_count` exactly once, and return a winner/contended/not-found result.
   - A stale claim with no durable request correlation is recovery work; never reset attempts or imply that a new create is safe.
5. Make every result method verify the caller's current lease owner and expected state. Clear the lease pair on delivered/retry/ambiguous/terminal outcomes; store only stable `last_error_code`, bounded HTTP status, and timestamps.
6. Update `src/db/client.ts` so `RepositoryBundle` and SQLite composition expose the gated delivery repository. Preserve the existing single-connection gate and avoid nested SQLite transactions.
7. Update `src/db/repositories/approval-event-repository.ts` so create input and SQLite row mapping persist the provider in the original insert. Provider is immutable after insertion; never insert a Nyx-bound approval as `LOCAL` and patch it afterward.

**Files**:

- `src/db/schema.ts` (modify; provider column, delivery table/types/SQL/inventory)
- `src/db/migrate.ts` (modify; idempotent expand-only SQLite migration)
- `src/db/repositories/external-approval-delivery-repository.ts` (new; interface plus SQLite implementation)
- `src/db/repositories/approval-event-repository.ts` (modify; persist immutable provider at approval creation)
- `src/db/client.ts` (modify; repository bundle composition)
- `tests/integration/external-approval-repository.test.ts` (complete SQLite acceptance coverage)

**Validation**:

- Run the SQLite focused tests twice against the same migrated fixture to prove migration and operation idempotency.
- Run `pnpm exec vitest run tests/integration/approval-atomicity.test.ts tests/integration/external-approval-repository.test.ts`.
- Inspect `PRAGMA foreign_key_check`, table indexes, check failures, and migrated legacy rows in assertions—not by manual-only verification.

### Subtask T009: Add PostgreSQL Repository and Migration Parity

**Purpose**: Give Postgres exactly the same persistence contract and cross-instance ownership semantics as SQLite.

**Steps**:

1. Add a new ordered migration entry in `src/db/migrate.ts` and its SQL statements in `src/db/schema.ts`; use the existing advisory-lock ledger flow and a new Mission 11 migration ID rather than editing the meaning of the v0.3 migration.
2. Use Postgres-compatible expand-only DDL:
   - `approval_events.provider` is non-null/default `LOCAL` after safe backfill.
   - Delivery subject columns, checks, FKs, partial unique request index, work index, and owner/status index match SQLite semantics.
   - Prefer canonical text projection storage unless an explicit mapper proves JSONB round-trips byte-for-byte for projection hashes.
3. Implement the Postgres delivery repository in `src/db/postgres-client.ts`, reusing domain validation and the shared repository interface. Add complete row alias mapping and expose it from atomic repositories and `RepositoryBundle`.
4. Implement claim/reclaim as one database arbitration operation, using conditional `UPDATE ... RETURNING` and locking/`SKIP LOCKED` where batching requires it. Never select a candidate and then update it in an unprotected second step.
5. Keep owner predicates and expected state/lease predicates on every mutation. Constraint names and result outcomes may be backend-specific internally, but public repository behavior must match SQLite.
6. Complete `tests/integration/postgres-approval-delivery.test.ts` with fresh migration, repeated migration, legacy-row backfill, two-instance race, stale reclaim, crash windows, unique correlation, ambiguity quarantine, and monotonic terminal-decision cases.

**Files**:

- `src/db/schema.ts` (modify; Postgres DDL and schema parity)
- `src/db/migrate.ts` (modify; ordered advisory-lock migration ledger entry)
- `src/db/postgres-client.ts` (modify; repository, mappings, bundle/UoW composition)
- `src/db/client.ts` (modify only shared bundle typing needed by both backends)
- `tests/integration/postgres-approval-delivery.test.ts` (complete real-Postgres parity suite)

**Validation**:

- `GATEWAY_REQUIRE_POSTGRES_TESTS=true GATEWAY_POSTGRES_TEST_DSN='<dsn>' pnpm exec vitest run tests/integration/postgres-approval-delivery.test.ts`
- Run two concurrent bundles repeatedly and assert one claim winner, one persisted attempt increment per winning claim, and no duplicate correlation.
- Compare normalized SQLite/Postgres rows and transition outcomes for identical fixtures.

### Subtask T010: Extend the UoW for Atomic Creation and External Decisions

**Purpose**: Make local authorization state and external delivery evidence one durable atomic gate while preserving current local-provider behavior.

**Steps**:

1. Update `src/db/unit-of-work.ts` to include the delivery repository in `AtomicTransactionRepositories` for SQLite and Postgres.
2. Extend the current create seam compatibly:
   - Preserve existing `createIntentWithApproval` callers and return fields.
   - Accept an optional external delivery input (or add a narrowly named compatible method) and return the delivery when `provider=NYXID`.
   - Insert intent, provider-bound approval, Nyx delivery, and intent/approval attachment in one transaction; local provider creates no delivery.
   - On idempotent reuse, load and verify the same provider, owner, approval, intent, tool identity, projection version/hash, and delivery rather than constructing a second row.
3. Add UoW boundaries for `delivery.inserted` and each external terminal transition stage so tests can crash after each write. A thrown boundary hook must roll back the whole transaction on both backends.
4. Add `applyExternalDecision` to validate owner-scoped durable correlation and atomically update:
   - External `APPROVED` -> approval `APPROVED` + intent `APPROVED` only before effective expiry.
   - External `REJECTED` -> approval `DENIED` + intent `DENIED`.
   - External/local deadline -> all three `EXPIRED`.
   - Unknown, uncorrelated, request/tool/owner mismatch, ambiguous delivery, or conflicting terminal replay -> no state change.
5. Preserve idempotent replay of the same terminal result and reject regression or a different terminal result. Update delivery, approval, and intent with conditional expected-state predicates inside one transaction.
6. Defend provider immutability in the UoW: local `decideApprovalAndIntent` can affect only `provider=LOCAL`; Nyx rows require verified `applyExternalDecision`. Existing migrated local approvals keep their behavior.
7. Finish failpoint and race assertions in `tests/integration/approval-atomicity.test.ts` and both repository suites. Include crash after each insert/transition, earlier-expiry races, concurrent duplicate decisions, and cross-owner attempts.
8. Refactor only after all focused tests are green; then run type/build/lint and broader integration regression. Do not alter dispatch claim or signer code in this WP.

**Files**:

- `src/db/unit-of-work.ts` (modify; optional delivery creation, external decision transition, failpoint boundaries)
- `src/db/client.ts` (modify; SQLite UoW/repository composition)
- `src/db/postgres-client.ts` (modify; Postgres atomic repository composition)
- `tests/integration/approval-atomicity.test.ts` (complete creation/decision rollback and concurrency coverage)
- `tests/integration/external-approval-repository.test.ts` (complete SQLite replay/expiry coverage)
- `tests/integration/postgres-approval-delivery.test.ts` (complete Postgres UoW/multi-instance coverage)

**Validation**:

- `pnpm exec vitest run tests/integration/approval-atomicity.test.ts tests/integration/external-approval-repository.test.ts`
- `GATEWAY_REQUIRE_POSTGRES_TESTS=true GATEWAY_POSTGRES_TEST_DSN='<dsn>' pnpm exec vitest run tests/integration/postgres-approval-delivery.test.ts`
- `pnpm typecheck && pnpm lint && pnpm build && pnpm test:integration`
- Verify failpoint tests assert persisted rows after reopening the database, not merely in-memory return values.

## Definition of Done

- [ ] T006 tests were observed RED for intended missing behavior before production implementation, then all became green.
- [ ] Existing approvals upgrade to `provider=LOCAL` with no status/timestamp/data loss; migrations are repeatable and expand-only.
- [ ] Every Mission 11 delivery persists one exact `TX_INTENT` subject and rejects subject/intent/tool-call/authorization-hash drift before local approval can advance.
- [ ] SQLite and Postgres enforce the same fields, uniqueness, checks, owner scoping, lease pairing, and sanitized evidence rules.
- [ ] Exactly one claimant wins concurrent work; stale leases are reclaimable in recovery mode without implying safe duplicate create.
- [ ] Intent + approval + optional delivery creation is all-or-nothing and idempotently resolves one logical aggregate.
- [ ] External decision + approval + intent transitions are all-or-nothing, monotonic, owner/correlation-bound, and expiry-aware.
- [ ] `LOCAL` approvals retain existing behavior; Nyx-bound rows cannot use the local decision path or mutate provider binding.
- [ ] Ambiguous, unknown, malformed, expired, mismatched, or cross-owner evidence never produces local approval.
- [ ] No secret-bearing columns, values, fixtures, logs, or raw provider payloads are introduced.
- [ ] Focused SQLite tests, mandatory real-Postgres tests, typecheck, lint, build, and integration regression pass.
- [ ] Changes stay inside the exact `owned_files` list.
- [ ] Exactly one English git-cz + Emoji implementation commit is created, for example `✨ feat(db): persist atomic external approval delivery`.
- [ ] No `git push` is performed.

## Risks

- **Cross-backend SQL drift**: Keep one repository contract/domain validator and run identical fixtures against SQLite and real Postgres.
- **Stale lease duplicate delivery**: Reclaimed uncertain work must recover by owner + exact subject-bound `tool_call_id` before WP04 may retry create.
- **Partial authorization transition**: Every delivery/approval/intent write stays inside one UoW transaction with failpoint rollback tests.
- **Provider downgrade**: Persist provider on creation/backfill and reject local decisions for `NYXID`, independent of current environment config.
- **Expiry race**: Compare normalized timestamps inside the transaction and let the earlier deadline win; approval at the boundary fails closed.
- **Sensitive persistence**: Store canonical public projection and stable error classes only; schema inventory and fixtures must remain secret-scan safe.
- **Parallel WP collision**: Do not edit WP03/WP04 adapters, workers, or service files; expose only the persistence APIs they will consume.

## Reviewer Guidance

Review schema, repository, and UoW behavior as one authorization boundary. Require evidence of RED-first tests, not only final green output. Compare SQLite and Postgres DDL and row mappers field-for-field; inspect every mutation for owner + expected-state/lease predicates and every migration for idempotent expand-only behavior.

Pay special attention to the crash window after external create but before correlation persistence: this WP must retain enough durable attempt/lease state for WP04 to recover, while never marking uncertainty approved. Confirm external approval is not trusted by request ID alone, effective expiry uses the earlier deadline, local decisions cannot touch Nyx-bound rows, and no raw projection/error/identity is interpolated into errors.

Confirm the final diff touches only `owned_files`, contains exactly one implementation commit, targets merge into `codex/11-nyxid-mobile-approval`, and has not been pushed.

## Implementation Command

```bash
spec-kitty agent action implement WP02 --agent codex
```

## Activity Log

- 2026-08-05T11:35:18Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-05T11:59:35Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Implementation complete: RED-first SQLite/Postgres atomic approval delivery persistence, focused/live/full gates pass; ready for review.
- 2026-08-05T12:07:29Z – reviewer-renata – shell_pid=82955 – Started review via action command
- 2026-08-05T12:17:38Z – user – shell_pid=82955 – Moved to planned
- 2026-08-05T12:34:39Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T13:03:48Z – codex:gpt-5.6-terra:node-norris:implementer – shell_pid=82955 – Ready for review: durable decision polling, lease fencing, atomic NYXID aggregate persistence, pg-mem/real Postgres parity; 997 tests and coverage gate pass
- 2026-08-05T13:04:15Z – codex:gpt-5.6:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-05T13:17:58Z – user – shell_pid=82955 – Moved to planned
- 2026-08-05T13:20:50Z – codex:gpt-5.6:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T13:56:59Z – codex:gpt-5.6:node-norris:implementer – shell_pid=82955 – Cycle 3 ready: canonical projection binding, strict cross-backend migrations/constraints, complete failpoint and terminal matrix; 1019 full tests, coverage gates, and isolated real Postgres 7/7 pass
- 2026-08-05T13:57:06Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T15:22:45Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T15:37:54Z – user – shell_pid=82955 – Moved to planned
- 2026-08-05T15:40:28Z – codex – shell_pid=82955 – Started implementation via action command
- 2026-08-05T16:01:33Z – codex – shell_pid=82955 – Cycle 3 blockers remediated in 01dba05: shared provider normalization, generated-ID idempotency resolution, immutable 0006/0007 Postgres convergence, SQLite ledger parity, two-client real-Postgres failpoints, and sensitive repository coverage above threshold.
- 2026-08-05T16:09:59Z – reviewer-renata – shell_pid=82955 – Started review via action command
- 2026-08-05T16:26:42Z – codex – shell_pid=82955 – Started implementation via action command
- 2026-08-05T16:29:48Z – codex – shell_pid=82955 – Cycle 4 test-evidence blockers closed in 113502f: direct distinct-ID projection-drift retries on SQLite/Postgres and complete omitted-provider LOCAL/MOBILE/NYXID Postgres matrix. Real Postgres 18/18; full 1030 tests and coverage pass.
- 2026-08-05T16:30:48Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T16:39:47Z – user – shell_pid=82955 – Independent cycle-5 review approved: canonical review-cycle-5.md; focused 54 passed, mandatory real Postgres 18/18, cycle-4 blockers closed.
- 2026-08-05T18:15:21Z – user – shell_pid=82955 – Reopened for WP05 send-path dependency remediation: add force-refresh decision claim that bypasses background backoff while preserving cross-instance leases.
- 2026-08-05T18:31:35Z – codex – shell_pid=82955 – Implementation remediation complete in b0f41ec and db08318; SQLite/Postgres send claims return atomic UPDATE RETURNING snapshots. Focused tests, build, lint, secret scan passed; independent reviewer approved.
- 2026-08-05T18:31:48Z – user – shell_pid=82955 – Independent reviewer approved the atomic UPDATE RETURNING fencing remediation; original release blocker closed.
- 2026-08-05T18:37:10Z – user – shell_pid=82955 – Reopened for WP04 reviewer P1 remediation: atomic dispatch claim now verifies current local/Nyx approval and effective expiry before any new tx_dispatch row.
- 2026-08-05T19:12:36Z – codex – shell_pid=82955 – Remediation commit 35bd623 passed implementation gates.
- 2026-08-05T19:12:46Z – user – shell_pid=82955 – Independent re-review approved trusted DB clock, projection integrity, CA expiry, and recovery semantics.
- 2026-08-05T21:07:00Z – user – shell_pid=82955 – Reopened for WP06 dependency: persisted approval readiness snapshot and real Postgres load evidence.
- 2026-08-05T21:23:39Z – codex – shell_pid=82955 – Durable readiness and real Postgres 1,000-row evidence completed in 2da34ef.
- 2026-08-05T21:23:51Z – user – shell_pid=82955 – Independent review approved persisted identifier-free counts and repeatable real-Postgres 1,000-row lease arbitration.
