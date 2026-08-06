---
work_package_id: WP03
title: Curated Token prepare approval and send API
dependencies:
- WP01
- WP02
- WP04
requirement_refs:
- FR-004
- FR-005
- FR-006
- FR-007
- FR-008
- FR-009
- FR-010
- NFR-001
- C-003
- C-004
tracker_refs: []
planning_base_branch: codex/12-live-transaction-acceptance
merge_target_branch: codex/12-live-transaction-acceptance
branch_strategy: Planning artifacts for this mission were generated on codex/12-live-transaction-acceptance. During /spec-kitty.implement this WP may branch from a dependency-specific base, but completed changes must merge back into codex/12-live-transaction-acceptance unless the human explicitly redirects the landing branch.
subtasks:
- T013
- T014
- T015
- T016
- T017
- T018
agent: "codex:gpt-5.6-sol:reviewer-renata:reviewer"
history: []
agent_profile: node-norris
authoritative_surface: src/
create_intent:
- src/schemas/token-lifecycle.ts
- src/routes/token-lifecycle.ts
- src/services/token-lifecycle-service.ts
- src/adapters/token-budget-authorization-adapter.ts
- src/config/token-budget-authorization.ts
- tests/contract/token-lifecycle-openapi.test.ts
- tests/integration/token-lifecycle-prepare-send.test.ts
- tests/integration/token-dispatch-exactly-once.test.ts
- tests/provider-contract/token-chain-prerequisite-provider.test.ts
- tests/unit/token-budget-authorization-adapter.test.ts
execution_mode: code_change
model: ''
owned_files:
- src/schemas/token-lifecycle.ts
- src/routes/token-lifecycle.ts
- src/services/token-lifecycle-service.ts
- src/adapters/domain-chain-read-adapter.ts
- src/adapters/token-budget-authorization-adapter.ts
- src/config/env.ts
- src/config/token-budget-authorization.ts
- src/domain/nyxid-catalog-contract.ts
- src/app.ts
- src/plugins/write-mode.ts
- tests/contract/approval-provider-contract.test.ts
- tests/contract/token-lifecycle-openapi.test.ts
- tests/contract/nyxid-catalog.test.ts
- tests/integration/token-lifecycle-prepare-send.test.ts
- tests/integration/token-dispatch-exactly-once.test.ts
- tests/integration/runtime-composition.test.ts
- tests/integration/write-mode-completeness.test.ts
- tests/provider-contract/token-chain-prerequisite-provider.test.ts
- tests/unit/token-budget-authorization-adapter.test.ts
role: implementer
tags: []
shell_pid: "82955"
---

# Work Package Prompt: WP03 – Curated Token Prepare Approval and Send API

## ⚡ Do This First: Load Agent Profile

Use the `/ad-hoc-profile-load` skill to load the agent profile specified in the frontmatter, and behave according to its guidance before parsing the rest of this prompt.

- **Profile**: `node-norris`
- **Role**: `implementer`
- **Agent/tool**: `codex`

If no profile is specified, run `spec-kitty agent profile list` and select the best match for this work package's `task_type` and `authoritative_surface`.

---

## Objective

Expose the seven curated fungible-Token operations defined by Mission 12: one read-only SEED quote and prepare/send pairs for SEED purchase, Token creation, and initial issue. Reuse the immutable intent, same-owner approval, prerequisite, dispatch, and reconciliation boundaries delivered by WP01, WP02, and WP04 without introducing a generic provider-native write surface.

The finished API must make every signed or broadcast transaction correspond to exactly one durable intent. Every send request is `prepareId`-only, and no SEED purchase may reach dispatch until the complete Token cap has been separately and immutably approved.

## Context

WP01 owns Token operation kinds, typed domain invariants, durable prerequisite metadata, and persistence. WP02 owns the eForest quote/configuration adapter and reviewed provider boundary. WP04 owns one-effect worker planning, atomic dispatch claiming, signed-journal reuse, submission, and public-node reconciliation. Treat those files as read-only dependencies; if a required public port is missing, stop and report the dependency gap instead of editing another WP's files.

The architecture deliberately rejects high-level provider helpers that can hide approval plus purchase, approval plus create, or any other multi-transaction sequence. When allowance is insufficient, the API prepares one exact allowance intent bound to the reviewed token, spender, amount, owner, chain, and target intent. Only after that prerequisite has a confirmed public result may a separately prepared target intent advance.

