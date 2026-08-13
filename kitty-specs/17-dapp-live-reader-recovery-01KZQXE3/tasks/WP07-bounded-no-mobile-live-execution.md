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
assignee: "codex:gpt-5:node-norris:implementer"
agent: "codex:gpt-5:node-norris:implementer"
shell_pid: "495"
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

## Activity Log

- 2026-08-12T10:34:41Z – codex:gpt-5:node-norris:implementer – shell_pid=495 – WP06 approved after current-revision exact-14 read-only preflight. Begin WP07 only with explicit bounded no-Mobile execution planning; preserve Token UNAPPROVED and do not broadcast until prerequisites and budget approval are separately verified.
- 2026-08-12T10:45:50Z – codex:gpt-5:node-norris:implementer – shell_pid=1484 – Bounded execution attempt stopped fail-closed before prepare/send: current Gateway preview for CORE-01 has dynamic expiresAt, risk LOW, fee 305000 raw (0.00305 ELF), and a runtime payload hash; the reviewed external plan carried stale fee/risk/hash/fixed expiry, so runner returned STOPPED with rollbackVerified=true and PROVIDER_DRIFT/EXCEPTION boundary. Temporary ledger had no prepareId, approval, send, broadcast, or chain effect. No retry performed; Token remains UNAPPROVED. WP07 needs a newly reviewed run-bound plan/expiry binding before any execution.
- 2026-08-12T11:00:00Z – codex:gpt-5:node-norris:implementer – implementation commit 4704ed0 – corrected the run-bound preview contract: actual fee must be <= reviewed fee cap; runtime expiry must be canonical, future, and <= reviewed expiry upper bound; CORE-01 transfer payload hash is recomputed from the reviewed owner, wallet, addresses, amount, symbol, and normalized memo. Added regression coverage for fee/expiry drift and provider exceptions. Focused runner/composition tests 133/133; typecheck passed.
- 2026-08-12T11:14:20Z – codex:gpt-5:node-norris:implementer – fresh CORE-01 run-bound gate was attempted with 0.006 ELF value, 0.00305 ELF fee cap, 0.00905 ELF case cap, current expiry, same-owner LOCAL/no-Mobile acknowledgements, and the existing owner wallet. Preflight was READY and opening posture was write-disabled/all domains false/NYXID, but the typed case gate returned BLOCKED_EXTERNAL/ENDPOINT before prepare. No prepare, approval, signing, send, broadcast, Mobile request, or chain effect occurred; no ledger was persisted as a success. Token budget remains UNAPPROVED. Final runtime posture remained safe. Verification: focused ops/budget/evidence tests 178/178, typecheck, diff check, and secret scan passed.
- 2026-08-12T11:31:34Z – codex:gpt-5:node-norris:implementer – final fresh CORE-01 attempt with a new runId, idempotency key, expiry, and the existing approved test wallet stopped at the same typed `BLOCKED_EXTERNAL/ENDPOINT` gate before prepare. Direct `/balances` remained 200 with 1,300,000 raw (0.013 ELF), and independent nodes/EOA/worker/catalog readiness was ready; no prepare, approval, signing, send, broadcast, Mobile request, or chain effect occurred. WP07 remains in progress and must not publish a new PASS or txId evidence until the composition-level CORE reader gate is stable READY.
- 2026-08-13T03:35:14Z – codex:gpt-5 – fresh exact-14 no-Mobile preflight completed at revision `bac7e49a113aec0f95d3e7ed771bfeadcf8ae779` using the verified `local-operator` `2i5Sb...` wallet profile in an isolated candidate runtime. Results: `PASS=1` (`TOKEN-01`, `NYXQA` `AVAILABLE` at `2 ELF`, effect `0`), `NOT_RUN=1` (`CORE-01` retained as non-repeatable), `BLOCKED_EXTERNAL=12`, and zero targeted `GATE_DEFECT`. No ordinary tDVV case was `READY`; no LOCAL approval or write window was opened. Opening posture was write-disabled/all domains false/NYXID, Token budget `UNAPPROVED`, and prepare/approval/sign/send/broadcast/Mobile/effect counters were all zero. Public JSON/Markdown evidence was regenerated from the private ledger; evidence boundary/runner tests 140/140 and secret scan passed. WP07 remains in progress pending a fresh `READY` ordinary tDVV case and bounded execution.
