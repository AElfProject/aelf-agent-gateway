---
work_package_id: WP07
title: Public documentation and acceptance catalog
dependencies:
- WP03
- WP05
- WP06
requirement_refs:
- FR-001
- FR-005
- FR-006
- FR-011
- FR-012
- FR-013
- NFR-003
- NFR-006
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T037
- T038
- T039
- T040
- T041
- T042
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: curator-carla
authoritative_surface: docs/
create_intent:
- README.zh-CN.md
- docs/live-transaction-acceptance.md
execution_mode: code_change
model: ''
owned_files:
- README.md
- README_EN.md
- README.zh-CN.md
- docs/live-transaction-acceptance.md
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/v0.3.0-agent-capabilities-live-checklist.md
- docs/workflow-approval-catalog.md
- docs/workflow-interaction-guide.md
- docs/output/README.md
- scripts/generate-api-docs.ts
- tests/contract/readme-api-sync.test.ts
- tests/contract/completion-audit.test.ts
role: curator
tags: []
shell_pid: "82955"
---

# WP07: Public Documentation and Acceptance Catalog

Sequential ownership note: WP06's mandatory exact-72 release gate is approved. The existing README pair, compatibility README, API documentation generator, and README sync contract now belong to WP07 for the complete bilingual public-documentation revision.

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `curator-carla`
- **Role**: `curator`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Publish a truthful, bilingual, revision-bound operating and acceptance catalog for the exact 72-operation Gateway delivered by WP03, the bounded live runner and sanitizer delivered by WP05, and the readiness/release gates delivered by WP06.

Make the public surfaces sufficient for an operator or external reviewer to understand what can be called, how each live case is bounded, what `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN` mean, and how the system is returned to safe defaults without access to the private Gateway database or operator machine.

## Context

WP03 expands the exact NyxID catalog from 65 to 72 operations by adding one read-only Token SEED quote and prepare/send pairs for SEED purchase, Token creation, and initial issue. Consume its checked-in catalog and runtime OpenAPI as the source of truth; do not hand-maintain a second operation list.

WP05 owns the live-case catalog, private run ledger, budget enforcement, and strict public-evidence sanitizer. WP06 owns readiness doctors and the release gate. Read their public types, CLI help, and tests before documenting commands or field names. If those dependencies do not expose a stable behavior needed by this package, stop and report the dependency gap instead of editing their files or inventing a contract.

This package documents a controlled exception window, not normal production behavior. Normal behavior remains read-only with `GATEWAY_WRITE_MODE=disabled` and NyxID approval selected. During the acceptance window Mobile delivery is not used, but every write still requires a same-owner local human review of an immutable prepare projection before prepareId-only send.

The safety envelope is non-negotiable:

- Normal live actions share an aggregate maximum-loss cap of `2 ELF` including fees.
- Every case also enforces its own smaller cap; the aggregate cap never replaces a per-case cap.
- The Token budget is independent from the normal budget and starts `UNAPPROVED`.
- A read-only quote, fee estimate, reserve, balance, or old approval does not approve Token spend.
- A Token purchase requires a newly explicit approved cap bound to the current quote and worst-case fees.
- Only one domain write family may be enabled at a time.
- `UNKNOWN`, degraded readiness, budget drift, quote/contract drift, unexpected allowance, or sanitizer failure closes the live window.
- External endpoint, funding, liquidity, asset, authority, or fixture gaps become `BLOCKED_EXTERNAL`; they never authorize a substitute action, account, chain, or larger value.

The private run ledger must remain outside the repository as an owner-only regular file with mode `0600`. Public output is a strict allowlist projection. It may contain only the schema-approved revision, UTC time, case ID, chain, bounded amount/quantity, status, effect count, confirmed public transaction reference where applicable, and bounded observation/prerequisite text.

Public output must exclude addresses, account identity, wallet IDs, local paths, credentials or authentication material, provider payloads, raw provider/node responses, private database values, and unsigned or signed transaction bytes. Do not use realistic secret-shaped examples. Use obvious placeholders only where a command shape cannot be explained without one.

