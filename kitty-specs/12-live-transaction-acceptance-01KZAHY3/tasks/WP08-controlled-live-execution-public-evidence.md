---
work_package_id: WP08
title: Controlled live execution and public evidence
dependencies:
- WP07
requirement_refs:
- FR-001
- FR-002
- FR-003
- FR-004
- FR-005
- FR-007
- FR-008
- FR-009
- FR-010
- FR-011
- FR-013
- FR-014
- NFR-001
- NFR-002
- NFR-003
- NFR-004
- NFR-005
- NFR-006
- C-001
- C-002
- C-003
- C-004
- C-005
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T043
- T044
- T045
- T046
- T047
- T048
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: docs/
create_intent:
- docs/live-transaction-evidence.md
- docs/live-transaction-evidence.json
- docs/live-transaction-acceptance-report.md
execution_mode: planning_artifact
model: ''
owned_files:
- docs/live-transaction-evidence.md
- docs/live-transaction-evidence.json
- docs/live-transaction-acceptance-report.md
role: reviewer
tags: []
shell_pid: "36223"
---

# Work Package Prompt: WP08 – Controlled Live Execution and Public Evidence

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `human-in-charge`
- **Role**: `human-in-charge`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Execute Mission 12's live acceptance window only under direct human control, assign a truthful terminal status to every cataloged case, and publish bilingual, revision-bound evidence that an independent reviewer can verify without access to the operator machine or private Gateway database.

This WP creates evidence only; it must not change source code, runtime architecture, product scope, test fixtures, budget policy, or provider contracts. A write can become `PASS` only after its expected public-chain effect is confirmed and reconciled. Anything less remains `BLOCKED_EXTERNAL` or `NOT_RUN` with a bounded, truthful reason.

## Context

WP08 depends on WP07 and begins only after WP01–WP07 outputs are integrated, reviewed, and available on one exact revision. Use the case catalog and operator workflow delivered by WP07 as authoritative; do not invent replacement cases, omit difficult cases, or rename identifiers during execution.

Start the work package with the exact Spec Kitty command:

```bash
spec-kitty agent action implement WP08 --agent codex
```

This is a `planning_artifact` work package assigned to `human-in-charge` because it coordinates irreversible external effects. Codex may assist with read-only inspection, calculations, checklists, sanitization, and validation, but every approval and live-send decision remains a contemporaneous human decision. Do not infer authorization from this prompt, a previous run, an existing balance, a provider capability, or a historical approval.

The safety envelope is fixed:

- The runner starts read-only and stays read-only until every preflight gate passes.
- Normal live actions share a maximum-loss cap of `2 ELF`, including all confirmed and reserved chain fees.
- Every case also enforces its smaller scenario cap; the smaller cap always wins.
- Transfer, harmless contract value, Awaken swap value, and each NFT payment exposure are normally at most `0.01 ELF`.
- DAO vote exposure is at most `0.01` of the verified voting token.
- NFT quantity is exactly `1` for create/list/purchase/transfer acceptance steps.
- The Token budget is independent from the normal budget and starts `UNAPPROVED` for this run.
- A Token purchase is forbidden until a fresh quote, worst-case prerequisite fees, and reserve are presented and a new explicit cap is approved for this exact run.
- A previously approved Token cap, observed `2 ELF` quote, or available MainChain balance is not current authorization.
- AELF MainChain is limited to explicitly approved Token prerequisite and creation stages; ordinary live writes target `tDVV`.
- Mobile approval delivery is not used, but immutable prepare and same-owner local human approval remain mandatory for every write.
- Send requests contain only the immutable preparation reference; no raw transaction or mutable provider payload may be supplied.
- Exactly one domain write family may be enabled at a time.
- Degraded readiness, budget mismatch, unexpected allowance, provider or contract drift, secret-scan finding, or any `UNKNOWN` outcome closes the window immediately.
- A missing endpoint, balance, authority, asset, liquidity, active fixture, stable quote, or independently verified right is `BLOCKED_EXTERNAL`; it never authorizes a substitute action, account change, or cap increase.
- The private run ledger lives outside the repository with owner-only mode `0600` and is never committed verbatim.
- Every tracked artifact, including `live-transaction-acceptance-report.md`, follows the strict public allowlist.
- Public output excludes account addresses, recipient addresses, wallet IDs, owner identity, local paths, credentials, authentication material, provider payloads, raw responses, signed bytes, raw transactions, and machine-specific diagnostics.
- A public transaction reference is allowed only as the minimal verifier for a confirmed effect; never copy the surrounding provider or node response.
- The final state is `GATEWAY_WRITE_MODE=disabled`, all domain write flags false, and `GATEWAY_APPROVAL_PROVIDER=nyxid` with read-only doctors healthy.

