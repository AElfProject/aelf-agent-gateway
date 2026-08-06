---
work_package_id: WP06
title: Readiness doctors and release gates
dependencies:
- WP02
- WP03
- WP04
- WP05
requirement_refs:
- FR-001
- FR-003
- FR-007
- FR-010
- FR-013
- NFR-004
- NFR-005
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T031
- T032
- T033
- T034
- T035
- T036
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: scripts/
create_intent: []
execution_mode: code_change
model: ''
owned_files:
- src/services/operator-readiness-service.ts
- scripts/domain-provider-doctor.ts
- scripts/nyxid-approval-doctor.ts
- scripts/release-gate.ts
- scripts/verify-nyxid-catalog.ts
- tests/contract/operator-readiness-openapi.test.ts
- tests/integration/operator-readiness.test.ts
- tests/ops/domain-provider-doctor.test.ts
- tests/ops/nyxid-approval-doctor.test.ts
- tests/ops/release-gate.test.ts
- tests/security/production-readiness-boundary.test.ts
- README.md
- README_EN.md
- scripts/generate-api-docs.ts
- tests/contract/readme-api-sync.test.ts
- src/adapters/eforest-adapter.ts
- src/app.ts
- src/schemas/admin.ts
role: implementer
tags: []
shell_pid: "82955"
---

# WP06: Readiness Doctors and Release Gates

Cycle 2 ownership correction: WP06 temporarily owns the existing bilingual README pair, API documentation generator, and README sync contract so its mandatory full release suite can prove the exact 72-operation catalog. After WP06 approval, these sequentially shared files transfer back to WP07 for the complete public-documentation revision.

Cycle 3 ownership correction: WP06 takes sequential ownership of the eForest adapter, application composer, and admin readiness schema so Token quote/contract attestation is delivered through the real typed and serialized production path. The scope is limited to a closed, sanitized readiness projection; provider payloads, budget authorization, and transaction behavior remain unchanged.

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Make Mission 12 live execution impossible to start or continue from an incomplete, stale, ambiguous, or unsafe runtime state. Extend the existing sanitized operator readiness, read-only provider doctor, exact-catalog verifier, global write-mode completeness test, and deterministic release gate so WP07 can document an executable procedure and WP08 can report only truthful, independently reviewable outcomes.

This WP performs no live write. Its output is a fail-closed gate surface that proves the exact 72-operation runtime, one-effect worker compatibility, budget and privacy boundaries, safe configuration defaults, and final restoration to write-disabled NyxID approval.

## Context

WP06 begins only after all four dependencies are delivered and reviewable:

- WP02 supplies the pinned eForest quote/configuration adapter, read-only bundle contract, explicit AELF/tDVV roles, and no implicit Token spending cap.
- WP03 supplies the seven curated Token HTTP operations and freezes the full agent-facing catalog at exactly 72 unique operation IDs.
- WP04 supplies the exact Token worker capability list and one-effect prepare/submit/reconcile behavior, including `UNKNOWN` as a hard automation stop.
- WP05 supplies the bounded live runner, private run-ledger contract, public evidence sanitizer, and package-level commands consumed by release validation.

Treat dependency-owned files as read-only. Inspect their delivered public types and commands before writing RED tests. If a promised typed seam is absent, stop and report the exact dependency gap; do not duplicate configuration, budget, sanitizer, worker, route, schema, or ledger logic in this WP.

WP07 depends on this package for documentation and operator procedures. WP08 depends indirectly through WP07 and must use these gates during controlled live execution and final evidence publication. A green automated suite is implementation evidence only; it is never a live-chain `PASS`.

Preserve these non-negotiable live-safety invariants in every doctor, gate, test fixture, status transition, and reviewer instruction:

1. The normal live maximum-loss cap is `2 ELF` including all fees, and every normal case also enforces its smaller scenario cap before reservation, prepare, and the next write.
2. The Token budget is independent from the normal budget and begins exactly `UNAPPROVED`; a quote, observed `2 ELF` SEED price, balance, or configured provider never authorizes purchase.
3. No Token purchase may occur without a newly explicit same-owner approval of the complete Token cap: current SEED price plus worst-case prerequisite fees, target fees, and reserve.
4. The runner and doctors are read-only by default. No readiness, catalog, release, coverage, documentation, or security check may create a wallet, intent, approval, signature, allowance, purchase, transaction, or broadcast.
5. At most one write domain/family is enabled at a time. Multiple active write families are degraded readiness, not a warning that execution may ignore.
6. Any `UNKNOWN` dispatch, degraded required readiness, budget mismatch, stale quote, unexpected allowance, provider/contract drift, or secret-scan finding closes the live window before another prepare or send.
7. Mobile delivery remains unused for this acceptance window. The same verified owner must still make a local human decision over each immutable preview; local mode changes only the delivery channel and never becomes auto-approval or a NyxID fallback.
8. The private ledger stays outside the repository as an owner-only regular file with mode `0600`; errors and reports may describe the invariant but must not disclose the real local path.
9. Public output is a strict positive allowlist. It excludes account addresses, account identity, wallet IDs, local paths, credentials/auth material, provider payloads, raw provider responses, raw chain responses, private keys, mnemonics, keystores, and unsigned or signed transaction bytes.
10. Public transaction references are permitted only as confirmed chain evidence. They do not authorize publishing related addresses or private Gateway identifiers.

WP08 must never fabricate `PASS`. Missing endpoint, funding, stable quote, liquidity, authority, asset, active DAO/NFT fixture, or chain confirmation is `BLOCKED_EXTERNAL`; an intentionally unattempted case is `NOT_RUN`. A write is `PASS` only when the private ledger and public-chain reconciliation prove the original bounded effect and the sanitized row contains its confirmed public transaction reference.

At final closeout, all writes and every per-domain write flag are disabled, in-flight work is drained or reconciled without deletion, and new approvals resolve to NyxID. The required final state is write-disabled NyxID approval; local approval must not remain configured after WP08.

Start implementation from the repository root with this exact command:

```bash
spec-kitty agent action implement WP06 --agent codex
```

Follow RED → GREEN → REFACTOR. Keep every edit inside the ten `owned_files`; no file is created by this WP because every literal owned path already exists.

### Subtask T031: Freeze the Mission 12 readiness contract RED-first

**Purpose**

Define the exact, sanitized readiness behavior required by the 72-operation catalog and controlled live window before changing production code. The tests must distinguish safe read-only availability from permission to write and must fail closed on stale or incomplete dependency output.

**Steps**

1. Extend `tests/contract/operator-readiness-openapi.test.ts` first and observe intentional RED failures against the post-WP03 application.
   - Keep `GET /admin/operator-readiness` admin-only with `GatewayBearerAuth` and exact operation ID `getAelfOperatorReadiness`.
   - Assert the generated catalog validator reports exactly 72 required, unique operations and zero forbidden, unexpected, missing, or duplicate operations.
   - Retain strict `additionalProperties: false` checks on nested readiness schemas where already defined.
   - Assert the contract exposes only bounded state, booleans, counts, enums, remediation codes, and non-secret capability names.
2. Update literal catalog-count expectations from 65 to 72 without weakening the independent expected-operation assertions owned by WP03.
3. Extend `tests/integration/operator-readiness.test.ts` with table-driven required-state cases.
   - Ready storage/audit/approval/provider/nodes/catalog/worker/dispatch inputs may produce write readiness only when their exact prerequisites are complete.
   - A missing runtime source, malformed count, old worker capability set, incomplete Token configuration, or any required degraded component yields overall `degraded`.
   - `dispatch.unknownCount > 0` or inability to read the durable dispatch state always yields `degraded`.
4. Add a multiple-active-domain case and require fail-closed degradation; do not permit a report that says globally ready while more than one send family is active.
5. Add local-window and final-state cases.
   - Explicit `LOCAL` may be write-ready only with persisted same-owner approval semantics; Push/Mobile remains disabled and no approval is synthesized.
   - Safe final output resolves approval provider to `NYXID`, write mode to `disabled`, and all domain sends to disabled/read-only state.