WP08 consumes this catalog to perform controlled live execution and publish evidence. WP08 must never fabricate or infer `PASS`: every PASS write needs a confirmed public transaction result. Missing external prerequisites stay `BLOCKED_EXTERNAL`; intentionally unattempted cases stay `NOT_RUN` with a reason. WP08 may not purchase a Token without a newly explicit approved Token cap and must finish by restoring write-disabled NyxID approval.

Use documentation-contract TDD. Add or tighten assertions first, observe a focused RED caused by the intended missing documentation behavior, then update the smallest owned surface and rerun the focused test. A missing dependency, environment failure, or unrelated failing suite is not valid RED evidence.

Run this work package through:

`spec-kitty agent action implement WP07 --agent codex`

Edit only the eleven `owned_files` listed in the frontmatter. `README_EN.md`, source/runtime files from WP03/WP05/WP06, generated evidence files owned by WP08, package scripts, and mission planning artifacts are read-only dependencies. If a tracked legacy README must change to avoid contradictory public claims, request an ownership correction rather than editing it out of map.

### Subtask T037: Generate and verify the exact bilingual 72-operation catalog

**Purpose**

Make runtime OpenAPI and the exact catalog contract generate one deterministic 72-row section in both authoritative README surfaces, with contract tests that fail on count, operation, marker, language-link, or synchronization drift.

**Steps**

1. Start in `tests/contract/readme-api-sync.test.ts` and replace hard-coded 65-operation expectations with assertions against the exact current catalog exported by WP03.
2. Assert the catalog length is exactly `72`, not merely equal to whatever the runtime currently emits.
3. Assert all seven Mission 12 operation IDs appear exactly once with their exact method and path:
   - `getAelfTokenSeedQuote`.
   - `prepareAelfTokenSeedPurchase` and `sendAelfTokenSeedPurchase`.
   - `prepareAelfTokenCreate` and `sendAelfTokenCreate`.
   - `prepareAelfTokenIssue` and `sendAelfTokenIssue`.
4. Preserve assertions that every agent-facing send request is strict `prepareId`-only and that missing, duplicate, unexpected, or forbidden operations fail closed through the runtime catalog validator.
5. Update `scripts/generate-api-docs.ts` to consume WP03's canonical exact-72 export and runtime OpenAPI; do not duplicate operation metadata in this script.
6. Keep one begin marker and one end marker per authoritative README and preserve deterministic catalog ordering.
7. Make the generator check and update only owned README paths. Treat `README_EN.md` as read-only unless ownership is formally corrected.
8. Establish reciprocal language links between `README.md` and `README.zh-CN.md`; the test must reject missing or self-referential locale links.
9. Create `README.zh-CN.md` and align the two README structures without translating generated operation IDs, paths, command names, config keys, or status literals.
10. Update both README release-status, capability, API, safety, unsupported, verification, and documentation-link sections from 65 to exact 72 where the claim refers to the Mission 12 runtime.
11. Explain that catalog presence and automated tests prove availability/contract shape, not a live-chain `PASS` or external authority.
12. Run generation once, inspect the diff, then run check mode and the focused test to prove idempotence.

**Files**

- Modify `README.md`.
- Create `README.zh-CN.md`.
- Modify `scripts/generate-api-docs.ts`.
- Modify `tests/contract/readme-api-sync.test.ts`.

**Validation**

- `pnpm exec vitest run tests/contract/readme-api-sync.test.ts`
- `pnpm docs:api:check`
- `pnpm verify:catalog`
- Confirm each generated table has exactly 72 data rows and each new Token operation appears once.
- Confirm a second generator run yields no diff in either owned README.

### Subtask T038: Create the canonical live-transaction acceptance runbook

**Purpose**

Create the bilingual operator-to-reviewer runbook that enumerates every Mission 12 live case, gates all writes behind explicit approval and budgets, and hands WP08 an unambiguous status/evidence contract.

