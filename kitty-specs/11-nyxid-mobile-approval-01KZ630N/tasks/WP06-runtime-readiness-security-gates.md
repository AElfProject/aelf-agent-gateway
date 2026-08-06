---
work_package_id: WP06
title: Runtime Readiness Security and Operational Gates
dependencies:
- WP05
requirement_refs:
- FR-002
- FR-003
- FR-004
- FR-019
- FR-020
- FR-021
- FR-022
- FR-024
- NFR-001
- NFR-003
- NFR-004
- NFR-005
- NFR-006
- NFR-008
- NFR-010
- NFR-011
- NFR-012
- C-003
- C-007
- C-010
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T027
- T028
- T029
- T030
- T031
- T032
agent: "codex"
history: []
agent_profile: node-norris
authoritative_surface: src/
create_intent:
- scripts/nyxid-approval-doctor.ts
- tests/ops/nyxid-approval-doctor.test.ts
- tests/security/nyxid-approval-boundary.test.ts
execution_mode: code_change
owned_files:
- src/app.ts
- src/config/env.ts
- src/domain/secret-redaction.ts
- src/services/operator-readiness-service.ts
- src/services/audit-service.ts
- src/plugins/metrics.ts
- src/routes/admin.ts
- src/schemas/admin.ts
- package.json
- .env.example
- scripts/nyxid-approval-doctor.ts
- scripts/secret-scan.ts
- scripts/release-gate.ts
- tests/contract/nyxid-catalog.test.ts
- tests/contract/operator-readiness-openapi.test.ts
- tests/integration/operator-readiness.test.ts
- tests/integration/runtime-composition.test.ts
- tests/ops/nyxid-approval-doctor.test.ts
- tests/ops/release-gate.test.ts
- tests/security/redaction.test.ts
- tests/security/nyxid-approval-boundary.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# WP06 Runtime Readiness Security and Operational Gates

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Complete the runtime composition, readiness, observability, audit/redaction, doctor, architecture, and release gates that make NyxID approval safe to operate. The result must fail closed for writes while preserving read-only availability, expose no identifiers in readiness or metrics, and leave one reviewable implementation commit for an independent reviewer.

## Context

WP01-WP05 are prerequisites and own provider contracts, persistence, Nyx session/client behavior, delivery/recovery, and prepare/send enforcement. Consume those boundaries; do not duplicate them or edit their files. If an upstream interface is missing, stop and return the exact dependency gap instead of making an out-of-ownership change.

NyxID is a human decision channel only. It must never enter signer composition or receive wallet secrets, signer inputs, raw provider payloads, or signed bytes. Existing governed write flow remains `prepare -> human approval -> send`, and send remains `{prepareId}` only.

Use these terms consistently:

- **Read-only doctor**: performs diagnostics only; it does not refresh/rotate tokens, create/decide approvals, repair data, acquire work leases, run migrations, or write Gateway/profile state.
- **Identifier-free readiness/metrics**: no owner, user, approval, prepare, request, device, wallet/address, URL, memo, token, or raw error value appears in payloads, metric labels, or metric samples.
- **Exact catalog denial**: the agent-facing catalog remains the frozen 65-operation set and exposes no Nyx management, token, approval-decision, or generic tool operation.
- **Architecture denial**: forbidden dependency directions fail tests; signer and transaction worker modules cannot import Nyx, approval-session, delivery-worker, token, or profile modules.

Apply ATDD/TDD red-first to every subtask. Add or tighten an observable-contract test, run it and confirm it fails for the intended missing behavior, then make the smallest production change, rerun to green, and refactor without weakening assertions. Preserve existing test setup and edge-case coverage; never delete or skip a test to obtain green.

Stay within `owned_files` exactly. Preserve unrelated work already present in the repository. Do not commit until all WP06 gates pass; then create exactly one implementation commit and do not push.

## Work Package Tasks

### Subtask T027: Compose runtime configuration and worker lifecycle

**Purpose**

Wire the validated approval runtime into Fastify startup and shutdown so Nyx mode starts one bounded delivery/decision worker, local mode does not start Nyx work, startup errors fail closed, and shutdown drains/stops the worker without leaking timers or handles.

**Steps**

