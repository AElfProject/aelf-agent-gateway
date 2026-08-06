---
affected_files: []
cycle_number: 3
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T11:20:49Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

---
affected_files:
- scripts/live-acceptance.ts
- scripts/publish-live-evidence.ts
- src/schemas/transaction.ts
- src/plugins/write-mode.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/security/live-evidence-boundary.test.ts
cycle_number: 3
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: pnpm test:coverage
reviewed_at: '2026-08-06T11:19:30Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP05
---

**Issue 1 [P1] - The cycle-3 “production” tests still replace `buildApp`, and the one-domain assertion hides an actually enabled CORE write surface.**

Every test call to `createDefaultLiveCliComposition()` passes `gateway.dependencies`; the harness replaces `loadRuntimeConfig`, `bootstrapRepositoryBundle`, and especially `buildGatewayApp` with a hand-written object. No test executes the no-argument production dependency set or the imported `buildApp()` path. Deleting/breaking `productionGatewayCompositionDependencies` therefore leaves the claimed black-box tests green.

This masks a concrete one-domain defect. `runtimeConfigForDomain()` sets global `writeMode = enabled` for AWAKEN/DAO/NFT and also enables the provider chain flag. The real write-mode plugin consequently opens CORE `/transfers/*` and `/contracts/write/*` mutations at the same time as the selected provider family. `enabledDomainsFromConfig()` now reports only the provider domain whenever a provider flag exists, so the check passes by hiding CORE rather than proving it is disabled. The fake app never exercises this real route guard.

Required change: add a test through the unmodified production `buildApp` composition (with safe injected repositories/providers, but not a replacement app) and prove the actual route/configuration surface permits exactly one domain before prepare. A provider-domain window must not leave CORE mutation routes writable; do not satisfy the invariant by changing only the projection returned by `readConfiguration()`.

**Issue 2 [P1] - Confirmation, fee/effect, duplicate, and restart evidence still come from an untyped synthetic provider payload, not a trusted typed durable boundary.**

`reconcileDurableGatewayObservation()` correctly consults durable intent/dispatch repositories, but then derives value, allowance, fee, and effect count by manually decoding `/transactions/:txId.rawDetails`. That field is explicitly `additionalProperties: true`; it is a redacted raw provider response, not a typed actual-effect contract. Cycle-3 tests manufacture the exact `Transaction`, `Transferred`, `Approved`, and `TransactionFeeCharged` object needed to pass. They also replace the Gateway repositories with constant-returning in-memory methods. Thus the test can pass without the real `buildApp`, transaction schema, adapter result mapping, PostgreSQL repositories, or a fresh process preserving the observation.

The duplicate-send branch only queries one stored transaction and counts effects inside it. It does not obtain typed durable evidence that a second send created zero additional transaction/effect, and it ignores the duplicate call's durable status beyond matching `prepareId`.

Required change: expose/reuse an existing closed typed Gateway/public-result projection for confirmed actual value, allowance, fee, effect count, and duplicate outcome; do not treat `rawDetails` or test-authored protobuf as that boundary. Prove restart from a genuinely fresh CLI process against persisted Gateway and private-ledger repositories, with zero replacement prepare/send and the same durable observation. Prove duplicate zero-effect evidence across both send observations.

**Issue 3 [P1] - A fresh write-stage external gap is not persisted as `BLOCKED_EXTERNAL` for the original case.**

The first `readCaseGate()` maps a gap to the correct case and persists `BLOCKED_EXTERNAL`. After reservation/domain enablement, however, `freshWriteStageStopReason()` maps any fresh `BLOCKED_EXTERNAL` result to the global `PROVIDER_DRIFT` stop reason. The caller breaks without updating the case, so a balance/endpoint/asset/authority/fixture/liquidity/quote loss in that interval leaves the case `NOT_RUN` instead of the required same-case `BLOCKED_EXTERNAL`. Existing tests cover only an initially blocked gate, not a ready-then-blocked transition at the pre-prepare gate.

Required change: preserve the typed prerequisite code from every fresh gate and atomically persist `BLOCKED_EXTERNAL` on that exact `caseId` before stopping/continuing, with zero prepare/send/substitute action. Add ready→blocked race tests for each prerequisite class.

**Issue 4 [P1] - Rollback is still not protected by an outer exception-safe boundary for all persistence failures.**

