# Work Packages: 15-production-live-case-readiness-01KZNBGF

## Subtask Index

| ID | Description | Work Package | Parallel |
|---|---|---|---|
| T001 | Add RED executable Awaken bundle regression | WP01 | No |
| T002 | Add selective Node ESM createRequire compatibility | WP01 | No |
| T003 | Exercise every Mission 15 curated read export in runtime smoke | WP01 | No |
| T004 | Prove read-only bundle contents and provider runtime gates | WP01 | No |
| T005 | Add RED production-shaped TomorrowDAO detail/page regressions | WP02 | Yes |
| T006 | Normalize nested TomorrowDAO proposal identity and aliases | WP02 | No |
| T007 | Add RED eForest URL and missing-scope regressions | WP02 | Yes |
| T008 | Normalize canonical eForest resource URLs and fixture inputs | WP02 | No |
| T009 | Prove malformed, oversized, stale, and identity-drift failures | WP02 | No |
| T010 | Run provider/read-route compatibility gates | WP02 | No |
| T011 | Define closed readiness facts, prerequisites, and registry | WP03 | No |
| T012 | Implement CORE, Awaken, and DAO gates | WP03 | No |
| T013 | Implement five distinct NFT gates | WP03 | No |
| T014 | Implement TOKEN-01 through TOKEN-04 boundary gates | WP03 | No |
| T015 | Enforce 14-case completeness, freshness, and zero-fallback behavior | WP03 | No |
| T016 | Prove gate deletion sensitivity and public prerequisite projection | WP03 | No |
| T017 | Add RED production-composition cases for every catalog identity | WP04 | No |
| T018 | Wire typed gate service through production Gateway composition | WP04 | No |
| T019 | Persist same-owner LOCAL approval from acknowledged CLI execution | WP04 | No |
| T020 | Revalidate, reserve, enable one domain, and always safe-close | WP04 | No |
| T021 | Prove exactly-one dispatch, duplicate send, and reconciliation | WP04 | No |
| T022 | Run fresh-process and full ops integration gates | WP04 | No |
| T023 | Add RED publisher/privacy cases for specific prerequisites and TOKEN-01 | WP05 | No |
| T024 | Update public publisher and long-lived operator documentation | WP05 | No |
| T025 | Synchronize completion/security/readme contract evidence | WP05 | Yes |
| T026 | Run docs, contract, security, dependency, and secret gates | WP05 | No |
| T027 | Freeze candidate revision and prove safe read-only startup | WP06 | No |
| T028 | Run one complete typed 14-case production preflight | WP06 | No |
| T029 | Execute only currently READY bounded tDVV normal cases | WP06 | No |
| T030 | Reconcile confirmed effects and publish txId/AelfScan references | WP06 | No |
| T031 | Publish exact blocked prerequisites and TOKEN-01 read evidence | WP06 | No |
| T032 | Prove final write-disabled posture and close evidence | WP06 | No |

---

## Work Package WP01: Executable curated provider runtimes

**Goal**: Close the import-only false positive by making the built Awaken read runtime executable under Node >=20 and requiring runtime smoke to call every curated read export used by Mission 15 without admitting signer/write surfaces.

**Priority**: P0 provider foundation

**Independent Test**: A production-shaped local HTTP/RPC substitute drives the built Awaken pair and 0.001 ELF quote exports. The test is RED on the current dynamic `require("util")` failure and GREEN only when both exports execute and the bundle remains read-only.

**Dependencies**: None

**Requirement Refs**: FR-001, FR-003, NFR-002, NFR-003, NFR-007, C-001, C-002

**Plan Concerns**: IC-01

**Owned Files**: `scripts/build-provider-skills.mjs`, `scripts/provider-sdk-smoke.mjs`, `tests/provider-contract/built-runtime-provider-smoke.test.ts`, `tests/provider-contract/domain-provider-bundles.test.ts`

**Included Subtasks**:

- [x] T001 Add RED executable Awaken bundle regression (WP01)
- [x] T002 Add selective Node ESM createRequire compatibility (WP01)
- [x] T003 Exercise every Mission 15 curated read export in runtime smoke (WP01)
- [x] T004 Prove read-only bundle contents and provider runtime gates (WP01)

**Implementation Sketch**:

1. Invoke the existing built Awaken public export through a stable test entry point and capture the current runtime error.
2. Inject the smallest Node ESM compatibility banner into affected ESM provider bundles, leaving CJS output and source packages untouched.
3. Expand the local provider smoke server with production-shaped Awaken, TomorrowDAO, and eForest responses and call the exact read exports consumed by later gates.
4. Assert bundle/export allowlists and forbidden signer/write markers, then run build, runtime smoke, provider contract, typecheck, dependency, and secret gates.

**Parallel Opportunities**: WP01 may execute in parallel with WP02 because their owned files do not overlap. Internal subtasks remain one TDD sequence.