1. In `tests/integration/runtime-composition.test.ts`, first add RED cases for default `nyxid`, explicit `local`, invalid provider/config, dependency startup failure, one worker start, reverse-order shutdown, and repeated close/idempotent cleanup.
2. Run `pnpm vitest run tests/integration/runtime-composition.test.ts` and record that the new contract fails before production edits.
3. In `src/config/env.ts`, validate the complete Mission 11 configuration contract: provider, base URL/profile selector, Push requirement, timeout, poll interval, batch size, recovery page limit, circuit threshold, and circuit-open duration with the bounds from `plan.md`.
4. Reject access, refresh, device token values or profile file contents as environment inputs; keep `GATEWAY_APPROVAL_PROVIDER=nyxid` as the default and reject unknown values at startup.
5. In `.env.example`, document only safe selectors and bounded tuning values with placeholders; include explicit `local` fallback guidance but no real profile path contents, tokens, IDs, URLs with credentials, or wallet data.
6. In `src/app.ts`, compose WP01-WP05 ports through their public interfaces, start the approval worker only after migrations/repositories are ready, and register the worker state with readiness.
7. Ensure startup failure closes resources already opened, and Fastify close stops polling, waits for in-flight bounded work, clears timers/listeners, then closes repositories; make start/stop safe when called once or redundantly.
8. Keep read routes and basic health available when Nyx readiness degrades after startup; degradation must block write readiness, not crash or silently switch to local.

**Files**

- Modify `tests/integration/runtime-composition.test.ts` (focused lifecycle ATDD, approximately 120-180 lines).
- Modify `src/config/env.ts`, `.env.example`, and `src/app.ts` (validation and composition only; no Nyx protocol logic).

**Validation**

- `pnpm vitest run tests/integration/runtime-composition.test.ts`
- `pnpm build`
- `pnpm lint`
- Verify the test process exits cleanly with no open worker timer, listener, HTTP handle, or database handle.

### Subtask T028: Publish identifier-free readiness and bounded metrics

**Purpose**

Expose actionable provider/session/Push/worker/poller/queue health while ensuring degraded Nyx approval never disables health, docs, catalog, or other read-only operations and observability never becomes an identifier side channel.

**Steps**

1. In `tests/integration/operator-readiness.test.ts`, add RED scenarios for ready Nyx, missing/unsafe session, owner mismatch, Push disabled/no device, worker stopped, poller stale, provider outage, queued/retry/ambiguous counts, and healthy `local` mode.
2. In `tests/contract/operator-readiness-openapi.test.ts`, first pin the public/admin schema, optionality, stable enum/status codes, bounded count fields, and explicit absence of every forbidden identifier or raw error field.
3. Run both tests and confirm they fail for the intended missing readiness contract before changing implementation.
4. In `src/services/operator-readiness-service.ts`, aggregate sanitized capabilities from WP03-WP05 without reading token files directly; report provider, session, owner-match boolean/status, Push/device readiness, delivery worker, poller, queued/retry/ambiguous counts, and last-success age/status.
5. Derive write readiness separately from service liveness. Missing projector coverage, session/Push, stopped worker/poller, ambiguity, or unverifiable Nyx state must mark writes not ready while read-only capability remains ready.
6. In `src/schemas/admin.ts` and `src/routes/admin.ts`, expose only the bounded readiness schema and stable remediation/error codes with the existing Trace ID envelope; do not return profile paths, upstream URLs, subjects, claims, IDs, timestamps precise enough to identify a decision, or raw upstream text.
7. In `src/plugins/metrics.ts`, add the planned metrics: `approval_delivery_attempt_total{outcome}`, `approval_decision_sync_total{status}`, `approval_ambiguous_total`, `approval_session_refresh_total{outcome}`, `approval_provider_error_total{class}`, and `approval_decision_propagation_ms`.
8. Use closed, low-cardinality label enums only. Add test assertions that attempts to register dynamic labels or forbidden values are rejected/sanitized and no metric sample contains identifiers.

**Files**

- Modify `tests/integration/operator-readiness.test.ts` and `tests/contract/operator-readiness-openapi.test.ts`.
- Modify `src/services/operator-readiness-service.ts`, `src/plugins/metrics.ts`, `src/routes/admin.ts`, and `src/schemas/admin.ts`.

**Validation**