The new test covers failure while persisting `mode: STOPPED`, and that specific path now attempts rollback. But initial preflight/config reads, ledger load/create, reconcile-only restart persistence, and the initial `mode: EXECUTING` save all occur before the case-loop `try` and before the manual rollback section. For example, if the save at the initial EXECUTING transition throws, `runLiveAcceptance()` rejects immediately and never calls `rollbackToSafeDefaults()` or verifies write-disabled NyxID. A configured runtime may therefore escape without the mandatory cleanup.

Required change: place the whole post-composition execution lifecycle under an outer `try/finally` (or equivalent single cleanup guard) that always attempts and verifies rollback after any load/create/save/reconcile exception. Add fault injection for the initial EXECUTING save, restart settlement save, active-domain save, and final audit save—not only STOPPED persistence.

**Issue 5 [P1] - The requested critical-module coverage gate remains below 95% lines / 90% branches.**

Fresh full V8 coverage reports `scripts/live-acceptance.ts` at 82.46% lines / 75.10% branches and `scripts/publish-live-evidence.ts` at 92.42% / 87.34%. `src/domain/live-acceptance.ts` reaches 95.81% / 93.49%, but the safety-critical production runner/default composition is still far below the requested threshold. `pnpm test:coverage` exits zero only because the current per-file critical thresholds do not include the new runner/publisher.

Required change: add deletion-sensitive behavioral tests until every designated WP05 critical module reaches at least 95% lines and 90% branches, including actual default composition, fresh-process recovery, external drift, persistence-fault cleanup, and pair-install/restore faults. Coordinate any threshold-config ownership change rather than modifying an unowned file.

## Cycle-2 closure

- Production composition / immutable preview / risk normalization: **PARTIAL** — projection and uppercase risk comparison were improved, but `buildApp` remains replaced in every test and the real one-domain route surface is not exercised.
- Confirmed spend/effect/duplicate truthfulness: **PARTIAL** — plan maxima/constants are no longer copied directly, but untyped `rawDetails` plus synthetic protobuf fixtures are still masquerading as the required typed observation, and duplicate zero-effect evidence is incomplete.
- Fresh-process durable restart: **PARTIAL** — process-local maps were removed, but the test stays in one process and uses constant-returning fake repositories rather than persisted production repositories.
- One-domain / abort / exception-safe rollback: **PARTIAL** — the reservation abort check and STOPPED-save rollback test pass; actual CORE/provider concurrency and early persistence failures remain open.
- Typed preflight and same-case external blocking: **PARTIAL** — CORE balance/readiness facts improved; ready→blocked fresh-stage drift loses the same-case status.
- Evidence pair backup preservation: **PASS** — install and restore fault tests retain recoverable backups.
- Token budget independence: **PASS** — UNAPPROVED remains independent and produces no prepare/send/config write.

## Anti-pattern checklist

1. Dead code: **PASS** — the modules have production entry points and callers.
2. Synthetic-fixture test: **FAIL** — the production-composition and durable-observation tests replace `buildApp`/repositories and construct the raw transaction effects they assert.
3. Silent empty return: **PASS** — no undocumented silent empty return was found; the Token quote `undefined` path is explicitly fail-closed and documented.
4. FR coverage: **FAIL** — FR-004, FR-010, FR-013, FR-014, and NFR-004 are not proven on the actual production boundaries above.
5. Frozen surface: **PASS** — commit `2f55a3a` changes six WP05-owned files; all three non-merge WP05 commits remain within the nine declared owned paths.
6. Locked decision: **FAIL** — the one-domain invariant is satisfied only by hiding CORE in a projection, and typed actual-effect evidence is replaced by an open raw-provider payload.
7. Shared-file ownership: **PASS** — dependency-lane files are from WP01/WP04 merges; WP05 implementation commits do not cross their owned-file map.
8. Production fragility: **FAIL** — early persistence/restart exceptions can bypass mandatory rollback and verification.

## Verification evidence

- Focused: 4 files, 75/75 tests passed.
- Full: 119 files passed, 3 skipped; 1,462 tests passed, 18 skipped.
- Coverage: global 86.78% lines / 80.89% branches; runner 82.46% / 75.10%; publisher 92.42% / 87.34%; domain budget/sanitizer 95.81% / 93.49%.
- Typecheck, lint, build, contract, provider-contract, provider-runtime, security/secret scan, and docs sync passed.
- Fresh isolated PostgreSQL 16.14 passed repository, multi-instance dispatch/approval, delivery, and 1,000-row approval load with zero duplicates and zero unauthorized claims.
- Full `pnpm verify:release` passed all 20 configured stages against a second fresh database. This does not override the missing WP05 critical-module threshold or semantic failures above.
- No live transaction, implementation edit, push, or merge was performed.