The three owned files have distinct responsibilities:

- `live-transaction-acceptance-report.md` is the tracked, sanitized operator decision and gate record.
- `live-transaction-evidence.json` is the machine-readable allowlisted projection conforming to `contracts/live-evidence.schema.json`.
- `live-transaction-evidence.md` is the bilingual human-readable projection of the same case rows.

Never place private ledger content directly into any owned file. Produce both public evidence files through the WP05 sanitizer, then manually inspect the exact generated diff before considering publication.

### Subtask T043: Freeze the revision and complete read-only preflight

**Purpose**

Establish that one exact revision is eligible for live consideration while preserving the default read-only state and recording every unmet external prerequisite before any write configuration is enabled.

**Steps**

1. Confirm WP07 and all transitive dependencies are approved and integrated on the candidate revision.
2. Record only the exact commit SHA, UTC preflight time, intended chains, catalog version, and summarized gate outcomes in `live-transaction-acceptance-report.md`.
3. Keep `GATEWAY_WRITE_MODE=disabled`, every per-chain domain write flag false, provider-worker write dispatch unavailable, and NyxID as the normal baseline while inspecting readiness.
4. Run the full build, lint, contract, security, provider, exact-catalog, coverage, PostgreSQL, dependency-audit, documentation-sync, and secret-scan gates required by WP06/WP07.
5. Run the read-only operator doctors for Gateway, NyxID, chain RPCs, provider endpoints, reviewed contracts, worker protocol, and per-domain configuration.
6. Use read-only calls to discover current tDVV balance, fee estimates, disposable fixture availability, Awaken liquidity/quote stability, DAO rights and active proposal eligibility, NFT rights/assets/listing state, and multiple Token symbols.
7. Do not publish the funded account, recipient, wallet ID, request payload, endpoint credentials, provider response, local file location, or environment dump.
8. Build the private case inventory from WP07's exact acceptance catalog and ensure each case starts as `NOT_RUN` in the private ledger.
9. Create the private ledger outside the repository with owner-only mode `0600`; verify permissions without recording its literal path in tracked output.
10. Initialize the normal budget at the approved `2 ELF` aggregate ceiling and initialize the independent Token budget as `UNAPPROVED`.
11. Record the read-only Token quote observations as non-authorizing inputs, including expiry and fee uncertainty; do not reserve, sign, approve, or buy a SEED.
12. If an automated gate or readiness doctor is degraded, stop here, leave writes disabled, and classify affected live cases without claiming a live `PASS`.

**Files**

- Create `docs/live-transaction-acceptance-report.md` with a sanitized preflight table, gate summaries, budget states, and stop/go decision; target approximately 120–220 lines after all subtasks complete.
- Do not create or update public evidence rows from raw discovery output in this subtask.

**Validation**

- Candidate SHA is exact and every required automated gate is recorded as an outcome, not pasted raw output.
- Private ledger is outside Git and reports mode `0600` to the human operator.
- Normal budget equals `2 ELF` including fees; Token budget visibly equals `UNAPPROVED`.
- No write route, local approval window, or per-domain write flag is enabled.
- Any degraded or missing prerequisite is visible and cannot be mistaken for `PASS`.

### Subtask T044: Open a bounded same-owner local approval window

**Purpose**

