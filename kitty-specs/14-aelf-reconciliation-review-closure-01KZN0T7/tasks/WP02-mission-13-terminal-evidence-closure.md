---
work_package_id: WP02
title: Mission 13 terminal evidence closure
dependencies:
- WP01
requirement_refs:
- FR-008
- FR-009
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts live on codex/14-aelf-reconciliation-review-closure. Spec Kitty allocates the computed evidence lane after approved WP01; changes merge back to codex/14-aelf-reconciliation-review-closure only.
subtasks:
- T006
- T007
- T008
- T009
- T010
agent: codex
history: []
agent_profile: curator-carla
authoritative_surface: kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/
create_intent:
- kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/issue-matrix.md
execution_mode: planning_artifact
model: ''
owned_files:
- kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/acceptance-matrix.json
- kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/meta.json
- kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/tasks.md
- kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/issue-matrix.md
role: curator
tags: []
---

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the `curator-carla` profile before reading or changing artifacts. Follow its provenance, consistency, classification, and audit guidance.

- **Profile**: `curator-carla`
- **Role**: `curator`
- **Agent/tool**: `codex`

## Objective

Close Mission 13's governance hard-gate findings after WP01 has been independently approved. Reconstruct useful current acceptance evidence, add a terminal issue matrix, and synchronize completed task markers. Preserve every historical review/event artifact and make chronology explicit: original accept, squash overwrite, post-merge FAIL, Mission 14 remediation.

Do not edit source code or tests in this WP. Do not claim the first post-merge review passed. Do not update Mission 13 before WP01 approval provides a real implementation commit and review reference.

## Context

Mission 13 commit `514acbe` contained an accepted metadata record and substantive PASS matrix. Later squash commit `a174568` overwrote them with stale pre-accept placeholders. Post-merge review commit `53fa16c` correctly records FAIL due alias ambiguity, missing Mission 13 issue matrix, stale acceptance evidence, and unchecked WP02 markers. Mission 14 WP01 addresses the runtime defect; this WP makes current artifacts reflect that resolution without erasing the failure.

Spec Kitty status is authoritative for lane state: Mission 13 WP01/WP02 are already `done`. Historical `mission-review-report.md`, `status.events.jsonl`, and review-cycle files are outside ownership and strictly read-only.

Start only after WP01 is approved, using:

```bash
spec-kitty agent action implement WP02 --agent codex --mission 14-aelf-reconciliation-review-closure-01KZN0T7
```

You are not alone in the codebase. Preserve unrelated changes and stay within the four owned Mission 13 files.

## Branch Strategy

- Planning/base: `codex/14-aelf-reconciliation-review-closure`
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Dependency: approved WP01 implementation and review evidence.
- Execution: use only the worktree/lane returned by Spec Kitty.
- Commit: at least one English git-cz + Emoji artifact implementation commit.
- Remote: no push; no `main` merge.

## Subtask T006: Reconcile accepted metadata and criteria

**Purpose**: Replace stale placeholders with truthful current evidence while retaining original identity and acceptance history.

**Steps**:

1. Read current Mission 13 `meta.json` and `acceptance-matrix.json` plus the versions at commit `514acbe`.
2. Preserve current `mission_number=13`, slug, purpose, topology, target branch, and other identity fields.
3. Restore original `accepted_at`, `accepted_by`, `accepted_from_commit`, `acceptance_mode`, and `acceptance_history` exactly; do not invent timestamps or actors.
4. Populate all eight FR criteria with concrete descriptions and evidence. For FR-005, explicitly state:
   - first post-merge review found provider alias ambiguity;
   - Mission 14 WP01 fixed it;
   - cite the real approved implementation/review/focused test evidence.
5. Set the current overall verdict only after all criteria are supported by the approved fix.
6. Keep negative invariants concrete, repository-relative, and free of lane paths or private prerequisites.
7. Validate JSON syntax and exactly eight unique FR rows.

**Validation**:

```bash
jq . kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/meta.json
jq . kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/acceptance-matrix.json
```

## Subtask T007: Add the terminal issue matrix

**Purpose**: Satisfy the mission-review hard gate with traceable disposition for every persisted finding.

**Steps**:

1. Create `issue-matrix.md` with the standard columns: Issue, Title, Verdict, Evidence ref.
2. Include at least:
   - alias ambiguity / FR-005 defect;
   - missing issue matrix gate;
   - acceptance/meta squash overwrite;
   - stale WP02 completion markers.
3. Use `fixed` only where this WP or approved WP01 provides concrete evidence.
4. Cite Mission 13 FAIL report, Mission 14 slug, actual commits/tests/review references, and the corrected artifact paths.
5. Do not use empty, `unknown`, `pending`, or `in-mission` verdicts.
6. Do not use a bare `deferred-with-followup`; any deferral requires a precise follow-up handle and is expected to be unnecessary here.

**Validation**:

```bash
test -f kitty-specs/13-aelf-public-node-reconciliation-01KZMSBZ/issue-matrix.md
```

Manually verify each verdict belongs to the terminal allowlist and each evidence reference is resolvable locally.

## Subtask T008: Synchronize WP02 completion markers

**Purpose**: Align the human-readable task plan with authoritative Kitty state.

**Steps**:

1. Run Mission 13 task status and confirm both WPs remain `done`.
2. In Mission 13 `tasks.md`, change only T006-T010 from unchecked to checked.
3. Do not rewrite task descriptions, ownership, requirement refs, implementation sketches, or WP01 markers.
4. Confirm exactly five markers changed and no new pending marker remains for completed WP02.

**Validation**:

```bash
spec-kitty agent tasks status --mission 13-aelf-public-node-reconciliation-01KZMSBZ
```

## Subtask T009: Prove historical evidence immutability

**Purpose**: Demonstrate that closure is additive/current-state repair rather than history rewriting.

**Steps**:

1. Record hashes or `git diff --quiet` checks for these read-only files before and after changes:
   - Mission 13 `mission-review-report.md`;
   - `status.events.jsonl`;
   - WP01 `review-cycle-1.md`, `review-cycle-2.md`, `review-cycle-3.md`;
   - `retrospective.yaml`.
2. Confirm the FAIL verdict and its original findings remain present.
3. Confirm Mission 12 `M12-POST-001` remains `fixed` and is not edited by this WP.
4. Ensure current artifact prose describes chronology without claiming the original post-merge review passed.
5. Fail the WP if any read-only historical file differs.

## Subtask T010: Run hard gates and prepare review

**Purpose**: Produce terminal, privacy-safe evidence suitable for Mission 14 acceptance and later mission review.

**Steps**:

1. Validate JSON/Markdown, terminal issue verdicts, acceptance row count, and completed task markers.
2. Run `git diff --check` and `pnpm secret:scan`.
3. Inspect for `TODO`, placeholder acceptance descriptions, `pending`, `unknown`, surviving `in-mission`, personal paths, credentials, wallet addresses, or signed bytes.
4. Confirm `git diff --name-only` includes only the four owned files.
5. Create an English git-cz + Emoji commit.
6. Mark T006-T010 done and provide the exact diff/commit/gate evidence to independent review.

**Validation**:

```bash
git diff --check
pnpm secret:scan
```

## Definition of Done

- Mission 13 has eight concrete current acceptance criteria and original accept metadata.
- FR-005 truthfully records the first review failure and approved Mission 14 remediation.
- Issue matrix exists and every row has a terminal verdict plus precise evidence.
- T006-T010 are checked and Mission 13 status remains 2/2 `done`.
- FAIL report, status events, review cycles, retrospective, and Mission 12 issue matrix are byte-identical.
- No placeholder, personal path, secret, wallet identity, or signed material is added.
- Only four owned files changed and an implementation commit exists.

## Risks And Mitigations

- **False historical PASS**: distinguish original accept from later FAIL and current remediation explicitly.
- **Metadata clobber**: merge original acceptance fields into current identity rather than replacing the file wholesale.
- **Premature evidence**: require approved WP01 commit/review references before edits.
- **History rewrite**: hash/read-only-check every historical artifact before and after.
- **Path leakage**: use repository-relative paths only and run tracked secret scan.

## Reviewer Guidance

Reject if any acceptance row is placeholder/pending, FR-005 hides the first review failure, issue verdicts are non-terminal, evidence references are invented, Mission 13 identity/number changes, or any historical file is modified. Independently verify WP01 approval, compare against commit `514acbe`, run Mission 13 status, issue-matrix hard gate, JSON parsing, diff check, and secret scan.
