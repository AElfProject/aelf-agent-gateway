---
work_package_id: WP05
title: Prepare Approval and Send Enforcement
dependencies:
- WP04
requirement_refs:
- FR-001
- FR-005
- FR-015
- FR-016
- FR-017
- FR-018
- FR-019
- FR-023
- FR-027
- NFR-001
- NFR-002
- NFR-006
- NFR-008
- NFR-009
- C-002
- C-007
- C-008
- C-011
tracker_refs: []
planning_base_branch: codex/11-nyxid-mobile-approval
merge_target_branch: codex/11-nyxid-mobile-approval
branch_strategy: Planning artifacts for this mission were generated on codex/11-nyxid-mobile-approval. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/11-nyxid-mobile-approval unless the human explicitly redirects the landing branch.
subtasks:
- T021
- T022
- T023
- T024
- T025
- T026
agent: "codex:gpt-5:node-norris:implementer"
history: []
agent_profile: node-norris
authoritative_surface: src/services/
create_intent: []
execution_mode: code_change
owned_files:
- src/services/approval-service.ts
- src/services/dispatch-service.ts
- src/services/domain-intent-service.ts
- src/services/transfer-service.ts
- src/services/contract-write-service.ts
- src/services/ca-operation-service.ts
- src/services/awaken-write-service.ts
- src/services/dao-write-service.ts
- src/services/nft-write-service.ts
- src/routes/approvals.ts
- src/schemas/approval.ts
- tests/contract/openapi.test.ts
- tests/integration/approval-ui.test.ts
- tests/integration/transfer-prepare-send.test.ts
- tests/integration/contract-write-prepare-send.test.ts
- tests/integration/ca-operation-prepare-send.test.ts
- tests/integration/awaken-prepare-send.test.ts
- tests/integration/dao-prepare-send.test.ts
- tests/integration/nft-prepare-send.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# Work Package Prompt: WP05 – Prepare Approval and Send Enforcement

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Enforce immutable approval-provider binding from every governed prepare through local decision handling and send authorization. Nyx-bound sends must refresh the exact external decision before any durable dispatch claim, while explicit local mode, existing send payloads, and exactly-once signer/dispatch behavior remain compatible.

## Context

WP05 starts after WP04. Treat the provider contracts and projection registry from WP01, persistence/UoW operations from WP02, Nyx session/client from WP03, and approval coordinator/delivery worker from WP04 as reviewed, read-only dependencies. Do not duplicate or modify those surfaces; report a dependency gap if their public contracts cannot support this package.

The persisted provider on the approval row is authoritative for an existing operation. Runtime configuration selects only newly prepared approvals. `NYXID` never silently falls back to `LOCAL`, and changing configuration must not reinterpret an already bound row.

All six governed write families share the same invariants: transfer, contract write, CA operation, Awaken, DAO, and NFT. Existing domain feature flags, policy checks, immutable payload hashes, owner scoping, idempotency behavior, signer isolation, and exactly-once dispatch remain authoritative.

Use ATDD/TDD red-first for every subtask. Add the smallest behavior-level test at a stable route or service entry point, run it, and confirm the intended assertion or missing-behavior failure before production edits. A fixture error, unrelated type error, or missing environment is not acceptable RED evidence. Make the minimum change to pass, refactor only while green, and rerun the focused suite.

Edit only the 19 `owned_files` in frontmatter. In particular, do not edit `src/app.ts`, database schema/UoW/repositories, WP04 coordinator/worker, Nyx adapters, provider/domain contracts, signer worker, metrics, audit, documentation, or catalog files. Finish with exactly one implementation commit containing only WP05-owned files. Do not push.

### Subtask T021: Bind the persisted provider through every prepare family

**Purpose**: Ensure every governed prepare chooses the configured provider once, verifies the owner for Nyx mode, and atomically requests the matching approval/delivery behavior without family-specific bypasses.

**Steps**:

