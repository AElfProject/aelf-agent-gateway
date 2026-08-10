---
work_package_id: WP04
title: Production composition and no-Mobile LOCAL approval
dependencies:
- WP03
requirement_refs:
- C-003
- C-004
- C-007
- FR-005
- FR-006
- FR-007
- FR-008
- FR-009
- FR-010
- NFR-001
- NFR-005
- NFR-006
- NFR-009
tracker_refs: []
planning_base_branch: codex/14-aelf-reconciliation-review-closure
merge_target_branch: codex/14-aelf-reconciliation-review-closure
branch_strategy: Planning artifacts for this mission were generated on codex/14-aelf-reconciliation-review-closure. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/14-aelf-reconciliation-review-closure unless the human explicitly redirects the landing branch.
subtasks:
- T017
- T018
- T019
- T020
- T021
- T022
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: reviewer-renata
authoritative_surface: scripts/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/app.ts
- scripts/live-acceptance.ts
- tests/ops/live-acceptance-production-composition.test.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/integration/runtime-composition.test.ts
- tests/security/production-readiness-boundary.test.ts
role: reviewer
tags: []
shell_pid: "36223"
---

# WP04: Production composition and no-Mobile LOCAL approval

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's task type and authoritative surface.

---

## Objective

Wire WP03's closed readiness service into the real Gateway live CLI composition and complete the operator-authorized no-Mobile flow. A currently ready normal tDVV case must follow reserve -> enable one domain -> revalidate -> immutable prepare -> authenticated same-owner LOCAL approval record -> send only `{prepareId}` -> public reconciliation -> safe-close.

The operator has authorized controlled small amounts without an extra local UI click. This authorization does not permit skipping approval: the CLI must persist the ordinary LOCAL approval through the existing authenticated approval service/route and verify it before send. MainChain TOKEN-02/TOKEN-03 execution remains forbidden.

## Context

The current composition builds a real Fastify app and durable repositories, but `readCaseGate()` returns fallback blockers and `readTokenQuote()` returns undefined. `requestLocalApproval()` only polls an approval that some outside actor must click. Mission 15 changes the readiness inputs and decision delivery while preserving all existing intent, approval, dispatch, worker journal, duplicate-send, transaction-effect, and public reconciliation semantics.

Start using:

```bash
spec-kitty agent action implement WP04 --agent codex --mission 15-production-live-case-readiness-01KZNBGF
```

Use the exact lane/worktree returned by Kitty. Preserve unrelated work and touch only owned files. Tests may substitute public provider/node/worker dependencies, but must use real `buildApp`, routes, services, repositories, approval service, and runner orchestration.

## Branch Strategy

- Planning/base: `codex/14-aelf-reconciliation-review-closure`
- Dependency: approved WP03 lane result.
- Final merge target: `codex/14-aelf-reconciliation-review-closure`
- Commit: one or more English git-cz + Emoji implementation commits.
- No push. Automated tests perform zero real chain write.

## Non-Negotiable Safety Envelope

- Ordinary write chain is tDVV only.
- Per-case normal exposure includes value + allowance + worst-case fee and is <=0.01 ELF.
- Aggregate normal reserved + confirmed exposure is <=2 ELF.
- Token budget is independent and UNAPPROVED; TOKEN-02/TOKEN-03 never prepare.
- CLI requires `--execute`, reviewed closed case plan, same-owner acknowledgement, and no-Mobile acknowledgement.
- The immutable preview must still match the reviewed case after final revalidation.
- Approval provider/status/owner must be LOCAL/APPROVED/same owner before send.
- Send body is exactly `{prepareId}`.
- At most one domain write family is enabled.
- Pending/unknown/failure stops further cases and never creates a replacement transaction.
- Every exit path attempts rollback to write-disabled/all domain flags false.

### Subtask T017: Add RED production-composition cases for every catalog identity

**Purpose**: Replace tests that accept blanket non-CORE blockers with externally observable typed behavior.

**Steps**:

1. Extend `tests/ops/live-acceptance-production-composition.test.ts` through `createDefaultLiveCliComposition().composeRuntime()` and the real app.
2. Provide reviewed cases for all 14 IDs in canonical order with bounded synthetic public fixtures.
3. Substitute only outside provider HTTP/RPC and provider-worker dependencies; keep application routes/services/adapters/repositories real.
4. Assert every case calls its explicit gate and returns READY or the case-specific prerequisite from WP03.
5. Assert `TOKEN-01` returns its typed fresh quote binding and zero-effect readiness.
6. Assert `TOKEN-02`/`TOKEN-03` are blocked before any prepare request even when a quote exists.
7. Add a source/behavior assertion that production composition cannot call `unavailableTypedCaseFact()`.
8. Prove the pre-fix tests are RED because fallback/undefined quote behavior remains.