The quote is read-only and is not a reservation. Purchase preparation binds the symbol, quote ID, current price, payment token, contract-set hash, expiry, maximum payment, worst-case prerequisite/fee exposure, and separately approved Token cap. A stale quote, changed price, changed contract set, missing MainChain endpoint or funding, absent cap approval, or unexpected allowance fails closed; it never triggers a fallback purchase, a re-quote during send, or an unrelated action.

Chain boundaries are fixed by the mission: SEED purchase and the explicitly reviewed Token creation prerequisites may use `AELF`; initial issue for this acceptance targets `tDVV`. Do not widen these routes into arbitrary-chain DApp writes. The configured provider/contract registry remains authoritative and must be consumed through WP02's typed adapter, never selected with hard-coded provider-name branches.

The acceptance window may use explicit same-owner local approval, but this WP must preserve the existing provider-neutral approval persistence and must not add local auto-approval, Mobile delivery, or fallback from NyxID failures. Approval changes only the human decision channel; it never bypasses owner binding, immutable projection/hash, expiry, prerequisite confirmation, dispatch claim, signed-journal reuse, or reconciliation.

Cycle-1 architecture correction: the production server path, not only injected tests, must support an explicit owner-controlled Token-cap authorization stored outside the repository with exact `0600` permissions. Absence, expiry, quote drift, owner/wallet mismatch, malformed content, insecure permissions, or a cap below complete exposure must fail closed. No default authorization or public cap-administration route is permitted. The production chain reader must resolve the confirmed SEED from the confirmed AELF purchase transaction and the confirmed create/token/proxy state from typed node and contract-view boundaries; test-only resolvers do not satisfy this package.

This package also owns the authoritative write-mode inventory and its completeness test for the six Token mutation routes. Remove any Token-only second hook from `app.ts`; prepare and send must use the same global write gate, and send must re-check the current domain/provider readiness before dispatch. The exact-catalog approval contract test moves here because WP03 is the package that changes the catalog from 65 to 72 operations. Final doctor and README synchronization remain downstream WP06/WP07 responsibilities.

No private key, mnemonic, keystore, credential, auth token, raw provider request/response, arbitrary contract arguments, unsigned/signed transaction bytes, or worker journal content may enter an agent-facing schema, API response, error, log, audit projection, or Gateway persistence field. Public transaction IDs may appear only in the existing sanitized durable result projection after reconciliation.

Use ATDD/TDD red-first. For each subtask, add the smallest stable contract or integration assertion, run it and observe the intended missing-behavior failure, then make the minimum owned-file change to turn it green. A missing fixture, unrelated type failure, or environment error is not valid RED evidence.

Edit only the nine `owned_files` in the frontmatter. Keep routes and `src/app.ts` as composition surfaces, orchestration in `TokenLifecycleService`, domain policy in WP01, provider mapping in WP02, and signing/broadcast in WP04. Do not duplicate repositories, build raw RPC payloads, add a second dispatch path, or modify generated/public documentation in this package.

### Subtask T013: Lock the seven-operation typed HTTP contract

**Purpose**: Define bounded JSON schemas and independent OpenAPI tests before runtime implementation, with exactly one quote operation and six prepare/send operations.

**Steps**:

1. Create `tests/contract/token-lifecycle-openapi.test.ts` first and write RED assertions for these exact method/path/operation ID tuples:
   - `GET /tokens/seeds/quote` → `getAelfTokenSeedQuote`.
   - `POST /tokens/seeds/purchase/prepare` → `prepareAelfTokenSeedPurchase`.
   - `POST /tokens/seeds/purchase/send` → `sendAelfTokenSeedPurchase`.
   - `POST /tokens/create/prepare` → `prepareAelfTokenCreate`.
   - `POST /tokens/create/send` → `sendAelfTokenCreate`.
   - `POST /tokens/issues/prepare` → `prepareAelfTokenIssue`.
   - `POST /tokens/issues/send` → `sendAelfTokenIssue`.