1. Add RED prepare assertions first in `tests/integration/transfer-prepare-send.test.ts`; then add equivalent family cases in the contract, CA, Awaken, DAO, and NFT integration files owned by this WP.
2. For `NYXID`, assert each successful prepare returns the existing identifiers and persists one immutable provider-bound approval plus its queued external delivery through the WP02/WP04 contract.
3. Assert the external delivery uses the same owner, approval, typed subject, intent, operation, authorization/payload hash, expiry, and exact `subjectId=prepareId` for current `TX_INTENT`; a profile/caller owner mismatch fails before external creation and before any signer or broadcaster call.
4. For `LOCAL`, assert prepare creates the existing local approval behavior and no external delivery. Runtime provider changes after creation must not alter that binding.
5. Implement the common binding path in `src/services/domain-intent-service.ts`, calling the dependency-provided coordinator/UoW boundary rather than copying provider logic into each family.
6. Route `src/services/transfer-service.ts`, `src/services/contract-write-service.ts`, `src/services/ca-operation-service.ts`, `src/services/awaken-write-service.ts`, `src/services/dao-write-service.ts`, and `src/services/nft-write-service.ts` through that common path wherever they currently create governed intents.
7. Preserve each family's schema, policy, fee/quote, CA authorization, feature flag, and idempotency ordering. Provider work begins only after existing input/policy checks needed to form immutable intent evidence.
8. Run the six prepare/send integration files in RED before production changes, then rerun them green after the shared binding is complete.

**Files**: Modify `src/services/domain-intent-service.ts`, the six family service files, and the six matching `tests/integration/*-prepare-send.test.ts` files. Do not add files.

**Validation**: Every family produces one correctly bound approval; Nyx rows have one matching delivery, local rows have none, owner mismatch fails closed, and retrying an existing prepare does not create a second logical approval or delivery.

### Subtask T022: Add compatibility-safe optional approval response fields

**Purpose**: Expose sanitized provider progress to existing approval clients without changing any existing required response field or leaking external/session identifiers.

**Steps**:

1. Add RED contract cases in `tests/contract/openapi.test.ts` for optional `provider`, `deliveryStatus`, `externalExpiresAt`, and `approvalUrl` fields on approval responses.
2. Add route-level RED cases in `tests/integration/approval-ui.test.ts` for a local row, Nyx pending/delivered rows, and Nyx terminal decisions.
3. Extend `src/schemas/approval.ts` with optional fields only. Keep every existing required field, enum, status, path, operation ID, and error envelope compatible.
4. Extend owner-scoped reads in `src/services/approval-service.ts` to obtain public delivery state from the dependency repository/coordinator contract; never accept provider or external fields from request input.
5. Map the safe response in `src/routes/approvals.ts`. Omit unavailable values rather than synthesizing them, and ensure `approvalUrl` is a fixed safe console/history URL with no bearer token, one-time secret, owner ID, or Nyx request ID.
6. Explicitly exclude `nyxRequestId`, profile subject, token claims/expiry, device metadata, raw Nyx responses, canonical arguments, and internal error text from schemas and response serialization.
7. Run `pnpm exec vitest run tests/contract/openapi.test.ts tests/integration/approval-ui.test.ts` in RED, implement, and rerun green.
8. Replace the transfer-shaped fallback in `ApprovalService` with the WP01 closed projector registry. Local/API and Nyx approval reads must expose the same operation-specific evidence for all 16 governed operations; unknown operations fail closed with a stable safe error.
9. Add RED fixtures for Awaken, DAO and every NFT operation family proving their summaries cannot be serialized as transfer DTOs and contain no raw domain/provider payload.

**Files**: Modify `src/schemas/approval.ts`, `src/services/approval-service.ts`, `src/routes/approvals.ts`, `tests/contract/openapi.test.ts`, and `tests/integration/approval-ui.test.ts`.

**Validation**: Old response fixtures still validate; new fields are optional and sanitized; owner scoping is preserved; forbidden external/session data is absent from JSON and rendered HTML.