6. Add adversarial sentinel values for addresses, wallet IDs, owner IDs, URLs, profile directories, credentials, provider bodies, raw responses, local paths, and signed bytes; none may appear in the serialized response or generated OpenAPI schema.
7. Run only the two focused tests, record the intended behavioral failures, and confirm failures are not caused by missing dependencies or invalid fixtures.

**Files**

- Modify `tests/contract/operator-readiness-openapi.test.ts` for the exact 72-operation, admin-only, secret-free contract.
- Modify `tests/integration/operator-readiness.test.ts` for readiness state matrices and sanitized runtime behavior.
- Approximate change: 100–180 test lines, favoring table-driven fixtures over broad snapshots.

**Validation**

- `pnpm exec vitest run tests/contract/operator-readiness-openapi.test.ts tests/integration/operator-readiness.test.ts`
- The first valid RED run names missing Mission 12 behavior; after T032 it must pass without relaxing exact counts or redaction assertions.
- No test contacts a live provider, public node, funded wallet, or local credential store.

### Subtask T032: Extend operator readiness with fail-closed live preconditions

**Purpose**

Make `OperatorReadinessService` aggregate Mission 12 catalog, provider, worker, approval, dispatch, and active-domain state without leaking operator identity or confusing disabled writes with an execution-ready window.

**Steps**

1. Extend `src/services/operator-readiness-service.ts` through its existing typed `OperatorRuntimeReadiness` and `OperatorReadinessSnapshot` seams; do not create a second readiness service or query providers directly.
2. Consume the exact catalog delivered by WP03 so `requiredOperationIds` and `requiredOperationCount` are 72 and forbidden-operation detection remains independent.
3. Preserve read-only diagnostics when global writes are disabled.
   - Readiness calls still return sanitized information.
   - Disabled write mode must never be represented as permission to execute.
   - Do not mutate process environment or enable a provider while calculating readiness.
4. Treat all execution blockers as fail-closed.
   - Any durable `UNKNOWN` dispatch or dispatch-read failure degrades overall readiness.
   - An enabled worker must be healthy and advertise the exact WP04 operation set.
   - Required nodes, provider phases, persistence, audit, approval, identity, reconciliation, and catalog inputs must not be degraded.
5. Detect more than one active write family from the dependency-provided readiness/configuration surface and return degraded status with a bounded stable reason/code if that shape supports codes.
   - Do not expose environment variable names or values in the public response.
   - Do not merge NFT and Token readiness merely because both use eForest; preserve the dependency's distinct lifecycle checks.
6. Keep local approval narrowly modeled.
   - `LOCAL` means the same owner reviews the immutable projection through the existing persisted approval boundary.
   - It never implies Mobile delivery, automatic decision, bypassed expiry, bypassed owner binding, or fallback from degraded NyxID.
7. Sanitize all dependency failures to existing bounded status/error-code fields.
   - Never serialize thrown messages, stack traces, endpoints, addresses, IDs, storage references, provider payloads, raw responses, or signed bytes.
   - Keep numeric counts bounded and deterministic.
8. Make all T031 integration tests green while preserving existing Mission 5/10/11 readiness behavior and response compatibility.

**Files**

- Modify `src/services/operator-readiness-service.ts` for aggregation, exact counts, active-family validation, and sanitization.
- Modify `tests/integration/operator-readiness.test.ts` only to complete focused behavior coverage.
- Approximate production change: 60–140 lines; prefer small pure helpers and closed unions.

**Validation**

- `pnpm exec vitest run tests/integration/operator-readiness.test.ts tests/failpoint/dispatch-crash-matrix.test.ts`
- A single degraded prerequisite or `UNKNOWN` state deterministically degrades readiness before another write.
- Serialized readiness remains free of every forbidden sentinel and raw dependency error.

### Subtask T033: Prove global write-disable and one-family completeness

**Purpose**

Ensure every Mission 12 mutation is covered by the global write guard and that read-only quote/doctor/catalog routes remain callable without creating a loophole for Token purchase or multi-domain execution.

**Steps**