Create a short-lived, reversible execution window whose configuration permits only one reviewed domain at a time and preserves the full immutable prepare/approval/send boundary without Mobile delivery.

**Steps**

1. Require the human operator to review the preflight summary, rollback snapshot, current budget ledger, next case, chain, contract set, and smaller case cap.
2. Capture a sanitized rollback snapshot of prior non-secret flag values and recovery state in `live-transaction-acceptance-report.md`; retain operational detail only in the private ledger.
3. Stop new traffic before changing approval configuration and verify there are no unresolved dispatches from an earlier run.
4. Explicitly select local approval for this controlled window while global writes remain disabled.
5. Verify the local approver is the same verified owner as the prepared wallet; do not weaken owner binding, expiry, payload hash, or approval persistence.
6. Keep Mobile approval delivery disabled and do not invoke Mobile as a fallback, notification path, or second approval provider.
7. Enable global writes only after local readiness is healthy and only alongside the single per-chain domain flag required for the next case.
8. Before each case, reserve worst-case value plus fee against both the case cap and normal aggregate budget.
9. Refuse preparation when the reservation would exceed either cap or leave fees unbounded.
10. Review the immutable projection locally: chain, contract, method, amount/quantity, exact allowance and spender, expiry, prerequisite, risk, and payload hash.
11. Obtain a new same-owner local human decision for that exact preparation; do not batch approvals or treat previous approval as consent.
12. After each case, disable its domain flag before enabling another and confirm readiness has not degraded.

**Files**

- Update `docs/live-transaction-acceptance-report.md` with bounded window-open/close timestamps, domain sequence, sanitized approval attestations, and rollback checkpoints.
- Do not record owner names, addresses, wallet IDs, prepare IDs, local paths, or approval-provider payloads.

**Validation**

- Mobile delivery was never used, while same-owner local approval remains present for every actual write.
- At most one domain write family and one intended chain configuration are enabled at any instant.
- Every reservation is less than or equal to the smaller case cap and the remaining normal aggregate budget.
- The rollback snapshot is sufficient to restore write-disabled NyxID mode without exposing private configuration.
- A failed readiness recheck prevents the next prepare and closes the window.

### Subtask T045: Execute and reconcile normal tDVV cases

**Purpose**

Exercise the normal core, Awaken, DAO, and NFT acceptance catalog in ascending risk order while proving per-case caps, actual-spend accounting, truthful blockers, and zero duplicate effects.

**Steps**

1. Follow the exact WP07 case catalog; the minimum families are EOA transfer, harmless allowlisted contract write, Awaken swap, DAO proposal/vote, and disposable NFT create/list/purchase/transfer.
2. Run the operator-confirmed `0.01 ELF` transfer on tDVV first and reconcile the expected recipient-side effect through a public chain source.
3. Run one harmless allowlisted contract write only when its reviewed method and exposure are at or below `0.01 ELF`.
4. Repeat send for the same immutable preparation and prove it returns the same durable result or in-progress state with zero second on-chain effects.
5. For Awaken, require a fresh stable tiny quote, reviewed contracts, exact allowance, bounded slippage/expiry, fee reserve, and value no greater than `0.01 ELF`.
6. Record an allowance as its own effect when it occurs; bind it to the reviewed spender and never approve more than the prepared amount.
7. For DAO proposal, independently verify proposer authority and a harmless allowlisted proposal target before prepare.
8. For DAO vote, independently verify an active eligible proposal and cap the vote at `0.01` of the verified voting token.
9. For NFT cases, use only disposable creator/owner/buyer fixtures and quantity `1`; each payment exposure remains at or below `0.01 ELF`.
10. If a protocol minimum exceeds a case cap, stop and require a separate human decision explicitly allowed by the spec; never silently raise the cap.
11. For every send, submit only the preparation reference, reconcile the public result, replace the reservation with confirmed spend, and compare aggregate/case budgets before continuing.
12. If a result becomes `UNKNOWN`, immediately disable all writes, preserve the durable journal and ledger, and do not re-prepare, re-sign, substitute, or continue to another case.
13. Mark missing rights, assets, endpoints, liquidity, active proposals, listings, or stable quotes as `BLOCKED_EXTERNAL` with the exact bounded prerequisite.
14. Use `NOT_RUN` only for a case not attempted because the human stopped the run or an earlier safety stop prevented sequencing; explain that distinction.