### Subtask T023: Block local decisions for Nyx-bound approvals

**Purpose**: Prevent JSON or HTML local approval routes from becoming an authorization downgrade for approvals managed by NyxID.

**Steps**:

1. Add RED cases in `tests/integration/approval-ui.test.ts` for both JSON decision submission and the local HTML form against a persisted `NYXID` approval.
2. Assert both paths return the existing Gateway error envelope with HTTP `409`, code `APPROVAL_EXTERNALLY_MANAGED`, and a Trace ID, without exposing the external request or owner identity.
3. Assert no approval/intent/delivery transition occurs, and no signer, broadcaster, dispatch claim, or local decision callback is invoked.
4. Add provider-aware decision enforcement in `src/services/approval-service.ts` using the persisted approval provider, never the current environment setting or a request field.
5. Keep `src/routes/approvals.ts` thin: both JSON and HTML flows call the same service guard and map the stable error consistently.
6. Add positive regression cases proving a persisted `LOCAL` approval can still use the existing local decision flow even when the current default is NyxID.
7. Add the inverse switch case: a persisted Nyx approval remains externally managed after the runtime default changes to local.
8. Run `pnpm exec vitest run tests/integration/approval-ui.test.ts` in RED, implement, and rerun green.

**Files**: Modify `src/services/approval-service.ts`, `src/routes/approvals.ts`, and `tests/integration/approval-ui.test.ts`.

**Validation**: Nyx-bound rows cannot transition through either local surface under any current provider setting; local-bound rows retain the prior human decision behavior.

### Subtask T024: Refresh the exact Nyx decision before dispatch claim

**Purpose**: Make send-time authorization depend on current, exact, owner-bound Nyx evidence before the durable exactly-once claim is created.

**Steps**:

1. Add a RED ordering test in `tests/integration/transfer-prepare-send.test.ts` with event-recording fakes for human-detail decision refresh, local terminal transition/reload, dispatch claim, signer, and broadcaster.
2. Assert every Nyx-bound send performs one bounded refresh for its persisted `nyxRequestId` and context before any `tx_dispatches` claim, even when a background poll previously observed approval.
3. In `src/services/dispatch-service.ts`, load the owner-scoped immutable context, dispatch by persisted provider, call the WP04 coordinator's decision refresh for Nyx, then reload durable approval/delivery/intent state before claim.
4. Require exact owner, approval, subject type/ID/authorization hash, `prepareId`, operation, payload/projection binding, effective expiry, external correlation, and monotonic local `APPROVED` state before continuing.
5. Keep `pending`, rejected, expired, timeout, 401, malformed/unknown status, owner mismatch, request mismatch, circuit-open, missing correlation, and `AMBIGUOUS` fail closed with the stable approval error and Trace ID.
6. Assert every negative case has zero dispatch-claim, signer, journal, submit, and broadcaster calls. Never infer approval from an HTTP success alone.
7. Preserve the existing local-provider path without external refresh and preserve duplicate-send/exactly-once reconciliation after a valid claim.
8. Run the transfer integration file in RED, make the minimal dispatch change, and rerun it green before expanding the matrix in T025.

**Files**: Modify `src/services/dispatch-service.ts` and `tests/integration/transfer-prepare-send.test.ts`.

**Validation**: The recorded call order is `refresh -> durable state reload/authorization -> dispatch claim -> existing signer flow`; all fail-closed states stop before claim and local sends use the existing path.

### Subtask T025: Prove the all-family prepare/send integration matrix

**Purpose**: Demonstrate that no governed write family bypasses provider binding, decision refresh, expiry/owner checks, or exactly-once dispatch.

**Steps**:

1. Build an explicit matrix in the six existing family integration files: transfer, contract write, CA operation, Awaken, DAO, and NFT. Keep fixtures local to their owned test file; do not add a shared helper outside ownership.
2. For every family, add RED assertions for Nyx provider plus `TX_INTENT` subject binding at prepare, exact `prepareId` reuse at send, pre-claim refresh, verified approve success, and zero signer/broadcaster calls while pending.
3. Across the matrix, cover rejection, effective expiry, provider outage/timeout, owner mismatch, ambiguous correlation, configuration switch after prepare, duplicate send, and payload/operation mismatch.
4. Ensure successful cases call only the existing family-specific immutable transaction builder after approval. Nyx must never receive private keys, signer input, guardian proof, raw provider payload, arbitrary contract params, or signed bytes.
5. If a family bypasses the common prepare or dispatch path, repair only its owned `src/services/*-service.ts` entry point. Do not add family-specific provider implementations or modify shared dependency files.
6. Preserve existing domain feature flags and mainnet/write-mode behavior; approval readiness cannot enable an otherwise disabled write.
7. Run each integration file individually in RED while adding its missing case, then run all six together green to detect shared-state leakage.

**Files**: Modify the six `tests/integration/*-prepare-send.test.ts` files and only the corresponding seven owned intent/family service files when a matrix failure proves a bypass.

**Validation**: The committed matrix names all six families and proves provider binding plus pre-claim enforcement for each; the negative matrix records zero unauthorized signs and the existing duplicate-send assertions stay green.

### Subtask T026: Preserve explicit local fallback and public send contracts

**Purpose**: Lock compatibility boundaries so local fallback is deliberate, Nyx failures never downgrade authorization, and agent-facing prepare/send contracts remain unchanged apart from optional approval response fields.

**Steps**:

1. Add RED fallback cases in `tests/integration/approval-ui.test.ts` and `tests/integration/transfer-prepare-send.test.ts` with `GATEWAY_APPROVAL_PROVIDER=local` selected before prepare.
2. Prove new local approvals create no external delivery, allow the existing local decision flow, skip Nyx refresh, and retain the current send result and exactly-once behavior.
3. Prove Nyx outage, unavailable Push/session, timeout, or ambiguous status never invokes local approval automatically and never makes a Nyx-bound row locally decidable.
4. Add RED OpenAPI assertions in `tests/contract/openapi.test.ts` that every send request body remains exactly `{prepareId}` with `additionalProperties:false`.
5. Assert existing prepare/send paths, operation IDs, required response fields, and error-envelope shape remain unchanged; the only public delta in this WP is the optional approval response fields from T022.
6. Add mutation cases rejecting amount, address, preview, provider, external status/decision, approval summary, `nyxRequestId`, and any mutable transaction field in send bodies.
7. Confirm no agent-facing Nyx create/decide/session/token/admin route or schema is introduced by `src/routes/approvals.ts` or `src/schemas/approval.ts`.
8. Run the focused fallback/OpenAPI suites, then `pnpm build`, `pnpm lint`, and all six family integration files. Fix only WP05-owned regressions.

**Files**: Modify `tests/contract/openapi.test.ts`, `tests/integration/approval-ui.test.ts`, `tests/integration/transfer-prepare-send.test.ts`, and only the relevant owned schema/route/service files if the RED tests require production changes.

**Validation**: Explicit local mode behaves as before, Nyx mode has no silent fallback, send accepts only immutable `prepareId`, and OpenAPI shows no new agent-controlled approval or Nyx management input.

## Definition of Done