**Steps**

1. Create `docs/live-transaction-acceptance.md` as a bilingual document with mirrored English and Chinese meaning for every normative safety statement.
2. State that the document is governance and operating guidance, not authorization and not a copy-paste transaction script.
3. Define the complete stable case catalog for core EOA transfer, harmless curated contract write, Awaken, DAO proposal/vote, NFT create/list/purchase/transfer, and Token quote/purchase/create/issue stages.
4. For every case, document target chain, prerequisite class, per-case cap, approval count/stage, expected effect count, pass condition, blocker condition, and rollback note.
5. Set the normal aggregate cap to exactly `2 ELF` including fees and retain the smaller case caps from the specification, including `0.01 ELF` for transfer, contract, swap, and applicable payments.
6. State that a higher unavoidable protocol minimum cannot be inferred from provider output; it requires a new explicit operator decision within the applicable budget policy or the case remains blocked.
7. Define the separate Token ledger as `UNAPPROVED` until a current quote, worst-case prerequisite count, fee estimate, and reserve are presented and a new cap is explicitly approved.
8. Make read-only discovery the default and require a revision, UTC time, target chain, rollback snapshot, healthy doctors, and an owner-only private ledger outside the repository at mode `0600` before opening any write window.
9. Specify the ascending execution order: read-only preflight, EOA transfer, curated contract write, Awaken, DAO, NFT, then Token.
10. Require exactly one domain at a time, same-owner local human approval, immutable projection review, prepareId-only send, duplicate-send proof, public reconciliation, and confirmed-spend update before the next case.
11. State that this run sends no Mobile approval delivery and does not remove or weaken the approval boundary.
12. Define immediate stop conditions for `UNKNOWN`, degraded readiness, another enabled domain, cap mismatch, stale quote, changed contract set, unexpected allowance, provider drift, or secret-scan finding.
13. Define exact status semantics: `PASS` only from confirmed public effects, `BLOCKED_EXTERNAL` for an exact external gap, and `NOT_RUN` only for a deliberately unattempted case with a reason.
14. Include a final closeout sequence that disables all writes, disables all per-domain flags, reconciles or quarantines in-flight work, restores `GATEWAY_APPROVAL_PROVIDER=nyxid`, reruns read-only doctors, and preserves evidence.

**Files**

- Create `docs/live-transaction-acceptance.md` (target approximately 300–450 lines).

**Validation**

- Compare every listed case and cap against `spec.md`, `data-model.md`, and WP05's live-case catalog.
- Confirm every case has one documented terminal evidence status and no silent omission path.
- Confirm the document contains `2 ELF`, `UNAPPROVED`, `0600`, `BLOCKED_EXTERNAL`, `UNKNOWN`, `GATEWAY_WRITE_MODE=disabled`, and `GATEWAY_APPROVAL_PROVIDER=nyxid` with matching bilingual semantics.
- Confirm no example is executable without a separate, local operator-supplied approval and configuration.

### Subtask T039: Extend the operator guide for the controlled local-approval window

**Purpose**

Integrate Mission 12 into the existing operational guide while keeping NyxID as the durable default and describing local approval as a narrow, same-owner, non-Mobile exception that always rolls back safely.

**Steps**

