---
work_package_id: WP07
title: Bounded no-Mobile live execution
dependencies:
- WP06
requirement_refs:
- FR-010
- FR-011
- FR-012
- FR-013
- FR-014
- NFR-005
- NFR-006
- NFR-007
- NFR-008
- NFR-009
- C-004
- C-005
- C-006
- C-007
- C-008
- C-009
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T014
- T015
- T016
history: []
agent_profile: node-norris
execution_mode: code_change
authoritative_surface: docs/live-transaction-evidence.md
create_intent: []
owned_files:
- docs/live-transaction-evidence.md
- docs/live-transaction-acceptance-report.md
- docs/v0.3.0-agent-capabilities-live-checklist.md
- README.md
role: implementer
tags: []
---

# WP07: Bounded no-Mobile live execution

## Objective

Execute only freshly READY ordinary tDVV cases, one at a time, through the existing LOCAL approval path; reconcile and publish exactly-one public evidence; leave every write flag disabled. Token MainChain writes remain excluded until the operator confirms the separate current cap.

## Tasks

### T014: Execute READY ordinary cases

Revalidate immediately before prepare. Enforce <=0.01 ELF per case and <=2 ELF aggregate including fee/reservation. Enable only one domain, use immutable preview and same-owner LOCAL approval, never Mobile.

### T015: Reconcile and publish

Wait for public confirmation. Publish test wallet address, bounded value/quantity, txId, AElfScan URL and exactly one effect. Do not retry pending/ambiguous broadcasts; do not replay CORE-01.

### T016: Close safely

Restore writes disabled/all flags false after every attempt. Preserve truthful blockers and the unapproved Token cap. Run the complete repository and evidence/privacy gates and record the actual case matrix.

## Verification

Check private ledger invariants, public JSON/Markdown parity, transaction visibility, duplicate-send counters, Mobile zero, budget totals and final configuration. Commit each reviewed implementation/fix cycle according to Kitty rules.

## Reviewer Guidance

Reject any execution without fresh READY, cap violation, Mobile request, duplicate effect, missing public reconciliation, Token write without explicit cap confirmation or enabled final posture.