- [ ] T021–T026 were each implemented red-first with captured intentional RED evidence and focused GREEN evidence.
- [ ] Transfer, contract, CA, Awaken, DAO, and NFT prepares persist one immutable provider binding; Nyx prepares also persist/reuse one matching external delivery.
- [ ] Provider configuration affects new approvals only; existing local and Nyx rows retain their original behavior after a switch.
- [ ] Approval responses add only optional `provider`, `deliveryStatus`, `externalExpiresAt`, and safe `approvalUrl` fields.
- [ ] Approval API, local UI and Nyx delivery use the same typed projector evidence for all 16 governed operations; the legacy transfer fallback is unreachable for DApp writes.
- [ ] JSON and HTML local decision routes return `APPROVAL_EXTERNALLY_MANAGED` for Nyx rows without changing state.
- [ ] Every Nyx send refreshes human-detail decision evidence and reloads durable authorization before dispatch claim.
- [ ] Pending, denied, expired, unavailable, unauthorized, malformed, mismatched, and ambiguous states produce zero dispatch claims, signer calls, and broadcaster calls.
- [ ] Local fallback remains explicit and preserves the existing local prepare/approve/send flow.
- [ ] Every send body remains exactly `{prepareId}` with `additionalProperties:false`; no external decision or mutable payload input is accepted.
- [ ] Existing feature flags, CA authorization, write mode, payload integrity, duplicate-send, and exactly-once behavior remain green.
- [ ] `pnpm build`, `pnpm lint`, focused OpenAPI/UI suites, and all six family integration suites pass.
- [ ] `git diff --name-only` contains only the 19 WP05-owned paths listed in frontmatter.
- [ ] Exactly one implementation commit contains the complete WP05 change; no push was performed.

## Risks

- **Partial family coverage**: a direct family prepare path may bypass the common intent service. Mitigate with the named six-family matrix and repair only the owned family entry point.
- **Authorization downgrade**: current configuration may be consulted instead of persisted provider. Mitigate with both direction-switch tests and persisted-row assertions.
- **Refresh ordering race**: refresh after claim could authorize stale or rejected work. Mitigate with event-recording call-order tests and zero-claim negative assertions.
- **Contract drift**: optional response work may accidentally widen send input. Mitigate with exact OpenAPI schema and mutation tests.
- **External metadata leakage**: approval responses/errors could expose owner/request/session data. Mitigate with explicit forbidden-field assertions for JSON and HTML.
- **Dependency mismatch**: WP04 may not expose the expected coordinator operation. Stop and report the gap; do not duplicate WP01–WP04 code or edit dependency-owned files.

## Reviewer Guidance

Review the persisted-provider decision point first: every prepare family must bind once, and every later decision must use that row rather than mutable configuration. Trace a Nyx send from route/service context through exact refresh, durable state reload, authorization, and dispatch claim; the claim must be observably later than refresh.

Inspect both local decision surfaces for the same `APPROVAL_EXTERNALLY_MANAGED` behavior and no state mutation. Verify optional approval fields are sanitized and truly optional, while send OpenAPI remains `{prepareId}` only.

Check all six integration files for meaningful assertions, not merely successful responses: provider/delivery identity, call ordering, signer/broadcaster counts, configuration switching, and duplicate-send outcomes must be explicit. Confirm no signer/worker, adapter, persistence, app composition, audit/metrics, docs, or catalog file was edited.

## Implementation Command

```bash
spec-kitty agent action implement WP05 --agent codex
```

After implementation and validation, create exactly one implementation commit on the WP branch, for example `✨ feat(approval): enforce provider-bound prepare and send`. Do not push; completed changes must merge into `codex/11-nyxid-mobile-approval` through the Spec Kitty workflow.

## Activity Log

- 2026-08-05T17:37:08Z – codex – shell_pid=82955 – Assigned agent via action command
- 2026-08-05T18:47:01Z – codex – shell_pid=82955 – Implemented all-family immutable provider binding, approval read/UI projection, external-decision send refresh, durable reload and shared dispatch enforcement in 532015d. Full 1228 tests and coverage gates pass.
- 2026-08-05T19:04:20Z – user – shell_pid=82955 – Independent review found four WP05 remediation items; WP02 dependency already fixed.
- 2026-08-05T19:13:21Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-05T19:57:01Z – codex:gpt-5:node-norris:implementer – shell_pid=82955 – Review fixes 8d705a2 and 688f57e passed full, coverage, real Postgres and focused concurrency gates.
- 2026-08-05T19:57:14Z – user – shell_pid=82955 – Independent re-review approved six real write paths, provider-bound replay, URL redaction, delivery errors, and operation-scoped concurrency.
