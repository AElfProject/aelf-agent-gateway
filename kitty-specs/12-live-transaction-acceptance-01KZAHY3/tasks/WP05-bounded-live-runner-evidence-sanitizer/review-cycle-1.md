---
affected_files:
- package.json
- scripts/live-acceptance.ts
- src/domain/live-acceptance.ts
- tests/ops/live-acceptance-runner.test.ts
- tests/unit/live-acceptance-budget.test.ts
- tests/unit/live-evidence-sanitizer.test.ts
- contracts/live-evidence.schema.json
- contracts/token-lifecycle.openapi.yaml
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command: pnpm typecheck
reviewed_at: '2026-08-06T07:24:00Z'
reviewer_agent: reviewer-renata
verdict: rejected
wp_id: WP05
---

**Issue 1 [P1] — The shipped `live:acceptance` command cannot execute the runner; the write path is test-only dead code.**

`package.json:46` points the operator command at `scripts/live-acceptance.ts`, but `runLiveAcceptanceCli()` at `scripts/live-acceptance.ts:300-317` only parses arguments, prints help plus an “incomplete” preflight message, and returns zero. The main-module block at `:1089-1094` calls only that no-op CLI, never `runLiveAcceptance()` at `:345`. A full invocation containing `--execute`, run/revision/chain, the normal cap, rollback snapshot, same-owner LOCAL acknowledgements, and both explicit acknowledgement switches still reports `PREFLIGHT ... zero writes performed` with exit 0. Repository-wide caller inspection finds no non-test caller for `runLiveAcceptance()` or `installLiveSignalHandlers()`; `approveTokenBudget()` is likewise used only by tests and ledger parsing, so there is no operator path for a fresh quote-bound Token cap approval. The production command also accepts no ledger path, reviewed case plan, or real Gateway boundary. This does not deliver T027/T030's operator runner and makes the apparent execute acknowledgements non-operative.

Required change: compose the existing narrow runner with the actual Gateway/readiness/configuration boundaries through the shipped operator surface, require an explicit outside-repository ledger path and reviewed closed case plan, install and remove the signal handlers around the run, and provide the explicit current-run Token quote/cap approval step without introducing provider-native payloads. Preserve the zero-write no-argument default. Add a black-box command/composition test proving a fully acknowledged fake execution reaches `reserve -> prepare -> LOCAL same-owner approval -> send({prepareId}) -> reconcile -> rollback`, while each missing acknowledgement remains read-only. The test must exercise the same composition called by the package script, not call the library function directly.

**Issue 2 [P1] — Expiry and immediate-stop protections do not use fresh trusted state.**

`nextTimestamp()` at `scripts/live-acceptance.ts:799-801` returns the ledger's existing `updatedAt`, so every persistence and case `executedAt` remains frozen at run creation. `isSafeExecutionCase()` is consequently checked against stale ledger time at `:433` and `:832-875`. Token revalidation at `:475` trusts `executionCase.tokenQuote.checkedAt`, supplied by the same caller as the plan, instead of a fresh runtime quote/clock observation. An old approved quote can therefore be paired with its old `checkedAt` and remain executable after real expiry; provider/contract booleans do not verify quote price/digest/contract-set freshness. Signal handling is also checked only once at the top of a case (`:412-416`). If SIGINT/SIGTERM arrives while `prepare()` or another awaited stage is running, control proceeds through approval and `sendPrepared()` at `:531-583` without another abort check.

Required change: obtain current time and quote/contract-set facts from a trusted injected runtime boundary at every write-stage gate, advance persisted `updatedAt`/`executedAt` truthfully, and invalidate Token approval on current run, quote digest, price, chain, contract set, status, or expiry drift. Check stop/abort state before domain enablement, reservation, prepare, approval, and especially send, plus immediately after awaited boundaries. Add deterministic clock tests that cross case and quote expiry, drift each quote binding independently after approval, and deliver a signal after prepare but before approval/send; every such case must preserve the ledger, perform zero subsequent writes, and roll back.

**Issue 3 [P1] — Public PASS can be manufactured without a matching reconciled budget record, and Token PASS has no quantitative public bound.**

`parsePrivateLiveLedger()` parses budgets and cases independently at `src/domain/live-acceptance.ts:937-940`; it never links a PASS case's `confirmedEffects.confirmationId`, case ID, or exact value/allowance/fee to one normal/Token budget confirmation. `projectPublicCase()` at `:1397-1432` checks only fields inside the case row. The passing test at `tests/unit/live-evidence-sanitizer.test.ts:40-55` demonstrates the gap: it changes one case to a synthetic CONFIRMED PASS while `initialLedger().normalBudget.confirmations` remains empty, and the sanitizer publishes it. Similar shape-only combinations are accepted because the parser does not enforce the documented live-case transitions. For every Token write, `formatBoundedValue()` returns only `separate Token cap` (`src/domain/live-acceptance.ts:1470-1472`), which is not the bounded amount/quantity required by T028, Scenario 5, and NFR-006.

