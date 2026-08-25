---
work_package_id: WP06
title: Controlled live fixture and exact-14 closure
dependencies:
- WP07
requirement_refs:
- C-002
- C-003
- C-004
- C-005
- C-006
- C-007
- C-008
- C-009
- C-010
- FR-001
- FR-003
- FR-005
- FR-009
- FR-010
- FR-011
- FR-012
- FR-013
- FR-014
- FR-015
- FR-016
- FR-017
- FR-018
- NFR-004
- NFR-005
- NFR-007
- NFR-008
tracker_refs: []
planning_base_branch: codex/18-test-assets-dao-nft-closure
merge_target_branch: codex/18-test-assets-dao-nft-closure
branch_strategy: Planning artifacts for this mission were generated on codex/18-test-assets-dao-nft-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/18-test-assets-dao-nft-closure unless the human explicitly redirects the landing branch.
subtasks:
- T028
- T029
- T030
- T031
assignee: ''
agent: "codex:gpt-5.6-sol:node-norris:implementer"
shell_pid: "4054"
history:
- timestamp: '2026-08-13T00:00:00Z'
  agent: codex
  action: Prompt generated via Spec Kitty tasks workflow
agent_profile: node-norris
authoritative_surface: docs/test-assets-live-evidence.json
create_intent:
- docs/test-assets-live-evidence.json
- docs/test-assets-live-evidence.md
- docs/test-assets-live-acceptance-report.md
execution_mode: code_change
owned_files:
- docs/test-assets-live-evidence.json
- docs/test-assets-live-evidence.md
- docs/test-assets-live-acceptance-report.md
- docs/live-transaction-evidence.json
- docs/live-transaction-evidence.md
- docs/live-transaction-acceptance-report.md
role: implementer
tags:
- live
- acceptance
---

# WP06: Controlled Live Fixture And Exact-14 Closure

## ⚡ Do This First: Load Agent Profile

Use `/ad-hoc-profile-load` to load `node-norris` as the implementer. Confirm WP05 and corrective WP07 are approved and every automated/release gate is green. Verify the tested WP07 revision descends from approved lane-e, not stale lane-f. Read all implementation/review records and the operator guide before touching a candidate runtime.

## Objective

Run a fresh read-only preflight in an isolated candidate, execute the confirmed fixture graph serially only while every gate remains READY and within the approved caps, rebuild canonical exact-14 evidence from chain truth, and finish with all writes disabled.

## Operator Authorization Already In Scope

The operator approved:

- public seller/buyer test wallet addresses, txIds, AElfScan URLs, public IDs, and effects;
- `NYXGOV`/fallback FT, `NYXART-0`/fallback NFT, the fixed amounts/supplies, one harmless DAO proposal/vote, listing/buy/return;
- AELF exposure up to `4.75 ELF` and tDVV exposure up to `0.25 ELF`;
- durable same-owner LOCAL approval with zero Mobile delivery.

Stop and request a new decision before changing asset scope, wallet roles, either hard cap, symbol fallback lists, proposal effect, irreversible chain semantics, or adding main-chain funding.

## Live Safety Boundary

- Use the existing two disposable EOA profiles without reading, printing, copying, or committing secrets/password sources.
- Use an isolated port, database/ledger, process, and config. Do not mutate the current Gateway in place.
- Verify write-disabled/all-domain-false posture before and after every controlled window.
- Execute at most one current domain step at a time.
- Never auto-retry pending/ambiguous transactions. Reconcile before any next prepare.
- A confirmed effect is preserved even if later steps stop.
- WP06 owns evidence only. A discovered implementation defect returns to the owning WP for a reviewed fix.

## T028: Build Candidate And Run Fresh Read-Only Preflight

At the exact candidate revision:

1. Run complete automated, typecheck, build, docs, dependency, secret, and evidence gates.
2. Start isolated Gateway with writes disabled and LOCAL/no-Mobile configuration.
3. Verify seller/buyer owner bindings and distinct public addresses.
4. Read fresh AELF/tDVV balances, FT/NFT symbol quotes, contract/descriptor hashes, symbol availability, allowances, fee reserves, market state, and required authority.
5. Compute separate raw ELF exposure ledgers and require projected totals <= `475000000` and <= `25000000`.
6. Record READY or one truthful typed blocker. Zero prepare/sign/send/broadcast is required on failure.