**Risks**: compatibility injected too broadly, import-only coverage surviving under a new name, official package write exports entering the bundle, or a smoke server that does not invoke real built exports.

**Estimated Prompt Size**: ~260 lines

**Prompt**: `tasks/WP01-executable-curated-provider-runtimes.md`

---

## Work Package WP02: Provider response and URL normalization

**Goal**: Make TomorrowDAO detail and eForest collection/item/listing reads truthfully executable against production-shaped contracts while preserving bounded pages, exact identity, Token quote behavior, and provider-safe errors.

**Priority**: P0 provider anti-corruption layer

**Independent Test**: Production-shaped nested TomorrowDAO detail projects the requested proposal; an offset 77/limit 1 page remains bounded; eForest requests contain exactly one `/api`, require the correct owner/ID scope, and never confuse owner lists with detail resources. Negative drift returns no partial fact.

**Dependencies**: None

**Requirement Refs**: FR-002, FR-003, FR-004, NFR-003, NFR-004, C-001, C-002, C-006

**Plan Concerns**: IC-02

**Owned Files**: `src/adapters/tomorrowdao-adapter.ts`, `src/adapters/eforest-runtime-sdk.ts`, `src/adapters/eforest-adapter.ts`, `tests/provider-contract/domain-read-providers.test.ts`, `tests/integration/domain-read-routes.test.ts`

**Included Subtasks**:

- [x] T005 Add RED production-shaped TomorrowDAO detail/page regressions (WP02)
- [x] T006 Normalize nested TomorrowDAO proposal identity and aliases (WP02)
- [x] T007 Add RED eForest URL and missing-scope regressions (WP02)
- [x] T008 Normalize canonical eForest resource URLs and fixture inputs (WP02)
- [x] T009 Prove malformed, oversized, stale, and identity-drift failures (WP02)
- [x] T010 Run provider/read-route compatibility gates (WP02)

**Implementation Sketch**:

1. Capture nested TomorrowDAO and current eForest URL/resource defects through existing adapter/public read entries before editing production code.
2. Normalize only the nested proposal object, add reviewed aliases, enforce proposal identity, and reject limits over 20.
3. Introduce one canonical eForest URL joiner and explicit internal fixture inputs for detail/owner-scoped resources without adding a generic dispatcher or public write surface.
4. Preserve the existing Token quote base and contract-set binding while rejecting missing scope, multiple matches, stale state, oversized payload, and identity mismatch.
5. Run provider contracts, read-route integration, typecheck, build, architecture, and security checks.

**Parallel Opportunities**: TomorrowDAO and eForest RED fixtures can be authored in parallel within different test sections; WP02 as a whole may run beside WP01.

**Risks**: breaking the currently working Token quote while fixing NFT paths, silently selecting the first owner-scoped match, accepting a mismatched proposal/item, or exceeding provider payload guards.

**Estimated Prompt Size**: ~360 lines

**Prompt**: `tasks/WP02-provider-response-url-normalization.md`

---

## Work Package WP03: Closed fourteen-case readiness gates

**Goal**: Build a typed, closed registry for all 14 catalog cases so every case is independently READY or specifically blocked from current facts, `TOKEN-01` consumes a real fresh quote, and production no longer has `unavailableTypedCaseFact()` fallback behavior.

**Priority**: P0 readiness correctness

**Independent Test**: A table over the canonical catalog proves exactly one gate per ID, case-specific prerequisites, READY-to-blocked freshness transitions, zero prepare side effects, real TOKEN-01 quote binding, and structural failure if any registry member or gate assertion is removed.

**Dependencies**: WP01, WP02

**Requirement Refs**: FR-005, FR-006, FR-007, FR-009, FR-010, FR-011, NFR-001, NFR-003, NFR-004, NFR-005, C-003, C-005, C-006

**Plan Concerns**: IC-03

**Owned Files**: `src/domain/live-case-readiness.ts`, `src/services/live-case-readiness-service.ts`, `src/domain/live-acceptance.ts`, `tests/unit/live-case-readiness-service.test.ts`, `tests/unit/live-acceptance-budget.test.ts`, `tests/unit/live-evidence-sanitizer.test.ts`

**Included Subtasks**:

- [x] T011 Define closed readiness facts, prerequisites, and registry (WP03)
- [x] T012 Implement CORE, Awaken, and DAO gates (WP03)
- [x] T013 Implement five distinct NFT gates (WP03)
- [x] T014 Implement TOKEN-01 through TOKEN-04 boundary gates (WP03)
- [x] T015 Enforce 14-case completeness, freshness, and zero-fallback behavior (WP03)
- [x] T016 Prove gate deletion sensitivity and public prerequisite projection (WP03)

**Implementation Sketch**:

1. Add pure readiness fact/value types, a closed prerequisite taxonomy, and a registry whose identity set must exactly equal `LIVE_CASE_CATALOG`.
2. Implement per-case evaluators over typed provider/chain facts, reviewed case input, rights, balance, allowance, contract and budget snapshots.
3. Keep each NFT lifecycle case distinct and preserve MainChain Token purchase/create blocking independent of the successful quote.
4. Extend live evidence projection with bounded specific next actions while keeping the public schema closed and secret-free.
5. Use deletion-sensitive unit tests to prove registry completeness and every critical gate; keep all I/O outside the domain module.

**Parallel Opportunities**: None across WPs until WP01/WP02 are approved. Within WP03, fixture tables for DAO/NFT/Token may be drafted independently but merge into one registry review.

**Risks**: one domain result reused across cases, a new case silently inheriting fallback, quote availability becoming Token authorization, private/provider data entering prerequisite text, or READY being cached past fixture expiry.

**Estimated Prompt Size**: ~420 lines

**Prompt**: `tasks/WP03-closed-fourteen-case-readiness-gates.md`

---

## Work Package WP04: Production composition and no-Mobile LOCAL approval

**Goal**: Integrate typed gates into the real Gateway live composition, persist the operator's acknowledged decision through the existing same-owner LOCAL approval API, and preserve immutable prepare, prepareId-only send, exactly-one reconciliation, one-domain execution, and unconditional safe-close.

**Priority**: P0 execution safety

**Independent Test**: Real `buildApp` production composition runs all 14 gates without fallback; a ready bounded tDVV case performs reserve -> revalidate -> prepare -> authenticated LOCAL approve -> send `{prepareId}` -> reconcile; Mobile calls remain zero; duplicate send adds zero signing/broadcast; every fault restores write-disabled/all flags false.

**Dependencies**: WP03

**Requirement Refs**: FR-005, FR-006, FR-007, FR-008, FR-009, FR-010, NFR-001, NFR-005, NFR-006, NFR-009, C-003, C-004, C-007

**Plan Concerns**: IC-03, IC-04

**Owned Files**: `src/app.ts`, `scripts/live-acceptance.ts`, `tests/ops/live-acceptance-production-composition.test.ts`, `tests/ops/live-acceptance-runner.test.ts`, `tests/integration/runtime-composition.test.ts`, `tests/security/production-readiness-boundary.test.ts`

**Included Subtasks**:

- [x] T017 Add RED production-composition cases for every catalog identity (WP04)
- [x] T018 Wire typed gate service through production Gateway composition (WP04)
- [x] T019 Persist same-owner LOCAL approval from acknowledged CLI execution (WP04)
- [x] T020 Revalidate, reserve, enable one domain, and always safe-close (WP04)
- [x] T021 Prove exactly-one dispatch, duplicate send, and reconciliation (WP04)
- [x] T022 Run fresh-process and full ops integration gates (WP04)

**Implementation Sketch**:

1. Replace non-CORE fallback expectations with black-box production-composition cases that use real app/services and only substitute outside HTTP/RPC/worker dependencies.
2. Compose the gate service from reviewed adapters/config and route each catalog ID to its explicit evaluator; `readTokenQuote()` returns the typed TOKEN-01 binding.
3. After the final gate and immutable preview, call the existing authenticated JSON approval route with same-owner headers and verify the persisted LOCAL decision before send.
4. Maintain exact budget reservation, one-domain runtime rebuilding, final gate freshness, abort handling, outer rollback, dispatch reconciliation, and duplicate-send proof.
5. Run fresh-process restart and fault matrices to demonstrate no Mobile request, no replacement transaction, and safe configuration after every exit.

**Parallel Opportunities**: None. This WP consumes the approved registry and changes the shared execution boundary as one TDD unit.

**Risks**: treating CLI acknowledgement as a send bypass instead of approval source, approving before revalidation, domain flag leakage, second signing on duplicate send, or cleanup skipped during persistence/restart faults.

**Estimated Prompt Size**: ~440 lines

**Prompt**: `tasks/WP04-production-composition-local-approval.md`

---

## Work Package WP05: Public publisher and operator documentation

**Goal**: Synchronize the public evidence publisher and durable operator documentation with specific case prerequisites, real TOKEN-01 read evidence, public tx references, MainChain exclusions, and the automated LOCAL approval workflow without exposing private material.

**Priority**: P1 release/documentation boundary

**Independent Test**: Sanitized fixtures publish all 14 rows in exact order; read PASS has zero effects and allowlisted quote fields; write PASS requires one confirmed effect and tx reference; blocked rows carry exact bounded next actions; docs/API/completion/security checks and secret scan pass.

**Dependencies**: WP04

**Requirement Refs**: FR-006, FR-009, FR-010, FR-011, FR-012, NFR-001, NFR-007, NFR-008, C-005, C-006, C-007, C-008