1. Extend `tests/integration/write-mode-completeness.test.ts` from the post-WP03 generated OpenAPI rather than hand-waving over the new routes.
2. Add all six Token prepare/send `POST` route keys to the literal guarded mutation inventory.
   - SEED purchase prepare/send.
   - Token create prepare/send.
   - Token issue prepare/send.
3. Keep `GET /tokens/seeds/quote` outside the mutation guard and prove it remains read-only under global write-disable.
4. Assert the exact guarded inventory equals every generated `POST` mutation except the existing explicitly reviewed read-only contract-view route; no duplicate or unguarded mutation may exist.
5. For every mutation, verify disabled mode returns the stable `WRITES_DISABLED` response with Trace ID before validation, approval, worker, signer, or provider effects.
6. For representative Token routes in enabled global mode, prove requests reach normal policy/validation but remain blocked when Token configuration, quote freshness, independent cap approval, same-owner approval, or worker readiness is absent.
7. Add a configuration matrix showing at most one domain write family may be active.
   - Enabling two families fails configuration or produces degraded readiness before prepare.
   - Quote-only eForest configuration does not count as Token write enablement.
   - Enabling ordinary tDVV writes does not authorize AELF Token purchase.
8. Verify default construction remains `GATEWAY_WRITE_MODE=disabled` behavior with Token writes disabled and NyxID as the approval default; avoid relying on a developer shell's ambient values.

**Files**

- Modify `tests/integration/write-mode-completeness.test.ts` for the exact mutation inventory and configuration matrix.
- Modify `tests/integration/operator-readiness.test.ts` only when an HTTP-level readiness assertion is needed.
- Approximate change: 60–130 lines.

**Validation**

- `pnpm exec vitest run tests/integration/write-mode-completeness.test.ts tests/integration/operator-readiness.test.ts`
- Every mutation is guarded; the quote and doctors cause zero write-side calls.
- No test approves a Token cap or performs a live purchase.

### Subtask T034: Upgrade the read-only domain provider doctor for Token readiness

**Purpose**

Turn the existing provider doctor into a truthful Mission 12 preflight that verifies exact pins, read-only bundles, runtime catalog, worker capabilities, chain-specific Token configuration, and one-domain activation without performing any state change.

**Steps**

1. Extend `tests/ops/domain-provider-doctor.test.ts` RED-first using injected I/O, synthetic configuration, and the exact post-WP02 bundle exports.
2. Update `scripts/domain-provider-doctor.ts` to consume WP02's typed Token configuration and quote bundle.
   - Verify the exact pinned provider versions and exact read-only export set, including the curated SEED quote export.
   - Reject high-level `buySeed`, `createToken`, `issueToken`, signer, wallet, auth, CLI, MCP, generic dispatcher, or backend save/sync exports.
3. Keep runtime network behavior GET-only and opt-in.
   - Permitted paths remain health, OpenAPI, and admin operator readiness.
   - The doctor must never call quote, prepare, approval, decision, send, provider-write, worker-dispatch, or chain-broadcast endpoints.
4. Validate the runtime against exactly 72 operations, strict Token send bodies, zero forbidden operations, and the exact WP04 worker dispatch capabilities.
5. Report Token phases separately enough to avoid equating NFT readiness with Token readiness.
   - Quote/read may be `PASS` while prepare/send is `NOT_RUN` because writes are disabled.
   - Partial AELF contracts, missing tDVV issue contracts, stale/unknown quote state, missing worker capability, or inconsistent runtime readiness is `BLOCKED_EXTERNAL`.
   - A valid quote is never evidence that the independent Token budget has been approved.
6. Enforce chain and activation boundaries.
   - AELF is limited to explicitly reviewed Token prerequisite/create stages.
   - Ordinary DApp writes remain tDVV.
   - More than one active write family is `BLOCKED_EXTERNAL`, and all send phases are blocked until corrected.
7. Preserve exact status semantics.
   - `PASS` means the checked read-only prerequisite is actually satisfied.
   - `NOT_RUN` means disabled or intentionally not targeted.
   - Missing endpoint, funding, asset, authority, fixture, stable quote, worker, or contract evidence is `BLOCKED_EXTERNAL`.
