---
affected_files: []
cycle_number: 2
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-11T11:36:03Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
---

# WP04 Review Cycle 1 — Changes Requested

## Verdict

Reject WP04. The component-level crypto/journal and socket tests pass, but FR-012 and FR-013 are not satisfied in the production composition. More importantly, the current sign/journal and duplicate-normalization paths can violate the mission's one-signed-transaction/one-submitted-result safety invariants.

## Blocking findings

### 1. CRITICAL — A crash after signing but before first journal publication permits a second signature

`provider-worker/providers/eoa.ts:283-326` performs `getPrepared` → `sdk.prepareSignedTransaction` → `journal.persistSigned`. The journal record model at `provider-worker/journal.ts:75-89` has only `SIGNED`/`SUBMITTED`; it has no durable pre-sign claim/tombstone. If signing completes and the worker crashes or journal publication fails before the hard-link/fsync completes, a restart sees `DISPATCH_NOT_FOUND`. `src/services/dispatch-service.ts:370-405` explicitly treats `CLAIMED + DISPATCH_NOT_FOUND` as eligible for another `prepareDispatch`, so the signer is invoked again and a new ref block can produce different bytes/txId.

Read-only failure probe evidence: after removing the journal boundary after the first signer call, the first attempt returned `JOURNAL_UNAVAILABLE`; retry produced `prepareCount: 2` and a different txId prefix.

Required remediation/evidence:

- Persist an atomic durable `PREPARING`/claim marker before invoking the signer. A residual marker must fail closed/transition the Gateway dispatch to UNKNOWN; it must never authorize another signature.
- Add deterministic failpoint tests at pre-sign, post-sign/pre-publication, post-publication/pre-response, and restart. Assert signer invocation count remains exactly one and no second signed digest/txId is created.

### 2. CRITICAL — Production app composition never starts the managed worker or injects it into the EOA runtime

`src/app.ts:195-203` constructs `PortkeyEoaRuntimeProvider` before the worker client; `src/app.ts:452-478` never passes that client as `options.worker`. `ProviderWorkerSupervisor` has zero production call sites, and `src/app.ts:299-328` neither starts it on readiness nor stops it on close. Consequently create/balance/fee continue through the default `portkey-eoa-gateway-bridge` path in `src/adapters/portkey-eoa-runtime-provider.ts:235-303,404-466`.

This fails FR-012/T018 and the DoD (`EOA_PROVIDER_MODE=real` must not require an untracked executable). It also breaks the signer-secret boundary because the Gateway process resolves the wallet password and places the plaintext in the legacy bridge child environment. `tests/integration/transfer-prepare-send.test.ts:201-258` currently codifies this wrong composition by asserting legacy bridge calls.

Required remediation/evidence:

- Build one worker client first, inject it into `PortkeyEoaRuntimeProvider` and `DispatchService`, instantiate the supervisor for managed/external modes, start it with bounded health behavior, and stop it from `onClose`.
- Add a black-box production-composition test driven from runtime config that asserts managed spawn/start/health/close, zero legacy bridge invocations, no wallet-password resolution in Gateway, and read-only Gateway survival when the worker is unavailable.

### 3. CRITICAL — The real pinned `aelf-sdk` signed-transaction path is incompatible

`provider-worker/providers/eoa.ts:508` calls `AElf.utils.getTransactionId(raw).toLowerCase()`. In installed `aelf-sdk@3.5.1-beta.0`, `src/util/utils.js:416-421` is a deprecated stub that returns `undefined`; the real implementation is `AElf.utils.transaction.getTransactionId` (`src/util/transaction.js:77-82`). The required Bun probe confirmed the direct call returns undefined, so every real transfer/contract prepare reaches a TypeError and is mapped to `PROVIDER_ERROR`.

The fee path is also fixture-shaped: `provider-worker/providers/eoa.ts:216-227` requires `decimals`, while `@portkey/eoa-agent-skills@1.2.6` returns `{ fee: Record<string, number> }` from `src/core/contract.ts:179-191`. Real fee preview therefore fails.

Required remediation/evidence:

- Use and validate the actual pinned `aelf-sdk` transaction helper and normalize the official EOA package's real `{ fee }` result into the Gateway fee DTO.
- Extend the built Bun test beyond health: use the real pinned imports with controlled node/provider fixtures to execute fee calculation and low-level signed-transaction generation. Assert the computed txId, raw-byte digest, and public response.