- `pnpm vitest run tests/integration/operator-readiness.test.ts tests/contract/operator-readiness-openapi.test.ts`
- `pnpm build && pnpm lint`
- Capture readiness and metrics fixtures in tests and scan them for all forbidden identifier/secret classes.

### Subtask T029: Implement the strictly read-only NyxID approval doctor

**Purpose**

Provide an operator command that diagnoses configuration, profile safety, current-session reachability, owner verification, Push/device capability, worker/poller state, operation coverage, and ambiguity without causing any local or remote mutation.

**Steps**

1. In `tests/ops/nyxid-approval-doctor.test.ts`, add RED tests using filesystem, HTTP, repository, and clock fakes that fail if the doctor writes files/DB, refreshes tokens, creates/decides approvals, claims leases, starts workers, or calls any non-read endpoint.
2. Pin deterministic human and JSON output modes, stable check codes, severity, remediation, aggregate exit status, timeout behavior, and redaction for success, degraded, and unreachable states.
3. Run `pnpm vitest run tests/ops/nyxid-approval-doctor.test.ts` and confirm the failure proves missing behavior rather than a broken fixture.
4. In `scripts/nyxid-approval-doctor.ts`, reuse configuration/readiness/session probe ports in an explicitly non-mutating mode; allow only bounded reads such as profile metadata, authenticated current user, notification settings (including `push_device_count`), worker/poller snapshots, catalog coverage, and ambiguity count. Do not call the existing device-list endpoint; device identifiers and tokens remain outside the Gateway.
5. Never call `/api/v1/auth/refresh`, approval create/decide, migration, repair, lease claim, or state-transition methods. For an expired access token, report re-login/refresh-required remediation without rotating the token pair.
6. Make the command safe during Nyx outage: bound each network call, classify failures using stable codes, print the existing Trace ID, and continue independent checks where safe.
7. Ensure output contains no tokens, Authorization header, profile file content, owner/device/request/approval/prepare identifiers, wallet address, query string, raw error/body, or high-cardinality timestamp.
8. Add or preserve the `package.json` command for the doctor without changing unrelated package scripts.

**Files**

- Modify `tests/ops/nyxid-approval-doctor.test.ts` first.
- Create or modify `scripts/nyxid-approval-doctor.ts`; modify only the relevant doctor script entry in `package.json`.

**Validation**

- `pnpm vitest run tests/ops/nyxid-approval-doctor.test.ts`
- Run the doctor against a deterministic fake Nyx endpoint and compare stdout/stderr snapshots.
- Assert filesystem and database snapshots are byte-for-byte unchanged and the fake server saw only allowlisted GET requests.

### Subtask T030: Enforce audit, redaction, and repository secret scans

**Purpose**

Make operator correlation useful while preventing Nyx/session/wallet material from entering outbound requests, persistence, API, logs, audit, metrics, fixtures, documentation, or scan output.

**Steps**

1. In `tests/security/redaction.test.ts`, add RED table-driven and recursive cases for access/refresh/device tokens, Authorization headers, JWTs, profile contents, private keys, mnemonic/keystore/password/manager keys, verification/guardian proof/signature, signed transactions, memo/content, raw bodies, provider payloads/snapshots, arbitrary params, and nested/case/format variants.
2. In `tests/security/nyxid-approval-boundary.test.ts`, add RED captured-surface cases spanning outbound Nyx HTTP, DB-shaped rows, API/error envelopes, logs, audits, metrics, fixtures, and generated doctor/release output.
3. Run both tests and verify each new assertion is RED before implementation.
4. In `src/domain/secret-redaction.ts`, keep detection pure and deterministic; use bounded recursion/collection handling, redact values rather than leaking matches, and return stable classes suitable for errors and scans.
5. In `src/services/audit-service.ts`, record provider, local/external approval correlation, decision channel/status, event time, and Trace ID as required by FR-022, but never raw Nyx bodies, projection arguments, user/session/device metadata, token claims, wallet secrets, or unbounded errors.
6. Apply a final redaction/detection guard before audit serialization. A detected forbidden value must fail closed or be replaced by a stable redaction marker according to the existing audit contract; it must never be silently emitted.
7. In `scripts/secret-scan.ts`, scan tracked source/docs/fixtures plus captured/generated artifacts using stable findings, bounded file sizes, binary exclusions, placeholder allowlisting, and a non-zero exit code for real findings.
8. Ensure the scanner does not print the matched secret itself and does not treat redaction placeholders or synthetic test markers as production secrets unless the fixture explicitly expects a finding.