**Files**

- Update `docs/live-transaction-acceptance-report.md` with one sanitized decision/result entry per normal case and aggregate-spend checkpoints.
- Defer public Markdown/JSON generation until T047 so raw operational context never becomes tracked evidence.

**Validation**

- Every normal catalog case has exactly one status: `PASS`, `BLOCKED_EXTERNAL`, or `NOT_RUN`.
- Every write marked `PASS` has one confirmed expected effect and a public transaction reference available for sanitization.
- Duplicate send tests show zero duplicate on-chain effects.
- Confirmed normal spend plus reserved fees never exceeded `2 ELF`, and every smaller case cap held.
- External gaps are not converted into alternate writes, higher values, changed accounts, or fabricated `PASS` claims.

### Subtask T046: Gate and conditionally execute the Token lifecycle

**Purpose**

Keep Token economics and MainChain authority independent from normal tDVV acceptance, allowing live SEED purchase/create/issue only after a fresh quote-first budget receives a newly explicit human-approved cap.

**Steps**

1. Begin Token work in read-only mode after normal cases are reconciled or truthfully stopped; normal budget remainder does not transfer into Token authority.
2. Query multiple currently available five-to-ten-letter uppercase FT symbols and select the cheapest valid class without signing, reserving, or buying anything.
3. Verify quote identity, availability, payment symbol, price, expiry, chain, and reviewed contract-set hash are stable.
4. Calculate a complete Token cap from the current SEED price, worst-case prerequisite count, estimated MainChain and tDVV fees, and explicit reserve.
5. Present that calculation to the human while the private Token ledger remains `UNAPPROVED`.
6. Require a new explicit approval naming this run and numeric Token cap; do not reuse a historical cap or infer consent from funding.
7. If the cap is not newly approved, MainChain funding is absent, or the quote cannot remain stable, mark purchase and dependent stages `BLOCKED_EXTERNAL` and perform no Token write.
8. If approved, enable only the Token family and only the exact chain needed by the current stage.
9. Execute any required exact ELF allowance as its own immutable preparation, same-owner approval, send, and confirmed prerequisite.
10. Purchase one SEED on AELF MainChain without exceeding the approved Token cap; never let a high-level provider helper issue hidden additional transactions.
11. Execute any required exact SEED allowance as a separate confirmed prerequisite and never repeat the confirmed purchase.
12. Prepare and create one minimally configured token for tDVV using the confirmed SEED; reconcile creation and synchronization evidence before issue.
13. Prepare and issue only the bounded initial amount to the operator-confirmed disposable account after proxy issuer data is derived from confirmed evidence.
14. Reconcile and account for each stage separately; a later failure must not recreate or rebroadcast an earlier confirmed stage.
15. Stop on quote drift, allowance drift, contract drift, budget uncertainty, `UNKNOWN`, or degraded readiness and classify remaining stages truthfully.

**Files**

- Update `docs/live-transaction-acceptance-report.md` with sanitized quote timestamp, Token budget state, numeric approved cap when applicable, stage statuses, and stop reason.
- Never record symbol-owner linkage, addresses, wallet IDs, provider payloads, raw responses, signed bytes, or private ledger location.

**Validation**

- The Token budget began as `UNAPPROVED` and has no spend before a fresh explicit cap approval.
- No SEED purchase occurred without both current MainChain funding and the newly approved complete cap.
- Purchase, create, and issue remain independently prepared, approved, sent, and reconciled effects.
- Confirmed prerequisites are referenced, never recreated after a later-stage failure.
- Every unexecuted Token stage has a truthful `BLOCKED_EXTERNAL` or `NOT_RUN` reason; no automated test or quote is labeled live `PASS`.