### 4. CRITICAL — Duplicate detection can mark an unaccepted transaction SUBMITTED

`provider-worker/providers/eoa.ts:746-748` uses `transaction.*(?:exists|known)`. This matches both `transaction is unknown` and `transaction is not known`. The code then returns `{ duplicate: true }` and `EoaWorkerProvider.submitDispatchOnce` marks the record SUBMITTED at `:346-352`, creating a false node-acceptance result.

The opposite compatibility failure also exists: aelf-sdk rejects nested `{ Error: { Code, Message } }`, while `collectSafeErrorText` at `:773-786` reads only top-level strings, so a genuine already-known response can remain `PROVIDER_UNAVAILABLE` forever.

Required remediation/evidence:

- Normalize only explicit duplicate/already-known codes and tightly anchored messages from the actual aelf-sdk error shape; bind the outcome to the journaled txId.
- Add positive nested-error fixtures and negative cases for `unknown`, `not known`, `not found`, `rejected`, and unrelated transaction errors. Negative cases must not mark the journal SUBMITTED.

### 5. HIGH — Real wallet storage references cannot round-trip through `prepareDispatch`

`src/adapters/portkey-eoa-runtime-provider.ts:490-492` stores `portkey-eoa://wallets/<id>`. `src/services/dispatch-service.ts:394-404` sends that value verbatim as `walletRef`, but `src/adapters/provider-worker-contract.ts:138,464-499` validates `walletRef` with the identifier-only regex, which forbids `/`. The read-only round-trip probe returned `Invalid PrepareDispatchRequest: walletRef must be a sanitized identifier`. Existing tests use bare fixture IDs and miss this production combination.

Required remediation/evidence:

- Define one canonical opaque wallet-ref representation accepted by both Gateway persistence and worker RPC, or explicitly transform the storage URI to a validated public address/ref before the RPC boundary.
- Add a contract round-trip test covering real worker provision output → Gateway normalized storageRef/DB profile → DispatchService → parsed worker request.

### 6. HIGH — Supervisor and worker shutdown paths are not safely bounded/drained

- `src/workers/provider-worker-supervisor.ts:9-15,104-119,194-195` listens only for `exit`. A real missing command emits asynchronous child `error`, which bypasses the surrounding try/catch. Probe result: unhandled `spawn ... ENOENT`, process exit 1, violating safe degradation.
- `waitForHealth` at `:129-164` awaits a client request without racing the remaining startup deadline. Probe result: configured `startupTimeoutMs=20`, elapsed `152ms` for one pending request. A slow trickle can extend the socket inactivity timeout further.
- `provider-worker/server.ts:112-120,169` does not track/drain handler promises. `provider-worker/index.ts:50-59` closes/zeroes the journal key immediately afterward. A controlled probe reproduced an in-flight prepare record that rejected the configured key but was decryptable with an all-zero key (`originalKey=rejected`, `zeroKey=accepted`).

Required remediation/evidence:

- Handle child `error` and settle supervisor state without crashing the Gateway; enforce a wall-clock startup deadline around every probe.
- Track in-flight handlers and perform bounded drain before clearing the journal key; if the bound expires, terminate without allowing further journal writes.
- Add missing-command, hung/slow health, stop-during-prepare, stop-during-submit/node-acceptance, SIGTERM timeout, and restart-decrypt tests.

### 7. HIGH — Provisioning and owner-only secret-file guarantees do not survive restart/configuration

Provision identity/result live only in Maps (`provider-worker/providers/eoa.ts:103-105,119-139,168-179`), while the Gateway adapter generates a fresh random provisioning ID per call (`src/adapters/portkey-eoa-runtime-provider.ts:235-242`). After a worker restart or crash between SDK wallet creation and Gateway persistence, retry can create a second encrypted wallet and `getProvision` cannot recover the first result.

The worker validates journal permissions but does not validate the configured EOA wallet directory/context owner or mode (`provider-worker/index.ts:80-107`, `provider-worker/providers/eoa.ts:440-459`). The pinned SDK creates new files as 0600, but does not reject/chmod an existing broad directory/file, so NFR-010 can be bypassed by a production override.