**Files**

- Modify `tests/security/redaction.test.ts` and `tests/security/nyxid-approval-boundary.test.ts` first.
- Modify `src/domain/secret-redaction.ts`, `src/services/audit-service.ts`, and `scripts/secret-scan.ts`.

**Validation**

- `pnpm vitest run tests/security/redaction.test.ts tests/security/nyxid-approval-boundary.test.ts`
- Run the `package.json` secret-scan script against the repository and deterministic positive/negative fixtures.
- Confirm finding output contains path, rule, and location only—not matched secret text.

### Subtask T031: Lock the exact catalog and architectural denials

**Purpose**

Prove that Mission 11 adds internal orchestration only: the exact existing 65-operation agent catalog is unchanged, and Nyx/session/delivery concerns cannot cross into signer or transaction-worker boundaries.

**Steps**

1. In `tests/contract/nyxid-catalog.test.ts`, write the RED contract before any supporting changes: compare the generated catalog against a literal, sorted frozen list copied from the pre-mission canonical catalog, assert count `65`, exact IDs, uniqueness, schemas, and no additions/removals.
2. Explicitly deny operation IDs or schemas that expose Nyx session/profile/token/refresh, approval create/list/get/status/decide, device management, external request IDs, generic tool arguments, or mutable send approval fields.
3. Assert every existing governed prepare operation resolves through provider/projector coverage and every send schema remains exactly `{prepareId}` with `additionalProperties: false`; missing coverage must make write readiness fail, never reduce the catalog.
4. In `tests/security/nyxid-approval-boundary.test.ts`, add static dependency-denial assertions using normalized parsed imports rather than brittle substring matching.
5. Deny signer and transaction-worker modules importing `nyxid-approval-*`, approval provider/coordinator/delivery/worker, profile/token, Fastify, or admin readiness modules.
6. Deny domain projector/state modules importing Fastify, filesystem, HTTP, database clients, adapters, or workers; deny Nyx HTTP/session adapters importing wallet, signer, intent repository internals, or transaction dispatch code.
7. Assert `src/app.ts` is the composition root and cross-boundary calls use WP01-WP05 public ports. Do not move business logic into `src/app.ts`, routes, metrics, or the doctor to make tests pass.
8. Run the focused contract/security tests and confirm the denial assertions fail on controlled forbidden fixtures or dependency injection before they pass on the repository graph.

**Files**

- Create or modify `tests/contract/nyxid-catalog.test.ts`.
- Modify `tests/security/nyxid-approval-boundary.test.ts`; production fixes are limited to other WP06-owned files.

**Validation**

- `pnpm vitest run tests/contract/nyxid-catalog.test.ts tests/security/nyxid-approval-boundary.test.ts`
- Verify the expected operation list is literal and independent of the actual catalog generator.
- Deliberately inject one forbidden import through a test fixture/mocked graph and prove the architecture test detects it.

### Subtask T032: Build full coverage, Postgres, load, and release gates

**Purpose**

Provide one deterministic release command that fails closed unless build, lint, full tests, strict coverage, real Postgres, bounded-load, catalog, architecture, security, dependency, and documentation synchronization gates all succeed.

**Steps**

1. In `tests/ops/release-gate.test.ts`, first add RED tests for stage ordering, command failure propagation, signal/timeout handling, missing prerequisites, sanitized output, no silent skips, and a final machine-readable pass/fail summary.
2. Test the gate through an injected command runner and controlled environment; never invoke real network, Postgres, or destructive commands from the unit test.
3. Run `pnpm vitest run tests/ops/release-gate.test.ts` and confirm the new orchestration contract is RED before implementing it.
4. In `scripts/release-gate.ts`, run stages in fail-fast dependency order: build, lint, full Vitest, contract/provider-contract/security/ops suites, coverage, exact catalog/architecture, real Postgres, 1,000-pending-row bounded-load smoke, docs/OpenAPI sync, dependency audit, and secret scan.
5. Require explicit real-Postgres configuration for the release gate and reject SQLite substitutes or missing credentials with safe remediation; consume the WP02/WP04 Postgres suites without modifying their files.
6. Parse coverage artifacts and enforce global minimum `85%` lines/`80%` branches plus `95%` lines/`90%` branches for approval provider, session, redaction, and delivery modules. Missing files or empty coverage must fail, not count as 100%.
7. Make the load stage prove 1,000 pending rows use bounded batches/concurrency, leases, backoff/circuit behavior, no tight loop, and no duplicate/unauthorized effect; use the existing WP04 integration surface rather than adding an alternate worker.
8. Keep command arguments fixed and shell-safe, redact environment/output before reporting, preserve child exit codes, terminate children on abort, and emit stage durations without IDs or secrets.
9. In `package.json`, add focused scripts for doctor, secret scan, strict approval coverage, real Postgres approval tests, load smoke, and the aggregate release gate while preserving existing script names used by earlier WPs.
10. Run the aggregate gate in the configured release environment. Record any pre-existing unrelated failure separately; no required stage may be marked passed or skipped without evidence.

