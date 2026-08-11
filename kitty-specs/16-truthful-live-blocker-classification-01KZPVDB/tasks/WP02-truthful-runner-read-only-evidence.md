---
work_package_id: WP02
title: Truthful runner and read-only evidence
dependencies:
- WP01
requirement_refs:
- C-001
- C-002
- C-003
- C-004
- C-005
- C-006
- C-007
- C-008
- FR-002
- FR-003
- FR-004
- FR-005
- FR-006
- NFR-002
- NFR-004
- NFR-005
- NFR-006
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T006
- T007
- T008
- T009
- T010
- T011
- T012
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: src/domain/live-acceptance.ts
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/domain/live-acceptance.ts
- scripts/live-acceptance.ts
- scripts/publish-live-evidence.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/ops/live-acceptance-production-composition.test.ts
- tests/unit/live-evidence-sanitizer.test.ts
- tests/security/live-evidence-boundary.test.ts
- tests/security/production-readiness-boundary.test.ts
- tests/contract/live-read-evidence-contract.test.ts
- tests/contract/completion-audit.test.ts
- README.md
- docs/live-transaction-acceptance.md
- docs/live-transaction-acceptance-report.md
- docs/live-transaction-evidence.json
- docs/live-transaction-evidence.md
- docs/v0.3.0-agent-capabilities-live-checklist.md
- docs/completion-audit.md
- docs/security-review.md
role: reviewer
tags: []
shell_pid: "36223"
---

# WP02: Truthful runner and read-only evidence

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If the profile cannot be loaded, stop and report the exact profile error before editing code.

---

## Objective

Carry WP01's internal `DEFECT` outcome through the live runner, private ledger, public JSON/Markdown publisher, operator docs, and fresh no-Mobile exact-14 preflight without changing the public status enum. Read-only mode must record the affected case as `NOT_RUN/GATE_DEFECT/NOT_STARTED` and continue. Execution mode must fail closed before any write-capable action. Public evidence must contain a bounded Gateway/provider remediation action and no prerequisite or private cause.

This WP also removes the seven `caseId + ENDPOINT` rewrites identified by Mission 15 review and regenerates current evidence only after all automated gates pass.

## Context

WP01 makes reader failures distinguishable from typed prerequisites. Current runner code understands only `READY` and `BLOCKED_EXTERNAL`, private observation codes do not include `GATE_DEFECT`, and `projectPublicCase()` specializes seven `ENDPOINT` rows into unproved asset/authority/liquidity/fixture actions. Mission 15's public evidence therefore cannot be reused as proof after this semantic correction.

The approved operating boundary is strict:

- no `--execute`;
- no Mobile request;
- no domain enable, budget reservation, prepare, approval, signing, send, broadcast, replacement, or new effect;
- Token budget remains `UNAPPROVED`;
- no MainChain funding, SEED purchase, Token create, approval, or inference.

Start using the exact command supplied by Spec Kitty for this WP after WP01 approval.

```bash
spec-kitty agent action implement WP02 --agent codex --mission 16-truthful-live-blocker-classification-01KZPVDB
```

## Branch Strategy

- Planning/base branch: `codex/14-aelf-reconciliation-review-closure`
- Dependency base: approved WP01 result selected by Spec Kitty
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Execution location: computed lane/worktree from `lanes.json`
- Commit requirement: at least one English git-cz + Emoji implementation commit
- Remote constraint: no push and no merge to `main`

## Design Boundaries

1. `src/domain/live-acceptance.ts` owns private observation validation and allowlisted public projection.
2. `scripts/live-acceptance.ts` owns read-only continuation and execution fail-closed orchestration.
3. `scripts/publish-live-evidence.ts` must remain a deterministic projection; do not add heuristic error classification.
4. Private trace identity may support local diagnosis but does not cross the public evidence boundary.
5. Public status remains exactly `PASS | BLOCKED_EXTERNAL | NOT_RUN`.
6. Case identity cannot choose prerequisite semantics. Only the typed prerequisite code from the successful gate may do so.

### Subtask T006: Capture runner and public projection regressions

**Purpose**: Prove the false classification at stable runner/publisher boundaries before production changes.

**Steps**:

1. Add a runner regression using the existing `runLiveAcceptance()` or CLI boundary with a runtime whose `readCaseGate()` represents an unavailable read.
2. Keep the behavioral assertion on the resulting private/public status and prerequisite presence, not solely on importing `GATE_DEFECT`.
3. Add a sanitizer/publisher regression showing the affected case must become public `NOT_RUN` with no prerequisite.
4. Add table coverage that restores each of the seven old `caseId + ENDPOINT` pairs and requires no case-specific inferred action.
5. Run on the pre-fix runner/projection and record RED due to actual `BLOCKED_EXTERNAL` or fabricated next action.
6. Assert zero prepare, approval, sign, send, broadcast, domain enable, and Mobile calls in the failing scenario.

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-runner.test.ts tests/unit/live-evidence-sanitizer.test.ts
```

### Subtask T007: Add the private GATE_DEFECT ledger invariant

**Purpose**: Persist a safe terminal observation that cannot be confused with an external prerequisite or execution result.

**Steps**:

1. Add `GATE_DEFECT` to the closed private observation code set.
2. Define the valid row as:
   - `status: "NOT_RUN"`
   - `dispatchState: "NOT_STARTED"`
   - `observationCode: "GATE_DEFECT"`
   - optional bounded safe `traceId`
   - no `prerequisiteCode`, `prepareId`, transaction reference, confirmed effects, or verified read.
3. Update private ledger parsing/validation to reject every invalid field combination.
4. Ensure a transition from a previously initialized case clears stale prerequisite/write/read fields rather than spreading an old object.
5. Keep schema version compatible unless an actual persisted representation requires an explicit version decision; document any migration need before changing it.
6. Add positive and negative serialization tests without raw failure fixtures entering tracked output.

### Subtask T008: Continue read-only cases and fail execution closed

**Purpose**: Preserve exact-14 diagnostics while every write path remains unreachable.

**Steps**:

1. Extend `LiveRuntimeBoundary.readCaseGate()` with WP01's `DEFECT` variant.
2. In read-only mode, update the current case to `GATE_DEFECT`, persist, and continue with the next canonical case.
3. In execution mode, stop/fail closed on an initial or fresh defect before:
   - normal/Token budget reservation;
   - domain enable;
   - prepare;
   - local/Mobile approval;
   - signing, send, broadcast, or replacement.
4. Use the existing safe-close/finally path and finish write-disabled with all domain flags false.
5. Do not treat defect as READY, a generic external prerequisite, operator stop, confirmed failure, or pending reconciliation.
6. Keep one terminal row per case in read-only mode even when multiple independent readers fail.
7. Prove a defect on case N does not borrow fields from case N-1 and does not prevent case N+1 evaluation.

### Subtask T009: Remove case-derived ENDPOINT reinterpretation

**Purpose**: Make public projection lossless with respect to the private outcome class and exact typed prerequisite.

**Steps**:

1. Delete the `caseId + ENDPOINT` action map and its selection branch.
2. Keep the single generic bounded action for a real typed `ENDPOINT` prerequisite.
3. Add a bounded bilingual or established-style `GATE_DEFECT` observation telling the operator to repair or retry the Gateway/provider read.
4. Project a defect as public `NOT_RUN` without `prerequisite`, `traceId`, or raw cause.
5. Preserve typed prerequisite actions for `OWNED_ITEM`, `ACTIVE_PROPOSAL`, `LIQUIDITY`, `AUTHORITY`, and every other existing closed code.
6. Preserve public transaction reference/AelfScan and verified TOKEN-01 read rules for genuine PASS rows.
7. Require JSON/Markdown to agree on status and prerequisite presence/absence.

**Rejected shortcuts**:

- Renaming `ENDPOINT` text while retaining `BLOCKED_EXTERNAL` for exceptions.
- Adding public `BLOCKED_INTERNAL`.
- Inferring a likely prerequisite from case identity, domain, provider, or error message.

### Subtask T010: Prove exact-fourteen parity, privacy, and zero-write behavior

**Purpose**: Exercise the complete production-shaped responsibility boundary, not just pure projection helpers.

**Steps**:

1. Add a black-box production composition test using the existing CLI/runtime public boundary.
2. Substitute only outside provider/network/filesystem dependencies; do not patch inside-boundary runner/domain collaborators.
3. Fail one provider read and allow the other thirteen cases to return controlled typed outcomes.
4. Assert exactly fourteen unique rows in `LIVE_CASE_CATALOG` order.
5. Assert the failed row is `NOT_RUN`, has `GATE_DEFECT` privately, and no prerequisite publicly.
6. Count and require zero POST prepare/approval/send, worker signing/broadcast, domain-enable, effect, and Mobile requests.
7. Assert raw error strings, URLs, local paths, stack markers, credentials, private ledger path, and private trace identity are absent from JSON/Markdown.
8. Temporarily remove the defect continuation or restore one case rewrite; prove the black-box or public contract test fails, then restore.

**Focused Commands**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-runner.test.ts tests/ops/live-acceptance-production-composition.test.ts
pnpm exec vitest run tests/unit/live-evidence-sanitizer.test.ts
pnpm exec vitest run tests/security/live-evidence-boundary.test.ts tests/security/production-readiness-boundary.test.ts
pnpm exec vitest run tests/contract/live-read-evidence-contract.test.ts tests/contract/completion-audit.test.ts
pnpm typecheck
```

### Subtask T011: Run fresh no-Mobile read-only preflight and publish evidence

**Purpose**: Replace the untrustworthy Mission 15 observation with current, truthful, zero-write results.

**Hard Preconditions**:

1. WP01/WP02 focused and full automated gates are GREEN.
2. Candidate configuration reads `GATEWAY_WRITE_MODE=disabled` and all domain flags false.
3. Reviewed case plan contains the exact canonical fourteen cases.
4. Owner-only ledger and reviewed plan paths are external to tracked repository output.
5. Token budget is `UNAPPROVED`.

**Steps**:

1. Run the existing live CLI with explicit private ledger and reviewed plan paths and omit `--execute` entirely.
2. Do not pass execution acknowledgements, enable a domain, request Mobile, or authorize Token spend.
3. If configuration or prerequisites are unsafe, do not improvise. Record the exact safe blocker and keep public outcome truthful.
4. Publish through the existing evidence publisher only after the private ledger validates.
5. Verify exactly fourteen canonical rows and fresh timestamps/revision binding.
6. Verify no old seven-case inferred blocker text remains unless the same prerequisite is now proven by typed facts.
7. Reconcile effect counts against the starting snapshot and require zero new effect, prepare, approval, sign, send, broadcast, or Mobile request.
8. Verify final write-disabled/all-domain-false posture and Token budget `UNAPPROVED`.

If public provider state drifts, publish the current typed result or defect. Do not edit status to match expectations.

### Subtask T012: Synchronize docs and close all repository gates

**Purpose**: Keep living documentation aligned with the corrected observable contract and actual run.

**Steps**:

1. Update live acceptance matrix/report and checklist to distinguish:
   - PASS confirmed facts;
   - typed external prerequisites;
   - `NOT_RUN` Gateway/provider defect observations.
2. Update README/completion audit/security review where Mission 15's `ENDPOINT` claims or overall verdict are stale.
3. Keep wallet addresses and txId/AelfScan links public only where approved and relevant; never expose private material.
4. State explicitly that no Mobile, tDVV write, MainChain funding/purchase/create, or Token approval occurred in Mission 16.
5. Run the full repository gates serially.
6. Confirm secret scan covers source, tests, docs, evidence, and mission artifacts.
7. Commit code/tests/docs/evidence with an English git-cz + Emoji message and record real test counts/outcomes in activity history.

**Repository Gates**:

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
git diff --check
```

## Definition of Done

- Private defects are exactly `NOT_RUN/GATE_DEFECT/NOT_STARTED` with no prerequisite or write evidence.
- Read-only mode completes fourteen canonical rows despite a single-case defect.
- Execution mode cannot reach reservation, enable, prepare, approval, sign, send, or broadcast after defect.
- Public defect rows are bounded `NOT_RUN` rows with no prerequisite, trace, or raw cause.
- No `caseId + ENDPOINT` reinterpretation remains.
- JSON/Markdown parity and privacy tests are deletion-sensitive.
- Fresh live evidence comes from a no-`--execute`, no-Mobile, zero-write run and keeps Token budget `UNAPPROVED`.
- All relevant docs and full repository gates pass.
- Final posture is write-disabled/all domains false, no remote push/main merge occurred, and an implementation commit exists.

## Risks And Mitigations

- **Partial catalog**: exact set/order assertions on private and public rows.
- **Execution fallthrough**: call counters plus defect tests at initial and revalidation gates.
- **Stale fields**: construct/validate the defect row explicitly and reject prerequisite/write/read-success fields.
- **Public leak**: positive allowlist and adversarial raw error fixtures.
- **Stale evidence**: new run/revision/timestamps only after GREEN gates.
- **Provider drift**: publish current observation without manual status editing.
- **Token scope expansion**: assert UNAPPROVED and zero MainChain/write calls.

## Reviewer Guidance

Reject if the runner stops before all fourteen read-only rows, if execution reaches any write-capable call after defect, if a public defect has a prerequisite or trace, if any case-specific `ENDPOINT` inference survives, if evidence was generated with `--execute`, if TOKEN-02/03 imply authorization, or if old evidence timestamps/text are reused. Independently restore one old rewrite and remove defect continuation to prove focused tests fail.

## Activity Log

- 2026-08-10T23:54:35Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-11T03:22:25Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for independent review: commits f88ed328 and 980251c; full test 2098 passed/19 skipped; typecheck, build, contract, architecture, security, docs, dependency, secret, lint, and diff gates passed; exact-14 no-execute/no-Mobile evidence published with zero write effects.
- 2026-08-11T03:24:40Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T03:40:43Z – user – shell_pid=36223 – Moved to planned
- 2026-08-11T03:42:37Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T04:14:57Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for review: cycle-2 truthful Token defects, UNAPPROVED invariant, deletion-sensitive exact-14 evidence; focused 212 tests and mandatory typecheck/build/lint/contract/architectural/security/docs/dependency/secret/parity gates passed; ruff diff-scoped check: no changed Python files, exit 0.
- 2026-08-11T04:18:27Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T04:37:30Z – user – shell_pid=36223 – Review passed: cycle-2 fixes verified; truthful TOKEN-02/03 classification, UNAPPROVED invariant, exact-14 production continuation, full/focused/static/security/mutation gates all pass.