## T029: Execute Confirmed Fixture Graph Serially

Only if all required gates are READY:

- select the first valid FT fallback and bind it for the entire workflow;
- buy and reconcile exact FT SEED, create FT on AELF, verify tDVV sync, issue exact 1,000 units;
- create/read back DAO, create harmless proposal, cast exact 1-token APPROVED vote;
- select/buy/reconcile independent NFT SEED, create/sync collection, create one item;
- list at exact `0.001 ELF`, let the distinct buyer buy once, then return quantity one to seller;
- use exact new allowances only when needed;
- after each intent, confirm unique effect and fresh state before the next prepare.

On any drift, stop before the next prepare, reconcile all open dispatches, publish the truthful partial state, and restore writes disabled.

## T030: Rebuild Exact-14 And Publish Evidence

- Feed only confirmed fixture identities/effects into a fresh reviewed exact-14 plan.
- Do not replay prior confirmed writes or CORE-01.
- Publish 14 unique canonical rows with truthful terminal states.
- For every confirmed transaction publish public wallet role/address, bounded amount/quantity, txId, AElfScan URL, and exactly one effect.
- Generate JSON and Markdown from one normalized representation and prove parity.
- Keep Mobile count zero and forbidden material count zero.

## T031: Verify Safe Shutdown And Actual Terminal State

- Confirm global write mode disabled and every domain flag false.
- Confirm no unresolved non-quarantined dispatch; pending/unknown remains stopped until reconciled.
- Record actual per-chain exposure and remaining budget.
- Run public-node/AElfScan accessibility checks, evidence schema/parity, duplicate-effect, Mobile-zero, and secret scans.
- Commit evidence/report changes according to Kitty rules. Do not push or cross-land the mission.

## Definition Of Done

- Full fixture chain has confirmed public effects and final public state exactly matching the spec.
- AELF/tDVV actual exposure stays within approved hard caps.
- Canonical evidence has exactly 14 rows and no fabricated PASS.
- Signing, broadcast, and confirmed effect counts are at most one per immutable intent.
- Public evidence contains no forbidden material.
- All writes are disabled at completion.
- At least one implementation/evidence commit exists for WP06 and independent review approves the actual outcome.

## Truthful Stop Conditions

A typed blocker, insufficient balance, cap excess, descriptor/provider drift, authority mismatch, unavailable symbol, stale listing, missing signer, or ambiguous transaction is a safe operational result but does not satisfy full fixture success. Preserve confirmed facts, do not invent replacement effects, and leave the WP unapproved until the mission acceptance boundary is genuinely met or the operator changes scope.

## Reviewer Guidance

Verify every public tx/effect against public-node truth and AElfScan, cap arithmetic from fresh facts, distinct seller/buyer roles, exact allowances, zero Mobile deliveries, no replay, 14-row parity, and final disabled posture. Reject any code workaround added directly in WP06, any PASS based only on provider/readiness output, or any attempt to exceed scope without operator confirmation.

## Activity Log