**Files**

- Modify `tests/ops/release-gate.test.ts` first.
- Create or modify `scripts/release-gate.ts`; modify only relevant scripts in `package.json`.

**Validation**

- `pnpm vitest run tests/ops/release-gate.test.ts`
- `pnpm build && pnpm lint && pnpm test`
- Run the new strict coverage, real-Postgres, load-smoke, dependency-audit, secret-scan, and aggregate release scripts from `package.json`.
- Confirm the release command exits non-zero when any required command is absent, skipped, timed out, below threshold, or red.

## Definition of Done

- [ ] T027-T032 each have an observed RED test before production edits and all focused tests finish GREEN without weakened or deleted assertions.
- [ ] Configuration defaults to NyxID, validates every documented bound, rejects unknown providers, and never accepts secret values through env.
- [ ] App lifecycle starts exactly one bounded approval worker in Nyx mode, none in local mode, and shuts down without leaked resources.
- [ ] Readiness distinguishes liveness/read availability from write readiness and reports all required sanitized components and counts.
- [ ] Metrics use only closed low-cardinality labels and contain no owner, approval, prepare, request, device, wallet, URL, memo, token, or raw error identifiers.
- [ ] Doctor is provably read-only, bounded, deterministic, actionable, and redacted across healthy and failure scenarios.
- [ ] Audit provides FR-022 correlation with Trace ID while all forbidden secrets/raw payloads remain absent.
- [ ] Secret scan reports zero real findings across source, tests, fixtures, API, DB-shaped evidence, logs, audit, metrics, scripts, and docs.
- [ ] Exact catalog remains the literal 65-operation set; no Nyx management/token/approval/generic operation is agent-facing.
- [ ] Architecture denials protect domain, adapter, worker, signer, route, and composition boundaries with no circular or direct-internal coupling.
- [ ] Global and sensitive-module coverage thresholds pass; real Postgres, multi-instance, 1,000-row load, dependency, docs sync, and full regression gates pass without silent skips.
- [ ] Existing exactly-once, crash-stage, owner-isolation, deny/expiry/outage/ambiguity, and zero signer/broadcaster negative paths remain green.
- [ ] Only files in `owned_files` changed, and every changed file maps to T027-T032.
- [ ] Exactly one English git-cz implementation commit with Emoji is created, for example `✨ feat(approval): add runtime readiness and release gates`.
- [ ] No push is performed. Completed changes are prepared to merge into `codex/11-nyxid-mobile-approval`.
- [ ] The implementation is handed to a different reviewer/agent through the Spec Kitty review workflow; `reviewer-renata` implementation ownership does not permit self-approval.

## Risks

- Readiness can accidentally report healthy from cached session or worker state. Mitigate with bounded freshness, explicit unknown/degraded states, and clock-controlled tests.
- Metrics or remediation text can leak high-cardinality identifiers even when tokens are redacted. Mitigate with closed enums and whole-payload negative scans.
- A doctor probe can mutate through implicit token refresh or worker startup. Mitigate with a dedicated non-mutating probe contract and fake-server method assertions.
- Static architecture tests can pass for the wrong reason or become path-fragile. Mitigate by parsing normalized imports, testing a known forbidden graph, and asserting the scanned file set is non-empty.
- Coverage and release orchestration can silently skip missing tools, Postgres, or empty reports. Mitigate by treating every absent prerequisite/artifact as a hard failure with safe remediation.
- Load checks can become timing-flaky. Mitigate with deterministic clocks/fakes for unit orchestration and bounded, generously timed real-Postgres acceptance.
- WP05 interfaces may drift while this WP starts. Mitigate by consuming public ports only and returning an explicit dependency gap rather than editing files owned by WP01-WP05.

