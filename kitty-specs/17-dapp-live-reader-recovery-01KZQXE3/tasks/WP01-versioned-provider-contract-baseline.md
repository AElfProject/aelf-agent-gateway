---
work_package_id: WP01
title: Versioned provider contract baseline
dependencies: []
requirement_refs:
- FR-001
- FR-007
- NFR-002
- NFR-003
- NFR-007
- NFR-008
- C-002
- C-003
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T001
- T002
history: []
agent_profile: node-norris
execution_mode: code_change
authoritative_surface: tests/provider-contract/provider-contract-provenance.test.ts
create_intent:
- tests/provider-contract/provider-contract-provenance.test.ts
owned_files:
- tests/fixtures/provider-contracts/**
- tests/provider-contract/domain-provider-bundles.test.ts
- tests/provider-contract/provider-contract-provenance.test.ts
- scripts/build-provider-skills.mjs
role: implementer
tags: []
agent: "codex:gpt-5:reviewer-renata:reviewer"
shell_pid: "36223"
---

# WP01: Versioned provider contract baseline

## Objective

Encode compact, non-secret contract fixtures for the exact-pinned Awaken, TomorrowDAO, eForest and aelf-node reads used by this mission. Prove curated exports and identity invariants are executable in Gateway tests.

## Tasks

### T001: Record provenance

Record provider, exact package version, public source repo, upstream test/tool/function and minimal request/response shape. Do not copy credentials, raw live responses, paths, signed data or write APIs.

### T002: Add deletion-sensitive tests

Assert every mission-required curated read export exists, is callable and is represented by one fixture. Delete/mutate one export and one required fixture invariant to prove RED, then restore.

## Verification

Run provider bundle, provider runtime, provenance, dependency audit and secret scan tests. Commit at least one English git-cz + Emoji implementation commit.

## Reviewer Guidance

Reject if fixtures become runtime defaults, omit version/source traceability, include provider-native secrets, or allow generic dispatch/write/signer exports.

## Activity Log

- 2026-08-11T08:26:44Z – codex – shell_pid=36223 – Assigned agent via action command
- 2026-08-11T08:38:54Z – codex – shell_pid=36223 – Implementation 0829bce ready: RED 5/5 missing fixtures; mutation caught removed Awaken identity invariant and broken TomorrowDAO export; GREEN focused 8/8, provider-contract 445 pass/1 skip, security 91/91, typecheck, build, dependency audit and secret scan pass. Charter code-review-checklist selector is absent; loaded project charter used for self-review.
- 2026-08-11T08:40:08Z – codex – shell_pid=36223 – Ready for review: versioned non-secret provider fixtures, callable aelf-node read exports, deletion-sensitive provenance contract
- 2026-08-11T08:41:33Z – codex – shell_pid=36223 – Started review via action command
- 2026-08-11T08:51:49Z – codex – shell_pid=36223 – Review cycle 1 rejected: invalid upstream provenance anchors and missing deletion-sensitive request/source-reference assertions; see review-cycle-1.md
- 2026-08-11T08:57:51Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T09:21:46Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 ready at f71764e: corrected TomorrowDAO exact unit/function refs; mapped eForest v0.4.3 generic action/schema provenance to exact Gateway production bindings; closed-contract equality now pins every source ref and per-read request/response field. RED evidence: deleting Awaken quote amountIn failed 1/5; substituting the TomorrowDAO proposal-list unit ref with the invalid integration ref failed 1/5; both restored. GREEN: focused 8/8, provider 445 pass/1 skip, full 2078 pass/19 skip, provider runtime ok, security 91/91 plus secret health 2 pass/6 skip, typecheck/build/project dependency audit/secret scan/diff check pass; source-anchor audit exit 0; ruff had no changed Python files. Raw pnpm audit still reports pre-existing Vitest/Vite transitive advisories; project dependency policy audit passed.
- 2026-08-11T09:23:26Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T09:36:07Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Review cycle 2 rejected: four eForest gateway-production refs pin a local-only commit that is not fetchable from the declared public repository; see review-cycle-2.md
- 2026-08-11T09:43:24Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T10:02:49Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 3 ready at e35fd8d: removed unreachable Gateway SHA and pinned eForest provider-native collection/item/listing contracts to public forest-server commit 46b36dbb32cfc95caa2cc0ac5099c15476e35ea2 (tag v2.35.1). Clean empty-repo fetch passed; 12 unique controller/input/DTO/test anchors passed. Raw provider response fields are separated from Gateway-derived fields; normal tests remain offline and exact closed equality remains deletion-sensitive. RED: old fixture failed 1/5; mutating official SHA failed 1/5; deleting collection maxResultCount failed 1/5. GREEN: focused 5/5; provider-contract 445 pass/1 skip; full 2078 pass/19 skip; provider runtime build/smoke ok; security 91/91 plus secret health 2 pass/6 skip; typecheck/build/dependency policy/secret scan/diff check pass; ruff diff-scoped: no changed Python files, exit 0. Raw pnpm audit still reports pre-existing Vitest/Vite dev-transitive PostCSS/Nanoid advisories; lockfile unchanged and project policy audit passed. WP04 handoff: current EforestRuntimeSdk drifts from official DTOs (collection itemTotal; item nftSymbol, owner.address and nested nftCollection; listing numeric/time fields) and must normalize the pinned provider contract rather than redefine this fixture.
- 2026-08-11T10:03:14Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Ready for review: public immutable eForest provider contract with closed raw and derived field provenance
- 2026-08-11T10:05:38Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T10:13:41Z – root-arbiter – shell_pid=36223 – Approved after cycle 3 independent review: cycles 1-2 feedback fully remediated; public eForest SHA/tag/12 anchors clean-fetchable; raw/derived fields separated; offline mutations and focused/provider/runtime/security gates pass.
