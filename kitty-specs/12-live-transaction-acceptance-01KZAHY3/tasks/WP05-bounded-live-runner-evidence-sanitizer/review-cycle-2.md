---
affected_files: []
cycle_number: 2
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T10:13:30Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

---
affected_files:
- scripts/live-acceptance.ts
- scripts/publish-live-evidence.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/security/live-evidence-boundary.test.ts
cycle_number: 2
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reviewed_at: '2026-08-06T10:12:09Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP05
---

**Issue 1 [P1] - The shipped Gateway composition still cannot execute a truthful normal case, while the claimed black-box test replaces that composition.**

`composeGatewayLiveRuntime()` compares the Gateway preview's uppercase `riskLevel` (`LOW | MEDIUM | HIGH | CRITICAL | FORBIDDEN`) with a case-plan `risk` that `isSafeExecutionCase()` only accepts as lowercase kebab text. An uppercase plan is rejected before prepare; a lowercase plan reaches prepare and then necessarily fails the preview comparison. The adapter also returns the plan's preview instead of a projection of the Gateway preview and therefore never verifies the actual chain, operation/contract, method, amount, or allowance. The test named “black-box composes the shipped CLI” injects a complete fake `LiveCliComposition` and fake runtime, so deletion or breakage of the default `buildApp()`/`loadRuntimeConfig()` adapter does not make it fail.

Required change: make at least one planned normal case executable through the unmodified default composition while validating the actual immutable Gateway preview, and add a black-box test that exercises that production adapter rather than replacing `composeRuntime()`.

**Issue 2 [P1] - Shipped reconciliation still manufactures settled spend, PASS effects, and duplicate evidence from the reviewed plan.**

`sendPrepared()` hard-codes `duplicateEffectCount: 0`. `reconcile()` bypasses the public transaction query when the send response says `CONFIRMED`, and after either path reports confirmation it copies `valueRaw`, `allowanceRaw`, `feeCapRaw`, public value cap, and `effectCount: 1` from the case plan. The `/transactions/:txId` contract only proves status and returns redacted raw details; it does not provide the typed actual fee/effect record being asserted. Consequently a plan cap can be recorded as an actual fee and a PASS can satisfy the new one-to-one ledger checks without one observed chain effect or actual settled spend. This leaves cycle-1 Issue 3 and FR-004/FR-014 open.

Required change: derive confirmation ID, actual value/allowance/fee, effect count, and duplicate-effect evidence from an existing typed durable Gateway/public-result boundary. Never substitute reviewed maxima or constants for observations; fail closed until those observations are available.

**Issue 3 [P1] - Reconcile-only restart works only with the test fake; the shipped runtime loses all durable lookup context.**

The production adapter stores prepare metadata and sent transaction IDs only in process-local `Map`s. A fresh CLI process creates empty maps, so every persisted `PREPARED`, `APPROVED`, `PENDING`, or `UNKNOWN` case returns `UNKNOWN` before consulting Gateway durable state. The restart test injects a fake `reconcile()` that already knows the result, masking this failure. Zero new prepare/send is preserved, but actual reconciliation after restart is not.

Required change: prove restart using a fresh production composition and the persisted ledger/Gateway repositories. Reconciliation must resolve the existing prepare/dispatch result without process-local maps and must still make zero prepare/send calls.

**Issue 4 [P1] - One-domain and immediate-stop guarantees still have write races, and cleanup is not exception-safe.**

For AWAKEN/DAO/NFT, `runtimeConfigForDomain()` enables global write mode plus the provider flag, while `enabledDomainsFromConfig()` reports that as `CORE` plus the provider domain. The runner enables this configuration and calls prepare before the next fresh configuration check notices two domains. Separately, an abort arriving during reservation persistence is not checked before `runtime.prepare()`, so a prepare can begin after the stop signal. Finally, if STOPPED ledger persistence fails, control exits before `rollbackToSafeDefaults()` because rollback is not protected by an outer `finally`.

Required change: verify a single-domain configuration before prepare, add the missing abort gate after reservation persistence and before prepare, and guarantee rollback/verification even when ledger persistence or other pre-rollback bookkeeping throws. Add race/fault tests at these exact boundaries.