## Reviewer Guidance

Review intent before implementation details. Reconstruct behavior from WP06 tests alone, then compare it with FR-020/021/022/024, NFR-001/003-006/008/010-012, the frozen adapter contract, and the release matrix.

Prioritize findings in this order: unauthorized signing or fallback, secret/identifier disclosure, worker lifecycle/resource leaks, false-ready states, mutable doctor behavior, catalog/architecture drift, silent gate skips, and test assertions that pass for the wrong reason. Verify every changed file is in `owned_files`, no signer or non-WP06 module was edited, and the single commit contains no unrelated cleanup.

The implementer must not self-approve merely because the assigned profile/role is `reviewer-renata`/`reviewer`. Handoff requires an independent reviewer to run the focused suites plus the aggregate release gate, inspect sanitized failure output, and approve or reject through the normal Spec Kitty review surface.

## Implementation Command

```bash
spec-kitty agent action implement WP06 --agent codex
```

Run from the repository root on the assigned WP workspace. Create one implementation commit after all gates pass; do not push.

## Activity Log

- 2026-08-05T19:59:20Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-05T20:53:29Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Ready for review: runtime composition, identifier-free readiness/metrics, read-only doctor, redaction/audit, exact 65 catalog, architecture denials, strict coverage, real Postgres, 1,000-row load, and 20-stage release gate passed. Reviewer should note upstream repository lacks persisted ambiguous/count diagnostics and WP04 recoveryPages caps at 10 while Mission 11 env allows 20.
- 2026-08-05T21:06:47Z – user – shell_pid=82955 – Independent review found three release blockers and four runtime evidence gaps.
- 2026-08-05T21:08:43Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T21:44:06Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Review remediation complete: durable readiness snapshot, tracked-file secret scan, GET-only doctor, runtime telemetry/audit, exact projector coverage, and full 20-stage release gate passed.
- 2026-08-05T21:56:12Z – user – shell_pid=82955 – Cycle 2 review found whole-file secret scan exemptions and swallowed audit persistence failures.
- 2026-08-05T21:57:06Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T22:18:55Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Cycle-2 remediation committed as e068410; full, coverage, build, lint, release-unit, and secret-scan gates pass.
- 2026-08-05T22:20:14Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T22:25:08Z – user – shell_pid=82955 – Review passed: e068410 closes tracked-test and oversized-text secret-scan gaps, fails audit refresh closed before dispatch, and audits reread persisted decision evidence; focused tests, build, and lint passed.
- 2026-08-05T22:46:22Z – user – shell_pid=82955 – Production live probe found doctor cannot authenticate JWT or trusted-header Gateway; remediate proxy transport and real auth tests.
- 2026-08-05T22:46:49Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T23:15:51Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Production doctor remediation committed as eafba56; exact proxy auth/path tests and all 20 release stages pass, including real Postgres.
- 2026-08-05T23:19:44Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-05T23:23:05Z – user – shell_pid=82955 – Review passed: eafba56 closes the doctor production blocker with exact fail-closed edge URL validation, proxy path preservation, target-edge bearer separation, real Fastify auth-boundary tests, redacted output, and green focused/full regression gates.
- 2026-08-05T23:51:27Z – user – shell_pid=82955 – Live acceptance found missing external delivery projection wiring
- 2026-08-05T23:51:54Z – codex – shell_pid=82955 – Started implementation via action command
- 2026-08-05T23:59:02Z – codex – shell_pid=82955 – Live remediation 200223e: production approval route now projects persisted Nyx delivery state; focused/full/build/lint/secret scan green; deletion test confirmed
- 2026-08-05T23:59:17Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-06T00:00:18Z – codex – shell_pid=82955 – Started review via action command
- 2026-08-06T00:04:01Z – user – shell_pid=82955 – Review passed: cycle-5 confirms production buildApp wires externalApprovalDeliveryRepository into ApprovalService; the black-box runtime regression fails under wiring deletion and passes after restoration; focused, build, lint, full suite, and secret scan are green; no API/auth/security or stale approvalUrl regressions.
