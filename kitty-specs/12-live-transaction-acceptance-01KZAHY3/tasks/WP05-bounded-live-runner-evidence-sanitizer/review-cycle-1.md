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

**Issue 1 [P1] - The shipped `live:acceptance` command cannot execute the runner; the write path is test-only dead code.**

The package command reaches only a no-op CLI preflight and never composes `runLiveAcceptance()`, signal handling, an outside-repository ledger, a reviewed closed case plan, the Gateway runtime boundary, or a current-run Token cap approval.

Required change: wire the shipped operator surface to the narrow Gateway runner while preserving the no-argument zero-write default. Add a black-box composition test proving the fully acknowledged path reaches reserve, prepare, same-owner LOCAL approval, prepareId-only send, reconcile, and rollback; every missing acknowledgement remains read-only.

**Issue 2 [P1] - Expiry and immediate-stop protections do not use fresh trusted state.**

Persisted timestamps remain frozen, Token revalidation trusts caller-provided `checkedAt`, and an abort arriving after prepare can still continue through approval and send.

Required change: obtain current time and quote/contract facts from a trusted injected runtime at every write-stage gate, invalidate every quote binding on drift, and check abort before and after each awaited boundary, especially before send.

**Issue 3 [P1] - Public PASS can be manufactured without a matching reconciled budget record, and Token PASS has no quantitative public bound.**

Cases and budgets are parsed independently, so a synthetic confirmed case can publish PASS with no one-to-one normal/Token confirmation. Token rows publish only `separate Token cap` instead of a verifiable quantitative bound.

Required change: require every write PASS to match one settled confirmation by case/confirmation/effects with no active reservation, and require read PASS to carry a private verified observation. Publish a sanitized quantitative Token bound without candidate symbol, address, wallet identity, or provider payload.

**Issue 4 [P1] - Restart recovery cannot reconcile in-flight work and the rollback snapshot is behaviorally unused.**

PREPARED/APPROVED/PENDING/UNKNOWN restart state is converted to UNKNOWN and rolled back without reconcile-only handling. The required snapshot is stored but not bound to observed opening state or recovery behavior.

Required change: add a reconcile-only restart path with zero new prepare/send calls, truthful terminal/unknown state, and snapshot-bound recovery audit plus final safe-default verification.

**Issue 5 [P1] - Contract round-trip and closed-set SSOT checks are missing.**

The mission OpenAPI symbol rule drifted from the live eForest contract, and no test mirrors `contracts/live-evidence.schema.json` closed root/row/status/chain sets into runtime validation.

Required change: use the resolved `^[A-Z]{1,10}$` lifecycle rule and add exact contract mirror assertions. The observed 2/4 ELF prices remain dynamic read-only evidence, never a default cap.

**Issue 6 [P1] - Required typecheck, lint, and build gates are red on the reviewed lane.**

The failures originate in the WP04 Token dispatch dependency, outside WP05 ownership. Rebase/merge the approved WP04 dependency before re-review and require all three gates to pass.

Verification evidence: focused tests 57/57 and secret scan passed; typecheck/lint/build failed on the pending WP04 dependency; no hardcoded Token approved cap or secret-boundary regression was found.