Required change: fail closed unless each write PASS maps one-to-one to a matching settled budget confirmation with the same case ID, confirmation ID, exact value/allowance/fee, no remaining reservation, canonical public transaction reference, and valid transition history. Require a verifiable private read observation for read-only PASS rather than three manually editable enum values. Publish a quantitative approved/confirmed bound for Token writes without exposing the candidate Token symbol, address, wallet/account identity, provider payload, or other forbidden context. Add adversarial tests for forged PASS, mismatched confirmation IDs/effects/case IDs, duplicate confirmation reuse, active reservations, and read PASS without source evidence.

**Issue 4 [P1] — Restart recovery cannot reconcile in-flight work and the required rollback snapshot is behaviorally unused.**

On restart, PREPARED/APPROVED/PENDING/UNKNOWN cases are converted directly to `UNKNOWN_DISPATCH` at `scripts/live-acceptance.ts:385-392`. The execution loop is skipped and the code proceeds only to safe-default rollback at `:667-718`; it never invokes `runtime.reconcile()` for the persisted `prepareId`. This leaves no governed drain/reconcile-only path required by FR-013 and T026/T027. `rollbackSnapshot` is parsed, required, and stored, but it is never compared with the observed opening configuration or passed to recovery; the runtime boundary exposes only a parameterless `rollbackToSafeDefaults()`. The current safe-default verification is valuable and should remain, but the snapshot acknowledgement does not currently bind any behavior or evidence.

Required change: add a restart mode that permits only reconciliation/close for persisted in-flight references, never a new prepare, and records CONFIRMED/FAILED/UNKNOWN truthfully before safe rollback. Bind the supplied snapshot to the observed opening state and recovery audit (or obtain an approved spec change if the snapshot is intentionally informational), while retaining the final `GATEWAY_WRITE_MODE=disabled`, all domain flags false, and NyxID verification. Test restart from PREPARED, APPROVED, PENDING, and UNKNOWN, including reconciliation success/failure and rollback verification failure, with zero new prepare/send calls.

**Issue 5 [P1] — Contract round-trip and closed-set SSOT checks are missing.**

`contracts/token-lifecycle.openapi.yaml:13` pins candidate symbols to `^[A-Z][A-Z0-9]{5,15}$`, while `validateTokenBinding()` at `src/domain/live-acceptance.ts:653-657` accepts only one-to-ten uppercase letters; `tests/unit/live-acceptance-budget.test.ts:264-294` explicitly blesses values the contract rejects. Current read-only provider evidence may justify changing the contract, but until the governed contract is updated this remains a blocker; do not silently choose either policy inside WP05. In addition, no test loads `contracts/live-evidence.schema.json` to mirror its closed status, chain, root-field, and row-field sets against runtime constants/validators. The implementation currently resembles the schema, but drift would not fail the required contract gate.

Required change: coordinate the candidate-symbol contract with the owning quote/contract work package, then make WP05 consume or byte-for-byte mirror the resolved canonical rule. Add a contract test that loads `live-evidence.schema.json` and asserts exact root/case fields, required fields, status enum, and chain enum against the runtime public projection. Preserve the already-correct prepareId-only send body semantics. The observed 2/4 ELF prices must remain read-only observations and must not become a production default or approved cap.

**Issue 6 [P1] — Required typecheck, lint, and build gates are red on the reviewed lane.**

`pnpm typecheck`, `pnpm lint`, and `pnpm build` all fail with the same Token-operation union drift at `provider-worker/providers/domain-contract-planner.ts:259`, `src/services/dispatch-service.ts:504`, and `tests/provider-contract/domain-worker-planner.test.ts:1229`. These files were not changed by WP05 commit `07b17d9`, so this is a dependency/integration failure rather than authorization to edit outside WP05 ownership. Nevertheless, T030 and the Definition of Done require these gates to pass on the reviewed lane.

Required change: coordinate/rebase onto the corrected WP01/dependency state, then rerun all three gates without weakening types or assertions. WP06 and WP07 depend on WP05 and must rebase after this rejection/fix cycle.

Verification evidence:

- `pnpm exec vitest run tests/unit/live-acceptance-budget.test.ts tests/unit/live-evidence-sanitizer.test.ts tests/ops/live-acceptance-runner.test.ts tests/security/live-evidence-boundary.test.ts` — PASS, 57 tests.
- `pnpm secret:scan` — PASS.
- `pnpm typecheck` — FAIL, three Token-operation union errors listed above.
- `pnpm lint` — FAIL, same three TypeScript errors.
- `pnpm build` — FAIL, same three TypeScript errors after provider-skill build.
- Full fully-acknowledged `pnpm exec tsx scripts/live-acceptance.ts --execute ...` dry invocation — exits 0 as incomplete read-only preflight and never reaches the runner.
- `git diff --check` — PASS; WP05 commit `07b17d9` changes exactly the eight declared owned files.
- Owner-only ledger, exact `0600`, outside-repository path, symlink/type rejection, deterministic allowlist output, forbidden-content scans, and safe-default rollback unit/ops checks pass in the focused suite.
- Production source contains no hardcoded 2/4 ELF Token approved cap; retain this property.
