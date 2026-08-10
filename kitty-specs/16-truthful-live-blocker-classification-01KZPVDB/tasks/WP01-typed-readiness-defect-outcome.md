---
work_package_id: WP01
title: Typed readiness defect outcome
dependencies: []
requirement_refs:
- C-001
- C-003
- FR-001
- FR-003
- NFR-001
- NFR-003
- NFR-005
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
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/domain/live-case-readiness.ts
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/domain/live-case-readiness.ts
- src/services/live-case-readiness-service.ts
- tests/unit/live-case-readiness-service.test.ts
role: implementer
tags: []
shell_pid: "36223"
---

# WP01: Typed readiness defect outcome

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If the profile cannot be loaded, stop and report the exact profile error before editing code.

---

## Objective

Correct the readiness boundary so an unavailable or failed typed read remains an internal defect observation instead of becoming an external prerequisite claim. A thrown reader, abort timeout, normalization failure, or composition failure must produce `DEFECT(READ_FACT_UNAVAILABLE, traceId)`. A successfully formed typed fact set continues through `evaluateLiveCaseReadiness()` and may still produce `READY` or one exact `BLOCKED_EXTERNAL` prerequisite.

This package owns only the domain readiness result, the bounded read service, and their unit tests. It does not change the runner, private ledger, publisher, docs, or live evidence; WP02 consumes the approved outcome.

## Context

Mission 15's post-merge review proved that `LiveCaseReadinessService.evaluate()` catches every reader exception and calls `blocked("ENDPOINT")`. That behavior is then misinterpreted downstream. The service already has a closed fourteen-case reader registry, `pageSize <=20`, `providerTimeoutMs <=15000`, no READY cache, and typed identity checks. Preserve those protections.

The central distinction is evidence formation:

- A reader returns complete typed facts and `binding.endpointReady=false`: the gate has evidence for `BLOCKED_EXTERNAL/ENDPOINT`.
- A reader rejects, times out, or cannot normalize a response: no trusted fact exists, so the only truthful result is `DEFECT`.

Start using the exact command supplied by Spec Kitty for this WP. Do not edit in the primary checkout.

```bash
spec-kitty agent action implement WP01 --agent codex --mission 16-truthful-live-blocker-classification-01KZPVDB
```

## Branch Strategy

- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Dependencies: none
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Execution location: the lane/worktree recorded in `lanes.json`, never an improvised worktree
- Commit requirement: at least one English git-cz + Emoji implementation commit
- Remote constraint: no push and no merge to `main`

## Design Boundaries

1. `src/domain/live-case-readiness.ts` owns the discriminated result union and closed defect code.
2. `src/services/live-case-readiness-service.ts` owns reader invocation, timeout, safe trace creation, and conversion of failed reads.
3. The caught error object is never returned, interpolated, logged, persisted, or attached as `cause`.
4. Provider-specific payload classification does not move into this service. A reader either supplies the existing typed fact or fails.
5. Do not add prepare, approve, sign, send, broadcast, wallet, repository, or publisher dependencies.

### Subtask T001: Capture all fourteen false blocker paths through stable entry points

**Purpose**: Prove RED from the current public service behavior rather than from a not-yet-existing API.

**Steps**:

1. Add a table over `LIVE_CASE_CATALOG` and the corresponding existing fake reader binding.
2. For each row, make exactly that reader reject with a sentinel raw/private-looking error message.
3. Call the existing `LiveCaseReadinessService.evaluate({caseId,evaluatedAt})` entry point.
4. Set the desired behavioral assertion to a non-external defect outcome. If the new discriminant is not yet importable, assert through the returned object's existing structural fields so collection succeeds on the unfixed revision.
5. Run the test before production edits and capture that it fails because the actual value is `BLOCKED_EXTERNAL/ENDPOINT`, not because a new symbol is missing.
6. Keep each row deletion-sensitive: every catalog binding must execute once and no adjacent reader may be called.

**Validation**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts --testNamePattern "reader failure"
```

### Subtask T002: Define the closed internal DEFECT readiness outcome

**Purpose**: Give failed evidence formation an exhaustive, non-public domain representation.

**Steps**:

1. Extend `LiveCaseReadinessResult` with a frozen variant carrying:
   - `status: "DEFECT"`
   - `defectCode: "READ_FACT_UNAVAILABLE"`
   - `traceId: string`
2. Define the code through a closed readonly tuple/type, not a free-form string.
3. Keep `LiveCasePrerequisiteCode` and `livePrerequisiteNextAction()` unchanged for successful typed gate evaluation.
4. Add a bounded trace validator or construction rule. Prefer a UUID/opaque identifier with a strict maximum length and safe character set.
5. Do not widen `PUBLIC_EVIDENCE_STATUSES`; this result is internal only.
6. Let TypeScript expose every downstream non-exhaustive branch for WP02; do not preemptively edit files outside this WP.

**Acceptance Checks**:

- A `DEFECT` cannot carry `prerequisiteCode` or `nextAction` in its type.
- `BLOCKED_EXTERNAL` still requires both fields.
- No raw error/payload field exists in the union.

### Subtask T003: Convert bounded reader failures to safe defects

**Purpose**: Stop the service from fabricating external root cause while retaining an exact correlation identity.

**Steps**:

1. Replace the broad catch return with a small `defect()` factory.
2. Generate or inject only safe trace identity. Make tests deterministic without making production use a constant trace for every incident.
3. Catch reader rejection and `readWithAbort()` timeout at the existing boundary.
4. Discard the caught value. Never call `String(error)`, use `error.message`, serialize `cause`, or copy stack/URL/payload data.
5. Return `{caseId,result:defect(...)}` and continue to use the existing service evaluation type.
6. Verify repeated failures create valid identities and repeated READY calls remain uncached.
7. Keep constructor/public input validation errors as existing thrown `LiveCaseReadinessServiceError`; invalid caller input is not a provider read defect.

**Security Cases**:

- Raw error contains a credential-like token.
- Raw error contains `https://`, a local path, and a stack.
- Abort reason is an implementation-specific DOM exception.