2. Create `src/schemas/token-lifecycle.ts` with strict `additionalProperties: false` object schemas and exported TypeScript input/output types; follow existing schema conventions rather than introducing a second validation library.
3. Bound eForest FT lifecycle symbols to the provider-verified public contract `^[A-Z]{1,10}$`; reject digits and symbols longer than ten characters before quote or prepare. Keep canonical integer/decimal strings non-negative or positive as required, and bound identifiers, text lengths, decimal range, expiry, external metadata keys/values, recipient, issuer, and idempotency keys.
4. Model quote output as read-only availability evidence containing symbol, fixed `FT` type, normalized status, payment symbol/amount, non-secret quote ID, contract-set hash, `quotedAt`, and `expiresAt`; do not imply reservation or ownership.
5. Model purchase prepare input from the WP01 contract: same-owner EOA wallet, fixed `AELF` chain, symbol, `issueTo`, quote ID, maximum payment, and exact bounded allowance/cap evidence. No default Token cap is permitted.
6. Model create prepare input with confirmed purchase `prepareId`, derived SEED/token symbol, bounded token name, canonical total supply, bounded decimals, issuer, target issue chain, burnability, and typed bounded external information.
7. Model issue prepare input with confirmed create `prepareId`, matching symbol/chain, positive bounded amount, operator-confirmed recipient, derived proxy issuer when discoverable, and bounded memo.
8. Define all three send bodies as exactly one required `prepareId` property. Reject amount, symbol, chain, quote, cap, spender, address, provider, approval decision, transaction, and extra properties.
9. Reuse the established prepare, approval projection, durable result, `SEND_IN_PROGRESS`, and Gateway error-envelope shapes where compatible; preserve `201` prepare, `200` durable send, and `202` in-progress semantics from the mission contract.
10. Run the focused contract test in RED, create the schemas, and rerun it without weakening literal path, operation ID, field-set, or forbidden-field assertions.

**Files**:

- Create `src/schemas/token-lifecycle.ts` (approximately 350–550 lines).
- Create `tests/contract/token-lifecycle-openapi.test.ts` (approximately 220–320 lines).

**Validation**:

- `pnpm exec vitest run tests/contract/token-lifecycle-openapi.test.ts`
- Confirm each send schema has required/properties exactly `prepareId` and `additionalProperties: false`.
- Confirm no schema accepts a generic method, provider tool name, contract address/args pair, signed payload, secret, or mutable send field.

### Subtask T014: Orchestrate quote and SEED purchase preparation

**Purpose**: Add read-only quote retrieval and immutable SEED purchase preparation while enforcing quote freshness, the MainChain boundary, exact allowance prerequisites, and the separately approved Token cap before any dispatch can occur.

**Steps**:

1. Create `tests/integration/token-lifecycle-prepare-send.test.ts` with RED quote and purchase-prepare scenarios using deterministic clocks, owner-scoped wallet fixtures, WP02 adapter fakes, WP01 intent persistence, and a recording WP04 sender.
2. Create `src/services/token-lifecycle-service.ts` with injected typed ports for wallet ownership, quote/read adapter, intent lookup, Token cap evidence, domain intent preparation, and dispatch. Do not import a provider SDK write helper or raw worker RPC implementation.
3. Normalize one `^[A-Z]{1,10}$` symbol, call the WP02 quote port once within bounded timeout behavior, and return only the sanitized quote value object. Preserve `AVAILABLE`, `AUCTION`, `REGISTERED`, and `UNKNOWN`; do not coerce an unavailable result into a candidate. Add boundary tests for one/ten-letter symbols and fail-fast rejection of digits or eleven-letter symbols without calling the provider.
4. For purchase prepare, require an owned EOA, fixed `AELF`, an unexpired `AVAILABLE` quote, matching symbol/payment token/price/contract-set hash, configured contracts, sufficient read-observed balance, and explicit complete Token cap evidence.
5. Bind the immutable purchase projection to quote ID, quote timestamps, contract-set hash, payment symbol/amount, maximum payment, allowance amount/spender, issue recipient, expected fee/prerequisite count, reserve, and approved cap. Never treat client `maxPayment` alone as proof of separate cap approval.
6. If cap evidence is missing, unapproved, expired, wrong-owner, below projected worst-case exposure, or mismatched to quote/contract set, fail before creating a purchase intent and before any signer, worker, submit, or broadcast call.
7. Re-read quote/contract/allowance state at prepare. A stale or changed quote must return a stable fail-closed result requiring a new quote; do not refresh or mutate the agent's quote silently.
8. If ELF allowance is insufficient, prepare exactly one `TOKEN_SEED_PAYMENT_APPROVE` prerequisite for the exact required amount or lower approved cap and reviewed spender. Return/reference the prerequisite; do not also prepare or dispatch the purchase effect in that call.
9. After the exact prerequisite is publicly confirmed for the same owner, wallet, chain, quote, spender, and amount, permit a fresh idempotent purchase target prepare linked by `prerequisitePrepareId`; never replay the confirmed allowance.
10. Assert idempotent concurrent purchase prepares converge on the same logical intent/approval and do not create duplicate prerequisite or target intents.

