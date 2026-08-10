---
work_package_id: WP01
title: Transaction-result alias trust boundary
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-003
- FR-004
- FR-005
- FR-006
- FR-007
- FR-008
- FR-009
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
- T006
- T007
agent: "codex:gpt-5:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/domain/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/domain/transaction-effect.ts
- src/adapters/aelf-node-adapter.ts
- tests/unit/aelf-node-adapter.test.ts
- tests/integration/public-transaction-effect-route.test.ts
role: implementer
tags: []
shell_pid: "36223"
---

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the `node-norris` profile before reading or changing implementation files. Follow its Node.js, TDD, Fastify, event-loop, and security guidance.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

## Objective

Close the AELF transaction-result ambiguity class found by Mission 13's post-merge review. The Gateway must reject simultaneous compatibility aliases and a provider/query txId mismatch before it selects status, identity, transaction input, or event evidence. Preserve the exact public API and valid Mission 13 semantics, then prepare exact reviewed evidence for root-orchestrator artifact closure outside the implementation lane.

The key negative contract is structural: if two members of any contracted alias group appear, reject the whole result even when their values are identical. Do not compare and accept equal duplicates. A present provider transaction id must be unique, canonical, and equal to the query txId.

This WP performs offline tests only. Do not run live RPC, wallet, prepare, approval, send, Mobile, or push commands.

## Context

Mission 13 correctly rejects duplicate event fragment fields, but several provider readers still use nullish/first-match selection. The persisted reproduction supplied valid `Params` and conflicting `params`; `projectAelfConfirmedTransactionEffect` returned a confirmed effect instead of failing. Similar first-match readers exist for result wrappers, transaction identity, status, block height, transaction object, method, params, logs, and event names.

Keep the assertion AELF transaction-result specific. A repository-wide provider-field framework is outside scope. The adapter must validate before status normalization so conflicting `status`/`Status` cannot choose the confirmed branch. The projector's stable public function must remain guarded for direct/internal callers.

Start using the workspace and exact command emitted by:

```bash
spec-kitty agent action implement WP01 --agent codex --mission 14-aelf-reconciliation-review-closure-01KZN0T7
```

You are not alone in the codebase. Preserve unrelated changes and stay within the four owned files.

## Branch Strategy

- Planning/base: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Execution: use only the lane/worktree returned by Spec Kitty and the lane scope in `lanes.json`.
- Commit: at least one English git-cz + Emoji implementation commit for this WP.
- Remote: no push; never merge to `main`.

## Subtask T001: Add RED adapter regressions

**Purpose**: Prove the stable adapter currently accepts ambiguous or mismatched evidence before introducing the guard.

**Steps**:

1. Extend `tests/unit/aelf-node-adapter.test.ts` through `HttpAelfNodeAdapter.getTransactionResult`; do not call a not-yet-created helper.
2. Use table-driven fixtures for these groups:
   - `Data`/`data` or `Result`/`result` wrapper ambiguity;
   - `txId`/`transactionId`/`TransactionId` identity ambiguity;
   - `status`/`Status` ambiguity;
   - `blockHeight`/`BlockHeight`/`blockNumber`/`BlockNumber` ambiguity;
   - `Transaction`/`transaction`;
   - `MethodName`/`methodName`;
   - `Params`/`params`;
   - `Logs`/`logs`;
   - `Name`/`name`;
   - existing `Indexed`/`indexed` and `NonIndexed`/`nonIndexed` protections.
3. Include same-value and conflicting-value duplicates; both must eventually reject.
4. Add a provider `TransactionId` that is individually canonical but differs from the queried txId.
5. Assert the initial run is RED because the adapter resolves a value/success rather than because of syntax, collection, or a missing new symbol.
6. Record exact failing case names and observable wrong status/result for review evidence.

**Validation**:

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts
```

## Subtask T002: Add RED public-route regressions

**Purpose**: Lock the externally visible safe error and redaction contract before implementation.

**Steps**:

1. Extend `tests/integration/public-transaction-effect-route.test.ts` using the existing real adapter, chain-query service, schema, and Fastify route composition.
2. Replace only the outside public-node HTTP dependency.
3. Add at least:
   - simultaneous valid `Params` and conflicting `params` on a confirmed result;
   - provider transaction id different from the route txId;
   - conflicting `status`/`Status` where one value would otherwise be confirmed.
4. Expected public result is existing HTTP 503 with `AELF_NODE_UNAVAILABLE`, `retriable=true`, and the request trace id.
5. Assert absence of `transactionEffect`, params, alias values, provider marker, fragments, stack, wallet identity, and raw payload.
6. Confirm pre-fix RED is the wrong public success/status behavior.

**Validation**:

```bash
pnpm exec vitest run tests/integration/public-transaction-effect-route.test.ts
```

## Subtask T003: Implement the ambiguity assertion

**Purpose**: Close the full contracted alias class before any first-value reader can act.

**Steps**:

1. Add one AELF-specific assertion/normalization seam in `src/domain/transaction-effect.ts`; keep responsibilities narrow:
   - inspect an alias group by own-property presence;
   - reject two or more observed aliases;
   - optionally return the one observed value;
   - validate result wrappers recursively within the existing depth bound;
   - validate provider/query transaction identity.
2. Enumerate only the alias groups in `contracts/alias-and-evidence-closure.md`; do not infer arbitrary case variants.
3. Ensure the adapter invokes the guard at the start of transaction-result mapping, before txId/status/block first-match reads.
4. Ensure `projectAelfConfirmedTransactionEffect` invokes the same guard for direct callers.
5. Keep current payload/log/fragment/int64 bounds and closed ELF decoder unchanged.
6. Throw bounded stable errors without embedding keys' values or provider payloads.
7. Do not add a route guard, generic adapter base class, new error code, or response field.

**Validation**:

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts tests/integration/public-transaction-effect-route.test.ts
pnpm typecheck
```

