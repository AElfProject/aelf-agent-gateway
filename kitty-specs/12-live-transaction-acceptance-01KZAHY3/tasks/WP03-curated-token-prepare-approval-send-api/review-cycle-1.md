---
affected_files: []
cycle_number: 1
mission_slug: 12-live-transaction-acceptance-01KZAHY3
reproduction_command:
reviewed_at: '2026-08-06T10:04:21Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP03
---

# WP03 Review Cycle 1

## Verdict: REJECTED

## Blocking findings

### 1. The shipped runtime cannot execute the curated lifecycle

`buildApp()` falls back to `denyTokenBudgetAuthorizer`, whose only result is `undefined` (`src/app.ts:545-560`, `src/app.ts:858-862`). The production `server.ts` supplies no `tokenBudgetAuthorizer`, so every default-runtime purchase prepare fails `TOKEN_CAP_NOT_APPROVED`. This is fail-closed, but it is not a usable persisted same-owner cap authority.

The same default composition passes `DomainChainReadAdapter` as the Token chain reader (`src/app.ts:554`), while that adapter exposes only `getAllowance`, `getBalance`, and `getTokenInfo` (`src/adapters/domain-chain-read-adapter.ts:69-96`). It does not implement `resolveConfirmedSeed` or `resolveConfirmedCreate`; consequently create and issue reach the unconditional `TOKEN_EXTERNAL_PREREQUISITE_BLOCKED` branches (`src/services/token-lifecycle-service.ts:471-474`, `src/services/token-lifecycle-service.ts:692-695`). `server.ts:6-9` has no external injection path for either dependency.

The focused tests hide this gap by injecting an in-memory budget object and synthetic chain resolvers (`tests/integration/token-lifecycle-prepare-send.test.ts:549-618`). The runtime-composition addition only verifies that quote is not rejected as write-disabled (`tests/integration/runtime-composition.test.ts:629-634`); it never proves purchase/create/issue can traverse the real composition.

Required remediation: ship a concrete persisted `TokenBudgetAuthorizer` and concrete confirmed-SEED/create resolvers through the actual `server.ts -> buildApp()` path, or expose an intentionally external runtime input through a shipped operator/runtime path. Add a production-composition HTTP test proving the real path reaches persisted prepare and confirmed prerequisite resolution without test-only injections.

### 2. Write gating is split and send does not enforce Token feature readiness

WP03 added a second hard-coded guard in `src/app.ts:864-888` instead of extending the authoritative `registerWriteModePlugin` inventory. The canonical `guardedMutationRouteKeys` still contains 31 entries and omits all six Token mutations (`src/plugins/write-mode.ts:5-39`). This violates the WP rule that `src/app.ts` remain construction/registration only and is the direct reason the global write-mode completeness gate reports 31 versus 37 routes.

In addition, prepare calls reach `requireTokenConfig(true)`, but `sendTokenIntent()` (`src/services/token-lifecycle-service.ts:835-922`) never rechecks Token/provider write flags. A durable prepared intent can therefore reach WP04 when global writes are enabled even if the Token AELF/tDVV write flags are disabled in the active runtime.

Required remediation: restore one authoritative global write-disable inventory for all 37 mutations (request an ownership correction instead of retaining the app-local policy), and make every Token send fail closed on the active Token/provider write readiness before WP04 claim/sign/submit. Cover global disabled/enabled, Token feature disabled, authentication, and post-restart prepared-intent send behavior through HTTP.

### 3. Agent-facing prepare responses and audit metadata disclose prohibited wallet/private identity

`TokenIntentPublic` and its response schema require `walletId` (`src/schemas/token-lifecycle.ts:84-105`, `src/schemas/token-lifecycle.ts:331-394`), and `toPublic()` serializes it (`src/services/token-lifecycle-service.ts:1460-1478`). The entire persisted summary is also returned as `preview.summary`; those summaries include `walletId` and, depending on stage, owner/issuer/recipient/proxy identity (`src/services/token-lifecycle-service.ts:338-363`, `src/services/token-lifecycle-service.ts:592-611`, `src/services/token-lifecycle-service.ts:754-769`). The route additionally writes `walletId` into audit metadata (`src/routes/token-lifecycle.ts:124-128`).

This contradicts the WP requirement that wallet/private identity not enter an agent-facing schema, API response, or audit projection. Existing security gates pass because the Token tests inspect forbidden secret field names but do not assert identity redaction.

Required remediation: return a strict allowlisted public prepare projection without wallet/owner/private identity and keep Token audit metadata identity-free. Add adversarial HTTP assertions over prepare responses, errors, OpenAPI, and audit output for wallet ID, owner ID, addresses, auth material, provider payloads, raw responses, and signed bytes.

### 4. Material idempotency changes are accepted as successful replay

All three prepare methods return early on an idempotency hit before rebuilding or authorizing the requested immutable projection (`src/services/token-lifecycle-service.ts:205-212`, `451-458`, `672-679`). The replay checks do not compare all material fields:

- purchase omits `expectedFee`, `reserve`, `expectedPrerequisiteCount`, and budget expiry (`src/services/token-lifecycle-service.ts:1414-1438`);
- create omits `isBurnable` and `externalInformation` (`src/services/token-lifecycle-service.ts:1229-1249`);
- issue omits `memo` (`src/services/token-lifecycle-service.ts:1252-1267`).

A caller can therefore reuse one idempotency key with a materially different request and receive the old intent instead of deterministic `IDEMPOTENCY_PAYLOAD_MISMATCH`. The focused suite has no changed-material conflict case.

Required remediation: bind replay to every material normalized field (or an equivalent complete immutable request hash), and add table-driven conflict tests for each omitted field while retaining concurrent identical-request convergence.

