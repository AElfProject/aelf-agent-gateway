---
work_package_id: WP01
title: Dual-format effect decoder and fragment consistency
dependencies: []
requirement_refs:
- FR-001
- FR-002
- FR-003
- FR-004
- FR-005
tracker_refs: []
planning_base_branch: codex/13-aelf-public-node-reconciliation
merge_target_branch: codex/13-aelf-public-node-reconciliation
branch_strategy: Planning artifacts for this mission were generated on codex/13-aelf-public-node-reconciliation. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/13-aelf-public-node-reconciliation unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
- T005
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/domain/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/domain/transaction-effect.ts
- tests/unit/aelf-node-adapter.test.ts
- tests/integration/transaction-result.test.ts
- scripts/provider-sdk-smoke.mjs
role: implementer
tags: []
shell_pid: "36223"
---

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the `node-norris` profile and follow its Node.js, TDD, event-loop, and security guidance before reading or changing implementation files.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

## Objective

Extend the closed ELF transaction-effect projector so it consumes both the existing canonical base64/protobuf transaction params and the JSON text shape observed from the tDVV public node. Decode and merge protobuf event fields from `Indexed[]` and `NonIndexed`, then emit a confirmed effect only when transaction input, transfer event, and fee evidence agree exactly.

The production-shaped contract is fixed: canonical Mission 12 `CORE-01` evidence must project block `332246938`, `valueRaw="100000"`, `feeRaw="317500"`, `allowanceRaw="0"`, `effectCount=1`, symbol `ELF`, and decimals `8`. This WP is read-only and must create zero transactions, network writes, or Mobile approval requests.

## Context

The existing `HttpAelfNodeAdapter` already maps projection errors to the established `AelfNodeProviderUnavailableError`, which becomes public `AELF_NODE_UNAVAILABLE`. Preserve that boundary. Do not add a new public error type, parser detail, generic event decoder, provider dispatcher, or fallback that guesses missing values.

Only modify the four owned files. The decoder remains in `src/domain/transaction-effect.ts`; adapter behavior is exercised through `tests/unit/aelf-node-adapter.test.ts`. The existing integration and provider-smoke confirmed fixtures are also owned here solely so they can be migrated to the stricter closed evidence contract introduced by this decoder. Keep the algorithm O(payload bytes + log count), the current maximum of 64 logs, and the 65,536-byte limit for encoded or JSON payloads. Raw amounts must remain canonical non-negative decimal values within signed int64.

Start the WP using:

```bash
spec-kitty agent action implement WP01 --agent codex --mission 13-aelf-public-node-reconciliation-01KZMSBZ
```

Follow RED -> GREEN -> REFACTOR. Do not run live RPC, wallet, prepare, approval, send, or `git push` commands.

## Branch Strategy

- Planning branch: `codex/13-aelf-public-node-reconciliation`
- Final merge target: `codex/13-aelf-public-node-reconciliation`
- Execution workspace: use the worktree path returned by Spec Kitty for WP01's computed lane; do not implement from a guessed directory.
- WP01 has no dependency and is the base for WP02.
- Create at least one English git-cz + Emoji implementation commit for this WP. Spec Kitty review may add a separate fix commit.

## Subtask T001: Add Production-Shaped and Legacy Decoder Regression Fixtures

**Purpose**: Lock the observed public-node shape into an offline deterministic regression before production behavior changes.

**Steps**:

1. In `tests/unit/aelf-node-adapter.test.ts`, add a sanitized confirmed-result fixture based on `CORE-01`:
   - canonical 64-hex txId already approved for public test evidence;
   - block number `332246938`;
   - method `Transfer`;
   - `Params` represented as JSON object text with exact `symbol` and integral `amount`;
   - `Transferred` and `TransactionFeeCharged` fields split across realistic `Indexed[]` and `NonIndexed` base64/protobuf fragments;
   - no wallet address, credential, signed transaction, local absolute path, or provider-private field.
2. Assert the adapter returns a `CONFIRMED` result with the exact effect values from Objective.
3. Keep or add an explicit legacy canonical protobuf fixture and assert its existing projection remains byte-for-byte equivalent at the public service boundary.
4. Verify the first focused run is RED because JSON params and/or split fragment evidence are not supported, rather than due to invalid test construction or syntax.
5. Prefer small fixture builders that express field-number placement clearly. Do not introduce a general fixture framework or tracked raw node dump.