**Issue 5 [P1] - The shipped preflight asserts fresh provider/contract/allowance/secret facts that it never reads.**

`readPreflight()` maps five generic readiness components to `providerStable`, `contractSetStable`, and `allowanceStable`, and returns `secretFindings: 0` unconditionally. `readCaseGate()` checks only whether a provider is configured, not the current endpoint, asset, authority, balance, fixture, liquidity, quote, or allowance state. A live external gap can therefore be reported READY and then surface as a generic prepare exception/NOT_RUN rather than the required original-case `BLOCKED_EXTERNAL` outcome.

Required change: obtain each write-stage fact from a trusted typed Gateway/readiness boundary and map unavailable external prerequisites to the bounded code for the same case. Do not synthesize stability or zero findings from unrelated component health.

**Issue 6 [P2] - Publisher rollback can delete the only recoverable copy of old evidence.**

When pair installation fails, backup restoration errors are swallowed, and the `finally` block then unconditionally deletes both backup paths. A failed restore can therefore lose the previous JSON or Markdown artifact, contrary to the atomic pair/preserve-old-artifact acceptance criterion.

Required change: retain backups whenever restoration is not confirmed, surface a stable failure, and add fault-injection coverage for failure after the first install and for restore failure.

## Cycle-1 P1 closure

- Shipped CLI/default and missing-ack zero write: **PARTIAL** — no-arg and missing acknowledgements perform zero load/compose/create, but fully acknowledged production composition is still non-executable and untested.
- Trusted clock/current state/abort: **PARTIAL** — caller `checkedAt` was removed from the request and the injected clock is used, but fresh state is synthesized and the post-persistence abort race remains.
- One-to-one PASS and Token quantitative bound: **PARTIAL** — closed ledger/sanitizer coherence and the sanitized Token bound are present, but the shipped adapter fabricates the underlying confirmation/effect/spend.
- Reconcile-only restart and rollback binding: **PARTIAL** — the binding digest/audit is enforced, but production restart cannot reconcile without process-local maps.
- Exact schema mirror and Token symbol rule: **PASS**.
- Typecheck/lint/build dependency gate: **PASS**.

## Anti-pattern checklist

1. Dead code: **PASS** — both new modules have package-command production entry points and production call sites.
2. Synthetic-fixture test: **FAIL** — the shipped-composition test replaces the entire production composition and supplies a synthetic confirmed result.
3. Silent empty return: **PASS** — no undocumented silent empty return was found in the new paths.
4. FR coverage: **FAIL** — FR-004, FR-013, FR-014, and NFR-004 are green only against injected fakes and fail in the default adapter paths above.
5. Frozen surface: **PASS** — WP05 implementation commits modify only its nine declared owned paths; the schema addition is explicitly owned and required by cycle 1.
6. Locked decision: **FAIL** — planned caps/constants are promoted to confirmed effects and non-CORE prepare occurs with two reported domains.
7. Shared-file ownership: **PASS** — no overlapping implementation ownership was found for the WP05 paths.
8. Production fragility: **FAIL** — a ledger persistence error can escape before mandatory rollback and verification.

## Verification evidence

- Focused: 4 files, 67/67 tests passed.
- Full: 119 files passed, 3 skipped; 1,454 tests passed, 18 skipped.
- Coverage: lines 86.17%, branches 80.36% globally; `scripts/live-acceptance.ts` only 65.96% lines / 62.53% branches, with the default composition unexercised.
- Typecheck, lint, build, contract, provider-contract, provider-runtime, security/secret scan, docs sync, dependency audit, and exact catalog all passed.
- A fresh isolated PostgreSQL 16.14 release passed, including repository/dispatch/approval suites and the 1,000-row approval load with zero duplicates and zero unauthorized claims.
- Full `pnpm verify:release` passed all 20 configured stages against a second fresh isolated PostgreSQL cluster.
- Shipped no-argument and every missing-ack CLI path were independently executed and produced zero ledger creation/load/composition.
- No live transaction, push, merge, or implementation edit was performed during review.