## Subtask T004: Prove compatibility and deletion sensitivity

**Purpose**: Demonstrate that the structural guard closes ambiguity without narrowing supported single-alias payloads.

**Steps**:

1. Add or retain positive cases for one uppercase alias and one lowercase alias per relevant layer.
2. Re-run exact CORE-01 and legacy protobuf projections; values must remain unchanged.
3. Preserve pending and failed results without confirmed-effect decoding.
4. Preserve AELF/tDVV strict routing, timeout/circuit behavior, error mapping, and diagnostics redaction.
5. Perform deletion/disable checks:
   - bypass adapter guard and confirm status/identity public cases fail;
   - bypass projector guard and confirm direct/params case fails.
6. Restore production code after the check; do not commit deletion-test mutations.

**Validation**:

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts tests/integration/public-transaction-effect-route.test.ts tests/integration/transaction-result.test.ts
```

## Subtask T005: Run runtime gates

**Purpose**: Establish repository-level runtime safety before any governance artifact can be closed.

**Steps**:

1. Run focused tests, typecheck, build, full suite, contract, architectural, security, docs, dependency, and secret gates.
2. Run the full suite serially; Mission 13 showed one 5-second oversized-input test can exceed a 10-second timeout under heavy parallel gate contention.
3. Confirm zero network write, wallet action, transaction, or Mobile request occurred.
4. Inspect `git diff --name-only`; only the four owned files may change.

**Validation**:

```bash
pnpm test
pnpm typecheck
pnpm build
pnpm test:contract
pnpm exec vitest run tests/architectural
pnpm test:security
pnpm docs:api:check
pnpm audit:dependencies
pnpm secret:scan
```

## Subtask T006: Prepare Mission 13 closure evidence

**Purpose**: Give the root orchestrator truthful, exact inputs for FR-008 and FR-009 without editing `kitty-specs/` from the lane.

**Steps**:

1. Read Mission 13 current `meta.json`, `acceptance-matrix.json`, `tasks.md`, FAIL report, and the accepted versions at commit `514acbe`.
2. Record the exact reconciliation fields:
   - retain current mission number 13 and identity;
   - restore original accept actor/time/history exactly;
   - replace eight placeholder criteria with current evidence;
   - make FR-005 cite the first FAIL review and this WP's approved remediation;
   - create terminal issue rows for alias ambiguity, missing matrix, squash overwrite, and stale task markers;
   - check Mission 13 T006-T010.
3. Record hashes for historical read-only files so the orchestrator can prove they remain unchanged.
4. Use repository-relative paths and actual local commit/test references only.
5. Put evidence in the WP completion/review handoff, not in source comments or Mission 13 files.

## Subtask T007: Commit and hand off for review

**Purpose**: Produce one reviewable runtime implementation and a complete evidence packet.

**Steps**:

1. Create an English git-cz + Emoji implementation commit containing only the four owned files.
2. Mark T001-T007 done through Kitty.
3. Report exact RED case names, GREEN counts, deletion checks, full gate counts, implementation commit, and Mission 13 closure instructions.
4. Confirm zero chain transaction, wallet action, Mobile request, network write, or remote push occurred.
5. Do not edit Mission 13 artifacts; the root orchestrator acts only after independent WP approval.

## Definition of Done

- Every contracted alias group rejects two or more present members.
- Provider/query txId mismatch rejects before any confirmed projection.
- Public conflicts return the existing redacted 503 with no partial effect.
- Single uppercase/lowercase, CORE-01, protobuf, pending, and failed behavior remains compatible.
- Deletion checks prove adapter and projector protections are non-vacuous.
- All applicable gates pass with zero chain/wallet/Mobile/network write.
- Review handoff contains exact Mission 13 closure fields, hashes, and evidence refs without lane artifact edits.
- Only owned files changed and an implementation commit exists.

## Risks And Mitigations

- **Incomplete alias inventory**: drive the list from the committed contract table and table-test every row.
- **Guard after selection**: invoke before `readString`/status normalization and again at the projector entry.
- **Equal-duplicate loophole**: decide only by property presence count, never by value equality.
- **Compatibility regression**: keep zero/one member valid and exercise lowercase positives.
- **Leakage**: error messages identify the semantic field only, never the observed values.

## Reviewer Guidance

Reject if any alias row lacks a RED/GREEN case, equal duplicates pass, mismatched txId is returned as success, validation happens only in the route, the projector can be called around the guard, public errors expose evidence, or the closure packet lacks exact provenance. Independently run focused tests, at least one deletion check, full/contract/architectural/security gates, and verify the diff is confined to owned files. Mission 13 artifacts remain orchestrator-owned after approval.

## Activity Log

- 2026-08-10T05:25:12Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T05:52:25Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Ready for review: 92b26b3; focused 98/98; serial full 1916 passed/19 skipped; all required gates passed; Mission 13 closure evidence prepared in handoff
- 2026-08-10T05:53:07Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T06:08:21Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T06:11:16Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T06:30:13Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 ready: 0686d99; 11-group byte mirror; all 27 alias members; blockNumber deletion fails 2/127; focused 127/127; serial full 1945 passed/19 skipped; all gates green
- 2026-08-10T06:30:59Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T06:41:08Z – user – shell_pid=36223 – Review passed: cycle 1 alias-registry mirror remediation, 27-member behavior, deletion sensitivity, scope, sanitization, full gates, and Mission 13 evidence verified