8. Sanitize report and failure output.
   - Never echo admin tokens, credential-bearing URLs, endpoint hosts when private, addresses, wallet/owner IDs, local paths, provider bodies, raw responses, stack traces, or signed bytes.
   - Return a stable non-zero exit for blocking checks without exposing the underlying exception.
9. Add tests for malformed readiness, catalog count drift, absent Token fields, old worker, multiple enabled families, UNKNOWN/degraded state, and adversarial secret-shaped dependency failures.

**Files**

- Modify `scripts/domain-provider-doctor.ts` for Mission 12 static/runtime checks and bounded reporting.
- Modify `tests/ops/domain-provider-doctor.test.ts` for positive, disabled, blocked, GET-only, and redaction matrices.
- Approximate change: 120–220 lines across implementation and tests.

**Validation**

- `pnpm build:provider-skills`
- `pnpm exec vitest run tests/ops/domain-provider-doctor.test.ts tests/provider-contract/domain-provider-bundles.test.ts`
- `pnpm doctor:domain-providers` runs read-only; in an unconfigured local environment it reports truthful `NOT_RUN`/`BLOCKED_EXTERNAL`, never a fabricated `PASS`.

### Subtask T035: Build deterministic catalog and release evidence gates

**Purpose**

Make the evidence revision pass one fail-fast, secret-safe release sequence covering build, lint, exact catalog, contracts, providers, security, coverage, real PostgreSQL, documentation sync, dependency audit, and final live-evidence integrity.

**Steps**

1. Extend `scripts/verify-nyxid-catalog.ts` and its callers for the exact 72-operation contract.
   - Include the seven Token operation IDs in bounded success context.
   - Validate all Token send bodies as required `prepareId` only with `additionalProperties: false`.
   - Continue rejecting arbitrary raw transaction, generic provider, generic signer, approval-bypass, cap-administration, and local-UI operation IDs.
2. Extend `tests/ops/release-gate.test.ts` RED-first with an exact ordered gate inventory derived from NFR-005.
3. Update `scripts/release-gate.ts` so the canonical sequence includes build, lint/typecheck, worker build, full tests, contract tests, provider-contract/runtime tests, security tests, ops tests, exact catalog, coverage thresholds, real PostgreSQL multi-instance gates, load/smoke where already required, domain-provider doctor, API/documentation sync, completion audit, dependency audit, and secret scan.
4. Keep fail-fast behavior: stop at the first failed, timed-out, aborted, or signaled child and return only stable gate ID/status context.
   - Never print child environment, DSN, admin token, private ledger path, provider response, or raw stdout/stderr that can contain sensitive data.
5. Preserve real PostgreSQL proof.
   - Require an explicit valid PostgreSQL test DSN for PostgreSQL/load stages.
   - Strip the DSN and related flags from every child that does not require them.
   - Do not silently substitute SQLite or an in-memory fake.
6. Extend sensitive-module coverage verification to the delivered Mission 12 budget, sanitizer, readiness, dispatch/auth, and redaction modules required by the plan.
   - Global lines/functions/statements remain at least 85% and branches at least 80%.
   - Dispatch/auth/redaction plus new budget/sanitizer/readiness critical modules require at least 95% lines and 90% branches.
   - Missing coverage entries fail rather than count as zero-work success.
7. Add an explicit final-evidence validation mode for WP08, using WP05's public validators rather than duplicating sanitizer policy.
   - Require exactly one allowed status per enumerated case and no silently omitted case.
   - Require every `PASS` write to have confirmed reconciliation, a bounded effect count, and a confirmed public transaction reference.
   - Reject a dry-run, mock, schema test, provider-contract test, local success message, or unconfirmed provider response as `PASS` evidence.
   - Map genuine external gaps to `BLOCKED_EXTERNAL`; never replace the case with a cheaper, unrelated, higher-value, or different-account action.
8. For any Token purchase `PASS`, require the private owner-only ledger to prove a newly explicit approved complete Token cap for that run.
   - Reject `UNAPPROVED`, reused approval, quote-only evidence, inferred cap, or a cap taken from the normal 2 ELF ledger.
   - Validate the ledger is a regular mode-`0600` file outside the repository without logging its resolved path or private contents.