**Files**:

- `tests/ops/live-acceptance-production-composition.test.ts`
- `tests/ops/live-acceptance-runner.test.ts` for catalog-level observable behavior

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts
```

### Subtask T018: Wire typed gate service through production Gateway composition

**Purpose**: Give the runner real typed facts without leaking provider objects or creating a second application container.

**Steps**:

1. Add the narrowest production construction hook in `src/app.ts` needed to create WP03's readiness readers/service from the same validated runtime/domain-provider configuration.
2. Do not export a generic service locator, internal signer, repository, or broad adapter container.
3. Extend `GatewayLiveCompositionDependencies` only with typed readiness construction needed for deterministic tests; keep production defaults real.
4. In `composeGatewayLiveRuntime`, create/dispose the readiness service alongside app/repository/node dependencies.
5. Keep generic operator-readiness checks as the first safe precondition, then call the case-specific service with the reviewed execution case and current ledger/budget facts.
6. Make `readTokenQuote(caseId)` return a quote only for TOKEN-01 and only from the same fresh typed evaluation/binding contract.
7. Unknown case IDs fail closed as format/catalog errors; they do not become generic FIXTURE.
8. Ensure provider errors map to bounded readiness results without raw payload, URL, auth, or stack.

**Files**:

- `src/app.ts`
- `scripts/live-acceptance.ts`
- production composition tests

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/integration/runtime-composition.test.ts
pnpm typecheck
```

### Subtask T019: Persist same-owner LOCAL approval from acknowledged CLI execution

**Purpose**: Remove the extra UI click while preserving the durable human decision record and owner boundary.

**Steps**:

1. Keep CLI parsing requirements for `--execute`, `--ack-local-owner`, `--ack-no-mobile`, reviewed plan, exact run/revision, LOCAL provider, and `decisionOwner === intentOwner`.
2. Carry an internal authorization/acknowledgement value to `requestLocalApproval()` only after all execution-request validation succeeds.
3. After prepare returns `approvalId`, verify the immutable preview equals the reviewed/reserved case and the active domain still matches.
4. Use the existing authenticated JSON boundary:

   ```http
   POST /approvals/{approvalId}
   {"decision":"APPROVE"}
   ```

5. Send the same bearer/owner headers used by the owner-scoped composition; do not call repositories directly.
6. Require the response and a subsequent GET to show the same approval ID, prepare ID, provider LOCAL, status APPROVED, same approver/intent owner, unexpired decision, and matching summary/preview binding.
7. Any mismatch, denied/expired state, abort, or missing acknowledgement returns `approved:false` and produces zero send.
8. Assert Mobile client/delivery calls remain zero and provider NYXID is never selected in the active window.

**Files**:

- `scripts/live-acceptance.ts`
- production/runner/security tests

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts --testNamePattern "LOCAL|approval|Mobile"
pnpm exec vitest run tests/security/production-readiness-boundary.test.ts
```

### Subtask T020: Revalidate, reserve, enable one domain, and always safe-close

**Purpose**: Preserve the full pre-prepare and cleanup invariants while adding real gates and approval automation.

**Steps**:

1. Retain the read-only preflight and durable starting configuration snapshot before execution.
2. Reserve normal budget only after an initial READY result and before enabling a domain; include value, allowance, fee, and exact units.
3. Enable exactly one case domain, rebuild the app, persist active configuration, and immediately re-run the typed gate.
4. If the fresh gate blocks, atomically persist the exact prerequisite on the original case, release reservation as appropriate, perform zero prepare/approval/send, and safe-close.
5. Re-check reviewed immutable preview and cap after prepare; never approve drifted content.
6. Cover aborts/faults at initial EXECUTING save, restart settlement, domain activation save, prepare, approval, final audit save, and dependency close.
7. Use an outer cleanup boundary so every post-composition path attempts rollback even when ledger persistence or close also fails; aggregate errors safely.
8. Final runtime configuration must be `GATEWAY_WRITE_MODE=disabled`, enabledDomains=[], and all domain write flags false. The durable baseline approval provider may return to its configured safe value.

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-runner.test.ts tests/ops/live-acceptance-production-composition.test.ts --testNamePattern "rollback|fresh|blocked|abort|fault"
```

### Subtask T021: Prove exactly-one dispatch, duplicate send, and reconciliation

**Purpose**: Ensure approval automation does not weaken the one-effect transaction boundary.

**Steps**:

1. Execute a synthetic ready tDVV normal case through real prepare/approval/send routes with a deterministic outside worker/node substitute.
2. Assert send payload has exactly one field, `prepareId`, and equals the immutable preparation.
3. Assert one dispatch claim, one signing event, one broadcast, one txId, and one expected effect.
4. Repeat send for the same prepareId as the existing duplicate proof and require the same observation/tx identity with zero second signing/broadcast.
5. Reconcile via the public node adapter/service and verify exact value, allowance, fee, effect count, and public transaction reference.
6. Inject PENDING, UNKNOWN, FAILED, identity mismatch, alias ambiguity, fee mismatch, and effect-count mismatch; each must stop without replacement.
7. Confirm normal budget replaces reservation with the one confirmation exactly once.
8. Confirm the next case does not start while any dispatch is unknown/pending.

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts --testNamePattern "duplicate|reconcile|exactly|UNKNOWN|PENDING"
```

### Subtask T022: Run fresh-process and full ops integration gates

**Purpose**: Prove the complete runtime boundary is restart-safe, closed, and reviewable before any real preflight.

**Steps**:

1. Run fresh-process restart tests using persistent Gateway repositories and a new process boundary; do not replace app/prepare/send.
2. Run the full runner/production composition/runtime composition/security suites.
3. Perform deletion checks:
   - bypass final typed revalidation;
   - bypass approval POST/verification;
   - allow a second domain;
   - disable outer rollback;
   - allow duplicate signing.
4. Restore each mutation and prove the focused suite returns green.
5. Run full test, typecheck, build, contract, architecture, security, docs API, dependency, and secret gates serially where timing-sensitive.
6. Confirm zero Mobile request and no real external chain write occurred in automated verification.
7. Inspect diff ownership and create implementation commit(s).
8. Report exact test/gate counts and safe-close evidence to review.

**Validation**:

```bash
pnpm exec vitest run tests/ops/live-acceptance-production-composition.test.ts tests/ops/live-acceptance-runner.test.ts tests/integration/runtime-composition.test.ts tests/security/production-readiness-boundary.test.ts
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

## Definition of Done

- Real production composition evaluates all 14 cases through WP03 gates with zero fallback.
- TOKEN-01 supplies a fresh typed read binding; TOKEN-02/TOKEN-03 never prepare.
- Explicit CLI acknowledgements are required and produce a normal durable same-owner LOCAL approval through the authenticated route.
- No UI click or Mobile delivery is required or sent.
- A ready normal case retains immutable preview, caps, one-domain posture, prepareId-only send, exactly-one dispatch, duplicate protection, and public reconciliation.
- READY-to-blocked and every fault path persist truthfully and safe-close.
- Fresh-process/full/static/contract/security/docs/dependency/secret gates pass.
- Only owned files changed, implementation commit(s) exist, and no remote push/real chain write occurred during tests.

## Risks And Mitigations

- **Approval bypass**: use the existing service/route and verify persisted owner/provider/status before send.
- **Stale gate**: mandatory second evaluation after domain activation and before prepare.
- **Authorization bleed**: one domain and case-scoped immutable plan/approval.
- **Duplicate effect**: existing durable dispatch plus deletion-sensitive duplicate tests.
- **Cleanup masking**: outer rollback and safe aggregate error handling.
- **Token scope drift**: explicit pre-prepare blockers for MainChain purchase/create.

## Reviewer Guidance

Reject if tests replace the app/approval service, the CLI writes approval rows directly, acknowledgement is optional, Mobile is contacted, send accepts more than prepareId, the final gate is absent, unknown/pending triggers a replacement, TOKEN-02/03 can prepare, or rollback is not attempted on every fault. Independently run at least one approval-bypass and rollback deletion test and inspect production config after closure.

## Activity Log