1. Update `docs/nyxid-aelf-gateway-operator-guide.md` catalog counts and links to the exact-72 README section without rewriting historical 38- or 65-operation evidence as if it occurred on Mission 12.
2. Add a Mission 12 live-window section that links to `docs/live-transaction-acceptance.md` and, once produced by WP08, the public live-evidence surfaces.
3. Document the read-only startup posture: global writes disabled, all domain write flags false, NyxID approval selected, private ledger path supplied locally, and ledger file mode verified as `0600`.
4. Describe the controlled transition to local approval only after stopping new prepares, draining or quarantining in-flight work, taking a rollback snapshot, and verifying same-owner isolation.
5. Explicitly state that no Mobile delivery is used during this acceptance run; do not call the flow a Mobile fallback, automatic fallback, approval bypass, or provider outage workaround.
6. Require all newly created live-window approvals to bind `LOCAL` while pre-existing NyxID-bound approvals retain `NYXID` semantics and cannot be reinterpreted locally.
7. Document the one-domain-at-a-time enablement sequence and the distinction between AELF Token prerequisites and ordinary tDVV actions.
8. Document the normal 2 ELF aggregate cap including fees, smaller case caps, the independent initially unapproved Token cap, and exact/capped allowance handling.
9. Add an incident row for `UNKNOWN`, degraded readiness, provider/contract drift, unexpected allowance, budget mismatch, and sanitizer finding; every row must stop new writes and preserve durable evidence.
10. Extend rollback to restore all write flags disabled and `GATEWAY_APPROVAL_PROVIDER=nyxid`, then rerun readiness in read-only mode before declaring closure.
11. Preserve the rule that confirmed effects and allowances are not deleted or silently revoked; any revoke is a separately authorized operator action.
12. Use placeholders for all local paths, URLs, IDs, addresses, and credentials; never include an observed operator value.

**Files**

- Modify `docs/nyxid-aelf-gateway-operator-guide.md`.

**Validation**

- Review all catalog-count claims and distinguish historical evidence from current contract state.
- Confirm local approval is described as explicit, same-owner, and temporary, with no Mobile delivery and no automatic fallback.
- Confirm both entry and exit checklists fail closed on degraded/unknown state.
- Confirm the final state is write-disabled NyxID approval, not merely a stopped process.

### Subtask T040: Turn the live checklist into WP08's exact execution handoff

**Purpose**

Update the existing capability checklist so WP08 can execute or truthfully block every live case without improvising fixtures, widening spend, or mistaking automated evidence for live evidence.

**Steps**

1. Update `docs/v0.3.0-agent-capabilities-live-checklist.md` to cover the exact 72-operation Mission 12 catalog while preserving dated v0.3 historical notes where they remain provenance rather than current claims.
2. Replace obsolete cross-lane/WP references only where this owned document would otherwise contradict current ownership; do not rewrite unrelated historical evidence.
3. Add preflight gates for WP06's complete release gate and doctors, WP05's read-only runner, private ledger location/permissions, rollback snapshot, and evidence sanitizer.
4. Require `GATEWAY_WRITE_MODE=disabled` and NyxID approval before preflight, then document the explicit temporary local-approval transition for the controlled window.
5. Add a case-by-case checkbox/table matching the canonical case IDs from WP05 rather than inventing documentation-only IDs.
6. For each case, require the current revision, UTC time, chain, bounded value/quantity, status, prerequisite, effect count, and confirmed transaction reference when status is `PASS`.
7. Require normal confirmed plus reserved exposure to remain within `2 ELF` including fees and within the smaller case cap before every next write.
8. Keep Token budget accounting independent and `UNAPPROVED`; explicitly prohibit SEED purchase until a current quote and a newly explicit complete cap approval exist.
9. Require missing endpoint, balance, liquidity, authority, asset, listing, active proposal, stable quote, or MainChain funding to become `BLOCKED_EXTERNAL`.
10. State that automated, dry-run, mocked, schema, provider-contract, configured-flag, or OpenAPI evidence can never promote a live case to `PASS`.
11. Require one domain at a time and immediate close on `UNKNOWN`, degraded readiness, budget/cap drift, or unexpected allowance; no replacement prepare may guess an uncertain result.
12. Add the final WP08 handoff: generate through the strict allowlist, manually inspect, run contract/security/release gates, restore write-disabled NyxID approval, then publish without rewriting blocked cases.

**Files**

- Modify `docs/v0.3.0-agent-capabilities-live-checklist.md`.

**Validation**

- Cross-check case IDs and CLI behavior against WP05 implementation and `--help` output.
- Cross-check doctor/release commands and status semantics against WP06 tests.
- Confirm every external gap has a `BLOCKED_EXTERNAL` path and no fallback action.
- Confirm checklist completion requires proof of restored write-disabled NyxID approval.