**Files**:

- Create `src/services/token-lifecycle-service.ts`; T014 owns its quote and purchase-prepare entry points.
- Create and extend `tests/integration/token-lifecycle-prepare-send.test.ts` with quote/cap/allowance cases.

**Validation**:

- `pnpm exec vitest run tests/integration/token-lifecycle-prepare-send.test.ts -t "quote|purchase prepare|token cap|payment allowance"`
- Missing or stale quote, changed price/contracts, missing endpoint/funding, and absent cap approval all fail before durable purchase or dispatch.
- One insufficient allowance yields one prerequisite intent and zero purchase signatures/broadcasts.

### Subtask T015: Enforce confirmed prerequisites for Token create and initial issue

**Purpose**: Prepare Token creation and issue as independent durable intents whose chain-derived prerequisites cannot be invented, substituted, repeated, or changed by the caller.

**Steps**:

1. Add a table-driven RED integration matrix through the production repository resolver for purchase -> create and create -> issue, including happy paths plus wrong owner, wallet, workflow, operation kind, `workflowStage`, confirmation status (unconfirmed/failed/unknown), stale evidence, and persisted txId mismatch.
2. Implement create preparation by loading a confirmed same-owner `TOKEN_SEED_PURCHASE` result through the WP01 repository contract; derive the owned SEED symbol and confirmed evidence rather than trusting caller claims.
3. Bind create to the purchased symbol, bounded token name, total supply, decimals, issuer, burnability, typed external info, TokenAdapter/Token contracts, target issue chain `tDVV`, and confirmed purchase reference/result.
4. If SEED allowance is insufficient, prepare exactly one exact `TOKEN_SEED_APPROVE` prerequisite bound to the confirmed SEED, reviewed TokenAdapter spender, same owner, `AELF`, and target create intent. Do not combine approve and create.
5. Permit create target preparation only after that exact allowance prerequisite is publicly confirmed. A confirmed purchase or allowance is evidence to reference, never an action to rebroadcast because create/synchronization later fails.
6. Implement issue preparation by loading a confirmed same-owner `TOKEN_CREATE` result and deriving symbol, issue chain, token contract, remaining supply, and proxy issuer from confirmed chain/provider evidence whenever discoverable.
7. Require issue chain `tDVV`, positive canonical integer amount no greater than remaining supply and configured cap, exact confirmed symbol, operator-confirmed recipient, and bounded memo.
8. Reject caller-selected proxy issuer when the dependency can derive it; reject mismatch rather than accepting a replacement. Never accept arbitrary method/contract/params metadata.
9. Treat `UNKNOWN` as terminal for automated continuation. Do not create a replacement prepare to guess the outcome, and do not use a later-stage failure to repeat purchase or create.
10. Assert concurrent retries with the same idempotency evidence converge, while changed material fields conflict instead of mutating the immutable prepared projection.
11. Rebuild coherent persisted rows for every negative matrix case so failures prove field-specific production authorization rather than only an outer payload-hash mismatch; each case must fail before WP04 claim/sign/submit with deterministic non-retriable prerequisite-integrity errors and zero dispatch effects.

**Files**:

- Extend `src/services/token-lifecycle-service.ts` with create/issue preparation only through dependency ports.
- Extend `tests/integration/token-lifecycle-prepare-send.test.ts` with prerequisite and chain-binding matrices.

**Validation**:

- `pnpm exec vitest run tests/integration/token-lifecycle-prepare-send.test.ts -t "create prepare|issue prepare|prerequisite"`
- Every create references one confirmed purchase and, when needed, one confirmed exact SEED allowance.
- Every issue references one confirmed create; wrong-owner, inferred/unknown, or mutable prerequisite evidence fails closed with zero dispatch.
- The production resolver proves wrong owner, wallet, workflow, kind, stage, status, and txId mismatches for both purchase -> create and create -> issue, with zero claim/sign/submit calls.