### Subtask T047: Generate and review sanitized public evidence

**Purpose**

Project the private run into schema-valid bilingual public evidence using an explicit allowlist, while ensuring every `PASS` remains independently verifiable and every blocked or unrun case remains visible.

**Steps**

1. Close live writes before evidence generation and retain the private ledger outside the repository with mode `0600`.
2. Use the WP05 evidence publisher/sanitizer; do not hand-copy the private ledger or raw provider/node output into tracked files.
3. Generate `docs/live-transaction-evidence.json` against `contracts/live-evidence.schema.json` with only `revision`, `generatedAt`, and allowlisted case fields.
4. Include exactly one row for every WP07 case ID with UTC execution time, chain, status, bounded value/quantity when applicable, effect count, minimal observation, and bounded prerequisite when blocked.
5. Include `transactionReference` only for a confirmed public effect and require it for every live write labeled `PASS`.
6. Do not use a dry-run, mocked test, contract test, provider response, submitted-but-unconfirmed result, or explorer-pending page as proof of `PASS`.
7. Generate `docs/live-transaction-evidence.md` as a bilingual projection of the same rows and explain the exact meanings of `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN`.
8. Keep Markdown and JSON status, revision, UTC time, chain, bounded value, effect count, transaction reference, observation, and prerequisite semantically identical.
9. Apply the strict allowlist: omit addresses, wallet IDs, owner identity, local paths, credentials, auth material, provider payloads, raw responses, signed bytes, raw transactions, trace dumps, and machine-specific diagnostics.
10. Manually review the complete generated diff for identity linkage and over-detailed observations after automated sanitization.
11. Run schema validation, public-boundary tests, completion audit, documentation sync, and secret scan against the final files.
12. If any forbidden field or unverifiable `PASS` is found, fail publication, correct the projection source, regenerate both files, and review again.

**Files**

- Create `docs/live-transaction-evidence.json` as formatted schema-valid JSON; size depends on the WP07 catalog, with one and only one row per case.
- Create `docs/live-transaction-evidence.md` as the bilingual human-readable evidence report; target approximately 100–200 lines.
- Update `docs/live-transaction-acceptance-report.md` with sanitizer, manual-review, schema, and secret-scan outcomes only.

**Validation**

- JSON rejects unknown properties and conforms to `contracts/live-evidence.schema.json`.
- Markdown and JSON contain the same complete case inventory and terminal statuses.
- One hundred percent of `PASS` writes link to a confirmed public transaction result.
- Secret/privacy scan finds zero addresses, wallet IDs, local paths, credentials, provider payloads, raw responses, or signed bytes.
- A reviewer can understand every result without the operator machine, private ledger, or Gateway database.

### Subtask T048: Close the window and restore write-disabled NyxID approval

**Purpose**

End the exception window in a demonstrably safe state, preserve reconciliation evidence, and prevent publication from leaving local approval or any write family enabled.

**Steps**

1. Set `GATEWAY_WRITE_MODE=disabled` before any final documentation or handoff action.
2. Set every core/domain/per-chain write flag false and prevent new preparations and approvals.
3. Drain or reconcile every in-flight dispatch; if any outcome is `UNKNOWN`, preserve state as an incident and do not claim mission success.
4. Restore `GATEWAY_APPROVAL_PROVIDER=nyxid`; local approval must not remain as a fallback.
5. Restart in read-only mode and rerun Gateway, NyxID, provider, worker, chain, write-mode, and catalog doctors.
6. Verify new prepare/send requests fail closed while read-only routes and evidence references remain available.
7. Recalculate final normal and Token confirmed spend from public confirmed effects and compare each total with its approved cap.
8. Preserve database, encrypted worker journal, audits, public transaction references, and private ledger; do not delete confirmed prerequisites or recreate outcomes.
9. Treat any allowance revoke as a separate future operator-authorized action, not an implicit WP08 cleanup transaction.
10. Complete `live-transaction-acceptance-report.md` with sanitized final states, unresolved blockers, reconciliation summary, evidence revision, and doctor outcomes.
11. Run the final release gate on the exact evidence revision, including build, lint, tests, coverage, PostgreSQL, dependency audit, docs sync, and secret scan.
12. Recheck the Git diff and confirm the only WP08 changes are the three owned planning/evidence artifacts.
13. Do not run `git push`; hand the reviewed local result back through the Spec Kitty review flow.

