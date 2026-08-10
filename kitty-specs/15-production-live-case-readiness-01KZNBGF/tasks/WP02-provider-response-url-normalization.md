---
work_package_id: WP02
title: Provider response and URL normalization
dependencies: []
requirement_refs:
- C-001
- C-002
- C-006
- FR-002
- FR-003
- FR-004
- NFR-003
- NFR-004
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T005
- T006
- T007
- T008
- T009
- T010
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: src/adapters/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/adapters/tomorrowdao-adapter.ts
- src/adapters/eforest-runtime-sdk.ts
- src/adapters/eforest-adapter.ts
- tests/provider-contract/domain-read-providers.test.ts
- tests/integration/domain-read-routes.test.ts
role: reviewer
tags: []
shell_pid: "36223"
---

# WP02: Provider response and URL normalization

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's task type and authoritative surface.

---

## Objective

Repair the production-shaped TomorrowDAO and eForest read contracts at their anti-corruption layers. TomorrowDAO must project the requested nested proposal with bounded page sizes and exact identity; eForest must compose one canonical API path and require the owner/resource identities that its real collection/item/listing endpoints need, while preserving the currently working FT SEED quote.

This WP changes provider mapping only. It does not decide whether a live case is READY, create public routes, prepare writes, or expose raw provider payloads.

## Context

Production probing on 2026-08-10 established:

- TomorrowDAO lists 449 tDVV proposals; a bounded offset 77/limit 1 request returns a pending proposal.
- Proposal detail is nested under `data.proposal`, with sibling organization and proposer lists. The current adapter maps the envelope root and fails on missing `proposalId`.
- Production aliases include `createAt`, `orgAddress`, `contractAddress`, and `contractMethod`.
- Page sizes above 20 are not allowed for this mission even though older adapter helpers accept up to 100.
- eForest's collection list is owner-scoped and requires `addressList`; collection detail uses `/app/nft/nft-collection/{id}`.
- Item detail uses `/app/nft/nft-info?id=<id>&address=<address>`; listings use `/app/market/nft-listings` with bounded symbol/chain inputs.
- The configured Token quote base already includes `/api`; current NFT paths prepend `/api/app` and can create `/api/api/...`.

Start using:

```bash
spec-kitty agent action implement WP02 --agent codex --mission 15-production-live-case-readiness-01KZNBGF
```

Preserve unrelated edits and stay within the five owned files. WP02 may run in parallel with WP01, so do not edit build/smoke files.

## Branch Strategy

- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Use only the Spec Kitty lane/worktree; never choose or merge a branch manually.
- At least one English git-cz + Emoji implementation commit is required.
- No push, live write, wallet, approval, or Mobile action.

## Test Strategy

Use stable adapter and existing read-route entries for RED tests. Outside provider HTTP/module behavior may be substituted; adapter/domain mapping must run for real. Negative inputs must fail closed with zero partial typed fact and no raw payload in the public error.

### Subtask T005: Add RED production-shaped TomorrowDAO detail and page regressions

**Purpose**: Capture the current nested detail failure and mission page bound through existing adapter/read interfaces.

**Steps**:

1. Extend `tests/provider-contract/domain-read-providers.test.ts` with a response shaped as:
   - top-level success/business envelope;
   - `data.proposal` containing the requested ID and reviewed aliases;
   - sibling `organization`, `bpList`, and `parliamentProposerList` objects/arrays.
2. Call `TomorrowDaoAdapter.getNetworkProposal()` with the existing requested proposal ID.
3. Assert the intended typed detail fields and exact identity; prove the current code is RED because it maps the wrong object.
4. Add an offset 77/limit 1 list case and assert the exact returned identity and original offset/limit.
5. Add a limit 21 case that must fail before provider invocation; use an invocation counter.
6. Add returned/requested proposal mismatch and multiple nested proposal candidates as safe failures.
7. Do not copy actual production raw payload; construct only the minimal reviewed shape.
8. Record RED case names and failure reasons.

**Files**:

- `tests/provider-contract/domain-read-providers.test.ts`

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts
```

### Subtask T006: Normalize nested TomorrowDAO proposal identity and aliases

**Purpose**: Translate the foreign production envelope into one bounded Gateway proposal detail.

**Steps**:

1. Add a small TomorrowDAO-specific detail unwrapping function in `src/adapters/tomorrowdao-adapter.ts`.
2. Accept only the reviewed nesting layers and exactly one proposal object; reject arrays, ambiguous wrappers, or missing proposal.
3. Map summary aliases:
   - `createdAt`, `createAt`, `createTime`;
   - existing status/title/proposer/type/expiry aliases.
4. Map detail aliases:
   - `organizationAddress`, `orgAddress`, reviewed organization address field;
   - `targetAddress`, `contractAddress`, `toAddress`;
   - `methodName`, `contractMethod`, `contractMethodName`.
5. Preserve bounded address/text/decimal validators and use the requested chain.
6. Require normalized `proposalId === requested proposalId` before returning any detail.
7. Enforce `limit <= 20` at the adapter boundary even if a lower helper can accept more.
8. Keep discussion/context authenticated reads and their owner matching unchanged.

**Files**:

- `src/adapters/tomorrowdao-adapter.ts`
- `tests/provider-contract/domain-read-providers.test.ts`

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts --testNamePattern TomorrowDAO
pnpm typecheck
```

### Subtask T007: Add RED eForest URL and missing-scope regressions

**Purpose**: Prove the current NFT resource paths are incompatible with the configured production base and omit mandatory owner/resource identity.

**Steps**:

1. Exercise `EforestRuntimeSdk` through the existing adapter or read route with a recording `fetchFn`.
2. Use a configured base whose path already ends in `/api`.
3. Add expected request contracts for:
   - collection detail by explicit collection ID;
   - owner-scoped collection discovery with address list when detail ID is unavailable;
   - item detail by item ID plus owner/address;
   - listing lookup by chain and symbol with `maxResultCount=1`.
4. Assert no request URL contains `/api/api/`.
5. Add missing owner/ID cases that fail before `fetchFn` and identify missing fixture scope without a generic HTTP error.
6. Add zero-match and multi-match list responses; neither may select a first record.
7. Preserve symbol and chain identity assertions.
8. Prove the current code is RED for path or missing-scope behavior.

**Files**:

- `tests/provider-contract/domain-read-providers.test.ts`
- `tests/integration/domain-read-routes.test.ts` only for externally observable safe behavior

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts tests/integration/domain-read-routes.test.ts
```

### Subtask T008: Normalize canonical eForest resource URLs and fixture inputs

**Purpose**: Share one safe URL composition rule while modeling the real identity requirements for NFT resources.

**Steps**:

1. Replace raw path concatenation in `src/adapters/eforest-runtime-sdk.ts` with one canonical HTTP(S) base normalizer and provider-relative joiner.
2. Reject credentials, query, fragment, non-HTTP protocols, and unsafe path traversal in configured bases.
3. Treat a base ending in `/api` and provider path beginning `/app/...` as one `/api/app/...` URL.
4. Keep `getTokenSeedQuote()` compatible with the same canonical base and existing contract-set equality checks.
5. Extend internal eForest read input types only as needed for explicit collection ID, owner/address, or item ID. Do not add a generic query object.
6. Use production detail endpoints when identity is available; owner lists are discovery only and require exactly one identity-matching result.
7. Normalize returned objects into the existing typed collection/item/listing projections and verify requested symbol/ID/owner consistency.
8. Keep public route paths and operation IDs unchanged. If an existing symbol-only route lacks mandatory scope, return the established safe provider error; WP03 maps reviewed missing inputs to a specific pre-call prerequisite.

**Files**:

- `src/adapters/eforest-runtime-sdk.ts`
- `src/adapters/eforest-adapter.ts`
- provider/read-route tests

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts tests/integration/domain-read-routes.test.ts
pnpm typecheck
```

### Subtask T009: Prove malformed, oversized, stale, and identity-drift failures

**Purpose**: Ensure happy-path compatibility does not weaken the provider trust boundary.

**Steps**:

1. Add table-driven negative cases for malformed envelopes, arrays where records are required, extra/deep wrappers, missing identity, and wrong identity.
2. Add TomorrowDAO page size 21 and oversized returned arrays.
3. Add eForest zero/multiple collection or item candidates, owner mismatch, symbol mismatch, listing mismatch, and missing required fields.
4. Preserve payload byte/depth/array guards in `DomainProviderExecutor`; tests must use the real assertion path.
5. Retain stale/expired Token quote and contract-set drift cases; the URL refactor must not make them pass.
6. Assert failures return no partial typed fact, raw payload, credentials, URL query secrets, or stack.
7. Perform deletion checks by bypassing nested proposal selection and the canonical URL joiner; focused tests must fail.
8. Restore production code after deletion checks.

**Files**:

- all WP02 owned test/adapter files

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts tests/integration/domain-read-routes.test.ts
```

### Subtask T010: Run provider and read-route compatibility gates

**Purpose**: Hand later readiness work a stable typed provider boundary.

**Steps**:

1. Run focused provider/read-route tests, then all provider contracts.
2. Run typecheck and build so internal input changes cannot leave service/route callers inconsistent.
3. Run domain provider architecture and security boundaries.
4. Run dependency audit and secret scan.
5. Confirm no public route, operation ID, write capability, signer surface, or database migration was introduced.
6. Inspect `git diff --name-only`; only the five owned files may change.
7. Create the required implementation commit.
8. Report RED/GREEN/deletion counts and remaining external fixture gaps without claiming live readiness.

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-read-providers.test.ts tests/integration/domain-read-routes.test.ts
pnpm test:provider
pnpm typecheck
pnpm build
pnpm exec vitest run tests/architectural/domain-provider-boundary.test.ts tests/security/domain-provider-boundary.test.ts
pnpm audit:dependencies
pnpm secret:scan
```

## Definition of Done

- Production-shaped TomorrowDAO nested detail maps the requested proposal and reviewed aliases.
- Proposal pages are capped at 20 and identity mismatch fails closed.
- eForest produces exactly one canonical `/api/app/...` path.
- Collection/item requests require and verify real owner/resource scope; no first-match fallback exists.
- Listing lookup remains bounded and identity-matched.
- Existing FT SEED quote, freshness, and contract-set behavior remains green.
- Malformed, oversized, stale, ambiguous, and mismatched cases yield zero partial fact.
- Focused/provider/full static/security gates pass; deletion checks are non-vacuous.
- Only owned files changed, an implementation commit exists, and no chain/write/Mobile/push action occurred.

## Risks And Mitigations

- **Token quote regression**: use one base normalizer and retain exact quote contract tests.
- **Owner-list confusion**: discovery requires owner plus exactly one matching candidate; detail identity remains authoritative.
- **Envelope overreach**: accept reviewed nesting only and reject ambiguous variants.
- **Public schema drift**: keep route/operation IDs unchanged; model additional scope inside adapter interfaces.
- **Payload leakage**: project allowlisted fields and assert safe error bodies.

## Reviewer Guidance

Reject if the adapter maps the envelope root, accepts limit >20, silently selects the first proposal/NFT, duplicates `/api`, requires changing the configured Token quote base, weakens identity validation, adds generic provider query/dispatch, or changes public write behavior. Run focused and deletion tests, inspect actual recorded URLs, and verify the currently working Token quote remains green.

## Activity Log

- 2026-08-10T09:10:00Z – codex:gpt-5.6-sol:implementer:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T09:33:45Z – codex:gpt-5.6-sol:implementer:implementer – shell_pid=36223 – Ready for review: 6ce8b34; RED 12 expected regressions; GREEN focused 40/40, provider 430 passed/1 skipped, Token quote 35/35, architecture+security 7/7; typecheck, lint, build, dependency audit, secret scan passed; deletion checks 2/2 non-vacuous; ruff diff-scoped skipped with no changed Python files (exit 0); authorized security fixture sync; no live write, Mobile approval, push, or merge.
- 2026-08-10T09:34:57Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T09:50:22Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T09:56:35Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T10:19:41Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Cycle-2 ready for review: f3cfefa; RED 9 failed/35 passed (deep Tomorrow 1, max=1 contract 1, raw guard 4, sparse real-path 1, uniqueness 2); GREEN focused 48/48, provider 438 passed/1 skipped, TOKEN quote 35/35, full suite 1982 passed/19 skipped, architecture+security 7/7; build, lint/typecheck, dependency audit, secret scan, diff check passed; cycle-2 deletion checks 4/4 non-vacuous (raw 4, sparse 1, uniqueness 2, deep ambiguity 1); ruff skipped with no Python diff; review-checklist selector unavailable but concrete gates passed; no push, merge, live write, wallet, Mobile, or approval action.
- 2026-08-10T10:20:23Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T10:28:58Z – user – shell_pid=36223 – Cycle-2 reviewer override of historical review-cycle-1 rejection: f3cfefa closes all four blockers. Independent probes verified raw secret/oversize/depth/node rejection before projection, sparse adapter success, totalCount uniqueness rejection at bounded limit 20, and deep TomorrowDAO ambiguity rejection. Focused 48/48, provider 438 passed/1 skipped, TOKEN-01 35/35, full 1982 passed/19 skipped, architecture/security 7/7, typecheck, build, dependency audit, secret scan, diff check passed; reverse-f3cfefa deletion produced the exact 9 expected failures.