### Subtask T016: Send by reference through one-effect exactly-once dispatch

**Purpose**: Connect each Token send operation to the existing approval and WP04 dispatch state machine while proving one intent can sign and broadcast at most one transaction.

**Steps**:

1. Add RED send cases for purchase, create, and issue covering pending/local approval, approved, denied, expired, wrong owner, wrong operation route, missing prerequisite, duplicate send, concurrent send, in-progress, confirmed, failed, unknown, and crash recovery outcomes.
2. Implement three narrow service methods that accept identity plus `prepareId` only and verify the expected Token operation before any claim. Never reconstruct a transaction from send input.
3. Load the immutable owner-scoped intent, persisted approval/provider binding, payload/projection hash, expiry, prerequisite evidence, and current durable dispatch result before invoking WP04. Re-run the T015 production prerequisite resolver at send so post-prepare row drift cannot cross the claim/signer boundary.
4. Require a persisted same-owner human approval of the exact immutable projection and separately approved Token cap for SEED purchase. Explicit local mode is allowed for the controlled run; no route may auto-decide or silently fall back from NyxID.
5. Call only the WP04 typed one-effect dispatch port. One purchase, create, issue, or allowance intent maps to one reviewed contract method, one signing attempt/journal identity, and one broadcastable byte sequence.
6. Forbid provider high-level lifecycle helpers, transaction arrays, batch/manifest sends, raw provider dispatcher calls, generic contract methods/args, and implicit allowance effects in a target send.
7. Preserve atomic claim and signed-journal reuse: duplicate/concurrent sends return the same durable result or `SEND_IN_PROGRESS`; retries after a crash reuse the same signed bytes inside the isolated encrypted journal rather than signing a second transaction.
8. Reconcile through the existing public-node result path. Provider success without public confirmation is not `CONFIRMED`; `UNKNOWN` halts automated continuation and cannot trigger a replacement intent.
9. Assert all negative cases, including post-prepare owner/wallet/workflow/kind/stage/status/txId prerequisite drift, produce zero claim/sign/submit/broadcast calls, and all repeated positive sends produce exactly one on-chain effect.
10. Assert sanitized results include only durable public fields such as `prepareId`, status, chain, optional public transaction ID/result, and retry timing; no secret, signed bytes, provider payload, raw response, owner identity, or wallet ID is serialized.

**Files**:

- Extend `src/services/token-lifecycle-service.ts` with purchase/create/issue send methods.
- Extend `tests/integration/token-lifecycle-prepare-send.test.ts` with the exactly-once send/crash matrix.

**Validation**:

- `pnpm exec vitest run tests/integration/token-lifecycle-prepare-send.test.ts -t "send|duplicate|concurrent|crash|unknown"`
- Recording fakes show at most one sign and one broadcast effect per intent and zero duplicate effects.
- Every successful HTTP send can be reproduced using only its original `prepareId`; mutation fields are rejected by schema before the service.

### Subtask T017: Register thin routes and runtime composition

**Purpose**: Publish the seven operations through authenticated Fastify routes and wire the service from existing typed dependencies without placing policy, provider logic, or signer access in the composition root.

**Steps**:

1. Add RED route/composition cases to `tests/integration/runtime-composition.test.ts` for registration, authentication, status codes, dependency identity, startup, and clean shutdown.
2. Create `src/routes/token-lifecycle.ts` with one GET quote route, three POST prepare routes, and three POST send routes using the T013 schemas and exact operation IDs.
3. Require the established authenticated identity on all routes. Keep handlers thin: parse typed input, call `TokenLifecycleService`, set bounded audit metadata, and map `SEND_IN_PROGRESS` to `202`.
4. Ensure send handlers pass only identity and `prepareId`; they must not load a provider, sign, broadcast, refresh a quote, infer a cap, or accept replacement transaction data.
5. Map stable Gateway errors with Trace ID for stale quote, blocked external prerequisite, cap not approved, wrong owner/operation, approval state, expiry, dispatch in progress, and unknown result. Do not serialize raw dependency errors.
6. Update `src/app.ts` to import the route and service, instantiate one service from WP01/WP02/WP04 public ports, and register routes in the existing plugin/auth/write-mode lifecycle.
7. Preserve global write-disable, per-domain/provider feature flags, approval runtime choice, timeout/circuit-breaker behavior, and shutdown ownership. Quote remains read-only; prepare/send must fail closed when write readiness is degraded.
8. Do not add environment variables, endpoints, provider SDK calls, repository implementations, worker clients, or business policy directly to `src/app.ts`. Consume configuration abstractions delivered by WP02.
9. Prove local acceptance mode creates normal persisted approvals rather than bypassing the approval route, and prove NyxID failures never downgrade to local.
10. Rerun focused composition and Token integration suites, then inspect the generated OpenAPI document for exactly seven new public operations.