**Validation**:

- `pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts`
- Confirm the production-shaped case fails before implementation and the legacy case still passes.

## Subtask T002: Implement Bounded Dual-Format Transfer Params Decoding

**Purpose**: Normalize the two supported provider representations into one verified input value without weakening the existing protobuf contract.

**Steps**:

1. Keep the existing canonical protobuf decoder as one explicit strategy. Preserve its strict base64, wire-type, required-field, duplicate-field, length, and signed-int64 checks.
2. Add a bounded string discriminator:
   - trim only leading/trailing whitespace needed to identify the representation;
   - if the first non-whitespace character is `{`, parse only as JSON object text;
   - otherwise use the canonical protobuf strategy;
   - never fall back from malformed JSON to protobuf or vice versa.
3. For JSON-form params, accept only an ordinary object with exact required `symbol` and `amount` semantics. Reject arrays, null, prototype-bearing ambiguity, duplicate semantic aliases, unknown execution fields, and nested provider payloads.
4. Accept amount only as a canonical decimal string or a JavaScript safe non-negative integer. Convert immediately to the existing bigint-equivalent normalized representation. Reject floats, exponent notation, negative values, leading signs, unsafe integers, non-canonical zeros, and values above signed int64 max.
5. Require symbol exactly `ELF`. Do not generalize this mission to other assets or methods.
6. Return the same internal `{symbol, amountRaw}` shape from both strategies so all later agreement checks are representation-independent.

**Validation**:

- Add positive JSON string/integer amount cases and negative null/array/float/exponent/unsafe/oversized/wrong-symbol cases.
- Run `pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts`.
- Run `pnpm typecheck`.

## Subtask T003: Merge Indexed and Non-Indexed Event Fragments Strictly

**Purpose**: Reconstruct required protobuf fields only when fragments form one unique and internally consistent event.

**Steps**:

1. Treat every element of `Indexed[]` and the optional `NonIndexed` value as an independent bounded protobuf fragment.
2. Decode each fragment with the existing canonical wire rules. Unsupported wire types, malformed base64, truncated values, oversized fragments, and unexpected encodings must reject the whole confirmed projection.
3. Merge decoded values by protobuf field number without last-write-wins behavior:
   - a required field must resolve to exactly one value;
   - duplicates are invalid even when their values match, because the evidence is ambiguous;
   - conflicting values are invalid;
   - fragment order must not change the result.
4. For `Transferred`, require unique field 3 `ELF` and field 4 equal to the normalized transaction input amount.
5. For `TransactionFeeCharged`, require unique field 1 `ELF` and field 2 non-negative amount; checked-sum multiple valid fee logs without overflow.
6. For `Approved` when present, require the existing closed field contract and include only its bounded ELF allowance amount. Do not count fee logs as business effects.
7. Preserve the existing closed event-name set and effect-count bounds. Unsupported or extra event shapes must not become a generic decoding path.

**Validation**:

- Add split-field cases where symbol and amount occur in different indexed/non-indexed fragments.
- Add missing, duplicate-same, duplicate-conflicting, reordered, malformed, wrong-wire-type, and oversized fragment cases.
- Assert every invalid confirmed fixture rejects the entire effect rather than returning partial data.

## Subtask T004: Enforce Fail-Closed Consistency and Bounded Evidence Rules

**Purpose**: Prove the complete projector cannot fabricate a confirmed effect from individually plausible but mutually inconsistent values.

**Steps**:

1. Add a negative matrix covering:
   - absent or malformed transaction params;
   - unsupported method or asset;
   - missing transfer or fee evidence;
   - transfer amount different from input amount;
   - multiple inconsistent transfer events;
   - missing, repeated, conflicting, or ambiguous required fields;
   - log count above 64;
   - JSON/protobuf payload above 65,536 bytes;
   - checked-sum overflow and values above signed int64 max.
2. Assert adapter callers receive the existing provider-unavailable error class and never receive `CONFIRMED` with a partial `transactionEffect`.
3. Preserve pending and failed behavior: these statuses must not require confirmed-effect decoding and must not regress because their payload lacks confirmed evidence.
4. Confirm error messages are bounded and do not interpolate raw params, fragments, addresses, tx bodies, credentials, or provider payloads.
5. Keep helper responsibilities narrow: representation detection, field decoding/merge, and cross-evidence agreement should be separately understandable without an unnecessary new service layer.

