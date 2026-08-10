---
work_package_id: WP02
title: Public route contract and follow-up closure
dependencies:
- WP01
requirement_refs:
- FR-004
- FR-006
- FR-007
- FR-008
tracker_refs: []
planning_base_branch: codex/13-aelf-public-node-reconciliation
merge_target_branch: codex/13-aelf-public-node-reconciliation
branch_strategy: Planning artifacts for this mission were generated on codex/13-aelf-public-node-reconciliation. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/13-aelf-public-node-reconciliation unless the human explicitly redirects the landing branch.
subtasks:
- T006
- T007
- T008
- T009
- T010
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/routes/
create_intent:
- tests/integration/public-transaction-effect-route.test.ts
execution_mode: code_change
model: ''
owned_files:
- src/routes/transactions.ts
- tests/integration/public-transaction-effect-route.test.ts
role: implementer
tags: []
shell_pid: "36223"
---

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the `node-norris` profile and follow its Node.js, TDD, HTTP-boundary, and security guidance before reading or changing implementation files.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

## Objective

Expose WP01's verified `transactionEffect` through the existing public transaction-result route, protect that behavior with a production-shaped black-box regression, preserve all observable error/status/routing/redaction behavior, and close Mission 12's deferred reconciliation issue using local test and acceptance evidence.

The route must return the canonical txId, block `332246938`, `valueRaw="100000"`, `feeRaw="317500"`, `allowanceRaw="0"`, `effectCount=1`, symbol `ELF`, and decimals `8` for the sanitized `CORE-01` fixture. No new route, schema, operationId, query field, auth scope, or error code is permitted.

## Context

The service and `transactionResultResponseSchema` already support an optional typed `transactionEffect`; `src/routes/transactions.ts` currently drops it while constructing the response. The implementation should therefore be a narrow propagation fix, not a new DTO layer or parser. The black-box test must inject the realistic public-node response and exercise Fastify's public route, so it fails if either WP01 parsing or route propagation is removed.

Mission 12's `issue-matrix.md` records the reconciliation defect as deferred to Mission 13. Because Spec Kitty excludes governance artifacts from implementation ownership, this WP prepares verifiable local commit/test references; the orchestrator updates the issue disposition after Mission 13 passes accept. Do not edit `kitty-specs/` from this worktree or rewrite Mission 12's historical review result or chain facts.

Start the WP using:

```bash
spec-kitty agent action implement WP02 --agent codex --mission 13-aelf-public-node-reconciliation-01KZMSBZ
```

WP01 must already be implemented and approved. This WP performs automated local reads/tests only: no live RPC write, wallet interaction, transaction prepare/send, Mobile approval, or `git push`.

## Branch Strategy

- Planning branch: `codex/13-aelf-public-node-reconciliation`
- Final merge target: `codex/13-aelf-public-node-reconciliation`
- Dependency: approved WP01.
- Execution workspace: use the worktree path returned by Spec Kitty for WP02's computed lane; do not implement from the repository root unless the runtime explicitly allocates it there.
- Create at least one English git-cz + Emoji implementation commit. Review fixes may be separate commits.

## Subtask T006: Add a Public-Route Production-Shaped RED Regression

**Purpose**: Establish a black-box regression at the actual API boundary before changing the route response.

**Steps**:

1. Create `tests/integration/public-transaction-effect-route.test.ts` with an offline node stub/fixture using the same sanitized production-shaped layout accepted by WP01:
   - confirmed public-node status;
   - canonical approved txId and block `332246938`;
   - JSON text transaction params;
   - realistic split `Indexed[]`/`NonIndexed` event fragments;
   - no wallet address, signed transaction, credential, private identity, raw provider dump, or local absolute path.
2. Build the application through the existing test composition and call `GET /transactions/:txId?chainId=tDVV` using Fastify injection.
3. Assert HTTP 200 and the existing response envelope, including `ok=true`, `status=CONFIRMED`, canonical transaction identity/block fields, and the complete exact `transactionEffect` from Objective.
4. Ensure the assertion is coupled to both decoder and route behavior: removing WP01 JSON/fragment support or omitting `transactionEffect` in the handler must make the test fail.
5. Run the focused integration test before production modification and record a RED caused specifically by the dropped route field.

**Validation**:

- `pnpm exec vitest run tests/integration/public-transaction-effect-route.test.ts`
- Confirm the new black-box assertion fails before T007 and existing cases stay green.

## Subtask T007: Propagate the Verified Transaction Effect Through the Route

**Purpose**: Align the handler with the already-declared response schema without widening the API contract.

**Steps**:

1. Inspect the chain-query service return type and existing route response construction.
2. Add the verified `transactionEffect` to the successful response using the service's typed value. Do not decode, reshape, recompute, or default effect fields in the route.
3. Preserve omission behavior for pending/failed results that legitimately do not carry a confirmed effect.
4. Do not modify the schema, operationId, route path, query parser, authorization, error mapper, logging, or provider adapter.
5. Keep the change minimal and type-safe; avoid `as any`, spreading provider-native payloads, or serializing bigint directly.
6. Run the new black-box case and the existing transaction-result integration suite until green. The existing file is read-only in WP02 because WP01 already migrated its legacy confirmed fixtures.

**Validation**:

- `pnpm exec vitest run tests/integration/public-transaction-effect-route.test.ts tests/integration/transaction-result.test.ts`
- `pnpm typecheck`
- Confirm the response contains exactly the existing typed effect fields and no raw provider data.

## Subtask T008: Prove Public Error, Status, Routing, and Redaction Compatibility

**Purpose**: Ensure the reconciliation fix does not change unrelated public behavior or disclose invalid evidence.

**Steps**:

1. Preserve and, where needed, strengthen black-box assertions for pending and failed node statuses.
2. Assert malformed/conflicting/ambiguous production-shaped evidence maps to the existing HTTP status and `AELF_NODE_UNAVAILABLE` envelope with no partial `transactionEffect`.
3. Retain strict chain routing: supported AELF/tDVV behavior remains unchanged and unsupported/wrong-chain requests fail under existing validation.
4. Exercise timeout/circuit behavior through existing integration helpers if already present in the file; do not introduce network sleeps or live endpoints.
5. Assert response and captured diagnostics do not contain params, fragments, addresses, authorization material, provider internals, stack traces, or secret-shaped values.
6. Keep the test bounded to public observable behavior. WP01 owns exhaustive field-level decoder negatives.

**Validation**:

- `pnpm exec vitest run tests/integration/public-transaction-effect-route.test.ts tests/integration/transaction-result.test.ts`
- Run the nearest existing circuit/redaction suite if it is outside this file without modifying its ownership surface.

## Subtask T009: Run Full Local Quality and Safety Gates

**Purpose**: Establish repository-level evidence that the decoder and route fixes introduce no contract, security, documentation, or dependency regression.

**Steps**:

1. Run focused unit and integration tests together.
2. Run typecheck and the full default test suite.
3. Run contract, security, API documentation sync, dependency audit, and secret scan commands from `quickstart.md`/`package.json`.
4. Run the complete release gate only if it remains non-mutating. If it stops on the known external NyxID/PostgreSQL prerequisite, record that exact prerequisite and do not initiate login, Mobile approval, or any wallet action.
5. Confirm test execution uses offline fixtures and performs zero chain write, prepare, approval, send, or transaction replay.
6. Inspect tracked diff and scanner output for personal absolute paths, wallet identities, credentials, signed transactions, or raw node payloads.
7. Record command/result counts suitable for Mission 13 acceptance evidence and the Mission 12 issue disposition.

**Validation**:

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts tests/integration/public-transaction-effect-route.test.ts tests/integration/transaction-result.test.ts
pnpm typecheck
pnpm test
pnpm test:contract
pnpm test:security
pnpm docs:api:check
pnpm audit:dependencies
pnpm secret:scan
```

## Subtask T010: Prepare Traceable Evidence for Mission 12's Deferred Issue Closure

**Purpose**: Produce the exact evidence the orchestrator will use after accept to link the original failed reconciliation finding to Mission 13 without altering historical facts.

**Steps**:

1. Read `kitty-specs/12-live-transaction-acceptance-01KZAHY3/issue-matrix.md` only to confirm the deferred public-node reconciliation entry and its expected evidence fields.
2. Preserve the original issue description, public txId/block/value/fee facts, and Mission 12 review history; do not modify that file from the WP worktree.
3. Collect traceable references for the orchestrator's post-accept update:
   - Mission 13 identifier and relevant WP implementation commit(s);
   - the unit production-shaped regression;
   - the public-route black-box regression;
   - focused/full/security/secret results;
   - any remaining external release-gate prerequisite, clearly separated from parser correctness.
4. Report those references in the WP completion/review history so they survive lane merge and can be consumed by the orchestrator.
5. Do not claim a successful live transaction in Mission 13; the mission reuses approved public evidence and performs no new chain write.
6. Create the WP02 implementation commit after code and tests pass. Spec Kitty's later accept/mission-review artifacts remain authoritative for the final gate verdict and issue-matrix edit.

**Validation**:

- Re-run `pnpm secret:scan` after completing the evidence-producing tests.
- Confirm all reported paths are repository-relative and all commit hashes exist locally.
- Confirm `git diff --name-only` contains only WP02's two owned files.

## Definition of Done

- A production-shaped Fastify black-box request returns the complete exact confirmed effect.
- The route propagates the service value without contract or schema widening.
- Pending, failed, routing, provider-error, circuit, and redaction behavior remains compatible.
- Focused, full, typecheck, contract, security, docs, dependency, and secret gates pass, except an explicitly documented external NyxID/PostgreSQL prerequisite for the aggregate release gate.
- WP completion history contains the concrete local fix and verification evidence needed for the orchestrator to close Mission 12's deferred issue after accept.
- Zero network write, chain transaction, wallet interaction, or Mobile approval request occurred.
- Only owned files changed and at least one WP implementation commit exists.

## Risks and Mitigations

- **False black-box coverage**: inject the actual production-shaped node layout through the adapter and HTTP route, not a precomputed service success.
- **Response drift**: propagate only the existing typed field and keep schema/error surfaces untouched.
- **Premature issue closure**: update disposition only after required gates pass and distinguish external runtime prerequisites from code correctness.
- **Evidence leakage**: allowlist public txId/block/value/fee only and run the tracked secret scanner after documentation changes.

## Reviewer Guidance

Reject the WP if the test mocks a prebuilt `transactionEffect`, the handler reshapes or guesses effect data, invalid evidence exposes a partial effect, public error/status/routing behavior changes, Mission 12 history is rewritten, or any verification triggers wallet/Mobile/chain activity. Confirm the WP completion evidence references real local commits and tests and that the production-shaped black-box test fails when route propagation is removed.

## Activity Log

- 2026-08-10T04:14:14Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T04:21:47Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for review: bb44c6f with WP01 2f40e3b/ab6d46e; focused 68/68, full 1886 passed/19 skipped, contract 61/61, security 84/84, docs/dependency/secret green; release validation stopped before stages because GATEWAY_POSTGRES_TEST_DSN is missing; zero chain, wallet, Mobile, or network writes
- 2026-08-10T04:23:14Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T04:27:54Z – user – shell_pid=36223 – Review passed: real black-box route/deletion contract verified; full gates green; aggregate release blocked only by missing GATEWAY_POSTGRES_TEST_DSN before stages