**Files**:

- Create `src/routes/token-lifecycle.ts` (approximately 180–260 lines).
- Modify `src/app.ts` only for imports, dependency construction, and route registration.
- Modify `tests/integration/runtime-composition.test.ts` and the Token integration test.

**Validation**:

- `pnpm exec vitest run tests/integration/runtime-composition.test.ts tests/integration/token-lifecycle-prepare-send.test.ts`
- Read-only quote is callable under read readiness; all prepares/sends honor auth, write mode, provider configuration, and approval state.
- App shutdown leaves no Token-specific timer, listener, socket, provider handle, or worker resource owned by this WP.

### Subtask T018: Freeze the exact 72-operation catalog and full safety regression

**Purpose**: Make catalog expansion independently reviewable and prove the curated Token API does not weaken existing agent, approval, dispatch, chain, or secret boundaries.

**Steps**:

1. Add the seven literal Token tuples to `src/domain/nyxid-catalog-contract.ts`; the required runtime catalog becomes exactly 72 unique operations.
2. Extend prepareId-only validation so all three Token send operation schemas are checked alongside existing transfer, contract, CA, Awaken, DAO, and NFT sends.
3. Update `tests/contract/nyxid-catalog.test.ts` with a literal sorted/frozen expected 72-operation set independent of the production array; assert no missing, unexpected, duplicate, or renamed operations.
4. Add explicit forbidden operation IDs and field searches for generic Token/provider dispatch, arbitrary contract invocation, approve-spender shortcuts, raw transaction/sign/send, secret export, provider tool names, and mutable send payloads.
5. Assert the only new public surface is quote plus the three prepare/send pairs. Do not expose cap administration, automatic approval, provider-native operations, worker RPC, journal access, synchronization internals, or raw result endpoints.
6. In the Token OpenAPI test, compare the checked-in mission contract to generated behavior for paths, operation IDs, strict send bodies, response statuses, and bounded input shape; document intentional schema detail only inside tests, not by editing mission contracts.
7. Run the full Token integration matrix and assert each target/prerequisite intent has a maximum effect count of one; duplicate sends across every Token stage add zero effects.
8. Run secret-shaped/adversarial fields through request rejection, error mapping, result projection, and audit metadata assertions. Matched secret text must never appear in test output or snapshots.
9. Run build, lint, focused contract/integration/composition suites, and existing catalog regressions. Fix only WP03-owned files and do not relax prior 65-operation safety assertions while extending them to 72.
10. Inspect `git diff --name-only`, ensure all paths are owned, create one English git-cz implementation commit with Emoji for WP03, and do not push.

**Files**:

- Modify `src/domain/nyxid-catalog-contract.ts` and `tests/contract/nyxid-catalog.test.ts`.
- Finalize the two new Token tests and make only necessary WP03-owned corrections in schemas, routes, service, app composition, and runtime composition test.

**Validation**:

- `pnpm exec vitest run tests/contract/token-lifecycle-openapi.test.ts tests/contract/nyxid-catalog.test.ts`
- `pnpm exec vitest run tests/integration/token-lifecycle-prepare-send.test.ts tests/integration/runtime-composition.test.ts`
- `pnpm build`
- `pnpm lint`
- Confirm catalog count `72`, exact unique operation IDs, strict send bodies, and no generic provider/signer/raw transaction operation.

## Definition of Done

