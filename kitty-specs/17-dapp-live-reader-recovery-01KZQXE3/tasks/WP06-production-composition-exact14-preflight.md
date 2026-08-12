---
work_package_id: WP06
title: Production composition and exact-14 preflight
dependencies:
- WP02
- WP03
- WP04
- WP05
requirement_refs:
- FR-007
- FR-008
- FR-009
- FR-012
- FR-013
- FR-014
- NFR-001
- NFR-002
- NFR-003
- NFR-004
- NFR-007
- NFR-008
- NFR-009
- C-004
- C-006
- C-008
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T011
- T012
- T013
shell_pid: "92425"
history: []
agent_profile: reviewer-renata
authoritative_surface: scripts/live-acceptance.ts
create_intent:
- docs/live-readonly-preflight-evidence.md
execution_mode: code_change
owned_files:
- scripts/live-acceptance.ts
- scripts/publish-live-evidence.ts
- tests/ops/live-acceptance-production-composition.test.ts
- tests/unit/live-evidence-sanitizer.test.ts
- docs/live-readonly-preflight-evidence.md
role: reviewer
tags: []
agent: "codex:gpt-5:reviewer-renata"
---

# WP06: Production composition and exact-14 preflight

## Objective

Wire WP02-WP05 through the real authenticated Gateway boundary, prove all fourteen production readers, and publish a fresh zero-write observation with no targeted `GATE_DEFECT`.

## Tasks

### T011: Compose recovered readers

Replace static/incomplete case facts with the reviewed routes and strict typed projections. Preserve Mission 16 DEFECT semantics and one external prerequisite per successful typed evaluation.

### T012: Prove exact-14 behavior

Add black-box request observations and deletion-sensitive tests for every domain path. Assert 14 canonical rows, JSON/Markdown parity, Token `UNAPPROVED`, no Mobile and zero write-capable calls.

### T013: Publish fresh evidence

After all automated gates pass, run the CLI without `--execute`, bind evidence to the tested revision and publish only allowlisted current results. Do not reuse Mission 16 timestamps or conclusions.

## Verification

Run focused ops/runner/evidence tests, full suite, typecheck, build, contract, architecture, security, docs, dependency, secret, parity and diff gates plus the exact-14 preflight.

## Reviewer Guidance

Reject any static targeted fact, missing route/export observation, inferred prerequisite, write/Mobile call, stale evidence or fewer/more than 14 rows.

## Activity Log

- 2026-08-11T15:41:33Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T16:52:38Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Ready for review: exact-14 focused, provider, security, full suite, diff and lint gates passed
- 2026-08-11T16:54:27Z – codex:gpt-5:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-11T17:16:05Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-11T17:37:57Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 commit 2dce924 passes focused, provider, security, contract, full-suite, build, runtime, docs, audit, catalog, completion and diff gates. T013 remains blocked: the current shell has no live Gateway identity, EOA, RPC, Awaken, TomorrowDAO, eForest or Token configuration; the existing localhost runtime cannot be used by the in-process-only CLI without operator-provided secret injection. No live evidence was published and no write-capable path was run.
- 2026-08-12T08:17:21Z – codex:gpt-5:node-norris:implementer – shell_pid=36223 – Cycle 2 implementation and automated gates are complete; T013 remains externally blocked because no current readonly live profile is configured. No live evidence or write path was run.
- 2026-08-12T08:19:09Z – codex:gpt-5:reviewer-renata – shell_pid=92425 – Started review via action command
- 2026-08-12T08:21:05Z – user – shell_pid=92425 – Cycle 2 automated composition passes, but T013 authoritative live preflight and current revision-bound evidence remain externally blocked by missing provider configuration.
- 2026-08-12T10:31:12Z – codex:gpt-5:reviewer-renata – shell_pid=99682 – Fresh current-revision read-only exact-14 preflight completed at 2026-08-12T10:27Z with repository-external 0600 ledger. Results: 14 canonical rows, PASS=1 (TOKEN-01 live eForest quote NYXQA AVAILABLE at 2 ELF, effect 0), BLOCKED_EXTERNAL=12, NOT_RUN=1 (CORE-01 intentionally not executed). Opening posture write-disabled, all domain flags false, baseline approval NYXID; token budget UNAPPROVED. No prepare, Mobile, approval, sign, send, broadcast, transaction effect, or CORE-01 replay. Public JSON/Markdown regenerated for revision 0a6181a; focused evidence/composition tests 45/45, secret scan and diff check pass.
- 2026-08-12T10:32:27Z – codex:gpt-5:reviewer-renata – shell_pid=92425 – Started review via action command
- 2026-08-12T10:34:24Z – user – shell_pid=92425 – Review passed after cycle 3 remediation: current-revision exact-14 read-only preflight and revision-bound public evidence verified. 14 rows (PASS=1 TOKEN-01 quote, BLOCKED_EXTERNAL=12, NOT_RUN=1 CORE-01 intentionally preserved); write-disabled opening posture, all domain flags false, Token budget UNAPPROVED, zero prepare/Mobile/approval/sign/send/broadcast/effect counters. Focused evidence/composition tests 45/45, secret scan and diff check pass; no sensitive values in public artifacts. Prior cycle-2 rejection is superseded by this fresh authoritative run.