### Subtask T041: Correct the workflow approval and interaction catalogs

**Purpose**

Describe the shipped curated Token lifecycle and its actual staged per-intent approvals without presenting a future composite Manifest, provider-native workflow, or Mobile delivery as current Mission 12 behavior.

**Steps**

1. Update `docs/workflow-approval-catalog.md` from the exact 65-operation snapshot to the exact 72-operation current source while preserving clearly labeled historical snapshots.
2. Add one Token quote row with zero approval/effects and three Token prepare/send workflow rows for purchase, create, and issue.
3. Describe allowance prerequisites as independent prepared, approved, dispatched, reconciled effects; do not hide approve plus purchase or approve plus create behind one send.
4. Record current approval counts as staged and state-dependent: each prepared effect gets its own same-owner approval, while read-only quote gets none.
5. Move SEED purchase/create/issue out of “provider-only/not exposed” status and into the shipped curated Gateway section; leave auctions and unrelated eForest capabilities unsupported.
6. Update `docs/workflow-interaction-guide.md` to distinguish current Mission 12 behavior from future `BOUNDED_COMPOSITE` ideas.
7. Replace any claim that direct SEED purchase through initial issue currently uses one Manifest approval; Mission 12 deliberately uses independently durable intents and approvals.
8. Describe what the owner reviews for each stage: chain, symbol, quote/cap, spender/allowance, token configuration, issue amount/recipient, fee/risk, expiry, and payload hash.
9. Explain residual-state behavior: confirmed purchase is never repeated when create fails; confirmed create is never repeated when synchronization or issue fails.
10. Preserve exact or lower allowance, send-by-reference, same-owner binding, and `UNKNOWN` quarantine rules.
11. State that local human approval is the controlled acceptance channel and Mobile delivery remains unused for this run; normal final/default provider remains NyxID.
12. Keep generic provider/MCP dispatch, arbitrary raw transaction, generalized multi-transaction Manifest, recurring spend, and unrelated mainnet DApp writes explicitly unsupported.

**Files**

- Modify `docs/workflow-approval-catalog.md`.
- Modify `docs/workflow-interaction-guide.md`.

**Validation**

- Count all documented exact catalog operation IDs and compare with the canonical 72-operation export.
- Confirm quote, purchase, create, and issue wording matches `contracts/token-lifecycle.openapi.yaml` and WP03 behavior.
- Confirm no current-state section claims one composite approval for the staged Token lifecycle.
- Confirm unsupported surfaces remain clearly separated from shipped Gateway operations.

### Subtask T042: Lock publication navigation and completion-audit truthfulness

**Purpose**

Make the public documentation set discoverable and add contract coverage that prevents missing cases, false PASS promotion, unsafe public fields, stale links, or omitted safe-state restoration.

**Steps**

1. Update `docs/output/README.md` as a navigation-only publication boundary; link the acceptance runbook, both authoritative READMEs, operator guide, approval catalog, interaction guide, checklist, and WP08 evidence destinations without duplicating their content.
2. Extend `tests/contract/completion-audit.test.ts` with Mission 12 documentation assertions while preserving the existing v0.2 historical completion-audit tests and 38-operation compatibility checks.
3. Assert both authoritative README files exist, have reciprocal language links, contain the generated exact-72 section, and link the acceptance/evidence documentation.
4. Assert the acceptance catalog enumerates every WP05 live case exactly once and gives each a chain, cap, evidence status contract, and rollback path.
5. Assert status vocabulary is closed to `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN` for public case outcomes.
6. Assert documentation states that PASS requires a confirmed public transaction reference for every applicable write and cannot be inferred from automated evidence.
7. Assert external prerequisite gaps map to `BLOCKED_EXTERNAL` and cannot be promoted by editing a status token alone or inserting placeholders such as `TBD`.
8. Assert Token purchase remains forbidden while its independent budget is `UNAPPROVED` and requires a newly explicit approved cap.
9. Assert the normal aggregate budget is `2 ELF` including fees and every case retains its smaller cap.
10. Assert the documented private ledger is outside the repository with mode `0600`, while committed output follows the exact public allowlist.
11. Add adversarial forbidden-content fixtures for addresses, wallet IDs, local paths, credentials, provider payloads/raw responses, and signed bytes without embedding realistic secrets in the repository.
12. Assert the closeout contract explicitly restores `GATEWAY_WRITE_MODE=disabled`, all domain flags false, and `GATEWAY_APPROVAL_PROVIDER=nyxid` after WP08.
13. Keep tests deterministic and offline: inspect tracked documents and canonical code contracts only; never contact a live provider, node, wallet, or operator ledger.
14. Run focused tests, documentation generation check, secret scan, and the full release gate after all owned surfaces are aligned.