**Validation**:

- `pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts`
- `pnpm typecheck`
- Review failures to ensure every invalid case reaches the established safe error boundary.

## Subtask T005: Migrate Existing Confirmed Fixtures and Run Decoder/Full Regressions

**Purpose**: Complete the dependency handoff to WP02 with a green, reviewable decoder implementation and no repository-level regression from stale confirmed fixtures.

**Steps**:

1. Refactor only after all decoder cases are green. Remove duplication while retaining explicit JSON and protobuf strategies and deterministic field merging.
2. Update the pre-existing confirmed fixtures in `tests/integration/transaction-result.test.ts` so every `MINED`/confirmed response includes valid bounded `Transaction.Params`, `Transferred`, and `TransactionFeeCharged` evidence. Preserve their existing route/audit assertions; WP02 owns the new production-shaped route-effect assertion in a separate file.
3. Update the confirmed fixture emitted by `scripts/provider-sdk-smoke.mjs` to the same closed evidence contract. Do not weaken the projector or change the provider smoke's externally observed success behavior.
4. Re-run the previously failing integration and provider-contract smoke tests, then run `pnpm test` and require zero failures. A downstream ownership note is not sufficient for re-review.
5. Run typecheck, focused unit, contract, security, build, lint, dependency, docs, and secret gates. Review all fixtures for privacy: approved public txId/block/value/fee facts may remain; wallet addresses, signed bytes, credentials, private identities, and absolute user paths may not.
6. Inspect `git diff --name-only` and confirm only the four owned files changed in this WP worktree.
7. Create a conforming implementation/fix commit and mark T001-T005 complete through Spec Kitty. Do not update Mission 12 evidence yet; WP02 owns that closure.

**Validation**:

```bash
pnpm exec vitest run tests/unit/aelf-node-adapter.test.ts
pnpm exec vitest run tests/integration/transaction-result.test.ts tests/provider-contract/built-runtime-provider-smoke.test.ts
pnpm test
pnpm typecheck
pnpm secret:scan
```

## Definition of Done

- Both JSON-form and legacy protobuf-form params produce the same normalized transfer input semantics.
- Production-shaped `CORE-01` evidence deterministically yields the exact expected effect.
- Indexed/non-indexed fragments merge only when all required fields are unique and consistent.
- The entire negative matrix fails closed through the existing safe error boundary.
- Pending/failed status behavior remains intact.
- Tests perform no network write, chain transaction, wallet action, or Mobile approval request.
- All existing confirmed fixtures obey the closed evidence contract and the full suite has zero failures.
- Only the four owned files changed and at least one WP implementation/fix commit exists.

## Risks and Mitigations

- **Precision loss**: parse into bigint-equivalent canonical decimal values; never compare blockchain amounts as floating point.
- **Representation fallback ambiguity**: select one strategy once from bounded normalized input and reject malformed data in that strategy.
- **Duplicate evidence acceptance**: track occurrence counts per field and reject all duplicates rather than overwriting.
- **Fixture leakage**: use an explicit allowlist and retain only the approved public txId/block/value/fee facts.

## Reviewer Guidance

Reject the WP if malformed JSON can fall back to protobuf, duplicate fields are silently accepted, fragments are merged by last-write-wins, amount agreement is not exact, the legacy fixture changes, or any invalid case can produce a partial confirmed effect. Verify the production-shaped test exercises the adapter path and would fail if the new decoder logic were removed.


## Activity Log

- 2026-08-10T03:11:53Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T03:29:29Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for review: dual-format params decoding, strict event-fragment merging, and fail-closed CORE-01 regressions; dirty preflight contains pre-existing planning artifacts only
- 2026-08-10T03:31:28Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T03:42:21Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T03:49:17Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T03:54:38Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for review cycle 2: migrated all confirmed fixtures and restored a zero-failure full suite
- 2026-08-10T03:55:52Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T04:01:36Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T04:05:17Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T04:08:12Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for review cycle 3: coordination ownership and lane scope aligned; existing implementation remains fully green
- 2026-08-10T04:11:09Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T04:12:36Z – user – shell_pid=36223 – Review passed: cycle 2 gates remain green; coordination ownership and lane scopes are aligned with no WP02 overlap