**Plan Concerns**: IC-05

**Owned Files**: `scripts/publish-live-evidence.ts`, `README.md`, `docs/live-transaction-acceptance.md`, `docs/nyxid-aelf-gateway-operator-guide.md`, `docs/security-review.md`, `docs/completion-audit.md`, `tests/security/live-evidence-boundary.test.ts`, `tests/contract/completion-audit.test.ts`, `tests/contract/readme-api-sync.test.ts`

**Included Subtasks**:

- [ ] T023 Add RED publisher/privacy cases for specific prerequisites and TOKEN-01 (WP05)
- [ ] T024 Update public publisher and long-lived operator documentation (WP05)
- [ ] T025 Synchronize completion/security/readme contract evidence (WP05)
- [ ] T026 Run docs, contract, security, dependency, and secret gates (WP05)

**Implementation Sketch**:

1. Start with public-boundary regressions for exact prerequisites, TOKEN-01 allowlist, txId/AelfScan publication, and forbidden private/provider fields.
2. Keep the publisher a positive projection of the private ledger; update bilingual workflow/matrix/next-action documentation without copying live raw output.
3. Document that ordinary writes are tDVV-only, Token purchase/create remains out of scope, and acknowledged CLI execution still creates a durable LOCAL approval.
4. Synchronize README, security review, completion audit, contract assertions, docs generation, dependency audit, and secret scan.

**Parallel Opportunities**: T025 documentation sections can be drafted in parallel after publisher behavior is fixed, but all owned artifacts close in one review.

**Risks**: stale blocker text, automated readiness mislabeled live PASS, sensitive addresses or paths copied into durable docs, or a public quote implying MainChain spend authorization.

**Estimated Prompt Size**: ~280 lines

**Prompt**: `tasks/WP05-public-publisher-operator-documentation.md`

---

## Work Package WP06: Controlled production preflight and evidence

**Goal**: Freeze an approved candidate, run the real typed 14-case no-Mobile preflight, execute only currently READY bounded tDVV normal cases under the standing operator authorization, reconcile every effect, publish exact public evidence, and prove final safe posture.

**Priority**: P0 acceptance evidence

**Independent Test**: One revision-bound run produces exactly 14 terminal rows; TOKEN-01 is a zero-effect read result when fresh; TOKEN-02/03 never prepare; every executed write has one public tx reference and one effect; every blocked case has a concrete next action and zero dispatch; final config is write-disabled/all flags false.

**Dependencies**: WP05

**Requirement Refs**: FR-005, FR-006, FR-007, FR-008, FR-009, FR-010, FR-011, FR-012, NFR-001, NFR-005, NFR-006, NFR-007, NFR-008, NFR-009, C-003, C-004, C-005, C-007, C-008

**Plan Concerns**: IC-04, IC-05

**Owned Files**: `docs/live-transaction-acceptance-report.md`, `docs/live-transaction-evidence.json`, `docs/live-transaction-evidence.md`

**Included Subtasks**:

- [ ] T027 Freeze candidate revision and prove safe read-only startup (WP06)
- [ ] T028 Run one complete typed 14-case production preflight (WP06)
- [ ] T029 Execute only currently READY bounded tDVV normal cases (WP06)
- [ ] T030 Reconcile confirmed effects and publish txId/AelfScan references (WP06)
- [ ] T031 Publish exact blocked prerequisites and TOKEN-01 read evidence (WP06)
- [ ] T032 Prove final write-disabled posture and close evidence (WP06)

**Implementation Sketch**:

1. Freeze the reviewed revision and start with writes disabled, all domain flags false, no unknown dispatch, an owner-only ledger outside the repository, normal cap <=2 ELF, and Token budget UNAPPROVED.
2. Run all 14 typed gates in canonical order using current public provider/node facts; record specific blockers before any write window.
3. For a ready normal case only, enforce <=0.01 ELF case exposure, enable one tDVV domain, revalidate, prepare, persist same-owner LOCAL approval, send the immutable prepareId once, and reconcile.
4. Stop on pending/unknown/failure or drift; never substitute fixture/account/chain/action and never execute TOKEN-02/TOKEN-03.
5. Generate JSON/Markdown evidence through the sanitizer, add confirmed public txId/AelfScan links, inspect for secrets/private paths, run release gates, and restore safe configuration.

**Parallel Opportunities**: None. External facts, budget, execution, reconciliation, publication, and rollback form one serialized acceptance window.

**Risks**: provider drift between gate and prepare, hidden fee/allowance exposure, mistaken MainChain authorization, duplicate send, false PASS, private ledger leakage, or candidate left write-enabled.

**Estimated Prompt Size**: ~420 lines

**Prompt**: `tasks/WP06-controlled-production-preflight-evidence.md`