- 2026-08-10T11:52:52Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Assigned agent via action command
- 2026-08-10T12:59:55Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for review: fc69c17; RED default TOKEN-01 returned ENDPOINT and acknowledged same-owner approval returned false/no POST; GREEN default exact 14-case outcomes, TOKEN-01 typed quote, authenticated LOCAL POST+GET binding, post-prepare revalidation, one-domain rollback, duplicate send one dispatch; focused 171/171, full 2047 passed/19 skipped, contract 62/62, architecture 18/18, security 84/84 plus secret integration 2/2, typecheck/lint/build/docs/audit/secret/diff passed; no live endpoint, chain write, Mobile, push, or merge.
- 2026-08-10T13:00:09Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T13:11:52Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T13:17:29Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T14:17:23Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Ready for cycle-2 review: 6148795; RED reservation save occurred after domain enable and persistence failure still enabled domain; default route reader deletion failed at balance/Awaken invocation; GREEN durable reserve before enable, route-backed exact 14 outcomes through authenticated app routes, focused 175/175, full 2051 passed/19 skipped, contract 62/62, architecture 2/2, security 84/84 plus secret integration 2/2, typecheck/lint/build/docs/audit/secret/diff passed; deletion of route reader, reservation persistence, LOCAL ack, outer rollback each RED; no live write/Mobile/push/merge.
- 2026-08-10T14:17:49Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T14:30:13Z – user – shell_pid=36223 – Cycle-2 arbiter override of historical review-cycle-1 rejection: fix 6148795 closes both blockers. Durable reservation is persisted before setDomain(true); reservation persistence failure enables zero domains; activation/configuration/fresh revalidation failures release the original reservation and safe-close. Default exact-fourteen composition now traverses authenticated buildApp Gateway routes for CORE balances/contract view, Awaken pair/quote, DAO list/detail/context, NFT collection/item/market/quote, TOKEN-01 quote and TOKEN-04 contract view; TOKEN-02/03 remain pre-prepare blocked. Independent deletion of Awaken quote reader changed READY to CASE_IDENTITY and failed the black-box exact-fourteen test; ack enforcement and both rollback boundaries also failed their behavior tests when deleted, all restored green. Focused 175/175; full 2051 passed/19 skipped; contract 62/62; architecture 2/2; security 84/84 plus secret integration 2/2; typecheck, lint, build, docs API, dependency audit, secret scan, diff ownership passed. LOCAL POST+GET same-owner immutable binding, prepareId-only send, post-prepare revalidation, duplicate one sign/broadcast/effect, Mobile zero verified. No live endpoint, chain write, real approval, push, or merge.
- 2026-08-10T17:09:25Z – user – shell_pid=36223 – Moved to planned
- 2026-08-10T17:10:24Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=36223 – Started implementation via action command
- 2026-08-10T17:13:36Z – codex – shell_pid=36223 – Cycle 3 review feedback acknowledged: fix the path-only CLI production preflight boundary without live writes, Mobile approval, or out-of-scope changes.
- 2026-08-10T17:37:03Z – codex – shell_pid=36223 – Cycle 3 implementation complete at bd55e04: path-only CLI now loads exact canonical reviewed plan, opens owner-only ledger, composes the production buildApp runtime, persists typed fourteen-case preflight outcomes, preserves CORE-01 ALREADY_CONFIRMED, records TOKEN-01 zero-effect quote with UNAPPROVED Token budget, and performs zero domain enable/prepare/approval/send/worker/Mobile calls. Old !parsed.execute guard deletion mutation RED then restored GREEN. Focused 176/176 plus final ops 133/133; full 2052 passed/19 skipped; contract 62/62; architecture 2/2; security 84/84 plus secret health 2/2; typecheck/lint/build/docs 72/audit/secret/diff passed. Ruff diff-scoped: no changed Python files, exit 0. No live endpoint, chain write, Mobile, push, merge, or move-task.
- 2026-08-10T17:38:42Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Cycle 3 ready: bd55e04 implements path-only production exact-14 typed preflight with owner-only ledger and zero write/Mobile calls; old early guard mutation RED; all gates green; no live/push/merge.
- 2026-08-10T17:39:13Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=36223 – Started review via action command
- 2026-08-10T17:55:43Z – user – shell_pid=36223 – Cycle-3 independent review PASS for bd55e04. Exact path-only CLI loads the canonical reviewed plan, creates/loads an outside-repository 0600 private ledger, composes the real buildApp runtime, persists canonical 14-case typed outcomes, preserves CORE-01 BLOCKED_EXTERNAL/ALREADY_CONFIRMED and TOKEN-01 PASS/READ_ONLY_CONFIRMED with Token budget UNAPPROVED, and makes zero domain-enable/prepare/approval/send/worker-write/Mobile/effect calls. Execute acknowledgement fail-closed and acknowledged execution paths remain covered. Focused: 4 files/176 passed. Independent detached deletion mutation restoring the old !parsed.execute guard made the path-only production test RED; restoring bd55e04 made it GREEN. Full: 130 files passed/3 skipped, 2052 tests passed/19 skipped; typecheck, lint, build, contract 62/62, architecture 2/2, security 84/84 plus secret health 2/2, docs API 72 operations, dependency audit, secret scan, and diff-check all passed. Contract round-trip and canonical closed-set mirror passed. Anti-patterns: dead code PASS; synthetic-fixture PASS; silent-empty-return PASS; FR coverage PASS; frozen surface PASS; locked decision PASS; shared-file ownership PASS; production fragility PASS. Only owned files changed; no live endpoints, chain writes, Mobile approval, push, or merge. Historical review artifacts are superseded by this evidence-backed cycle-3 override.