- [ ] T013–T018 each have observed intentional RED evidence followed by focused GREEN evidence.
- [ ] The generated OpenAPI exposes exactly the seven required Token operations and no generic provider-native or raw transaction dispatcher.
- [ ] Quote is read-only, expiring, non-reserving, contract-set-bound, and sanitized.
- [ ] Purchase preparation requires `AELF`, a fresh available quote, current matching contracts/price, sufficient prerequisites, and separately approved complete Token cap evidence with no automatic default.
- [ ] No SEED purchase intent can dispatch before same-owner human approval binds the immutable quote, cap, fee/reserve exposure, allowance, recipient, expiry, and contract set.
- [ ] Exact ELF and SEED allowances are separate intents/effects bound to reviewed spender and amount; target sends never hide an approval transaction.
- [ ] Create requires a confirmed same-owner purchase and, when applicable, confirmed SEED allowance; issue requires a confirmed same-owner create and targets `tDVV`.
- [ ] Production prerequisite resolution rejects wrong owner, wallet, workflow, kind, `workflowStage`, confirmation status, and txId for purchase -> create and create -> issue before WP04 claim/sign/submit.
- [ ] A later-stage failure never repeats a confirmed purchase, allowance, or create; `UNKNOWN` stops automated continuation.
- [ ] Every purchase, allowance, create, and issue intent maps to at most one signed transaction and one broadcast effect.
- [ ] All three send schemas and handlers accept only required `prepareId` with no additional properties or mutable transaction fields.
- [ ] Duplicate/concurrent sends return the same durable result or `SEND_IN_PROGRESS` and produce zero duplicate on-chain effects.
- [ ] Explicit local approval preserves same-owner human review; there is no auto-approval, Mobile delivery, or NyxID-to-local fallback.
- [ ] Missing endpoint, funding, authority, asset, stable quote, cap approval, or confirmed prerequisite fails closed without substituting another action.
- [ ] No credential, private key, mnemonic, keystore, auth material, provider payload, raw response, signed bytes, local path, wallet/private identity, or worker journal content crosses the public or Gateway persistence boundary.
- [ ] Runtime composition uses only WP01/WP02/WP04 public ports and preserves global write-disable, feature flags, timeout/circuit behavior, Trace IDs, and resource cleanup.
- [ ] The exact catalog is a literal, unique set of 72 operations and all existing non-Token operation contracts remain unchanged.
- [ ] Focused contract, integration, composition, build, and lint validations pass without weakened assertions.
- [ ] `git diff --name-only` contains only the nine WP03 `owned_files`, including only the five paths listed in `create_intent` as new files.
- [ ] Exactly one WP03 implementation commit exists using English git-cz format with Emoji; no push was performed.

## Risks

- **Hidden multi-effect provider helper**: an eForest lifecycle helper may approve and execute internally. Mitigate by consuming only WP02 read/mapping ports and WP04 one-effect plans, with recording tests that reject more than one effect per intent.
- **Cap authorization ambiguity**: `maxPayment` could be mistaken for an approved complete Token budget. Mitigate by requiring persisted, same-owner, quote-bound cap evidence and testing that a client number alone cannot authorize dispatch.
- **Quote and contract drift**: availability, price, spender, endpoint, or contract set can change before prepare. Mitigate with short expiry, prepare-time revalidation, immutable contract-set hash, and fail-closed re-quote behavior.
- **Prerequisite replay**: create or issue recovery could repeat a confirmed purchase/allowance/create. Mitigate with confirmed prerequisite references, operation/owner/chain matching, and stage-specific durable intents.
- **Cross-chain confusion**: a caller could move ordinary issue or DApp work to MainChain. Mitigate with fixed `AELF` purchase/create prerequisites and `tDVV` issue acceptance assertions.
- **Exactly-once regression**: service retries could bypass the shared dispatch claim or signed journal. Mitigate by prohibiting direct signer/worker access and exercising concurrent/duplicate/crash matrices through WP04.
- **Secret/provider leakage**: raw adapter failures or worker output could reach API, audit, or tests. Mitigate with typed allowlist projections, stable errors plus Trace ID, and adversarial forbidden-field assertions.
- **Catalog drift**: adding routes without a literal catalog update could create unreviewed operations. Mitigate with independent exact-72 tests, duplicate detection, and forbidden generic operation IDs.
- **Dependency mismatch**: WP01, WP02, or WP04 may not expose the planned typed port or cap/prerequisite evidence. Stop and report the precise gap; do not alter dependency-owned files or invent a second path.
- **Composition bloat**: policy may migrate into `src/app.ts` to satisfy wiring tests. Mitigate by limiting app edits to construction/registration and reviewing the service as the sole orchestration owner.