Required remediation/evidence:

- Persist provisioningId → identity/providerRef/public result before returning, and pass a stable Gateway provisioning identity through the adapter. Add same-ID/different-payload and cross-restart tests proving one SDK create.
- Validate wallet directory/context/wallet files as current-owner 0700/0600 in production, including pre-existing paths; add wrong owner/mode and restart tests.

### 8. MEDIUM — Socket/framing/environment hardening is incomplete

- Stale-socket cleanup (`provider-worker/server.ts:260-283`) verifies type/uid/mode, performs an async connection probe, then unlinks by path without rechecking dev/ino. A same-UID replacement race can unlink a new live socket; the post-listen failure cleanup at `:84-96` has the same issue.
- Server response serialization at `provider-worker/server.ts:129-135` does not enforce `maxFrameBytes`; only the client rejects an oversized response after allocation/transmission.
- `src/workers/provider-worker-supervisor.ts:260-264` copies every `PORTKEY_CA_*` variable even though WP04 has no CA handler. This is broader than a minimal child environment and can pass unrelated secrets.

Required remediation/evidence:

- Recheck socket identity immediately before unlink and use the same guarded cleanup on start failure; cover safe stale/live/wrong-type/replacement cases.
- Bound serialized responses server-side.
- Replace prefix-wide environment copying with explicit keys plus exact referenced secret variables; add sentinel-secret tests.

### 9. PROCESS — Shared-file ownership was not coordinated

Commit `b9772d7` modifies `package.json` and `pnpm-lock.yaml`, but WP01 owns both and WP04's owned-files list excludes them. No coordination note was present. The direct dependency is technically justified, but the review prompt's Shared-file ownership rule requires an explicit coordination record.

Required remediation/evidence: record the WP01/WP04 manifest ownership handoff or move the dependency correction through the owning WP before resubmission.

## Acceptance/anti-pattern matrix

- FR-012: **FAIL** — managed production worker is not composed or supervised; real mode still uses the external bridge.
- FR-013: **FAIL** — actual pinned SDK write/fee/error shapes fail despite import-only health smoke.
- Dead code: **FAIL** — `ProviderWorkerSupervisor` has no production caller.
- Synthetic-fixture test: **FAIL** — real operations use `FixtureEoaSdk`; built Bun smoke exercises health/import only.
- Silent empty return: **FAIL** — malformed token-list output falls back to `[]` at `provider-worker/providers/eoa.ts:365-375` instead of failing provider validation.
- FR coverage: **FAIL** — tests do not execute the production app composition or real pinned SDK operation paths.
- Frozen surface: **PASS** — WP04 does not modify the frozen worker contract file; the client change is type-only.
- Locked decision: **FAIL** — the legacy untracked bridge and Gateway-held password remain the default real-mode path.
- Shared-file ownership: **FAIL** — package/lock overlap WP01 without a prior coordination note.
- Production fragility: **FAIL** — async child spawn error is unhandled and shutdown permits post-key-clear writes.

## Passing evidence retained

- AES-256-GCM uses a 32-byte key, 12-byte nonce, 16-byte tag, with AAD covering dispatch/prepare/payload/wallet/operation/chain/txId/digest/state/timestamps.
- Initial journal publication uses temp `wx`, file `sync()`, hard-link no-replace, temp unlink and directory `sync()`; submitted-state replacement uses fsynced temp + atomic rename.
- Successful-publication restart, ciphertext tamper, wrong key, identity mismatch, 100 concurrent prepare, and 100 concurrent submit component tests pass; submit reuses the loaded journal bytes.
- Basic NDJSON correlation, malformed/unknown/oversized request handling, sanitized errors, and 0600 socket checks pass.
- Built Bun worker genuinely bundles/imports `@portkey/eoa-agent-skills@1.2.6` and `aelf-sdk@3.5.1-beta.0` and serves health; the missing evidence is real operation compatibility.
- Required command gates passed: worker build, provider-worker typecheck, targeted WP04 tests, full test, lint, build and security.

## Downstream impact

WP06 and WP07 depend on WP04. They must rebase/revalidate after the corrected WP04 implementation is ready, especially around worker method composition, wallet refs, provisioning persistence, and lifecycle ownership.