9. Require the final gate to verify safe closeout: global writes disabled, every domain flag disabled, no unresolved `UNKNOWN`, and approval provider restored to NyxID for new approvals.
10. Keep pre-live and final-evidence modes explicit. Pre-live automation must not require a fabricated live result; final-evidence mode must not pass when WP08 artifacts are absent, incomplete, unsanitized, or unsupported by private reconciliation.

**Files**

- Modify `scripts/verify-nyxid-catalog.ts` for exact Mission 12 catalog verification.
- Modify `scripts/release-gate.ts` for ordered gates, coverage, final evidence, and safe-state checks.
- Modify `tests/ops/release-gate.test.ts` for fail-fast, environment isolation, coverage, evidence truthfulness, ledger permission, and closeout tests.
- Approximate change: 150–260 lines across the three files.

**Validation**

- `pnpm exec vitest run tests/ops/release-gate.test.ts tests/contract/nyxid-catalog.test.ts`
- `pnpm verify:catalog`
- Run the implementation-only release mode with synthetic/test inputs; do not run final-evidence mode against invented artifacts.
- Tests prove `BLOCKED_EXTERNAL` is an acceptable truthful outcome while unsupported `PASS` is always rejected.

### Subtask T036: Prove privacy boundaries and hand off a non-fabrication gate to WP08

**Purpose**

Close the WP with adversarial security tests and a precise execution handoff so no doctor, release report, private ledger, or public evidence path can leak sensitive data or overstate live-chain completion.

**Steps**

1. Extend `tests/security/production-readiness-boundary.test.ts` with Mission 12-specific fixtures while retaining all prior Mission 5/10/11 security assertions.
2. Test the public positive allowlist end to end using WP05's sanitizer/projection seam.
   - Allowed fields are only the schema-approved case ID, revision, UTC execution time, chain, status, bounded value, effect count, confirmed transaction reference when applicable, bounded observation, and bounded prerequisite.
   - Explicitly reject addresses, owner/account identity, wallet IDs, prepare/approval IDs when not public, local paths, credentials, auth headers/tokens, provider payloads, raw provider/chain responses, private keys, mnemonics, keystores, unsigned transactions, signed bytes, and journal contents.
3. Add report-boundary tests for operator readiness, domain doctor, catalog verifier, release failures, coverage failures, and final-evidence failures using unique forbidden sentinels.
4. Verify private ledger safety through metadata and injected I/O only.
   - A repository-contained path, symlink, non-regular file, group/world-readable mode, or mode other than `0600` fails closed.
   - Reports state a stable remediation without printing the absolute path or ledger body.
5. Add WP08 non-fabrication cases.
   - External funding/rights/liquidity/fixture gaps become `BLOCKED_EXTERNAL`.
   - `NOT_RUN` cannot be promoted to `PASS` by automated, mocked, dry-run, schema, or provider-contract success.
   - `PASS` without a confirmed public transaction reference and reconciliation is rejected.
   - Token purchase without a newly explicit approved independent cap is rejected before any write.
6. Add closeout cases proving final write-disabled NyxID state is mandatory even when all live cases otherwise pass.
   - Local approval remaining active is a release failure.
   - Any enabled domain, unresolved `UNKNOWN`, pending unsafe continuation, or degraded final doctor is a release failure.
7. Run the complete focused WP06 suite, then the full security, contract, provider, ops, and integration groups that the release gate invokes.
8. Inspect the owned diff for accidental secrets, real addresses, local machine paths, raw payload fixtures, broad snapshots, permissive fallback, skipped failures, or `PASS` defaults.
9. Confirm no command in this WP contacted a live signer/provider write path or modified an operator ledger; WP08 alone performs explicitly approved controlled execution.
10. Create at least one WP06 implementation commit using English git-cz format with Emoji; do not push.

**Files**

- Modify `tests/security/production-readiness-boundary.test.ts` for public/private boundary and WP08 non-fabrication coverage.
- Complete only necessary corrections in the other nine WP06-owned files.
- Approximate change: 100–180 security and regression test lines.

**Validation**