- 2026-08-14T10:07:20Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=92425 – Assigned agent via action command
- 2026-08-14T14:02:08Z – codex:gpt-5.6-sol:implementer-ivan:orchestrator – shell_pid=92425 – Moved to planned
- 2026-08-14T17:56:30Z – codex:gpt-5.6-sol:implementer-ivan:orchestrator – shell_pid=92425 – Started implementation via action command
- 2026-08-14T18:38:04Z – codex:gpt-5.6-sol:implementer-ivan:orchestrator – shell_pid=92425 – Blocked at T028: FIXTURE_WALLET_OWNER_MISMATCH. The approved seller and buyer profiles are distinct public wallets but their owner bindings differ, while ReviewedFixturePlan requires the same owner. Exact-revision release gate passed 22/22. Candidate safe-stop verified write-disabled, LOCAL, Mobile=0, all domains false, no ledger, and prepare/approval/sign/send/broadcast/effect counts all zero. Candidate process, port, database, and temporary directory were cleaned; normal 8787 was untouched. Operator decision required before changing wallet roles or the ownership contract.
- 2026-08-16T16:16:01Z – codex – shell_pid=92425 – Operator decision: proceed with option A. Provision a new disposable buyer EOA owned by local-operator, distinct from the seller address; retire the previous buyer for Mission 18. Fund the new buyer with at most 0.03 tDVV ELF through prepare -> LOCAL approve -> send -> reconcile. Count setup transfer and fees within the total 0.25 tDVV ELF exposure cap. Do not relax same-owner guards and do not rebind or falsify wallet ownership. Record setup txId/AElfScan separately from the canonical 18-step evidence.
- 2026-08-16T16:49:18Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Option A setup confirmed on tDVV. Provisioned same-owner disposable buyer `wlt_dbd6b211bb1cc6889aaa6b53071a9446` at `ELF_2reHd6xqabA312NEyqWP3JFSrfTVXQYiKbC5NgbKofHMK2NKcG_tDVV`, distinct from the seller, with no secret export. A single immutable LOCAL-approved send transferred exactly `0.03 ELF` (`3000000 raw`), Mobile delivery count remained zero, and public-node truth confirmed tx prefix/suffix `b5d35cc0...587ac0c` as `MINED` in block `333832794`; AElfScan chain view: `https://explorer.aelf.io/tDVV`. Fresh balances changed seller `14.8650125 -> 14.8350125 ELF` and buyer `0 -> 0.03 ELF`, so observed fee was zero and setup exposure is `3000000 raw`, leaving `22000000 raw` within the approved tDVV cap. This setup effect is public supporting evidence only and is excluded from the canonical exact-14 rows.
- 2026-08-16T21:08:00Z – user – shell_pid=92425 – Moved to planned
- 2026-08-16T21:44:29Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-16T22:29:49Z – user – shell_pid=92425 – Moved to planned
- 2026-08-16T23:11:47Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-17T00:03:42Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – T029 safe-stopped before the first prepare: owning-WP production execution composition defect at HEAD 880ac8b. createProductionFixtureClosureComposition exposes preflight only, no non-test FixtureGatewayBoundary implementation exists, and acknowledged --execute fails with 'Fixture execution composition is unavailable in preflight-only candidate'. WP05/T022 owns production composition; WP06 owns evidence only and forbids a workaround. Focused fixture candidate contract passed 4/4. No reviewed fixture plan/private ledger or executable candidate launcher was generated. Counters remain prepare=0, approval/sign=0, send=0, broadcast=0, effect=0; candidate ports 18918/57742 are closed and normal 8787/worker are untouched. T028 quotes are expired and require a fresh full recheck after a reviewed owning-WP fix.
- 2026-08-17T00:10:08Z – codex:gpt-5.6-sol:implementer-ivan:orchestrator – shell_pid=92425 – Moved to planned
- 2026-08-17T17:02:17Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-17T17:56:18Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Blocked T028: ENDPOINT; AELF eForest NFT contract set unavailable (CMS empty; descriptor 403); zero write counters; operator decision required
- 2026-08-17T17:56:34Z – user – shell_pid=92425 – Moved to planned
- 2026-08-18T05:07:24Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – Started implementation via action command
- 2026-08-18T05:22:47Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=92425 – T028 safe stop: production quote authorization binding requires owning WP05 fix; zero live side effects
- 2026-08-20T04:12:23Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – Started implementation via action command
- 2026-08-20T04:32:23Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – T028 honest safe-stop at exact candidate revision 18e514c91681d400b4000f69a11db72717ae5ce6: exact-revision release gate passed 22/22 using disposable PostgreSQL on 127.0.0.1:57743 with GATEWAY_APPROVAL_PROVIDER=local; normal Gateway 127.0.0.1:8787 and PostgreSQL 55432 were untouched. Fresh live fixture preflight did not open because both approved same-owner disposable signer profiles were unavailable in the candidate: ~/.portkey/eoa/wallets was empty and the only prior isolated SQLite candidate had zero wallet_profiles, zero tx_intents, zero tx_dispatches, zero approval_events, and zero external_approval_deliveries. Fresh token-budget authorization/config was unavailable without reading private files. Typed blocker: FIXTURE_SIGNER_PROFILE_UNAVAILABLE (public reader authorization/config unavailable). No reviewed plan/quote was fabricated; no T029 prepare was attempted. Counters prepare=0 approval/sign=0 send=0 broadcast=0 confirmed effect=0 Mobile=0; all writes/domain flags remained disabled by candidate policy. Disposable PostgreSQL 57743 and temporary candidate directories were stopped and moved to Trash; normal 8787/55432 remain running. T029/T030/T031 are not complete and WP06 is not ready for review.
- 2026-08-20T04:33:47Z – user – shell_pid=4054 – Safe-stop recovery: external signer/config provisioning required before T028 retry.
- 2026-08-20T08:50:37Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – Started implementation via action command
- 2026-08-20T09:00:24Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – Blocked T028: FIXTURE_EXTERNAL_WORKER_PROTOCOL_DRIFT. The owner-only external worker transport is reachable and reports healthy protocol v1 with journal ready, but its closed dispatch set is 21 operations while the exact candidate revision requires 23. The exact-revision bounded health request is rejected as non-retriable INVALID_REQUEST. Both approved same-owner seller/buyer encrypted EOA profile files resolve as owner-owned 0600 regular files, so signer profile availability is no longer the blocker. Per operator boundary the existing worker was not stopped, restarted, changed, or replaced. No candidate, private plan, token-budget authorization, database, or ledger was created; counters remain prepare=0 approval/sign=0 send=0 broadcast=0 confirmed effect=0 Mobile=0. Normal Gateway/PostgreSQL and the setup transaction were untouched; T029-T031 did not start.
- 2026-08-20T10:13:44Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – T028 safe-stop: fresh NFT SEED quote and fee reserves are not bound into production exposure forecast; zero live write effects
- 2026-08-20T11:20:32Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – Started implementation via action command
- 2026-08-20T12:41:55Z – codex:gpt-5.6-sol:node-norris:orchestrator – shell_pid=4054 – T028 safe stop: fresh NFT quote rejected by request-start clock ordering; zero writes; owning WP05 fix required
- 2026-08-20T13:19:53Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – Started implementation via action command
- 2026-08-20T13:52:00Z – codex – shell_pid=9490 – T028 safe-stop: isolated read-only preflight passed with zero writes and deduplicated cap audit, but WP05/T023 CLI preflight does not aggregate cross-step caps. Reopen WP05 before T029.
- 2026-08-20T14:38:37Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – Started implementation via action command
- 2026-08-20T14:49:03Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=20769 – T029 safe-stop before first prepare: FT-SEED-PAYMENT-APPROVE returned PREDECESSOR_OR_READINESS_DRIFT between first and final fresh readiness reads; prepare=0 approval/sign=0 send=0 broadcast=0 confirmedEffect=0 Mobile=0. Ledger persisted STOPPED with start/exit writes disabled and no active domain. Do not retry or reuse a prepare. Owning WP05 must stabilize the production Token readiness observed-state identity across adjacent reads, then WP06 must refresh T028 plan/authorization/fee facts before retry.
- 2026-08-20T15:27:47Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=4054 – T029 advanced exactly one immutable FT-SEED-PAYMENT-APPROVE intent after fresh T028 passed, then safe-stopped at PENDING_RECONCILIATION. Public AELF txId `8a5c104f891f5d7317f7e19721ffd59eec4e9e4823f93694fe198d17d0f2afec` remained PENDING at block 0; durable intent/dispatch remained SENT/SUBMITTED with one attempt. Counters prepare=1 sign=1 send=1 broadcast=1 confirmedEffect=0 Mobile=0; no successor prepare was created and exit posture was write-disabled. Resume only by reconciliation of the same durable intent; never re-sign, resend, or replace it.
- 2026-08-25T08:08:26Z – codex – Read-only recovery audit reconfirmed the same txId as PENDING at block 0 with no public-node error. Durable intent/dispatch remain SENT/SUBMITTED with attempt_count=1, the private ledger remains STOPPED/PENDING_RECONCILIATION with FT-SEED-PAYMENT-APPROVE as the sole reconciling step, Mobile remains zero, and writes remain disabled. T030/T031 remain unstarted. See runtime-blocker-2.md.