**Files**

- Modify `docs/output/README.md`.
- Modify `tests/contract/completion-audit.test.ts`.

**Validation**

- `pnpm exec vitest run tests/contract/completion-audit.test.ts tests/contract/readme-api-sync.test.ts`
- `pnpm docs:api:check`
- `pnpm secret:scan`
- `pnpm verify:release`
- Confirm tests remain offline and reject a synthetic false-PASS/status-only promotion.

## Definition of Done

- [ ] Only the eleven frontmatter `owned_files` are changed by the WP07 implementation.
- [ ] Only `README.zh-CN.md` and `docs/live-transaction-acceptance.md` are newly created owned paths.
- [ ] `README.md` and `README.zh-CN.md` are reciprocal, semantically aligned authoritative surfaces.
- [ ] Generated API sections are deterministic, synchronized, and contain exactly 72 operations.
- [ ] All seven curated Token operation IDs appear exactly once with their exact paths and methods.
- [ ] Historical 38- and 65-operation evidence remains clearly historical and is not rewritten as Mission 12 live proof.
- [ ] The live acceptance runbook enumerates every WP05 case with one status contract and no omission path.
- [ ] Normal live spend is capped at 2 ELF including fees and each case retains its smaller cap.
- [ ] The independent Token budget starts `UNAPPROVED`; no Token purchase is documented as allowed before a newly explicit complete cap approval.
- [ ] Read-only is the default, one domain is enabled at a time, and `UNKNOWN` or degraded state stops new writes.
- [ ] Mobile delivery is unused during the run, while same-owner local human approval remains mandatory.
- [ ] The private ledger is documented as mode `0600`, owner-only, and outside the repository.
- [ ] Public output is strict-allowlist and excludes addresses, wallet IDs, local paths, credentials, provider payloads, raw responses, and signed bytes.
- [ ] `PASS` requires a confirmed public transaction result; external gaps are `BLOCKED_EXTERNAL`, never fabricated PASS.
- [ ] WP08 closeout requires write-disabled NyxID approval and preserved durable evidence.
- [ ] Workflow catalog and interaction guide describe staged per-intent Token approvals, not a shipped composite Manifest.
- [ ] Completion-audit tests reject false PASS, placeholders, missing cases, stale links, forbidden public fields, and missing rollback language.
- [ ] Focused contract tests, API-doc check, exact-catalog verification, secret scan, and full release gate pass.
- [ ] `git diff --check` passes and the final diff contains no operator-specific value or unowned path.

## Risks