None may appear in the returned object.

### Subtask T004: Preserve typed external prerequisites and timeout limits

**Purpose**: Ensure the fix does not hide real, successfully observed external gaps.

**Steps**:

1. Add a typed fact fixture with `binding.endpointReady=false`; require exact `BLOCKED_EXTERNAL/ENDPOINT`.
2. Preserve typed `CASE_IDENTITY`, `FRESHNESS`, `CONTRACT_SET`, rights, asset, balance, and allowance decisions.
3. Keep page size rejection above 20 and provider timeout rejection above 15000 ms.
4. Keep timeout at or below the configured bound and return `DEFECT`, never throw raw timeout detail.
5. Keep TOKEN-01 quote binding creation reachable only after a typed `READY` result.
6. Keep `evaluateAll()` canonical and sequential; one defect produces one row without preventing later reads.
7. Run all current positive and negative readiness tests, updating only assertions whose old meaning was the false blocker defect.

### Subtask T005: Prove deletion sensitivity and focused quality gates

**Purpose**: Show the regression cannot silently return when the catch or union branch is removed.

**Steps**:

1. Temporarily restore `blocked("ENDPOINT")` for caught failures and run the fourteen-row regression; require failure for the original symptom.
2. Temporarily remove one reader mapping or defect branch and prove completeness/exhaustiveness coverage fails.
3. Restore the correct implementation before any commit.
4. Run focused tests, typecheck, build, architecture, security, dependency audit, secret scan, and diff check.
5. Confirm only the three owned files changed.
6. Commit with an English git-cz + Emoji message and record RED, GREEN, mutation, and gate results in the WP activity history.

**Commands**:

```bash
pnpm exec vitest run tests/unit/live-case-readiness-service.test.ts
pnpm typecheck
pnpm build
pnpm exec vitest run tests/architectural
pnpm test:security
pnpm audit:dependencies
pnpm secret:scan
git diff --check
```

## Definition of Done

- All fourteen reader exceptions are deletion-sensitive and return `DEFECT`, never `BLOCKED_EXTERNAL`.
- The defect code and trace identity are closed, bounded, and contain no raw cause.
- Successfully formed typed facts retain their exact READY/external prerequisite semantics.
- Existing page, timeout, identity, freshness, and quote guards remain intact.
- No public enum, runner, publisher, write path, Mobile path, or docs are changed.
- Focused/static/security gates pass and at least one implementation commit exists.

## Risks And Mitigations

- **Raw cause leak**: ignore the caught value and test adversarial error strings.
- **Typed endpoint regression**: explicit successful-fact `endpointReady=false` test.
- **Non-exhaustive consumers**: use a discriminated union and let typecheck identify WP02 work.
- **Trace collisions**: production-safe generated opaque ID with injectable deterministic test source if needed.
- **Overbroad catch**: keep request validation outside the reader try/catch.

## Reviewer Guidance

Reject if any reader rejection still becomes an external prerequisite, if `DEFECT` can carry prerequisite text, if raw error content reaches the result, if a typed `endpointReady=false` fact is no longer blocked externally, or if the RED test depended on importing only a newly added symbol. Independently restore the old catch return and verify the behavioral test fails.

## Activity Log

- 2026-08-10T22:34:55Z – codex – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T22:45:25Z – codex – shell_pid=36223 – Ready for independent review: implementation 5c5077a plus lane-metadata cleanup 72fe281. RED: all 14 stable service reader failures returned false BLOCKED_EXTERNAL/ENDPOINT. GREEN: focused 65/65, typecheck, build, architecture 2/2, security 91/91 plus secret health 2/2, dependency audit policy-compliant, secret scan and diff check pass. Mutation: restoring the old catch made all 14 regression rows fail and was reverted. No Python diff, so ruff diff-scoped check was not applicable. One documented out-of-map edit propagates the DEFECT union through scripts/live-acceptance.ts; WP02 still owns runner semantics.
- 2026-08-10T22:46:03Z – reviewer-renata – shell_pid=36223 – Started review via action command
- 2026-08-10T22:48:23Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T22:48:47Z – codex – shell_pid=36223 – Started implementation via action command
- 2026-08-10T23:04:18Z – codex – shell_pid=36223 – Cycle-2 ready: f9615e3 fails closed on production readiness DEFECT before reservation/domain-enable/prepare/approval/sign/send/broadcast. RED reproduced COMPLETE/0; GREEN 199/199 focused and 2089 full; mutation and all declared gates passed.
- 2026-08-10T23:06:52Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T23:19:32Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T23:23:56Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T23:40:51Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Cycle-3 ready: acea0f2 moves readiness revalidation before reservation/domain enable and adds exact closed-contract mirrors. RED reproduced reservation/domain side effects; GREEN 201/201 focused and 2091 full; dual mutations and all gates passed.
- 2026-08-10T23:41:43Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T23:52:57Z – user – shell_pid=36223 – Arbiter approval: independent cycle-3 Reviewer Renata found no blockers and approved acea0f2 after 201 focused, 2091 full, static/build/security gates, contract round-trip, and three deletion-sensitive mutations. Override is limited to the stale latest cycle-2 rejected artifact because the generated cycle-3 approve prompt provides no approved-artifact writer.
