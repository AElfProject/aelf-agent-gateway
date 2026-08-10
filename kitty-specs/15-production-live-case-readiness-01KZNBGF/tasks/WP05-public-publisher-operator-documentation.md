---
work_package_id: WP05
title: Public publisher and operator documentation
dependencies:
- WP04
requirement_refs:
- C-005
- C-006
- C-007
- C-008
- FR-006
- FR-009
- FR-010
- FR-011
- FR-012
- NFR-001
- NFR-007
- NFR-008
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T023
- T024
- T025
- T026
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: scripts/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- scripts/publish-live-evidence.ts
- README.md
- docs/live-transaction-acceptance.md
- docs/nyxid-aelf-gateway-operator-guide.md
- docs/security-review.md
- docs/completion-audit.md
- tests/security/live-evidence-boundary.test.ts
- tests/contract/completion-audit.test.ts
- tests/contract/readme-api-sync.test.ts
role: reviewer
tags: []
shell_pid: "36223"
---

# WP05: Public publisher and operator documentation

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's task type and authoritative surface.

---

## Objective

Synchronize the public evidence publisher and durable operator documentation with the approved Mission 15 behavior. Public artifacts must distinguish fixed provider defects from current external prerequisites, show the exact next action for every blocked case, publish real TOKEN-01 read evidence and confirmed txId/AelfScan references, and preserve a strict positive privacy allowlist.

This WP updates tooling and long-lived guidance only. It does not perform a production preflight or chain write and does not edit the three revision-bound evidence files owned by WP06.

## Context

Existing live docs still say Awaken/TomorrowDAO/eForest are generally unavailable or unconfigured. Production reads have disproved that blanket narrative. After WP04, the runner can persist specific prerequisites and a TOKEN-01 quote, and can create a same-owner LOCAL approval record from the operator's explicit CLI acknowledgements without Mobile/UI interaction.

Keep these distinctions exact:

- automated tests and typed readiness are not live-chain PASS;
- a read PASS has zero effect and an allowlisted typed observation;
- a write PASS requires exactly one confirmed effect and public transaction identity;
- a provider code defect is not an external prerequisite;
- ordinary writes are tDVV-only;
- TOKEN-02 and TOKEN-03 MainChain purchase/create remain outside this mission;
- public test wallet addresses are permitted by operator policy, but do not add them to artifacts unless an existing schema/verification purpose requires them;
- secrets, signed data, provider raw payload, and private ledger/path remain forbidden.

Start using:

```bash
spec-kitty agent action implement WP05 --agent codex --mission 15-production-live-case-readiness-01KZNBGF
```

Use only the Kitty lane/worktree and owned files. Create at least one English git-cz + Emoji implementation commit. Do not push or run live writes.

## Branch Strategy

- Planning/base: `codex/14-aelf-reconciliation-review-closure`
- Dependency: approved WP04 output.
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- WP06 will own only revision-bound evidence files after this WP passes review.
- Remote operations and real chain effects are out of scope.

## Test Strategy

Drive publisher changes from the public filesystem/API artifact boundary. Use synthetic private ledgers containing sentinel secrets and provider fields, then prove positive projection excludes them. Do not weaken schema validation or test by matching internal implementation calls.

### Subtask T023: Add RED publisher and privacy cases

**Purpose**: Capture the public behavior required for specific prerequisites, TOKEN-01, and confirmed transaction references before changing the publisher/docs.

**Steps**:

1. Extend `tests/security/live-evidence-boundary.test.ts` through `publishLiveEvidence()` using owner-only temporary ledgers outside the repository fixture root where the test contract requires it.
2. Add a complete 14-case ledger containing:
   - one TOKEN-01 read-only confirmed observation;
   - representative specific DAO/NFT/Token prerequisites;
   - one confirmed write with exactly one effect and a public transaction reference;
   - NOT_RUN rows with no false evidence.
3. Assert exact canonical ordering and JSON/Markdown semantic parity.
4. Assert TOKEN-01 output has only allowed symbol/status/price fields, effect count 0, no tx reference, and no approval/budget implication.
5. Assert confirmed write output contains the public txId/AelfScan reference and bounded amount/effect count.
6. Inject private key-shaped strings, JWT/auth, signed transaction, provider raw response, internal IDs, wallet repository fields, local/private paths, and unknown keys; publication must reject or omit them according to the closed source schema.
7. Assert specific prerequisite text is bounded, static, and contains no interpolated provider identity/address/URL.
8. Prove pre-fix RED for at least the new prerequisite or TOKEN-01 projection behavior.

**Files**:

- `tests/security/live-evidence-boundary.test.ts`
- `tests/contract/completion-audit.test.ts` where the public completion contract applies

**Validation**:

```bash
pnpm exec vitest run tests/security/live-evidence-boundary.test.ts tests/contract/completion-audit.test.ts
```

### Subtask T024: Update publisher and long-lived operator documentation

**Purpose**: Make the supported workflow and current case semantics discoverable without relying on private mission memory.

**Steps**:

1. Update `scripts/publish-live-evidence.ts` only as needed to render WP03's expanded specific prerequisites and TOKEN-01 typed observation through a positive allowlist.
2. Preserve atomic JSON/Markdown publication, owner-only input checks, repository-root output restriction, path safety, exact revision/timestamp validation, and overwrite semantics.
3. Update `docs/live-transaction-acceptance.md`:
   - retain all 14 cases and canonical order;
   - describe each typed gate and exact next prerequisite class;
   - distinguish provider defect from external prerequisite;
   - explain no-Mobile acknowledged CLI -> durable LOCAL approval -> prepareId-only send;
   - state per-case <=0.01 ELF and aggregate <=2 ELF normal caps;
   - state TOKEN-02/TOKEN-03 MainChain exclusion.
4. Update `docs/nyxid-aelf-gateway-operator-guide.md` with the reviewed read-only/default execution commands and safe-close verification, without literal private paths or credentials.
5. Update README links/summary only where behavior changed; avoid duplicating the full runbook.
6. Ensure text never calls automated/provider-contract/preflight evidence a live write PASS.
7. Use bilingual wording where existing docs are bilingual and keep canonical status terms unchanged.
8. Do not edit WP06's current evidence/report files.

**Files**:

- `scripts/publish-live-evidence.ts`
- `README.md`
- `docs/live-transaction-acceptance.md`
- `docs/nyxid-aelf-gateway-operator-guide.md`

**Validation**:

```bash
pnpm exec vitest run tests/security/live-evidence-boundary.test.ts tests/contract/readme-api-sync.test.ts
pnpm docs:api:check
```

### Subtask T025: Synchronize completion, security, and README contracts

**Purpose**: Keep release-facing governance aligned with the new observable workflow.

**Steps**:

1. Update `docs/security-review.md` with the provider trust boundaries, no raw payload rule, same-owner LOCAL decision source, no Mobile delivery, MainChain exclusion, one-domain posture, and duplicate-send protection.
2. Update `docs/completion-audit.md` to require:
   - executable bundle smoke rather than import-only checks;
   - 14 explicit gate definitions and zero fallback;
   - specific blocked prerequisites;
   - TOKEN-01 zero-effect read semantics;
   - final write-disabled/all flags false.
3. Extend `tests/contract/completion-audit.test.ts` and `tests/contract/readme-api-sync.test.ts` so deletion of any critical statement or catalog row fails.
4. Keep OpenAPI operation IDs/routes unchanged; this mission adds no public route.
5. Check every doc reference is repository-relative and contains no personal path.
6. Check public tx references are allowed only for confirmed effects and do not include surrounding provider/node payload.
7. Confirm wallet addresses are neither required nor accidentally copied; the operator's permission to publish test addresses does not weaken minimization.
8. Review terminology against the committed spec/contract: typed readiness, provider defect, external prerequisite, no-Mobile path, stable fixture.

**Files**:

- `docs/security-review.md`
- `docs/completion-audit.md`
- contract tests and README owned by WP05

**Validation**:

```bash
pnpm exec vitest run tests/contract/completion-audit.test.ts tests/contract/readme-api-sync.test.ts
```

### Subtask T026: Run documentation and public-boundary release gates

**Purpose**: Prove the tooling/docs are synchronized and safe before a real run can update evidence.

**Steps**:

1. Run publisher security tests, completion/readme contracts, all contract tests, docs API check, and security suite.
2. Run full tests, typecheck, and build to catch stale imports/schema assumptions.
3. Run dependency audit and secret scan.
4. Search owned docs/files for personal paths, provider raw markers, credential-like values, signed transaction fields, and unresolved placeholders.
5. Perform deletion checks for one 14-case row, TOKEN-01 zero-effect rule, MainChain exclusion, and LOCAL approval record requirement.
6. Restore deletion mutations and rerun focused checks.
7. Verify diff contains only owned files and excludes `docs/live-transaction-evidence.*` and acceptance report.
8. Commit and provide exact gate/deletion results to review.

**Validation**:

```bash
pnpm exec vitest run tests/security/live-evidence-boundary.test.ts tests/contract/completion-audit.test.ts tests/contract/readme-api-sync.test.ts
pnpm test:contract
pnpm test:security
pnpm test
pnpm typecheck
pnpm build
pnpm docs:api:check
pnpm audit:dependencies
pnpm secret:scan
git diff --check
```

## Definition of Done

- Publisher handles all 14 rows, specific prerequisites, TOKEN-01 read evidence, and confirmed tx references through a positive allowlist.
- JSON/Markdown publication remains atomic and semantically identical.
- Long-lived runbook, operator guide, README, security review, and completion audit describe the shipped behavior without stale generic blockers.
- MainChain TOKEN-02/TOKEN-03 exclusion and normal tDVV caps are explicit.
- No automated/readiness result is mislabeled a live write PASS.
- Public artifacts contain no secret, signed data, provider raw payload, private/personal path, or unneeded wallet identity.
- Focused/full/contract/security/docs/dependency/secret/deletion gates pass.
- Only owned files changed, an implementation commit exists, and no live write/push occurred.

## Risks And Mitigations

- **False evidence wording**: pin PASS semantics in executable contract tests.
- **Privacy regression**: positive projection plus sentinel and secret scans.
- **Documentation drift**: deletion-sensitive catalog/critical-statement tests.
- **Token ambiguity**: repeat zero-effect/UNAPPROVED/MainChain-excluded rules at operator boundaries.
- **Ownership collision**: do not edit WP06 evidence artifacts.

## Reviewer Guidance

Reject if specific blockers are flattened back to generic text, TOKEN-01 output implies approval, a write PASS can lack one effect/tx reference, docs still claim endpoints are unavailable, Mobile/UI is required, private/provider material appears, or WP06 evidence files were pre-edited. Independently run the public-boundary tests and remove one critical runbook statement.


## Activity Log

- 2026-08-10T14:34:05Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T15:14:36Z – codex:gpt-5.6-sol:implementer-ivan:implementer – shell_pid=36223 – Ready for independent review: implementation 9d7afe8; focused 35/35, full 2056, contract 65, security 86; four deletion mutations failed precisely and were restored; no live endpoint, write, Mobile, push, or merge.
- 2026-08-10T15:15:46Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T15:30:14Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T15:36:19Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T15:37:51Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Cycle 2 review feedback acknowledged: confine canonical public outputs inside repositoryRoot, align current Mission 15 destinations with WP06 live-transaction-evidence pair, and enforce exact 11-column JSON/Markdown black-box parity.
- 2026-08-10T16:05:26Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Cycle 2 ready for independent review: implementation bd18e0c; focused 37/37, contract 66/66, security 87/87 plus health secret 2/2, architecture 7/7, full 2058 passed, typecheck/lint/build/docs/dependency/secret/diff gates passed; confinement, symlink-parent, and 11-column parity mutations failed precisely and were restored; no live endpoint, write, Mobile, push, merge, or WP06 artifact edit.
- 2026-08-10T16:09:05Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Cycle 2 ready for independent review: bd18e0c closes canonical output confinement, WP06 destination alignment, and exact 11-column JSON/Markdown parity; focused 37, contract 66, security 87+2, architecture 7, full 2058; three targeted mutations failed and restored; no live/write/Mobile/push/merge.
- 2026-08-10T16:09:52Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T16:22:07Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T16:26:18Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T16:27:35Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Cycle 3 review feedback acknowledged: require generatedAt in the public test projection and exact black-box Markdown generation-time metadata parity, including missing, duplicate, and mismatched detection; renderer remains unchanged in the final diff.
- 2026-08-10T16:34:20Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Cycle 3 ready for independent review: implementation fdd790b adds required generatedAt projection and exact one-line Markdown metadata parsing/equality; deletion mutation failed precisely with metadata count 0 versus 1 and was restored; focused 37/37, contract 66/66, security 87/87 plus health secret 2/2, architecture 7/7, full 2058 passed, typecheck/lint/build/docs/dependency/secret/diff gates passed; final diff is one WP05-owned test file; no renderer, live endpoint, write, Mobile, push, merge, or WP06 artifact edit.
- 2026-08-10T16:36:02Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Cycle 3 ready for independent review: fdd790b locks required generatedAt across JSON/Markdown metadata; deletion mutation failed 14 pass/1 fail and restored; all gates pass; one owned test file only; no live/write/Mobile/push/merge/WP06 edit.
- 2026-08-10T16:37:12Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T16:49:34Z – user – shell_pid=36223 – Arbiter override: cycle-2 generatedAt parity blocker is closed by fdd790b. Exact unique metadata and JSON equality are enforced; missing, duplicate, format-drift, and value-mismatch mutations fail; cycle-1 regression mutations and all required release gates pass.