## Reviewer Guidance

Review the public contract first. Compare all seven generated paths, methods, operation IDs, status codes, and schemas against `contracts/token-lifecycle.openapi.yaml`, then verify the exact catalog moved from 65 to 72 with no unrelated operation drift. Inspect every send schema and handler directly; each must accept and forward only `prepareId`.

Trace one insufficient-allowance purchase and one create flow end to end. The expected sequence is quote/read → immutable exact allowance prerequisite → same-owner approval → one-effect dispatch/reconciliation → confirmed prerequisite reference → fresh target prepare → separate approval → one-effect target dispatch. Any helper that can sign or broadcast two transactions for one intent is a release blocker.

Treat these as highest-severity findings: SEED purchase before separate complete-cap approval, client-controlled cap treated as authorization, raw provider/native dispatcher exposure, implicit approval effect, mutable send payload, wrong-owner or unconfirmed prerequisite acceptance, MainChain scope widening, duplicate signing/broadcast, re-signing after crash, auto-local fallback, or secret/signed-byte leakage.

Verify negative tests stop before the durable claim/signer/broadcaster when quote, cap, owner, approval, expiry, operation, chain, contract set, allowance, or prerequisite evidence is invalid. Verify duplicate and concurrent sends return the same durable outcome or in-progress state and produce zero duplicate effects.

Finally, confirm all changes are within the nine owned paths, only the five `create_intent` paths were created, existing 65-operation behavior remains compatible inside the new exact-72 catalog, and an independent reviewer—not the implementer—runs the focused suites before approval.

Run implementation with the exact command:

```bash
spec-kitty agent action implement WP03 --agent codex
```

Run it from the repository root in the assigned WP workspace. Produce one implementation commit after all validations pass; do not push.

## Activity Log

- 2026-08-06T08:59:59Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Assigned agent via action command
- 2026-08-06T09:49:05Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Ready for review: commit 0b11a62; 110 focused Token/catalog/runtime tests, typecheck/lint/build/security/provider/catalog and fresh PostgreSQL release gates pass. Full/coverage/docs remain blocked only by ownership-external 65-to-72 catalog and 31-to-37 write-mode fixtures.
- 2026-08-06T09:51:10Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T10:04:23Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T10:19:32Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T11:20:16Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 2 closes production Token cap/runtime prerequisite composition, unified 37-route write gating, identity-safe projections, complete idempotency, and real WP04 exactly-once coverage. Focused/static/provider/security/catalog/PostgreSQL gates pass; full/coverage/docs retain only downstream WP06/WP07 stale 65-to-72 fixtures.
- 2026-08-06T11:21:34Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T11:42:46Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T11:44:55Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T12:30:48Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 3 ready at 6a851e7: fresh production prerequisite resolution blocks before WP04 claim on absence/error/drift; exact CreateToken/Hash/current-state proofs and real NyxID non-fallback coverage pass. Focused 211, provider 396, static/build/security/catalog and PostgreSQL 35 pass; full retains only the four documented ownership-external stale fixtures.
- 2026-08-06T12:31:44Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T12:45:16Z – user – shell_pid=82955 – Moved to planned
- 2026-08-06T12:47:37Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Started implementation via action command
- 2026-08-06T13:09:24Z – codex:gpt-5.6-sol:node-norris:implementer – shell_pid=82955 – Cycle 4 ready at 0384685: canonical AELF owner/issuer comparison, official protobuf Address proxy input, real official provider serialization, and production-composed issue prepare/send revalidation with zero dispatch on owner/address/hash/method/input/drift failures. Focused 221, provider 398, static/build/security/catalog/dependency and fresh PostgreSQL 35 pass; full/coverage retain only four ownership-external stale 65-to-72 fixtures.
- 2026-08-06T13:10:29Z – codex:gpt-5.6-sol:reviewer-renata:reviewer – shell_pid=82955 – Started review via action command
- 2026-08-06T13:23:26Z – user – shell_pid=82955 – Review passed: cycle 4 independently verifies canonical base/suffixed AELF owner comparison, official 32-byte Address proxy serialization, production-composed issue prepare/send proxy reads, zero claim/sign/submit on invalid evidence or drift, fresh resolver and NyxID non-fallback regressions, prompt gates, and deletion sensitivity