- **Dependency drift**: WP03, WP05, or WP06 may expose names different from planning artifacts. Mitigation: document and test checked-in canonical exports/CLI help; report gaps rather than guessing.
- **Legacy README ambiguity**: `README_EN.md` exists but is outside WP07 ownership. Mitigation: do not edit it; require an ownership correction if it remains an authoritative public surface that would contradict the exact-72 pair.
- **Historical evidence corruption**: global replacement of 65 with 72 could falsify older release records. Mitigation: update current contract claims only and retain dates/revisions on historical evidence.
- **False live confidence**: catalog, unit, or provider-contract success may be mistaken for chain success. Mitigation: contract-test the strict PASS definition and blocked-state language.
- **Budget conflation**: the observed 2 ELF SEED price could be mistaken for either normal budget authority or Token cap approval. Mitigation: repeat that Token accounting is separate, starts unapproved, and needs a new full-cap decision.
- **Privacy leakage**: examples or copied responses could expose identity, paths, provider payloads, or signed data. Mitigation: strict allowlist, synthetic adversarial fixtures, secret scan, and manual review.
- **Unsafe rollback wording**: “stop the process” may leave writes or local approval enabled. Mitigation: require explicit disabled flags, NyxID restoration, read-only restart, and doctor verification.
- **Bilingual semantic drift**: one language may omit a cap or stop condition. Mitigation: reciprocal structure, literal invariant assertions, and side-by-side curator review.

## Reviewer Guidance

Review this package as a safety and truthfulness contract, not a prose polish change.

1. Compare exact catalog count, paths, and operation IDs against WP03's runtime export and OpenAPI.
2. Compare every documented live case and case ID against WP05; no documentation-only substitute case is acceptable.
3. Compare doctor, release, and rollback wording against WP06; a degraded report must never permit a write.
4. Trace FR-001, FR-005, FR-006, FR-011, FR-012, FR-013, NFR-003, and NFR-006 to explicit text plus a deterministic assertion where practical.
5. Search both languages for all budget and stop invariants; reject any translation that weakens `including fees`, per-case caps, `UNAPPROVED`, one-domain-at-a-time, or `UNKNOWN` closure.
6. Verify Mobile delivery is absent from the acceptance path but same-owner local human approval, immutable prepare, prepareId-only send, exactly-once dispatch, and reconciliation remain present.
7. Inspect public examples and tests for addresses, wallet IDs, local paths, credentials, provider payloads/raw responses, or signed bytes; do not rely only on automated secret patterns.
8. Verify every PASS path requires a confirmed public transaction reference and every external gap remains `BLOCKED_EXTERNAL`.
9. Verify WP08 cannot proceed to Token purchase on an old, inferred, or default cap and cannot close without restoring write-disabled NyxID approval.
10. Check `git diff --name-only` against frontmatter ownership. Reject out-of-map edits, especially to dependency source, WP08 evidence artifacts, mission files, or `README_EN.md`.
11. Resolve the legacy `README_EN.md` authority question explicitly before approval if it still presents stale catalog claims; do not silently broaden WP07 ownership.
12. Rerun the focused tests and generation check independently, then inspect the generated README sections and navigation links by hand.

## Activity Log

- 2026-08-06T18:50:25Z – codex:gpt-5.6-sol:curator-carla:curator – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T19:17:01Z – codex:gpt-5.6-sol:curator-carla:curator – shell_pid=82955 – Ready for review: exact-72 bilingual catalog, runbook, operator/checklist/workflow docs, and completion contracts complete. Focused/docs/catalog/security/typecheck/contract/completion/dependency gates pass; full release reached nyxid-approval-doctor and is externally gated by NYX_LOGIN_REQUIRED and RUNTIME_READINESS_UNAVAILABLE.
- 2026-08-06T19:18:21Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T19:28:52Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T19:34:57Z – codex:gpt-5.6-sol:curator-carla:curator – shell_pid=82955 – Started implementation via action command
- 2026-08-06T19:43:04Z – codex:gpt-5.6-sol:curator-carla:curator – shell_pid=82955 – Cycle 2 closes all four review findings: exact-72 active preflight, WP05 sanitizer/public-boundary deletion-sensitive audit, explicit local-link allowlist, and exact-once ordered API markers. Focused, contract, security, docs, catalog, secret scan, typecheck, diff check passed; no live write and no push.
- 2026-08-06T19:45:07Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T19:54:44Z – user – shell_pid=82955 – Review passed: cycle 2 closes exact-72 preflight, production sanitizer deletion sensitivity, exact local-link allowlist, and marker/idempotence findings; requested offline gates passed