- `pnpm exec vitest run tests/security/production-readiness-boundary.test.ts tests/contract/operator-readiness-openapi.test.ts tests/integration/operator-readiness.test.ts tests/integration/write-mode-completeness.test.ts tests/ops/domain-provider-doctor.test.ts tests/ops/release-gate.test.ts`
- `pnpm test:security`
- `pnpm test:contract`
- `pnpm test:provider`
- `pnpm test:ops`
- `pnpm build && pnpm lint && pnpm verify:catalog`

## Definition of Done

- [ ] The `node-norris` profile was loaded before implementation and `spec-kitty agent action implement WP06 --agent codex` started the work.
- [ ] T031–T036 were implemented RED-first and all focused tests pass without weakened assertions.
- [ ] The admin-only readiness contract and runtime agree on exactly 72 unique approved operations with zero forbidden, missing, unexpected, or duplicate operations.
- [ ] All three Token send schemas remain strict `prepareId`-only requests.
- [ ] Every Mission 12 mutation is covered by global write-disable; the Token quote and doctors remain read-only.
- [ ] Readiness fails closed on degraded dependencies, incomplete Token config, old worker capabilities, multiple active write families, and every durable `UNKNOWN` dispatch.
- [ ] The provider doctor performs GET-only opt-in runtime checks and creates zero intents, approvals, signatures, allowances, purchases, or broadcasts.
- [ ] Doctor statuses preserve exact `PASS`, `BLOCKED_EXTERNAL`, and `NOT_RUN` meanings without fabricating live success.
- [ ] Normal live exposure remains capped at 2 ELF including fees, with each case enforcing its smaller cap through WP05's validated ledger policy.
- [ ] The Token budget is independent, begins `UNAPPROVED`, and no purchase can pass a gate without a newly explicit approved complete Token cap.
- [ ] Mobile delivery remains unused while same-owner local human approval, immutable preview, expiry, owner binding, and persisted decision remain mandatory during the window.
- [ ] The private ledger is a regular owner-only mode-`0600` file outside the repository, and no report discloses its path or contents.
- [ ] Public evidence uses the strict positive allowlist and excludes addresses, wallet IDs, local paths, credentials, provider payloads/raw responses, and signed bytes.
- [ ] Final evidence mode rejects any unsupported or fabricated `PASS`; external gaps remain `BLOCKED_EXTERNAL` and intentional omissions remain `NOT_RUN`.
- [ ] Every accepted `PASS` write has confirmed reconciliation and a public transaction reference.
- [ ] The release sequence covers build, lint, tests, contracts, providers, security, exact catalog, coverage, real PostgreSQL, dependency audit, documentation sync, and secret scan.
- [ ] Critical budget, sanitizer, readiness, dispatch/auth, and redaction modules meet 95% line and 90% branch coverage; global thresholds remain 85%/80% or higher.
- [ ] Gate failures are fail-fast and secret-safe; unrelated child stages do not receive PostgreSQL or admin credentials.
- [ ] Final state proves global and domain writes disabled, no unresolved UNKNOWN state, and NyxID restored for all new approvals.
- [ ] WP06 executed no live transaction and did not create or alter public evidence outcomes.
- [ ] `git diff --name-only` contains only the ten declared WP06 owned files, with no new owned file because `create_intent` is empty.
- [ ] At least one English git-cz implementation commit with Emoji exists for WP06; no push was performed.

## Risks