**Files**

- Finalize `docs/live-transaction-acceptance-report.md` with the safe-close checklist and final verdict.
- Finalize `docs/live-transaction-evidence.md` and `docs/live-transaction-evidence.json` only after the safe state and evidence revision are verified.

**Validation**

- Final runtime state is write-disabled with all domain flags false and NyxID approval restored.
- Read-only doctors pass after restart; any degraded result blocks a complete verdict.
- Every in-flight result is confirmed, failed, or explicitly incident-held as `UNKNOWN`; no replacement transaction was created.
- Final spend remains within the normal and independently approved Token caps.
- Full release and privacy gates pass on the exact evidence revision.

## Definition of Done

- [ ] The exact WP07 case catalog is complete with one terminal status per case and no silent omissions.
- [ ] No automated, dry-run, mocked, schema, provider-contract, submitted-only, or pending result is represented as a live `PASS`.
- [ ] Every `PASS` write is backed by a confirmed expected public-chain effect and a public transaction reference.
- [ ] Every external endpoint, funding, asset, authority, liquidity, quote, proposal, listing, or fixture gap is `BLOCKED_EXTERNAL` with a bounded prerequisite.
- [ ] `NOT_RUN` is used only for a truthfully unattempted case and includes the safety/operator reason.
- [ ] Normal confirmed spend plus fees never exceeded `2 ELF`, and every smaller per-case cap held.
- [ ] Token budget started `UNAPPROVED`; no SEED purchase occurred without a fresh quote-first calculation and newly explicit approved cap.
- [ ] MainChain activity, if any, was limited to approved Token prerequisite and creation stages.
- [ ] Mobile approval delivery was unused, while each actual write retained immutable prepare and same-owner local human approval.
- [ ] Each send used the immutable preparation reference only and duplicate effects equal zero.
- [ ] Only one domain write family was enabled at a time, and execution stopped on degraded readiness or `UNKNOWN`.
- [ ] The private ledger remained outside the repository with owner-only mode `0600`.
- [ ] Public Markdown and JSON use the strict allowlist and contain no addresses, wallet IDs, local paths, credentials, provider payloads, raw responses, or signed bytes.
- [ ] `docs/live-transaction-evidence.json` validates against `contracts/live-evidence.schema.json`.
- [ ] `docs/live-transaction-evidence.md` is bilingual and semantically matches the JSON case inventory.
- [ ] `live-transaction-acceptance-report.md` records sanitized gates, decisions, budget states, reconciliation, blockers, and rollback without private operational data.
- [ ] Final configuration is `GATEWAY_WRITE_MODE=disabled`, all domain write flags false, and `GATEWAY_APPROVAL_PROVIDER=nyxid`.
- [ ] Read-only doctors, full release gate, documentation sync, completion audit, and secret scan pass on the exact evidence revision.
- [ ] Only the three frontmatter `owned_files` were created or modified by WP08.

## Risks

