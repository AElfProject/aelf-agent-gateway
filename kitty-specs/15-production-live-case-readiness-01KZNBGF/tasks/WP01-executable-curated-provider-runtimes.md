---
work_package_id: WP01
title: Executable curated provider runtimes
dependencies: []
requirement_refs:
- C-001
- C-002
- FR-001
- FR-003
- NFR-002
- NFR-003
- NFR-007
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
- T003
- T004
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: scripts/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- scripts/build-provider-skills.mjs
- scripts/provider-sdk-smoke.mjs
- tests/provider-contract/built-runtime-provider-smoke.test.ts
- tests/provider-contract/domain-provider-bundles.test.ts
role: reviewer
tags: []
shell_pid: "36223"
---

# WP01: Executable curated provider runtimes

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's task type and authoritative surface.

---

## Objective

Make the curated production read bundles executable under the supported Node runtime and close the current import-only false positive. The built Awaken pair and quote exports must actually run against a production-shaped local substitute, while the bundle remains strictly read-only and exposes no signer, wallet, generic dispatch, or write helper.

This WP owns the bundle/build/smoke boundary only. Provider response semantics belong to WP02, live case policy belongs to WP03, and chain execution is forbidden here.

## Context

The public Awaken production API currently returns a tDVV ELF/USDT pair and a route for 0.001 ELF. The Gateway's typed adapter cannot use that result because `dist/provider-skills/awaken-agent-kit.mjs` contains a CJS dependency path that attempts a dynamic `require("util")` from ESM. Existing tests import the bundle but do not invoke the affected export, so they pass for the wrong reason.

The chosen fix is a build-boundary compatibility shim using Node's `createRequire(import.meta.url)`, applied only where necessary to ESM provider bundles. Do not convert all output to CJS, patch `node_modules`, hand-roll an Awaken client, or broaden the read export list.

Start using the exact workspace and branch returned by:

```bash
spec-kitty agent action implement WP01 --agent codex --mission 15-production-live-case-readiness-01KZNBGF
```

You are not alone in the codebase. Preserve unrelated edits, touch only the owned files, and create at least one English git-cz + Emoji implementation commit. Do not push.

## Branch Strategy

- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Execution branch/worktree: use only the lane returned by Spec Kitty and its `lanes.json` metadata.
- WP01 may run in parallel with WP02; do not edit adapter files or WP02 tests.
- Remote operations are out of scope.

## Test Strategy

Follow RED -> GREEN -> REFACTOR. The RED test must call an existing built export and fail because the current runtime throws the observed dynamic-require error, not because a newly introduced helper or option is missing. All external HTTP/RPC behavior is served by a bounded loopback substitute; no production write or wallet access is allowed.

### Subtask T001: Add RED executable Awaken bundle regression

**Purpose**: Demonstrate that the current built Awaken bundle imports successfully but fails when the curated read export is invoked.

**Steps**:

1. Extend `tests/provider-contract/built-runtime-provider-smoke.test.ts` through the existing build/import surface.
2. Build the provider bundles exactly as production does; do not import TypeScript source or mock the bundle module.
3. Start a loopback HTTP/RPC fixture with bounded production-shaped responses for:
   - tDVV ELF/USDT pair discovery;
   - exact input of `100000` atomic ELF (0.001 ELF);
   - route output of `65` atomic units;
   - any view calls the official read helper requires.
4. Invoke the existing curated Awaken pair and quote exports.
5. Assert the pre-fix run is RED at export execution with the current dynamic `require` symptom.
6. Also prove plain import still succeeds so the test distinguishes importability from executability.
7. Drain request bodies, close server handles, restore environment variables, and avoid fixed ports.
8. Record the exact failing test name and failure message in the WP activity handoff.

**Files**:

- `tests/provider-contract/built-runtime-provider-smoke.test.ts`

**Validation**:

```bash
pnpm build:provider-skills
pnpm exec vitest run tests/provider-contract/built-runtime-provider-smoke.test.ts
```

The first run must fail for the observed runtime bug. A test that only checks export names is insufficient.

### Subtask T002: Add selective Node ESM createRequire compatibility

**Purpose**: Supply Node-compatible `require` semantics to affected ESM bundles without changing provider APIs or admitting write code.

**Steps**:

1. Extend the bundle descriptor or `bundle()` options in `scripts/build-provider-skills.mjs` so ESM compatibility is explicit and reviewable.
2. Inject a collision-resistant banner that imports `createRequire` from `node:module` and binds `require` from `import.meta.url`.
3. Apply the banner only to ESM provider bundles that need dependency compatibility. Do not add it to the existing AELF node CJS bundle.
4. Keep `platform: "node"`, `target: "node20"`, output names, staging/publish atomicity, and plugin behavior unchanged.
5. Do not externalize broad dependencies merely to hide the failure; the resulting bundle must remain self-contained under the current packaging contract.
6. Keep the function single-purpose. If descriptor fields are added, name them by behavior rather than by one provider.
7. Rebuild twice and confirm deterministic output set and cleanup of unexpected bundle files.
8. Run the RED test and require it to become GREEN without relaxing its real export call.

**Files**:

- `scripts/build-provider-skills.mjs`
- `tests/provider-contract/built-runtime-provider-smoke.test.ts`

**Validation**:

```bash
pnpm build:provider-skills
pnpm exec vitest run tests/provider-contract/built-runtime-provider-smoke.test.ts
pnpm typecheck
```

### Subtask T003: Exercise every Mission 15 curated read export in runtime smoke

**Purpose**: Prevent another import-only or unused-export false positive across Awaken, TomorrowDAO, and eForest reads consumed by the mission.

**Steps**:

1. Extend `scripts/provider-sdk-smoke.mjs` with loopback routes for the production-shaped read contracts used by Mission 15.
2. Import built runtime/adapters from `dist`, never source TypeScript.
3. Invoke at minimum:
   - Awaken pair and exact-input quote;
   - TomorrowDAO bounded proposal page and nested proposal detail;
   - eForest FT SEED quote module export.
4. Keep direct eForest NFT HTTP normalization out of this file if it is not bundle-backed; WP02 owns those behavior tests.
5. Assert request paths, query bounds, returned typed identity, and allowlisted public values.
6. Ensure provider errors contain no auth header, raw payload, stack, or private material.
7. Dispose every adapter and close every server even when one assertion fails.
8. Update the final JSON smoke summary so the invoked providers/exports are visible and deterministic.

**Files**:

- `scripts/provider-sdk-smoke.mjs`

**Validation**:

```bash
pnpm test:provider-runtime
```

### Subtask T004: Prove read-only bundle contents and provider runtime gates

**Purpose**: Verify the compatibility fix did not enlarge the capability or secret surface.

**Steps**:

1. Extend `tests/provider-contract/domain-provider-bundles.test.ts` to assert the exact curated export allowlists used by runtime smoke.
2. Preserve existing forbidden-marker and package-boundary assertions for signer context, private key, wallet access, send, approve, generic dispatch, and provider write helpers.
3. Add a non-vacuity assertion: each export claimed by the smoke summary must have been invoked through an observable loopback request or deterministic return.
4. Perform a deletion check by temporarily disabling the compatibility banner or one real export call and show the focused test fails.
5. Restore code after the deletion check; never commit the deletion mutation.
6. Run provider bundle, runtime smoke, typecheck, build, dependency audit, architectural boundary, and secret gates.
7. Inspect `git diff --name-only`; only the four owned files may change.
8. Commit the implementation and report RED/GREEN/deletion evidence.

**Files**:

- `tests/provider-contract/domain-provider-bundles.test.ts`
- all WP01 owned files for final verification

**Validation**:

```bash
pnpm exec vitest run tests/provider-contract/domain-provider-bundles.test.ts tests/provider-contract/built-runtime-provider-smoke.test.ts
pnpm test:provider-runtime
pnpm typecheck
pnpm build
pnpm exec vitest run tests/architectural/domain-provider-boundary.test.ts
pnpm audit:dependencies
pnpm secret:scan
```

## Definition of Done

- A stable pre-fix test failed during real Awaken export invocation for the observed dynamic-require error.
- The selective Node ESM compatibility fix makes that same test pass.
- Runtime smoke executes every bundle-backed Mission 15 read export, not just imports it.
- Bundle exports remain closed and contain no signer/wallet/write/generic dispatcher surface.
- Loopback fixtures are bounded, production-shaped, deterministic, and fully cleaned up.
- Focused, build, typecheck, architecture, dependency, and secret gates pass.
- A deletion check proves the regression is non-vacuous.
- Only owned files changed and at least one implementation commit exists.
- No wallet, approval, signing, broadcast, Mobile request, production write, or remote push occurred.

## Risks And Mitigations

- **Global require pollution**: apply compatibility per bundle and use a collision-resistant binding.
- **False smoke**: require observable calls and typed results for every declared export.
- **Capability creep**: retain exact entrypoints and forbidden export/content tests.
- **Hanging tests**: use loopback, timeouts, cleanup in `finally`, and no fixed ports.
- **Provider-shape ownership leak**: leave detailed response normalization to WP02.

## Reviewer Guidance

Reject if the test imports source instead of the built bundle, the fix converts all bundles to CJS, `node_modules` is patched, a real export is not invoked, write/signer exports appear, cleanup is unreliable, or the RED proof is a missing-new-symbol error. Independently run the focused tests and one deletion check, inspect bundle exports/content, and verify the diff is confined to WP01 ownership.


## Activity Log

- 2026-08-10T09:09:43Z – codex:gpt-5.6-sol:implementer:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T09:33:29Z – codex:gpt-5.6-sol:implementer:implementer – shell_pid=36223 – Ready for review at 3470f71. RED: 'executes the built Awaken pair and exact-input quote exports' failed with Dynamic require of util is not supported in plain Node ESM. GREEN: focused bundle/runtime 6/6; provider runtime; typecheck/lint/build; architecture 2/2; dependency audit policy-compliant; secret scan clean. Deletion check disabling compatibility reproduced the same failure and restore passed. Implementation diff is exactly four WP01 owned files; no chain write, wallet, Mobile approval, push, or merge. ruff diff-scoped check: no changed Python files, exit 0.
- 2026-08-10T09:34:46Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T09:49:37Z – user – shell_pid=36223 – Review passed: fixed commit 3470f71 is confined to WP01 ownership; built Awaken reads execute under Node ESM; exact read-only exports, deterministic output, live callers, deletion sensitivity, focused/full/typecheck/build/architecture/dependency/secret gates verified.