- **False-green readiness**: independent subsystems can each look healthy while multiple domains are active or an UNKNOWN dispatch exists. Mitigate with aggregate invariant tests, not isolated booleans.
- **Catalog count-only validation**: 72 arbitrary operations could satisfy a naive count. Mitigate with WP03's literal operation set, duplicate detection, forbidden IDs, and strict send-schema validation.
- **Doctor side effects**: a convenient provider probe may call quote or write helpers with hidden behavior. Mitigate with injected I/O, exact GET path assertions, exact bundle exports, and zero-effect counters.
- **Token/NFT coupling**: both use eForest, but one provider-level ready flag can hide distinct chain/contracts/cap prerequisites. Mitigate with separate Token phase checks and explicit AELF/tDVV roles.
- **Budget authorization confusion**: observed price or sufficient balance may be mistaken for approval. Mitigate with an independent `UNAPPROVED` ledger and newly explicit complete-cap proof.
- **Fabricated evidence**: automated success can be mislabeled as live PASS. Mitigate with final-evidence mode requiring confirmed public reconciliation and transaction reference.
- **Privacy leak through failures**: child stderr, dependency exceptions, or ledger errors can expose credentials and paths. Mitigate with stable bounded errors, ignored raw child output, sentinel tests, and strict allowlist projection.
- **Unsafe closeout**: an otherwise successful run may leave local approval or a domain enabled. Mitigate by making write-disabled NyxID restoration a mandatory final release condition.
- **Dependency surface mismatch**: WP02–WP05 may export a different typed seam than anticipated. Mitigate by adapting to delivered public contracts or reporting the gap, never duplicating logic or editing dependency-owned files.
- **Over-broad coverage exceptions**: excluding scripts or critical modules can make thresholds vacuous. Mitigate with exact include/missing-module tests and no production-tree wildcard exclusions.

## Reviewer Guidance

Review the negative path first. Force one degraded component, one UNKNOWN dispatch, two active write families, one stale Token quote, one absent cap approval, and one old worker capability set; each must block before prepare/send and must not leak raw context.

Compare generated OpenAPI, `nyxIdRequiredCatalogOperations`, readiness counts, doctor validation, and verifier output as four independent views of the exact 72-operation contract. Reject count-only checks, mutable expected arrays, generic provider operations, or any Token send body broader than `{ prepareId }`.

Trace the Token authorization claim carefully. A quote, a 2 ELF observed SEED price, MainChain funding, or a configured worker is not approval. Require a newly explicit same-owner complete-cap approval in the independent Token ledger before any purchase can be accepted as executable or reported PASS.

Inspect every doctor and release command for side effects. Runtime doctor traffic must be GET-only; automated validation must not create wallets, intents, approvals, signatures, allowances, transactions, or provider writes. WP06 itself must have zero live effects.

Audit privacy with adversarial values, not visual inspection alone. Reports and public projection must omit addresses, wallet/owner IDs, local paths, credentials, provider payloads, raw responses, signed bytes, and private ledger contents while still allowing confirmed public transaction references.

Finally, run the focused suite and inspect the safe-close evidence. WP08 cannot be accepted if any external gap was converted to PASS, Token purchase lacks a newly approved cap, Mobile/local fallback weakened same-owner approval, an UNKNOWN remains unresolved, any write family remains enabled, or NyxID was not restored for new approvals.

## Activity Log

- 2026-08-06T15:42:03Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T16:50:58Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review: exact 72-operation readiness, read-only Token doctor, secret-safe 22-stage release gates, final-evidence validation, and privacy boundaries verified
- 2026-08-06T16:52:31Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T17:11:13Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T17:17:10Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T17:36:58Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review cycle 2: stale Token quote and global prepare/send blockers fail closed; NyxID exact OpenAPI attestation and real env isolation added; bilingual exact-72 docs, full tests, docs, and coverage pass; ruff diff-scoped check: no changed Python files, exit 0
- 2026-08-06T17:38:35Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T17:49:45Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T17:57:00Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T18:11:59Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review cycle 3: production-composed Token quote and exact-contract readiness now flows through the eForest adapter, app composer, sanitizer, OpenAPI serializer, and GET-only domain doctor; fresh passes while missing, unknown, stale, expired, and incomplete states fail closed; full gates pass; ruff diff-scoped check: no changed Python files, exit 0
- 2026-08-06T18:13:35Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T18:26:59Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T18:31:17Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T18:37:12Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review cycle 4: quote-time exact contract digest is retained privately and compared with the current typed contract set; structurally valid contract drift degrades serialized readiness and blocks Token read plus every prepare/send without leaking hashes or addresses; full gates pass; ruff diff-scoped check: no changed Python files, exit 0
- 2026-08-06T18:37:45Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T18:46:25Z – user – shell_pid=82955 – Review passed: cycle 4 exact-contract drift replay, redaction, deletion tests, and full/contract/security/coverage gates passed