### 5. WP03 does not prove the required production exactly-once/send matrix

The only WP03 concurrent-send assertion injects a fake sender that implements its own promise-map deduplication and increments claim/sign/submit/broadcast counters itself (`tests/integration/token-lifecycle-prepare-send.test.ts:577-596`). It does not traverse the composed `DispatchService`/WP04 runtime. Token-specific tests also omit the required purchase/create/issue matrix for `SEND_IN_PROGRESS`, durable confirmed replay, crash recovery/signed-journal reuse, direct target `UNKNOWN`, Mobile rejection, and NyxID-to-local non-fallback.

The independent WP04/provider suite is green and source inspection confirms WP03 calls only the typed `sender.dispatch` port, but that does not replace WP03's required production-boundary integration proof.

Required remediation: add black-box composition coverage that sends all three Token target kinds through the real WP04 typed dispatch path and proves duplicate/concurrent/crash/UNKNOWN outcomes, one effect maximum, and zero claim/sign/submit calls for every negative authorization/prerequisite case.

## Verified behavior that passed

- Generated OpenAPI exposes exactly the seven contract tuples; symbols are `^[A-Z]{1,10}$`; all three send bodies are exactly `{ prepareId }`; no generic/native/raw/provider Token dispatcher is cataloged.
- The catalog is exactly 72 unique operations and `verify:catalog` passes.
- Client `maximumPayment` and client budget fields are not treated as authority by the service; the injected authority must match owner, wallet, quote, contract set, price, cap, projected exposure, fee, reserve, prerequisite count, status, and expiry.
- Purchase-to-create and create-to-issue negative matrices exercise the production service plus real SQLite repositories for owner, wallet, workflow, operation/domain kind, workflow stage, unconfirmed/failed/unknown status, stale evidence, and txId mismatch at prepare and post-prepare send. Failures are deterministic `TOKEN_PREREQUISITE_INTEGRITY`, non-retriable, and occur before the sender.
- Source composition calls only the WP04 typed dispatch port; provider tests independently pass the Token one-effect planner/journal boundary.
- WP03 commit `0b11a62` modifies exactly the nine owned files and creates exactly the five declared create-intent files. No implementation file was modified during review.

## Gate evidence

Passing:

- Focused Token/catalog/composition: 4 files, 110 tests.
- Typecheck, lint, build.
- Provider: 19 files, 353 passed, 1 skipped.
- Security/secret scan: 13 files, 66 passed, 6 skipped; no forbidden secret finding.
- Catalog: exactly 72.
- Fresh isolated PostgreSQL 16: 4 files, 35 tests, including 1,000 approval rows with zero duplicates/unauthorized claims.
- Compiled provider runtime smoke: 2 tests when rerun independently. Its one timeout during parallel full+coverage execution was resource contention and is not counted as a stable failure.

Failing:

- Full suite: 6 stable failures, 111 passed files, 3 skipped; 1502 passed tests, 18 skipped.
- Coverage: the same 6 test failures prevent a valid coverage gate result.
- `docs:api:check`: generated README catalog is out of sync.

The six stable branch-level failures and ownership are:

1. `tests/contract/approval-provider-contract.test.ts:277` — stale literal 65 catalog; WP01-owned dependency surface.
2. `tests/contract/readme-api-sync.test.ts:12-29` plus README generated sections — stale 65/docs; WP07-owned.
3. `tests/integration/operator-readiness.test.ts:114` — stale expected 65 readiness count; WP06-owned.
4. `tests/integration/write-mode-completeness.test.ts:13-65` — stale 31 inventory and the authoritative production inventory gap described in Finding 2; test is WP06-owned.
5. `scripts/domain-provider-doctor.ts:264-294` / `tests/ops/domain-provider-doctor.test.ts:95-120` — hard-coded 65 doctor contract; WP06-owned.
6. `scripts/nyxid-approval-doctor.ts:145` / `tests/ops/nyxid-approval-doctor.test.ts:225-260` — hard-coded 65; neither path is assigned to WP03, WP06, or WP07, so mission ownership must be corrected.

These stale 65/31 surfaces are downstream/rebase and ownership blockers rather than authorization for WP03 to edit non-owned files. By themselves they should be carried explicitly to WP06/WP07/WP01 or corrected ownership; they keep the mission release gate red but are not the basis for asking WP03 to violate its owned-file boundary. WP03 is rejected independently by Findings 1-5.

## WP anti-pattern checklist

1. Dead code — **PASS**: each new module has a production import/call site from `src/app.ts` or `src/routes/token-lifecycle.ts`.
2. Synthetic-fixture test — **FAIL**: the claimed WP03 exactly-once effects are produced and deduplicated by the injected fake sender, while production composition is not exercised.
3. Silent empty return — **PASS**: no Token service path silently swallows an error; the default deny authorizer's empty result becomes an explicit fail-closed error (but remains an unusable composition per Finding 1).
4. FR coverage — **FAIL**: production runtime usability, identity redaction, complete material idempotency conflict, and the full T016 send/crash/fallback matrix lack tests.
5. Frozen surface — **PASS**: mission contracts/spec/plan were not modified by the WP commit.
6. Locked decision — **PASS**: no generic provider/native/raw Token operation or mutable send payload was introduced.
7. Shared-file ownership — **PASS**: the implementation commit is confined to the nine WP03-owned files; downstream stale files are listed above for coordination.
8. Production fragility — **PASS**: new Token failures are typed fail-loud errors; no bare transient-race rethrow was introduced.

## Downstream impact

WP06 and WP07 depend on WP03 and must rebase after the corrected WP03 cycle. Their exact-72/readiness/docs work must not normalize around the current unusable runtime or identity-leaking public projection. The unowned NyxID doctor count also requires an ownership correction before the release gate can become green.