- **Irreversible external effect**: a send cannot be undone. Mitigate with read-only default, immutable prepare, same-owner review, one-effect dispatch, per-case reservation, and public reconciliation before the next case.
- **Cap ambiguity from fees**: a nominal amount may fit while total exposure does not. Reserve worst-case fees before prepare and stop when fee uncertainty prevents a bounded comparison.
- **Token authorization drift**: a quote or historical cap may be mistaken for approval. Keep Token `UNAPPROVED` until the current quote-plus-fee-plus-reserve cap is newly and explicitly approved.
- **Duplicate or replacement transaction**: retries after timeouts can create extra effects. Reuse the same durable result/bytes only and treat `UNKNOWN` as a hard stop.
- **External fixture pressure**: missing DAO/NFT rights or liquidity may tempt substitution. Publish `BLOCKED_EXTERNAL`; do not change account, asset, method, provider, or value.
- **Provider/contract drift**: live state can change between discovery and prepare. Recheck before each case and stop on any mismatch rather than re-quoting during send.
- **Privacy leakage**: even public-chain data can reveal operator identity when combined with addresses or raw context. Publish only minimal transaction references and strictly omit all address and machine fields.
- **Unsafe exception persistence**: local approval or write flags may survive the window. Make safe-close restoration a publication prerequisite and verify by read-only doctor after restart.
- **False completion under UNKNOWN**: unresolved dispatches may look successful in one system. Preserve incident state, publish no `PASS`, and block mission completion until truthful reconciliation is possible.

## Reviewer Guidance

Review this WP as high-risk human-controlled evidence, not as an ordinary documentation change.

1. Verify frontmatter ownership and confirm no source, config, test, database, journal, or unrelated documentation file changed.
2. Compare the evidence inventory with WP07's exact catalog and reject missing, duplicated, renamed, or status-less cases.
3. Independently open every `PASS` transaction reference and confirm chain, finality, expected effect count, and bounded effect without copying addresses into review artifacts.
4. Confirm normal aggregate spend includes fees and is at most `2 ELF`; verify every case used the smaller applicable cap.
5. Confirm the Token ledger began `UNAPPROVED` and locate the fresh quote-first calculation plus newly explicit cap approval before any Token purchase reference.
6. Verify no Mobile delivery occurred and same-owner local approval remained bound to every immutable preparation.
7. Confirm duplicate-send evidence shows zero duplicate effects and every `UNKNOWN` or degraded state stopped continuation.
8. Validate Markdown/JSON parity and JSON schema conformance; reject any `PASS` supported only by tests, provider claims, pending explorer state, or raw responses.
9. Run adversarial privacy review for addresses, wallet IDs, owner identity, local paths, credentials, auth material, provider payloads, raw responses, signed bytes, raw transactions, and machine diagnostics.
10. Verify the private ledger itself is absent from Git and was reported as owner-only mode `0600` outside the repository.
11. Confirm final runtime evidence proves writes disabled, all domain flags false, NyxID restored, and read-only doctors healthy.
12. Reject completion if an external gap was hidden, a cap was inferred, a `PASS` was fabricated, or safe-default restoration is not independently demonstrated.

## Activity Log

- 2026-08-06T19:58:14Z – codex – shell_pid=82955 – Started implementation via action command
- 2026-08-06T20:50:21Z – codex – Completed read-only live acceptance: 22/22 release gates passed, 14/14 cases received terminal status, public schema/projection/privacy checks passed, zero writes and zero spend, safe-close verified
- 2026-08-06T20:51:10Z – codex – shell_pid=82955 – Moved to for_review
- 2026-08-07T04:05:41Z – codex – shell_pid=36223 – Started review via action command
- 2026-08-07T04:24:34Z – user – shell_pid=36223 – Moved to planned
- 2026-08-07T04:27:38Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – Started implementation via action command
- 2026-08-07T04:35:52Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – Cycle 2 fixes the public report truthfulness wording: one synthetic send-route probe was rejected with WRITES_DISABLED before intent, dispatch, signing, or broadcast; no case status changed. Validation: 30/30 focused sanitizer/public-boundary/contract tests passed; candidate production sanitizer schema/catalog/exact Markdown-JSON parity passed for 14 cases; root secret scan and artifact privacy scan passed with zero findings; evidence JSON/Markdown have zero diff; git diff check passed; ruff diff-scoped check had no changed Python files, exit 0. No live write, push, or merge.
- 2026-08-07T04:38:28Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-07T04:40:17Z – user – shell_pid=36223 – Review passed: cycle 2 truthfulness fix committed; exact 14-case inventory, production sanitizer boundary, Markdown/JSON parity, 40 focused tests, secret scan, owned-file scope, and safe-close evidence verified; zero writes and zero spend
