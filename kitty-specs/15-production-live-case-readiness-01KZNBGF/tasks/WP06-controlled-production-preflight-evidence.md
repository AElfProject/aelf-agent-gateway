---
work_package_id: WP06
title: Controlled production preflight and evidence
dependencies:
- WP05
requirement_refs:
- C-003
- C-004
- C-005
- C-007
- C-008
- FR-005
- FR-006
- FR-007
- FR-008
- FR-009
- FR-010
- FR-011
- FR-012
- NFR-001
- NFR-005
- NFR-006
- NFR-007
- NFR-008
- NFR-009
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T027
- T028
- T029
- T030
- T031
- T032
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: human-in-charge
authoritative_surface: docs/
create_intent: []
execution_mode: planning_artifact
model: ''
owned_files:
- docs/live-transaction-acceptance-report.md
- docs/live-transaction-evidence.json
- docs/live-transaction-evidence.md
role: human-in-charge
tags: []
shell_pid: "36223"
---

# WP06: Controlled production preflight and evidence

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `human-in-charge`
- **Role**: `human-in-charge`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's task type and authoritative surface.

---

## Objective

Run one revision-bound production acceptance window for all 14 no-Mobile cases. Start safely read-only, evaluate every case through current typed facts, execute only ordinary tDVV cases that are currently READY and within the standing bounded authorization, reconcile each effect exactly once, publish txId/AelfScan references for confirmed writes, publish a real zero-effect TOKEN-01 observation, and finish write-disabled with every domain flag false.

This WP creates only the three public evidence files listed in ownership. It must not change source code, test fixtures, runtime architecture, case definitions, caps, provider contracts, or private ledger content.

## Context And Authority

The committed Mission 15 spec/plan records the operator's standing decision for this acceptance window:

- no Mobile approval or extra local UI click is required;
- every write still creates an immutable prepare and same-owner durable LOCAL approval record;
- ordinary cases execute only on tDVV;
- one ordinary case exposure is <=0.01 ELF including value, allowance, and fee;
- aggregate normal reserved + confirmed exposure is <=2 ELF;
- the existing confirmed CORE-01 effect is not repeated;
- TOKEN-02/TOKEN-03 MainChain purchase/create is not authorized and must not prepare;
- a fresh TOKEN-01 quote is read-only and grants no Token spend authority;
- test wallet addresses, confirmed txIds, and AelfScan links may be public, but minimization still applies;
- private key, JWT, signed transaction, provider raw payload, and private ledger/path remain forbidden.

This standing authorization is sufficient for ready normal tDVV cases inside those exact bounds. Stop and return to the operator only if implementation requires MainChain Token funding/authorization, a cap increase, a different wallet/account/chain/action, destructive repository operation, or another scope expansion.

Start using:

```bash
spec-kitty agent action implement WP06 --agent codex --mission 15-production-live-case-readiness-01KZNBGF
```

Use only the lane/worktree returned by Kitty. Do not push or merge to main. Do not publish the private ledger or environment dump.

## Branch Strategy

- Planning/base: `codex/14-aelf-reconciliation-review-closure`
- Dependency: approved WP05 and all transitive runtime WPs.
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- External execution is serialized; no parallel lane may mutate the candidate during the window.
- Evidence commit uses English git-cz + Emoji and only the three owned files.

## Safety Envelope

1. Candidate revision is immutable during the run.
2. Default and final posture is `GATEWAY_WRITE_MODE=disabled`, all domain write flags false.
3. Private ledger/case plan stay outside the repository, are regular non-symlink files, and use Unix mode 0600.
4. Public provider/node calls are bounded GET/RPC reads until a specific case passes all gates.
5. Exactly one write domain may be enabled for exactly one case.
6. Final gate is rerun after activation and before prepare.
7. Every send follows verified LOCAL approval and contains only prepareId.
8. PENDING/UNKNOWN/FAILED/drift stops new execution; no replacement transaction.
9. No MainChain Token write occurs.
10. Public evidence is generated through the reviewed sanitizer and manually inspected before commit.

### Subtask T027: Freeze candidate revision and prove safe read-only startup

**Purpose**: Establish one exact eligible revision and durable safe starting state before provider discovery or writes.

**Steps**:

1. Confirm WP01-WP05 are approved and integrated on one exact commit; record only the full public commit SHA and UTC time in the report.
2. Run focused/full/typecheck/build/contract/architecture/security/docs/dependency/secret gates required by the approved WPs.
3. Read candidate runtime configuration through safe config/readiness surfaces; do not dump the environment.
4. Require:
   - write mode disabled;
   - every CORE/AWAKEN/DAO/NFT/TOKEN write flag false;
   - no active/pending unknown dispatch requiring reconciliation;
   - storage/audit/identity/node/provider read readiness not degraded by a secret finding.
5. Create a new owner-only private run ledger and reviewed closed case plan outside the repository without recording literal paths in tracked output.
6. Set target normal aggregate cap <=2 ELF, per-case cap <=0.01 ELF, approval provider LOCAL for active windows, same decision/intent owner, and Token budget UNAPPROVED.
7. Include all 14 case IDs exactly once in canonical order; existing confirmed CORE-01 evidence is imported only through reviewed public/durable facts and marked non-repeatable.
8. If safe startup fails, publish no new PASS and perform zero write; record only a bounded stop reason.

**Owned output**:

- `docs/live-transaction-acceptance-report.md`

**Validation**:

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
```

### Subtask T028: Run one complete typed fourteen-case production preflight

**Purpose**: Replace stale blanket blockers with current READY or exact external prerequisites while remaining read-only.

**Steps**:

1. Run the live CLI in default/read-only mode against the reviewed case plan and private ledger; omit `--execute`.
2. Evaluate in exact order: CORE-01, CORE-02, AWAKEN-01, DAO-01, DAO-02, NFT-01..05, TOKEN-01..04.
3. Use only Gateway typed adapters/services for facts. Raw HTTP may be used for operator diagnosis but never to establish a case result or copied into evidence.
4. Require provider calls <=15 seconds and page sizes <=20.
5. For each case record one of:
   - READY with current typed fact digests and no write action;
   - BLOCKED_EXTERNAL with the specific bounded prerequisite/next action;
   - existing confirmed/non-repeatable case state where applicable.
6. TOKEN-01 may record a fresh available FT quote with public symbol/status/ELF price and zero effect; keep Token budget UNAPPROVED.
7. TOKEN-02/TOKEN-03 must show MainChain funding/authorization/confirmed-SEED prerequisites and zero prepare.
8. Verify the preflight generated zero approval, signing, broadcast, Mobile request, and chain effect, and did not enable a domain.

**Validation**:

- Exactly 14 unique terminal readiness observations exist in private state.
- No generic fallback/unavailable provider defect is reported as an external prerequisite.
- Candidate remains write-disabled/all flags false.

### Subtask T029: Execute only currently READY bounded tDVV normal cases

**Purpose**: Produce real evidence only where all current facts satisfy the fixed safety envelope.

**Steps**:

1. Select only normal tDVV cases marked READY by T028. Never re-execute CORE-01 or execute TOKEN-02/TOKEN-03.
2. Before each case, calculate atomic `value + allowance + worst-case fee` and require <=0.01 ELF and aggregate reserved+confirmed <=2 ELF.
3. Invoke the reviewed CLI with exact run/revision/plan/ledger, `--execute`, `--ack-local-owner`, and `--ack-no-mobile`.
4. Allow the runner to enable only that case's domain and re-run the typed gate.
5. If the fresh gate blocks or any fact drifts, persist the exact blocker and require zero prepare/approval/send.
6. If still READY, inspect the immutable preview against the reviewed plan/cap/chain/contract/method/amount/allowance/fee/expiry/payload hash.
7. Let the runner create the authenticated same-owner LOCAL approval record. Verify status/provider/owner/preview binding before send; no UI or Mobile action is used.
8. Send the original prepareId only once. Do not create a replacement case, fixture, wallet, recipient, chain, or larger cap when blocked.
9. Stop the entire execution window on UNKNOWN/PENDING until the same transaction is reconciled; stop on FAILED without retrying a replacement.
10. After each case, require the domain is disabled and budget reflects the reservation/confirmation truthfully.

**Decision boundary**:

Ask the operator before proceeding only if a case requires a cap above 0.01 ELF, total above 2 ELF, AELF MainChain spend, a different account/chain/action, or an unreviewed external prerequisite.

### Subtask T030: Reconcile confirmed effects and publish transaction references

**Purpose**: Ensure every write PASS is independently verifiable and exactly-once.

**Steps**:

1. Reconcile each sent prepareId through durable dispatch plus the public node adapter.
2. Require transaction identity matches the query, status is confirmed, effect decoding is unambiguous, and effect count is exactly 1.
3. Verify exact valueRaw, allowanceRaw, feeRaw, symbol/decimals, case ID, chain, contract/method, and expected effect.
4. Invoke duplicate send proof for the same prepareId only where the reviewed case requests it; require the same tx identity and zero second signing/broadcast.
5. Publish a txId and/or AelfScan link only after confirmed reconciliation. The link must be public, accessible, and contain no auth/query secret.
6. Count confirmed exposure once and retain confirmed facts if later cleanup fails.
7. Never mark a pending/failed/unknown or effect-mismatch transaction PASS.
8. Record public wallet address only if necessary for independent verification and accepted by the existing public schema; otherwise omit it.

**Owned output**:

- the three WP06 evidence/report files, generated later through the sanitizer

### Subtask T031: Publish exact blockers and TOKEN-01 read evidence

**Purpose**: Give the operator a truthful complete matrix, including cases that cannot execute.

**Steps**:

1. Use the reviewed publisher to generate `docs/live-transaction-evidence.json` and `.md` from the private ledger.
2. Preserve exact 14-case order and one terminal public status per row.
3. For each blocked case, publish a specific bounded next action such as harmless contract, proposer authority, active proposal/voter rights, disposable symbol, owned collection/item, active listing, recipient, MainChain funding/Token approval, or create/sync state.
4. Publish TOKEN-01 as read-only PASS only if quote freshness/status/contract binding is current; include zero effect and no tx reference or approval implication.
5. Keep TOKEN-02/TOKEN-03 blocked with zero prepare/sign/broadcast and no MainChain tx.
6. Update `docs/live-transaction-acceptance-report.md` with revision, UTC window, gate summary, executed case summary, total bounded exposure, confirmed references, and safe-close result.
7. Do not copy private ledger JSON, provider response, local path, environment, wallet ID, bearer/JWT, signed bytes, or stack trace.
8. Compare Markdown/JSON rows programmatically and manually inspect the exact diff.

**Validation**:

```bash
pnpm live:evidence:publish --help
pnpm exec vitest run tests/security/live-evidence-boundary.test.ts tests/contract/completion-audit.test.ts
pnpm secret:scan
git diff --check
```

Use the real reviewed publisher invocation required by its CLI; `--help` above is a safe interface check, not the publication command.

### Subtask T032: Prove final safe posture and close evidence

**Purpose**: End with no residual authorization, unresolved dispatch, or private-data exposure.

**Steps**:

1. Require final runtime configuration:
   - `GATEWAY_WRITE_MODE=disabled`;
   - all domain write flags false;
   - no Mobile delivery;
   - no active write window;
   - no unexpected pending/unknown dispatch.
2. If a known transaction remains pending/unknown, do not claim closure; keep writes disabled and continue reconciliation of that same tx only.
3. Re-run focused evidence/security tests, full release gates, docs checks, dependency audit, and secret scan on the exact evidence revision.
4. Scan all three owned files for private/personal paths, credentials, signed/raw transaction data, provider payload markers, and forbidden fields.
5. Verify every confirmed write has one public transaction reference and every blocked case has zero dispatch/effect.
6. Verify total normal exposure stayed within per-case/aggregate caps and Token spend stayed zero/unapproved.
7. Commit only the three owned public evidence files with an English git-cz + Emoji message.
8. Report exact PASS/BLOCKED_EXTERNAL/NOT_RUN counts, confirmed tx references, total normal exposure, TOKEN-01 result, excluded Token writes, gate results, final safe posture, and no-push status.

**Validation**:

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

- Candidate revision and execution window are fixed and traceable.
- Safe read-only startup and final write-disabled/all-flags-false posture are both proven.
- All 14 cases have exactly one truthful public terminal row in canonical order.
- TOKEN-01 uses a fresh typed zero-effect quote or a truthful specific blocker.
- TOKEN-02/TOKEN-03 produce zero MainChain prepare/approval/sign/broadcast.
- Only currently READY tDVV normal cases execute, with <=0.01 ELF per case and <=2 ELF aggregate.
- Every executed write has durable same-owner LOCAL approval, prepareId-only send, one confirmed effect, and public txId/AelfScan reference.
- Duplicate proof creates zero second signing/broadcast; pending/unknown never causes replacement.
- Public JSON/Markdown/report contain no private/provider/secret/path material and pass all gates.
- Only the three owned files changed, an evidence commit exists, and nothing was pushed.

## Risks And Mitigations

- **Provider drift**: final revalidation immediately before prepare.
- **Budget undercount**: atomic value+allowance+fee reservation and confirmed replacement.
- **Standing authorization overreach**: fixed tDVV/caps/actions; operator decision required for expansion.
- **Duplicate transaction**: prepareId-only send, durable dispatch, stop-on-unknown.
- **False PASS**: confirmed public effect and transaction identity mandatory.
- **Evidence leakage**: reviewed sanitizer, positive allowlist, manual diff, secret/path scans.
- **Unsafe close**: writes disabled first; reconcile same transaction without new effects.

## Reviewer Guidance

Reject if the revision changed mid-run, any case is missing, CORE-01 is repeated, a generic blocker hides missing rights, TOKEN-02/03 prepares, a normal cap is exceeded, approval is not durably LOCAL/same-owner, Mobile/UI is used, a duplicate sign/broadcast occurs, a write PASS lacks one effect/tx reference, public evidence contains private/provider data, or final safe posture is unproven. Independently verify public tx references and exact JSON/Markdown parity.

## Activity Log

- 2026-08-10T16:52:20Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – Started implementation via action command
- 2026-08-10T17:09:13Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T18:02:59Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – Started implementation via action command
- 2026-08-10T20:29:38Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – No-write evidence: frozen runtime candidate 626117e5b510a18be3691b4cb2b70235566332ac; exact 14 terminal rows = 1 existing confirmed/non-repeatable CORE-01 + 1 read-only TOKEN-01 PASS (NYXQA AVAILABLE at 2 ELF, effect 0) + 12 BLOCKED_EXTERNAL; normal tDVV WRITE READY = 0, so T029 was a no-op and --execute was omitted; 0 new domain enable, prepare, approval, signing, send, broadcast, Mobile request, transaction, or chain effect; Token budget remained UNAPPROVED and Token spend 0; final posture write-disabled with all domain flags false; focused/full/static/contract/architectural/security/docs/dependency/secret/diff/parity gates PASS; docs commit e6a9a51; no push or merge.
- 2026-08-10T20:30:25Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T20:43:04Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T20:46:17Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – Started implementation via action command
- 2026-08-10T21:14:54Z – codex:gpt-5.6-sol:human-in-charge:human-in-charge – shell_pid=36223 – Cycle-2 docs-only regeneration: reused the unchanged owner-only controlled state; did not rerun T028 or perform any live read, write, approval, signing, broadcast, Mobile request, or --execute action. Publisher b9dffa6 re-projected 10 case-specific blocked prerequisites while preserving candidate 626117e5b510a18be3691b4cb2b70235566332ac, the original observation window, statuses, effects, transaction reference, and TOKEN-01 read. Integration overlay was b9dffa6 + sibling scanner hotfix af53546 + docs commit 5950e42; focused/full/static/contract/architectural/security/docs/dependency/secret/diff/parity/private-path gates passed. Native lane full retained 3 known scanner false positives because af53546 is a sibling commit and was not added to the docs commit. CORE-01 remains existing confirmed/non-repeatable at 0.001 ELF value and 0.004175 ELF total exposure with its public transaction reference retained in docs/live-transaction-evidence.json; TOKEN-01 remains NYXQA AVAILABLE at 2 ELF, read-only effect 0; new exposure and Token spend remain 0; write mode disabled and all domain flags false; no push or merge.
- 2026-08-10T21:16:29Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T21:29:58Z – user – shell_pid=36223 – Review passed: cycle-3 independent review verified source fix, regenerated evidence, overlay gates, RPC facts, and safe final posture
